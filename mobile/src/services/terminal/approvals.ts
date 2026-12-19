/**
 * Approval requests: the lifecycle of a user decision that lets an agent
 * affect something outside the Linux environment (import a file, overwrite a
 * Workspace path, upload, open a private-network origin, enter a password,
 * reset the engine, remove a pack, stage inbox files).
 *
 * Rules this module enforces:
 *  - every request is bound to a hash of its exact target; a decision for a
 *    different target is refused and the request is invalidated;
 *  - requests expire (default 5 minutes) and expiry means deny; an approval
 *    that is never consumed also lapses;
 *  - an approval is single-use: `consume` succeeds exactly once per request;
 *  - pending requests survive Power restarts (the engine stores them) and are
 *    re-read on reconnect; a decision is applied only after revalidation;
 *  - every mutation is persisted before it is reported, and concurrent
 *    decisions are serialized so a request can never be approved twice.
 *
 * Pure logic with an injected store and clock; the Kotlin engine mirrors it.
 */
import { APPROVAL_MACHINE, assertTransition, type ApprovalState } from './protocol';

export const APPROVAL_BOOK_VERSION = 1;
/** Live (pending or approved-but-unused) requests at once. */
export const MAX_APPROVALS = 32;
/** Total persisted records, including settled ones kept for audit. */
export const MAX_STORED_APPROVALS = 64;
export const APPROVAL_TTL_MS = 5 * 60_000;
/** How long a settled request stays in the file for the audit trail. */
export const APPROVAL_RETENTION_MS = 10 * 60_000;
const MAX_TTL_MS = 60 * 60_000;
const MAX_SUMMARY_CHARS = 200;
const MAX_HASH_CHARS = 128;

export const APPROVAL_KINDS = [
  'import',
  'overwrite',
  'upload',
  'private-network',
  'payment',
  'password',
  'engine-reset',
  'pack-removal',
  'inbox-staging',
] as const;
export type ApprovalKind = (typeof APPROVAL_KINDS)[number];

export interface ApprovalRequest {
  approvalId: string;
  kind: ApprovalKind;
  /** Hash of the exact target (path+size+SHA, URL, file hash). Never a secret. */
  requestHash: string;
  /** Short human summary for the card; must not contain secrets. */
  summary: string;
  state: ApprovalState;
  createdAt: number;
  expiresAt: number;
  decidedAt?: number;
  /** True after the approval was applied; it can never be applied again. */
  consumed: boolean;
}

export interface ApprovalStore {
  read(): Promise<string | null>;
  write(text: string): Promise<void>;
}

export interface ApprovalBookOptions {
  now?: () => number;
  ttlMs?: number;
}

export type RequestResult =
  | { ok: true; request: ApprovalRequest }
  | { ok: false; code: 'INVALID' | 'DUPLICATE' | 'LIMIT' };

export type DecisionResult =
  | { ok: true; request: ApprovalRequest }
  | { ok: false; code: 'NOT_FOUND' | 'NOT_PENDING' | 'EXPIRED' | 'HASH_MISMATCH'; request?: ApprovalRequest };

export type ConsumeResult =
  | { ok: true; request: ApprovalRequest }
  | { ok: false; code: 'NOT_FOUND' | 'NOT_APPROVED' | 'ALREADY_CONSUMED' | 'EXPIRED' | 'HASH_MISMATCH' };

export class ApprovalBookCorruptError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ApprovalBookCorruptError';
  }
}

function cleanId(value: unknown): string | null {
  const id = String(value ?? '').trim();
  if (!id || id.length > 128) return null;
  if (/[\u0000-\u001f\u007f]/.test(id)) return null;
  return id;
}

function cleanHash(value: unknown): string | null {
  const hash = String(value ?? '').trim();
  if (!hash || hash.length > MAX_HASH_CHARS) return null;
  if (/[\u0000-\u001f\u007f\s]/.test(hash)) return null;
  return hash;
}

