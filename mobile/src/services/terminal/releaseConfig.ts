/**
 * Release feed configuration.
 *
 * The install flow needs three things from the platform: a signed release
 * feed, the key ids this app trusts, and a PackageInstaller handoff. This
 * module validates that configuration once and assembles it into the runtime
 * the Terminal screen uses, so the device build only supplies the native
 * pieces (HTTP fetch, signature check, installer) through ReleaseEnvironment.
 *
 * The manifest document is `{ payload, signature }`. Only the payload is
 * handed to the verifier and then to the manifest verifier; a document that
 * cannot be verified is refused, never partially trusted.
 */
import type { Validation } from './contract';
import type { EngineReleaseRuntime } from './runtime';
import type { EngineInstaller, ReleaseSource } from './releaseInstall';

export interface ReleaseFeedConfig {
  /** https URL of the signed manifest document. */
  manifestUrl: string;
  /** Key ids this app trusts for the release signature. */
  trustedKeyIds: string[];
  /** Highest signed manifest version already installed or accepted. */
  installedManifestVersion: number;
  /** Device ABI as reported by the platform. */
  abi?: string;
}

export interface ReleaseEnvironment {
  fetchJson(url: string): Promise<unknown>;
  fetchBytes(url: string): Promise<Uint8Array>;
  /** Verify the signature over the payload with the pinned key. */
  verifyManifest(payload: unknown, signature: string): Promise<boolean>;
  install(apk: { name: string; bytes: Uint8Array; sha256: string }): Promise<{ started: boolean }>;
}

const KEY_ID = /^[A-Za-z0-9._-]{1,64}$/;
const ABI = /^[A-Za-z0-9_-]{1,32}$/;
const MAX_KEYS = 8;
const MAX_SIGNATURE = 4096;

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function httpsUrl(value: unknown): string | null {
  const raw = String(value ?? '').trim();
  if (!raw || raw.length > 2048) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password || !url.hostname) return null;
    return url.toString();
  } catch {
    return null;
  }
}

/** Validates the app-level release configuration before it is used. */
export function validateReleaseFeedConfig(raw: unknown): Validation<ReleaseFeedConfig> {
  if (!isObject(raw)) return { ok: false, error: 'The release configuration is not an object.' };
  const manifestUrl = httpsUrl(raw.manifestUrl);
  if (!manifestUrl) return { ok: false, error: 'The manifest URL must be https without credentials.' };
  if (!Array.isArray(raw.trustedKeyIds) || !raw.trustedKeyIds.length) {
    return { ok: false, error: 'At least one trusted key id is required.' };
  }
  if (raw.trustedKeyIds.length > MAX_KEYS) return { ok: false, error: `At most ${MAX_KEYS} trusted key ids.` };
  const trustedKeyIds: string[] = [];
  for (const item of raw.trustedKeyIds) {
    const id = String(item ?? '').trim();
    if (!KEY_ID.test(id)) return { ok: false, error: `Invalid trusted key id "${id}".` };
    if (trustedKeyIds.includes(id)) return { ok: false, error: `Key id "${id}" is listed twice.` };
    trustedKeyIds.push(id);
  }
  const version = Number(raw.installedManifestVersion ?? 0);
  if (!Number.isSafeInteger(version) || version < 0) {
    return { ok: false, error: 'installedManifestVersion must be a non-negative integer.' };
  }
  let abi: string | undefined;
  if (raw.abi !== undefined) {
    const value = String(raw.abi).trim();
    if (!ABI.test(value)) return { ok: false, error: 'The ABI is invalid.' };
    abi = value;
  }
  return {
    ok: true,
    value: {
      manifestUrl,
      trustedKeyIds,
      installedManifestVersion: version,
      ...(abi ? { abi } : {}),
    },
  };
}

/** Assembles the validated configuration and platform pieces into a runtime. */
export function createReleaseRuntime(config: ReleaseFeedConfig, env: ReleaseEnvironment): EngineReleaseRuntime {
  const source: ReleaseSource = {
    async fetchManifest() {
      const document = await env.fetchJson(config.manifestUrl);
      if (
        !isObject(document) ||
        !isObject(document.payload) ||
        typeof document.signature !== 'string' ||
        !document.signature ||
        document.signature.length > MAX_SIGNATURE
      ) {
        return { raw: document, signatureValid: false };
      }
      const signatureValid = await env.verifyManifest(document.payload, document.signature);
      return { raw: document.payload, signatureValid };
    },
    fetchAsset(asset) {
      return env.fetchBytes(asset.url);
    },
  };
  const installer: EngineInstaller = { install: (apk) => env.install(apk) };
  return {
    manifestUrl: config.manifestUrl,
    source,
    installer,
    installedManifestVersion: config.installedManifestVersion,
    trustedKeyIds: [...config.trustedKeyIds],
    ...(config.abi ? { abi: config.abi } : {}),
  };
}
