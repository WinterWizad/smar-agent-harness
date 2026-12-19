package com.smar.harness.linux.session

import com.google.gson.JsonArray
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.smar.harness.linux.contract.Limits

/**
 * Persisted view of a session. `running` means the engine believed it was live
 * at the last write; after a restart every `running` record becomes
 * `interrupted`. `closed` means the session ended (exit, kill or close).
 */
enum class SessionRecordState { running, interrupted, closed }

data class SessionRecord(
  val sessionId: String,
  val ownerAgentId: String?,
  val mode: SessionMode,
  val cwd: String,
  val label: String?,
  val state: SessionRecordState,
  val exitCode: Int?,
  val cursor: Long,
  val leaseAgentId: String?,
  val leaseRenewedAt: Long,
  val createdAt: Long,
  val updatedAt: Long,
  /** Why the session ended or was interrupted; shown when it is recovered. */
  val error: String? = null,
)

interface SessionRecordStore {
  fun read(): String?
  fun write(text: String)
}

data class SessionRecoveryReport(val interrupted: List<SessionRecord>, val dropped: Int)

/**
 * Durable session ownership/lease records (state/sessions.json).
 *
 * The file is the recovery aid for a crashed engine, not the live session
 * table: after a restart the PTYs are gone, so [recover] marks every `running`
 * record `interrupted`, clears its lease, and keeps the record (and its log)
 * instead of pretending the session still runs. Records are bounded, and ended
 * records are pruned after the log retention window.
 */