function isKind(value: unknown): value is ApprovalKind {
  return APPROVAL_KINDS.includes(value as ApprovalKind);
}

function clampTtl(value: unknown, fallback: number): number {
  const ttl = Math.floor(Number(value));
  if (!Number.isFinite(ttl) || ttl <= 0) return fallback;
  return Math.min(MAX_TTL_MS, Math.max(1000, ttl));
}

function isLive(request: ApprovalRequest): boolean {
  return request.state === 'pending' || (request.state === 'approved' && !request.consumed);
}

export function parseApprovalRequest(raw: unknown): ApprovalRequest | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const item = raw as Record<string, unknown>;
  const approvalId = cleanId(item.approvalId);
  const kind = isKind(item.kind) ? item.kind : null;
  const requestHash = cleanHash(item.requestHash);
  const state = APPROVAL_MACHINE.states.find((candidate) => candidate === item.state);
  const createdAt = Number(item.createdAt);
  const expiresAt = Number(item.expiresAt);
  if (!approvalId || !kind || !requestHash || !state) return null;
  if (!Number.isFinite(createdAt) || createdAt <= 0 || !Number.isFinite(expiresAt) || expiresAt <= createdAt) return null;
  const consumed = item.consumed === true;
  if (consumed && state !== 'approved') return null;
  const decidedAt = Number(item.decidedAt);
  return {
    approvalId,
    kind,
    requestHash,
    summary: String(item.summary ?? '').trim().slice(0, MAX_SUMMARY_CHARS),
    state,
    createdAt,
    expiresAt,
    ...(Number.isFinite(decidedAt) && decidedAt > 0 ? { decidedAt } : {}),
    consumed,
  };
}

export function serializeApprovalBook(requests: ApprovalRequest[]): string {
  return JSON.stringify({
    version: APPROVAL_BOOK_VERSION,
    requests: requests.map(({ approvalId, kind, requestHash, summary, state, createdAt, expiresAt, decidedAt, consumed }) => ({
      approvalId,
      kind,
      requestHash,
      summary,
      state,
      createdAt,
      expiresAt,
      ...(decidedAt !== undefined ? { decidedAt } : {}),
      consumed,
    })),
  });
}

/**
 * Parse a persisted book. A malformed envelope throws (keep the raw file);
 * malformed or duplicate entries are counted and skipped; the record count is
 * capped by keeping live and newest requests.
 */
export function parseApprovalBook(text: string): { requests: ApprovalRequest[]; discarded: number } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new ApprovalBookCorruptError('The approval book is not valid JSON.');
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ApprovalBookCorruptError('The approval book has an unsupported shape.');
  }
  const envelope = raw as Record<string, unknown>;
  if (envelope.version !== APPROVAL_BOOK_VERSION || !Array.isArray(envelope.requests)) {
    throw new ApprovalBookCorruptError('The approval book has an unsupported version or shape.');
  }
  const byId = new Map<string, ApprovalRequest>();
  let discarded = 0;
  for (const entry of envelope.requests) {
    const request = parseApprovalRequest(entry);
    if (!request || byId.has(request.approvalId)) {
      discarded += 1;
      continue;
    }
    byId.set(request.approvalId, request);
  }
  let requests = [...byId.values()];
  if (requests.length > MAX_STORED_APPROVALS) {
    discarded += requests.length - MAX_STORED_APPROVALS;
    requests = requests
      .sort((a, b) => Number(isLive(b)) - Number(isLive(a)) || b.createdAt - a.createdAt)
      .slice(0, MAX_STORED_APPROVALS)
      .sort((a, b) => a.createdAt - b.createdAt);
  }
  return { requests, discarded };
}

export class ApprovalBook {
  private requests: ApprovalRequest[];
  private readonly store: ApprovalStore;
  private readonly now: () => number;
  private readonly ttlMs: number;
  private queue: Promise<unknown> = Promise.resolve();
  /** Entries skipped while loading a damaged file (reported to the caller). */
  discarded = 0;

