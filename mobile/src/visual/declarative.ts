/**
 * Pure parser and schema for declarative native UI blocks inside ```smar-ui```
 * fences. When a visual's source is valid declarative JSON, VisualCard renders
 * it with native React Native primitives instead of spawning a WebView.
 */

export type DeclarativeTone = 'accent' | 'good' | 'warn' | 'danger' | 'muted';

export type DeclarativeBlock =
  | { type: 'text'; text: string; muted?: boolean }
  | { type: 'metrics'; items: Array<{ label: string; value: string; note?: string }> }
  | { type: 'list'; items: Array<{ label: string; value: string }> }
  | { type: 'table'; columns: string[]; rows: string[][] }
  | { type: 'checklist'; items: Array<{ id: string; label: string; checked?: boolean }> }
  | { type: 'actions'; items: Array<{ label: string; send?: string; open?: string; primary?: boolean }> }
  | {
      type: 'chart';
      variant: 'bar' | 'hbar';
      unit?: string;
      items: Array<{ label: string; value: number; displayValue?: string; color?: string; note?: string }>;
    }
  | {
      type: 'timeline';
      items: Array<{ title: string; time?: string; detail?: string; status: 'done' | 'active' | 'pending' | 'warn' }>;
    }
  | {
      type: 'matrix';
      xLabel?: string;
      yLabel?: string;
      quadrants: Array<{ title: string; items: string[]; tone: DeclarativeTone }>;
    }
  | {
      type: 'progress';
      items: Array<{ label: string; value: number; max: number; note?: string; tone: DeclarativeTone }>;
    }
  | {
      type: 'scorecard';
      score: string;
      maxScore?: string;
      grade?: string;
      summary?: string;
      tone: DeclarativeTone;
      breakdown?: Array<{ label: string; value: string }>;
    }
  | {
      type: 'diff';
      title?: string;
      lines: Array<{ kind: 'add' | 'remove' | 'context'; text: string }>;
    };

export interface DeclarativeVisual {
  title?: string;
  blocks: DeclarativeBlock[];
}

const MAX_BLOCKS = 12;
const MAX_ITEMS = 50;

function asStr(v: unknown, max = 300): string {
  return String(v ?? '').trim().slice(0, max);
}

