package com.smar.harness.linux.session

import com.smar.harness.linux.contract.GuestSignal
import com.smar.harness.linux.contract.Limits
import com.smar.harness.linux.contract.ReadPage
import com.smar.harness.linux.contract.SeqLog
import com.smar.harness.linux.contract.SessionState
import com.smar.harness.linux.contract.StreamKind

/**
 * Engine-side session supervisor.
 *
 * Owns the session table, the per-session sequence log and the turn leases.
 * PTY processes are injected through [PtyProcess]/[PtySpawner], so this logic
 * is JVM-testable with a fake PTY; the NDK/JNI backend implements the real one.
 *
 * Rules mirrored from the Power contract:
 *  - an agent may only act on sessions it owns; the user (agentId null, from
 *    the UI) may act on anything;
 *  - while the user is in control, agent mutations are refused but reads stay
 *    allowed;
 *  - a turn lease expires into a detached session; running processes are never
 *    killed by lease expiry;
 *  - at most [maxSessions] sessions exist.
 */
interface PtyProcess {
  val pid: Long
  fun write(bytes: ByteArray)
  fun resize(cols: Int, rows: Int)
  fun signal(signal: GuestSignal)
  fun close()
  /** Pending output; empty when nothing is available. */
  fun read(): ByteArray
  fun isAlive(): Boolean
  fun exitCode(): Int?
}

fun interface PtySpawner {
  fun spawn(request: SpawnRequest): PtyProcess
}

data class SpawnRequest(
  /** Engine session id assigned before spawning (used by guest-backed PTYs). */
  val sessionId: String,
  val command: List<String>,
  val cwd: String,
  val env: Map<String, String>,
  val cols: Int,
  val rows: Int,
)

enum class SessionMode { command, interactive }

enum class ControlState { user, agent }

sealed interface SessionOwner {
  object User : SessionOwner
  data class Agent(val agentId: String) : SessionOwner
}

data class SessionFacts(
  val sessionId: String,
  val owner: SessionOwner,
  val mode: SessionMode,
  val status: SessionState,
  val control: ControlState,
  val cwd: String,
  val label: String?,
  val exitCode: Int?,
  val cursor: Long,
)

enum class AccessCode { ok, not_found, permission_denied, user_in_control, limit }

sealed class StartOutcome {
  data class Ok(val sessionId: String, val cursor: Long, val status: SessionState) : StartOutcome()
  data class Error(val code: AccessCode, val message: String) : StartOutcome()
}

sealed class ActionOutcome {
  data class Ok(
    val sessionId: String,
    val status: SessionState,
    val cursor: Long = 0,
    val exitCode: Int? = null,
  ) : ActionOutcome()
  data class Error(val code: AccessCode, val message: String) : ActionOutcome()
}

sealed class WaitResult {
  data class Ok(
    val sessionId: String,
    val status: SessionState,
    val exitCode: Int?,
    val timedOut: Boolean,
  ) : WaitResult()
  data class Error(val code: AccessCode, val message: String) : WaitResult()
}

sealed class ReadOutcome {
  data class Ok(
    val page: ReadPage,
    val status: SessionState,
    val control: ControlState,
    val exitCode: Int?,
  ) : ReadOutcome()
  data class Error(val code: AccessCode, val message: String) : ReadOutcome()
}

data class StartInput(
  val command: List<String>,
  val mode: SessionMode,
  val cwd: String = "/home/smar",
  val env: Map<String, String> = emptyMap(),
  val cols: Int = 80,
  val rows: Int = 24,
  val label: String? = null,
)

