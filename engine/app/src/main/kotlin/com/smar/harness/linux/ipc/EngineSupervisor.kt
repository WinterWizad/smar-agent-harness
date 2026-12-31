package com.smar.harness.linux.ipc

import com.google.gson.JsonArray
import com.google.gson.JsonElement
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.smar.harness.linux.audit.AuditLog
import com.smar.harness.linux.apps.AppLogsResult
import com.smar.harness.linux.apps.AppStartOutcome
import com.smar.harness.linux.apps.AppSummary
import com.smar.harness.linux.apps.AppSupervisor
import com.smar.harness.linux.bridge.InboxStager
import com.smar.harness.linux.bridge.InboxStagingException
import com.smar.harness.linux.bridge.IncomingFile
import com.smar.harness.linux.approval.ApprovalGate
import com.smar.harness.linux.approval.ApprovalTargets
import com.smar.harness.linux.bridge.OutboxStore
import com.smar.harness.linux.browser.BrowserOutcome
import com.smar.harness.linux.browser.BrowserService
import com.smar.harness.linux.audit.AuditRead
import com.smar.harness.linux.contract.ApprovalBook
import com.smar.harness.linux.contract.ApprovalKind
import com.smar.harness.linux.contract.ApprovalRequest
import com.smar.harness.linux.contract.ApprovalResult
import com.smar.harness.linux.contract.ApprovalState
import com.smar.harness.linux.contract.ErrorCode
import com.smar.harness.linux.packs.PackJob
import com.smar.harness.linux.packs.PackJobState
import com.smar.harness.linux.packs.PackManager
import com.smar.harness.linux.packs.PackOutcome
import com.smar.harness.linux.packs.PackWorker
import com.smar.harness.linux.contract.Limits
import com.smar.harness.linux.contract.RetryClass
import com.smar.harness.linux.contract.SessionState
import com.smar.harness.linux.diagnostics.DiagnosticsExport
import com.smar.harness.linux.logging.EngineLog
import com.smar.harness.linux.logging.LogRead
import com.smar.harness.linux.rootfs.RootfsWorker
import com.smar.harness.linux.storage.StorageSnapshot
import com.smar.harness.linux.session.AccessCode
import com.smar.harness.linux.session.ActionOutcome
import com.smar.harness.linux.session.NativePtySpawner
import com.smar.harness.linux.session.PtySpawner
import com.smar.harness.linux.session.ReadOutcome
import com.smar.harness.linux.session.SessionFacts
import com.smar.harness.linux.session.SessionLogStore
import com.smar.harness.linux.session.SessionMode
import com.smar.harness.linux.session.SessionOwner
import com.smar.harness.linux.session.SessionRecords
import com.smar.harness.linux.session.SessionRecord
import com.smar.harness.linux.session.SessionRecordState
import com.smar.harness.linux.session.SessionSupervisor
import com.smar.harness.linux.session.WaitResult
import com.smar.harness.linux.state.EngineMirror
import com.smar.harness.linux.state.EngineStateMirror
import com.smar.harness.linux.state.MirroredSettings
import com.smar.harness.linux.storage.StorageBreakdown
import com.smar.harness.linux.session.StartInput
import com.smar.harness.linux.session.StartOutcome
import java.util.UUID

/**
 * Engine command dispatcher.
 *
 * The AIDL service is a thin shell around this class: each call carries a
 * bounded JSON request envelope `{operationId, params}` and gets back
 * `{operationId, ok, result | error}`. State lives in [SessionSupervisor];
 * every mutation that the UI needs to know about also emits an event
 * `{engineEpoch, seq, type, payload}` on a bounded log.
 *
 * The engine trusts the agent id in the params because only SMAR Power (same
 * signing key) can bind to the service; PRoot guest code is never the caller.
 */
data class EngineCounts(val sessions: Int, val activeJobs: Int)

