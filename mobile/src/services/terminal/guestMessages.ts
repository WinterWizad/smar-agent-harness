/**
 * Guest-init messages over the frame codec.
 *
 * Control messages are JSON payloads; `input` and `output` carry raw terminal
 * bytes. Every message belongs to one session id (carried by the frame), and
 * decoding validates the payload before it can reach the supervisor:
 *
 *   spawn     { command[], cwd?, env?, cols, rows, label? }
 *   input     raw bytes
 *   resize    { cols, rows }
 *   signal    { signal: INT|TERM|KILL|HUP|QUIT }
 *   close     { exitCode? }
 *   output    raw bytes
 *   exit      { code, signal? }
 *   state     { status, foreground?, pgid? }
 *   heartbeat { at }
 *   ack       { seq }
 *
 * Encoding round-trips through the same parser, so nothing can be sent that
 * the receiving side would reject.
 */
import { utf8Encode } from '../../lib/utf8';
import { decodeFrame, encodeFrame } from './frames';
import { SESSION_MACHINE, type GuestFrameType, type SessionState } from './protocol';

export const GUEST_SIGNALS = ['INT', 'TERM', 'KILL', 'HUP', 'QUIT'] as const;
export type GuestSignal = (typeof GUEST_SIGNALS)[number];

const MAX_COMMAND_ARGS = 32;
const MAX_ARG_CHARS = 4096;
const MAX_ENV_ENTRIES = 64;
const MAX_ENV_VALUE = 4096;
const MAX_DIMENSION = 1000;
const SESSION_ID_SHAPE = /^[A-Za-z0-9._:-]{1,64}$/;

export type GuestMessage =
  | {
      type: 'spawn';
      sessionId: string;
      command: string[];
      cwd?: string;
      env?: Record<string, string>;
      cols: number;
      rows: number;
      label?: string;
    }
  | { type: 'input'; sessionId: string; data: Uint8Array }
  | { type: 'resize'; sessionId: string; cols: number; rows: number }
  | { type: 'signal'; sessionId: string; signal: GuestSignal }
  | { type: 'close'; sessionId: string; exitCode?: number }
  | { type: 'output'; sessionId: string; data: Uint8Array }
  | { type: 'exit'; sessionId: string; code: number; signal?: string }
  | { type: 'state'; sessionId: string; status: SessionState; foreground?: string; pgid?: number }
  | { type: 'heartbeat'; sessionId: string; at: number }
  | { type: 'ack'; sessionId: string; seq: number };

export type GuestDecodeResult =
  | { ok: true; message: GuestMessage; consumed: number }
  | { ok: false; reason: string };

function json(value: unknown): Uint8Array {
  return utf8Encode(JSON.stringify(value));
}

function readJson(payload: Uint8Array): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(payload));
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function intValue(value: unknown, min: number, max: number): number | null {
  const number = Number(value);
  return Number.isInteger(number) && number >= min && number <= max ? number : null;
}

function textValue(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text || text.length > max || text.includes('\u0000')) return null;
  return text;
}

function pathValue(value: unknown): string | null {
  const path = String(value ?? '').trim();
  if (!path || path.length > 512 || !path.startsWith('/')) return null;
  if (path.split('/').includes('..') || /[\u0000-\u001f\u007f]/.test(path)) return null;
  return path;
}

function commandArgs(value: unknown): string[] | null {
  if (!Array.isArray(value) || !value.length || value.length > MAX_COMMAND_ARGS) return null;
  const args: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || !item.length || item.length > MAX_ARG_CHARS || item.includes('\u0000')) return null;
    args.push(item);
  }
  return args;
}

function envMap(value: unknown): Record<string, string> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > MAX_ENV_ENTRIES) return null;
  const env: Record<string, string> = {};
  for (const [key, item] of entries) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) return null;
    const entry = String(item ?? '');
    if (entry.length > MAX_ENV_VALUE || entry.includes('\u0000')) return null;
    env[key] = entry;
  }
  return env;
}

function payloadFor(message: GuestMessage): Uint8Array {
  switch (message.type) {
    case 'input':
    case 'output':
      return message.data;
    case 'spawn':
      return json({
        command: message.command,
        cwd: message.cwd,
        env: message.env,
        cols: message.cols,
        rows: message.rows,
        label: message.label,
      });
    case 'resize':
      return json({ cols: message.cols, rows: message.rows });
    case 'signal':
      return json({ signal: message.signal });
    case 'close':
      return json({ exitCode: message.exitCode });
    case 'exit':
      return json({ code: message.code, signal: message.signal });
    case 'state':
      return json({ status: message.status, foreground: message.foreground, pgid: message.pgid });
    case 'heartbeat':
      return json({ at: message.at });
    case 'ack':
      return json({ seq: message.seq });
  }
}

