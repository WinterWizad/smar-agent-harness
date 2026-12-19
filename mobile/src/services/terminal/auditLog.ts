/**
 * Audit log.
 *
 * Durable, append-only records of permission and safety-relevant actions
 * (shell access changes, engine installs, inbox/outbox transfers, browser
 * sensitive actions, approval decisions). Never stored in the app snapshot:
 * the store is a set of rotated files.
 *
 *  - one JSON object per line, newest segment is segment 0;
 *  - rotation when the current segment would exceed maxBytes; at most
 *    maxSegments exist, and the oldest is dropped (bounded disk);
 *  - a summary is passed through the redaction hook before it is written
 *    (best effort, never a guarantee), and entries are length-bounded;
 *  - reads scan newest-first, skip malformed lines and count them;
 *  - every mutation is serialized, so two appends cannot interleave.
 *
 * The store is injected; see auditLogStore.ts for the file adapter.
 */
import { LIMITS } from './protocol';

export const AUDIT_LOG_VERSION = 1;

export interface AuditEntry {
  at: number;
  actor: string;
  action: string;
  summary: string;
  correlationId?: string;
}

export interface AuditStore {
  read(segment: number): Promise<string | null>;
  write(segment: number, text: string): Promise<void>;
  remove(segment: number): Promise<void>;
}

export interface AuditLogOptions {
  now?: () => number;
  /** Bytes per segment (default: the protocol limit). */
  maxBytes?: number;
  /** Rotated segments kept, including the current one. */
  maxSegments?: number;
  /** Redaction hook applied to summaries (default: redactSecrets). */
  redact?: (text: string) => string;
}

export type AppendResult = { ok: true; bytes: number } | { ok: false; code: 'INVALID' };

export interface ReadResult {
  /** Newest first. */
  entries: AuditEntry[];
  /** Malformed lines skipped within the scanned window. */
  discarded: number;
}

const ACTION_SHAPE = /^[a-z][a-z0-9.-]{0,63}$/;

/**
 * Best-effort secret removal. Patterns cover bearer tokens, common key forms,
 * `?token=` style URLs and long hex blobs. It can miss a secret; never log one
 * on purpose.
 */
export function redactSecrets(text: string): string {
  return String(text ?? '')
    .replace(/\b(Bearer)\s+[A-Za-z0-9._~+/-]+=*/gi, '$1 [redacted]')
    .replace(/\b(password|passwd|pwd|token|secret|api[-_]?key)\s*[:=]\s*\S+/gi, '$1=[redacted]')
    .replace(/\b(sk|pk|api|key|token|secret|password|passwd|pwd)[-_]?[A-Za-z0-9]{12,}\b/gi, '[redacted]')
    .replace(/\b[A-Fa-f0-9]{32,}\b/g, '[redacted]')
    .replace(/([?&](?:token|key|secret|password)=)[^&\s]+/gi, '$1[redacted]');
}

function cleanText(value: unknown, max: number): string | null {
  const text = String(value ?? '').trim();
  if (!text || text.length > max) return null;
  if (/[\u0000-\u001f\u007f]/.test(text)) return null;
  return text;
}

/** Correlation ids are tokens (turnId, toolCallId, ...), never free text. */
function cleanCorrelation(value: unknown): string | null {
  const id = String(value ?? '').trim();
  return /^[A-Za-z0-9._:-]{1,128}$/.test(id) ? id : null;
}

function parseEntry(line: string): AuditEntry | null {
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const item = raw as Record<string, unknown>;
  const at = Number(item.at);
  const actor = cleanText(item.actor, 80);
  const action = cleanText(item.action, 64);
  const summary = cleanText(item.summary, 2000);
  if (!Number.isFinite(at) || at <= 0 || !actor || !action || !summary) return null;
  const correlationId = item.correlationId === undefined ? undefined : cleanCorrelation(item.correlationId);
  if (item.correlationId !== undefined && !correlationId) return null;
  return { at, actor, action, summary, ...(correlationId ? { correlationId } : {}) };
}

export class AuditLog {
  private readonly store: AuditStore;
  private readonly now: () => number;
  private readonly maxBytes: number;
  private readonly maxSegments: number;
  private readonly redact: (text: string) => string;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(store: AuditStore, options: AuditLogOptions = {}) {
    this.store = store;
    this.now = options.now ?? Date.now;
    this.maxBytes = Math.max(64, Math.floor(Number(options.maxBytes) || LIMITS.auditLogMaxBytes));
    this.maxSegments = Math.max(1, Math.floor(Number(options.maxSegments) || LIMITS.auditLogFiles));
    this.redact = options.redact ?? redactSecrets;
  }

  append(input: { actor: unknown; action: unknown; summary: unknown; correlationId?: unknown }): Promise<AppendResult> {
    const actor = cleanText(input.actor, 80);
    const action = String(input.action ?? '').trim();
    const correlationId = input.correlationId === undefined ? undefined : cleanCorrelation(input.correlationId);
    if (!actor || !ACTION_SHAPE.test(action) || (input.correlationId !== undefined && !correlationId)) {
      return Promise.resolve({ ok: false, code: 'INVALID' });
    }
    const at = this.now();
    const summary =
      this.redact(String(input.summary ?? ''))
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 1000) || '(no summary)';
    return this.run(async () => {
      const makeLine = (value: string) =>
        `${JSON.stringify({ at, actor, action, summary: value, ...(correlationId ? { correlationId } : {}) })}\n`;
      let line = makeLine(summary);
      if (line.length > this.maxBytes) {
        // Keep the cap: shorten the summary instead of exceeding it.
        const overhead = line.length - summary.length;
        const room = Math.max(0, this.maxBytes - overhead - 2);
        line = makeLine(`${summary.slice(0, room)}…`);
        if (line.length > this.maxBytes) return { ok: false, code: 'INVALID' } as const;
      }
      const current = (await this.store.read(0)) ?? '';
      if (current.length + line.length > this.maxBytes) await this.rotate();
      const existing = (await this.store.read(0)) ?? '';
      await this.store.write(0, existing + line);
      return { ok: true, bytes: line.length } as const;
    });
  }

  /** Newest entries first, at most `limit`, scanning the newest segments. */
  entries(limit = 100): Promise<ReadResult> {
    return this.run(async () => {
      const cap = Math.max(1, Math.min(1000, Math.floor(Number(limit) || 100)));
      const entries: AuditEntry[] = [];
      let discarded = 0;
      for (let segment = 0; segment < this.maxSegments && entries.length < cap; segment += 1) {
        const text = await this.store.read(segment);
        if (!text) continue;
        const lines = text.split('\n').filter(Boolean);
        for (let index = lines.length - 1; index >= 0 && entries.length < cap; index -= 1) {
          const entry = parseEntry(lines[index]);
          if (entry) entries.push(entry);
          else discarded += 1;
        }
      }
      return { entries, discarded };
    });
  }

  /** Existing segment count (0 when nothing has been written). */
  segments(): Promise<number> {
    return this.run(async () => {
      let count = 0;
      for (let segment = 0; segment < this.maxSegments; segment += 1) {
        if ((await this.store.read(segment)) !== null) count += 1;
      }
      return count;
    });
  }

  private async rotate(): Promise<void> {
    await this.store.remove(this.maxSegments - 1);
    for (let segment = this.maxSegments - 2; segment >= 0; segment -= 1) {
      const text = await this.store.read(segment);
      if (text !== null) await this.store.write(segment + 1, text);
    }
    await this.store.write(0, '');
  }

  private run<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task, task);
    this.queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }
}
