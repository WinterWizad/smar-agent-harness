/**
 * Engine diagnostics on the Power side.
 *
 * The engine builds a bounded, already-redacted support bundle
 * (DiagnosticsExport.kt). Power never trusts that blindly: it validates the
 * shape and bounds strictly, turns it into readable sections with a one-line
 * summary, and re-applies the shared secret redaction at the share boundary as
 * defence in depth.
 */
import type { Validation } from '../terminal/contract';
import { redactSecrets } from '../terminal/auditLog';
import { formatStorageBytes } from '../storage/storageBreakdown';

export const DIAGNOSTICS_KIND = 'smar-engine-diagnostics';
export const DIAGNOSTICS_VERSION = 1;

export const DIAGNOSTICS_MAX = {
  logLines: 200,
  auditEntries: 100,
  sessions: 128,
  areas: 16,
  text: 2_000,
  shortText: 128,
  pathText: 512,
} as const;

export const LOG_LEVELS = ['debug', 'info', 'warn', 'error'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export interface DiagnosticsLogLine {
  at: number;
  level: LogLevel;
  tag: string;
  message: string;
}

export interface DiagnosticsAuditEntry {
  at: number;
  actor: string;
  action: string;
  summary: string;
  correlationId?: string;
}

export interface DiagnosticsSession {
  sessionId: string;
  ownerAgentId?: string;
  mode: string;
  state: string;
  exitCode?: number;
  cursor: number;
  leaseAgentId?: string;
  cwd: string;
  label?: string;
  updatedAt: number;
}

export interface DiagnosticsStorageArea {
  area: string;
  bytes: number;
}

export interface DiagnosticsBundle {
  kind: typeof DIAGNOSTICS_KIND;
  version: typeof DIAGNOSTICS_VERSION;
  generatedAt: number;
  engine: { version: string; protocolVersion: number; epoch: string };
  logs: { discarded: number; lines: DiagnosticsLogLine[] };
  audit: { discarded: number; entries: DiagnosticsAuditEntry[] };
  sessions: DiagnosticsSession[];
  storage: { areas: DiagnosticsStorageArea[]; reservedBytes: number; budgetBytes: number; totalBytes: number };
}

export interface DiagnosticsRow {
  label: string;
  value: string;
}

export interface DiagnosticsSection {
  key: 'environment' | 'activity' | 'sessions' | 'storage';
  title: string;
  rows: DiagnosticsRow[];
}

export interface DiagnosticsView {
  level: 'ok' | 'warning' | 'critical';
  summary: string;
  sections: DiagnosticsSection[];
  /** Redacted JSON suitable for the clipboard or the share sheet. */
  shareText: string;
}

const ACTION_SHAPE = /^[a-z][a-z0-9.-]{0,63}$/;
const STATE_SHAPE = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/;
const AREA_SHAPE = /^[a-z][a-z0-9_-]{0,31}$/;
const MAX_DISPLAY_LINES = 8;

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function count(value: unknown, max = Number.MAX_SAFE_INTEGER): number | null {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 0 || number > max) return null;
  return number;
}

function signed(value: unknown, min: number, max: number): number | null {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < min || number > max) return null;
  return number;
}

/** Free text: a string, single-lined, capped. The engine already caps; we check. */
function text(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const clean = value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (clean.length > max) return null;
  return clean;
}

function token(value: unknown, shape: RegExp): string | null {
  if (typeof value !== 'string' || !shape.test(value)) return null;
  return value;
}

function list(value: unknown, max: number): unknown[] | null {
  if (!Array.isArray(value) || value.length > max) return null;
  return value;
}

function parseLogLine(raw: unknown): DiagnosticsLogLine | null {
  if (!isObject(raw)) return null;
  const at = count(raw.at);
  const level = LOG_LEVELS.find((candidate) => candidate === raw.level);
  const tag = text(raw.tag, 64);
  const message = text(raw.message, DIAGNOSTICS_MAX.text);
  if (at === null || !level || tag === null || message === null) return null;
  return { at, level, tag, message };
}