class SessionRecords(
  private val store: SessionRecordStore,
  private val now: () -> Long = { System.currentTimeMillis() },
  private val maxRecords: Int = MAX_RECORDS,
  private val retentionMs: Long = Limits.SESSION_LOG_RETENTION_MS,
) {
  var discarded: Int = 0
    private set
  private val records = load()

  @Synchronized
  fun records(): List<SessionRecord> = records.values.toList()

  @Synchronized
  fun record(sessionId: String): SessionRecord? = records[sessionId]

  /**
   * Removes one record after the user reviewed it. A `running` record is never
   * removed: it may belong to a live process in this engine.
   */
  @Synchronized
  fun remove(sessionId: String): Boolean {
    val record = records[sessionId] ?: return false
    if (record.state == SessionRecordState.running) return false
    records.remove(sessionId)
    save()
    return true
  }

  /** The next free `sN`, so a restart never overwrites an interrupted record. */
  @Synchronized
  fun allocateId(): String {
    val highest = records.keys.mapNotNull { ID.find(it)?.groupValues?.get(1)?.toIntOrNull() }.maxOrNull() ?: 0
    return "s${highest + 1}"
  }

  @Synchronized
  fun upsert(record: SessionRecord): SessionRecord {
    require(SAFE_ID.matches(record.sessionId)) { "Unsafe session id." }
    val existing = records[record.sessionId]
    val next = record.copy(
      createdAt = existing?.createdAt ?: record.createdAt.takeIf { it > 0 } ?: now(),
      updatedAt = now(),
    )
    records[record.sessionId] = next
    trim()
    save()
    return next
  }

  /** Marks live sessions interrupted and prunes old records; persists the result. */
  @Synchronized
  fun recover(): SessionRecoveryReport {
    val at = now()
    val interrupted = mutableListOf<SessionRecord>()
    for (id in records.keys.toList()) {
      val record = records.getValue(id)
      if (record.state != SessionRecordState.running) continue
      val next = record.copy(
        state = SessionRecordState.interrupted,
        leaseAgentId = null,
        leaseRenewedAt = 0,
        updatedAt = at,
        error = record.error ?: "The engine restarted while this session was running.",
      )
      records[id] = next
      interrupted.add(next)
    }
    val dropped = prune(at)
    save()
    return SessionRecoveryReport(interrupted, dropped)
  }

  private fun prune(at: Long): Int {
    val before = records.size
    for (id in records.keys.toList()) {
      val record = records.getValue(id)
      if (record.state == SessionRecordState.running) continue
      if (at - record.updatedAt > retentionMs) records.remove(id)
    }
    return before - records.size
  }

  private fun trim() {
    while (records.size > maxRecords) {
      val victim = records.values.filter { it.state == SessionRecordState.closed }.minByOrNull { it.updatedAt }?.sessionId
        ?: records.values.filter { it.state == SessionRecordState.interrupted }.minByOrNull { it.updatedAt }?.sessionId
        ?: records.values.minByOrNull { it.updatedAt }?.sessionId
        ?: break
      records.remove(victim)
    }
  }

  private fun load(): MutableMap<String, SessionRecord> {
    val loaded = linkedMapOf<String, SessionRecord>()
    val text = try {
      store.read()
    } catch (_: Exception) {
      null
    }
    if (text.isNullOrBlank()) return loaded
    var skipped = 0
    try {
      val root = JsonParser.parseString(text)
      if (!root.isJsonObject || root.asJsonObject.get("version")?.asInt != VERSION) {
        discarded = 1
        return loaded
      }
      val list = root.asJsonObject.getAsJsonArray("records") ?: return loaded
      for (element in list) {
        val item = element.takeIf { it.isJsonObject }?.asJsonObject ?: run { skipped += 1; continue }
        val sessionId = item.string("sessionId")
        val mode = item.string("mode")?.let { name -> SessionMode.entries.firstOrNull { it.name == name } }
        val state = item.string("state")?.let { name -> SessionRecordState.entries.firstOrNull { it.name == name } }
        val cursor = item.long("cursor")
        val createdAt = item.long("createdAt")
        if (sessionId == null || !SAFE_ID.matches(sessionId) || mode == null || state == null ||
          cursor == null || cursor < 0 || createdAt == null || createdAt <= 0
        ) {
          skipped += 1
          continue
        }
        loaded[sessionId] = SessionRecord(
          sessionId = sessionId,
          ownerAgentId = item.string("ownerAgentId"),
          mode = mode,
          cwd = item.string("cwd") ?: "/home/smar",
          label = item.string("label"),
          state = state,
          exitCode = item.get("exitCode")?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isNumber }?.asInt,
          cursor = cursor,
          leaseAgentId = item.string("leaseAgentId"),
          leaseRenewedAt = item.long("leaseRenewedAt") ?: 0,
          createdAt = createdAt,
          updatedAt = item.long("updatedAt") ?: createdAt,
          error = item.string("error")?.take(200),
        )
      }
    } catch (_: Exception) {
      discarded = 1
      return linkedMapOf()
    }
    discarded = skipped
    return loaded
  }

  private fun save() {
    val root = JsonObject().apply {
      addProperty("version", VERSION)
      add("records", JsonArray().apply {
        records.values.forEach { record ->
          add(JsonObject().apply {
            addProperty("sessionId", record.sessionId)
            addProperty("ownerAgentId", record.ownerAgentId)
            addProperty("mode", record.mode.name)
            addProperty("cwd", record.cwd)
            addProperty("label", record.label)
            addProperty("state", record.state.name)
            addProperty("exitCode", record.exitCode)
            addProperty("cursor", record.cursor)
            addProperty("leaseAgentId", record.leaseAgentId)
            addProperty("leaseRenewedAt", record.leaseRenewedAt)
            addProperty("createdAt", record.createdAt)
            addProperty("updatedAt", record.updatedAt)
            record.error?.let { addProperty("error", it) }
          })
        }
      })
    }
    store.write(root.toString())
  }

  companion object {
    const val VERSION = 1
    const val MAX_RECORDS = 128
    private val SAFE_ID = Regex("^[A-Za-z0-9._-]{1,128}$")
    private val ID = Regex("^s(\\d+)$")
  }
}

private fun JsonObject.string(name: String): String? =
  get(name)?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isString }?.asString

private fun JsonObject.long(name: String): Long? =
  get(name)?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isNumber }?.asLong
