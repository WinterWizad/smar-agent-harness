/**
 * Storage reservation ledger for the Linux environment.
 *
 * One authority accounts for every managed byte: installs, rootfs
 * provisioning, imports and inbox batches reserve space before they start,
 * then commit the real size or release the rest. Without this, parallel jobs
 * each pass a "is there space?" check and together blow the budget.
 *
 * Guarantees:
 *  - reserve/commit/release are serialized; two callers never see the same
 *    free space;
 *  - state is written before it is reported: a failed write changes nothing;
 *  - reservations from an old engine epoch are dropped on load (their jobs
 *    are dead), while committed usage is kept;
 *  - reservations older than the stale window are recoverable;
 *  - a reserve is refused when the soft budget or the device free-space
 *    reserve would be crossed, with the shortfall reported;
 *  - committed usage is never silently reduced: only commit/release of an
 *    existing reservation moves bytes.
 *
 * Pure logic with an injected store/clock/free-space reader so the Kotlin
 * engine can mirror it and smoke checks can run it without a device.
 */
import { LIMITS } from './protocol';

export const STORAGE_LEDGER_VERSION = 1;
/** Keeps the persisted ledger small on a phone. */
export const MAX_STORAGE_RESERVATIONS = 64;
/** One committed allocation per pack/import; more than this is corruption. */
export const MAX_COMMITTED_ALLOCATIONS = 256;

export interface StorageReservation {
  id: string;
  bytes: number;
  purpose: string;
  createdAt: number;
}

export interface StorageLedgerState {
  /** Engine epoch that owns the reservations. */
  epoch: string;
  /** Committed managed bytes, keyed by allocation id (pack, import, ...). */
  committed: Record<string, number>;
  reservations: StorageReservation[];
}

export interface StorageLimits {
  softBudgetBytes: number;
  deviceReserveBytes: number;
  /** Reservations older than this are recoverable after a crash. */
  staleReservationMs: number;
}

export const STORAGE_LIMITS: StorageLimits = {
  softBudgetBytes: LIMITS.storageSoftBudgetBytes,
  deviceReserveBytes: LIMITS.deviceFreeReserveBytes,
  staleReservationMs: 30 * 60_000,
};

export interface StorageLedgerStore {
  read(): Promise<string | null>;
  write(text: string): Promise<void>;
}

export interface StorageLedgerOptions {
  /** Current engine epoch; reservations from another epoch are discarded on load. */
  epoch: string;
  limits?: Partial<StorageLimits>;
  now?: () => number;
  /** Current device free bytes. Omitted in tests that do not exercise it. */
  freeBytes?: () => number;
}

export type StorageFailure = 'INVALID' | 'DUPLICATE' | 'BUDGET' | 'DEVICE_SPACE' | 'LIMIT';

export type ReserveResult =
  | { ok: true; reservation: StorageReservation }
  | { ok: false; code: StorageFailure; message: string; shortfall?: number };

export type CommitResult =
  | { ok: true; committed: number; released: number; capped: boolean }
  | { ok: false; code: 'NOT_FOUND' | 'CONFLICT' };

export type ReleaseResult = { ok: true; released: number } | { ok: false; code: 'NOT_FOUND' };

export type StorageLevel = 'ok' | 'warning' | 'critical' | 'over';

export class StorageLedgerCorruptError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StorageLedgerCorruptError';
  }
}

function cleanId(value: unknown): string | null {
  const id = String(value ?? '').trim();
  if (!id || id.length > 128) return null;
  if (/[\u0000-\u001f\u007f]/.test(id)) return null;
  return id;
}

function positiveInt(value: unknown): number | null {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

function cleanEpoch(value: unknown): string {
  const epoch = String(value ?? '').trim();
  return epoch ? epoch.slice(0, 128) : 'unknown';
}

function parseReservation(raw: unknown): StorageReservation | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const item = raw as Record<string, unknown>;
  const id = cleanId(item.id);
  const bytes = positiveInt(item.bytes);
  const createdAt = Number(item.createdAt);
  if (!id || bytes === null || !Number.isFinite(createdAt) || createdAt <= 0) return null;
  return {
    id,
    bytes,
    purpose: String(item.purpose ?? '').trim().slice(0, 200),
    createdAt,
  };
}

export function serializeStorageLedger(state: StorageLedgerState): string {
  return JSON.stringify({
    version: STORAGE_LEDGER_VERSION,
    epoch: state.epoch,
    committed: state.committed,
    reservations: state.reservations.map(({ id, bytes, purpose, createdAt }) => ({ id, bytes, purpose, createdAt })),
  });
}

/**
 * Parse a persisted ledger. A malformed envelope throws (keep the raw file);
 * malformed or duplicate entries are skipped and counted; the reservation
 * count is capped by keeping the newest entries.
 */