function asFiniteNum(v: unknown): number | null {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

const TONES = new Set<DeclarativeTone>(['accent', 'good', 'warn', 'danger', 'muted']);
function asTone(v: unknown, fallback: DeclarativeTone = 'accent'): DeclarativeTone {
  const s = String(v ?? '').toLowerCase() as DeclarativeTone;
  return TONES.has(s) ? s : fallback;
}

function asSafeColor(v: unknown): string | undefined {
  const s = String(v ?? '').trim();
  if (/^#[0-9a-fA-F]{3,8}$/.test(s)) return s;
  return undefined;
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

  if (type === 'chart' && Array.isArray(obj.items)) {
    const variant = String(obj.variant ?? 'hbar').toLowerCase() === 'bar' ? 'bar' : 'hbar';
    const unit = asStr(obj.unit, 24);
    const items = obj.items
      .slice(0, 24)
      .map((item) => {
        if (!item || typeof item !== 'object') return null;
        const r = item as Record<string, unknown>;
        const label = asStr(r.label, 80);
        const value = asFiniteNum(r.value);
        if (!label || value === null) return null;
        const displayValue = asStr(r.displayValue, 40);
        const color = asSafeColor(r.color);
        const note = asStr(r.note, 100);
        return {
          label,
          value,
          ...(displayValue ? { displayValue } : {}),
          ...(color ? { color } : {}),
          ...(note ? { note } : {}),
        };
      })
      .filter((x): x is { label: string; value: number; displayValue?: string; color?: string; note?: string } => x !== null);
    return items.length ? { type: 'chart', variant, ...(unit ? { unit } : {}), items } : null;
  }

  if (type === 'timeline' && Array.isArray(obj.items)) {
    const items = obj.items
      .slice(0, MAX_ITEMS)
      .map((item) => {
        if (!item || typeof item !== 'object') return null;
        const r = item as Record<string, unknown>;
        const title = asStr(r.title ?? r.label, 140);
        if (!title) return null;
        const time = asStr(r.time ?? r.date, 60);
        const detail = asStr(r.detail ?? r.note, 240);
        const rawStatus = String(r.status ?? 'pending').toLowerCase();
        const status: 'done' | 'active' | 'pending' | 'warn' =
          rawStatus === 'done' || rawStatus === 'active' || rawStatus === 'warn' ? rawStatus : 'pending';
        return {
          title,
          ...(time ? { time } : {}),
          ...(detail ? { detail } : {}),
          status,
        };
      })
      .filter((x): x is { title: string; time?: string; detail?: string; status: 'done' | 'active' | 'pending' | 'warn' } => x !== null);
    return items.length ? { type: 'timeline', items } : null;
  }

  if (type === 'matrix' && Array.isArray(obj.quadrants)) {
    const xLabel = asStr(obj.xLabel, 60);
    const yLabel = asStr(obj.yLabel, 60);
    const quadrants = obj.quadrants
      .slice(0, 4)
      .map((q) => {
        if (!q || typeof q !== 'object') return null;
        const r = q as Record<string, unknown>;
        const title = asStr(r.title ?? r.label, 80);
        if (!title) return null;
        const items = Array.isArray(r.items)
          ? r.items.slice(0, 10).map((it) => asStr(it, 120)).filter(Boolean)
          : [];
        return { title, items, tone: asTone(r.tone, 'muted') };
      })
      .filter((x): x is { title: string; items: string[]; tone: DeclarativeTone } => x !== null);
    return quadrants.length ? { type: 'matrix', ...(xLabel ? { xLabel } : {}), ...(yLabel ? { yLabel } : {}), quadrants } : null;
  }

  if (type === 'progress' && Array.isArray(obj.items)) {
    const items = obj.items
      .slice(0, MAX_ITEMS)
      .map((item) => {
        if (!item || typeof item !== 'object') return null;
        const r = item as Record<string, unknown>;
        const label = asStr(r.label, 100);
        const value = asFiniteNum(r.value);
        if (!label || value === null) return null;
        const rawMax = asFiniteNum(r.max);
        const max = rawMax && rawMax > 0 ? rawMax : 100;
        const note = asStr(r.note, 80);
        return { label, value, max, ...(note ? { note } : {}), tone: asTone(r.tone, 'accent') };
      })
      .filter((x): x is { label: string; value: number; max: number; note?: string; tone: DeclarativeTone } => x !== null);
    return items.length ? { type: 'progress', items } : null;
  }

  if (type === 'scorecard') {
    const score = asStr(obj.score, 40);
    if (!score) return null;
    const maxScore = asStr(obj.maxScore, 40);
    const grade = asStr(obj.grade, 24);
    const summary = asStr(obj.summary, 240);
    const tone = asTone(obj.tone, 'accent');
    const breakdown = Array.isArray(obj.breakdown)
      ? obj.breakdown
          .slice(0, 12)
          .map((item) => {
            if (!item || typeof item !== 'object') return null;
            const r = item as Record<string, unknown>;
            const label = asStr(r.label, 60);
            const value = asStr(r.value, 60);
            return label && value ? { label, value } : null;
          })
          .filter((x): x is { label: string; value: string } => x !== null)
      : undefined;
    return {
      type: 'scorecard',
      score,
      ...(maxScore ? { maxScore } : {}),
      ...(grade ? { grade } : {}),
      ...(summary ? { summary } : {}),
      tone,
      ...(breakdown?.length ? { breakdown } : {}),
    };
  }

  if (type === 'diff' && Array.isArray(obj.lines)) {
    const title = asStr(obj.title, 100);
    const lines = obj.lines
      .slice(0, MAX_ITEMS)
      .map((line) => {
        if (typeof line === 'string') {
          if (line.startsWith('+')) return { kind: 'add' as const, text: line.slice(1).slice(0, 240) };
          if (line.startsWith('-')) return { kind: 'remove' as const, text: line.slice(1).slice(0, 240) };
          return { kind: 'context' as const, text: line.slice(0, 240) };
        }
        if (!line || typeof line !== 'object') return null;
        const r = line as Record<string, unknown>;
        const rawKind = String(r.kind ?? r.type ?? 'context').toLowerCase();
        const kind: 'add' | 'remove' | 'context' =
          rawKind === 'add' || rawKind === 'remove' ? rawKind : 'context';
        const text = asStr(r.text ?? r.line, 240);
        return { kind, text };
      })
      .filter((x): x is { kind: 'add' | 'remove' | 'context'; text: string } => x !== null);
    return lines.length ? { type: 'diff', ...(title ? { title } : {}), lines } : null;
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
