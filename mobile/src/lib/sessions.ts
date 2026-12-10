import type { AppState, Message, Session } from '../types';
import { uid } from './id';

export function sessionsFor(state: AppState, agentId: string): Session[] {
  return state.sessions[agentId] ?? [];
}

export function activeSessionId(state: AppState, agentId: string): string {
  const sessions = sessionsFor(state, agentId);
  const active = state.activeSessions[agentId];
  if (active && sessions.some((session) => session.id === active)) return active;
  return sessions[0]?.id ?? '';
}

export function sessionMessages(state: AppState, agentId: string): Message[] {
  const sessionId = activeSessionId(state, agentId);
  return (state.messages[agentId] ?? []).filter(
    (message) => !message.sessionId || message.sessionId === sessionId,
  );
}

export function startSession(state: AppState, agentId: string): Session {
  const sessions = state.sessions[agentId] ?? (state.sessions[agentId] = []);
  const session: Session = {
    id: uid('sess'),
    title: `Session ${sessions.length + 1}`,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  sessions.unshift(session);
  state.activeSessions[agentId] = session.id;
  return session;
}

export function switchSession(state: AppState, agentId: string, sessionId: string): void {
  state.activeSessions[agentId] = sessionId;
}

/** Rough token estimate: ~4 characters per token, with a floor per message. */
export function estimateTokens(messages: Message[]): number {
  return messages.reduce((total, message) => {
    if (message.kind === 'card') {
      if (message.card?.type === 'summary') return total + Math.ceil(message.card.text.length / 4);
      if (message.card?.type === 'draft') return total + 120;
      if (message.card?.type === 'memory') return total + 80;
      if (message.card?.type === 'file') return total + 40;
      if (message.card?.type === 'delete') return total + 40;
      if (message.card?.type === 'info') return total + Math.ceil(message.card.text.length / 4);
      return total + 40;
    }
    return total + Math.max(8, Math.ceil((message.text?.length ?? 0) / 4));
  }, 0);
}

/**
 * Context budget (estimated tokens) before compaction kicks in. Default for
 * settings.contextTokens; Nemotron VL 120B supports ~1M, so the ceiling is
 * 1M and the default leaves headroom for the reply + system prompt.
 */
export const DEFAULT_CONTEXT_TOKENS = 600_000;
export const MAX_CONTEXT_TOKENS = 1_000_000;
export const KEEP_RECENT = 6;

/** Normalise any stored/user context budget into a safe range. */
export function contextBudgetFor(value: number | undefined): number {
  if (!Number.isFinite(value)) return DEFAULT_CONTEXT_TOKENS;
  return Math.min(MAX_CONTEXT_TOKENS, Math.max(1024, Math.floor(value!)));
}

/**
 * Compaction is the ONLY way old history leaves context: history is never
 * hard-sliced. Fires when the estimated token count exceeds the budget
 * (default 600k) and there are more than KEEP_RECENT+2 messages. Pass the
 * user's configured budget from settings.contextTokens.
 */
export function needsCompaction(messages: Message[], contextTokens?: number): boolean {
  return (
    estimateTokens(messages) > contextBudgetFor(contextTokens) &&
    messages.length > KEEP_RECENT + 2
  );
}

/**
 * Transcript fed to the summariser. Now that the context budget is large,
 * the archived span can be long: keep head + tail (rarely-important middle
 * is the lossy part, same as any summary) instead of a flat 8k-char head cut.
 */
export function transcriptForSummary(messages: Message[], limit = 120_000): string {
  const lines = messages
    .filter((message) => message.kind === 'text')
    .map((message) => `${message.from === 'me' ? 'User' : 'Agent'}: ${message.text}`);
  const full = lines.join('\n');
  if (full.length <= limit) return full;
  const head = Math.floor(limit * 0.6);
  const tail = limit - head;
  return `${full.slice(0, head)}\n[… middle omitted in transcript …]\n${full.slice(-tail)}`;
}

/** Replaces older turns with one summary card and keeps the recent tail. */
export function applyCompaction(
  messages: Message[],
  summaryText: string,
  keep = KEEP_RECENT,
): Message[] {
  const recent = messages.slice(-keep);
  const archivedCount = messages.length - recent.length;
  const firstRecent = recent[0]?.at ?? Date.now();
  const summary: Message = {
    id: uid('summary'),
    from: 'agent',
    kind: 'card',
    at: firstRecent - 1,
    sessionId: recent[0]?.sessionId,
    card: { type: 'summary', text: summaryText.trim(), archivedCount },
  };
  return [summary, ...recent];
}

/** Deterministic fallback used when no model is configured or the call fails. */
export function localSummary(messages: Message[]): string {
  const userPoints = messages
    .filter((message) => message.from === 'me' && message.text)
    .slice(-8)
    .map((message) => `- ${message.text?.trim().slice(0, 160)}`);
  const agentPoints = messages
    .filter((message) => message.from === 'agent' && message.text)
    .slice(-4)
    .map((message) => `- ${message.text?.trim().slice(0, 160)}`);
  return [
    'Earlier turns were compacted on this device.',
    userPoints.length ? 'What you asked:' : '',
    ...userPoints,
    agentPoints.length ? 'What I concluded:' : '',
    ...agentPoints,
  ]
    .filter(Boolean)
    .join('\n');
}
