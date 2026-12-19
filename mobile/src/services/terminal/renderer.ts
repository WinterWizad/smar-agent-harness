/**
 * Terminal renderer protocol adapter.
 *
 * The engine sends output pages per session (fromSeq/nextSeq, optional
 * truncatedBefore); the renderer consumes them at its own cursor. This adapter
 * keeps that state per session and turns events into renderer commands:
 *
 *  - a write for every accepted page;
 *  - an explicit gap marker when the cursor fell behind retention or a page
 *    skipped ahead (never silently wrong bytes);
 *  - duplicate/overlapping pages are ignored, not applied twice;
 *  - text is capped per session (oldest characters dropped and counted), so a
 *    noisy command cannot exhaust memory;
 *  - the session count is capped, with a notice for extras.
 *
 * The same commands drive the current text view and a future xterm.js WebView,
 * so the protocol is tested once and both renderers stay consistent.
 */
import { LIMITS, type SessionState } from './protocol';

export type RendererEvent =
  | { type: 'init'; sessionId: string }
  | {
      type: 'output';
      sessionId: string;
      /** First seq in this page (inclusive). */
      fromSeq: number;
      /** Cursor after this page (exclusive). */
      nextSeq: number;
      data: string;
      /** Oldest seq still retained by the engine, when the cursor fell behind. */
      truncatedBefore?: number;
    }
  | { type: 'status'; sessionId: string; status: SessionState; exitCode?: number }
  | { type: 'clear'; sessionId: string }
  | { type: 'close'; sessionId: string };

export type RendererCommand =
  | { type: 'write'; sessionId: string; data: string }
  | { type: 'gap'; sessionId: string; missedFrom: number; missedTo: number }
  | { type: 'status'; sessionId: string; status: SessionState; exitCode?: number }
  | { type: 'reset'; sessionId: string }
  | { type: 'close'; sessionId: string }
  | { type: 'notice'; text: string };

export interface RendererOptions {
  maxCharsPerSession?: number;
  maxSessions?: number;
}

interface SessionBuffer {
  text: string;
  cursor: number;
  droppedChars: number;
  status?: SessionState;
  exitCode?: number;
}

/** Visible marker put in the text stream where output was lost. */
export function gapMarker(from: number, to: number): string {
  return `\n[output missing: seq ${from}-${to}]\n`;
}

export class TerminalRendererModel {
  private readonly maxChars: number;
  private readonly maxSessions: number;
  private readonly sessions = new Map<string, SessionBuffer>();

  constructor(options: RendererOptions = {}) {
    this.maxChars = Math.max(1, Math.floor(Number(options.maxCharsPerSession) || LIMITS.rendererRingBufferBytes));
    this.maxSessions = Math.max(1, Math.floor(Number(options.maxSessions) || LIMITS.maxSessions));
  }

  sessionIds(): string[] {
    return [...this.sessions.keys()];
  }

  cursor(sessionId: string): number | undefined {
    return this.sessions.get(sessionId)?.cursor;
  }

  text(sessionId: string): string {
    return this.sessions.get(sessionId)?.text ?? '';
  }

  droppedChars(sessionId: string): number {
    return this.sessions.get(sessionId)?.droppedChars ?? 0;
  }

  status(sessionId: string): { status?: SessionState; exitCode?: number } {
    const buffer = this.sessions.get(sessionId);
    return buffer ? { status: buffer.status, exitCode: buffer.exitCode } : {};
  }

  private ensure(sessionId: string): SessionBuffer | null {
    const existing = this.sessions.get(sessionId);
    if (existing) return existing;
    if (this.sessions.size >= this.maxSessions) return null;
    const created: SessionBuffer = { text: '', cursor: 0, droppedChars: 0 };
    this.sessions.set(sessionId, created);
    return created;
  }

  /** Append text under the per-session cap, dropping and counting the oldest characters. */
  private append(buffer: SessionBuffer, text: string): void {
    buffer.text += text;
    const excess = buffer.text.length - this.maxChars;
    if (excess > 0) {
      buffer.text = buffer.text.slice(excess);
      buffer.droppedChars += excess;
    }
  }

  apply(event: RendererEvent): RendererCommand[] {
    switch (event.type) {
      case 'init': {
        if (this.sessions.has(event.sessionId)) return [];
        if (this.sessions.size >= this.maxSessions) {
          return [{ type: 'notice', text: `Only ${this.maxSessions} terminal sessions are rendered; ${event.sessionId} is ignored here.` }];
        }
        this.sessions.set(event.sessionId, { text: '', cursor: 0, droppedChars: 0 });
        return [];
      }
      case 'output': {
        const buffer = this.ensure(event.sessionId);
        if (!buffer) {
          return [{ type: 'notice', text: `Only ${this.maxSessions} terminal sessions are rendered; output for ${event.sessionId} was ignored.` }];
        }
        const commands: RendererCommand[] = [];
        const nextSeq = Math.max(0, Math.floor(Number(event.nextSeq) || 0));
        const fromSeq = Math.max(0, Math.floor(Number(event.fromSeq) || 0));

        // Retention gap first: the cursor is older than what the engine keeps.
        if (event.truncatedBefore !== undefined && buffer.cursor < event.truncatedBefore) {
          const missedFrom = buffer.cursor;
          const missedTo = event.truncatedBefore;
          commands.push({ type: 'gap', sessionId: event.sessionId, missedFrom, missedTo });
          this.append(buffer, gapMarker(missedFrom, missedTo));
          buffer.cursor = missedTo;
        }

        // A page that ends at or before the cursor was already applied.
        if (nextSeq <= buffer.cursor) return commands;

        // Overlapping pages cannot be trimmed safely by character count, so
        // they are refused rather than written twice.
        if (buffer.cursor > 0 && fromSeq < buffer.cursor) {
          commands.push({
            type: 'notice',
            text: `Overlapping output for ${event.sessionId} was ignored; reattach to the engine log.`,
          });
          return commands;
        }

        // A page that starts past the cursor means output was skipped.
        if (buffer.cursor > 0 && fromSeq > buffer.cursor) {
          commands.push({ type: 'gap', sessionId: event.sessionId, missedFrom: buffer.cursor, missedTo: fromSeq });
          this.append(buffer, gapMarker(buffer.cursor, fromSeq));
          buffer.cursor = fromSeq;
        }

        const data = String(event.data ?? '');
        this.append(buffer, data);
        buffer.cursor = nextSeq;
        commands.push({ type: 'write', sessionId: event.sessionId, data });
        return commands;
      }
      case 'status': {
        const buffer = this.ensure(event.sessionId);
        if (!buffer) return [];
        buffer.status = event.status;
        buffer.exitCode = event.exitCode;
        return [{ type: 'status', sessionId: event.sessionId, status: event.status, ...(event.exitCode !== undefined ? { exitCode: event.exitCode } : {}) }];
      }
      case 'clear': {
        const buffer = this.sessions.get(event.sessionId);
        if (!buffer) return [];
        buffer.text = '';
        return [{ type: 'reset', sessionId: event.sessionId }];
      }
      case 'close': {
        if (!this.sessions.delete(event.sessionId)) return [];
        return [{ type: 'close', sessionId: event.sessionId }];
      }
      default:
        return [];
    }
  }
}
