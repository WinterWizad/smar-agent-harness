/**
 * Outbox import orchestration.
 *
 * Moves files from the engine's outbox into the Workspace through the existing
 * policies, composing the three modules built for it:
 *
 *   bridgeManifest  what the batch claims (name, size, SHA-256, MIME)
 *   importLedger    which import ids already reached the Workspace
 *   storageLedger   how many managed bytes are reserved/committed
 *
 * Per file:
 *  1. an already-applied import id is a no-op (a crashed commit is finished);
 *  2. the staged bytes are read and must match the manifest size and hash;
 *  3. storage is reserved (an existing reservation for this import id is
 *     adopted after a crash);
 *  4. a pending import id is reconciled against the destination: a matching
 *     existing file confirms the import, a different one is a conflict, and a
 *     missing one means the earlier attempt never wrote and may retry;
 *  5. the id is recorded as pending BEFORE the write;
 *  6. the entry is written (note / textOnDisk / binary), the id confirmed, and
 *     the reservation committed;
 *  7. a failure before the write releases the reservation; a failure after it
 *     keeps the reservation so the next run can reconcile, never duplicate.
 *
 * Must run single-flight per batch (the UI's import action does this); the
 * ledger makes a duplicate run a no-op, but two concurrent runs of the same
 * batch are not a supported input.
 */
import type { BatchManifest, ManifestFile } from './bridgeManifest';
import type { ImportLedger } from '../../lib/importLedger';
import type { CommitResult, ReleaseResult, ReserveResult, StorageLedger } from './storageLedger';

/** Text at or below this size can live in a Workspace note; larger text goes to disk. */
export const NOTE_TEXT_LIMIT_BYTES = 100 * 1024;

export function isTextMime(mime: string): boolean {
  const value = mime.toLowerCase();
  return (
    value.startsWith('text/') ||
    value === 'application/json' ||
    value === 'application/xml' ||
    value === 'application/csv' ||
    value === 'application/javascript' ||
    value.endsWith('+json') ||
    value.endsWith('+xml')
  );
}

/** How an imported file is stored. */
export function chooseRepresentation(mime: string, size: number): 'note' | 'textOnDisk' | 'binary' {
  if (!isTextMime(mime)) return 'binary';
  return size <= NOTE_TEXT_LIMIT_BYTES ? 'note' : 'textOnDisk';
}

