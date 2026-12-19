/**
 * Engine install/update flow.
 *
 * The setup card only offers install/update when a release source and an
 * installer are connected. The order is fixed and fail-closed:
 *
 *  1. fetch the signed manifest and require that its signature verified
 *     against the pinned key (a source that cannot prove it is refused);
 *  2. verify the manifest's semantics (replay, protocol range, ABI, assets);
 *  3. download the engine APK and check its size and SHA-256 against the
 *     signed manifest;
 *  4. only then hand it to the system installer.
 *
 * Everything except the fetch and the installer is pure, so the flow is
 * covered by smoke checks with fakes.
 */
import type { Validation } from './contract';
import type { ReleaseAsset, VerifyContext } from './releaseManifest';
import { verifyReleaseManifest } from './releaseManifest';

/** The signed release feed. Signature verification belongs to the source. */
export interface ReleaseSource {
  fetchManifest(): Promise<{ raw: unknown; signatureValid: boolean }>;
  fetchAsset(asset: ReleaseAsset): Promise<Uint8Array>;
}

/** The Android PackageInstaller handoff. */
export interface EngineInstaller {
  install(apk: { name: string; bytes: Uint8Array; sha256: string }): Promise<{ started: boolean }>;
}

export interface PreparedEngineInstall {
  manifestVersion: number;
  asset: ReleaseAsset;
  bytes: Uint8Array;
  sha256: string;
  /** Replacing an already-installed engine rather than the first install. */
  update: boolean;
}

/** What the user is confirming before the APK download starts. */
export interface ResolvedEngineRelease {
  manifestVersion: number;
  asset: ReleaseAsset;
  update: boolean;
}

export interface PrepareInstallInput {
  source: ReleaseSource;
  context: VerifyContext;
  /** Whether an engine is already installed. */
  engineInstalled: boolean;
  sha256(bytes: Uint8Array): Promise<string> | string;
}

/** Fetches and verifies the signed manifest; no APK bytes are downloaded. */
export async function resolveEngineRelease(input: {
  source: ReleaseSource;
  context: VerifyContext;
  engineInstalled: boolean;
}): Promise<Validation<ResolvedEngineRelease>> {
  const fetched = await input.source.fetchManifest();
  if (!fetched.signatureValid) {
    return { ok: false, error: 'The release manifest signature is not valid; nothing was downloaded.' };
  }
  const verified = verifyReleaseManifest(fetched.raw, input.context);
  if (!verified.ok) return { ok: false, error: verified.errors.join(' ') };
  const asset = verified.manifest.assets.find((item) => item.kind === 'engine-apk');
  if (!asset) return { ok: false, error: 'The release has no engine APK.' };
  return {
    ok: true,
    value: { manifestVersion: verified.manifest.manifestVersion, asset, update: input.engineInstalled },
  };
}

/** Downloads the confirmed engine APK and checks it against the signed manifest. */
export async function fetchEngineApk(input: {
  source: ReleaseSource;
  resolved: ResolvedEngineRelease;
  sha256(bytes: Uint8Array): Promise<string> | string;
}): Promise<Validation<PreparedEngineInstall>> {
  const { asset } = input.resolved;
  const bytes = await input.source.fetchAsset(asset);
  if (bytes.length !== asset.size) {
    return { ok: false, error: `The engine APK is ${bytes.length} bytes, expected ${asset.size}.` };
  }
  const sha256 = String(await input.sha256(bytes)).trim().toLowerCase();
  if (sha256 !== asset.sha256) {
    return { ok: false, error: 'The engine APK does not match the signed manifest.' };
  }
  return {
    ok: true,
    value: { manifestVersion: input.resolved.manifestVersion, asset, bytes, sha256, update: input.resolved.update },
  };
}

/** One-step convenience: resolve then fetch. */
export async function prepareEngineInstall(
  input: PrepareInstallInput,
): Promise<Validation<PreparedEngineInstall>> {
  const resolved = await resolveEngineRelease(input);
  if (!resolved.ok) return resolved;
  return fetchEngineApk({ source: input.source, resolved: resolved.value, sha256: input.sha256 });
}

/** Human size for the confirmation dialog (binary units, one decimal). */
export function formatReleaseSize(bytes: number): string {
  const value = Math.max(0, Math.floor(Number(bytes) || 0));
  if (value < 1024) return `${value} B`;
  const units = ['KB', 'MB', 'GB'];
  let size = value / 1024;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  return `${size >= 10 ? Math.round(size) : size.toFixed(1)} ${units[unit]}`;
}

/** The line the confirmation dialog shows: version, file and size. */
export function describeResolvedRelease(resolved: ResolvedEngineRelease): string {
  return `Release ${resolved.manifestVersion} · ${resolved.asset.name} · ${formatReleaseSize(resolved.asset.size)}`;
}

/** Opens the system installer for an already verified APK. */
export async function handOffEngineInstall(
  plan: PreparedEngineInstall,
  installer: EngineInstaller,
): Promise<Validation<{ started: boolean }>> {
  const result = await installer.install({ name: plan.asset.name, bytes: plan.bytes, sha256: plan.sha256 });
  return result.started
    ? { ok: true, value: result }
    : { ok: false, error: 'The system installer did not start.' };
}
