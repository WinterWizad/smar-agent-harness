package com.smar.harness.linux.contract

/**
 * Mirror of mobile/src/services/terminal/protocol.ts.
 *
 * The TypeScript module is the executable spec: same states, same transitions,
 * same error codes and retry classes, same limits. A behaviour change lands on
 * both sides (and in docs/TERMINAL-PROTOCOL.md) in one change.
 *
 * State enum entries are lowercase on purpose: they are the wire values.
 */
object Protocol {
  const val VERSION = 1
  const val SUPPORTED_ABI = "arm64-v8a"
}

/** A directed state machine with a start state and a transition table. */
class StateMachine<S>(
  val initial: S,
  val states: List<S>,
  val table: Map<S, Set<S>>,
) {
  init {
    require(states.contains(initial)) { "initial state $initial is not in the state list" }
    require(states.toSet().size == states.size) { "duplicate state" }
    for (state in states) {
      val next = table[state] ?: error("state $state has no transition entry")
      for (target in next) {
        require(states.contains(target)) { "state $state transitions to unknown state $target" }
        require(target != state) { "state $state transitions to itself" }
      }
    }
    for (key in table.keys) require(states.contains(key)) { "transition table has unknown state $key" }
  }

  fun canTransition(from: S, to: S): Boolean = table[from]?.contains(to) == true

  fun requireTransition(from: S, to: S) {
    check(canTransition(from, to)) { "illegal transition $from -> $to" }
  }

  fun isTerminal(state: S): Boolean = table[state].isNullOrEmpty()
}

enum class SessionState {
  starting, running, exited, killed, failed, detached, closed
}

enum class TurnLeaseState {
  active, completed, cancelled, expired
}

enum class ProvisioningState {
  idle, downloading, verifying, extracting, activating, ready, failed, repairing, resetting
}

enum class PackInstallState {
  planned, reserved, downloading, verifying, extracting, registering, installed, broken, removing, removed, failed
}

enum class ImportBatchState {
  listed, reserved, copying, verified, applied, source_cleaned, failed
}

enum class ApprovalState {
  pending, approved, denied, expired, invalidated
}

enum class BrowserActionState {
  queued, executing, done, timeout, cancelled, stale, user_taken_over
}

enum class GuestFrameType {
  spawn, input, resize, signal, close, output, exit, state, heartbeat, ack
}

/** Mirrors the machines in protocol.ts; check() fails at class-init time on drift. */
object Machines {
  val session = StateMachine(
    SessionState.starting,
    SessionState.entries,
    mapOf(
      SessionState.starting to setOf(SessionState.running, SessionState.failed, SessionState.killed),
      SessionState.running to setOf(SessionState.exited, SessionState.killed, SessionState.detached),
      SessionState.exited to setOf(SessionState.closed),
      SessionState.killed to setOf(SessionState.closed),
      SessionState.failed to setOf(SessionState.closed),
      SessionState.detached to setOf(SessionState.running, SessionState.exited, SessionState.killed, SessionState.closed),
      SessionState.closed to emptySet(),
    ),
  )

  val turnLease = StateMachine(
    TurnLeaseState.active,
    TurnLeaseState.entries,
    mapOf(
      TurnLeaseState.active to setOf(TurnLeaseState.completed, TurnLeaseState.cancelled, TurnLeaseState.expired),
      TurnLeaseState.completed to emptySet(),
      TurnLeaseState.cancelled to emptySet(),
      TurnLeaseState.expired to emptySet(),
    ),
  )

