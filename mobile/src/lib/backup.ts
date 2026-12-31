import type { AppState, Card, Message } from '../types';
import { SNAPSHOT_VERSION } from '../data/seed';
import { isTempWorkspaceFile } from './actions';
import { normalizeAvatarSvg } from './avatarSvg';
import { jobStatus } from './jobs';

export interface BackupEnvelope {
  app: 'SMAR';
  format: 1;
  snapshotVersion: number;
  exportedAt: number;
  redacted: boolean;
  state: AppState;
}

const MAX_BACKUP_CHARS = 25_000_000;

function redactError(text?: string): string | undefined {
  if (!text) return text;
  return text.replace(/https?:\/\/\S+/gi, '[url]');
}

const SAFE_INFO_LABELS = new Set([
  'Tool activity',
  'Plan approved',
  'Spec approved',
  'Helper created',
  'Saved',
  'Notice',
  'Info',
]);

function redactCard(card: Card): Card {
  switch (card.type) {
    case 'draft':
      return {
        type: 'draft',
        draft: {
          ...card.draft,
          name: 'Helper plan',
          role: '[redacted]',
          tone: '[redacted]',
          description: '[redacted]',
          knowledge: card.draft.knowledge ? '[redacted]' : undefined,
          avatarSvg: undefined,
          memoryFiles: card.draft.memoryFiles.map((_, index) => `file-${index + 1}.md`),
        },
      };
    case 'summary':
      return { ...card, text: '[redacted]' };
    case 'memory':
      return {
        ...card,
        title: '[redacted]',
        fileName: 'file.md',
        rows: card.rows.map(() => ['[redacted]', '[redacted]'] as [string, string]),
        notes: card.notes ? '[redacted]' : undefined,
        appendToNotes: card.appendToNotes ? '[redacted]' : undefined,
        chips: card.chips?.map(() => '[redacted]'),
        agentPatch: card.agentPatch
          ? {
              ...card.agentPatch,
              role: card.agentPatch.role ? '[redacted]' : undefined,
              tone: card.agentPatch.tone ? '[redacted]' : undefined,
              avatarSvg: undefined,
            }
          : undefined,
      };
    case 'info':
      return {
        ...card,
        label: SAFE_INFO_LABELS.has(card.label) ? card.label : 'Info',
        title: card.title ? '[redacted]' : undefined,
        text: '[redacted]',
        chips: card.chips?.map(() => '[redacted]'),
        details: card.details?.map(() => '[redacted]'),
      };
    case 'file':
      return { ...card, name: 'file', path: 'file', uri: '' };
    case 'delete':
      return { ...card, path: 'file' };
    case 'open':
      return {
        ...card,
        url: '[redacted]',
        title: card.title ? '[redacted]' : undefined,
      };
    case 'clipboard':
      return {
        ...card,
        text: '[redacted]',
      };
    case 'app':
      return {
        ...card,
        name: '[redacted]',
        description: card.description ? '[redacted]' : undefined,
        url: card.url ? '[redacted]' : undefined,
      };
    default: {
      const _exhaustive: never = card;
      void _exhaustive;
      return { type: 'info', label: 'Info', text: '[redacted]' };
    }
  }
}

function redactMessage(message: Message): Message {
  const next: Message = { ...message };
  if (next.text) next.text = '[redacted]';
  if (next.thinking) next.thinking = '[redacted]';
  if (next.trace) next.trace = '[redacted]';
  if (next.toolMessages) {
    next.toolMessages = next.toolMessages.map((entry) => ({
      ...entry,
      name: 'tool',
      arguments: '{}',
      result: '[redacted]',
    }));
  }
  if (next.providerState) next.providerState = undefined;
  if (next.verification?.warnings?.length) {
    next.verification = {
      ...next.verification,
      warnings: next.verification.warnings.map(() => '[redacted]'),
    };
  }
  if (next.error) next.error = redactError(next.error);
  if (next.attachments) {
    next.attachments = next.attachments.map((attachment) => ({
      ...attachment,
      name: 'file',
      uri: undefined,
      dataUri: undefined,
    }));
  }
  if (next.parts) {
    next.parts = next.parts.map((part) =>
      part.type === 'visual'
        ? { type: 'visual', visualId: part.visualId, title: '[redacted]', status: part.status, reason: part.reason }
        : { type: 'text', text: '[redacted]' },
    );
  }
  if (next.card) next.card = redactCard(next.card);
  return next;
}

