import { ACTIONS, CHANNEL, MAX_SEND_CHARS, PROTOCOL_VERSION } from './contract';
import type { VisualAction, VisualEnvelope } from './contract';

export const GESTURE_WINDOW_MS = 2000;

export interface ValidationContext {
  visualId: string;
  agentId: string;
  sessionId: string;
  activeSessionId: string;
  busy: boolean;
  now?: number;
  trustedGesture?: boolean;
}

export interface ValidationResult {
  ok: boolean;
  reason?: string;
}

const ALLOWED_KEYS = new Set(['channel', 'v', 'visualId', 'action', 'requestId', 'text', 'url', 'gestureAt']);

function isUrlOk(value: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }
  return parsed.protocol === 'http:' || parsed.protocol === 'https:';
}

export class VisualActionValidator {
  private seenRequestIds = new Set<string>();
  private lastSendAt = 0;
  private lastTrustedGestureAt = 0;
  private readonly throttleMs: number;
  constructor(throttleMs = 1000) {
    this.throttleMs = throttleMs;
  }

  recordGesture(now = Date.now()): void {
    this.lastTrustedGestureAt = now;
  }

  validate(env: unknown, ctx: ValidationContext): ValidationResult {
    if (!env || typeof env !== 'object' || Array.isArray(env)) {
      return { ok: false, reason: 'bad-shape' };
    }
    const e = env as Record<string, unknown>;
    for (const k of Object.keys(e)) {
      if (!ALLOWED_KEYS.has(k)) return { ok: false, reason: 'unknown-key' };
    }
    if (e.channel !== undefined && e.channel !== CHANNEL) {
      return { ok: false, reason: 'bad-channel' };
    }
    if (e.v !== PROTOCOL_VERSION) return { ok: false, reason: 'bad-version' };
    if (typeof e.visualId !== 'string' || e.visualId !== ctx.visualId) {
      return { ok: false, reason: 'bad-visual' };
    }
    if (typeof e.action !== 'string' || !ACTIONS.includes(e.action as VisualAction)) {
      return { ok: false, reason: 'bad-action' };
    }
    if (typeof e.requestId !== 'string' || !e.requestId) {
      return { ok: false, reason: 'bad-request-id' };
    }
    if (this.seenRequestIds.has(e.requestId)) {
      return { ok: false, reason: 'duplicate-request' };
    }
    if (ctx.sessionId !== ctx.activeSessionId) {
      return { ok: false, reason: 'inactive-session' };
    }
    if (ctx.busy) return { ok: false, reason: 'busy' };

    const now = ctx.now ?? Date.now();
    // Host-authoritative gesture gate: never trust sandbox-supplied gestureAt alone.
    const gestureOk =
      ctx.trustedGesture === true ||
      (this.lastTrustedGestureAt > 0 && now - this.lastTrustedGestureAt <= GESTURE_WINDOW_MS);
    if (!gestureOk) return { ok: false, reason: 'no-gesture' };

    const action = e.action as VisualAction;
    if (action === 'send') {
      if (typeof e.text !== 'string') return { ok: false, reason: 'bad-text' };
      const text = e.text.trim();
      if (!text) return { ok: false, reason: 'empty-text' };
      if (text.length > MAX_SEND_CHARS) return { ok: false, reason: 'over-length' };
      if (now - this.lastSendAt < this.throttleMs) return { ok: false, reason: 'throttled' };
    } else {
      if (typeof e.url !== 'string' || !isUrlOk(e.url)) {
        return { ok: false, reason: 'bad-url' };
      }
    }

    this.seenRequestIds.add(e.requestId);
    if (action === 'send') this.lastSendAt = now;
    return { ok: true };
  }

  reset(): void {
    this.seenRequestIds.clear();
    this.lastSendAt = 0;
    this.lastTrustedGestureAt = 0;
  }
}

export function validateEnvelopeShape(env: unknown): env is VisualEnvelope {
  if (!env || typeof env !== 'object' || Array.isArray(env)) return false;
  const e = env as Record<string, unknown>;
  return (
    e.v === PROTOCOL_VERSION &&
    typeof e.visualId === 'string' &&
    typeof e.action === 'string' &&
    ACTIONS.includes(e.action as VisualAction) &&
    typeof e.requestId === 'string'
  );
}

