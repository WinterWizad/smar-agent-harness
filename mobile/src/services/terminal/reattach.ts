/**
 * Reattach UX rules.
 *
 * After a Power restart a session can still be running in the engine while its
 * UI is gone (`detached`). Reattaching throws away the local render buffer and
 * reads the engine's retained log from the start, so the view is never built on
 * a stale cursor. If the engine trimmed output meanwhile, the read carries
 * `truncatedBefore` and the renderer emits a gap command; this module turns
 * that into the notice the screen shows.
 */
import type { SessionSummary } from './contract';
import type { RendererCommand } from './renderer';

export interface ReattachView {
  offered: boolean;
  hint?: string;
}

/** Reattach is offered only for detached sessions. */
export function reattachFor(session?: SessionSummary): ReattachView {
  if (!session || session.status !== 'detached') return { offered: false };
  return {
    offered: true,
    hint: `${session.label ?? session.sessionId} kept running after Power restarted. Reattach to read its log.`,
  };
}

/** A recovered session the user can dismiss after reviewing it. */
export function canDismissRecovered(session?: SessionSummary): boolean {
  return session?.recovered === true && session.status !== 'running' && session.status !== 'starting';
}

export interface GapRange {
  missedFrom: number;
  missedTo: number;
}

/** The first gap command in a renderer batch, if any. */
export function gapFromCommands(commands: RendererCommand[]): GapRange | undefined {
  for (const command of commands) {
    if (command.type === 'gap') return { missedFrom: command.missedFrom, missedTo: command.missedTo };
  }
  return undefined;
}

export function describeGap(gap: GapRange): string {
  const missing = Math.max(0, gap.missedTo - gap.missedFrom);
  return `Output before seq ${gap.missedTo} was trimmed by the engine (${missing} seq missing).`;
}
