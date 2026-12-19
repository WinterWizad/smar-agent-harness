/**
 * Terminal tool contract (Power side).
 *
 * One place that defines, for the agent tools:
 *  - the exact arguments each tool accepts and how they are validated;
 *  - the shape of every result;
 *  - which tools mutate the environment (PLAN mode and approvals);
 *  - which read-only tools may still block (never batch them in parallel);
 *  - who may touch a session (ownership and user-control rules).
 *
 * Pure types and functions only: the runner in services/tools.ts wires this to
 * the engine, and smoke checks exercise it without a device.
 */
import type { SessionState } from './protocol';
import { LIMITS } from './protocol';

export const TERMINAL_TOOL_NAMES = [
  'terminal_start',
  'terminal_read',
  'terminal_wait',
  'terminal_input',
  'terminal_interrupt',
  'terminal_kill',
  'terminal_list',
  'terminal_close',
] as const;
export type TerminalToolName = (typeof TERMINAL_TOOL_NAMES)[number];

/**
 * Tools that change something. PLAN mode refuses them, and they are never run
 * in a parallel batch with read-only calls.
 */
const MUTATING_TERMINAL_TOOLS = new Set<TerminalToolName>([
  'terminal_start',
  'terminal_input',
  'terminal_interrupt',
  'terminal_kill',
  'terminal_close',
]);

export function isMutatingTerminalTool(name: TerminalToolName): boolean {
  return MUTATING_TERMINAL_TOOLS.has(name);
}

/**
 * Read-only tools for mode gating. terminal_read/wait are excluded from
 * parallel batching because they block up to the wait cap; only terminal_list
 * is quick and stateless.
 */
export function isReadOnlyTerminalTool(name: TerminalToolName): boolean {
  return !MUTATING_TERMINAL_TOOLS.has(name);
}

export function canBatchInParallel(name: TerminalToolName): boolean {
  return name === 'terminal_list';
}

/** Per-agent shell permission. Normalization fills the default; here unknown is off. */
export function agentMayUseTerminal(agent: { terminalAccess?: boolean }): boolean {
  return agent.terminalAccess === true;
}

// ---------------------------------------------------------------------------
// Arguments
// ---------------------------------------------------------------------------

/** Longest command string accepted from a model in one call. */
export const MAX_COMMAND_CHARS = 8000;
/** Longest text sent to an interactive process in one call. */
export const MAX_INPUT_CHARS = 8000;
/** Largest page of output a read may request. */
export const MAX_OUTPUT_CHARS = 20000;

export interface StartArgs {
  command?: string;
  cwd?: string;
  label?: string;
  /** Normalized: a command implies "command"; no command implies "interactive". */
  mode: 'command' | 'interactive';
}

export interface ReadArgs {
  session_id: string;
  cursor?: number;
  wait_ms?: number;
  max_chars?: number;
}

export interface WaitArgs {
  session_id: string;
  timeout_ms?: number;
}

export interface InputArgs {
  session_id: string;
  text: string;
  newline?: boolean;
}

export interface SessionArgs {
  session_id: string;
}

export type TerminalToolCall =
  | { tool: 'terminal_start'; args: StartArgs }
  | { tool: 'terminal_read'; args: ReadArgs }
  | { tool: 'terminal_wait'; args: WaitArgs }
  | { tool: 'terminal_input'; args: InputArgs }
  | { tool: 'terminal_interrupt'; args: SessionArgs }
  | { tool: 'terminal_kill'; args: SessionArgs }
  | { tool: 'terminal_list'; args: Record<string, never> }
  | { tool: 'terminal_close'; args: SessionArgs };

export type Validation<T> = { ok: true; value: T } | { ok: false; error: string };

class ArgsError extends Error {}

function fail(message: string): never {
  throw new ArgsError(message);
}

function asObject(raw: unknown): Record<string, unknown> {
  if (raw === undefined || raw === null) return {};
  if (typeof raw === 'string') {
    try {
      const parsed: unknown = JSON.parse(raw);
      return asObject(parsed);
    } catch {
      fail('Arguments are not valid JSON.');
    }
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) fail('Arguments must be a JSON object.');
  return raw as Record<string, unknown>;
}

function cleanString(value: unknown): string {
  return String(value ?? '').trim();
}