/**
 * Copy of the state with personal text removed. Brings structure only —
 * useful to share for debugging, not to restore as a personal backup.
 * API keys and MCP tokens are never in the state at all.
 */
export function redactState(state: AppState): AppState {
  const copy = JSON.parse(JSON.stringify(state)) as AppState;
  copy.settings = { ...copy.settings, baseUrl: '' };
  copy.agents = copy.agents.map((agent, index) => ({
    ...agent,
    name: `Helper ${index + 1}`,
    role: '[redacted]',
    tone: agent.tone ? '[redacted]' : undefined,
    avatarSvg: undefined,
    reads: agent.reads?.map((_, i) => `file-${i + 1}`),
    readFolders: agent.readFolders?.map((_, i) => `folder-${i + 1}`),
  }));
  copy.files = copy.files.map((file, index) => {
    const ext = file.name.match(/\.[a-z0-9]{1,6}$/i)?.[0] ?? '';
    return {
      ...file,
      name: `file-${index + 1}${ext}`,
      path: `file-${index + 1}${ext}`,
      owner: 'Redacted',
      rows: file.rows.map(() => ['[redacted]', '[redacted]'] as [string, string]),
      notes: file.notes ? '[redacted]' : '',
      uri: undefined,
    };
  });
  copy.messages = Object.fromEntries(
    Object.entries(copy.messages).map(([agentId, list]) => [agentId, (list ?? []).map(redactMessage)]),
  );
  copy.sessions = Object.fromEntries(
    Object.entries(copy.sessions).map(([agentId, list]) => [
      agentId,
      (list ?? []).map((session) => ({ ...session, title: 'Session' })),
    ]),
  );
  copy.mcpServers = (copy.mcpServers ?? []).map((cfg, index) => ({
    ...cfg,
    name: `Server ${index + 1}`,
    url: '',
    serverInfo: undefined,
    lastError: redactError(cfg.lastError),
    tools: cfg.tools.map((tool) => ({
      ...tool,
      title: tool.title ? '[redacted]' : undefined,
      description: tool.description ? '[redacted]' : undefined,
    })),
  }));
  copy.scheduledJobs = (copy.scheduledJobs ?? []).map((job) => ({
    ...job,
    prompt: '[redacted]',
    lastResult: job.lastResult ? '[redacted]' : undefined,
  }));
  copy.reminders = (copy.reminders ?? []).map((reminder) => ({
    ...reminder,
    title: '[redacted]',
    body: reminder.body ? '[redacted]' : '',
  }));
  copy.auditLog = (copy.auditLog ?? []).map((entry) => ({
    ...entry,
    actorName: 'Helper',
    summary: '[redacted]',
  }));
  copy.runs = (copy.runs ?? []).map((run) => ({
    ...run,
    goal: '[redacted]',
    plan: run.plan.map((item) => ({ ...item, title: '[redacted]', detail: undefined })),
    checks: run.checks.map((c) => ({ ...c, description: '[redacted]', evidence: undefined })),
    checkpoint: {
      summary: '[redacted]',
      facts: [],
      artifacts: [],
      lastError: run.checkpoint.lastError ? '[redacted]' : undefined,
      nextAction: undefined,
    },
    pending: run.pending
      ? {
          kind: run.pending.kind,
          description: '[redacted]',
        }
      : undefined,
    toolJournal: Object.fromEntries(
      Object.entries(run.toolJournal ?? {}).map(([id, entry]) => [
        id,
        { name: 'tool', status: entry.status, effect: entry.effect },
      ]),
    ),
  }));
  return copy;
}