  val provisioning = StateMachine(
    ProvisioningState.idle,
    ProvisioningState.entries,
    mapOf(
      ProvisioningState.idle to setOf(ProvisioningState.downloading, ProvisioningState.repairing, ProvisioningState.resetting),
      ProvisioningState.downloading to setOf(ProvisioningState.verifying, ProvisioningState.failed, ProvisioningState.resetting),
      ProvisioningState.verifying to setOf(ProvisioningState.extracting, ProvisioningState.failed, ProvisioningState.resetting),
      ProvisioningState.extracting to setOf(ProvisioningState.activating, ProvisioningState.failed, ProvisioningState.resetting),
      ProvisioningState.activating to setOf(ProvisioningState.ready, ProvisioningState.failed, ProvisioningState.resetting),
      ProvisioningState.ready to setOf(ProvisioningState.downloading, ProvisioningState.repairing, ProvisioningState.resetting),
      ProvisioningState.failed to setOf(ProvisioningState.downloading, ProvisioningState.repairing, ProvisioningState.resetting),
      ProvisioningState.repairing to setOf(ProvisioningState.downloading, ProvisioningState.failed, ProvisioningState.resetting),
      ProvisioningState.resetting to setOf(ProvisioningState.idle),
    ),
  )

  val packInstall = StateMachine(
    PackInstallState.planned,
    PackInstallState.entries,
    mapOf(
      PackInstallState.planned to setOf(PackInstallState.reserved, PackInstallState.failed),
      PackInstallState.reserved to setOf(PackInstallState.downloading, PackInstallState.failed),
      PackInstallState.downloading to setOf(PackInstallState.verifying, PackInstallState.failed),
      PackInstallState.verifying to setOf(PackInstallState.extracting, PackInstallState.failed),
      PackInstallState.extracting to setOf(PackInstallState.registering, PackInstallState.failed),
      PackInstallState.registering to setOf(PackInstallState.installed, PackInstallState.broken, PackInstallState.failed),
      PackInstallState.installed to setOf(PackInstallState.removing),
      PackInstallState.broken to setOf(PackInstallState.registering, PackInstallState.removing),
      PackInstallState.removing to setOf(PackInstallState.removed, PackInstallState.failed),
      PackInstallState.removed to emptySet(),
      PackInstallState.failed to setOf(PackInstallState.planned),
    ),
  )

  val importBatch = StateMachine(
    ImportBatchState.listed,
    ImportBatchState.entries,
    mapOf(
      ImportBatchState.listed to setOf(ImportBatchState.reserved, ImportBatchState.failed),
      ImportBatchState.reserved to setOf(ImportBatchState.copying, ImportBatchState.failed),
      ImportBatchState.copying to setOf(ImportBatchState.verified, ImportBatchState.failed),
      ImportBatchState.verified to setOf(ImportBatchState.applied, ImportBatchState.failed),
      ImportBatchState.applied to setOf(ImportBatchState.source_cleaned),
      ImportBatchState.source_cleaned to emptySet(),
      ImportBatchState.failed to setOf(ImportBatchState.reserved),
    ),
  )

  val approval = StateMachine(
    ApprovalState.pending,
    ApprovalState.entries,
    mapOf(
      ApprovalState.pending to setOf(ApprovalState.approved, ApprovalState.denied, ApprovalState.expired, ApprovalState.invalidated),
      ApprovalState.approved to setOf(ApprovalState.expired, ApprovalState.invalidated),
      ApprovalState.denied to emptySet(),
      ApprovalState.expired to emptySet(),
      ApprovalState.invalidated to emptySet(),
    ),
  )

  val browserAction = StateMachine(
    BrowserActionState.queued,
    BrowserActionState.entries,
    mapOf(
      BrowserActionState.queued to setOf(BrowserActionState.executing, BrowserActionState.cancelled),
      BrowserActionState.executing to setOf(
        BrowserActionState.done,
        BrowserActionState.timeout,
        BrowserActionState.cancelled,
        BrowserActionState.stale,
        BrowserActionState.user_taken_over,
      ),
      BrowserActionState.done to emptySet(),
      BrowserActionState.timeout to emptySet(),
      BrowserActionState.cancelled to emptySet(),
      BrowserActionState.stale to emptySet(),
      BrowserActionState.user_taken_over to emptySet(),
    ),
  )
}

enum class RetryClass {
  never, transient, idempotent
}