class SessionSupervisor(
  private val spawner: PtySpawner,
  private val now: () -> Long = { System.currentTimeMillis() },
  private val maxSessions: Int = Limits.MAX_SESSIONS,
  private val leaseExpiryMs: Long = Limits.TURN_LEASE_EXPIRY_MS,
  private val logMaxBytes: Long = Limits.SESSION_LOG_MAX_BYTES,
  private val maxChunksPerPump: Int = 16,
  private val maxBytesPerPump: Int = 64 * 1024,
  /** Durable ownership/lease records; null in pure in-memory tests. */
  private val records: SessionRecords? = null,
  /** Durable per-session output, so logs survive a restart. */
  private val logs: SessionLogStore? = null,
  private val waitMaxMs: Long = Limits.TERMINAL_WAIT_MAX_MS,
  /** Injected so wait tests are deterministic instead of sleeping. */
  private val sleepMs: (Long) -> Unit = { ms -> Thread.sleep(ms) },
) {
  private class Handle(
    val sessionId: String,
    val owner: SessionOwner,
    val mode: SessionMode,
    val cwd: String,
    val label: String?,
    val log: SeqLog,
    val process: PtyProcess,
  ) {
    var status: SessionState = SessionState.running
    var control: ControlState = ControlState.agent
    var exitCode: Int? = null
    var leaseAgentId: String? = null
    var leaseRenewedAt: Long = 0

    fun facts(): SessionFacts =
      SessionFacts(sessionId, owner, mode, status, control, cwd, label, exitCode, log.newestSeq() + 1)
  }

  private val sessions = linkedMapOf<String, Handle>()
  private var nextId = 1

  /** Write the record for one handle; a logging failure must never break it. */
  private fun persist(handle: Handle) {
    val records = records ?: return
    val facts = handle.facts()
    try {
      records.upsert(
        SessionRecord(
          sessionId = facts.sessionId,
          ownerAgentId = (facts.owner as? SessionOwner.Agent)?.agentId,
          mode = facts.mode,
          cwd = facts.cwd,
          label = facts.label,
          state = when (facts.status) {
            SessionState.exited, SessionState.killed, SessionState.closed, SessionState.failed ->
              SessionRecordState.closed
            else -> SessionRecordState.running
          },
          exitCode = facts.exitCode,
          cursor = facts.cursor,
          leaseAgentId = handle.leaseAgentId,
          leaseRenewedAt = handle.leaseRenewedAt,
          createdAt = 0L,
          updatedAt = 0L,
        ),
      )
    } catch (_: Exception) {
      // Records are a recovery aid; the live session stays authoritative.
    }
  }

  private fun message(code: AccessCode): String = when (code) {
    AccessCode.ok -> "ok"
    AccessCode.not_found -> "No such session."
    AccessCode.permission_denied -> "This agent cannot act on that session."
    AccessCode.user_in_control -> "The user is in control of that session."
    AccessCode.limit -> "Session limit reached."
  }

  private fun access(handle: Handle?, agentId: String?, mutating: Boolean): AccessCode {
    if (handle == null) return AccessCode.not_found
    if (agentId == null) return AccessCode.ok // the user acts from the UI
    when (val owner = handle.owner) {
      SessionOwner.User -> return AccessCode.permission_denied
      is SessionOwner.Agent -> if (owner.agentId != agentId) return AccessCode.permission_denied
    }
    if (mutating && handle.control == ControlState.user) return AccessCode.user_in_control
    return AccessCode.ok
  }

  private fun isLiveSession(status: SessionState): Boolean =
    status == SessionState.starting || status == SessionState.running || status == SessionState.detached

  @Synchronized
  fun start(input: StartInput, agentId: String? = null): StartOutcome {
    pump()
    val liveCount = sessions.values.count { isLiveSession(it.status) }
    if (liveCount >= maxSessions) return StartOutcome.Error(AccessCode.limit, message(AccessCode.limit))
    if (sessions.size >= maxSessions * 4) {
      val deadIds = sessions.entries.filter { !isLiveSession(it.value.status) }.map { it.key }
      for (id in deadIds.take(sessions.size - maxSessions * 2)) {
        sessions.remove(id)
      }
    }
    if (input.mode == SessionMode.command && input.command.isEmpty()) {
      return StartOutcome.Error(AccessCode.not_found, "A command-mode session needs a command.")
    }
    if (input.mode == SessionMode.interactive && input.command.isNotEmpty()) {
      return StartOutcome.Error(AccessCode.not_found, "interactive mode cannot take a command.")
    }
    val cwd = input.cwd.trim()
    if (!cwd.startsWith("/") || cwd.split("/").contains("..")) {
      return StartOutcome.Error(AccessCode.not_found, "cwd must be an absolute environment path.")
    }
    val command = if (input.command.isEmpty()) listOf("/bin/bash", "-l") else input.command
    // Records know about sessions from a previous process; never reuse their ids.
    val id = records?.allocateId() ?: "s$nextId"
    nextId += 1
    val process = spawner.spawn(SpawnRequest(id, command, cwd, input.env, input.cols, input.rows))
    val owner = if (agentId == null) SessionOwner.User else SessionOwner.Agent(agentId)
    val handle = Handle(id, owner, input.mode, cwd, input.label, SeqLog(id, logMaxBytes), process)
    if (agentId != null) {
      handle.leaseAgentId = agentId
      handle.leaseRenewedAt = now()
    }
    sessions[id] = handle
    persist(handle)
    return StartOutcome.Ok(id, 1L, SessionState.running)
  }

  @Synchronized
  fun read(sessionId: String, cursor: Long, maxChunks: Int = 100, agentId: String? = null): ReadOutcome {
    val handle = sessions[sessionId]
    val code = access(handle, agentId, mutating = false)
    if (code != AccessCode.ok || handle == null) return ReadOutcome.Error(code, message(code))
    return ReadOutcome.Ok(handle.log.read(cursor, maxChunks), handle.status, handle.control, handle.exitCode)
  }

  /**
   * Bounded wait until output past [cursor] exists or the session stops being
   * running. Pumps the PTY itself, so it works without the background loop.
   * The default cursor is "the next chunk", not the existing backlog.
   * Blocks at most [waitMaxMs] on this Binder thread, by design.
   */
  fun wait(sessionId: String, cursor: Long? = null, timeoutMs: Long = waitMaxMs, agentId: String? = null): WaitResult {
    val timeout = timeoutMs.coerceIn(0L, waitMaxMs)
    val from = synchronized(this) {
      val handle = sessions[sessionId]
      val code = access(handle, agentId, mutating = false)
      if (code != AccessCode.ok || handle == null) return WaitResult.Error(code, message(code))
      cursor ?: (handle.log.newestSeq() + 1)
    }
    val deadline = now() + timeout
    while (true) {
      synchronized(this) { pump() }
      val (status, exitCode, newest) = synchronized(this) {
        val handle = sessions[sessionId]
        if (handle == null) return WaitResult.Error(AccessCode.not_found, message(AccessCode.not_found))
        Triple(handle.status, handle.exitCode, handle.log.newestSeq())
      }
      if (newest >= from || status != SessionState.running) {
        return WaitResult.Ok(sessionId, status, exitCode, timedOut = false)
      }
      val remaining = deadline - now()
      if (remaining <= 0) return WaitResult.Ok(sessionId, status, exitCode, timedOut = true)
      sleepMs(minOf(POLL_MS, remaining))
    }
  }

  @Synchronized
  fun input(sessionId: String, text: String, agentId: String? = null): ActionOutcome {
    val handle = sessions[sessionId]
    val code = access(handle, agentId, mutating = true)
    if (code != AccessCode.ok || handle == null) return ActionOutcome.Error(code, message(code))
    if (agentId == null) {
      handle.control = ControlState.user
    } else {
      handle.leaseAgentId = agentId
      handle.leaseRenewedAt = now()
    }
    handle.process.write(text.toByteArray(Charsets.UTF_8))
    return ActionOutcome.Ok(sessionId, handle.status, handle.log.newestSeq() + 1, handle.exitCode)
  }

  @Synchronized
  fun resize(sessionId: String, cols: Int, rows: Int, agentId: String? = null): ActionOutcome {
    val handle = sessions[sessionId]
    val code = access(handle, agentId, mutating = true)
    if (code != AccessCode.ok || handle == null) return ActionOutcome.Error(code, message(code))
    if (cols <= 0 || rows <= 0) return ActionOutcome.Error(AccessCode.not_found, "cols and rows must be positive.")
    handle.process.resize(cols, rows)
    return ActionOutcome.Ok(sessionId, handle.status, handle.log.newestSeq() + 1, handle.exitCode)
  }

  @Synchronized
  fun interrupt(sessionId: String, agentId: String? = null): ActionOutcome {
    val handle = sessions[sessionId]
    val code = access(handle, agentId, mutating = true)
    if (code != AccessCode.ok || handle == null) return ActionOutcome.Error(code, message(code))
    handle.process.signal(GuestSignal.INT)
    return ActionOutcome.Ok(sessionId, handle.status, handle.log.newestSeq() + 1, handle.exitCode)
  }

  @Synchronized
  fun kill(sessionId: String, agentId: String? = null): ActionOutcome {
    val handle = sessions[sessionId]
    val code = access(handle, agentId, mutating = true)
    if (code != AccessCode.ok || handle == null) return ActionOutcome.Error(code, message(code))
    handle.process.close()
    handle.status = SessionState.killed
    persist(handle)
    return ActionOutcome.Ok(sessionId, handle.status, handle.log.newestSeq() + 1, handle.exitCode)
  }

  @Synchronized
  fun close(sessionId: String, agentId: String? = null): ActionOutcome {
    val killed = kill(sessionId, agentId)
    if (killed is ActionOutcome.Error) return killed
    sessions.remove(sessionId)
    return killed
  }

  @Synchronized
  fun facts(sessionId: String): SessionFacts? = sessions[sessionId]?.facts()

  @Synchronized
  fun list(agentId: String? = null): List<SessionFacts> = sessions.values
    .filter { handle ->
      val owner = handle.owner
      agentId == null || (owner is SessionOwner.Agent && owner.agentId == agentId)
    }
    .map { it.facts() }

  /**
   * Drain PTY output into the logs, bounded per session per call so one noisy
   * command cannot starve the others. Also records process exits. Returns the
   * number of chunks appended per session.
   */
  @Synchronized
  fun pump(): Map<String, Int> {
    val appended = linkedMapOf<String, Int>()
    for (handle in sessions.values.toList()) {
      if (handle.status == SessionState.running || handle.status == SessionState.detached) {
        var chunks = 0
        var bytes = 0
        while (chunks < maxChunksPerPump && bytes < maxBytesPerPump) {
          val data = handle.process.read()
          if (data.isEmpty()) break
          val chunk = handle.log.append(StreamKind.stdout, String(data, Charsets.UTF_8))
          logs?.append(handle.sessionId, chunk)
          chunks += 1
          bytes += data.size
        }
        if (chunks > 0) appended[handle.sessionId] = chunks
        if (!handle.process.isAlive() && handle.status != SessionState.killed) {
          handle.exitCode = handle.process.exitCode()
          handle.status = SessionState.exited
          persist(handle)
        }
      }
    }
    return appended
  }

  /** Power renewed a turn lease: its sessions stay attached. */
  @Synchronized
  fun renewLease(agentId: String): Int {
    var renewed = 0
    for (handle in sessions.values) {
      if (handle.leaseAgentId == agentId) {
        handle.leaseRenewedAt = now()
        persist(handle)
        renewed += 1
      }
    }
    return renewed
  }

  /**
   * Expire leases past their window. Sessions detach (processes keep running);
   * nothing is killed here.
   */
  @Synchronized
  fun expireLeases(): Int {
    val at = now()
    var expired = 0
    for (handle in sessions.values) {
      if (handle.leaseAgentId == null) continue
      if (at - handle.leaseRenewedAt <= leaseExpiryMs) continue
      handle.leaseAgentId = null
      if (handle.status == SessionState.running) handle.status = SessionState.detached
      persist(handle)
      expired += 1
    }
    return expired
  }

  /** The user typed into the page: agent mutations pause until resume. */
  @Synchronized
  fun takeOver(sessionId: String): Boolean {
    val handle = sessions[sessionId] ?: return false
    handle.control = ControlState.user
    return true
  }

  @Synchronized
  fun resumeAgent(sessionId: String): Boolean {
    val handle = sessions[sessionId] ?: return false
    handle.control = ControlState.agent
    return true
  }

  private companion object {
    const val POLL_MS = 25L
  }
}
