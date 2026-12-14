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

export const CONTEXT_BUDGET = 5200;
export const KEEP_RECENT = 6;

export function needsCompaction(messages: Message[]): boolean {
  return estimateTokens(messages) > CONTEXT_BUDGET && messages.length > KEEP_RECENT + 2;
}

export function transcriptForSummary(messages: Message[]): string {
  return messages
    .filter((message) => message.kind === 'text' || message.card?.type === 'summary')
    .map((message) =>
      message.card?.type === 'summary'
        ? `Earlier summary: ${message.card.text}`
        : `${message.from === 'me' ? 'User' : 'Agent'}: ${message.text}`,
    )
    .join('\n')
    .slice(0, 8000);
}

/** Cards that are waiting on the user: compaction must never archive them. */
function isPendingCard(message: Message): boolean {
  if (message.kind !== 'card' || !message.card) return false;
  if (message.card.type === 'draft') return message.card.draft.status !== 'approved';
  if (message.card.type === 'memory' || message.card.type === 'delete') {
    return message.card.status === 'suggested';
  }
  return false;
}

/** Replaces older turns with one summary card and keeps the recent tail. */
export function applyCompaction(
  messages: Message[],
  summaryText: string,
  keep = KEEP_RECENT,
): Message[] {
  const recent = messages.slice(-keep);
  const archived = messages.slice(0, messages.length - recent.length);
  // Pending approvals carry the only UI for those actions; dropping them
  // silently loses drafts, memory saves and delete confirmations.
  const pending = archived.filter(isPendingCard);
  const archivedCount = archived.length;
  const firstRecent = recent[0]?.at ?? Date.now();
  const sessionId =
    recent.find((message) => message.sessionId)?.sessionId ??
    messages[messages.length - 1]?.sessionId;
  const summary: Message = {
    id: uid('summary'),
    from: 'agent',
    kind: 'card',
    at: firstRecent - 1,
    sessionId,
    card: { type: 'summary', text: summaryText.trim(), archivedCount },
  };
  return [summary, ...pending, ...recent];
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
  const earlierSummaries = messages
    .filter((message) => message.card?.type === 'summary')
    .slice(-2)
    .map((message) => `- Earlier: ${(message.card as { text: string }).text.trim().slice(0, 160)}`);
  return [
    'Earlier turns were compacted on this device.',
    earlierSummaries.length ? 'Already summarized:' : '',
    ...earlierSummaries,
    userPoints.length ? 'What you asked:' : '',
    ...userPoints,
    agentPoints.length ? 'What I concluded:' : '',
    ...agentPoints,
  ]
    .filter(Boolean)
    .join('\n');
}