/** Retryability is a property of the code, never of the caller. */
enum class ErrorCode(val retry: RetryClass) {
  OK(RetryClass.never),
  BUSY(RetryClass.transient),
  TIMEOUT(RetryClass.idempotent),
  CANCELLED(RetryClass.never),
  NOT_FOUND(RetryClass.never),
  PERMISSION_DENIED(RetryClass.never),
  USER_IN_CONTROL(RetryClass.never),
  TAKEOVER_REQUIRED(RetryClass.never),
  APPROVAL_EXPIRED(RetryClass.never),
  INVALIDATED(RetryClass.never),
  QUOTA_EXCEEDED(RetryClass.never),
  INSUFFICIENT_SPACE(RetryClass.never),
  LIMIT_REACHED(RetryClass.never),
  PROTOCOL_MISMATCH(RetryClass.never),
  ENGINE_EPOCH_CHANGED(RetryClass.transient),
  ENGINE_MISSING(RetryClass.never),
  BINDER_DEAD(RetryClass.transient),
  GAP(RetryClass.never),
  STALE_REF(RetryClass.never),
  CHANGED_ON_DISK(RetryClass.never),
  CHECKSUM_MISMATCH(RetryClass.never),
  UNSUPPORTED_ABI(RetryClass.never),
  IO_ERROR(RetryClass.idempotent),
  INTERRUPTED(RetryClass.idempotent),
  FAILED(RetryClass.never),
}

/**
 * Numeric contract limits (mobile/src/services/terminal/protocol.ts LIMITS).
 * Keep in sync; the M0 device measurements may lower them on both sides.
 */
object Limits {
  const val AIDL_SHORT_REQUEST_TIMEOUT_MS = 5_000L
  const val AIDL_EVENT_QUEUE_EVENTS = 256
  const val AIDL_EVENT_QUEUE_BYTES = 512L * 1024
  const val AIDL_MAX_PAYLOAD_BYTES = 256L * 1024
  const val TERMINAL_WAIT_MAX_MS = 10_000L
  const val BROWSER_ACTION_TIMEOUT_MS = 15_000L
  const val BROWSER_WAIT_MAX_MS = 10_000L
  const val BROWSER_SNAPSHOT_MAX_CHARS = 64 * 1024
  const val BROWSER_SNAPSHOT_MAX_REFS = 100
  const val DOWNLOAD_STALL_TIMEOUT_MS = 30_000L
  const val PROVISIONING_DOWNLOAD_TIMEOUT_MS = 10L * 60_000
  const val PACK_OPERATION_TIMEOUT_MS = 15L * 60_000
  const val TURN_LEASE_HEARTBEAT_MS = 15_000L
  const val TURN_LEASE_EXPIRY_MS = 45_000L
  const val APPROVAL_TTL_MS = 5L * 60_000
  const val MAX_SESSIONS = 4
  const val MAX_GUEST_PROCESSES = 24
  const val BATCH_MAX_FILES = 20
  const val BATCH_MAX_BYTES = 100L * 1024 * 1024
  const val BRIDGE_TOTAL_BYTES = 500L * 1024 * 1024
  const val UNCLAIMED_BATCH_RETENTION_MS = 7L * 24 * 60 * 60 * 1000
  const val SESSION_LOG_MAX_BYTES = 20L * 1024 * 1024
  const val SESSION_LOG_RETENTION_MS = 24L * 60 * 60 * 1000
  const val ENGINE_LOG_MAX_BYTES = 5L * 1024 * 1024
  const val ENGINE_LOG_FILES = 3
  const val AUDIT_LOG_MAX_BYTES = 10L * 1024 * 1024
  const val AUDIT_LOG_FILES = 3
  const val RENDERER_RING_BUFFER_BYTES = 256 * 1024
  const val STORAGE_SOFT_BUDGET_BYTES = 2048L * 1024 * 1024
  const val DEVICE_FREE_RESERVE_BYTES = 1024L * 1024 * 1024
  const val ENGINE_IDLE_RSS_TARGET_MB = 120
}
