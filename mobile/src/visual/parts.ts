import type { Message, MessagePart } from '../types';
import { MAX_VISUAL_BYTES } from './contract';

export function messageParts(message: Message): MessagePart[] {
  return message.parts ?? [];
}

export function hasVisualParts(message: Message): boolean {
  return messageParts(message).some((p) => p.type === 'visual');
}

export function messageHasContent(message: Message): boolean {
  if (message.kind === 'card') return true;
  if ((message.text ?? '').trim()) return true;
  if (message.attachments?.length) return true;
  if (message.trace?.trim()) return true;
  if (message.toolMessages?.length) return true;
  return hasVisualParts(message);
}

export function collectReferencedVisualIds(messages: Record<string, Message[]>): Set<string> {
  const ids = new Set<string>();
  for (const list of Object.values(messages)) {
    for (const msg of list) {
      for (const part of msg.parts ?? []) {
        if (part.type === 'visual' && part.visualId) {
          ids.add(part.visualId);
        }
      }
    }
  }
  return ids;
}

export function messagePreview(message: Message): string {
  if (message.kind === 'card') return message.card?.type ?? 'card';
  const visuals = messageParts(message).filter((p) => p.type === 'visual') as Extract<MessagePart, { type: 'visual' }>[];
  if (visuals.length) {
    const title = visuals[0].title;
    return visuals.length > 1 ? `Visual: ${title} (+${visuals.length - 1})` : `Visual: ${title}`;
  }
  const text = (message.text ?? '').trim();
  if (text) return text.slice(0, 80);
  if (message.attachments?.length) return 'Attachment';
  return '';
}

export function projectForModel(message: Message): string {
  // HTML source is never replayed; only a compact placeholder (with visualId for iterative tools).
  const visuals = messageParts(message).filter((p) => p.type === 'visual') as Extract<MessagePart, { type: 'visual' }>[];
  const textParts = messageParts(message).filter((p) => p.type === 'text') as Extract<MessagePart, { type: 'text' }>[];
  const text = textParts.length
    ? textParts.map((p) => p.text).join('\n')
    : (message.text ?? '').trim();
  const placeholders = visuals
    .map((v) =>
      v.status === 'ready' && v.visualId
        ? `[Visual shown: ${v.title}] (visualId: ${v.visualId})`
        : `[Visual unavailable: ${v.title}]`,
    )
    .join(' ');
  const combined = [text, placeholders].filter(Boolean).join(' ').trim();
  return combined;
}

export function estimateMessageTokens(message: Message): number {
  const base = message.text?.length ?? 0;
  const partsText = messageParts(message)
    .filter((p): p is Extract<MessagePart, { type: 'text' }> => p.type === 'text')
    .reduce((sum, p) => sum + p.text.length, 0);
  const visuals = messageParts(message).filter((p) => p.type === 'visual').length;
  // visuals cost a small fixed estimate (title only, source never counted)
  const visualCost = visuals * 40;
  const len = Math.max(base, partsText) + visualCost;
  return Math.max(8, Math.ceil(len / 4));
}

export function visualTitles(message: Message): string[] {
  return messageParts(message)
    .filter((p): p is Extract<MessagePart, { type: 'visual' }> => p.type === 'visual')
    .map((p) => p.title);
}

export function shouldRunVisualGc(
  previousMessages: Record<string, Message[]>,
  nextMessages: Record<string, Message[]>,
): boolean {
  return collectReferencedVisualIds(nextMessages).size < collectReferencedVisualIds(previousMessages).size;
}

export function normalizeVisualSettings(settings?: { visualReplies?: boolean }): boolean {
  return settings?.visualReplies !== false;
}

export function canAcquireVisualSlot(
  visible: boolean,
  status: 'ready' | 'unavailable',
  activeCount: number,
  maxActive: number,
  bypassSlotCap = false,
): boolean {
  if (!visible || status !== 'ready') return false;
  return bypassSlotCap || activeCount < maxActive;
}

export function finalizeStaleStreamingMessages(messages: Record<string, Message[]>): Record<string, Message[]> {
  for (const list of Object.values(messages)) {
    for (const msg of list ?? []) {
      if (msg.status === 'streaming') {
        msg.status = 'stopped';
        const trimmed = (msg.text ?? '').trim();
        if ((!trimmed || /^Thinking[.…]*$/i.test(trimmed)) && !hasVisualParts(msg)) {
          msg.text = 'Stopped (interrupted).';
        }
      }
    }
  }
  return messages;
}

export { MAX_VISUAL_BYTES };