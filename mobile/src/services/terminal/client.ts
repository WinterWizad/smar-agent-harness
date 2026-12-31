/**
 * The engine-facing side of the terminal tools, as the agent runner sees it.
 *
 * Implemented by the Power native module that binds to SMAR Linux Engine
 * (AIDL). The runner never talks to the engine directly: it validates a call
 * with the terminal contract, checks session ownership, and delegates here.
 * A missing client means the engine is not installed or not connected, which
 * the runner reports as ENGINE_MISSING instead of pretending a command ran.
 */
import type {
  CloseResult,
  InputArgs,
  InputResult,
  ListResult,
  ReadArgs,
  ReadResult,
  SessionArgs,
  SessionFacts,
  SignalResult,
  StartArgs,
  StartResult,
  WaitArgs,
  WaitResult,
} from './contract';
import type { ManifestFile } from './bridgeManifest';
import type { PackActionArgs, PackCancelArgs, PackCancelResult, PackJobResult, PackListResult } from './packManager';
import type { ApprovalDecisionArgs, ApprovalListResult, ApprovalRequestArgs } from './approvalViewModel';
import type { ApprovalRequest } from './approvals';
import type { SettingsUpdateArgs } from './settingsSync';
import type { RootfsStatus } from './rootfs';
import type {
  AppActionArgs,
  AppDeleteResult,
  AppListResult,
  AppLogsArgs,
  AppLogsResult,
  AppStartArgs,
  AppStartResult,
  ManagedAppSummary,
} from './apps';

/** One file Power stages into the engine inbox. Exactly one of text/bytes. */
export interface InboxFile {
  name: string;
  mime: string;
  /** Text content; the engine encodes it as UTF-8. */
  text?: string;
  /** Raw bytes (binary or text-on-disk entries). */
  bytes?: Uint8Array;
}

export interface StageInboxResult {
  batchId: string;
  files: number;
  bytes: number;
  /** Guest path of the batch, e.g. /home/smar/inbox/<batchId>. */
  path: string;
}

/** A completed outbox batch with the manifest the engine wrote for it. */
export interface OutboxBatch {
  batchId: string;
  files: ManifestFile[];
  createdAt?: number;
}

/** A completed dismissal of a recovered session. */
export interface DismissResult {
  sessionId: string;
  dismissed: boolean;
  /** The durable log file was removed too. */
  logDeleted?: boolean;
}

export interface TerminalClient {
  /** Return a view of this client scoped to one agent's sessions. */
  forAgent?(agentId: string): TerminalClient;
  start(args: StartArgs): Promise<StartResult>;
  read(args: ReadArgs): Promise<ReadResult>;
  wait(args: WaitArgs): Promise<WaitResult>;
  input(args: InputArgs): Promise<InputResult>;
  interrupt(args: SessionArgs): Promise<SignalResult>;
  kill(args: SessionArgs): Promise<SignalResult>;
  list(): Promise<ListResult>;
  close(args: SessionArgs): Promise<CloseResult>;
  /** Current facts for ownership/control checks; undefined when the session is gone. */
  session(sessionId: string): Promise<SessionFacts | undefined>;
  /** Take control of a session (`user`) or hand it back to the agent. */
  setControl(args: { session_id: string; control: 'user' | 'agent' }): Promise<SessionFacts>;
  /** Remove a recovered session's durable record and log after review. */
  dismissSession(args: SessionArgs): Promise<DismissResult>;
  /** Copy selected files into the engine inbox (user-initiated; the UI is the approval). */
  stageInbox(input: { files: InboxFile[] }): Promise<StageInboxResult>;
  /** Outbox batches ready to import, each with its manifest entries. */
  listOutbox(): Promise<OutboxBatch[]>;
  /** Read one staged outbox file; null when it is gone or changed. */
  fetchOutboxFile(input: { batchId: string; name: string }): Promise<Uint8Array | null>;
  /** Power applied these imports; the engine may now delete their outbox copies. */
  ackOutbox(input: { batchId: string; importIds: string[] }): Promise<void>;
  /** Curated packs: recorded state plus the storage totals. */
  listPacks(): Promise<PackListResult>;
  /** Queue an install; the engine returns the job immediately. */
  installPack(args: PackActionArgs): Promise<PackJobResult>;
  /** Queue a removal after the user confirmed it. */
  removePack(args: PackActionArgs): Promise<PackJobResult>;
  /** Ask the engine to cancel a queued or running pack job. */
  cancelPack(args: PackCancelArgs): Promise<PackCancelResult>;
  /** Pending and settled approval requests from the engine. */
  listApprovals(): Promise<ApprovalListResult>;
  /** Ask for a hash-bound approval (the engine may refuse with a typed error). */
  requestApproval(args: ApprovalRequestArgs): Promise<ApprovalRequest>;
  /** Approve or deny after the user's choice; the hash must still match. */
  decideApproval(args: ApprovalDecisionArgs): Promise<ApprovalRequest>;
  /** Rootfs (Linux base) setup state: ready means sessions can start. */
  rootfsStatus(): Promise<RootfsStatus>;
  /** Start the one-time rootfs setup from the bundled environment. */
  provisionRootfs(): Promise<RootfsStatus>;
  /** Engine storage areas and reservations; validate before displaying. */
  storageBreakdown(): Promise<unknown>;
  /** The engine's mirrored settings; validate before displaying. */
  getSettings(): Promise<unknown>;
  /** Push a partial settings update; the result is validated too. */
  updateSettings(args: SettingsUpdateArgs): Promise<unknown>;
  /** A redacted diagnostics bundle for a support report. */
  exportDiagnostics(): Promise<unknown>;
  /** Headless local apps in /home/smar/apps/<app-id>/. */
  listApps?(): Promise<AppListResult>;
  startApp?(args: AppStartArgs): Promise<AppStartResult>;
  stopApp?(args: AppActionArgs): Promise<ManagedAppSummary>;
  restartApp?(args: AppStartArgs): Promise<AppStartResult>;
  appStatus?(args: AppActionArgs): Promise<ManagedAppSummary>;
  appLogs?(args: AppLogsArgs): Promise<AppLogsResult>;
  touchApp?(args: AppActionArgs): Promise<ManagedAppSummary>;
  deleteApp?(args: AppActionArgs): Promise<AppDeleteResult>;
}