function parsePayload(type: GuestFrameType, sessionId: string, payload: Uint8Array): GuestMessage | null {
  if (!SESSION_ID_SHAPE.test(sessionId)) return null;
  switch (type) {
    case 'input':
    case 'output':
      return { type, sessionId, data: payload.slice() };
    case 'spawn': {
      const value = readJson(payload);
      if (!value) return null;
      const command = commandArgs(value.command);
      const cols = intValue(value.cols, 1, MAX_DIMENSION);
      const rows = intValue(value.rows, 1, MAX_DIMENSION);
      if (!command || cols === null || rows === null) return null;
      const cwd = value.cwd === undefined ? undefined : pathValue(value.cwd);
      if (value.cwd !== undefined && !cwd) return null;
      const env = value.env === undefined ? undefined : envMap(value.env);
      if (value.env !== undefined && !env) return null;
      const label = value.label === undefined ? undefined : textValue(value.label, 80);
      if (value.label !== undefined && !label) return null;
      return {
        type,
        sessionId,
        command,
        cols,
        rows,
        ...(cwd ? { cwd } : {}),
        ...(env ? { env } : {}),
        ...(label ? { label } : {}),
      };
    }
    case 'resize': {
      const value = readJson(payload);
      if (!value) return null;
      const cols = intValue(value.cols, 1, MAX_DIMENSION);
      const rows = intValue(value.rows, 1, MAX_DIMENSION);
      return cols === null || rows === null ? null : { type, sessionId, cols, rows };
    }
    case 'signal': {
      const value = readJson(payload);
      if (!value) return null;
      const signal = GUEST_SIGNALS.find((candidate) => candidate === value.signal);
      return signal ? { type, sessionId, signal } : null;
    }
    case 'close': {
      const value = readJson(payload);
      if (!value) return null;
      const exitCode = value.exitCode === undefined ? undefined : intValue(value.exitCode, 0, 255);
      if (value.exitCode !== undefined && exitCode === null) return null;
      return { type, sessionId, ...(exitCode !== null && exitCode !== undefined ? { exitCode } : {}) };
    }
    case 'exit': {
      const value = readJson(payload);
      if (!value) return null;
      const code = intValue(value.code, 0, 255);
      if (code === null) return null;
      const signal = value.signal === undefined ? undefined : textValue(value.signal, 32);
      if (value.signal !== undefined && !signal) return null;
      return { type, sessionId, code, ...(signal ? { signal } : {}) };
    }
    case 'state': {
      const value = readJson(payload);
      if (!value) return null;
      const status = SESSION_MACHINE.states.find((candidate) => candidate === value.status);
      if (!status) return null;
      const foreground = value.foreground === undefined ? undefined : textValue(value.foreground, 200);
      if (value.foreground !== undefined && !foreground) return null;
      const pgid = value.pgid === undefined ? undefined : intValue(value.pgid, 1, Number.MAX_SAFE_INTEGER);
      if (value.pgid !== undefined && pgid === null) return null;
      return {
        type,
        sessionId,
        status,
        ...(foreground ? { foreground } : {}),
        ...(pgid !== null && pgid !== undefined ? { pgid } : {}),
      };
    }
    case 'heartbeat': {
      const value = readJson(payload);
      if (!value) return null;
      const at = intValue(value.at, 0, Number.MAX_SAFE_INTEGER);
      return at === null ? null : { type, sessionId, at };
    }
    case 'ack': {
      const value = readJson(payload);
      if (!value) return null;
      const seq = intValue(value.seq, 0, Number.MAX_SAFE_INTEGER);
      return seq === null ? null : { type, sessionId, seq };
    }
  }
}

/**
 * Encode a message. Throws when the message would not survive decoding (bad
 * dimensions, unsafe cwd, empty command, ...), so the sender fails early.
 */
export function encodeGuestMessage(message: GuestMessage): Uint8Array {
  const payload = payloadFor(message);
  if (!parsePayload(message.type, message.sessionId, payload)) {
    throw new Error(`Invalid ${message.type} message.`);
  }
  return encodeFrame({ type: message.type, sessionId: message.sessionId, payload });
}

/**
 * Decode one message from a buffer. `incomplete` means more bytes are needed;
 * `wrong-session` means the frame belongs to another session than expected.
 */
export function decodeGuestMessage(buffer: Uint8Array, expectedSessionId?: string): GuestDecodeResult {
  const decoded = decodeFrame(buffer);
  if (!decoded.ok) return { ok: false, reason: decoded.reason };
  if (expectedSessionId !== undefined && decoded.frame.sessionId !== expectedSessionId) {
    return { ok: false, reason: 'wrong-session' };
  }
  const message = parsePayload(decoded.frame.type, decoded.frame.sessionId, decoded.frame.payload);
  if (!message) return { ok: false, reason: 'malformed-payload' };
  return { ok: true, message, consumed: decoded.consumed };
}
