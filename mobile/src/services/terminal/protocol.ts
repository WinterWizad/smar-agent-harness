/**
 * SMAR Terminal protocol core.
 *
 * Shared vocabulary for the Power <-> Engine Binder protocol, the guest-init
 * session protocol, and the persisted engine state machines. Pure data and
 * guards: no React Native, Node, or engine imports, so the same module runs in
 * the app, in CI checks, and as the reference for the Kotlin engine mirror.
 *
 * The authoritative prose lives in docs/TERMINAL-PROTOCOL.md. The transition
 * tables in that document are generated from this module and verified by
 * scripts/terminal-protocol-check.ts, so editing one without the other fails CI.
 */

/** A directed transition table: every state maps to the states it may become. */
export type TransitionTable<S extends string> = Readonly<Record<S, readonly S[]>>;

/** A state machine: its states, its start state, and the legal transitions. */
export interface Machine<S extends string> {
  readonly states: readonly S[];
  readonly initial: S;
  readonly table: TransitionTable<S>;
}

/**
 * Build a machine and validate its shape eagerly. A bad table (unknown state,
 * missing state, unknown target) throws at import time instead of surfacing as
 * a runtime "impossible" state later.
 */
export function defineMachine<S extends string>(
  states: readonly S[],
  initial: S,
  table: TransitionTable<S>,
): Machine<S> {
  if (!states.includes(initial)) throw new Error(`initial state ${String(initial)} is not in the state list`);
  const seen = new Set<string>();
  for (const state of states) {
    if (seen.has(state)) throw new Error(`duplicate state ${state}`);
    seen.add(state);
    const next = table[state];
    if (!next) throw new Error(`state ${state} has no transition entry (use [] for terminal states)`);
    for (const target of next) {
      if (!states.includes(target)) throw new Error(`state ${state} transitions to unknown state ${target}`);
      if (target === state) throw new Error(`state ${state} transitions to itself; use a distinct state`);
    }
  }
  for (const key of Object.keys(table)) {
    if (!states.includes(key as S)) throw new Error(`transition table has unknown state ${key}`);
  }
  return { states, initial, table };
}

/** True when `from -> to` is a legal transition. */
export function canTransition<S extends string>(machine: Machine<S>, from: S, to: S): boolean {
  return machine.table[from].includes(to);
}

/** Throw unless `from -> to` is legal. Callers at trust boundaries use this. */
export function assertTransition<S extends string>(machine: Machine<S>, from: S, to: S): void {
  if (!canTransition(machine, from, to)) {
    throw new Error(`illegal transition ${String(from)} -> ${String(to)}`);
  }
}

/** A terminal state has no outgoing transitions. */
export function isTerminal<S extends string>(machine: Machine<S>, state: S): boolean {
  return machine.table[state].length === 0;
}

/** States reachable from the initial state by following legal transitions. */
export function reachableStates<S extends string>(machine: Machine<S>): Set<S> {
  const reached = new Set<S>([machine.initial]);
  const queue: S[] = [machine.initial];
  while (queue.length) {
    const state = queue.shift() as S;
    for (const next of machine.table[state]) {
      if (!reached.has(next)) {
        reached.add(next);
        queue.push(next);
      }
    }
  }
  return reached;
}

/**
 * Canonical `state -> a, b` lines for the protocol document. Terminal states
 * render as `state ->`. The check script compares these lines against the
 * fenced blocks in docs/TERMINAL-PROTOCOL.md byte for byte.
 */
export function describeMachine<S extends string>(machine: Machine<S>): string[] {
  return machine.states.map((state) => `${state} ->${machine.table[state].length ? ` ${machine.table[state].join(', ')}` : ''}`);
}

// ---------------------------------------------------------------------------
// Protocol version
// ---------------------------------------------------------------------------

/** Current protocol minor version. Power accepts the current and previous minor. */
export const PROTOCOL_VERSION = 1;

/** The only Android ABI supported by v1. */
export const SUPPORTED_ABI = 'arm64-v8a';

/**
 * Version negotiation rule (plan §12): Power supports the current protocol
 * minor and the one before it. Anything newer is unknown, anything older is
 * unsupported. Major-version breaks are handled by the update flow, not here.
 */
export function isProtocolCompatible(engineVersion: number): boolean {
  if (!Number.isInteger(engineVersion)) return false;
  const min = Math.max(1, PROTOCOL_VERSION - 1);
  return engineVersion >= min && engineVersion <= PROTOCOL_VERSION;
}