/**
 * Drop local-only media references before a backup leaves the app. Photos and
 * downloaded files stay on this phone (see the Settings note); old snapshots
 * can still carry base64 data URIs, which are also removed.
 */
export function stripLocalMedia(state: AppState): AppState {
  const copy = JSON.parse(JSON.stringify(state)) as AppState;
  copy.files = copy.files
    .filter((file) => !isTempWorkspaceFile(file))
    .map((file) => ({ ...file, uri: undefined }));
  copy.messages = Object.fromEntries(
    Object.entries(copy.messages).map(([agentId, list]) => [
      agentId,
      (list ?? []).map((message) => {
        if (!message.attachments?.length) return message;
        return {
          ...message,
          attachments: message.attachments.map((attachment) => ({
            ...attachment,
            uri: undefined,
            dataUri: undefined,
          })),
        };
      }),
    ]),
  );
  return copy;
}

/** JSON text for the share sheet. `redacted` strips personal text first. */
export function exportBackup(state: AppState, redacted = false): string {
  const cleaned = stripLocalMedia(state);
  const envelope: BackupEnvelope = {
    app: 'SMAR',
    format: 1,
    snapshotVersion: SNAPSHOT_VERSION,
    exportedAt: Date.now(),
    redacted,
    state: redacted ? redactState(cleaned) : cleaned,
  };
  return JSON.stringify(envelope, null, 2);
}

/** Android share intents fail above ~1 MB, so larger backups go to a file. */
export const MAX_SHARE_CHARS = 200_000;

function isBackupState(value: unknown): value is AppState {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as AppState;
  return (
    Array.isArray(candidate.agents) &&
    Array.isArray(candidate.files) &&
    !!candidate.messages &&
    typeof candidate.messages === 'object' &&
    !!candidate.settings &&
    typeof candidate.settings === 'object'
  );
}

export type ImportResult =
  | { ok: true; state: AppState; redacted: boolean; warning?: string }
  | { ok: false; error: string };

/** Reads a backup exported by this app (wrapped envelope or raw state). */
export function parseBackup(raw: string): ImportResult {
  if (raw.length > MAX_BACKUP_CHARS) {
    return { ok: false, error: 'That file is too large to be a SMAR backup.' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'That file is not valid JSON.' };
  }
  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, error: 'That JSON is not a SMAR backup.' };
  }
  const envelope = parsed as Partial<BackupEnvelope> & Partial<AppState>;
  const wrapped = envelope.app === 'SMAR' && !!envelope.state && typeof envelope.state === 'object';
  const state: unknown = wrapped ? envelope.state : parsed;
  if (!isBackupState(state)) {
    return { ok: false, error: 'That JSON is not a SMAR backup.' };
  }
  const version = Number(wrapped ? envelope.snapshotVersion ?? 0 : state.version ?? 0);
  if (version > SNAPSHOT_VERSION) {
    return {
      ok: false,
      error: 'This backup comes from a newer SMAR version. Update the app first.',
    };
  }
  const redacted = wrapped ? envelope.redacted === true : false;
  state.agents.forEach((agent) => {
    if (agent && typeof agent === 'object') {
      agent.avatarSvg = normalizeAvatarSvg(agent.avatarSvg);
    }
  });
  Object.values(state.messages).forEach((list) => {
    (list ?? []).forEach((message) => {
      if (message?.card?.type === 'draft' && message.card.draft) {
        message.card.draft.avatarSvg = normalizeAvatarSvg(message.card.draft.avatarSvg);
      } else if (message?.card?.type === 'memory' && message.card.agentPatch) {
        message.card.agentPatch.avatarSvg = normalizeAvatarSvg(message.card.agentPatch.avatarSvg);
      }
    });
  });
  return {
    ok: true,
    state,
    redacted,
    warning: redacted ? 'This is a redacted backup: personal text was removed.' : undefined,
  };
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Support summary: counts, settings flags and recent failures. No message
 * text, file contents or secrets. Redacts URLs in error strings.
 */
