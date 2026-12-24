/**
 * Pure parser and schema for declarative native UI blocks inside ```smar-ui```
 * fences. When a visual's source is valid declarative JSON, VisualCard renders
 * it with native React Native primitives instead of spawning a WebView.
 */

export type DeclarativeBlock =
  | { type: 'text'; text: string; muted?: boolean }
  | { type: 'metrics'; items: Array<{ label: string; value: string; note?: string }> }
  | { type: 'list'; items: Array<{ label: string; value: string }> }
  | { type: 'table'; columns: string[]; rows: string[][] }
  | { type: 'checklist'; items: Array<{ id: string; label: string; checked?: boolean }> }
  | { type: 'actions'; items: Array<{ label: string; send?: string; open?: string; primary?: boolean }> };

export interface DeclarativeVisual {
  title?: string;
  blocks: DeclarativeBlock[];
}

const MAX_BLOCKS = 12;
const MAX_ITEMS = 50;

function asStr(v: unknown, max = 300): string {
  return String(v ?? '').trim().slice(0, max);
}

function parseBlock(raw: unknown): DeclarativeBlock | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const type = String(obj.type ?? obj.kind ?? '').toLowerCase();

  if (type === 'text') {
    const text = asStr(obj.text, 1000);
    if (!text) return null;
    return { type: 'text', text, ...(obj.muted ? { muted: true } : {}) };
  }

  if (type === 'metrics' && Array.isArray(obj.items)) {
    const items = obj.items
      .slice(0, MAX_ITEMS)
      .map((item) => {
        if (!item || typeof item !== 'object') return null;
        const r = item as Record<string, unknown>;
        const label = asStr(r.label, 80);
        const value = asStr(r.value, 80);
        if (!label || !value) return null;
        const note = asStr(r.note, 120);
        return { label, value, ...(note ? { note } : {}) };
      })
      .filter((x): x is { label: string; value: string; note?: string } => x !== null);
    return items.length ? { type: 'metrics', items } : null;
  }

  if (type === 'list' && Array.isArray(obj.items)) {
    const items = obj.items
      .slice(0, MAX_ITEMS)
      .map((item) => {
        if (!item || typeof item !== 'object') return null;
        const r = item as Record<string, unknown>;
        const label = asStr(r.label ?? r.key, 120);
        const value = asStr(r.value, 300);
        if (!label) return null;
        return { label, value };
      })
      .filter((x): x is { label: string; value: string } => x !== null);
    return items.length ? { type: 'list', items } : null;
  }

  if (type === 'table' && Array.isArray(obj.columns) && Array.isArray(obj.rows)) {
    const columns = obj.columns.slice(0, 8).map((c) => asStr(c, 60)).filter(Boolean);
    if (!columns.length) return null;
    const rows = obj.rows
      .slice(0, MAX_ITEMS)
      .filter((r): r is unknown[] => Array.isArray(r))
      .map((r) => columns.map((_, idx) => asStr(r[idx], 120)));
    return rows.length ? { type: 'table', columns, rows } : null;
  }

  if (type === 'checklist' && Array.isArray(obj.items)) {
    const items = obj.items
      .slice(0, MAX_ITEMS)
      .map((item, idx) => {
        if (typeof item === 'string') {
          const label = asStr(item, 200);
          return label ? { id: `item-${idx}`, label, checked: false } : null;
        }
        if (!item || typeof item !== 'object') return null;
        const r = item as Record<string, unknown>;
        const label = asStr(r.label ?? r.text, 200);
        if (!label) return null;
        const id = asStr(r.id, 60) || `item-${idx}`;
        return { id, label, checked: r.checked === true };
      })
      .filter((x): x is { id: string; label: string; checked: boolean } => x !== null);
    return items.length ? { type: 'checklist', items } : null;
  }

  if (type === 'actions' && Array.isArray(obj.items)) {
    const items = obj.items
      .slice(0, 8)
      .map((item) => {
        if (!item || typeof item !== 'object') return null;
        const r = item as Record<string, unknown>;
        const label = asStr(r.label, 80);
        const send = asStr(r.send, 500);
        const open = asStr(r.open, 500);
        if (!label || (!send && !open)) return null;
        return {
          label,
          ...(send ? { send } : {}),
          ...(open ? { open } : {}),
          ...(r.primary ? { primary: true } : {}),
        };
      })
      .filter((x): x is { label: string; send?: string; open?: string; primary?: boolean } => x !== null);
    return items.length ? { type: 'actions', items } : null;
  }

  return null;
}

export function parseDeclarativeVisual(source: string): DeclarativeVisual | null {
  const trimmed = source.trim();
  if (!trimmed.startsWith('{')) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const obj = parsed as Record<string, unknown>;
  const rawBlocks = Array.isArray(obj.blocks) ? obj.blocks : obj.type || obj.kind ? [obj] : null;
  if (!rawBlocks) return null;

  const blocks = rawBlocks
    .slice(0, MAX_BLOCKS)
    .map(parseBlock)
    .filter((b): b is DeclarativeBlock => b !== null);
  if (!blocks.length) return null;

  const title = asStr(obj.title, 120);
  return { ...(title ? { title } : {}), blocks };
}