export function parseStorageLedger(text: string): { state: StorageLedgerState; discarded: number } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new StorageLedgerCorruptError('The storage ledger is not valid JSON.');
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new StorageLedgerCorruptError('The storage ledger has an unsupported shape.');
  }
  const envelope = raw as Record<string, unknown>;
  if (envelope.version !== STORAGE_LEDGER_VERSION || !Array.isArray(envelope.reservations)) {
    throw new StorageLedgerCorruptError('The storage ledger has an unsupported version or shape.');
  }
  if (!envelope.committed || typeof envelope.committed !== 'object' || Array.isArray(envelope.committed)) {
    throw new StorageLedgerCorruptError('The storage ledger has an invalid committed-allocation map.');
  }
  const committed: Record<string, number> = {};
  for (const [key, value] of Object.entries(envelope.committed as Record<string, unknown>)) {
    const id = cleanId(key);
    const bytes = positiveInt(value);
    // Undercounting committed usage would allow overcommit: reject the file.
    if (!id || bytes === null) throw new StorageLedgerCorruptError('The storage ledger has an invalid committed allocation.');
    if (Object.keys(committed).length >= MAX_COMMITTED_ALLOCATIONS) {
      throw new StorageLedgerCorruptError(`The storage ledger has more than ${MAX_COMMITTED_ALLOCATIONS} committed allocations.`);
    }
    committed[id] = bytes;
  }
  const byId = new Map<string, StorageReservation>();
  let discarded = 0;
  for (const item of envelope.reservations) {
    const reservation = parseReservation(item);
    if (!reservation || byId.has(reservation.id)) {
      discarded += 1;
      continue;
    }
    byId.set(reservation.id, reservation);
  }
  let reservations = [...byId.values()];
  if (reservations.length > MAX_STORAGE_RESERVATIONS) {
    discarded += reservations.length - MAX_STORAGE_RESERVATIONS;
    reservations = reservations
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, MAX_STORAGE_RESERVATIONS)
      .sort((a, b) => a.createdAt - b.createdAt);
  }
  return { state: { epoch: cleanEpoch(envelope.epoch), committed, reservations }, discarded };
}

export class StorageLedger {
  private state: StorageLedgerState;
  private readonly limits: StorageLimits;
  private readonly now: () => number;
  private readonly freeBytes: (() => number) | undefined;
  private queue: Promise<unknown> = Promise.resolve();
  /** Entries skipped while loading a damaged file (reported to the caller). */
  discarded = 0;

  private constructor(
    private readonly store: StorageLedgerStore,
    options: StorageLedgerOptions,
    state: StorageLedgerState,
  ) {
    this.state = state;
    this.limits = {
      softBudgetBytes: positiveInt(options.limits?.softBudgetBytes) ?? STORAGE_LIMITS.softBudgetBytes,
      deviceReserveBytes: positiveInt(options.limits?.deviceReserveBytes) ?? STORAGE_LIMITS.deviceReserveBytes,
      staleReservationMs: positiveInt(options.limits?.staleReservationMs) ?? STORAGE_LIMITS.staleReservationMs,
    };
    this.now = options.now ?? Date.now;
    this.freeBytes = options.freeBytes;
  }

  static async load(store: StorageLedgerStore, options: StorageLedgerOptions): Promise<StorageLedger> {
    const epoch = cleanEpoch(options.epoch);
    const text = await store.read();
    let state: StorageLedgerState = { epoch, committed: {}, reservations: [] };
    let discarded = 0;
    if (text !== null && text.trim()) {
      const parsed = parseStorageLedger(text);
      discarded = parsed.discarded;
      state = parsed.state;
      if (state.epoch !== epoch) {
        // The engine restarted: running jobs from the old epoch are gone.
        state = { epoch, committed: state.committed, reservations: [] };
      }
    }
    const ledger = new StorageLedger(store, options, state);
    ledger.discarded = discarded;
    // Expire stale entries in memory; the next mutation persists the cleanup.
    const now = ledger.now();
    ledger.state = {
      ...ledger.state,
      reservations: ledger.state.reservations.filter(
        (reservation) => now - reservation.createdAt < ledger.limits.staleReservationMs,
      ),
    };
    return ledger;
  }

  snapshot(): StorageLedgerState {
    return {
      epoch: this.state.epoch,
      committed: { ...this.state.committed },
      reservations: this.state.reservations.map((reservation) => ({ ...reservation })),
    };
  }

  usedBytes(): number {
    return Object.values(this.state.committed).reduce((sum, bytes) => sum + bytes, 0);
  }

  reservedBytes(): number {
    return this.state.reservations.reduce((sum, reservation) => sum + reservation.bytes, 0);
  }

  /** Committed + reserved: what the budget is checked against. */
  claimedBytes(): number {
    return this.usedBytes() + this.reservedBytes();
  }

  availableBytes(): number {
    return Math.max(0, this.limits.softBudgetBytes - this.claimedBytes());
  }

  budgetBytes(): number {
    return this.limits.softBudgetBytes;
  }

  level(): StorageLevel {
    const ratio = this.claimedBytes() / this.limits.softBudgetBytes;
    if (ratio > 1) return 'over';
    if (ratio >= 0.9) return 'critical';
    if (ratio >= 0.75) return 'warning';
    return 'ok';
  }

