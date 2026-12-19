/**
 * Terminal screen view-model.
 *
 * Turns app settings, engine status, sessions and storage into exactly what the
 * Terminal screen shows: whether the screen exists, the setup card for each
 * engine state, the session tabs, the banner to show (typed error, storage,
 * user-in-control) and which actions are available. Pure, so the screen stays
 * thin and the rules are covered by smoke checks.
 */
import type { ErrorCode, SessionState } from './protocol';
import type { SessionSummary } from './contract';
import type { EngineStatus } from './runtime';
import type { StorageLevel } from './storageLedger';
import type { RecoveryPlan } from './provisioningJournal';
import { buildEngineSetup, type EngineSetupCapabilities, type SetupCard } from './engineSetup';

export type StorageViewLevel = StorageLevel | 'unknown';

export interface TerminalTab {
  id: string;
  label: string;
  owner: string;
  status: string;
  control: 'user' | 'agent';
  active: boolean;
  busy: boolean;
  /** Present once the session has finished. */
  exitCode?: number;
  /** Recovered from a persisted record after an engine restart. */
  recovered: boolean;
  error?: string;
}

/** Setup card content comes from the engine setup model (engineSetup.ts). */
export type TerminalSetup = SetupCard;

export interface TerminalBanner {
  tone: 'info' | 'warning' | 'error';
  text: string;
}

export interface TerminalViewModelInput {
  /** Settings > Linux terminal > Terminal & browser. */
  enabled: boolean;
  /** This build is the sideload Power build. */
  powerBuild: boolean;
  engine: EngineStatus;
  engineDetail?: string;
  sessions: SessionSummary[];
  activeSessionId?: string;
  storage?: {
    level: StorageLevel;
    claimedBytes: number;
    budgetBytes: number;
    deviceFreeBytes?: number;
  };
  browserEnabled: boolean;
  error?: { code: ErrorCode; message?: string };
  /** Running terminal sessions (activation is blocked while any run). */
  runningSessions?: number;
  /** Journal recovery decision from startup. */
  recovery?: RecoveryPlan;
  /** Verified newer release, when one is available. */
  release?: { manifestVersion: number; installedManifestVersion: number };
  /** Which setup actions the engine can actually serve. */
  capabilities?: EngineSetupCapabilities;
}

export interface TerminalViewModel {
  visible: boolean;
  title: string;
  subtitle: string;
  setup?: TerminalSetup;
  tabs: TerminalTab[];
  activeTabId?: string;
  banner?: TerminalBanner;
  empty?: { title: string; body: string };
  storage: { text: string; level: StorageViewLevel };
  actions: {
    newShell: boolean;
    stopAll: boolean;
    interrupt: boolean;
    kill: boolean;
    sendInput: boolean;
    importFiles: boolean;
    openBrowser: boolean;
    /** The agent owns the active session; the user can take over. */
    takeControl: boolean;
    /** The user owns it; hand it back to the agent. */
    resumeAgent: boolean;
  };
}

const ERROR_TEXT: Record<ErrorCode, string> = {
  OK: 'Done.',
  BUSY: 'The engine is busy with another operation. Try again in a moment.',
  TIMEOUT: 'The operation timed out. Check the session and retry.',
  CANCELLED: 'The operation was cancelled.',
  NOT_FOUND: 'The session or file no longer exists.',
  PERMISSION_DENIED: 'This agent is not allowed to act on that session.',
  USER_IN_CONTROL: "You're in control. The agent is paused until you hand control back.",
  TAKEOVER_REQUIRED: 'This step needs you (password, OTP or payment).',
  APPROVAL_EXPIRED: 'The approval expired. Ask again if you still want it.',
  INVALIDATED: 'The target changed, so the approval no longer applies.',
  QUOTA_EXCEEDED: 'The storage budget is full. Remove something or raise the budget.',
  INSUFFICIENT_SPACE: 'The phone is low on free space.',
  LIMIT_REACHED: 'A limit was reached (sessions, processes or files).',
  PROTOCOL_MISMATCH: 'The app and the Linux engine versions do not match. Update both.',
  ENGINE_EPOCH_CHANGED: 'The engine restarted. The screen has been refreshed.',
  ENGINE_MISSING: 'The Linux engine is not installed or not connected.',
  BINDER_DEAD: 'The connection to the Linux engine was lost. Reopen the Terminal.',
  GAP: 'Some output was dropped. Scroll back or restart the command if it matters.',
  STALE_REF: 'The page changed. Take a new snapshot.',
  CHANGED_ON_DISK: 'The file changed while it was being read.',
  CHECKSUM_MISMATCH: 'The file was corrupted in transit and was rejected.',
  UNSUPPORTED_ABI: 'This phone is not supported (ARM64 is required).',
  IO_ERROR: 'A storage read or write failed.',
  INTERRUPTED: 'The job was interrupted by the system or an update.',
  FAILED: 'Something went wrong.',
};

