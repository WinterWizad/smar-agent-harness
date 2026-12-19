/**
 * Session output log and delivery accounting.
 *
 * A shell session produces a continuous stream. Several readers consume it
 * independently (the terminal UI, an agent's terminal_read), and each may lag
 * or die. This module models the engine-side guarantees Power relies on:
 *
 *  - append-only sequence numbers: every chunk gets the next `seq`;
 *  - per-subscriber cursors: reading never consumes for anyone else;
 *  - bounded retention: the oldest chunks are dropped when the byte or chunk
 *    cap is exceeded, and the drop is counted, never silent;
 *  - gap detection: a cursor older than the oldest retained chunk gets
 *    `truncatedBefore` plus how many chunks it missed;
 *  - delivery backpressure: a bounded unacknowledged window that keeps the
 *    newest bytes and counts what it had to discard.
 *
 * A single oversized chunk is kept even when it exceeds the byte cap: losing
 * the newest output is worse than briefly exceeding the budget, and the engine
 * caps chunk sizes at the source.
 *
 * Pure logic; the Kotlin engine mirrors it and smoke checks verify the model.
 */

export type StreamKind = 'stdout' | 'stderr';

export interface LogChunk {
  /** 1-based, strictly increasing. */
  seq: number;
  stream: StreamKind;
  text: string;
  /** UTF-8 byte length of `text`. */
  bytes: number;
}

export interface ReadPage {
  sessionId: string;
  chunks: LogChunk[];
  /** Cursor to pass for the next read. */
  next: number;
  /** Oldest retained seq when the requested cursor had fallen behind. */
  truncatedBefore?: number;
  /** Chunks missed because of that gap (0 when there is none). */
  dropped: number;
  status: 'ok' | 'gap';
}

export interface SessionLogOptions {
  sessionId: string;
  /** Byte cap for retained output. */
  maxBytes: number;
  /** Optional chunk-count cap. */
  maxChunks?: number;
}

function utf8Length(value: string): number {
  let bytes = 0;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      index += 1;
    } else bytes += 3;
  }
  return bytes;
}