  reserve(input: { id: unknown; bytes: unknown; purpose?: unknown }): Promise<ReserveResult> {
    const id = cleanId(input.id);
    const bytes = positiveInt(input.bytes);
    if (!id || bytes === null) {
      return Promise.resolve({ ok: false, code: 'INVALID', message: 'A reservation needs a short id and a positive byte count.' });
    }
    const purpose = String(input.purpose ?? '').trim().slice(0, 200);
    return this.run(async () => {
      if (this.state.committed[id] !== undefined) {
        return { ok: false, code: 'DUPLICATE', message: `"${id}" already holds committed storage.` };
      }
      if (this.state.reservations.some((reservation) => reservation.id === id)) {
        return { ok: false, code: 'DUPLICATE', message: `Reservation "${id}" already exists.` };
      }
      if (this.state.reservations.length >= MAX_STORAGE_RESERVATIONS) {
        return { ok: false, code: 'LIMIT', message: `Too many reservations (max ${MAX_STORAGE_RESERVATIONS}).` };
      }
      const budgetShortfall = this.claimedBytes() + bytes - this.limits.softBudgetBytes;
      if (budgetShortfall > 0) {
        return {
          ok: false,
          code: 'BUDGET',
          message: `Storage budget exceeded by ${budgetShortfall} bytes.`,
          shortfall: budgetShortfall,
        };
      }
      const free = this.freeBytes?.();
      if (free !== undefined) {
        const spaceShortfall = this.limits.deviceReserveBytes - (free - bytes);
        if (spaceShortfall > 0) {
          return {
            ok: false,
            code: 'DEVICE_SPACE',
            message: `The phone would fall below its free-space reserve by ${spaceShortfall} bytes.`,
            shortfall: spaceShortfall,
          };
        }
      }
      const reservation: StorageReservation = { id, bytes, purpose, createdAt: this.now() };
      await this.persist({
        ...this.state,
        reservations: [...this.state.reservations, reservation],
      });
      return { ok: true, reservation };
    });
  }

  /**
   * Finish a reservation: `actualBytes` (default: the reserved amount) becomes
   * committed usage and the rest is released. An actual size above the
   * reservation is capped at it and reported, never silently charged.
   */
  commit(id: string, actualBytes?: number): Promise<CommitResult> {
    const clean = cleanId(id);
    if (!clean) return Promise.resolve({ ok: false, code: 'NOT_FOUND' });
    return this.run(async () => {
      const reservation = this.state.reservations.find((item) => item.id === clean);
      if (!reservation) return { ok: false, code: 'NOT_FOUND' } as const;
      if (this.state.committed[clean] !== undefined) {
        // Reusing an id that still holds committed bytes would lose them.
        return { ok: false, code: 'CONFLICT' } as const;
      }
      const requested = actualBytes === undefined ? reservation.bytes : Math.max(0, Math.floor(Number(actualBytes) || 0));
      const committed = Math.min(reservation.bytes, requested);
      await this.persist({
        ...this.state,
        committed: committed > 0 ? { ...this.state.committed, [clean]: committed } : this.state.committed,
        reservations: this.state.reservations.filter((item) => item.id !== clean),
      });
      return { ok: true as const, committed, released: reservation.bytes - committed, capped: requested > reservation.bytes };
    });
  }

  /** Free committed bytes when their owner is removed (pack uninstall, import delete). */
  releaseCommitted(id: string): Promise<ReleaseResult> {
    const clean = cleanId(id);
    if (!clean) return Promise.resolve({ ok: false, code: 'NOT_FOUND' });
    return this.run(async () => {
      const released = this.state.committed[clean];
      if (released === undefined) return { ok: false, code: 'NOT_FOUND' } as const;
      const committed = { ...this.state.committed };
      delete committed[clean];
      await this.persist({ ...this.state, committed });
      return { ok: true as const, released };
    });
  }

  release(id: string): Promise<ReleaseResult> {
    const clean = cleanId(id);
    if (!clean) return Promise.resolve({ ok: false, code: 'NOT_FOUND' });
    return this.run(async () => {
      const reservation = this.state.reservations.find((item) => item.id === clean);
      if (!reservation) return { ok: false, code: 'NOT_FOUND' } as const;
      await this.persist({
        ...this.state,
        reservations: this.state.reservations.filter((item) => item.id !== clean),
      });
      return { ok: true as const, released: reservation.bytes };
    });
  }

  /** Persist the stale-reservation cleanup. Returns how many were dropped. */
  recover(): Promise<number> {
    return this.run(async () => {
      const now = this.now();
      const kept = this.state.reservations.filter(
        (reservation) => now - reservation.createdAt < this.limits.staleReservationMs,
      );
      const dropped = this.state.reservations.length - kept.length;
      if (dropped) await this.persist({ ...this.state, reservations: kept });
      return dropped;
    });
  }

  private run<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task, task);
    this.queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  /** Persist first, publish second: a failed write leaves the ledger unchanged. */
  private async persist(next: StorageLedgerState): Promise<void> {
    const text = serializeStorageLedger(next);
    if (text === serializeStorageLedger(this.state)) return;
    await this.store.write(text);
    this.state = next;
  }
}
