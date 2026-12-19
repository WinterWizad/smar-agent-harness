/**
 * Release manifest verifier.
 *
 * The signed release payload lists the Power APK, the engine APK, the rootfs
 * archive and the tool packs with their SHA-256 and size. This module checks
 * the payload's semantics before anything is downloaded:
 *
 *  - the manifest version must be strictly newer than what is installed, so an
 *    old signed manifest cannot be replayed to downgrade to a vulnerable build;
 *  - the supported protocol range must include this app;
 *  - the ABI must be the one this build supports (arm64 only);
 *  - every asset is an https URL without credentials, a unique name, a hex
 *    SHA-256 and a positive size, and the required kinds exist exactly once;
 *  - the pack list references existing assets with unique ids;
 *  - a key rotation must start from a trusted key and name a different one.
 *
 * Signature verification (RSA/Ed25519 over the payload) is the caller's job
 * with the pinned public key; this module only validates what the signature
 * covers, and never trusts a manifest because it parses.
 */
import { SUPPORTED_ABI } from './protocol';

export const RELEASE_MANIFEST_VERSION = 1;

export const ASSET_KINDS = ['power-apk', 'engine-apk', 'rootfs', 'pack', 'other'] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];

/** Kinds every release must provide exactly once. */
export const REQUIRED_ASSET_KINDS: AssetKind[] = ['power-apk', 'engine-apk', 'rootfs'];

export interface ReleaseAsset {
  name: string;
  url: string;
  sha256: string;
  size: number;
  kind: AssetKind;
}

export interface ReleasePack {
  id: string;
  version: string;
  /** Name of the asset that contains this pack. */
  asset: string;
}

export interface KeyRotation {
  fromKeyId: string;
  toKeyId: string;
  /** Base64 public key of the new key (pinned by the user after confirmation). */
  toPublicKey: string;
}

export interface ReleaseManifest {
  manifestVersion: number;
  releasedAt: number;
  protocolMin: number;
  protocolMax: number;
  abi: string;
  rootfsSchema: number;
  assets: ReleaseAsset[];
  packs: ReleasePack[];
  keyRotation?: KeyRotation;
}

export interface VerifyContext {
  /** Highest manifest version already installed or accepted (0 for none). */
  installedManifestVersion: number;
  /** Protocol version of the running app. */
  protocolVersion: number;
  /** ABI of this device/build. */
  abi: string;
  /** Key ids this app currently trusts. */
  trustedKeyIds: string[];
}

export type ManifestVerification =
  | { ok: true; manifest: ReleaseManifest }
  | { ok: false; errors: string[] };

const SHA256 = /^[0-9a-f]{64}$/;
const PACK_ID = /^[a-z][a-z0-9-]{0,31}$/;
const PACK_VERSION = /^[A-Za-z0-9._+-]{1,64}$/;
const KEY_ID = /^[A-Za-z0-9._-]{1,64}$/;

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function positiveInt(value: unknown): number | null {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

function assetKind(value: unknown): AssetKind | null {
  return ASSET_KINDS.find((kind) => kind === value) ?? null;
}

function httpsUrl(value: unknown): string | null {
  const raw = String(value ?? '').trim();
  if (!raw || raw.length > 2048) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:') return null;
    if (url.username || url.password) return null;
    if (!url.hostname) return null;
    return url.toString();
  } catch {
    return null;
  }
}

export function assetByName(manifest: ReleaseManifest, name: string): ReleaseAsset | undefined {
  return manifest.assets.find((asset) => asset.name === name);
}

/**
 * Validate a release manifest payload against what this app already knows.
 * Errors are all reported together so a release can be fixed in one pass.
 */