function requiredId(value: unknown, field: string): string {
  const id = cleanString(value);
  if (!id) fail(`${field} is required.`);
  if (id.length > 128) fail(`${field} is too long.`);
  if (/[\u0000-\u001f\u007f]/.test(id)) fail(`${field} contains control characters.`);
  return id;
}

function boundedInt(value: unknown, field: string, min: number, max: number, fallback: number): number {
  if (value === undefined) return fallback;
  const number = Number(value);
  if (!Number.isFinite(number)) fail(`${field} must be a number.`);
  return Math.min(max, Math.max(min, Math.floor(number)));
}

function optionalText(value: unknown, field: string, max: number): string | undefined {
  if (value === undefined) return undefined;
  const text = String(value);
  if (text.length > max) fail(`${field} is too long (max ${max} characters).`);
  return text;
}

function safeCwd(value: unknown): string | undefined {
  const cwd = cleanString(value);
  if (!cwd) return undefined;
  if (cwd.length > 512) fail('cwd is too long.');
  if (!cwd.startsWith('/')) fail('cwd must be an absolute path inside the environment.');
  if (/[\u0000\r\n]/.test(cwd)) fail('cwd contains control characters.');
  if (cwd.split('/').includes('..')) fail('cwd cannot contain "..".');
  return cwd;
}

function parseStart(raw: unknown): StartArgs {
  const args = asObject(raw);
  const command = optionalText(args.command, 'command', MAX_COMMAND_CHARS)?.trim() || undefined;
  const modeArg = args.mode === undefined ? undefined : String(args.mode);
  if (modeArg !== undefined && modeArg !== 'command' && modeArg !== 'interactive') {
    fail('mode must be "command" or "interactive".');
  }
  if (modeArg === 'command' && !command) fail('command is required when mode is "command".');
  if (modeArg === 'interactive' && command) {
    fail('mode "interactive" cannot take a command; omit mode to run a command.');
  }
  const label = cleanString(args.label);
  if (label.length > 80) fail('label is too long (max 80 characters).');
  const cwd = safeCwd(args.cwd);
  return {
    ...(command ? { command } : {}),
    ...(cwd ? { cwd } : {}),
    ...(label ? { label } : {}),
    mode: modeArg === 'interactive' || (!modeArg && !command) ? 'interactive' : 'command',
  };
}

function parseRead(raw: unknown): ReadArgs {
  const args = asObject(raw);
  return {
    session_id: requiredId(args.session_id, 'session_id'),
    ...(args.cursor === undefined
      ? {}
      : { cursor: boundedInt(args.cursor, 'cursor', 0, Number.MAX_SAFE_INTEGER, 0) }),
    ...(args.wait_ms === undefined ? {} : { wait_ms: boundedInt(args.wait_ms, 'wait_ms', 0, LIMITS.terminalWaitMaxMs, 0) }),
    ...(args.max_chars === undefined
      ? {}
      : { max_chars: boundedInt(args.max_chars, 'max_chars', 1, MAX_OUTPUT_CHARS, MAX_OUTPUT_CHARS) }),
  };
}

function parseWait(raw: unknown): WaitArgs {
  const args = asObject(raw);
  return {
    session_id: requiredId(args.session_id, 'session_id'),
    ...(args.timeout_ms === undefined
      ? {}
      : { timeout_ms: boundedInt(args.timeout_ms, 'timeout_ms', 0, LIMITS.terminalWaitMaxMs, 0) }),
  };
}

function parseInput(raw: unknown): InputArgs {
  const args = asObject(raw);
  const session_id = requiredId(args.session_id, 'session_id');
  const text = optionalText(args.text, 'text', MAX_INPUT_CHARS) ?? '';
  const newline = args.newline === true;
  if (!text && !newline) fail('text is required (or set newline to press Enter).');
  return { session_id, text, ...(newline ? { newline } : {}) };
}

function parseSession(raw: unknown): SessionArgs {
  const args = asObject(raw);
  return { session_id: requiredId(args.session_id, 'session_id') };
}

/**
 * Validate and normalize one terminal tool call. Unknown tools and bad
 * arguments are returned as errors, never thrown at the model.
 */
