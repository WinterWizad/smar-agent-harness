/**
 * Power <-> Engine RPC contract.
 *
 * The single wire vocabulary for the AIDL service (Kotlin engine) and its
 * Power client:
 *
 *  - requests carry an operationId, a method from the catalog and params;
 *  - responses echo the operationId and are either a result or a typed error
 *    whose retryability comes from the error taxonomy, not from the caller;
 *  - events carry (engineEpoch, seq); the consumer validates them against its
 *    cursor and is told exactly what happened: accepted, duplicate, gap, or
 *    epoch changed (the last two require a fresh snapshot);
 *  - a snapshot is the full authoritative state at (engineEpoch, seq) and is
 *    version-negotiated with the same N/N-1 rule as the protocol.
 *
 * Pure validation only: no transport, no side effects.
 */
import {
  ERROR_CODES,
  ERROR_RETRY,
  PROTOCOL_VERSION,
  SESSION_MACHINE,
  isProtocolCompatible,
  type ErrorCode,
} from './protocol';
import type { Validation } from './contract';
import type { SessionSummary } from './contract';

/** AIDL methods. Each maps 1:1 to a TerminalClient method or lifecycle call. */
export const RPC_METHODS = [
  'hello',
  'snapshot',
  'ping',
  'session.start',
  'session.read',
  'session.wait',
  'session.input',
  'session.interrupt',
  'session.kill',
  'session.list',
  'session.close',
  'session.facts',
  'session.control',
  'session.dismiss',
  'bridge.stageInbox',
  'bridge.listOutbox',
  'bridge.fetchOutboxFile',
  'bridge.ackOutbox',
  'pack.list',
  'pack.install',
  'pack.remove',
  'pack.cancel',
  'browser.action',
  'approval.list',
  'approval.request',
  'approval.decide',
  'rootfs.status',
  'rootfs.provision',
  'storage.breakdown',
  'settings.get',
  'settings.update',
  'diagnostics.export',
  'app.list',
  'app.start',
  'app.stop',
  'app.restart',
  'app.status',
  'app.logs',
  'app.touch',
  'app.delete',
] as const;
export type RpcMethod = (typeof RPC_METHODS)[number];

/** Methods that take no params beyond an empty object. */
const NO_PARAM_METHODS = new Set<RpcMethod>([
  'snapshot',
  'ping',
  'session.list',
  'bridge.listOutbox',
  'pack.list',
  'approval.list',
  'rootfs.status',
  'storage.breakdown',
  'settings.get',
  'diagnostics.export',
  'app.list',
]);

/** True for methods whose AIDL call takes no request envelope. */
export function isNoParamMethod(method: RpcMethod): boolean {
  return NO_PARAM_METHODS.has(method);
}

export const RPC_EVENT_TYPES = ['session', 'output', 'outbox', 'approval', 'notice'] as const;
export type RpcEventType = (typeof RPC_EVENT_TYPES)[number];

const MAX_OPERATION_ID = 128;
const MAX_EPOCH = 128;
const MAX_ERROR_MESSAGE = 2000;
const OPERATION_ID_SHAPE = /^[A-Za-z0-9._:-]{1,128}$/;

export interface RpcRequest<P = Record<string, unknown>> {
  operationId: string;
  method: RpcMethod;
  params: P;
}

export interface RpcError {
  code: ErrorCode;
  message: string;
  /** Derived from ERROR_RETRY at creation; never trusted blindly from the wire. */
  retryable: boolean;
}

export type RpcResponse<T = unknown> =
  | { operationId: string; ok: true; result: T }
  | { operationId: string; ok: false; error: RpcError };

export interface EngineEvent<T = Record<string, unknown>> {
  engineEpoch: string;
  seq: number;
  type: RpcEventType;
  payload: T;
}

export interface EngineSnapshot {
  engineEpoch: string;
  seq: number;
  protocolVersion: number;
  engineVersion?: string;
  sessions: SessionSummary[];
  outboxBatches?: number;
  pendingApprovals?: number;
}

export interface EventCursor {
  engineEpoch: string;
  lastSeq: number;
}

export type EventValidation =
  | { ok: true; event: EngineEvent; next: EventCursor }
  | { ok: false; reason: 'invalid' | 'duplicate' | 'gap' | 'epoch-changed'; error: string };

export type SnapshotValidation = { ok: true; snapshot: EngineSnapshot } | { ok: false; errors: string[] };

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function cleanString(value: unknown, max: number): string | null {
  const text = String(value ?? '').trim();
  if (!text || text.length > max) return null;
  if (/[\u0000-\u001f\u007f]/.test(text)) return null;
  return text;
}

