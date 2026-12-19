/**
 * Applied-import ledger: the Power-side memory of which outbox imports have
 * already been committed to the Workspace.
 *
 * The engine deletes an outbox copy only after Power acknowledges an import,
 * but crashes and retries can happen on either side of that acknowledgement.
 * Every import therefore carries an id, and this ledger answers three
 * questions after a restart:
 *
 *   - applied   -> the import already reached the Workspace: retrying is a no-op;
 *   - pending   -> an attempt started but was never confirmed: the caller must
 *                  reconcile (does the target file with the expected hash exist?)
 *                  before retrying, never blindly import again;
 *   - absent    -> safe to start.
 *
 * Entries are bounded by age (30 days) and count (500). Writes are serialized,
 * and an entry is only visible after its write succeeds: a failed write never
 * reports an import as recorded. The store is injected, so the same logic runs
 * against the real file adapter (lib/importLedgerStore.ts) and in tests.
 */

export const IMPORT_LEDGER_VERSION = 1;
/** Old entries are useless for dedupe and only grow the file. */
export const IMPORT_LEDGER_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
/** Bounded so the ledger stays a small file on a phone. */
export const IMPORT_LEDGER_MAX_ENTRIES = 500;

const MAX_ID_CHARS = 128;
const MAX_PATH_CHARS = 512;
const MAX_HASH_CHARS = 128;

export type ImportLedgerStatus = 'pending' | 'applied';

export interface ImportLedgerEntry {
  /** Stable id from the engine/Power import request. */
  importId: string;
  /** Destination path in the Workspace. */
  path: string;
  /** SHA-256 (hex) of the imported bytes, for reconciliation. */
  sha256: string;
  status: ImportLedgerStatus;
  /** When the import was first recorded (ms). */
  startedAt: number;
  /** When the Workspace commit was confirmed (ms); applied entries only. */
  appliedAt?: number;
  /** Workspace file id created by the import, when known. */
  fileId?: string;
}

export interface LedgerStore {
  read(): Promise<string | null>;
  write(text: string): Promise<void>;
}

export type BeginResult =
  | { status: 'started'; entry: ImportLedgerEntry }
  | { status: 'already_pending'; entry: ImportLedgerEntry }
  | { status: 'already_applied'; entry: ImportLedgerEntry };

export class ImportLedgerCorruptError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImportLedgerCorruptError';
  }
}

function cleanId(value: unknown): string | null {
  const text = String(value ?? '').trim();
  return text && text.length <= MAX_ID_CHARS ? text : null;
}

function timestamp(value: unknown): number | undefined {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : undefined;
}

function parseEntry(raw: unknown): ImportLedgerEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  const importId = cleanId(item.importId);
  const path = typeof item.path === 'string' ? item.path.trim().slice(0, MAX_PATH_CHARS) : '';
  const sha256 = typeof item.sha256 === 'string' ? item.sha256.trim().slice(0, MAX_HASH_CHARS) : '';
  const status = item.status === 'applied' ? 'applied' : item.status === 'pending' ? 'pending' : null;
  const startedAt = timestamp(item.startedAt);
  if (!importId || !path || !sha256 || !status || !startedAt) return null;
  const appliedAt = status === 'applied' ? timestamp(item.appliedAt) : undefined;
  if (status === 'applied' && !appliedAt) return null;
  return {
    importId,
    path,
    sha256,
    status,
    startedAt,
    ...(appliedAt ? { appliedAt } : {}),
    ...(typeof item.fileId === 'string' && item.fileId.trim()
      ? { fileId: item.fileId.trim().slice(0, MAX_ID_CHARS) }
      : {}),
  };
}

export function serializeLedger(entries: ImportLedgerEntry[]): string {
  return JSON.stringify({ version: IMPORT_LEDGER_VERSION, entries });
}

/**
 * Parse a ledger file. A malformed envelope throws (the caller must surface it
 * and keep the raw file); individual malformed entries are skipped and counted
 * so nothing disappears silently.
 */
export function parseLedger(text: string): { entries: ImportLedgerEntry[]; discarded: number } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new ImportLedgerCorruptError('The import ledger is not valid JSON.');
  }
  if (!raw || typeof raw !== 'object') {
    throw new ImportLedgerCorruptError('The import ledger has an unsupported shape.');
  }
  const envelope = raw as Record<string, unknown>;
  if (envelope.version !== IMPORT_LEDGER_VERSION || !Array.isArray(envelope.entries)) {
    throw new ImportLedgerCorruptError('The import ledger has an unsupported version or shape.');
  }
  const byId = new Map<string, ImportLedgerEntry>();
  let discarded = 0;
  for (const item of envelope.entries) {
    const entry = parseEntry(item);
    if (!entry) {
      discarded += 1;
      continue;
    }
    byId.set(entry.importId, entry);
  }
  return { entries: [...byId.values()], discarded };
}

