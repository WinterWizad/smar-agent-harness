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

export function renameSession(state: AppState, agentId: string, sessionId: string, title: string): void {
  const session = (state.sessions[agentId] ?? []).find((item) => item.id === sessionId);
  const clean = title.trim().slice(0, 60);
  if (!session || !clean) return;
  session.title = clean;
  session.updatedAt = Date.now();
}

/** Removes one session and its messages. Starts a fresh session when none remain. */
export function deleteSession(state: AppState, agentId: string, sessionId: string): void {
  const list = state.sessions[agentId] ?? [];
  const remaining = list.filter((item) => item.id !== sessionId);
  state.messages[agentId] = (state.messages[agentId] ?? []).filter((message) => message.sessionId !== sessionId);
  if (!remaining.length) {
    state.sessions[agentId] = [];
    startSession(state, agentId);
    return;
  }
  state.sessions[agentId] = remaining;
  if (state.activeSessions[agentId] === sessionId) {
    state.activeSessions[agentId] = remaining[0].id;
  }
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
    const trace = message.trace?.length ?? 0;
    const toolMessages =
      message.toolMessages?.reduce((sum, entry) => sum + entry.arguments.length + entry.result.length, 0) ?? 0;
    // historyToApi sends structured exchanges instead of the text trace when
    // both exist, so counting both would overestimate and compact early.
    const tools = toolMessages || trace;
    const textLen = message.text?.length ?? 0;
    const partsTextLen = (message.parts ?? [])
      .filter((part) => part.type === 'text')
      .reduce((sum, part) => sum + (part as { text: string }).text.length, 0);
    const visualCount = (message.parts ?? []).filter((part) => part.type === 'visual').length;
    const contentLen = Math.max(textLen, partsTextLen) + visualCount * 40;
    return total + Math.max(8, Math.ceil((contentLen + tools) / 4));
  }, 0);
}

export const CONTEXT_BUDGET = 9000;
/** Whole-request target: chat history + system prompt + workspace + tool schemas. */
export const TOTAL_CONTEXT_BUDGET = 36000;
/** Chat history never shrinks below this during compaction. */
export const MIN_CONTEXT_BUDGET = 4000;
/** Ceiling for the history allowance on large-context models (phone memory/cost). */
export const MAX_CONTEXT_BUDGET = 24000;
/** Room kept for the reply when fitting history to a known model window. */
export const REPLY_RESERVE = 8000;
export const KEEP_RECENT = 6;

/**
 * Chat-history allowance when the request has `overheadTokens` of fixed
 * context. With a known `contextWindowTokens` the allowance follows the
 * model's real window (minus overhead and reply room), capped for the phone;
 * without one, the conservative fixed budget is used.
 */
export function contextAllowance(
  overheadTokens = 0,
  contextWindowTokens?: number,
  replyReserve = REPLY_RESERVE,
): number {
  const overhead = Math.max(0, overheadTokens);
  if (!contextWindowTokens || contextWindowTokens <= 0) {
    return Math.max(MIN_CONTEXT_BUDGET, Math.min(CONTEXT_BUDGET, TOTAL_CONTEXT_BUDGET - overhead));
  }
  const room = contextWindowTokens - overhead - Math.max(REPLY_RESERVE, replyReserve);
  return Math.max(0, Math.min(MAX_CONTEXT_BUDGET, Math.max(MIN_CONTEXT_BUDGET, room)));
}

/** Error/placeholder texts never belong in summaries. */
export function isFailureText(text?: string): boolean {
  const value = (text ?? '').trim();
  if (!value) return true;
  return /^I could not answer\./i.test(value) || /^No reply\.?$/i.test(value) || /^Stopped\.?$/i.test(value);
}

function isUsableAgentText(message: Message): boolean {
  if (message.from !== 'agent' || message.kind !== 'text') return false;
  if (message.status === 'failed' || message.status === 'stopped') return false;
  const hasVisual = (message.parts ?? []).some((part) => part.type === 'visual');
  if (hasVisual) return true;
  return !isFailureText(message.text);
}