export function describeError(code: ErrorCode): string {
  return ERROR_TEXT[code] ?? ERROR_TEXT.FAILED;
}

function megabytes(bytes: number): string {
  const value = Math.max(0, Number(bytes) || 0);
  return `${Math.round(value / (1024 * 1024))} MB`;
}

function oneLine(value: unknown, max = 200): string {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function bannerFor(input: TerminalViewModelInput, active: SessionSummary | undefined): TerminalBanner | undefined {
  if (input.error) {
    // The engine's message is the actionable part (e.g. provisioning); the
    // code alone reads as "something went wrong".
    const detail = oneLine(input.error.message) || describeError(input.error.code);
    return { tone: 'error', text: `${detail} (${input.error.code})` };
  }
  const level = input.storage?.level;
  if (level === 'over') return { tone: 'error', text: 'Storage is over the terminal budget. Remove files or raise the budget.' };
  if (level === 'critical') return { tone: 'warning', text: 'Storage is nearly full (90% or more of the terminal budget).' };
  if (level === 'warning') return { tone: 'warning', text: 'Storage is at 75% or more of the terminal budget.' };
  if (active?.control === 'user') {
    return { tone: 'info', text: `You're in control of ${active.label ?? active.sessionId}. The agent is paused.` };
  }
  if (input.sessions.some((session) => session.status === 'detached')) {
    return { tone: 'info', text: 'Some jobs kept running after their agent turn ended. Open them to watch or stop them.' };
  }
  return undefined;
}

export function buildTerminalViewModel(input: TerminalViewModelInput): TerminalViewModel {
  const visible = input.enabled && input.powerBuild;
  const ready = input.engine === 'ready';
  const sessions = input.sessions;
  const active = sessions.find((session) => session.sessionId === input.activeSessionId) ?? sessions[0];
  // A finished session can still be read, but there is nothing to control or
  // interrupt in it.
  const liveStates = new Set<SessionState>(['starting', 'running', 'detached']);
  const canControl = active !== undefined && liveStates.has(active.status);

  const tabs: TerminalTab[] = sessions.map((session) => ({
    id: session.sessionId,
    label: session.label ?? session.sessionId,
    owner: session.owner.kind === 'user' ? 'You' : session.owner.agentId,
    status: session.status,
    control: session.control,
    active: active?.sessionId === session.sessionId,
    busy: session.status === 'running' || session.status === 'starting',
    ...(session.exitCode !== undefined ? { exitCode: session.exitCode } : {}),
    recovered: session.recovered === true,
    ...(session.error ? { error: session.error } : {}),
  }));

  const storageText = input.storage
    ? `${megabytes(input.storage.claimedBytes)} of ${megabytes(input.storage.budgetBytes)}${
        input.storage.deviceFreeBytes !== undefined ? ` · ${megabytes(input.storage.deviceFreeBytes)} free on device` : ''
      }`
    : 'Storage status unavailable';

  const setupModel = buildEngineSetup({
    enabled: input.enabled,
    powerBuild: input.powerBuild,
    engine: input.engine,
    detail: input.engineDetail,
    storage: input.storage ? { level: input.storage.level } : undefined,
    runningSessions: input.runningSessions,
    recovery: input.recovery,
    release: input.release,
    capabilities: input.capabilities,
  });

  return {
    visible,
    title: 'Terminal',
    subtitle: ready ? `${sessions.length} session${sessions.length === 1 ? '' : 's'}` : 'Linux environment',
    ...(setupModel.card ? { setup: setupModel.card } : {}),
    tabs: visible ? tabs : [],
    ...(active && visible ? { activeTabId: active.sessionId } : {}),
    ...(visible ? { banner: bannerFor(input, active) } : {}),
    ...(visible && ready && !sessions.length
      ? {
          empty: {
            title: 'No shell yet',
            body: 'Start a shell to run commands in the Linux environment. Senku can also start one while it works on a task.',
          },
        }
      : {}),
    storage: {
      text: storageText,
      level: input.storage?.level ?? 'unknown',
    },
    actions: {
      newShell: visible && ready,
      stopAll: visible && ready && sessions.length > 0,
      interrupt: visible && ready && canControl,
      kill: visible && ready && Boolean(active),
      sendInput: visible && ready && Boolean(active),
      importFiles: visible && ready,
      openBrowser: visible && input.browserEnabled,
      takeControl: visible && ready && canControl && active?.control === 'agent',
      resumeAgent: visible && ready && canControl && active?.control === 'user',
    },
  };
}
