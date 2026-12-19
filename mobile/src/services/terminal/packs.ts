/**
 * Tool-pack manifests and planning.
 *
 * A pack is a pinned, self-describing bundle (id, version, dependencies,
 * owned files with hashes, APT packages, installed size). This module decides
 * what an install or removal would do before anything touches the disk:
 *
 *  - manifests are validated strictly (safe relative paths, hex hashes,
 *    unique files, no self-dependency);
 *  - installs need every dependency present, transitively, and refuse to
 *    claim a path another pack owns;
 *  - removals are refused while any installed pack depends on the pack
 *    (directly or transitively), and list exactly the manifest-recorded files
 *    so only owned, unchanged bytes are deleted;
 *  - rootfs repair restores managed packs and warns that user-installed APT
 *    packages are lost.
 */
export interface PackFile {
  /** Path relative to the rootfs (e.g. "opt/smar/node/bin/node"). */
  path: string;
  size: number;
  sha256: string;
}

export interface PackManifest {
  id: string;
  version: string;
  title: string;
  dependencies: string[];
  installedBytes: number;
  aptPackages: string[];
  files: PackFile[];
}

export interface InstalledPack {
  manifest: PackManifest;
  installedAt: number;
}

export type PackRegistry = Record<string, InstalledPack>;

export type PackValidation = { ok: true; manifest: PackManifest } | { ok: false; errors: string[] };

const PACK_ID = /^[a-z][a-z0-9-]{0,31}$/;
const PACK_VERSION = /^[A-Za-z0-9._+-]{1,64}$/;
const APT_NAME = /^[a-z0-9][a-z0-9+.-]{0,63}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const MAX_FILES = 5000;
const MAX_DEPENDENCIES = 16;
const MAX_APT_PACKAGES = 64;

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function safeRelativePath(value: unknown): string | null {
  const path = String(value ?? '').trim();
  if (!path || path.length > 512) return null;
  if (path.startsWith('/') || path.includes('\\')) return null;
  if (path.split('/').some((part) => part === '' || part === '.' || part === '..')) return null;
  if (/[\u0000-\u001f\u007f]/.test(path)) return null;
  return path;
}

export function validatePackManifest(raw: unknown): PackValidation {
  if (!isObject(raw)) return { ok: false, errors: ['The manifest is not an object.'] };
  const errors: string[] = [];
  const id = PACK_ID.test(String(raw.id ?? '')) ? String(raw.id) : null;
  if (!id) errors.push('id must be 1-32 lowercase letters, digits or dashes, starting with a letter.');
  const version = PACK_VERSION.test(String(raw.version ?? '')) ? String(raw.version) : null;
  if (!version) errors.push('version is missing or has invalid characters.');
  const installedBytes = Number(raw.installedBytes);
  if (!Number.isInteger(installedBytes) || installedBytes <= 0) errors.push('installedBytes must be a positive integer.');

  const dependencies: string[] = [];
  if (raw.dependencies !== undefined) {
    if (!Array.isArray(raw.dependencies)) errors.push('dependencies must be an array.');
    else {
      if (raw.dependencies.length > MAX_DEPENDENCIES) errors.push(`At most ${MAX_DEPENDENCIES} dependencies.`);
      for (const dependency of raw.dependencies) {
        const dep = String(dependency ?? '');
        if (!PACK_ID.test(dep)) errors.push(`Invalid dependency id "${dep}".`);
        else if (dep === id) errors.push('A pack cannot depend on itself.');
        else if (dependencies.includes(dep)) errors.push(`Duplicate dependency "${dep}".`);
        else dependencies.push(dep);
      }
    }
  }

  const aptPackages: string[] = [];
  if (raw.aptPackages !== undefined) {
    if (!Array.isArray(raw.aptPackages)) errors.push('aptPackages must be an array.');
    else {
      if (raw.aptPackages.length > MAX_APT_PACKAGES) errors.push(`At most ${MAX_APT_PACKAGES} APT packages.`);
      for (const item of raw.aptPackages) {
        const name = String(item ?? '');
        if (!APT_NAME.test(name)) errors.push(`Invalid APT package name "${name}".`);
        else if (aptPackages.includes(name)) errors.push(`Duplicate APT package "${name}".`);
        else aptPackages.push(name);
      }
    }
  }

  const files: PackFile[] = [];
  if (!Array.isArray(raw.files) || !raw.files.length) errors.push('files must be a non-empty array.');
  else if (raw.files.length > MAX_FILES) errors.push(`At most ${MAX_FILES} files.`);
  else {
    const seen = new Set<string>();
    for (const item of raw.files) {
      if (!isObject(item)) {
        errors.push('A file entry is not an object.');
        continue;
      }
      const path = safeRelativePath(item.path);
      const size = Number(item.size);
      const sha256 = String(item.sha256 ?? '').trim().toLowerCase();
      if (!path) errors.push(`Unsafe file path "${String(item.path ?? '')}".`);
      else if (seen.has(path)) errors.push(`Duplicate file path "${path}".`);
      else seen.add(path);
      if (!Number.isInteger(size) || size < 0) errors.push(`"${String(item.path ?? '?')}" has an invalid size.`);
      if (!SHA256.test(sha256)) errors.push(`"${String(item.path ?? '?')}" has an invalid SHA-256.`);
      if (path && Number.isInteger(size) && size >= 0 && SHA256.test(sha256)) files.push({ path, size, sha256 });
    }
  }

  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    manifest: {
      id: id as string,
      version: version as string,
      title: String(raw.title ?? id).trim().slice(0, 80),
      dependencies,
      installedBytes,
      aptPackages,
      files,
    },
  };
}

