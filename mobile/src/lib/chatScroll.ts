/**
 * Pure scroll-follow rules for ChatScreen.
 * Prevents unexpected jumps when tool calls update UI height or when the user
 * interacts with cards (e.g. tapping Delete/Save/Open) while scrolled up.
 */

export interface ScrollPositionInput {
  offsetY: number;
  viewportHeight: number;
  contentHeight: number;
  threshold?: number;
}

export type ChatScrollReason =
  | 'user-send'
  | 'session-switch'
  | 'agent-append'
  | 'tool-step'
  | 'card-action';

/**
 * True when the user is already near the bottom of the chat transcript.
 * Small or unmeasured content defaults to true so short chats stay pinned.
 */
export function isNearScrollBottom({
  offsetY,
  viewportHeight,
  contentHeight,
  threshold = 120,
}: ScrollPositionInput): boolean {
  if (viewportHeight <= 0 || contentHeight <= 0) return true;
  if (contentHeight <= viewportHeight + threshold) return true;
  return offsetY + viewportHeight >= contentHeight - threshold;
}

/**
 * Content resize (streaming tokens, card status shrink, tool step expand)
 * should only follow the bottom while actively streaming AND already near bottom.
 */
export function shouldFollowContentResize(input: {
  isStreaming: boolean;
  isNearBottom: boolean;
}): boolean {
  return input.isStreaming && input.isNearBottom;
}

/**
 * Explicit scroll decisions for chat events:
 * - user-send / session-switch always scroll to bottom
 * - tool-step / card-action never jump the scroll position
 * - agent-append follows only if the user is already near the bottom
 */
export function shouldScrollOnMessageEvent(input: {
  reason: ChatScrollReason;
  isNearBottom: boolean;
}): boolean {
  if (input.reason === 'user-send' || input.reason === 'session-switch') return true;
  if (input.reason === 'tool-step' || input.reason === 'card-action') return false;
  return input.isNearBottom;
}
