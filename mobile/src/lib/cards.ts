import type { Draft, Message } from '../types';

/**
 * Fill fields that card views read on cards written by older app versions
 * (or restored from an old backup). A legacy card must never crash the chat
 * list: missing arrays become empty, missing strings become safe defaults,
 * and unknown statuses fall back to the waiting state.
 */
export function sanitizeMessageCards(messages: Record<string, Message[]>): void {
  Object.keys(messages).forEach((agentId) => {
    (messages[agentId] ?? []).forEach((message) => {
      const card = message.card;
      if (!card) return;
      if (card.type === 'draft') {
        const draft = (card.draft ?? {}) as Partial<Draft>;
        card.draft = {
          ...(card.draft ?? ({} as Draft)),
          id: draft.id ?? message.id,
          name: draft.name ?? 'New helper',
          role: draft.role ?? '',
          tone: draft.tone ?? '',
          access: draft.access ?? '',
          description: draft.description ?? '',
          tools: Array.isArray(draft.tools) ? draft.tools : [],
          memoryFiles: Array.isArray(draft.memoryFiles) ? draft.memoryFiles : [],
          status: draft.status === 'approved' ? 'approved' : 'draft',
          createdAt: draft.createdAt ?? message.at ?? Date.now(),
        };
      } else if (card.type === 'memory') {
        card.title = card.title ?? 'Memory';
        card.fileName = card.fileName ?? '';
        card.rows = Array.isArray(card.rows) ? card.rows : [];
        card.status =
          card.status === 'saved' || card.status === 'dismissed' ? card.status : 'suggested';
      } else if (card.type === 'file') {
        card.fileId = card.fileId ?? '';
        card.name = card.name ?? 'file';
        card.path = card.path ?? card.name;
        card.mime = card.mime ?? 'application/octet-stream';
        card.uri = card.uri ?? '';
      } else if (card.type === 'info') {
        card.label = card.label ?? 'Info';
        card.text = card.text ?? '';
        if (card.details !== undefined && !Array.isArray(card.details)) card.details = undefined;
      } else if (card.type === 'open') {
        card.url = card.url ?? '';
        card.status =
          card.status === 'opened' || card.status === 'dismissed' ? card.status : 'suggested';
      } else if (card.type === 'clipboard') {
        card.text = card.text ?? '';
        card.status =
          card.status === 'copied' || card.status === 'dismissed' ? card.status : 'suggested';
      } else if (card.type === 'delete') {
        card.fileId = card.fileId ?? '';
        card.path = card.path ?? '';
        card.status =
          card.status === 'deleted' || card.status === 'dismissed' ? card.status : 'suggested';
      } else if (card.type === 'summary') {
        card.text = card.text ?? '';
        card.archivedCount = card.archivedCount ?? 0;
      } else if (card.type === 'app') {
        card.appId = card.appId ?? '';
        card.name = card.name ?? (card.appId || 'App');
        card.status =
          card.status === 'running' || card.status === 'stopped' || card.status === 'crashed'
            ? card.status
            : 'stopped';
      }
    });
  });
}
