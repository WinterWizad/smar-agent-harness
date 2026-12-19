/**
 * Audit log viewer.
 *
 * Turns the durable audit entries into the rows, action counts and filter
 * options the Settings panel shows. Entries arrive newest-first from the audit
 * log; this module caps the list, filters by action and free-text query, and
 * assigns a tone by action family. Pure, so the rules are smoke-tested.
 */
import type { AuditEntry } from './auditLog';

export type AuditTone = 'ok' | 'info' | 'warning' | 'error';

export interface AuditActionOption {
  action: string;
  label: string;
  count: number;
  active: boolean;
}

export interface AuditRow {
  at: number;
  time: string;
  actor: string;
  action: string;
  summary: string;
  correlationId?: string;
  tone: AuditTone;
}

export interface AuditViewer {
  rows: AuditRow[];
  total: number;
  matched: number;
  shown: number;
  actions: AuditActionOption[];
  discarded: number;
  tone: AuditTone;
  summary: string;
  empty?: string;
}

export const DEFAULT_AUDIT_LIMIT = 100;
export const ALL_ACTIONS = 'all';

const ERROR_HINTS = ['deny', 'fail', 'error', 'overwrite', 'blocked', 'invalid'];
const WARNING_HINTS = ['remov', 'reset', 'access', 'approval', 'takeover', 'leave', 'permission'];
const OK_HINTS = ['import', 'send', 'install', 'update', 'add', 'ack', 'stage', 'approve'];

/** Tone by action family; the worst matching hint wins. */
export function auditTone(action: string): AuditTone {
  const text = String(action ?? '').toLowerCase();
  if (ERROR_HINTS.some((hint) => text.includes(hint))) return 'error';
  if (WARNING_HINTS.some((hint) => text.includes(hint))) return 'warning';
  if (OK_HINTS.some((hint) => text.includes(hint))) return 'ok';
  return 'info';
}

/** Deterministic local-date label; invalid timestamps are dashed. */
export function auditTime(at: number): string {
  const value = Number(at);
  if (!Number.isFinite(value) || value <= 0) return '--';
  try {
    return new Date(value).toISOString().replace('T', ' ').slice(0, 19);
  } catch {
    return '--';
  }
}

export function filterAuditEntries(
  entries: AuditEntry[],
  filter: { action?: string; query?: string } = {},
  limit = DEFAULT_AUDIT_LIMIT,
  discarded = 0,
): AuditViewer {
  const dropped = Math.max(0, Math.floor(Number(discarded) || 0));
  const action = String(filter.action ?? ALL_ACTIONS);
  const query = String(filter.query ?? '').trim();
  const needle = query.toLowerCase();
  const cap = Math.max(1, Math.floor(Number(limit) || DEFAULT_AUDIT_LIMIT));

  const counts = new Map<string, number>();
  for (const entry of entries) counts.set(entry.action, (counts.get(entry.action) ?? 0) + 1);

  const matched = entries.filter((entry) => {
    if (action !== ALL_ACTIONS && entry.action !== action) return false;
    if (!needle) return true;
    return `${entry.actor} ${entry.action} ${entry.summary} ${entry.correlationId ?? ''}`
      .toLowerCase()
      .includes(needle);
  });
  const rows: AuditRow[] = matched.slice(0, cap).map((entry) => ({
    at: entry.at,
    time: auditTime(entry.at),
    actor: entry.actor,
    action: entry.action,
    summary: entry.summary,
    ...(entry.correlationId ? { correlationId: entry.correlationId } : {}),
    tone: auditTone(entry.action),
  }));

  const tone: AuditTone = rows.some((row) => row.tone === 'error')
    ? 'error'
    : rows.some((row) => row.tone === 'warning')
      ? 'warning'
      : 'info';
  const actions: AuditActionOption[] = [
    { action: ALL_ACTIONS, label: 'All', count: entries.length, active: action === ALL_ACTIONS },
    ...[...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([name, count]) => ({ action: name, label: name, count, active: action === name })),
  ];
  const summaryParts = [
    `${rows.length} of ${entries.length} entr${entries.length === 1 ? 'y' : 'ies'}`,
    ...(action === ALL_ACTIONS ? [] : [action]),
    ...(query ? [`“${query}”`] : []),
    ...(dropped ? [`${dropped} malformed line${dropped === 1 ? '' : 's'} skipped`] : []),
  ];
  return {
    rows,
    total: entries.length,
    matched: matched.length,
    shown: rows.length,
    actions,
    discarded: dropped,
    tone,
    summary: summaryParts.join(' · '),
    ...(rows.length ? {} : { empty: entries.length ? 'No entries match this filter.' : 'No audit entries yet.' }),
  };
}
