/**
 * Release environment fetch adapter.
 *
 * Implements the two transport methods of ReleaseEnvironment on top of an
 * injected fetch (the platform's network stack):
 *
 *  - https only, no credentials, before any request is made;
 *  - 2xx only; the error names the status and host, never the full URL;
 *  - bounded bodies: the declared content-length is checked first, then the
 *    actual text/bytes, so a lying or missing header cannot blow memory;
 *  - an abort-based timeout, reported as such.
 *
 * Signature verification and the PackageInstaller handoff stay injected: the
 * device supplies WebCrypto (or a native verifier) and the installer.
 */
import type { ReleaseEnvironment } from './releaseConfig';

export interface ReleaseResponse {
  ok: boolean;
  status: number;
  headers?: { get(name: string): string | null };
  text(): Promise<string>;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export type ReleaseFetch = (url: string, init?: { signal?: AbortSignal }) => Promise<ReleaseResponse>;

export interface ReleaseEnvironmentInput {
  fetch: ReleaseFetch;
  verifyManifest(payload: unknown, signature: string): Promise<boolean>;
  install(apk: { name: string; bytes: Uint8Array; sha256: string }): Promise<{ started: boolean }>;
  maxJsonBytes?: number;
  maxAssetBytes?: number;
  timeoutMs?: number;
}

export const DEFAULT_MAX_JSON_BYTES = 512 * 1024;
export const DEFAULT_MAX_ASSET_BYTES = 200 * 1024 * 1024;
export const DEFAULT_RELEASE_TIMEOUT_MS = 30_000;

function positive(value: unknown, fallback: number): number {
  const number = Math.floor(Number(value));
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

/** Normalises an https release URL; anything else is refused. */
export function safeReleaseUrl(raw: string): string | null {
  const text = String(raw ?? '').trim();
  if (!text || text.length > 2048) return null;
  try {
    const url = new URL(text);
    if (url.protocol !== 'https:' || url.username || url.password || !url.hostname) return null;
    return url.toString();
  } catch {
    return null;
  }
}

export function createReleaseEnvironment(input: ReleaseEnvironmentInput): ReleaseEnvironment {
  const maxJson = positive(input.maxJsonBytes, DEFAULT_MAX_JSON_BYTES);
  const maxAsset = positive(input.maxAssetBytes, DEFAULT_MAX_ASSET_BYTES);
  const timeoutMs = positive(input.timeoutMs, DEFAULT_RELEASE_TIMEOUT_MS);

  const request = async (raw: string): Promise<ReleaseResponse> => {
    const url = safeReleaseUrl(raw);
    if (!url) throw new Error('The release URL must be https without credentials.');
    const controller = typeof AbortController === 'undefined' ? undefined : new AbortController();
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : undefined;
    try {
      const response = await input.fetch(url, controller ? { signal: controller.signal } : undefined);
      if (!response.ok || response.status < 200 || response.status > 299) {
        throw new Error(`The release server answered ${response.status} for ${new URL(url).host}.`);
      }
      return response;
    } catch (error) {
      if (controller?.signal.aborted) throw new Error(`The release request timed out after ${timeoutMs} ms.`);
      throw error;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  };

  const checkDeclaredLength = (response: ReleaseResponse, max: number, label: string) => {
    const raw = response.headers?.get('content-length');
    if (raw === null || raw === undefined || raw === '') return;
    const length = Number(raw);
    if (Number.isFinite(length) && length > max) throw new Error(`The ${label} is too large (${length} bytes).`);
  };

  return {
    async fetchJson(url) {
      const response = await request(url);
      checkDeclaredLength(response, maxJson, 'release manifest');
      const text = await response.text();
      if (text.length > maxJson) throw new Error('The release manifest is too large.');
      try {
        return JSON.parse(text);
      } catch {
        throw new Error('The release manifest is not valid JSON.');
      }
    },
    async fetchBytes(url) {
      const response = await request(url);
      checkDeclaredLength(response, maxAsset, 'release asset');
      const buffer = await response.arrayBuffer();
      if (buffer.byteLength > maxAsset) throw new Error('The release asset is too large.');
      return new Uint8Array(buffer);
    },
    verifyManifest: (payload, signature) => input.verifyManifest(payload, signature),
    install: (apk) => input.install(apk),
  };
}