/** Strip old compaction boilerplate so summaries never nest inside summaries. */
export function cleanSummaryText(text: string): string {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !/^Earlier turns were compacted on this device\.?$/i.test(line) && !/^Already summarized:$/i.test(line))
    .map((line) => line.replace(/^-\s*Earlier:\s*/i, '').replace(/^Earlier summary:\s*/i, '').replace(/^Earlier notes:\s*/i, ''))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function needsCompaction(
  messages: Message[],
  overheadTokens = 0,
  contextWindowTokens?: number,
  measuredHistoryTokens?: number,
  replyReserve?: number,
): boolean {
  const estimated = estimateTokens(messages);
  // A provider-reported prompt count is ground truth for the last request;
  // it can only raise the estimate for the (larger) current history.
  const historyTokens =
    measuredHistoryTokens && measuredHistoryTokens > estimated ? measuredHistoryTokens : estimated;
  return (
    historyTokens > contextAllowance(overheadTokens, contextWindowTokens, replyReserve) &&
    messages.length > KEEP_RECENT + 2
  );
}

export function transcriptForSummary(messages: Message[]): string {
  return messages
    .filter(
      (message) =>
        message.card?.type === 'summary' ||
        (message.from === 'me' && message.kind === 'text' && !isFailureText(message.text)) ||
        isUsableAgentText(message),
    )
    .map((message) => {
      if (message.card?.type === 'summary') return `Earlier notes: ${cleanSummaryText(message.card.text)}`;
      const tools =
        message.from === 'agent' && message.toolMessages?.length
          ? `\nTool results: ${message.toolMessages
              .map((entry) => `${entry.name}: ${entry.result.slice(0, 200)}`)
              .join(' | ')}`
          : message.from === 'agent' && message.trace
            ? `\nTool trace: ${message.trace.slice(0, 1200)}`
            : '';
      const visuals = (message.parts ?? []).filter((part) => part.type === 'visual');
      const text =
        visuals.length && !(message.text ?? '').trim()
          ? visuals.map((part) => `[Visual shown: ${(part as { title: string }).title}]`).join(' ')
          : (message.text ?? '');
      return `${message.from === 'me' ? 'User' : 'Agent'}: ${text}${tools}`;
    })
    .join('\n')
    // Keep both ends: the newest turns carry corrections, the oldest carry the original framing.
    .replace(/^([\s\S]{6000})[\s\S]*?([\s\S]{2000})$/, '$1\n… (middle omitted) …\n$2');
}

/** Cards that are waiting on the user: compaction must never archive them. */
function isPendingCard(message: Message): boolean {
  if (message.kind !== 'card' || !message.card) return false;
  if (message.card.type === 'draft') return message.card.draft.status !== 'approved';
  if (message.card.type === 'memory' || message.card.type === 'delete' || message.card.type === 'open') {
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
    .filter((message) => message.from === 'me' && message.text && !isFailureText(message.text))
    .slice(-8)
    .map((message) => `- ${message.text?.trim().slice(0, 160)}`);
  const agentPoints = messages
    .filter(isUsableAgentText)
    .slice(-4)
    .map((message) => {
      const visuals = (message.parts ?? []).filter((part) => part.type === 'visual');
      const text =
        (message.text ?? '').trim() ||
        visuals.map((part) => `[Visual shown: ${(part as { title: string }).title}]`).join(' ');
      return `- ${text.trim().slice(0, 160)}`;
    });
  const earlierNotes = messages
    .filter((message) => message.card?.type === 'summary')
    .map((message) => cleanSummaryText((message.card as { text: string }).text).slice(0, 400))
    .filter(Boolean);
  return [
    'Earlier turns were compacted on this device.',
    earlierNotes.length ? `- Earlier: ${earlierNotes.join(' ')}` : '',
    userPoints.length ? 'What you asked:' : '',
    ...userPoints,
    agentPoints.length ? 'What I concluded:' : '',
    ...agentPoints,
  ]
    .filter(Boolean)
    .join('\n');
}