/** Drop expired entries, then the oldest entries above the count cap. */
function bounded(entries: ImportLedgerEntry[], now: number): ImportLedgerEntry[] {
  const alive = entries.filter(
    (entry) => now - (entry.appliedAt ?? entry.startedAt) < IMPORT_LEDGER_RETENTION_MS,
  );
  if (alive.length <= IMPORT_LEDGER_MAX_ENTRIES) return alive;
  const keep = new Set(
    [...alive]
      .sort((a, b) => (b.appliedAt ?? b.startedAt) - (a.appliedAt ?? a.startedAt))
      .slice(0, IMPORT_LEDGER_MAX_ENTRIES)
      .map((entry) => entry.importId),
  );
  return alive.filter((entry) => keep.has(entry.importId));
}

export class ImportLedger {
  private entries = new Map<string, ImportLedgerEntry>();
  /** Entries skipped while loading a damaged file (reported to the caller). */
  discarded = 0;
  /** Serializes every mutation so two imports cannot interleave writes. */
  private queue: Promise<unknown> = Promise.resolve();

  private constructor(
    private readonly store: LedgerStore,
    private readonly now: () => number,
  ) {}

  static async load(store: LedgerStore, now: () => number = Date.now): Promise<ImportLedger> {
    const ledger = new ImportLedger(store, now);
    const text = await store.read();
    if (text !== null && text.trim()) {
      const parsed = parseLedger(text);
      ledger.discarded = parsed.discarded;
      for (const entry of parsed.entries) ledger.entries.set(entry.importId, entry);
    }
    // Prune in memory only: loading must never rewrite the file (a crash during
    // load would otherwise corrupt a valid ledger). The next mutation persists.
    ledger.entries = new Map(
      bounded([...ledger.entries.values()], now()).map((entry) => [entry.importId, entry]),
    );
    return ledger;
  }

  lookup(importId: string): ImportLedgerEntry | undefined {
    return this.fresh(this.entries.get(importId));
  }

  /** Entries oldest first, as stored. */
  entriesSnapshot(): ImportLedgerEntry[] {
    return [...this.entries.values()];
  }

  size(): number {
    return this.entries.size;
  }

  begin(input: { importId: string; path: string; sha256: string }): Promise<BeginResult> {
    const importId = cleanId(input.importId);
    const path = String(input.path ?? '').trim().slice(0, MAX_PATH_CHARS);
    const sha256 = String(input.sha256 ?? '').trim().slice(0, MAX_HASH_CHARS);
    if (!importId || !path || !sha256) {
      return Promise.reject(new Error('importId, path and sha256 are required'));
    }
    return this.run(async () => {
      const existing = this.fresh(this.entries.get(importId));
      if (existing) {
        return { status: existing.status === 'applied' ? 'already_applied' : 'already_pending', entry: existing };
      }
      const entry: ImportLedgerEntry = {
        importId,
        path,
        sha256,
        status: 'pending',
        startedAt: this.now(),
      };
      await this.commit((draft) => {
        draft.set(importId, entry);
      });
      return { status: 'started', entry };
    });
  }

  /** Mark a pending import as committed. Returns null for an unknown id. */
  confirm(importId: string, fileId?: string): Promise<ImportLedgerEntry | null> {
    const id = cleanId(importId);
    if (!id) return Promise.resolve(null);
    return this.run(async () => {
      const existing = this.fresh(this.entries.get(id));
      if (!existing) return null;
      if (existing.status === 'applied') return existing;
      const entry: ImportLedgerEntry = {
        ...existing,
        status: 'applied',
        appliedAt: this.now(),
        ...(fileId ? { fileId: fileId.slice(0, MAX_ID_CHARS) } : {}),
      };
      await this.commit((draft) => {
        draft.set(id, entry);
      });
      return entry;
    });
  }

  /** Persist current retention/caps. Returns how many entries were dropped. */
  prune(): Promise<number> {
    return this.run(async () => {
      const before = this.entries.size;
      await this.commit(() => undefined);
      return before - this.entries.size;
    });
  }

  /** An entry is only meaningful inside the retention window. */
  private fresh(entry: ImportLedgerEntry | undefined): ImportLedgerEntry | undefined {
    if (!entry) return undefined;
    return this.now() - (entry.appliedAt ?? entry.startedAt) < IMPORT_LEDGER_RETENTION_MS ? entry : undefined;
  }

  private run<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task, task);
    this.queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  /**
   * Apply a mutation to a copy, persist it, and only then publish it. A failed
   * write leaves the in-memory ledger exactly as it was.
   */
  private async commit(mutate: (draft: Map<string, ImportLedgerEntry>) => void): Promise<void> {
    const draft = new Map(this.entries);
    mutate(draft);
    const nextEntries = bounded([...draft.values()], this.now());
    const next = new Map(nextEntries.map((entry) => [entry.importId, entry]));
    const text = serializeLedger(nextEntries);
    if (text === serializeLedger([...this.entries.values()])) return;
    await this.store.write(text);
    this.entries = next;
  }
}