function positiveInt(value: unknown, fallback: number): number {
  const number = Math.floor(Number(value));
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

export class SessionLog {
  readonly sessionId: string;
  private readonly maxBytes: number;
  private readonly maxChunks: number;
  private chunks: LogChunk[] = [];
  private seq = 0;
  private total = 0;
  private droppedCount = 0;
  private droppedByteCount = 0;

  constructor(options: SessionLogOptions) {
    this.sessionId = String(options.sessionId ?? '').trim() || 'session';
    this.maxBytes = positiveInt(options.maxBytes, 1);
    this.maxChunks = options.maxChunks === undefined ? Number.MAX_SAFE_INTEGER : positiveInt(options.maxChunks, 1);
  }

  append(stream: StreamKind, text: string): LogChunk {
    const chunk: LogChunk = {
      seq: this.seq + 1,
      stream: stream === 'stderr' ? 'stderr' : 'stdout',
      text: String(text ?? ''),
      bytes: utf8Length(String(text ?? '')),
    };
    this.seq = chunk.seq;
    this.chunks.push(chunk);
    this.total += chunk.bytes;
    while (this.chunks.length > 1 && (this.total > this.maxBytes || this.chunks.length > this.maxChunks)) {
      const removed = this.chunks.shift() as LogChunk;
      this.total -= removed.bytes;
      this.droppedCount += 1;
      this.droppedByteCount += removed.bytes;
    }
    return chunk;
  }

  oldestSeq(): number | null {
    return this.chunks[0]?.seq ?? null;
  }

  newestSeq(): number {
    return this.seq;
  }

  size(): number {
    return this.chunks.length;
  }

  totalBytes(): number {
    return this.total;
  }

  droppedChunks(): number {
    return this.droppedCount;
  }

  droppedBytes(): number {
    return this.droppedByteCount;
  }

  /**
   * Read from `cursor` (the next seq the caller wants, 1-based) without
   * moving anyone else's position. A cursor below the retained window returns
   * a gap page starting at the oldest retained chunk.
   */
  read(cursor: number, maxChunks = 100): ReadPage {
    const from = Math.max(1, Math.floor(Number(cursor) || 0));
    const count = positiveInt(maxChunks, 100);
    const oldest = this.oldestSeq();
    let start = from;
    let truncatedBefore: number | undefined;
    let dropped = 0;
    if (oldest !== null && from < oldest) {
      truncatedBefore = oldest;
      dropped = oldest - from;
      start = oldest;
    }
    const base = oldest ?? this.seq + 1;
    const begin = Math.max(0, start - base);
    const chunks = this.chunks.slice(begin, begin + count);
    const next = chunks.length ? (chunks[chunks.length - 1].seq as number) + 1 : Math.max(start, this.seq + 1);
    return {
      sessionId: this.sessionId,
      chunks,
      next,
      ...(truncatedBefore !== undefined ? { truncatedBefore } : {}),
      dropped,
      status: truncatedBefore !== undefined ? 'gap' : 'ok',
    };
  }
}

/**
 * Named subscribers over one log. Each read advances only that subscriber's
 * cursor; the count is bounded so a leaky caller cannot grow state forever.
 */
export class CursorRegistry {
  private cursors = new Map<number, number>();
  private nextId = 1;

  constructor(
    private readonly log: SessionLog,
    private readonly maxSubscribers = 16,
  ) {}

  subscribe(startAt = 1): number | null {
    if (this.cursors.size >= positiveInt(this.maxSubscribers, 16)) return null;
    const id = this.nextId;
    this.nextId += 1;
    this.cursors.set(id, Math.max(1, Math.floor(Number(startAt) || 1)));
    return id;
  }

  read(subscriberId: number, maxChunks?: number): ReadPage | null {
    const cursor = this.cursors.get(subscriberId);
    if (cursor === undefined) return null;
    const page = this.log.read(cursor, maxChunks);
    this.cursors.set(subscriberId, page.next);
    return page;
  }

  peek(subscriberId: number): number | undefined {
    return this.cursors.get(subscriberId);
  }

  unsubscribe(subscriberId: number): boolean {
    return this.cursors.delete(subscriberId);
  }

  size(): number {
    return this.cursors.size;
  }
}

/**
 * Bounded delivery window between the engine and a slow consumer (the UI).
 *
 * `offer` queues bytes while there is room. When the window is full it keeps
 * the newest bytes, discards the oldest unacknowledged ones, and counts every
 * discarded byte. Discarded output is still in the SessionLog and can be
 * re-read; the count is what the UI turns into a "N bytes skipped" marker.
 */
export class DeliveryWindow {
  private pendingBytes = 0;
  private droppedBytes = 0;

  constructor(private readonly capacityBytes: number) {}

  capacity(): number {
    return positiveInt(this.capacityBytes, 1);
  }

  pending(): number {
    return this.pendingBytes;
  }

  dropped(): number {
    return this.droppedBytes;
  }

  offer(bytes: number): { queued: number; dropped: number } {
    const incoming = Math.max(0, Math.floor(Number(bytes) || 0));
    if (incoming === 0) return { queued: 0, dropped: 0 };
    const capacity = this.capacity();
    const keep = Math.min(incoming, capacity);
    const discard = Math.max(0, this.pendingBytes + keep - capacity);
    this.pendingBytes -= discard;
    this.pendingBytes += keep;
    const notKept = incoming - keep;
    this.droppedBytes += discard + notKept;
    return { queued: keep, dropped: discard + notKept };
  }

  /** The consumer rendered `bytes`; they no longer occupy the window. */
  ack(bytes: number): void {
    const acked = Math.max(0, Math.floor(Number(bytes) || 0));
    this.pendingBytes = Math.max(0, this.pendingBytes - acked);
  }
}