function parseAuditEntry(raw: unknown): DiagnosticsAuditEntry | null {
  if (!isObject(raw)) return null;
  const at = count(raw.at);
  const actor = text(raw.actor, 64);
  const action = token(raw.action, ACTION_SHAPE);
  const summary = text(raw.summary, DIAGNOSTICS_MAX.text);
  if (at === null || actor === null || !action || summary === null) return null;
  const correlationId = raw.correlationId === undefined ? undefined : text(raw.correlationId, DIAGNOSTICS_MAX.shortText);
  if (raw.correlationId !== undefined && correlationId === null) return null;
  return { at, actor, action, summary, ...(correlationId ? { correlationId } : {}) };
}

function parseSession(raw: unknown): DiagnosticsSession | null {
  if (!isObject(raw)) return null;
  const sessionId = text(raw.sessionId, DIAGNOSTICS_MAX.shortText);
  const mode = token(raw.mode, STATE_SHAPE);
  const state = token(raw.state, STATE_SHAPE);
  const cursor = count(raw.cursor);
  const cwd = text(raw.cwd, DIAGNOSTICS_MAX.pathText);
  const updatedAt = count(raw.updatedAt);
  if (!sessionId || !mode || !state || cursor === null || cwd === null || updatedAt === null) return null;
  const ownerAgentId = raw.ownerAgentId === undefined ? undefined : text(raw.ownerAgentId, DIAGNOSTICS_MAX.shortText);
  const leaseAgentId = raw.leaseAgentId === undefined ? undefined : text(raw.leaseAgentId, DIAGNOSTICS_MAX.shortText);
  const label = raw.label === undefined ? undefined : text(raw.label, 200);
  const exitCode = raw.exitCode === undefined ? undefined : signed(raw.exitCode, -255, 255);
  if (raw.ownerAgentId !== undefined && ownerAgentId === null) return null;
  if (raw.leaseAgentId !== undefined && leaseAgentId === null) return null;
  if (raw.label !== undefined && label === null) return null;
  if (raw.exitCode !== undefined && exitCode === null) return null;
  return {
    sessionId,
    mode,
    state,
    cursor,
    cwd,
    updatedAt,
    ...(ownerAgentId ? { ownerAgentId } : {}),
    ...(leaseAgentId ? { leaseAgentId } : {}),
    ...(label ? { label } : {}),
    ...(exitCode === null || exitCode === undefined ? {} : { exitCode }),
  };
}