// ---------------------------------------------------------------------------
// Session
// ---------------------------------------------------------------------------
// starting: guest init has not yet reported a live process group.
// running:  the session has a live process group.
// exited:   the foreground process ended normally (command mode: real code).
// killed:   the session was terminated by the user, the engine, or Stop all.
// failed:   the process could not be spawned at all.
// detached: the owning turn lease expired or Power died; processes keep running.
// closed:   tombstone after the log retention window; no processes remain.

export const SESSION_STATES = [
  'starting',
  'running',
  'exited',
  'killed',
  'failed',
  'detached',
  'closed',
] as const;
export type SessionState = (typeof SESSION_STATES)[number];

export const SESSION_MACHINE = defineMachine<SessionState>(SESSION_STATES, 'starting', {
  starting: ['running', 'failed', 'killed'],
  running: ['exited', 'killed', 'detached'],
  exited: ['closed'],
  killed: ['closed'],
  failed: ['closed'],
  detached: ['running', 'exited', 'killed', 'closed'],
  closed: [],
});

// ---------------------------------------------------------------------------
// Turn lease
// ---------------------------------------------------------------------------
// active:    a Power agent turn holds the lease and renews it.
// completed: the turn ended normally.
// cancelled: the user cancelled, or the turn's abort signal fired.
// expired:   no renewal within the expiry window; the session detaches, jobs
//            keep running, and agent write permission is dropped.

export const TURN_LEASE_STATES = ['active', 'completed', 'cancelled', 'expired'] as const;
export type TurnLeaseState = (typeof TURN_LEASE_STATES)[number];

export const TURN_LEASE_MACHINE = defineMachine<TurnLeaseState>(TURN_LEASE_STATES, 'active', {
  active: ['completed', 'cancelled', 'expired'],
  completed: [],
  cancelled: [],
  expired: [],
});

// ---------------------------------------------------------------------------
// Provisioning
// ---------------------------------------------------------------------------
// idle:       no job; a rootfs may or may not be active.
// downloading: fetching the signed archive with resume support.
// verifying:  signature, manifest version floor, hash, and size checks.
// extracting: unpacking into a temporary tree under a hard byte budget.
// activating: guest processes are stopped and the rootfs pointer is swapped.
// ready:      the new rootfs is active.
// failed:     the job failed; the previous rootfs pointer is unchanged.
// repairing:  re-download/re-verify for a corrupt or failed environment.
// resetting:  factory reset of the environment; ends in idle.

export const PROVISIONING_STATES = [
  'idle',
  'downloading',
  'verifying',
  'extracting',
  'activating',
  'ready',
  'failed',
  'repairing',
  'resetting',
] as const;
export type ProvisioningState = (typeof PROVISIONING_STATES)[number];

export const PROVISIONING_MACHINE = defineMachine<ProvisioningState>(PROVISIONING_STATES, 'idle', {
  idle: ['downloading', 'repairing', 'resetting'],
  downloading: ['verifying', 'failed', 'resetting'],
  verifying: ['extracting', 'failed', 'resetting'],
  extracting: ['activating', 'failed', 'resetting'],
  activating: ['ready', 'failed', 'resetting'],
  ready: ['downloading', 'repairing', 'resetting'],
  failed: ['downloading', 'repairing', 'resetting'],
  repairing: ['downloading', 'failed', 'resetting'],
  resetting: ['idle'],
});

// ---------------------------------------------------------------------------
// Pack install
// ---------------------------------------------------------------------------
// planned:     manifest validated, dependencies checked.
// reserved:    storage reserved in the reservation ledger.
// downloading: fetching a pinned archive.
// verifying:   checksum and size checks.
// extracting:  unpacking into the managed location.
// registering: writing the pack manifest / APT record.
// installed:   usable and recorded.
// broken:      registered files are inconsistent; repair or remove only.
// removing:    deleting only manifest-recorded, unchanged files.
// removed:     terminal; storage released.
// failed:      rollback performed and reservation released.

export const PACK_INSTALL_STATES = [
  'planned',
  'reserved',
  'downloading',
  'verifying',
  'extracting',
  'registering',
  'installed',
  'broken',
  'removing',
  'removed',
  'failed',
] as const;
export type PackInstallState = (typeof PACK_INSTALL_STATES)[number];

