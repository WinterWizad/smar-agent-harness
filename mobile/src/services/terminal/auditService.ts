/**
 * App-level audit recording.
 *
 * One durable AuditLog in Power's private storage, plus typed helpers so every
 * call site writes the same action names and summary shape. Entries never go
 * into the app snapshot; the Settings screen reads them back read-only.
 *
 * Recording is best effort and must never break the action it describes:
 * callers fire-and-forget and ignore a failed append.
 */
import { Directory, Paths } from 'expo-file-system';
import { AuditLog, type AppendResult } from './auditLog';
import { auditFileStore } from './auditLogStore';

let appLog: AuditLog | null = null;

/** The process-wide audit log on the rotated file store. */
export function appAuditLog(): AuditLog {
  if (!appLog) {
    const directory = new Directory(Paths.document, 'terminal');
    if (!directory.exists) directory.create({ intermediates: true });
    appLog = new AuditLog(auditFileStore(directory.uri));
  }
  return appLog;
}

/** Test hook: forget the singleton, as a fresh process would. */
export function resetAppAuditLog(): void {
  appLog = null;
}

interface EventBase {
  actor?: string;
  correlationId?: string;
}

export function recordShellAccess(
  log: AuditLog,
  input: EventBase & { agentName: string; enabled: boolean },
): Promise<AppendResult> {
  return log.append({
    actor: input.actor ?? 'You',
    action: 'terminal.shell-access',
    summary: `Shell access ${input.enabled ? 'enabled' : 'disabled'} for ${input.agentName}`,
    correlationId: input.correlationId,
  });
}

export function recordInboxSend(
  log: AuditLog,
  input: EventBase & { batchId: string; files: number; bytes: number },
): Promise<AppendResult> {
  return log.append({
    actor: input.actor ?? 'You',
    action: 'terminal.inbox-send',
    summary: `Sent ${input.files} file${input.files === 1 ? '' : 's'} (${input.bytes} bytes) to the inbox as ${input.batchId}`,
    correlationId: input.correlationId,
  });
}

export function recordOutboxImport(
  log: AuditLog,
  input: EventBase & { batchId: string; imported: number; skipped: number; failed: number },
): Promise<AppendResult> {
  return log.append({
    actor: input.actor ?? 'You',
    action: 'terminal.outbox-import',
    summary: `Imported ${input.batchId}: ${input.imported} imported, ${input.skipped} already there, ${input.failed} failed`,
    correlationId: input.correlationId,
  });
}

export function recordOverwrite(
  log: AuditLog,
  input: EventBase & { path: string; existingSha: string; newSha: string },
): Promise<AppendResult> {
  return log.append({
    actor: input.actor ?? 'You',
    action: 'terminal.overwrite',
    summary: `Replaced ${input.path} (${input.existingSha.slice(0, 12)} -> ${input.newSha.slice(0, 12)})`,
    correlationId: input.correlationId,
  });
}

/** A short token for UI-initiated events (not tied to a model turn). */
export function uiCorrelation(): string {
  return `ui-${Date.now().toString(36)}`;
}