/** Validates the engine's diagnostics bundle as a whole. */
export function validateDiagnosticsBundle(raw: unknown): Validation<DiagnosticsBundle> {
  if (!isObject(raw)) return { ok: false, error: 'The diagnostics bundle is not an object.' };
  if (raw.kind !== DIAGNOSTICS_KIND) return { ok: false, error: 'The diagnostics bundle has the wrong kind.' };
  if (raw.version !== DIAGNOSTICS_VERSION) return { ok: false, error: 'Unsupported diagnostics version.' };
  const generatedAt = count(raw.generatedAt);
  if (generatedAt === null) return { ok: false, error: 'The diagnostics bundle has an invalid timestamp.' };

  const engineRaw = raw.engine;
  if (!isObject(engineRaw)) return { ok: false, error: 'engine must be an object.' };
  const engineVersion = text(engineRaw.version, DIAGNOSTICS_MAX.shortText);
  const epoch = text(engineRaw.epoch, DIAGNOSTICS_MAX.shortText);
  const protocolVersion = count(engineRaw.protocolVersion, 1_000_000);
  if (engineVersion === null || epoch === null || protocolVersion === null) {
    return { ok: false, error: 'The diagnostics engine identity is invalid.' };
  }

  const logsRaw = raw.logs;
  if (!isObject(logsRaw)) return { ok: false, error: 'logs must be an object.' };
  const logDiscarded = count(logsRaw.discarded);
  const logItems = list(logsRaw.lines, DIAGNOSTICS_MAX.logLines);
  if (logDiscarded === null || !logItems) return { ok: false, error: 'The log section is invalid.' };
  const lines: DiagnosticsLogLine[] = [];
  for (const item of logItems) {
    const line = parseLogLine(item);
    if (!line) return { ok: false, error: 'A log line is invalid.' };
    lines.push(line);
  }

  const auditRaw = raw.audit;
  if (!isObject(auditRaw)) return { ok: false, error: 'audit must be an object.' };
  const auditDiscarded = count(auditRaw.discarded);
  const auditItems = list(auditRaw.entries, DIAGNOSTICS_MAX.auditEntries);
  if (auditDiscarded === null || !auditItems) return { ok: false, error: 'The audit section is invalid.' };
  const entries: DiagnosticsAuditEntry[] = [];
  for (const item of auditItems) {
    const entry = parseAuditEntry(item);
    if (!entry) return { ok: false, error: 'An audit entry is invalid.' };
    entries.push(entry);
  }

  const sessionItems = list(raw.sessions, DIAGNOSTICS_MAX.sessions);
  if (!sessionItems) return { ok: false, error: 'The session list is invalid.' };
  const sessions: DiagnosticsSession[] = [];
  for (const item of sessionItems) {
    const session = parseSession(item);
    if (!session) return { ok: false, error: 'A session record is invalid.' };
    sessions.push(session);
  }

  const storageRaw = raw.storage;
  if (!isObject(storageRaw)) return { ok: false, error: 'storage must be an object.' };
  const areaItems = list(storageRaw.areas, DIAGNOSTICS_MAX.areas);
  if (!areaItems) return { ok: false, error: 'The storage areas are invalid.' };
  const areas: DiagnosticsStorageArea[] = [];
  const seen = new Set<string>();
  for (const item of areaItems) {
    if (!isObject(item)) return { ok: false, error: 'A storage area is invalid.' };
    const area = token(item.area, AREA_SHAPE);
    const bytes = count(item.bytes);
    if (!area || bytes === null) return { ok: false, error: 'A storage area is invalid.' };
    if (seen.has(area)) return { ok: false, error: `Storage area "${area}" is listed twice.` };
    seen.add(area);
    areas.push({ area, bytes });
  }
  const reservedBytes = count(storageRaw.reservedBytes);
  const budgetBytes = count(storageRaw.budgetBytes);
  const totalBytes = count(storageRaw.totalBytes);
  if (reservedBytes === null || budgetBytes === null || totalBytes === null) {
    return { ok: false, error: 'The storage totals are invalid.' };
  }

  return {
    ok: true,
    value: {
      kind: DIAGNOSTICS_KIND,
      version: DIAGNOSTICS_VERSION,
      generatedAt,
      engine: { version: engineVersion, protocolVersion, epoch },
      logs: { discarded: logDiscarded, lines },
      audit: { discarded: auditDiscarded, entries },
      sessions,
      storage: { areas, reservedBytes, budgetBytes, totalBytes },
    },
  };
}

/**
 * Last-line defence at the share boundary: re-apply secret redaction and the
 * same caps to every free-text field. The engine already redacts; this makes
 * sure nothing leaves the phone unredacted even if it changes.
 */
export function scrubDiagnosticsBundle(bundle: DiagnosticsBundle): DiagnosticsBundle {
  const clean = (value: string, max: number) => redactSecrets(value).slice(0, max);
  return {
    kind: bundle.kind,
    version: bundle.version,
    generatedAt: bundle.generatedAt,
    engine: {
      version: clean(bundle.engine.version, DIAGNOSTICS_MAX.shortText),
      protocolVersion: bundle.engine.protocolVersion,
      epoch: clean(bundle.engine.epoch, DIAGNOSTICS_MAX.shortText),
    },
    logs: {
      discarded: bundle.logs.discarded,
      lines: bundle.logs.lines.map((line) => ({
        at: line.at,
        level: line.level,
        tag: clean(line.tag, 64),
        message: clean(line.message, DIAGNOSTICS_MAX.text),
      })),
    },
    audit: {
      discarded: bundle.audit.discarded,
      entries: bundle.audit.entries.map((entry) => ({
        at: entry.at,
        actor: clean(entry.actor, 64),
        action: entry.action,
        summary: clean(entry.summary, DIAGNOSTICS_MAX.text),
        ...(entry.correlationId ? { correlationId: clean(entry.correlationId, DIAGNOSTICS_MAX.shortText) } : {}),
      })),
    },
    sessions: bundle.sessions.map((session) => ({
      ...session,
      cwd: clean(session.cwd, DIAGNOSTICS_MAX.pathText),
      ...(session.label ? { label: clean(session.label, 200) } : {}),
    })),
    storage: {
      areas: bundle.storage.areas.map((area) => ({ area: area.area, bytes: area.bytes })),
      reservedBytes: bundle.storage.reservedBytes,
      budgetBytes: bundle.storage.budgetBytes,
      totalBytes: bundle.storage.totalBytes,
    },
  };
}