class EngineSupervisor(
  spawner: PtySpawner = NativePtySpawner,
  now: () -> Long = { System.currentTimeMillis() },
  private val auditLog: AuditLog? = null,
  private val inboxStager: InboxStager? = null,
  private val outboxStore: OutboxStore? = null,
  private val sessionRecords: SessionRecords? = null,
  private val sessionLogs: SessionLogStore? = null,
  private val packManager: PackManager? = null,
  private val packWorker: PackWorker? = null,
  private val browserService: BrowserService? = null,
  private val approvalBook: ApprovalBook? = null,
  private val storage: StorageBreakdown? = null,
  private val settingsMirror: EngineStateMirror? = null,
  private val engineLog: EngineLog? = null,
  private val rootfsWorker: RootfsWorker? = null,
  private val appSupervisor: AppSupervisor? = null,
) {
  val epoch: String = UUID.randomUUID().toString()
  private val sessions = SessionSupervisor(spawner, now, records = sessionRecords, logs = sessionLogs)
  private val listeners = mutableListOf<(String) -> Unit>()
  private val eventLog = ArrayDeque<String>()
  private var seq = 0L
  private var protocolVersion = 0
  private var engineVersion = ENGINE_VERSION
  private var inboxCount = 0
  /** Session ids whose exit was already audited (bounded). */
  private val auditedExits = mutableSetOf<String>()

  /** Called whenever session/job counts change; the Android layer drives the foreground service. */
  var onCountsChanged: ((EngineCounts) -> Unit)? = null

  companion object {
    const val MAX_EVENTS = 256
    /** The engine APK's own version, reported in handshakes and diagnostics. */
    const val ENGINE_VERSION = "0.1.0"
    private val OPERATION_ID = Regex("^[A-Za-z0-9._:-]{1,128}$")
    private val ACTION = Regex("^[a-z]{1,16}$")
  }

  private class Call(val operationId: String, val params: JsonObject)

  private class CallException(val code: ErrorCode, message: String) : Exception(message)

  fun hello(protocolVersion: Int, engineVersion: String?): String {
    this.protocolVersion = protocolVersion
    // The caller's version is not the engine's: keep our own for reports.
    settingsMirror?.setProtocol(this.protocolVersion, this.engineVersion)
    return JsonObject().apply {
      addProperty("engineEpoch", epoch)
      addProperty("protocolVersion", protocolVersion)
      addProperty("engineVersion", this@EngineSupervisor.engineVersion)
      addProperty("seq", seq)
    }.toString()
  }

  fun snapshot(): String = JsonObject().apply {
    addProperty("engineEpoch", epoch)
    addProperty("seq", seq)
    addProperty("protocolVersion", protocolVersion)
    addProperty("engineVersion", engineVersion)
    add("sessions", JsonArray().apply { sessions.list().forEach { add(factsJson(it)) } })
  }.toString()

  fun subscribe(listener: (String) -> Unit) {
    synchronized(listeners) { listeners.add(listener) }
  }

  fun unsubscribe(listener: (String) -> Unit) {
    synchronized(listeners) { listeners.remove(listener) }
  }

  /** Event log for tests and diagnostics (oldest first, bounded). */
  fun events(): List<String> = eventLog.toList()

  /**
   * Drain PTY output into the session logs and emit one output event per
   * session that produced data. Called by the engine's background loop.
   */
  @Synchronized
  fun pump(): Int {
    val appended = sessions.pump()
    var total = 0
    for ((sessionId, chunks) in appended) {
      total += chunks
      val facts = sessions.facts(sessionId)
      emit("output", JsonObject().apply {
        addProperty("sessionId", sessionId)
        addProperty("chunks", chunks)
        facts?.let { addProperty("cursor", it.cursor) }
      })
    }
    if (total > 0) notifyCounts()
    val appChanged = appSupervisor?.pump() ?: 0
    if (appChanged > 0) notifyCounts()
    // Expiry is default-deny; the book only writes when something lapsed.
    approvalBook?.expire()
    // Record exits once, so the audit trail shows what finished and how.
    for (facts in sessions.list()) {
      if (facts.status != SessionState.exited && facts.status != SessionState.killed) continue
      if (auditedExits.size > 512) auditedExits.clear()
      if (!auditedExits.add(facts.sessionId)) continue
      audit(
        "session.exit",
        "Session ${facts.sessionId} ${facts.status.name}${facts.exitCode?.let { " (exit $it)" } ?: ""}",
        facts.sessionId,
      )
    }
    return total
  }

  /** Live sessions and CPU-active jobs (running command-mode sessions). */
  fun counts(): EngineCounts {
    val all = sessions.list()
    val runningApps = appSupervisor?.runningCount() ?: 0
    return EngineCounts(
      sessions = all.size + runningApps,
      activeJobs = all.count { it.status == SessionState.running && it.mode == SessionMode.command },
    )
  }

  /** Kill every session (the user's Stop all) and report how many were closed. */
  @Synchronized
  fun stopAll(): Int {
    val ids = sessions.list().map { it.sessionId }
    for (id in ids) sessions.close(id, null)
    val appsStopped = appSupervisor?.stopAll() ?: 0
    notifyCounts()
    return ids.size + appsStopped
  }

  private fun notifyCounts() {
    val listener = onCountsChanged ?: return
    try {
      listener(counts())
    } catch (_: Exception) {
      // A broken service hook must never break a command.
    }
  }

  /** Durable audit trail; a failed write must never break the action itself. */
  private fun audit(action: String, summary: String, correlationId: String?) {
    val log = auditLog ?: return
    try {
      log.append("engine", action, summary, correlationId)
    } catch (_: Exception) {
      // Best effort by design.
    }
  }

  /**
   * Handle one AIDL call. `fileCount` is the number of file descriptors sent;
   * `incoming` carries their contents once the service layer has read them.
   */
  @Synchronized
  fun dispatch(
    method: String,
    requestJson: String?,
    fileCount: Int = 0,
    incoming: List<IncomingFile> = emptyList(),
  ): String {
    // Argument-less AIDL calls (listSessions, listOutbox) pass no envelope.
    val call = if (requestJson == null) {
      Call("local", JsonObject())
    } else {
      parse(requestJson)
        ?: return failure("unknown", ErrorCode.FAILED, "The request envelope is invalid.")
    }
    val response = try {
      val result: JsonElement = when (method) {
        "session.start" -> start(call.params)
        "session.read" -> read(call.params)
        "session.wait" -> wait(call.params)
        "session.input" -> input(call.params)
        "session.interrupt" -> signal(call.params, interrupt = true)
        "session.kill" -> signal(call.params, interrupt = false)
        "session.list" -> list(call.params)
        "session.close" -> close(call.params)
        "session.facts" -> facts(call.params)
        "session.control" -> setControl(call.params)
        "session.dismiss" -> dismiss(call.params)
        "bridge.stageInbox" -> stageInbox(fileCount, incoming)
        "bridge.listOutbox" -> listOutbox()
        "bridge.ackOutbox" -> ack(call.params)
        "pack.list" -> listPacks()
        "pack.install" -> packAction(call.params, install = true)
        "pack.remove" -> packAction(call.params, install = false)
        "pack.cancel" -> cancelPack(call.params)
        "browser.action" -> browserAction(call.params)
        "approval.list" -> listApprovals()
        "approval.request" -> requestApproval(call.params)
        "approval.decide" -> decideApproval(call.params)
        "storage.breakdown" -> storageBreakdown()
        "rootfs.status" -> rootfsStatus()
        "rootfs.provision" -> provisionRootfs()
        "settings.get" -> settingsJson()
        "settings.update" -> updateSettings(call.params)
        "diagnostics.export" -> exportDiagnostics()
        "app.list" -> listApps()
        "app.start" -> startApp(call.params)
        "app.stop" -> stopApp(call.params)
        "app.restart" -> restartApp(call.params)
        "app.status" -> appStatus(call.params)
        "app.logs" -> appLogs(call.params)
        "app.touch" -> touchApp(call.params)
        "app.delete" -> deleteApp(call.params)
        else -> throw CallException(ErrorCode.FAILED, "Unknown method $method.")
      }
      success(call.operationId, result)
    } catch (error: CallException) {
      failure(call.operationId, error.code, error.message ?: "engine error")
    } catch (error: Exception) {
      failure(call.operationId, ErrorCode.FAILED, error.message ?: "engine error")
    }
    notifyCounts()
    return response
  }

  private fun parse(requestJson: String?): Call? {
    val raw = try {
      JsonParser.parseString(requestJson ?: "{}")
    } catch (_: Exception) {
      return null
    }
    if (!raw.isJsonObject) return null
    val json = raw.asJsonObject
    val operationId = json.string("operationId")?.trim() ?: return null
    if (!OPERATION_ID.matches(operationId)) return null
    val params = json.get("params")?.takeIf { it.isJsonObject }?.asJsonObject ?: JsonObject()
    return Call(operationId, params)
  }

  private fun success(operationId: String, result: JsonElement): String = JsonObject().apply {
    addProperty("operationId", operationId)
    addProperty("ok", true)
    add("result", result)
  }.toString()

  private fun failure(operationId: String, code: ErrorCode, message: String): String = JsonObject().apply {
    addProperty("operationId", operationId)
    addProperty("ok", false)
    add("error", JsonObject().apply {
      addProperty("code", code.name)
      addProperty("message", message.take(2000))
      addProperty("retryable", code.retry != RetryClass.never)
    })
  }.toString()

  private fun emit(type: String, payload: JsonObject) {
    seq += 1
    val event = JsonObject().apply {
      addProperty("engineEpoch", epoch)
      addProperty("seq", seq)
      addProperty("type", type)
      add("payload", payload)
    }.toString()
    eventLog.addLast(event)
    while (eventLog.size > MAX_EVENTS) eventLog.removeFirst()
    for (listener in listeners.toList()) {
      try {
        listener(event)
      } catch (_: Exception) {
        listeners.remove(listener)
      }
    }
  }

  private fun accessCode(code: AccessCode): ErrorCode = when (code) {
    AccessCode.ok -> ErrorCode.OK
    AccessCode.not_found -> ErrorCode.NOT_FOUND
    AccessCode.permission_denied -> ErrorCode.PERMISSION_DENIED
    AccessCode.user_in_control -> ErrorCode.USER_IN_CONTROL
    AccessCode.limit -> ErrorCode.LIMIT_REACHED
  }

  private fun factsJson(facts: SessionFacts): JsonObject = JsonObject().apply {
    addProperty("sessionId", facts.sessionId)
    add("owner", JsonObject().apply {
      when (val owner = facts.owner) {
        SessionOwner.User -> addProperty("kind", "user")
        is SessionOwner.Agent -> {
          addProperty("kind", "agent")
          addProperty("agentId", owner.agentId)
        }
      }
    })
    addProperty("mode", facts.mode.name)
    addProperty("status", facts.status.name)
    addProperty("control", facts.control.name)
    addProperty("cwd", facts.cwd)
    facts.label?.let { addProperty("label", it) }
    facts.exitCode?.let { addProperty("exitCode", it) }
    addProperty("cursor", facts.cursor)
  }

  private fun factsJson(sessionId: String): JsonObject =
    sessions.facts(sessionId)?.let { factsJson(it) } ?: JsonObject().apply { addProperty("sessionId", sessionId) }

  private fun start(params: JsonObject): JsonElement {
    val commandElement = params.get("command")
    val command = when {
      commandElement != null && commandElement.isJsonArray -> {
        commandElement.asJsonArray.map {
          if (!it.isJsonPrimitive || !it.asJsonPrimitive.isString) {
            throw CallException(ErrorCode.FAILED, "command must be an array of strings.")
          }
          it.asString
        }
      }
      commandElement != null && commandElement.isJsonPrimitive && commandElement.asJsonPrimitive.isString -> {
        val raw = commandElement.asString.trim()
        if (raw.isEmpty()) emptyList() else listOf("/bin/bash", "-lc", raw)
      }
      else -> emptyList()
    }
    val input = StartInput(
      command = command,
      mode = if (params.string("mode") == "interactive") SessionMode.interactive else SessionMode.command,
      cwd = params.string("cwd") ?: "/home/smar",
      cols = params.int("cols", 80),
      rows = params.int("rows", 24),
      label = params.string("label"),
    )
    return when (val outcome = sessions.start(input, params.string("agentId"))) {
      is StartOutcome.Ok -> {
        emit("session", factsJson(outcome.sessionId))
        audit("session.start", "Started ${input.mode.name} session ${outcome.sessionId}", outcome.sessionId)
        JsonObject().apply {
          addProperty("sessionId", outcome.sessionId)
          addProperty("mode", input.mode.name)
          addProperty("cursor", outcome.cursor)
          addProperty("status", outcome.status.name)
        }
      }
      is StartOutcome.Error -> throw CallException(accessCode(outcome.code), outcome.message)
    }
  }

  private fun read(params: JsonObject): JsonElement {
    val sessionId = params.string("session_id")
      ?: throw CallException(ErrorCode.NOT_FOUND, "session_id is required.")
    // A recovered session has no PTY: serve its durable log read-only.
    if (sessions.facts(sessionId) == null) return recoveredRead(sessionId, params)
    return when (val outcome = sessions.read(sessionId, params.long("cursor", 1L), params.int("max_chunks", 100), params.string("agentId"))) {
      is ReadOutcome.Ok -> JsonObject().apply {
        addProperty("sessionId", sessionId)
        addProperty("output", outcome.page.chunks.joinToString("") { it.text })
        addProperty("cursor", outcome.page.next)
        add("chunks", JsonArray().apply {
          outcome.page.chunks.forEach { chunk ->
            add(JsonObject().apply {
              addProperty("seq", chunk.seq)
              addProperty("stream", chunk.stream.name)
              addProperty("text", chunk.text)
            })
          }
        })
        addProperty("next", outcome.page.next)
        outcome.page.truncatedBefore?.let { addProperty("truncatedBefore", it) }
        addProperty("dropped", outcome.page.dropped)
        addProperty("status", outcome.status.name)
        addProperty("control", outcome.control.name)
        outcome.exitCode?.let { addProperty("exitCode", it) }
      }
      is ReadOutcome.Error -> throw CallException(accessCode(outcome.code), outcome.message)
    }
  }

  private fun action(outcome: ActionOutcome): JsonElement = when (outcome) {
    is ActionOutcome.Ok -> JsonObject().apply {
      addProperty("sessionId", outcome.sessionId)
      addProperty("status", outcome.status.name)
      addProperty("cursor", outcome.cursor)
      outcome.exitCode?.let { addProperty("exitCode", it) }
    }
    is ActionOutcome.Error -> throw CallException(accessCode(outcome.code), outcome.message)
  }

  private fun input(params: JsonObject): JsonElement {
    val sessionId = params.string("session_id")
      ?: throw CallException(ErrorCode.NOT_FOUND, "session_id is required.")
    val rawText = params.string("text") ?: ""
    val newline = params.get("newline")?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isBoolean }?.asBoolean == true
    val text = if (newline && !rawText.endsWith("\n") && !rawText.endsWith("\r")) "$rawText\n" else rawText
    return action(sessions.input(sessionId, text, params.string("agentId")))
  }

  private fun signal(params: JsonObject, interrupt: Boolean): JsonElement {
    val sessionId = params.string("session_id")
      ?: throw CallException(ErrorCode.NOT_FOUND, "session_id is required.")
    val agentId = params.string("agentId")
    val outcome = if (interrupt) sessions.interrupt(sessionId, agentId) else sessions.kill(sessionId, agentId)
    val result = action(outcome)
    if (outcome is ActionOutcome.Ok) {
      if (interrupt) {
        audit("session.interrupt", "Interrupted session $sessionId", sessionId)
      } else {
        audit("session.kill", "Killed session $sessionId", sessionId)
        emit("session", factsJson(sessionId))
      }
    }
    return result
  }

  private fun close(params: JsonObject): JsonElement {
    val sessionId = params.string("session_id")
      ?: throw CallException(ErrorCode.NOT_FOUND, "session_id is required.")
    val result = action(sessions.close(sessionId, params.string("agentId")))
    if (result is JsonObject) {
      result.addProperty("closed", true)
      audit("session.close", "Closed session $sessionId", sessionId)
      emit("session", JsonObject().apply {
        addProperty("sessionId", sessionId)
        addProperty("status", "closed")
      })
    }
    return result
  }

  private fun wait(params: JsonObject): JsonElement {
    val sessionId = params.string("session_id")
      ?: throw CallException(ErrorCode.NOT_FOUND, "session_id is required.")
    // A recovered session is already over: answer at once instead of blocking.
    if (sessions.facts(sessionId) == null) {
      val record = sessionRecords?.record(sessionId)
        ?: throw CallException(ErrorCode.NOT_FOUND, "No session $sessionId.")
      return JsonObject().apply {
        addProperty("sessionId", sessionId)
        addProperty("status", recordStatus(record))
        record.exitCode?.let { addProperty("exitCode", it) }
        addProperty("timedOut", false)
      }
    }
    val cursor = params.get("cursor")
      ?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isNumber }?.asLong
    val timeout = params.long("timeout_ms", Limits.TERMINAL_WAIT_MAX_MS)
    return when (val outcome = sessions.wait(sessionId, cursor, timeout, params.string("agentId"))) {
      is WaitResult.Ok -> JsonObject().apply {
        addProperty("sessionId", outcome.sessionId)
        addProperty("status", outcome.status.name)
        outcome.exitCode?.let { addProperty("exitCode", it) }
        addProperty("timedOut", outcome.timedOut)
      }
      is WaitResult.Error -> throw CallException(
        when (outcome.code) {
          AccessCode.not_found -> ErrorCode.NOT_FOUND
          AccessCode.permission_denied -> ErrorCode.PERMISSION_DENIED
          AccessCode.user_in_control -> ErrorCode.USER_IN_CONTROL
          else -> ErrorCode.FAILED
        },
        outcome.message,
      )
    }
  }

  private fun facts(params: JsonObject): JsonElement {
    val sessionId = params.string("session_id")
      ?: throw CallException(ErrorCode.NOT_FOUND, "session_id is required.")
    sessions.facts(sessionId)?.let { return factsJson(it) }
    // A session from a previous engine process has no PTY but does have a
    // durable record: report it instead of pretending it never existed.
    val record = sessionRecords?.record(sessionId)
      ?: throw CallException(ErrorCode.NOT_FOUND, "No session $sessionId.")
    return recordJson(record)
  }

  private fun list(params: JsonObject): JsonElement = JsonArray().apply {
    val live = sessions.list(params.string("agentId"))
    live.forEach { add(factsJson(it)) }
    val liveIds = live.map { it.sessionId }.toSet()
    val agentId = params.string("agentId")
    sessionRecords?.records()
      ?.filter { it.sessionId !in liveIds }
      ?.filter { agentId == null || it.ownerAgentId == agentId }
      ?.sortedByDescending { it.updatedAt }
      ?.forEach { add(recordJson(it)) }
  }

  /**
   * Facts for a recovered record. There is no process any more, so the status
   * is `detached` (interrupted or still marked running) or `closed`, and the
   * record's error and last update explain what happened.
   */
  private fun recordJson(record: SessionRecord): JsonObject = JsonObject().apply {
    addProperty("sessionId", record.sessionId)
    add("owner", JsonObject().apply {
      val agentId = record.ownerAgentId
      if (agentId != null) {
        addProperty("kind", "agent")
        addProperty("agentId", agentId)
      } else {
        addProperty("kind", "user")
      }
    })
    addProperty("mode", record.mode.name)
    addProperty("status", recordStatus(record))
    addProperty("control", "agent")
    addProperty("cwd", record.cwd)
    record.label?.let { addProperty("label", it) }
    record.exitCode?.let { addProperty("exitCode", it) }
    record.error?.let { addProperty("error", it) }
    addProperty("cursor", record.cursor)
    addProperty("updatedAt", record.updatedAt)
    addProperty("recovered", true)
  }

  private fun recordStatus(record: SessionRecord): String =
    when {
      record.state == SessionRecordState.closed && record.exitCode != null -> "exited"
      record.state == SessionRecordState.closed -> "closed"
      else -> "detached"
    }

  /**
   * Read-only view of a recovered session's durable log. There is no PTY, so
   * nothing is consumed and no action can be taken; a cursor behind the
   * retained log gets the usual gap fields, and a pruned log is reported as a
   * gap up to the record's cursor instead of silently returning nothing.
   */
  private fun recoveredRead(sessionId: String, params: JsonObject): JsonElement {
    val record = sessionRecords?.record(sessionId)
      ?: throw CallException(ErrorCode.NOT_FOUND, "No session $sessionId.")
    params.string("agentId")?.let { agentId ->
      if (record.ownerAgentId != agentId) {
        throw CallException(ErrorCode.PERMISSION_DENIED, "This agent cannot act on that session.")
      }
    }
    val cursor = maxOf(1L, params.long("cursor", 1L))
    val maxChunks = params.int("max_chunks", 100).coerceIn(1, 1000)
    val retained = sessionLogs?.read(sessionId) ?: emptyList()
    val oldest = retained.firstOrNull()?.seq
    val newest = retained.lastOrNull()?.seq ?: 0L
    var truncatedBefore: Long? = null
    var dropped = 0L
    if (oldest != null && cursor < oldest) {
      truncatedBefore = oldest
      dropped = oldest - cursor
    } else if (oldest == null && record.cursor > cursor) {
      // The log was pruned, but the record proves output existed.
      truncatedBefore = record.cursor
      dropped = record.cursor - cursor
    }
    val from = truncatedBefore ?: cursor
    val chunks = retained.filter { it.seq >= from }.take(maxChunks)
    val next = chunks.lastOrNull()?.seq?.plus(1) ?: maxOf(from, newest + 1)
    return JsonObject().apply {
      addProperty("sessionId", sessionId)
      addProperty("output", chunks.joinToString("") { it.text })
      addProperty("cursor", next)
      add("chunks", JsonArray().apply {
        chunks.forEach { chunk ->
          add(JsonObject().apply {
            addProperty("seq", chunk.seq)
            addProperty("stream", chunk.stream.name)
            addProperty("text", chunk.text)
          })
        }
      })
      addProperty("next", next)
      truncatedBefore?.let { addProperty("truncatedBefore", it) }
      addProperty("dropped", dropped)
      addProperty("status", recordStatus(record))
      addProperty("control", "agent")
      record.exitCode?.let { addProperty("exitCode", it) }
    }
  }

  /**
   * Dismisses a recovered session after review: its durable record and log are
   * removed. Live sessions must be closed first, and an agent may only dismiss
   * its own.
   */
  private fun dismiss(params: JsonObject): JsonElement {
    val sessionId = params.string("session_id")
      ?: throw CallException(ErrorCode.NOT_FOUND, "session_id is required.")
    if (sessions.facts(sessionId) != null) {
      throw CallException(ErrorCode.FAILED, "Close the live session first.")
    }
    val record = sessionRecords?.record(sessionId)
      ?: throw CallException(ErrorCode.NOT_FOUND, "No session $sessionId.")
    params.string("agentId")?.let { agentId ->
      if (record.ownerAgentId != agentId) {
        throw CallException(ErrorCode.PERMISSION_DENIED, "This agent cannot act on that session.")
      }
    }
    if (!sessionRecords.remove(sessionId)) {
      throw CallException(ErrorCode.FAILED, "The session record could not be removed.")
    }
    val logDeleted = sessionLogs?.delete(sessionId) ?: false
    audit("session.dismiss", "Dismissed recovered session ${record.label ?: sessionId}", sessionId)
    return JsonObject().apply {
      addProperty("sessionId", sessionId)
      addProperty("dismissed", true)
      addProperty("logDeleted", logDeleted)
    }
  }

  /**
   * Control arbitration: the user takes over (agent mutations pause) or hands
   * control back. Reads stay allowed either way.
   */
  private fun setControl(params: JsonObject): JsonElement {
    val sessionId = params.string("session_id")
      ?: throw CallException(ErrorCode.NOT_FOUND, "session_id is required.")
    val changed = when (params.string("control")) {
      "user" -> sessions.takeOver(sessionId)
      "agent" -> sessions.resumeAgent(sessionId)
      else -> throw CallException(ErrorCode.FAILED, "control must be \"user\" or \"agent\".")
    }
    if (!changed) throw CallException(ErrorCode.NOT_FOUND, "No session $sessionId.")
    return factsJson(sessionId)
  }

  private fun stageInbox(fileCount: Int, incoming: List<IncomingFile>): JsonElement {
    if (fileCount <= 0 && incoming.isEmpty()) throw CallException(ErrorCode.FAILED, "No files were sent.")
    if (fileCount > Limits.BATCH_MAX_FILES || incoming.size > Limits.BATCH_MAX_FILES) {
      throw CallException(ErrorCode.LIMIT_REACHED, "Too many files.")
    }
    val batchId = "in-${inboxCount + 1}"
    val stager = inboxStager
    val staged = if (stager != null && incoming.isNotEmpty()) {
      try {
        stager.stage(batchId, incoming)
      } catch (error: InboxStagingException) {
        val code = if (error.limit) ErrorCode.LIMIT_REACHED else ErrorCode.FAILED
        throw CallException(code, error.message ?: "Staging failed.")
      }
    } else {
      null
    }
    inboxCount += 1
    val count = staged?.files?.size ?: fileCount
    emit("notice", JsonObject().apply {
      addProperty("batchId", batchId)
      addProperty("files", count)
    })
    return JsonObject().apply {
      addProperty("batchId", batchId)
      addProperty("files", count)
      staged?.let { addProperty("bytes", it.totalBytes) }
      addProperty("path", staged?.guestPath ?: "/home/smar/inbox/$batchId")
    }
  }

  private fun listOutbox(): JsonElement {
    val store = outboxStore ?: return JsonArray()
    return JsonArray().apply {
      for (batch in store.list()) {
        add(JsonObject().apply {
          addProperty("batchId", batch.batchId)
          addProperty("createdAt", batch.createdAt)
          add("files", JsonArray().apply {
            for (file in batch.files) {
              add(JsonObject().apply {
                addProperty("name", file.name)
                addProperty("size", file.size)
                addProperty("sha256", file.sha256)
                addProperty("mime", file.mime)
                addProperty("mtime", file.mtime)
                addProperty("complete", file.complete)
                addProperty("importId", file.importId)
              })
            }
          })
        })
      }
    }
  }

  private fun ack(params: JsonObject): JsonElement {
    val ids = params.get("importIds")?.takeIf { it.isJsonArray }?.asJsonArray
      ?: throw CallException(ErrorCode.FAILED, "importIds is required.")
    val requested = ids.mapNotNull { element ->
      element.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isString }?.asString
    }
    val batchId = params.string("batchId")
    // An approval presented with an import is verified and consumed; the
    // user-driven import path simply omits it.
    val book = approvalBook
    val approvalId = params.string("approvalId")
    if (book != null && batchId != null && approvalId != null) {
      when (val authorized = ApprovalGate(book).authorize(approvalId, ApprovalTargets.outboxImport(batchId, requested))) {
        is ApprovalResult.Ok -> Unit
        is ApprovalResult.Error -> throw CallException(
          approvalCode(authorized.code),
          "The import is not approved (${authorized.code}).",
        )
      }
    }
    val store = outboxStore
    val acked = if (store != null && batchId != null) store.ack(batchId, requested) else requested.size
    audit("bridge.import", "Imported $acked file(s)${batchId?.let { " from $it" } ?: ""}", batchId)
    return JsonObject().apply { addProperty("acked", acked) }
  }

  private fun rootfsStatus(): JsonElement {
    val worker = rootfsWorker ?: return JsonObject().apply {
      addProperty("state", "unavailable")
      addProperty("busy", false)
    }
    val status = worker.status()
    return JsonObject().apply {
      addProperty("state", status.state)
      addProperty("busy", status.busy)
      status.activeVersion?.let { addProperty("activeVersion", it) }
      status.activeSchema?.let { addProperty("activeSchema", it) }
      status.error?.let { addProperty("error", it) }
      status.jobId?.let { addProperty("jobId", it) }
    }
  }

  /** Starts the bundled rootfs setup and answers with the current status. */
  private fun provisionRootfs(): JsonElement {
    val worker = rootfsWorker
      ?: throw CallException(ErrorCode.FAILED, "The Linux environment setup is not available in this engine.")
    if (!worker.start()) {
      throw CallException(ErrorCode.BUSY, "The Linux environment setup is already running or complete.")
    }
    audit("rootfs.provision", "Started the Linux environment setup", null)
    return rootfsStatus()
  }

  private fun listPacks(): JsonElement {
    val listing = packManager?.list()
    return JsonObject().apply {
      add("packs", JsonArray().apply {
        listing?.entries?.forEach { entry ->
          add(JsonObject().apply {
            addProperty("packId", entry.packId)
            entry.version?.let { addProperty("version", it) }
            addProperty("state", entry.state)
            addProperty("downloadBytes", entry.downloadBytes)
            addProperty("installedBytes", entry.installedBytes)
            addProperty("available", entry.available)
            entry.error?.let { addProperty("error", it) }
          })
        }
      })
      addProperty("installedBytes", listing?.installedBytes ?: 0L)
      addProperty("reservedBytes", listing?.reservedBytes ?: 0L)
      addProperty("budgetBytes", listing?.budgetBytes ?: 0L)
      listing?.catalog?.let { catalog ->
        add("catalog", JsonObject().apply {
          addProperty("configured", catalog.configured)
          addProperty("source", catalog.source)
          catalog.pinnedSha256?.let { addProperty("pinnedSha256", it) }
          addProperty("packCount", catalog.packCount)
          catalog.error?.let { addProperty("error", it) }
        })
      }
      add("jobs", JsonArray().apply { packWorker?.jobs()?.forEach { add(jobJson(it)) } })
    }
  }

  private fun jobJson(job: PackJob): JsonObject = JsonObject().apply {
    addProperty("jobId", job.jobId)
    addProperty("packId", job.packId)
    addProperty("kind", job.kind.name)
    addProperty("state", job.state.name)
    job.message?.let { addProperty("message", it) }
  }

  /**
   * Queues an install/remove on the worker and returns the job immediately.
   * Without a worker the operation runs inline and is reported as a finished
   * (or failed) job, so Power always sees the same shape.
   */
  private fun packAction(params: JsonObject, install: Boolean): JsonElement {
    val packId = params.string("packId") ?: throw CallException(ErrorCode.FAILED, "packId is required.")
    val worker = packWorker
    if (worker != null) {
      val approvalId = params.string("approvalId")
      val job = (if (install) worker.install(packId, approvalId) else worker.remove(packId, approvalId))
        ?: throw CallException(ErrorCode.BUSY, "Too many pack jobs; wait for one to finish.")
      return jobJson(job)
    }
    val manager = packManager ?: throw CallException(ErrorCode.FAILED, "Pack management is not available.")
    val outcome = if (install) {
      manager.install(packId)
    } else {
      manager.remove(packId, params.string("approvalId"))
    }
    return when (outcome) {
      is PackOutcome.Ok -> JsonObject().apply {
        addProperty("jobId", "sync")
        addProperty("packId", outcome.record.packId)
        addProperty("kind", if (install) "install" else "remove")
        addProperty("state", PackJobState.done.name)
        addProperty("packState", outcome.record.state.name)
      }
      is PackOutcome.Error -> JsonObject().apply {
        addProperty("jobId", "sync")
        addProperty("packId", packId)
        addProperty("kind", if (install) "install" else "remove")
        addProperty("state", PackJobState.failed.name)
        addProperty("message", outcome.message)
      }
    }
  }

  private fun browserAction(params: JsonObject): JsonElement {
    val action = params.string("action")?.trim() ?: throw CallException(ErrorCode.FAILED, "action is required.")
    if (!ACTION.matches(action)) throw CallException(ErrorCode.FAILED, "Invalid browser action.")
    val args = params.get("args")?.takeIf { it.isJsonObject }?.asJsonObject ?: JsonObject()
    val service = browserService
      ?: throw CallException(ErrorCode.FAILED, "The browser automation runtime is not available.")
    return when (val outcome = service.execute(action, args)) {
      is BrowserOutcome.Ok -> outcome.result
      is BrowserOutcome.Error -> throw CallException(
        if (outcome.code == "TIMEOUT") ErrorCode.TIMEOUT else ErrorCode.FAILED,
        outcome.message,
      )
    }
  }

  private fun exportDiagnostics(): JsonElement {
    val bundle = DiagnosticsExport().build(
      engineVersion = engineVersion,
      protocolVersion = protocolVersion,
      epoch = epoch,
      logs = engineLog?.tail() ?: LogRead(emptyList(), 0),
      audit = auditLog?.entries() ?: AuditRead(emptyList(), 0),
      sessions = sessionRecords?.records() ?: emptyList(),
      storage = storage?.compute() ?: StorageSnapshot(emptyList(), 0, 0),
    )
    return JsonParser.parseString(bundle)
  }

  private fun settingsJsonOf(mirror: EngineMirror): JsonObject = JsonObject().apply {
    addProperty("epoch", mirror.epoch)
    addProperty("protocolVersion", mirror.protocolVersion)
    addProperty("engineVersion", mirror.engineVersion)
    mirror.rootfs?.let { rootfs ->
      add("rootfs", JsonObject().apply {
        addProperty("version", rootfs.version)
        addProperty("schema", rootfs.schema)
        addProperty("path", rootfs.path)
      })
    }
    add("settings", JsonObject().apply {
      addProperty("terminalEnabled", mirror.settings.terminalEnabled)
      addProperty("browserAutomation", mirror.settings.browserAutomation)
      addProperty("maxSessions", mirror.settings.maxSessions)
      addProperty("storageBudgetBytes", mirror.settings.storageBudgetBytes)
    })
    addProperty("updatedAt", mirror.updatedAt)
  }

  private fun settingsJson(): JsonElement = settingsMirror?.let { settingsJsonOf(it.current()) } ?: JsonObject()

  private fun updateSettings(params: JsonObject): JsonElement {
    val mirror = settingsMirror ?: throw CallException(ErrorCode.FAILED, "The settings mirror is not available.")
    val current = mirror.current().settings
    val next = MirroredSettings(
      terminalEnabled = params.boolean("terminalEnabled") ?: current.terminalEnabled,
      browserAutomation = params.boolean("browserAutomation") ?: current.browserAutomation,
      maxSessions = params.int("maxSessions", current.maxSessions),
      storageBudgetBytes = params.long("storageBudgetBytes", current.storageBudgetBytes),
    )
    return settingsJsonOf(mirror.updateSettings(next))
  }

  private fun storageBreakdown(): JsonElement {
    val snapshot = storage?.compute()
    return JsonObject().apply {
      add("areas", JsonArray().apply {
        snapshot?.areas?.forEach { usage ->
          add(JsonObject().apply {
            addProperty("area", usage.area)
            addProperty("bytes", usage.bytes)
          })
        }
      })
      addProperty("reservedBytes", snapshot?.reservedBytes ?: 0L)
      addProperty("budgetBytes", snapshot?.budgetBytes ?: 0L)
    }
  }

  private fun approvalJson(request: ApprovalRequest): JsonObject = JsonObject().apply {
    addProperty("approvalId", request.approvalId)
    addProperty("kind", request.kind.wire)
    addProperty("requestHash", request.requestHash)
    addProperty("summary", request.summary)
    addProperty("state", request.state.name)
    addProperty("createdAt", request.createdAt)
    addProperty("expiresAt", request.expiresAt)
    request.decidedAt?.let { addProperty("decidedAt", it) }
    addProperty("consumed", request.consumed)
  }

  private fun listApprovals(): JsonElement {
    val book = approvalBook
    return JsonObject().apply {
      add("requests", JsonArray().apply { book?.all()?.forEach { add(approvalJson(it)) } })
    }
  }

  private fun requestApproval(params: JsonObject): JsonElement {
    val book = approvalBook ?: throw CallException(ErrorCode.FAILED, "Approvals are not available.")
    val approvalId = params.string("approvalId") ?: throw CallException(ErrorCode.FAILED, "approvalId is required.")
    val kind = ApprovalKind.fromWire(params.string("kind"))
      ?: throw CallException(ErrorCode.FAILED, "Unknown approval kind.")
    val requestHash = params.string("requestHash")
      ?: throw CallException(ErrorCode.FAILED, "requestHash is required.")
    val summary = params.string("summary") ?: ""
    val ttlMs = params.long("ttlMs", ApprovalBook.TTL_MS)
    return when (val outcome = book.request(approvalId, kind, requestHash, summary, ttlMs)) {
      is ApprovalResult.Ok -> approvalJson(outcome.request)
      is ApprovalResult.Error -> throw CallException(approvalCode(outcome.code), outcome.code)
    }
  }

  private fun decideApproval(params: JsonObject): JsonElement {
    val book = approvalBook ?: throw CallException(ErrorCode.FAILED, "Approvals are not available.")
    val approvalId = params.string("approvalId") ?: throw CallException(ErrorCode.FAILED, "approvalId is required.")
    val decision = when (params.string("decision")) {
      "approved" -> ApprovalState.approved
      "denied" -> ApprovalState.denied
      else -> throw CallException(ErrorCode.FAILED, "decision must be approved or denied.")
    }
    val requestHash = params.string("requestHash")
      ?: throw CallException(ErrorCode.FAILED, "requestHash is required.")
    return when (val outcome = book.decide(approvalId, decision, requestHash)) {
      is ApprovalResult.Ok -> approvalJson(outcome.request)
      is ApprovalResult.Error -> throw CallException(approvalCode(outcome.code), outcome.code)
    }
  }

  private fun approvalCode(code: String): ErrorCode = when (code) {
    "NOT_FOUND" -> ErrorCode.NOT_FOUND
    "EXPIRED" -> ErrorCode.APPROVAL_EXPIRED
    "HASH_MISMATCH" -> ErrorCode.INVALIDATED
    "LIMIT" -> ErrorCode.LIMIT_REACHED
    "DUPLICATE" -> ErrorCode.BUSY
    else -> ErrorCode.FAILED
  }

  private fun cancelPack(params: JsonObject): JsonElement {
    val jobId = params.string("jobId") ?: throw CallException(ErrorCode.FAILED, "jobId is required.")
    val cancelled = packWorker?.cancel(jobId) ?: false
    return JsonObject().apply {
      addProperty("jobId", jobId)
      addProperty("cancelled", cancelled)
    }
  }

  /** Emit a notice from outside a Binder call (for example a pack worker). */
  @Synchronized
  fun publishNotice(payload: JsonObject) {
    emit("notice", payload)
  }

  private fun requireApps(): AppSupervisor =
    appSupervisor ?: throw CallException(ErrorCode.FAILED, "App supervisor is not available.")

  private fun appSummaryJson(summary: AppSummary): JsonObject = JsonObject().apply {
    addProperty("appId", summary.appId)
    addProperty("name", summary.name)
    summary.description?.let { addProperty("description", it) }
    addProperty("status", summary.status.name)
    summary.port?.let { addProperty("port", it) }
    summary.url?.let { addProperty("url", it) }
    summary.pid?.let { addProperty("pid", it) }
    addProperty("cwd", summary.cwd)
    addProperty("healthPath", summary.healthPath)
    summary.startedAt?.let { addProperty("startedAt", it) }
    summary.lastActiveAt?.let { addProperty("lastActiveAt", it) }
    summary.exitCode?.let { addProperty("exitCode", it) }
    summary.error?.let { addProperty("error", it) }
    summary.agentId?.let { addProperty("agentId", it) }
  }

  private fun listApps(): JsonElement = JsonObject().apply {
    val apps = requireApps().list()
    add("apps", JsonArray().apply { apps.forEach { add(appSummaryJson(it)) } })
  }

  private fun parseCommandParam(params: JsonObject): List<String>? {
    val el = params.get("command") ?: return null
    return when {
      el.isJsonArray -> el.asJsonArray.map {
        if (!it.isJsonPrimitive || !it.asJsonPrimitive.isString) {
          throw CallException(ErrorCode.FAILED, "command must be an array of strings.")
        }
        it.asString
      }
      el.isJsonPrimitive && el.asJsonPrimitive.isString -> {
        val raw = el.asString.trim()
        if (raw.isEmpty()) null else listOf("/bin/bash", "-lc", raw)
      }
      else -> null
    }
  }

  private fun startApp(params: JsonObject): JsonElement {
    val appId = params.string("appId") ?: params.string("app_id")
      ?: throw CallException(ErrorCode.FAILED, "appId is required.")
    val outcome = requireApps().start(
      appId = appId,
      overrideName = params.string("name"),
      overrideDescription = params.string("description"),
      overrideCommand = parseCommandParam(params),
      overrideCwd = params.string("cwd"),
      overrideHealthPath = params.string("healthPath") ?: params.string("health_path"),
      agentId = params.string("agentId"),
      startupTimeoutMs = params.long("timeoutMs", params.long("timeout_ms", AppSupervisor.DEFAULT_STARTUP_TIMEOUT_MS)),
    )
    return when (outcome) {
      is AppStartOutcome.Ok -> {
        audit("app.start", "Started app $appId on port ${outcome.summary.port}", appId)
        appSummaryJson(outcome.summary).apply {
          addProperty("alreadyRunning", outcome.alreadyRunning)
          if (outcome.logs.isNotEmpty()) addProperty("logs", outcome.logs)
        }
      }
      is AppStartOutcome.Error -> {
        val code = when (outcome.code) {
          "NOT_FOUND" -> ErrorCode.NOT_FOUND
          "TIMEOUT" -> ErrorCode.TIMEOUT
          else -> ErrorCode.FAILED
        }
        val detail = if (outcome.logs.isNotBlank()) {
          "${outcome.message}\nStartup logs:\n${outcome.logs.takeLast(3000)}"
        } else {
          outcome.message
        }
        throw CallException(code, detail)
      }
    }
  }

  private fun stopApp(params: JsonObject): JsonElement {
    val appId = params.string("appId") ?: params.string("app_id")
      ?: throw CallException(ErrorCode.FAILED, "appId is required.")
    val summary = requireApps().stop(appId)
      ?: throw CallException(ErrorCode.NOT_FOUND, "App \"$appId\" not found.")
    audit("app.stop", "Stopped app $appId", appId)
    return appSummaryJson(summary)
  }

  private fun restartApp(params: JsonObject): JsonElement {
    val appId = params.string("appId") ?: params.string("app_id")
      ?: throw CallException(ErrorCode.FAILED, "appId is required.")
    val apps = requireApps()
    apps.stop(appId)
    return startApp(params)
  }

  private fun appStatus(params: JsonObject): JsonElement {
    val appId = params.string("appId") ?: params.string("app_id")
      ?: throw CallException(ErrorCode.FAILED, "appId is required.")
    val summary = requireApps().status(appId)
      ?: throw CallException(ErrorCode.NOT_FOUND, "App \"$appId\" not found.")
    return appSummaryJson(summary)
  }

  private fun appLogs(params: JsonObject): JsonElement {
    val appId = params.string("appId") ?: params.string("app_id")
      ?: throw CallException(ErrorCode.FAILED, "appId is required.")
    val tail = params.int("tailLines", params.int("tail_lines", 100))
    val result: AppLogsResult = requireApps().logs(appId, tail)
      ?: throw CallException(ErrorCode.NOT_FOUND, "App \"$appId\" not found.")
    return JsonObject().apply {
      addProperty("appId", result.appId)
      addProperty("status", result.status.name)
      add("lines", JsonArray().apply { result.lines.forEach { add(it) } })
      addProperty("text", result.text)
    }
  }

  private fun touchApp(params: JsonObject): JsonElement {
    val appId = params.string("appId") ?: params.string("app_id")
      ?: throw CallException(ErrorCode.FAILED, "appId is required.")
    val summary = requireApps().touch(appId)
      ?: throw CallException(ErrorCode.NOT_FOUND, "App \"$appId\" not found.")
    return appSummaryJson(summary)
  }

  private fun deleteApp(params: JsonObject): JsonElement {
    val appId = params.string("appId") ?: params.string("app_id")
      ?: throw CallException(ErrorCode.FAILED, "appId is required.")
    val deleted = requireApps().delete(appId)
    if (deleted) audit("app.delete", "Deleted app $appId", appId)
    return JsonObject().apply {
      addProperty("appId", appId)
      addProperty("deleted", deleted)
    }
  }
}

private fun JsonObject.string(name: String): String? =
  get(name)?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isString }?.asString

private fun JsonObject.long(name: String, fallback: Long): Long =
  get(name)?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isNumber }?.asLong ?: fallback

private fun JsonObject.int(name: String, fallback: Int): Int = long(name, fallback.toLong()).toInt()

private fun JsonObject.boolean(name: String): Boolean? =
  get(name)?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isBoolean }?.asBoolean