export const PACK_INSTALL_MACHINE = defineMachine<PackInstallState>(PACK_INSTALL_STATES, 'planned', {
  planned: ['reserved', 'failed'],
  reserved: ['downloading', 'failed'],
  downloading: ['verifying', 'failed'],
  verifying: ['extracting', 'failed'],
  extracting: ['registering', 'failed'],
  registering: ['installed', 'broken', 'failed'],
  installed: ['removing'],
  broken: ['registering', 'removing'],
  removing: ['removed', 'failed'],
  removed: [],
  failed: ['planned'],
});

// ---------------------------------------------------------------------------
// Import batch (outbox -> Workspace)
// ---------------------------------------------------------------------------
// listed:      engine offered the batch; immutable snapshot (size + hash).
// reserved:    storage reserved; Power owns the import id.
// copying:     bytes streamed over a file descriptor to a Power temp file.
// verified:    Power verified size and SHA-256 against the listing.
// applied:     Workspace commit done and acknowledged; engine may delete.
// source_cleaned: outbox copies deleted; terminal.
// failed:      nothing applied; the outbox copy is kept for retry.

export const IMPORT_BATCH_STATES = [
  'listed',
  'reserved',
  'copying',
  'verified',
  'applied',
  'source_cleaned',
  'failed',
] as const;
export type ImportBatchState = (typeof IMPORT_BATCH_STATES)[number];

export const IMPORT_BATCH_MACHINE = defineMachine<ImportBatchState>(IMPORT_BATCH_STATES, 'listed', {
  listed: ['reserved', 'failed'],
  reserved: ['copying', 'failed'],
  copying: ['verified', 'failed'],
  verified: ['applied', 'failed'],
  applied: ['source_cleaned'],
  source_cleaned: [],
  failed: ['reserved'],
});

// ---------------------------------------------------------------------------
// Approval
// ---------------------------------------------------------------------------
// pending:     shown to the user; bound to a request hash and a TTL.
// approved:    applied once, only if the target state still matches.
// denied:      user said no.
// expired:     TTL passed; treated as deny.
// invalidated: the target changed (session gone, path renamed, engine reset).

export const APPROVAL_STATES = ['pending', 'approved', 'denied', 'expired', 'invalidated'] as const;
export type ApprovalState = (typeof APPROVAL_STATES)[number];

export const APPROVAL_MACHINE = defineMachine<ApprovalState>(APPROVAL_STATES, 'pending', {
  pending: ['approved', 'denied', 'expired', 'invalidated'],
  // An approval that is never consumed lapses, and a changed target
  // invalidates it, so a stale "yes" can never be applied later.
  approved: ['expired', 'invalidated'],
  denied: [],
  expired: [],
  invalidated: [],
});

// ---------------------------------------------------------------------------
// Browser action
// ---------------------------------------------------------------------------
// queued:          waiting behind the single action in flight.
// executing:       dispatched to the page / native input.
// done:            completed.
// timeout:         exceeded the action timeout.
// cancelled:       Power cancelled it (browser closed, engine error).
// stale:           element ref belongs to an older page generation.
// user_taken_over: the user touched the page; the action was fenced out.

export const BROWSER_ACTION_STATES = [
  'queued',
  'executing',
  'done',
  'timeout',
  'cancelled',
  'stale',
  'user_taken_over',
] as const;
export type BrowserActionState = (typeof BROWSER_ACTION_STATES)[number];

export const BROWSER_ACTION_MACHINE = defineMachine<BrowserActionState>(BROWSER_ACTION_STATES, 'queued', {
  queued: ['executing', 'cancelled'],
  executing: ['done', 'timeout', 'cancelled', 'stale', 'user_taken_over'],
  done: [],
  timeout: [],
  cancelled: [],
  stale: [],
  user_taken_over: [],
});

// ---------------------------------------------------------------------------
// Guest-init frame vocabulary (engine <-> smar-init)
// ---------------------------------------------------------------------------
// Length-prefixed binary frames over the engine-private Unix socket. The
// engine validates a magic/version header and enforces frame and payload caps.

export const GUEST_FRAME_TYPES = [
  'spawn',
  'input',
  'resize',
  'signal',
  'close',
  'output',
  'exit',
  'state',
  'heartbeat',
  'ack',
] as const;
export type GuestFrameType = (typeof GUEST_FRAME_TYPES)[number];

// ---------------------------------------------------------------------------
// Error taxonomy
// ---------------------------------------------------------------------------