  private constructor(store: ApprovalStore, now: () => number, ttlMs: number, requests: ApprovalRequest[]) {
    this.store = store;
    this.now = now;
    this.ttlMs = ttlMs;
    this.requests = requests;
  }

  static async load(store: ApprovalStore, options: ApprovalBookOptions = {}): Promise<ApprovalBook> {
    const now = options.now ?? Date.now;
    const ttlMs = clampTtl(options.ttlMs, APPROVAL_TTL_MS);
    let requests: ApprovalRequest[] = [];
    let discarded = 0;
    const text = await store.read();
    if (text !== null && text.trim()) {
      const parsed = parseApprovalBook(text);
      requests = parsed.requests;
      discarded = parsed.discarded;
    }
    const book = new ApprovalBook(store, now, ttlMs, requests);
    book.discarded = discarded;
    // Lapsed requests are marked in memory (default deny); the next mutation
    // persists the cleanup.
    book.requests = book.requests.map((request) => book.settle(request));
    return book;
  }

  peek(approvalId: string): ApprovalRequest | undefined {
    const id = cleanId(approvalId);
    return id ? this.requests.find((request) => request.approvalId === id) : undefined;
  }

  all(): ApprovalRequest[] {
    return this.requests.map((request) => ({ ...request }));
  }

  live(): ApprovalRequest[] {
    return this.requests.filter(isLive).map((request) => ({ ...request }));
  }

  request(input: {
    approvalId: unknown;
    kind: unknown;
    requestHash: unknown;
    summary?: unknown;
    ttlMs?: unknown;
  }): Promise<RequestResult> {
    const approvalId = cleanId(input.approvalId);
    const kind = isKind(input.kind) ? input.kind : null;
    const requestHash = cleanHash(input.requestHash);
    if (!approvalId || !kind || !requestHash) return Promise.resolve({ ok: false, code: 'INVALID' });
    const summary = String(input.summary ?? '').trim().slice(0, MAX_SUMMARY_CHARS);
    const ttlMs = clampTtl(input.ttlMs, this.ttlMs);
    return this.run(async () => {
      if (this.requests.some((request) => request.approvalId === approvalId)) {
        return { ok: false, code: 'DUPLICATE' } as const;
      }
      if (this.requests.filter(isLive).length >= MAX_APPROVALS) {
        return { ok: false, code: 'LIMIT' } as const;
      }
      const createdAt = this.now();
      const request: ApprovalRequest = {
        approvalId,
        kind,
        requestHash,
        summary,
        state: 'pending',
        createdAt,
        expiresAt: createdAt + ttlMs,
        consumed: false,
      };
      await this.persist([...this.requests, request]);
      return { ok: true as const, request };
    });
  }

  decide(approvalId: string, decision: 'approved' | 'denied', targetHash: string): Promise<DecisionResult> {
    const id = cleanId(approvalId);
    const hash = cleanHash(targetHash);
    return this.run(async () => {
      const request = id ? this.requests.find((item) => item.approvalId === id) : undefined;
      if (!request) return { ok: false, code: 'NOT_FOUND' } as const;
      if (request.state !== 'pending') return { ok: false, code: 'NOT_PENDING', request } as const;
      const now = this.now();
      if (now >= request.expiresAt) {
        const next = this.settle(request, now);
        await this.persist(this.replace(next));
        return { ok: false, code: 'EXPIRED', request: next } as const;
      }
      if (!hash || hash !== request.requestHash) {
        assertTransition(APPROVAL_MACHINE, request.state, 'invalidated');
        const next: ApprovalRequest = { ...request, state: 'invalidated', decidedAt: now };
        await this.persist(this.replace(next));
        return { ok: false, code: 'HASH_MISMATCH', request: next } as const;
      }
      assertTransition(APPROVAL_MACHINE, request.state, decision);
      const next: ApprovalRequest = { ...request, state: decision, decidedAt: now };
      await this.persist(this.replace(next));
      return { ok: true as const, request: next };
    });
  }

