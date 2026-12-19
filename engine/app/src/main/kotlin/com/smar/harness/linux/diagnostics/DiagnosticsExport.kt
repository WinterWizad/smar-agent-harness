package com.smar.harness.linux.diagnostics

import com.google.gson.GsonBuilder
import com.google.gson.JsonArray
import com.google.gson.JsonObject
import com.smar.harness.linux.audit.AuditRead
import com.smar.harness.linux.audit.AuditRedaction
import com.smar.harness.linux.logging.LogRead
import com.smar.harness.linux.session.SessionRecord
import com.smar.harness.linux.storage.StorageSnapshot

/**
 * Redacted diagnostics bundle for a support report: engine identity, the log
 * tail, recent audit entries, session records and the storage snapshot.
 *
 * Every free-text field passes through the same redaction as the audit log
 * (defence in depth: the sources already redact), is single-lined and capped,
 * and each collection is bounded. The result is pretty-printed JSON.
 */
class DiagnosticsExport(
  private val redact: (String) -> String = AuditRedaction::redactSecrets,
  private val now: () -> Long = { System.currentTimeMillis() },
) {
  fun build(
    engineVersion: String,
    protocolVersion: Int,
    epoch: String,
    logs: LogRead,
    audit: AuditRead,
    sessions: List<SessionRecord>,
    storage: StorageSnapshot,
  ): String {
    val root = JsonObject().apply {
      addProperty("kind", KIND)
      addProperty("version", VERSION)
      addProperty("generatedAt", now())
      add("engine", JsonObject().apply {
        addProperty("version", text(engineVersion, 128))
        addProperty("protocolVersion", maxOf(0, protocolVersion))
        addProperty("epoch", text(epoch, 128))
      })
      add("logs", JsonObject().apply {
        addProperty("discarded", maxOf(0, logs.discarded))
        add("lines", JsonArray().apply {
          logs.lines.take(MAX_LOG_LINES).forEach { line ->
            add(JsonObject().apply {
              addProperty("at", line.at)
              addProperty("level", line.level)
              addProperty("tag", line.tag)
              addProperty("message", text(line.message, MAX_TEXT))
            })
          }
        })
      })
      add("audit", JsonObject().apply {
        addProperty("discarded", maxOf(0, audit.discarded))
        add("entries", JsonArray().apply {
          audit.entries.take(MAX_AUDIT_ENTRIES).forEach { entry ->
            add(JsonObject().apply {
              addProperty("at", entry.at)
              addProperty("actor", entry.actor)
              addProperty("action", entry.action)
              addProperty("summary", text(entry.summary, MAX_TEXT))
              entry.correlationId?.let { addProperty("correlationId", text(it, 128)) }
            })
          }
        })
      })
      add("sessions", JsonArray().apply {
        sessions.take(MAX_SESSIONS).forEach { record ->
          add(JsonObject().apply {
            addProperty("sessionId", record.sessionId)
            record.ownerAgentId?.let { addProperty("ownerAgentId", text(it, 128)) }
            addProperty("mode", record.mode.name)
            addProperty("state", record.state.name)
            record.exitCode?.let { addProperty("exitCode", it) }
            addProperty("cursor", record.cursor)
            record.leaseAgentId?.let { addProperty("leaseAgentId", text(it, 128)) }
            addProperty("cwd", text(record.cwd, 512))
            record.label?.let { addProperty("label", text(it, 200)) }
            addProperty("updatedAt", record.updatedAt)
          })
        }
      })
      add("storage", JsonObject().apply {
        add("areas", JsonArray().apply {
          storage.areas.take(MAX_AREAS).forEach { usage ->
            add(JsonObject().apply {
              addProperty("area", usage.area.take(32))
              addProperty("bytes", maxOf(0, usage.bytes))
            })
          }
        })
        addProperty("reservedBytes", maxOf(0, storage.reservedBytes))
        addProperty("budgetBytes", maxOf(0, storage.budgetBytes))
        addProperty("totalBytes", maxOf(0, storage.totalBytes))
      })
    }
    return GsonBuilder().setPrettyPrinting().create().toJson(root)
  }

  private fun text(value: String?, max: Int): String =
    redact(value ?: "")
      .replace(Regex("[\\u0000-\\u001f\\u007f]+"), " ")
      .replace(Regex("\\s+"), " ")
      .trim()
      .take(max)

  companion object {
    const val KIND = "smar-engine-diagnostics"
    const val VERSION = 1
    const val MAX_LOG_LINES = 200
    const val MAX_AUDIT_ENTRIES = 100
    const val MAX_SESSIONS = 128
    const val MAX_AREAS = 16
    const val MAX_TEXT = 2_000
  }
}
