package com.smar.harness.linux.logging

import com.smar.harness.linux.audit.AuditRedaction
import com.smar.harness.linux.contract.Limits
import com.google.gson.JsonObject
import com.google.gson.JsonParser

enum class LogLevel { debug, info, warn, error }

data class LogLine(val at: Long, val level: String, val tag: String, val message: String)

data class LogRead(val lines: List<LogLine>, val discarded: Int)

sealed class LogAppendResult {
  data class Ok(val bytes: Int) : LogAppendResult()
  data class Error(val code: String) : LogAppendResult()
}

/** Rotated segments, 0 = newest. */
interface LogStore {
  fun read(segment: Int): String?
  fun write(segment: Int, text: String)
  fun remove(segment: Int)
}

/**
 * Engine log across [maxSegments] rotated files, each capped at [maxBytes].
 *
 * Messages are redacted before they are written, single lines are shortened to
 * fit the cap, and the oldest segment is dropped on rotation. Reads scan
 * newest-first and count malformed lines.
 */
class EngineLog(
  private val store: LogStore,
  private val now: () -> Long = { System.currentTimeMillis() },
  maxBytes: Long = Limits.ENGINE_LOG_MAX_BYTES,
  maxSegments: Int = Limits.ENGINE_LOG_FILES,
  private val redact: (String) -> String = AuditRedaction::redactSecrets,
) {
  private val maxBytes: Long = if (maxBytes > 0) maxBytes else 1
  private val maxSegments: Int = if (maxSegments > 0) maxSegments else 1
  private val tagShape = Regex("^[A-Za-z][A-Za-z0-9._-]{0,63}$")

  @Synchronized
  fun append(level: LogLevel, tag: String?, message: String?): LogAppendResult {
    val cleanTag = tag?.trim().orEmpty()
    if (!tagShape.matches(cleanTag)) return LogAppendResult.Error("INVALID")
    val at = now()
    val redacted = redact(message ?: "")
      .replace(Regex("\\s+"), " ")
      .trim()
      .take(MAX_MESSAGE)
      .ifEmpty { "(none)" }

    fun line(value: String): String = JsonObject().apply {
      addProperty("at", at)
      addProperty("level", level.name)
      addProperty("tag", cleanTag)
      addProperty("message", value)
    }.toString() + "\n"

    var encoded = line(redacted)
    if (encoded.toByteArray(Charsets.UTF_8).size > maxBytes) {
      // Keep the cap: shorten the message instead of exceeding it. The
      // ellipsis itself is multi-byte, so shrink until the encoded line fits.
      var cut = redacted.length
      while (true) {
        encoded = line(if (cut == redacted.length) redacted else redacted.take(cut) + "…")
        val size = encoded.toByteArray(Charsets.UTF_8).size
        if (size <= maxBytes) break
        if (cut == 0) return LogAppendResult.Error("INVALID")
        cut = maxOf(0, cut - maxOf(1, size - maxBytes.toInt()))
      }
    }

    val current = store.read(0) ?: ""
    if (current.toByteArray(Charsets.UTF_8).size + encoded.toByteArray(Charsets.UTF_8).size > maxBytes) rotate()
    val existing = store.read(0) ?: ""
    store.write(0, existing + encoded)
    return LogAppendResult.Ok(encoded.toByteArray(Charsets.UTF_8).size)
  }

  /** Newest lines first, at most [limit]. */
  @Synchronized
  fun tail(limit: Int = 200): LogRead {
    val cap = limit.coerceIn(1, 1_000)
    val lines = mutableListOf<LogLine>()
    var discarded = 0
    for (segment in 0 until maxSegments) {
      if (lines.size >= cap) break
      val text = store.read(segment) ?: continue
      val entries = text.split("\n").filter { it.isNotEmpty() }
      for (index in entries.indices.reversed()) {
        if (lines.size >= cap) break
        val line = parse(entries[index])
        if (line == null) discarded += 1 else lines.add(line)
      }
    }
    return LogRead(lines, discarded)
  }

  @Synchronized
  fun segments(): Int = (0 until maxSegments).count { store.read(it) != null }

  private fun parse(line: String): LogLine? {
    val raw = try {
      JsonParser.parseString(line)
    } catch (_: Exception) {
      return null
    }
    if (!raw.isJsonObject) return null
    val item = raw.asJsonObject
    val at = item.get("at")?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isNumber }?.asLong ?: return null
    if (at <= 0) return null
    val level = item.get("level")?.takeIf { it.isJsonPrimitive }?.asString
      ?.takeIf { name -> LogLevel.entries.any { it.name == name } } ?: return null
    val tag = item.get("tag")?.takeIf { it.isJsonPrimitive }?.asString?.takeIf { tagShape.matches(it) } ?: return null
    val message = item.get("message")?.takeIf { it.isJsonPrimitive }?.asString?.take(MAX_MESSAGE) ?: return null
    return LogLine(at, level, tag, message)
  }

  private fun rotate() {
    store.remove(maxSegments - 1)
    for (segment in maxSegments - 2 downTo 0) {
      val text = store.read(segment) ?: continue
      store.write(segment + 1, text)
    }
    store.write(0, "")
  }

  private companion object {
    const val MAX_MESSAGE = 2_000
  }
}
