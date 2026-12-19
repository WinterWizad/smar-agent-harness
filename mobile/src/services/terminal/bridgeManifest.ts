/**
 * Bridge batch manifests: what crosses between the Workspace and the Linux
 * engine, and with what proof.
 *
 * A batch is a directory holding files plus this manifest. Every file entry
 * carries a single safe name, its byte size, SHA-256 and MIME type. The
 * receiving side validates the manifest before touching any bytes, and the
 * importer verifies each file against its recorded hash.
 *
 * Rules enforced here:
 *  - names are basenames only: no separators, no "..", no control characters,
 *    no characters that are unsafe on a shared filesystem, capped in length
 *    while keeping the extension;
 *  - duplicate names (case-insensitive) are suffixed (`report-2.csv`);
 *  - at most LIMITS.batchMaxFiles files and LIMITS.batchMaxBytes per batch;
 *  - batch ids are short and path-safe;
 *  - a stored manifest with a damaged entry reports the damage instead of
 *    silently dropping it, while a manifest that breaks a cap is rejected whole.
 *
 * Pure logic; smoke checks exercise it without a device.
 */
import { LIMITS } from './protocol';

export const BRIDGE_MANIFEST_VERSION = 1;
export const MAX_ENTRY_NAME_CHARS = 200;
const MAX_BATCH_ID_CHARS = 128;

export interface ManifestFile {
  /** Single path segment, already sanitised. */
  name: string;
  size: number;
  /** Lowercase hex SHA-256 of the bytes. */
  sha256: string;
  mime: string;
}

export interface BatchManifest {
  batchId: string;
  /** inbox = Power -> engine; outbox = engine -> Power. */
  direction: 'inbox' | 'outbox';
  createdAt: number;
  files: ManifestFile[];
}

export type ManifestValidation =
  | { ok: true; manifest: BatchManifest }
  | { ok: false; errors: string[] };

export interface ParsedManifest {
  manifest?: BatchManifest;
  /** Entries skipped because they were malformed. */
  discarded: number;
  /** Set when the manifest as a whole is unusable. */
  error?: string;
}

const MIME_SHAPE = /^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/;

/** Keep the extension when a name has to be shortened. */
function fitName(name: string): string {
  if (name.length <= MAX_ENTRY_NAME_CHARS) return name;
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 && name.length - dot <= 16 ? name.slice(dot) : '';
  const base = ext ? name.slice(0, dot) : name;
  return `${base.slice(0, Math.max(1, MAX_ENTRY_NAME_CHARS - ext.length))}${ext}`;
}

/**
 * Turn an arbitrary path/name into one safe batch entry name, or null when
 * nothing usable remains. Only the last segment is kept: the batch is flat.
 */
export function safeEntryName(raw: unknown): string | null {
  const last =
    String(raw ?? '')
      .replace(/\\/g, '/')
      .split('/')
      .filter((part) => part.length > 0)
      .pop() ?? '';
  const cleaned = last
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[<>:"/\\|?*]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') return null;
  return fitName(cleaned);
}

function cleanBatchId(raw: unknown): string | null {
  const id = String(raw ?? '').trim();
  if (!id || id.length > MAX_BATCH_ID_CHARS) return null;
  if (!/^[A-Za-z0-9._-]+$/.test(id) || id === '.' || id === '..') return null;
  return id;
}

function parseFileEntry(raw: unknown): { file?: ManifestFile; error?: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: 'entry is not an object' };
  const item = raw as Record<string, unknown>;
  const name = safeEntryName(item.name);
  if (!name) return { error: 'entry has no safe file name' };
  const size = Number(item.size);
  if (!Number.isInteger(size) || size < 0) return { error: `"${name}" has an invalid size` };
  const sha256 = String(item.sha256 ?? '').trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(sha256)) return { error: `"${name}" has an invalid SHA-256` };
  const mime = String(item.mime ?? '').trim().toLowerCase();
  if (mime.length > 100 || !MIME_SHAPE.test(mime)) return { error: `"${name}" has an invalid MIME type` };
  return { file: { name, size, sha256, mime } };
}

function withSuffix(name: string, index: number): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? `${name.slice(0, dot)}-${index}${name.slice(dot)}` : `${name}-${index}`;
}

export function manifestTotalBytes(manifest: BatchManifest): number {
  return manifest.files.reduce((sum, file) => sum + file.size, 0);
}

/**
 * Validate an already-stored manifest shape. Duplicates are an error here:
 * a writer must have resolved them with buildManifest first.
 */