export function verifyReleaseManifest(raw: unknown, context: VerifyContext): ManifestVerification {
  if (!isObject(raw)) return { ok: false, errors: ['The release manifest is not an object.'] };
  const errors: string[] = [];

  const manifestVersion = positiveInt(raw.manifestVersion);
  if (manifestVersion === null) errors.push('manifestVersion must be a positive integer.');
  else if (manifestVersion <= Math.max(0, context.installedManifestVersion)) {
    errors.push(
      `Manifest version ${manifestVersion} is not newer than the installed ${context.installedManifestVersion} (possible replay).`,
    );
  }

  const releasedAt = positiveInt(raw.releasedAt);
  if (releasedAt === null) errors.push('releasedAt must be a positive timestamp.');

  const protocolMin = positiveInt(raw.protocolMin);
  const protocolMax = positiveInt(raw.protocolMax);
  if (protocolMin === null || protocolMax === null || protocolMin > protocolMax) {
    errors.push('protocolMin/protocolMax must be a valid positive range.');
  } else if (context.protocolVersion < protocolMin || context.protocolVersion > protocolMax) {
    errors.push(
      `Protocol ${context.protocolVersion} is outside this release's range ${protocolMin}-${protocolMax}.`,
    );
  }

  const abi = String(raw.abi ?? '').trim();
  if (abi !== SUPPORTED_ABI) errors.push(`ABI "${abi || '?'}" is not supported (this build is ${SUPPORTED_ABI}).`);
  if (context.abi !== SUPPORTED_ABI) errors.push(`This device reports ABI "${context.abi}", but only ${SUPPORTED_ABI} is supported.`);

  const rootfsSchema = positiveInt(raw.rootfsSchema);
  if (rootfsSchema === null) errors.push('rootfsSchema must be a positive integer.');

  const assets: ReleaseAsset[] = [];
  if (!Array.isArray(raw.assets) || !raw.assets.length) {
    errors.push('assets must be a non-empty array.');
  } else {
    const names = new Set<string>();
    for (const [index, item] of raw.assets.entries()) {
      if (!isObject(item)) {
        errors.push(`Asset ${index + 1} is not an object.`);
        continue;
      }
      const name = String(item.name ?? '').trim();
      const url = httpsUrl(item.url);
      const sha256 = String(item.sha256 ?? '').trim().toLowerCase();
      const size = positiveInt(item.size);
      const kind = assetKind(item.kind);
      if (!name || name.length > 128 || /[\\/\u0000-\u001f]/.test(name)) errors.push(`Asset ${index + 1} has an invalid name.`);
      else if (names.has(name)) errors.push(`Asset name "${name}" is duplicated.`);
      else names.add(name);
      if (!url) errors.push(`Asset "${name || index + 1}" needs an https URL without credentials.`);
      if (!SHA256.test(sha256)) errors.push(`Asset "${name || index + 1}" has an invalid SHA-256.`);
      if (size === null) errors.push(`Asset "${name || index + 1}" has an invalid size.`);
      if (!kind) errors.push(`Asset "${name || index + 1}" has an unknown kind.`);
      if (name && url && SHA256.test(sha256) && size !== null && kind) {
        assets.push({ name, url, sha256, size, kind });
      }
    }
    for (const kind of REQUIRED_ASSET_KINDS) {
      const count = assets.filter((asset) => asset.kind === kind).length;
      if (count !== 1) errors.push(`Exactly one "${kind}" asset is required (found ${count}).`);
    }
  }

  const packs: ReleasePack[] = [];
  if (raw.packs !== undefined) {
    if (!Array.isArray(raw.packs)) errors.push('packs must be an array.');
    else {
      const ids = new Set<string>();
      for (const item of raw.packs) {
        if (!isObject(item)) {
          errors.push('A pack entry is not an object.');
          continue;
        }
        const id = String(item.id ?? '');
        const version = String(item.version ?? '');
        const asset = String(item.asset ?? '');
        if (!PACK_ID.test(id)) errors.push(`Invalid pack id "${id}".`);
        else if (ids.has(id)) errors.push(`Pack "${id}" is listed twice.`);
        else ids.add(id);
        if (!PACK_VERSION.test(version)) errors.push(`Pack "${id}" has an invalid version.`);
        if (!assets.some((candidate) => candidate.name === asset)) errors.push(`Pack "${id}" points at missing asset "${asset}".`);
        if (PACK_ID.test(id) && PACK_VERSION.test(version)) packs.push({ id, version, asset });
      }
    }
  }

  if (raw.keyRotation !== undefined) {
    if (!isObject(raw.keyRotation)) errors.push('keyRotation must be an object.');
    else {
      const fromKeyId = String(raw.keyRotation.fromKeyId ?? '');
      const toKeyId = String(raw.keyRotation.toKeyId ?? '');
      const toPublicKey = String(raw.keyRotation.toPublicKey ?? '').trim();
      if (!KEY_ID.test(fromKeyId) || !context.trustedKeyIds.includes(fromKeyId)) {
        errors.push(`Key rotation starts from an untrusted key "${fromKeyId || '?'}".`);
      }
      if (!KEY_ID.test(toKeyId) || toKeyId === fromKeyId) errors.push('Key rotation must name a different new key id.');
      if (toPublicKey.length < 32 || toPublicKey.length > 4096 || /\s/.test(toPublicKey)) {
        errors.push('Key rotation needs a valid base64 public key.');
      }
    }
  }

  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    manifest: {
      manifestVersion: manifestVersion as number,
      releasedAt: releasedAt as number,
      protocolMin: protocolMin as number,
      protocolMax: protocolMax as number,
      abi,
      rootfsSchema: rootfsSchema as number,
      assets,
      packs,
      ...(raw.keyRotation
        ? {
            keyRotation: {
              fromKeyId: String((raw.keyRotation as Record<string, unknown>).fromKeyId),
              toKeyId: String((raw.keyRotation as Record<string, unknown>).toKeyId),
              toPublicKey: String((raw.keyRotation as Record<string, unknown>).toPublicKey).trim(),
            },
          }
        : {}),
    },
  };
}
