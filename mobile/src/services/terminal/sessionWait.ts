/**
 * Rules for the terminal output pump on the Power side.
 *
 * Instead of polling `session.read` on a fixed interval, the Terminal screen
 * long-polls `session.wait`: it returns when there is new output or a state
 * change (or the timeout expires), and only then is a read worthwhile. This
 * module holds the decisions (timeout clamp, what a wait result means, how soon
 * to wait again) so they are pure and covered by smoke checks.
 */
import { LIMITS, type SessionState } from './protocol';
import type { WaitResult } from './contract';

/** A short wait keeps the engine responsive to input while idle. */
export const DEFAULT_WAIT_TIMEOUT_MS = 2_000;
/** Pause after an empty timeout so the loop never spins. */
export const WAIT_RETRY_DELAY_MS = 250;

/** States in which no further output can arrive. */
const TERMINAL_STATES: readonly SessionState[] = ['exited', 'killed', 'failed', 'closed'];

export interface WaitView {
  /** Keep waiting for more output or state changes. */
  keepWaiting: boolean;
  /** A read is worthwhile now. */
  readNow: boolean;
  label: string;
  tone: 'muted' | 'ok' | 'warning';
}

export function isTerminalState(status: SessionState): boolean {
  return TERMINAL_STATES.includes(status);
}

/** Clamps a wait timeout into the protocol range; invalid input uses the default. */
export function clampWaitTimeout(timeoutMs?: number): number {
  const value = Number(timeoutMs);
  if (!Number.isFinite(value)) return DEFAULT_WAIT_TIMEOUT_MS;
  return Math.min(LIMITS.terminalWaitMaxMs, Math.max(0, Math.floor(value)));
}

/** Turns a wait result into what the screen shows and does next. */
export function describeWait(result: WaitResult, options: { recovered?: boolean } = {}): WaitView {
  if (options.recovered) {
    // A recovered session is already over: read its durable log once.
    return { keepWaiting: false, readNow: true, label: 'Recovered log', tone: 'warning' };
  }
  if (isTerminalState(result.status)) {
    const code = result.exitCode !== undefined ? ` · exit ${result.exitCode}` : '';
    return {
      keepWaiting: false,
      readNow: true,
      label:
        result.status === 'exited'
          ? `Exited${code}`
          : `Session ${result.status}${code}`,
      tone: result.status === 'exited' ? 'ok' : 'warning',
    };
  }
  if (result.timedOut) {
    return { keepWaiting: true, readNow: false, label: 'Waiting for output…', tone: 'muted' };
  }
  return {
    keepWaiting: true,
    readNow: true,
    label: result.status === 'running' ? 'New output' : `Session ${result.status}`,
    tone: 'ok',
  };
}

/** Delay before the next wait: immediate after a change, short after a timeout. */
export function nextWaitDelay(view: WaitView): number {
  return view.readNow ? 0 : WAIT_RETRY_DELAY_MS;
}