export function validateManifest(raw: unknown): ManifestValidation {
  const errors: string[] = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, errors: ['The manifest is not an object.'] };
  }
  const item = raw as Record<string, unknown>;
  const batchId = cleanBatchId(item.batchId);
  if (!batchId) errors.push('batchId is missing or unsafe.');
  const direction = item.direction === 'inbox' || item.direction === 'outbox' ? item.direction : null;
  if (!direction) errors.push('direction must be "inbox" or "outbox".');
  const createdAt = Number(item.createdAt);
  if (!Number.isFinite(createdAt) || createdAt <= 0) errors.push('createdAt is invalid.');

  const files = Array.isArray(item.files) ? item.files : null;
  const parsed: ManifestFile[] = [];
  if (!files) {
    errors.push('files must be an array.');
  } else {
    if (!files.length) errors.push('A batch needs at least one file.');
    if (files.length > LIMITS.batchMaxFiles) errors.push(`Too many files (max ${LIMITS.batchMaxFiles}).`);
    const seen = new Set<string>();
    let total = 0;
    files.forEach((entry, index) => {
      const result = parseFileEntry(entry);
      if (!result.file) {
        errors.push(`File ${index + 1}: ${result.error}.`);
        return;
      }
      const key = result.file.name.toLowerCase();
      if (seen.has(key)) errors.push(`Duplicate file name "${result.file.name}".`);
      seen.add(key);
      total += result.file.size;
      parsed.push(result.file);
    });
    if (total > LIMITS.batchMaxBytes) {
      errors.push(`Batch is too large (${total} bytes; max ${LIMITS.batchMaxBytes}).`);
    }
  }

  if (errors.length) return { ok: false, errors };
  return { ok: true, manifest: { batchId: batchId as string, direction: direction as 'inbox' | 'outbox', createdAt, files: parsed } };
}

/**
 * Build a manifest from a new batch: sanitise names, resolve duplicates,
 * default the MIME type, and enforce the caps. All problems are reported at
 * once so the UI can show them together.
 */
export function buildManifest(input: {
  batchId: unknown;
  direction: unknown;
  createdAt?: number;
  files: Array<{ name: unknown; size: unknown; sha256: unknown; mime?: unknown }>;
}): ManifestValidation {
  const errors: string[] = [];
  const batchId = cleanBatchId(input.batchId);
  if (!batchId) errors.push('batchId is missing or unsafe.');
  const direction = input.direction === 'inbox' || input.direction === 'outbox' ? input.direction : null;
  if (!direction) errors.push('direction must be "inbox" or "outbox".');
  const createdAt = Number(input.createdAt ?? Date.now());
  if (!Number.isFinite(createdAt) || createdAt <= 0) errors.push('createdAt is invalid.');

  const source = Array.isArray(input.files) ? input.files : [];
  if (!source.length) errors.push('A batch needs at least one file.');
  if (source.length > LIMITS.batchMaxFiles) errors.push(`Too many files (max ${LIMITS.batchMaxFiles}).`);

  const used = new Set<string>();
  const files: ManifestFile[] = [];
  let total = 0;
  source.forEach((raw, index) => {
    const result = parseFileEntry({
      name: raw.name,
      size: raw.size,
      sha256: raw.sha256,
      mime: raw.mime ?? 'application/octet-stream',
    });
    if (!result.file) {
      errors.push(`File ${index + 1}: ${result.error}.`);
      return;
    }
    let name = result.file.name;
    let suffix = 2;
    while (used.has(name.toLowerCase())) {
      name = fitName(withSuffix(result.file.name, suffix));
      suffix += 1;
    }
    used.add(name.toLowerCase());
    total += result.file.size;
    files.push({ ...result.file, name });
  });
  if (total > LIMITS.batchMaxBytes) {
    errors.push(`Batch is too large (${total} bytes; max ${LIMITS.batchMaxBytes}).`);
  }

  if (errors.length) return { ok: false, errors };
  return { ok: true, manifest: { batchId: batchId as string, direction: direction as 'inbox' | 'outbox', createdAt, files } };
}

export function serializeManifest(manifest: BatchManifest): string {
  return JSON.stringify({
    version: BRIDGE_MANIFEST_VERSION,
    batchId: manifest.batchId,
    direction: manifest.direction,
    createdAt: manifest.createdAt,
    files: manifest.files.map(({ name, size, sha256, mime }) => ({ name, size, sha256, mime })),
  });
}

/**
 * Read a stored manifest. Individual damaged entries are counted in
 * `discarded`; structural problems or cap violations return `error` and no
 * manifest, because a partial import of an over-limit batch is not safe.
 */
export function parseManifest(text: string): ParsedManifest {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { discarded: 0, error: 'The manifest is not valid JSON.' };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { discarded: 0, error: 'The manifest is not an object.' };
  }
  const envelope = raw as Record<string, unknown>;
  if (envelope.version !== BRIDGE_MANIFEST_VERSION || !Array.isArray(envelope.files)) {
    return { discarded: 0, error: 'The manifest has an unsupported version or shape.' };
  }
  const files: ManifestFile[] = [];
  let discarded = 0;
  for (const entry of envelope.files) {
    const result = parseFileEntry(entry);
    if (result.file) files.push(result.file);
    else discarded += 1;
  }
  const validated = validateManifest({
    batchId: envelope.batchId,
    direction: envelope.direction,
    createdAt: envelope.createdAt,
    files,
  });
  if (!validated.ok) return { discarded, error: validated.errors.join(' ') };
  return { manifest: validated.manifest, discarded };
}