/** Build an error whose retryability follows the shared taxonomy. */
export function rpcError(code: ErrorCode, message: string): RpcError {
  return {
    code,
    message: String(message ?? '').trim().slice(0, MAX_ERROR_MESSAGE) || code,
    retryable: ERROR_RETRY[code] !== 'never',
  };
}

export function validateRpcRequest(raw: unknown): Validation<RpcRequest> {
  if (!isObject(raw)) return { ok: false, error: 'The request is not an object.' };
  const operationId = String(raw.operationId ?? '').trim();
  if (!OPERATION_ID_SHAPE.test(operationId)) {
    return { ok: false, error: 'operationId must be 1-128 safe characters.' };
  }
  const method = RPC_METHODS.find((candidate) => candidate === raw.method);
  if (!method) return { ok: false, error: `Unknown RPC method "${String(raw.method)}".` };
  const params = raw.params;
  if (params !== undefined && !isObject(params)) {
    return { ok: false, error: 'params must be an object.' };
  }
  if (NO_PARAM_METHODS.has(method) && params !== undefined && Object.keys(params as object).length) {
    return { ok: false, error: `${method} takes no params.` };
  }
  return { ok: true, value: { operationId, method, params: (params ?? {}) as Record<string, unknown> } };
}

export function validateRpcResponse(
  raw: unknown,
  expectedOperationId?: string,
): Validation<RpcResponse> {
  if (!isObject(raw)) return { ok: false, error: 'The response is not an object.' };
  const operationId = String(raw.operationId ?? '').trim();
  if (!OPERATION_ID_SHAPE.test(operationId)) return { ok: false, error: 'The response has no valid operationId.' };
  if (expectedOperationId !== undefined && operationId !== expectedOperationId) {
    return { ok: false, error: `The response is for "${operationId}", not "${expectedOperationId}".` };
  }
  if (raw.ok === true) {
    if (!('result' in raw)) return { ok: false, error: 'A successful response has no result.' };
    return { ok: true, value: { operationId, ok: true, result: raw.result } };
  }
  if (raw.ok !== false) return { ok: false, error: 'The response must say ok: true or ok: false.' };
  if (!isObject(raw.error)) return { ok: false, error: 'A failed response has no error.' };
  const error = raw.error;
  const code = ERROR_CODES.find((candidate) => candidate === error.code);
  if (!code) return { ok: false, error: `Unknown error code "${String(error.code)}".` };
  const message = String(error.message ?? '').trim().slice(0, MAX_ERROR_MESSAGE);
  if (!message) return { ok: false, error: 'The error has no message.' };
  return {
    ok: true,
    // Retryability is derived from the shared taxonomy, never from the wire.
    value: { operationId, ok: false, error: { code, message, retryable: ERROR_RETRY[code] !== 'never' } },
  };
}

/**
 * Validate one engine event against the consumer's cursor.
 *
 * - `duplicate`: seq at or below the cursor; ignore it.
 * - `gap`: seq skipped ahead; the consumer must resync from a snapshot.
 * - `epoch-changed`: the engine restarted; every cached id is invalid.
 */
export function validateEngineEvent(raw: unknown, cursor?: EventCursor): EventValidation {
  if (!isObject(raw)) return { ok: false, reason: 'invalid', error: 'The event is not an object.' };
  const engineEpoch = String(raw.engineEpoch ?? '').trim();
  if (!engineEpoch || engineEpoch.length > MAX_EPOCH) {
    return { ok: false, reason: 'invalid', error: 'The event has no valid engineEpoch.' };
  }
  const seq = Number(raw.seq);
  if (!Number.isInteger(seq) || seq <= 0) {
    return { ok: false, reason: 'invalid', error: 'The event has no valid seq.' };
  }
  const type = RPC_EVENT_TYPES.find((candidate) => candidate === raw.type);
  if (!type) return { ok: false, reason: 'invalid', error: `Unknown event type "${String(raw.type)}".` };
  if (!isObject(raw.payload)) return { ok: false, reason: 'invalid', error: 'The event has no payload object.' };

  if (cursor) {
    if (cursor.engineEpoch !== engineEpoch) {
      return { ok: false, reason: 'epoch-changed', error: 'The engine restarted; resync from a snapshot.' };
    }
    if (seq <= cursor.lastSeq) {
      return { ok: false, reason: 'duplicate', error: `Event ${seq} was already applied.` };
    }
    if (seq > cursor.lastSeq + 1) {
      return { ok: false, reason: 'gap', error: `Events ${cursor.lastSeq + 1}-${seq - 1} were missed; resync from a snapshot.` };
    }
  }
  const event: EngineEvent = { engineEpoch, seq, type, payload: raw.payload };
  return { ok: true, event, next: { engineEpoch, lastSeq: seq } };
}