export function parseTerminalCall(name: string, raw: unknown): Validation<TerminalToolCall> {
  try {
    switch (name) {
      case 'terminal_start':
        return { ok: true, value: { tool: name, args: parseStart(raw) } };
      case 'terminal_read':
        return { ok: true, value: { tool: name, args: parseRead(raw) } };
      case 'terminal_wait':
        return { ok: true, value: { tool: name, args: parseWait(raw) } };
      case 'terminal_input':
        return { ok: true, value: { tool: name, args: parseInput(raw) } };
      case 'terminal_interrupt':
        return { ok: true, value: { tool: name, args: parseSession(raw) } };
      case 'terminal_kill':
        return { ok: true, value: { tool: name, args: parseSession(raw) } };
      case 'terminal_close':
        return { ok: true, value: { tool: name, args: parseSession(raw) } };
      case 'terminal_list':
        asObject(raw);
        return { ok: true, value: { tool: name, args: {} } };
      default:
        return { ok: false, error: `Unknown terminal tool "${String(name)}".` };
    }
  } catch (error) {
    return {
      ok: false,
      error: error instanceof ArgsError ? error.message : `Invalid arguments: ${(error as Error)?.message ?? 'unknown error'}`,
    };
  }
}

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

export type SessionOwner = { kind: 'user' } | { kind: 'agent'; agentId: string };
export type ControlState = 'user' | 'agent';

export interface SessionSummary {
  sessionId: string;
  owner: SessionOwner;
  mode: 'command' | 'interactive';
  status: SessionState;
  control: ControlState;
  cwd: string;
  label?: string;
  /** Present once the session has finished. */
  exitCode?: number;
  /** Why the session ended or was interrupted (recovered sessions). */
  error?: string;
  /** Last durable update, for recovered sessions. */
  updatedAt?: number;
  /** This entry comes from a persisted record, not a live process. */
  recovered?: boolean;
}

export interface StartResult {
  sessionId: string;
  mode: 'command' | 'interactive';
  status: SessionState;
  cursor: number;
  output: string;
}

export interface ReadResult {
  sessionId: string;
  output: string;
  cursor: number;
  /** Oldest sequence still retained; a cursor below it means lost output. */
  truncatedBefore?: number;
  status: SessionState;
  exitCode?: number;
  control: ControlState;
}

export interface WaitResult {
  sessionId: string;
  status: SessionState;
  exitCode?: number;
  timedOut: boolean;
}

export interface InputResult {
  sessionId: string;
  cursor: number;
  status: SessionState;
}

export interface SignalResult {
  sessionId: string;
  status: SessionState;
}

export interface ListResult {
  sessions: SessionSummary[];
}

export interface CloseResult {
  sessionId: string;
  closed: boolean;
}

// ---------------------------------------------------------------------------
// Session access
// ---------------------------------------------------------------------------

export interface SessionFacts {
  sessionId: string;
  owner: SessionOwner;
  mode: 'command' | 'interactive';
  status: SessionState;
  control: ControlState;
  cwd?: string;
  label?: string;
  /** Present once the session has finished. */
  exitCode?: number;
  error?: string;
  updatedAt?: number;
  recovered?: boolean;
}

export type AccessCode = 'NOT_FOUND' | 'PERMISSION_DENIED' | 'USER_IN_CONTROL';
export type AccessDecision = { ok: true } | { ok: false; code: AccessCode };

/**
 * Can `agentId`'s tool call act on this session?
 *
 *  - terminal_start/list do not target an existing session and are allowed
 *    (start ultimately creates an agent-owned session);
 *  - a missing session is NOT_FOUND;
 *  - user-owned sessions are never touched by agent tools (the user acts in
 *    the Terminal UI), and another agent's session is off limits;
 *  - while the user is in control, mutating tools are refused but reading is
 *    still allowed, so the agent can see what the user typed.
 */
export function checkSessionAccess(
  tool: TerminalToolName,
  facts: SessionFacts | undefined,
  agentId: string,
): AccessDecision {
  if (tool === 'terminal_start' || tool === 'terminal_list') return { ok: true };
  if (!facts) return { ok: false, code: 'NOT_FOUND' };
  if (facts.owner.kind === 'user') return { ok: false, code: 'PERMISSION_DENIED' };
  if (facts.owner.agentId !== agentId) return { ok: false, code: 'PERMISSION_DENIED' };
  if (facts.control === 'user' && isMutatingTerminalTool(tool)) return { ok: false, code: 'USER_IN_CONTROL' };
  return { ok: true };
}