/** Strict UTF-8 decode for a note; null when the bytes are not text. */
export function noteText(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/**
 * Deterministic, bounded import id: batch + position in the stored manifest +
 * a hash prefix. Stable across retries of the same batch.
 */
export function importIdFor(batchId: string, index: number, sha256: string): string {
  return `${batchId.slice(0, 64)}:${index}:${sha256.slice(0, 16)}`;
}

export interface ExistingImportFile {
  fileId: string;
  sha256?: string;
}

export interface ImportWrite {
  importId: string;
  path: string;
  name: string;
  mime: string;
  size: number;
  sha256: string;
  representation: 'note' | 'textOnDisk' | 'binary';
  /** Decoded text for a note entry. */
  text?: string;
  /** Raw bytes for textOnDisk and binary entries. */
  bytes: Uint8Array;
}

export interface ImportTarget {
  /** Existing Workspace entry at `path`, if any. */
  find(path: string): Promise<ExistingImportFile | null>;
  /** Write a new entry; must throw on failure and never overwrite silently. */
  write(entry: ImportWrite): Promise<{ fileId: string; path: string }>;
}

export interface ImportFlowDeps {
  manifest: BatchManifest;
  ledger: Pick<ImportLedger, 'lookup' | 'begin' | 'confirm'>;
  /** Optional: reserves/commits managed bytes. Omit when the destination is not in the engine budget. */
  storage?: Pick<StorageLedger, 'reserve' | 'commit' | 'release' | 'snapshot'>;
  target: ImportTarget;
  /** Staged bytes by manifest name (engine outbox snapshot). */
  read(name: string): Promise<Uint8Array | null>;
  sha256(bytes: Uint8Array): Promise<string>;
  /** Workspace destination path; defaults to the manifest name. */
  destination?(name: string): string;
}

export type ImportStatus =
  | 'imported'
  | 'reconciled'
  | 'skipped'
  | 'conflict'
  | 'missing'
  | 'hash-mismatch'
  | 'no-space'
  | 'failed';

export interface ImportOutcome {
  importId: string;
  name: string;
  path: string;
  status: ImportStatus;
  fileId?: string;
  reason?: string;
}

export interface ImportBatchResult {
  outcomes: ImportOutcome[];
  /** Entries written by this run. */
  imported: number;
  /** Already applied or reconciled (nothing was written). */
  skipped: number;
  /** Conflict, missing, hash mismatch, no space, or failure. */
  failed: number;
  /** Set when the batch was refused as a whole (already running). */
  error?: string;
}

/**
 * Storage accounting is optional: the engine's ledger covers engine-managed
 * bytes (rootfs, packs, inbox staging). A Workspace import lands in Power
 * storage, which is not part of that budget, so it passes no ledger.
 */
const NO_STORAGE: Pick<StorageLedger, 'reserve' | 'commit' | 'release' | 'snapshot'> = {
  reserve: async (input) => ({
    ok: true,
    reservation: {
      id: String(input.id),
      bytes: Number(input.bytes) || 0,
      purpose: String(input.purpose ?? ''),
      createdAt: 0,
    },
  }),
  commit: async () => ({ ok: false, code: 'NOT_FOUND' }),
  release: async () => ({ ok: false, code: 'NOT_FOUND' }),
  snapshot: () => ({ epoch: '', committed: {}, reservations: [] }),
};

async function reserveImport(
  deps: ImportFlowDeps,
  importId: string,
  bytes: number,
  purpose: string,
): Promise<ReserveResult> {
  const storage = deps.storage ?? NO_STORAGE;
  const result = await storage.reserve({ id: importId, bytes, purpose });
  if (result.ok || result.code !== 'DUPLICATE') return result;
  // A crashed earlier attempt left its reservation: adopt it, it is ours.
  const existing = storage.snapshot().reservations.find((item) => item.id === importId);
  return existing ? { ok: true, reservation: existing } : result;
}

async function importOne(deps: ImportFlowDeps, file: ManifestFile, index: number): Promise<ImportOutcome> {
  const storage = deps.storage ?? NO_STORAGE;
  const path = deps.destination?.(file.name) ?? file.name;
  const importId = importIdFor(deps.manifest.batchId, index, file.sha256);
  const base = { importId, name: file.name, path };
  const known = deps.ledger.lookup(importId);

  if (known?.status === 'applied') {
    // Finish a commit that a crash may have interrupted; NOT_FOUND is fine.
    await storage.commit(importId, file.size);
    return { ...base, status: 'skipped', fileId: known.fileId, reason: 'already imported' };
  }

  const bytes = await deps.read(file.name);
  if (!bytes) return { ...base, status: 'missing', reason: 'the staged file is gone' };
  if (bytes.length !== file.size) {
    return { ...base, status: 'hash-mismatch', reason: 'the file size changed after it was listed' };
  }
  const digest = (await deps.sha256(bytes)).toLowerCase();
  if (digest !== file.sha256.toLowerCase()) {
    return { ...base, status: 'hash-mismatch', reason: 'the file changed after it was listed' };
  }

  const reserved = await reserveImport(deps, importId, file.size, `import ${file.name}`);
  if (!reserved.ok) return { ...base, status: 'no-space', reason: reserved.message };

  const pendingBefore = known?.status === 'pending';
  let wrote = false;
  try {
    if (pendingBefore) {
      const existing = await deps.target.find(path);
      if (existing) {
        if (existing.sha256 && existing.sha256.toLowerCase() === file.sha256.toLowerCase()) {
          // The earlier attempt did write: finish it without writing again.
          await storage.commit(importId, file.size);
          await deps.ledger.confirm(importId, existing.fileId);
          return { ...base, status: 'reconciled', fileId: existing.fileId };
        }
        await storage.release(importId);
        return { ...base, status: 'conflict', reason: 'a different file already exists at the destination' };
      }
    }

    const begun = await deps.ledger.begin({ importId, path, sha256: file.sha256 });
    if (begun.status === 'already_applied') {
      await storage.commit(importId, file.size);
      return { ...base, status: 'skipped', fileId: begun.entry.fileId };
    }
    if (begun.status === 'already_pending' && !pendingBefore) {
      // Another attempt started this import between our lookup and begin.
      await storage.release(importId);
      return { ...base, status: 'conflict', reason: 'another import is already in progress' };
    }

    const representation = chooseRepresentation(file.mime, file.size);
    const text = representation === 'note' ? noteText(bytes) : null;
    const write: ImportWrite = {
      importId,
      path,
      name: file.name,
      mime: file.mime,
      size: file.size,
      sha256: file.sha256,
      representation: representation === 'note' && text === null ? 'binary' : representation,
      bytes,
      ...(text !== null ? { text } : {}),
    };
    const saved = await deps.target.write(write);
    wrote = true;
    await deps.ledger.confirm(importId, saved.fileId);
    await storage.commit(importId, file.size);
    return { ...base, status: 'imported', fileId: saved.fileId };
  } catch (error) {
    // Before the write nothing changed; keep the reservation after it so the
    // next run can reconcile instead of importing a second copy.
    if (!wrote) await storage.release(importId).catch(() => undefined);
    return { ...base, status: 'failed', reason: (error as Error)?.message ?? 'import failed' };
  }
}

/** Batches currently importing in this process: one run per batch. */
const runningBatches = new Set<string>();

export async function runOutboxImport(deps: ImportFlowDeps): Promise<ImportBatchResult> {
  const nothing = { outcomes: [] as ImportOutcome[], imported: 0, skipped: 0, failed: 0 };
  if (runningBatches.has(deps.manifest.batchId)) {
    return { ...nothing, error: 'This batch is already being imported.' };
  }
  runningBatches.add(deps.manifest.batchId);
  try {
    const outcomes: ImportOutcome[] = [];
    for (const [index, file] of deps.manifest.files.entries()) {
      outcomes.push(await importOne(deps, file, index));
    }
    const count = (statuses: ImportStatus[]) =>
      outcomes.filter((outcome) => statuses.includes(outcome.status)).length;
    return {
      outcomes,
      imported: count(['imported']),
      skipped: count(['skipped', 'reconciled']),
      failed: count(['conflict', 'missing', 'hash-mismatch', 'no-space', 'failed']),
    };
  } finally {
    runningBatches.delete(deps.manifest.batchId);
  }
}
