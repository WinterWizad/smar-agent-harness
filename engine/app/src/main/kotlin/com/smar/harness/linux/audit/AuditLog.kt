package com.smar.harness.linux.audit

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.smar.harness.linux.contract.Limits

/**
 * Mirror of mobile/src/services/terminal/auditLog.ts.
 *
 * Append-only JSON lines across rotated segments (0 = newest). Each segment is
 * capped, the oldest segment is dropped when rotating, summaries pass through a
 * redaction hook before they are written, and reads scan newest-first while
 * counting malformed lines. Every append is serialized.
 */
data class AuditEntry(
  val at: Long,
  val actor: String,
  val action: String,
  val summary: String,
  val correlationId: String? = null,
)

interface AuditStore {
  fun read(segment: Int): String?
  fun write(segment: Int, text: String)
  fun remove(segment: Int)
}

sealed class AppendResult {
  data class Ok(val bytes: Int) : AppendResult()
  data class Error(val code: String) : AppendResult()
}

data class AuditRead(val entries: List<AuditEntry>, val discarded: Int)

object AuditRedaction {
  private val BEARER = Regex("(?i)\\b(Bearer)\\s+[A-Za-z0-9._~+/-]+=*")
  private val ASSIGNED = Regex("(?i)\\b(password|passwd|pwd|token|secret|api[-_]?key)\\s*[:=]\\s*\\S+")
  private val KEYED = Regex("(?i)\\b(sk|pk|api|key|token|secret|password|passwd|pwd)[-_]?[A-Za-z0-9]{12,}\\b")
  private val HEX = Regex("\\b[A-Fa-f0-9]{32,}\\b")
  private val QUERY = Regex("(?i)([?&](?:token|key|secret|password)=)[^&\\s]+")

  /**
   * Best-effort secret removal (same patterns as the TypeScript side). It can
   * miss a secret; never log one on purpose.
   */
  fun redactSecrets(text: String): String = text
    .replace(BEARER, "$1 [redacted]")
    .replace(ASSIGNED, "$1=[redacted]")
    .replace(KEYED, "[redacted]")
    .replace(HEX, "[redacted]")
    .replace(QUERY, "$1[redacted]")
}

class AuditLog(
  private val store: AuditStore,
  private val now: () -> Long = { System.currentTimeMillis() },
  maxBytes: Long = Limits.AUDIT_LOG_MAX_BYTES,
  maxSegments: Int = Limits.AUDIT_LOG_FILES,
  private val redact: (String) -> String = AuditRedaction::redactSecrets,
) {
  private val maxBytes: Long = if (maxBytes > 0) maxBytes else 1
  private val maxSegments: Int = if (maxSegments > 0) maxSegments else 1
  private val actionShape = Regex("^[a-z][a-z0-9.-]{0,63}$")
  private val correlationShape = Regex("^[A-Za-z0-9._:-]{1,128}$")

  private fun clean(value: String?, max: Int): String? {
    val text = value?.trim().orEmpty()
    if (text.isEmpty() || text.length > max) return null
    if (text.any { it.code < 0x20 || it.code == 0x7f }) return null
    return text
  }

  @Synchronized
  fun append(actor: String?, action: String?, summary: String?, correlationId: String? = null): AppendResult {
    val cleanActor = clean(actor, 80) ?: return AppendResult.Error("INVALID")
    val cleanAction = action?.trim().orEmpty()
    if (!actionShape.matches(cleanAction)) return AppendResult.Error("INVALID")
    val cleanCorrelation = if (correlationId == null) {
      null
    } else {
      correlationId.trim().takeIf { correlationShape.matches(it) } ?: return AppendResult.Error("INVALID")
    }
    val at = now()
    val redacted = redact(summary ?: "")
      .replace(Regex("\\s+"), " ")
      .trim()
      .take(1000)
      .ifEmpty { "(no summary)" }

    fun line(value: String): String = JsonObject().apply {
      addProperty("at", at)
      addProperty("actor", cleanActor)
      addProperty("action", cleanAction)
      addProperty("summary", value)
      cleanCorrelation?.let { addProperty("correlationId", it) }
    }.toString() + "\n"

    var encoded = line(redacted)
    if (encoded.toByteArray(Charsets.UTF_8).size > maxBytes) {
      // Keep the cap: shorten the summary instead of exceeding it.
      val overhead = encoded.toByteArray(Charsets.UTF_8).size - redacted.toByteArray(Charsets.UTF_8).size
      val room = maxOf(0, maxBytes.toInt() - overhead - 2)
      encoded = line(redacted.take(room) + "…")
      if (encoded.toByteArray(Charsets.UTF_8).size > maxBytes) return AppendResult.Error("INVALID")
    }

    val current = store.read(0) ?: ""
    if (current.toByteArray(Charsets.UTF_8).size + encoded.toByteArray(Charsets.UTF_8).size > maxBytes) rotate()
    val existing = store.read(0) ?: ""
    store.write(0, existing + encoded)
    return AppendResult.Ok(encoded.toByteArray(Charsets.UTF_8).size)
  }

  /** Newest entries first, at most [limit], scanning the newest segments. */
  @Synchronized
  fun entries(limit: Int = 100): AuditRead {
    val cap = limit.coerceIn(1, 1000)
    val entries = mutableListOf<AuditEntry>()
    var discarded = 0
    for (segment in 0 until maxSegments) {
      if (entries.size >= cap) break
      val text = store.read(segment) ?: continue
      val lines = text.split("\n").filter { it.isNotEmpty() }
      for (index in lines.indices.reversed()) {
        if (entries.size >= cap) break
        val entry = parseEntry(lines[index])
        if (entry == null) discarded += 1 else entries.add(entry)
      }
    }
    return AuditRead(entries, discarded)
  }

  @Synchronized
  fun segments(): Int = (0 until maxSegments).count { store.read(it) != null }

  private fun parseEntry(line: String): AuditEntry? {
    val raw = try {
      JsonParser.parseString(line)
    } catch (_: Exception) {
      return null
    }
    if (!raw.isJsonObject) return null
    val item = raw.asJsonObject
    val at = item.get("at")?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isNumber }?.asLong ?: return null
    if (at <= 0) return null
    val actor = clean(item.get("actor")?.takeIf { it.isJsonPrimitive }?.asString, 80) ?: return null
    val action = clean(item.get("action")?.takeIf { it.isJsonPrimitive }?.asString, 64) ?: return null
    val summary = clean(item.get("summary")?.takeIf { it.isJsonPrimitive }?.asString, 2000) ?: return null
    val correlation = if (item.has("correlationId")) {
      val value = item.get("correlationId").takeIf { it.isJsonPrimitive }?.asString?.trim()
      if (value == null || !correlationShape.matches(value)) return null
      value
    } else {
      null
    }
    return AuditEntry(at, actor, action, summary, correlation)
  }

  private fun rotate() {
    store.remove(maxSegments - 1)
    for (segment in maxSegments - 2 downTo 0) {
      val text = store.read(segment) ?: continue
      store.write(segment + 1, text)
    }
    store.write(0, "")
  }
}