  consume(approvalId: string, targetHash: string): Promise<ConsumeResult> {
    const id = cleanId(approvalId);
    const hash = cleanHash(targetHash);
    return this.run(async () => {
      const request = id ? this.requests.find((item) => item.approvalId === id) : undefined;
      if (!request) return { ok: false, code: 'NOT_FOUND' } as const;
      if (request.state !== 'approved') return { ok: false, code: 'NOT_APPROVED' } as const;
      if (request.consumed) return { ok: false, code: 'ALREADY_CONSUMED' } as const;
      const now = this.now();
      if (now >= request.expiresAt) {
        const next = this.settle(request, now);
        await this.persist(this.replace(next));
        return { ok: false, code: 'EXPIRED' } as const;
      }
      if (!hash || hash !== request.requestHash) {
        assertTransition(APPROVAL_MACHINE, 'approved', 'invalidated');
        const next: ApprovalRequest = { ...request, state: 'invalidated', decidedAt: now };
        await this.persist(this.replace(next));
        return { ok: false, code: 'HASH_MISMATCH' } as const;
      }
      const next: ApprovalRequest = { ...request, consumed: true };
      await this.persist(this.replace(next));
      return { ok: true as const, request: next };
    });
  }

  invalidate(approvalId: string): Promise<boolean> {
    const id = cleanId(approvalId);
    return this.run(async () => {
      const request = id ? this.requests.find((item) => item.approvalId === id) : undefined;
      if (!request || request.consumed) return false;
      if (request.state !== 'pending' && request.state !== 'approved') return false;
      assertTransition(APPROVAL_MACHINE, request.state, 'invalidated');
      await this.persist(this.replace({ ...request, state: 'invalidated', decidedAt: this.now() }));
      return true;
    });
  }

  /** Persist the lapse of every expired live request. Returns how many. */
  expire(): Promise<number> {
    return this.run(async () => {
      const now = this.now();
      const next = this.requests.map((request) => this.settle(request, now));
      const changed = next.filter((request, index) => request !== this.requests[index]).length;
      if (changed) await this.persist(next);
      return changed;
    });
  }

  private settle(request: ApprovalRequest, now = this.now()): ApprovalRequest {
    if (!isLive(request) || now < request.expiresAt) return request;
    assertTransition(APPROVAL_MACHINE, request.state, 'expired');
    return { ...request, state: 'expired', decidedAt: now };
  }

  private replace(next: ApprovalRequest): ApprovalRequest[] {
    return this.requests.map((request) => (request.approvalId === next.approvalId ? next : request));
  }

  /** Keep live requests, then the newest settled ones within retention. */
  private trim(requests: ApprovalRequest[]): ApprovalRequest[] {
    const now = this.now();
    const kept = requests.filter((request) => {
      if (isLive(request)) return true;
      const settledAt = request.decidedAt ?? request.expiresAt;
      return now - settledAt < APPROVAL_RETENTION_MS;
    });
    if (kept.length <= MAX_STORED_APPROVALS) return kept;
    const winners = new Set(
      [...kept]
        .sort((a, b) => Number(isLive(b)) - Number(isLive(a)) || b.createdAt - a.createdAt)
        .slice(0, MAX_STORED_APPROVALS)
        .map((request) => request.approvalId),
    );
    return kept.filter((request) => winners.has(request.approvalId));
  }

  private run<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task, task);
    this.queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  /** Persist first, publish second: a failed write leaves the book unchanged. */
  private async persist(next: ApprovalRequest[]): Promise<void> {
    const trimmed = this.trim(next);
    const text = serializeApprovalBook(trimmed);
    if (text === serializeApprovalBook(this.requests)) return;
    await this.store.write(text);
    this.requests = trimmed;
  }
}