/** JSON text for the clipboard/share sheet; always goes through the boundary. */
export function buildDiagnosticsShareText(bundle: DiagnosticsBundle): string {
  return JSON.stringify(scrubDiagnosticsBundle(bundle), null, 2);
}

function clockLabel(at: number): string {
  if (at <= 0) return 'unknown';
  try {
    return new Date(at).toISOString().replace('T', ' ').slice(0, 19);
  } catch {
    return 'unknown';
  }
}

/** Turns a validated bundle into readable sections and a one-line summary. */
export function buildDiagnosticsView(bundle: DiagnosticsBundle): DiagnosticsView {
  const { logs, audit, sessions, storage } = bundle;
  const errorLines = logs.lines.filter((line) => line.level === 'error').length;
  const activeSessions = sessions.filter((session) => session.state === 'running' || session.state === 'starting').length;
  const failedSessions = sessions.filter((session) => session.state === 'failed' || session.exitCode !== undefined && session.exitCode !== 0).length;
  const overBudget = storage.budgetBytes > 0 && storage.totalBytes > storage.budgetBytes;
  const level = overBudget
    ? 'critical'
    : logs.discarded > 0 || audit.discarded > 0 || errorLines > 0 || failedSessions > 0
      ? 'warning'
      : 'ok';
  const summary = [
    `Linux engine ${bundle.engine.version || 'unknown'}`,
    `${logs.lines.length} log line${logs.lines.length === 1 ? '' : 's'}`,
    `${audit.entries.length} audit entr${audit.entries.length === 1 ? 'y' : 'ies'}`,
    `${sessions.length} session${sessions.length === 1 ? '' : 's'}`,
    `${formatStorageBytes(storage.totalBytes)} stored`,
    overBudget ? 'over budget' : level === 'warning' ? 'needs a look' : 'healthy',
  ].join(' · ');

  const lastAudit = audit.entries[audit.entries.length - 1];
  const storageRows: DiagnosticsRow[] = storage.areas.map((area) => ({
    label: area.area,
    value: formatStorageBytes(area.bytes),
  }));

  return {
    level,
    summary,
    shareText: buildDiagnosticsShareText(bundle),
    sections: [
      {
        key: 'environment',
        title: 'Environment',
        rows: [
          { label: 'Engine', value: bundle.engine.version || 'unknown' },
          { label: 'Protocol', value: `v${bundle.engine.protocolVersion}` },
          { label: 'Epoch', value: bundle.engine.epoch || 'none' },
          { label: 'Generated', value: clockLabel(bundle.generatedAt) },
        ],
      },
      {
        key: 'activity',
        title: 'Activity',
        rows: [
          {
            label: 'Log lines',
            value: `${logs.lines.length}${logs.discarded ? ` (+${logs.discarded} discarded)` : ''}`,
          },
          {
            label: 'Audit entries',
            value: `${audit.entries.length}${audit.discarded ? ` (+${audit.discarded} discarded)` : ''}`,
          },
          ...(errorLines ? [{ label: 'Errors', value: `${errorLines} log line${errorLines === 1 ? '' : 's'}` }] : []),
          ...(lastAudit ? [{ label: 'Last audit', value: `${lastAudit.action} · ${lastAudit.summary}` }] : []),
        ],
      },
      {
        key: 'sessions',
        title: 'Sessions',
        rows: [
          { label: 'Records', value: String(sessions.length) },
          { label: 'Active', value: String(activeSessions) },
          ...(failedSessions ? [{ label: 'Needs attention', value: String(failedSessions) }] : []),
          ...sessions.slice(-MAX_DISPLAY_LINES).map((session) => ({
            label: session.label || session.sessionId,
            value: `${session.state}${session.exitCode === undefined ? '' : ` (exit ${session.exitCode})`} · ${session.cwd}`,
          })),
        ],
      },
      {
        key: 'storage',
        title: 'Storage',
        rows: [
          { label: 'Used', value: formatStorageBytes(storage.totalBytes) },
          { label: 'Reserved', value: formatStorageBytes(storage.reservedBytes) },
          { label: 'Budget', value: storage.budgetBytes > 0 ? formatStorageBytes(storage.budgetBytes) : 'not set' },
          ...storageRows,
        ],
      },
    ],
  };
}