/** Every dependency missing from the registry, following dependencies transitively. */
export function missingDependencies(manifest: PackManifest, registry: PackRegistry): string[] {
  const missing = new Set<string>();
  const visit = (id: string, seen: Set<string>) => {
    if (seen.has(id)) return;
    seen.add(id);
    const pack = registry[id];
    if (!pack) {
      missing.add(id);
      return;
    }
    for (const dependency of pack.manifest.dependencies) visit(dependency, seen);
  };
  for (const dependency of manifest.dependencies) visit(dependency, new Set());
  return [...missing].sort();
}

/** Installed packs that need `id`, directly or transitively. */
export function dependentsOf(id: string, registry: PackRegistry): string[] {
  const found = new Set<string>();
  const queue = [id];
  while (queue.length) {
    const current = queue.shift() as string;
    for (const pack of Object.values(registry)) {
      if (pack.manifest.id === current || found.has(pack.manifest.id)) continue;
      if (pack.manifest.dependencies.includes(current)) {
        found.add(pack.manifest.id);
        queue.push(pack.manifest.id);
      }
    }
  }
  return [...found].sort();
}

export interface InstallPlan {
  ok: boolean;
  action: 'install' | 'replace' | 'already-installed';
  missing: string[];
  /** Paths another pack owns. */
  conflicts: Array<{ path: string; owner: string }>;
  /** Net bytes the install adds (negative for a smaller replacement). */
  bytes: number;
  message?: string;
}

export function planInstall(manifest: PackManifest, registry: PackRegistry): InstallPlan {
  const current = registry[manifest.id]?.manifest;
  const action: InstallPlan['action'] = !current
    ? 'install'
    : current.version === manifest.version
      ? 'already-installed'
      : 'replace';
  const missing = missingDependencies(manifest, registry);
  const conflicts: Array<{ path: string; owner: string }> = [];
  for (const file of manifest.files) {
    for (const pack of Object.values(registry)) {
      if (pack.manifest.id === manifest.id) continue;
      if (pack.manifest.files.some((owned) => owned.path === file.path)) {
        conflicts.push({ path: file.path, owner: pack.manifest.id });
      }
    }
  }
  const bytes = manifest.installedBytes - (current?.installedBytes ?? 0);
  const ok = missing.length === 0 && conflicts.length === 0;
  return {
    ok,
    action,
    missing,
    conflicts,
    bytes,
    ...(ok
      ? {}
      : {
          message: [
            missing.length ? `Install missing dependencies first: ${missing.join(', ')}.` : '',
            conflicts.length ? `Paths already owned by ${[...new Set(conflicts.map((item) => item.owner))].join(', ')}.` : '',
          ]
            .filter(Boolean)
            .join(' '),
        }),
  };
}

export interface RemovalPlan {
  ok: boolean;
  code?: 'NOT_FOUND' | 'DEPENDENTS';
  /** Installed packs that need this one. */
  dependents: string[];
  /** Exactly the manifest-recorded files to delete after verification. */
  files: PackFile[];
  /** APT packages safe to remove (no other installed pack needs them). */
  aptPackages: string[];
  /** APT packages kept because another installed pack also declares them. */
  sharedAptPackages: string[];
  freedBytes: number;
  message?: string;
}

export function planRemoval(id: string, registry: PackRegistry): RemovalPlan {
  const pack = registry[id];
  if (!pack) {
    return { ok: false, code: 'NOT_FOUND', dependents: [], files: [], aptPackages: [], sharedAptPackages: [], freedBytes: 0, message: `Pack "${id}" is not installed.` };
  }
  const dependents = dependentsOf(id, registry);
  if (dependents.length) {
    return {
      ok: false,
      code: 'DEPENDENTS',
      dependents,
      files: [],
      aptPackages: [],
      sharedAptPackages: [],
      freedBytes: 0,
      message: `Remove or replace the dependent packs first: ${dependents.join(', ')}.`,
    };
  }
  const others = Object.values(registry).filter((item) => item.manifest.id !== id);
  const sharedAptPackages = pack.manifest.aptPackages.filter((name) =>
    others.some((item) => item.manifest.aptPackages.includes(name)),
  );
  return {
    ok: true,
    dependents: [],
    files: pack.manifest.files.map((file) => ({ ...file })),
    aptPackages: pack.manifest.aptPackages.filter((name) => !sharedAptPackages.includes(name)),
    sharedAptPackages,
    freedBytes: pack.manifest.installedBytes,
  };
}

/** Only delete a file whose bytes still match the manifest. */
export function verifyOwnedFile(file: PackFile, actualSha256: string): boolean {
  return SHA256.test(String(actualSha256 ?? '').toLowerCase()) && file.sha256 === String(actualSha256).toLowerCase();
}

export interface RepairPlan {
  restore: Array<{ id: string; version: string; aptPackages: string[] }>;
  managedAptPackages: string[];
  warn: string;
}

/** What rootfs repair restores (managed packs) and what it cannot (user packages). */
export function baseRepairPlan(registry: PackRegistry): RepairPlan {
  const packs = Object.values(registry).sort((a, b) => a.manifest.id.localeCompare(b.manifest.id));
  const managed = new Set<string>();
  for (const pack of packs) for (const name of pack.manifest.aptPackages) managed.add(name);
  return {
    restore: packs.map((pack) => ({
      id: pack.manifest.id,
      version: pack.manifest.version,
      aptPackages: [...pack.manifest.aptPackages],
    })),
    managedAptPackages: [...managed].sort(),
    warn: 'Repairing the rootfs reinstalls managed packs. APT packages you installed yourself are lost; /home and /opt are preserved.',
  };
}