function parseSession(raw: unknown, errors: string[], index: number): SessionSummary | null {
  if (!isObject(raw)) {
    errors.push(`Session ${index + 1} is not an object.`);
    return null;
  }
  const sessionId = cleanString(raw.sessionId, 128);
  if (!sessionId) errors.push(`Session ${index + 1} has no valid id.`);
  const mode = raw.mode === 'command' || raw.mode === 'interactive' ? raw.mode : null;
  if (!mode) errors.push(`Session ${index + 1} has no valid mode.`);
  const status = SESSION_MACHINE.states.find((candidate) => candidate === raw.status);
  if (!status) errors.push(`Session ${index + 1} has no valid status.`);
  const control = raw.control === 'user' || raw.control === 'agent' ? raw.control : null;
  if (!control) errors.push(`Session ${index + 1} has no valid control state.`);
  let owner: SessionSummary['owner'] | null = null;
  if (isObject(raw.owner)) {
    if (raw.owner.kind === 'user') owner = { kind: 'user' };
    else if (raw.owner.kind === 'agent' && cleanString(raw.owner.agentId, 128)) {
      owner = { kind: 'agent', agentId: String(raw.owner.agentId).trim() };
    }
  }
  if (!owner) errors.push(`Session ${index + 1} has no valid owner.`);
  const cwd = typeof raw.cwd === 'string' ? raw.cwd.slice(0, 512) : '';
  let exitCode: number | undefined;
  if (raw.exitCode !== undefined) {
    const value = Number(raw.exitCode);
    if (!Number.isInteger(value) || value < -255 || value > 255) {
      errors.push(`Session ${index + 1} has an invalid exit code.`);
    } else {
      exitCode = value;
    }
  }
  let sessionError: string | undefined;
  if (raw.error !== undefined) {
    const value = cleanString(raw.error, 200);
    if (!value) errors.push(`Session ${index + 1} has an invalid error.`);
    else sessionError = value;
  }
  let updatedAt: number | undefined;
  if (raw.updatedAt !== undefined) {
    const value = Number(raw.updatedAt);
    if (!Number.isSafeInteger(value) || value < 0) errors.push(`Session ${index + 1} has an invalid updatedAt.`);
    else updatedAt = value;
  }
  let recovered: boolean | undefined;
  if (raw.recovered !== undefined) {
    if (typeof raw.recovered !== 'boolean') errors.push(`Session ${index + 1} has an invalid recovered flag.`);
    else recovered = raw.recovered;
  }
  if (!sessionId || !mode || !status || !control || !owner) return null;
  return {
    sessionId,
    owner,
    mode,
    status,
    control,
    cwd,
    ...(exitCode !== undefined ? { exitCode } : {}),
    ...(sessionError ? { error: sessionError } : {}),
    ...(updatedAt !== undefined ? { updatedAt } : {}),
    ...(recovered !== undefined ? { recovered } : {}),
    ...(cleanString(raw.label, 80) ? { label: String(raw.label).trim().slice(0, 80) } : {}),
  };
}

export function validateEngineSnapshot(raw: unknown): SnapshotValidation {
  if (!isObject(raw)) return { ok: false, errors: ['The snapshot is not an object.'] };
  const errors: string[] = [];
  const engineEpoch = cleanString(raw.engineEpoch, MAX_EPOCH);
  if (!engineEpoch) errors.push('engineEpoch is missing.');
  const seq = Number(raw.seq);
  if (!Number.isInteger(seq) || seq < 0) errors.push('seq must be a non-negative integer.');
  const protocolVersion = Number(raw.protocolVersion);
  if (!isProtocolCompatible(protocolVersion)) {
    errors.push(`protocolVersion ${String(raw.protocolVersion)} is not compatible with this app (${PROTOCOL_VERSION}).`);
  }
  const sessions: SessionSummary[] = [];
  if (!Array.isArray(raw.sessions)) {
    errors.push('sessions must be an array.');
  } else {
    raw.sessions.forEach((item, index) => {
      const session = parseSession(item, errors, index);
      if (session) sessions.push(session);
    });
  }
  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    snapshot: {
      engineEpoch: engineEpoch as string,
      seq,
      protocolVersion,
      ...(cleanString(raw.engineVersion, 128) ? { engineVersion: String(raw.engineVersion).trim() } : {}),
      sessions,
      ...(Number.isInteger(Number(raw.outboxBatches)) ? { outboxBatches: Number(raw.outboxBatches) } : {}),
      ...(Number.isInteger(Number(raw.pendingApprovals)) ? { pendingApprovals: Number(raw.pendingApprovals) } : {}),
    },
  };
}