export const ERROR_CODES = [
  'OK',
  'BUSY',
  'TIMEOUT',
  'CANCELLED',
  'NOT_FOUND',
  'PERMISSION_DENIED',
  'USER_IN_CONTROL',
  'TAKEOVER_REQUIRED',
  'APPROVAL_EXPIRED',
  'INVALIDATED',
  'QUOTA_EXCEEDED',
  'INSUFFICIENT_SPACE',
  'LIMIT_REACHED',
  'PROTOCOL_MISMATCH',
  'ENGINE_EPOCH_CHANGED',
  'ENGINE_MISSING',
  'BINDER_DEAD',
  'GAP',
  'STALE_REF',
  'CHANGED_ON_DISK',
  'CHECKSUM_MISMATCH',
  'UNSUPPORTED_ABI',
  'IO_ERROR',
  'INTERRUPTED',
  'FAILED',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

/**
 * Automatic retry policy:
 * - never:      validation, permission, quota, or user-decision failures.
 * - transient:  safe to retry after reconnect/resync, even without an effect.
 * - idempotent: retry only when the operation carries an idempotency key.
 */
export type RetryClass = 'never' | 'transient' | 'idempotent';

export const ERROR_RETRY: Readonly<Record<ErrorCode, RetryClass>> = {
  OK: 'never',
  BUSY: 'transient',
  TIMEOUT: 'idempotent',
  CANCELLED: 'never',
  NOT_FOUND: 'never',
  PERMISSION_DENIED: 'never',
  USER_IN_CONTROL: 'never',
  TAKEOVER_REQUIRED: 'never',
  APPROVAL_EXPIRED: 'never',
  INVALIDATED: 'never',
  QUOTA_EXCEEDED: 'never',
  INSUFFICIENT_SPACE: 'never',
  LIMIT_REACHED: 'never',
  PROTOCOL_MISMATCH: 'never',
  ENGINE_EPOCH_CHANGED: 'transient',
  ENGINE_MISSING: 'never',
  BINDER_DEAD: 'transient',
  GAP: 'never',
  STALE_REF: 'never',
  CHANGED_ON_DISK: 'never',
  CHECKSUM_MISMATCH: 'never',
  UNSUPPORTED_ABI: 'never',
  IO_ERROR: 'idempotent',
  INTERRUPTED: 'idempotent',
  FAILED: 'never',
};

// ---------------------------------------------------------------------------
// Limits and timeouts (plan §13 defaults; measured and tuned in M0)
// ---------------------------------------------------------------------------

export const LIMITS = {
  /** Short AIDL request deadline; long operations return an operationId. */
  aidlShortRequestTimeoutMs: 5_000,
  /** Per-client event queue caps; overflow requires a snapshot resync. */
  aidlEventQueueEvents: 256,
  aidlEventQueueBytes: 512 * 1024,
  /** Largest inline AIDL payload; files move over file descriptors. */
  aidlMaxPayloadBytes: 256 * 1024,
  /** terminal_read wait cap so a model turn is never blocked indefinitely. */
  terminalWaitMaxMs: 10_000,
  browserActionTimeoutMs: 15_000,
  browserWaitMaxMs: 10_000,
  browserSnapshotMaxChars: 64 * 1024,
  browserSnapshotMaxRefs: 100,
  downloadStallTimeoutMs: 30_000,
  provisioningDownloadTimeoutMs: 10 * 60_000,
  packOperationTimeoutMs: 15 * 60_000,
  /** Turn lease: Power renews; the engine expires after the second value. */
  turnLeaseHeartbeatMs: 15_000,
  turnLeaseExpiryMs: 45_000,
  approvalTtlMs: 5 * 60_000,
  /** Environment caps. */
  maxSessions: 4,
  maxGuestProcesses: 24,
  /** Inbox/outbox bridge caps. */
  batchMaxFiles: 20,
  batchMaxBytes: 100 * 1024 * 1024,
  bridgeTotalBytes: 500 * 1024 * 1024,
  unclaimedBatchRetentionMs: 7 * 24 * 60 * 60_000,
  /** Logging and retention. */
  sessionLogMaxBytes: 20 * 1024 * 1024,
  sessionLogRetentionMs: 24 * 60 * 60_000,
  engineLogMaxBytes: 5 * 1024 * 1024,
  engineLogFiles: 3,
  auditLogMaxBytes: 10 * 1024 * 1024,
  auditLogFiles: 3,
  rendererRingBufferBytes: 256 * 1024,
  /** Storage policy. */
  storageSoftBudgetBytes: 2048 * 1024 * 1024,
  deviceFreeReserveBytes: 1024 * 1024 * 1024,
  /** Performance target from M0 measurements (RSS is a target, not a cap). */
  engineIdleRssTargetMb: 120,
} as const;