export function buildDiagnostics(state: AppState, now = Date.now()): string {
  const allMessages = Object.values(state.messages).flatMap((list) => list ?? []);
  const failed = allMessages.filter((message) => message.status === 'failed');
  const stopped = allMessages.filter((message) => message.status === 'stopped');
  const sessionCount = Object.values(state.sessions).reduce((sum, list) => sum + (list?.length ?? 0), 0);
  const textFiles = state.files.filter((file) => !file.binary).length;
  const binaryFiles = state.files.filter((file) => file.binary).length;
  const binaryBytes = state.files.reduce((sum, file) => sum + (file.size ?? 0), 0);
  const servers = state.mcpServers ?? [];
  const jobs = state.scheduledJobs ?? [];
  const failedJobs = jobs.filter((job) => jobStatus(job, now) === 'failed').length;
  const snapshotBytes = JSON.stringify(state).length;
  const failures = [...failed, ...stopped]
    .sort((a, b) => b.at - a.at)
    .slice(0, 6)
    .map((message) => {
      const agentId = Object.keys(state.messages).find((id) => state.messages[id]?.includes(message));
      const agent = state.agents.find((item) => item.id === agentId)?.name ?? agentId ?? 'unknown';
      const reason = message.error ? redactError(message.error) : 'stopped';
      return `- [${new Date(message.at).toISOString()}] ${agent}: ${(reason ?? 'stopped').slice(0, 140)}`;
    });
  const audit = (state.auditLog ?? [])
    .slice(-5)
    .reverse()
    .map((entry) => `- [${new Date(entry.at).toISOString()}] ${entry.actorName}: ${entry.action}`);
  const lines = [
    'SMAR diagnostics',
    `Exported: ${new Date(now).toISOString()}`,
    `App snapshot version: ${state.version} (current ${SNAPSHOT_VERSION})`,
    `State size: ${formatBytes(snapshotBytes)}`,
    `Agents: ${state.agents.length} (demo: ${state.agents.filter((agent) => agent.demo).length})`,
    `Files: ${state.files.length} (text ${textFiles}, binary ${binaryFiles}, ${formatBytes(binaryBytes)} of binary bytes)`,
    `Sessions: ${sessionCount}`,
    `Messages: ${allMessages.length} (failed ${failed.length}, stopped ${stopped.length})`,
    `Provider / model: ${state.settings.provider} / ${state.settings.model}`,
    `Settings: writes=${state.settings.writes} confirm=${state.settings.confirm} sound=${state.settings.soundEnabled} muted=${state.settings.muteAll} omni=${state.settings.omniEffects} deviceMode=${state.settings.deviceMode}`,
    `MCP servers: ${servers.length}`,
    ...servers.map(
      (cfg) =>
        `  - ${cfg.id} (${cfg.enabled ? 'on' : 'off'}): ${cfg.agentIds.length} agent grant${cfg.agentIds.length === 1 ? '' : 's'}, ${cfg.tools.length} tools, auth ${cfg.auth}${cfg.lastError ? `, last error: ${(redactError(cfg.lastError) ?? '').slice(0, 120)}` : ''}`,
    ),
    `Daily jobs: ${jobs.length} (enabled ${jobs.filter((job) => job.enabled).length}, failed ${failedJobs})`,
    `Reminders: ${(state.reminders ?? []).length}`,
    `Permission log entries: ${(state.auditLog ?? []).length}`,
    ...(audit.length ? ['Recent permission changes:', ...audit] : []),
    ...(failures.length ? ['Recent failures:', ...failures] : []),
  ];
  return lines.join('\n');
}
