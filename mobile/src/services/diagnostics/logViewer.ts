/**
 * Engine log tail viewer.
 *
 * Turns the validated diagnostics bundle's log lines into the rows, level
 * counts and filter options the Settings panel shows. Newest first, capped for
 * display, with an explicit empty state. Pure, so the rules are smoke-tested.
 */
import type { DiagnosticsLogLine, LogLevel } from './diagnostics';

export type LogLevelFilter = 'all' | LogLevel;
export type LogTone = 'muted' | 'ok' | 'warning' | 'error';

export interface LogRowView {
  at: number;
  time: string;
  level: LogLevel;
  tag: string;
  message: string;
  tone: LogTone;
}

export interface LogLevelOption {
  level: LogLevelFilter;
  label: string;
  count: number;
  active: boolean;
}

export interface LogTailView {
  rows: LogRowView[];
  total: number;
  matched: number;
  shown: number;
  counts: Record<LogLevel, number>;
  levels: LogLevelOption[];
  tone: LogTone;
  summary: string;
  empty?: string;
}

export const LOG_LEVEL_LABELS: Record<LogLevel, string> = {
  debug: 'Debug',
  info: 'Info',
  warn: 'Warn',
  error: 'Error',
};

/** Severity order for the filter chips: worst first. */
export const LOG_LEVEL_ORDER: LogLevel[] = ['error', 'warn', 'info', 'debug'];

const TONES: Record<LogLevel, LogTone> = {
  debug: 'muted',
  info: 'ok',
  warn: 'warning',
  error: 'error',
};

export const DEFAULT_LOG_LIMIT = 100;

/** Deterministic UTC clock for a row; unknown timestamps are dashed. */
export function clockTime(at: number): string {
  const value = Number(at);
  if (!Number.isFinite(value) || value <= 0) return '--:--:--';
  try {
    return new Date(value).toISOString().slice(11, 19);
  } catch {
    return '--:--:--';
  }
}

export function filterLogLines(
  lines: DiagnosticsLogLine[],
  filter: { level?: LogLevelFilter; query?: string } = {},
  limit = DEFAULT_LOG_LIMIT,
): LogTailView {
  const level = filter.level ?? 'all';
  const query = String(filter.query ?? '').trim();
  const needle = query.toLowerCase();
  const cap = Math.max(1, Math.floor(Number(limit) || DEFAULT_LOG_LIMIT));
  const counts: Record<LogLevel, number> = { debug: 0, info: 0, warn: 0, error: 0 };
  for (const line of lines) counts[line.level] += 1;

  const matched = lines.filter((line) => {
    if (level !== 'all' && line.level !== level) return false;
    if (!needle) return true;
    return `${line.tag} ${line.message}`.toLowerCase().includes(needle);
  });
  const rows: LogRowView[] = matched
    .slice(-cap)
    .reverse()
    .map((line) => ({
      at: line.at,
      time: clockTime(line.at),
      level: line.level,
      tag: line.tag,
      message: line.message,
      tone: TONES[line.level],
    }));

  const tone: LogTone = rows.some((row) => row.level === 'error')
    ? 'error'
    : rows.some((row) => row.level === 'warn')
      ? 'warning'
      : 'ok';
  const summaryParts = [
    `${rows.length} of ${lines.length} line${lines.length === 1 ? '' : 's'}`,
    ...(level === 'all' ? [] : [LOG_LEVEL_LABELS[level]]),
    ...(query ? [`“${query}”`] : []),
    ...(counts.error ? [`${counts.error} error${counts.error === 1 ? '' : 's'}`] : []),
  ];
  const levels: LogLevelOption[] = [
    { level: 'all', label: 'All', count: lines.length, active: level === 'all' },
    ...LOG_LEVEL_ORDER.map((item) => ({
      level: item as LogLevelFilter,
      label: LOG_LEVEL_LABELS[item],
      count: counts[item],
      active: level === item,
    })),
  ];
  return {
    rows,
    total: lines.length,
    matched: matched.length,
    shown: rows.length,
    counts,
    levels,
    tone,
    summary: summaryParts.join(' · '),
    ...(rows.length
      ? {}
      : { empty: lines.length ? 'No lines match this filter.' : 'No log lines yet.' }),
  };
}
