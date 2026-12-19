package com.smar.harness.linux.session

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.smar.harness.linux.contract.Limits
import com.smar.harness.linux.contract.LogChunk
import com.smar.harness.linux.contract.StreamKind
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.nio.file.StandardOpenOption

/**
 * Durable per-session output: one JSON-lines file per session under
 * `logs/sessions/`, so a session's output survives an engine restart even
 * though its PTY does not.
 *
 * Each line is one [LogChunk] (seq, stream, text). Files are capped per session
 * by dropping the oldest lines, and expired logs are pruned after the log
 * retention window. Only regular files with safe session ids are touched.
 */
class SessionLogStore(
  private val root: Path,
  private val maxBytesPerSession: Long = Limits.SESSION_LOG_MAX_BYTES,
  private val retentionMs: Long = Limits.SESSION_LOG_RETENTION_MS,
  private val now: () -> Long = { System.currentTimeMillis() },
) {
  private val cap: Long = if (maxBytesPerSession > 0) maxBytesPerSession else 1

  fun append(sessionId: String, chunk: LogChunk): Boolean {
    val file = fileFor(sessionId) ?: return false
    val line = JsonObject().apply {
      addProperty("seq", chunk.seq)
      addProperty("stream", chunk.stream.name)
      addProperty("text", chunk.text)
    }.toString() + "\n"
    val bytes = line.toByteArray(Charsets.UTF_8)
    try {
      Files.createDirectories(root)
      if (Files.isRegularFile(file) && Files.size(file) + bytes.size > cap) {
        compact(file, cap - bytes.size)
      }
      Files.write(file, bytes, StandardOpenOption.CREATE, StandardOpenOption.APPEND)
      return true
    } catch (_: Exception) {
      return false
    }
  }

  /** Parsed chunks, oldest first; malformed lines are skipped. */
  fun read(sessionId: String, maxChunks: Int = 10_000): List<LogChunk> {
    val file = fileFor(sessionId) ?: return emptyList()
    if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)) return emptyList()
    val chunks = mutableListOf<LogChunk>()
    try {
      Files.newBufferedReader(file, Charsets.UTF_8).use { reader ->
        while (chunks.size < maxChunks) {
          val line = reader.readLine() ?: break
          val item = try {
            JsonParser.parseString(line).takeIf { it.isJsonObject }?.asJsonObject
          } catch (_: Exception) {
            null
          } ?: continue
          val seq = item.get("seq")?.takeIf { it.isJsonPrimitive }?.asLong ?: continue
          val stream = item.get("stream")?.takeIf { it.isJsonPrimitive }?.asString
            ?.let { name -> StreamKind.entries.firstOrNull { it.name == name } } ?: continue
          val text = item.get("text")?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isString }?.asString ?: continue
          chunks.add(LogChunk(seq, stream, text, text.toByteArray(Charsets.UTF_8).size))
        }
      }
    } catch (_: Exception) {
      return chunks
    }
    return chunks
  }

  fun bytes(sessionId: String): Long {
    val file = fileFor(sessionId) ?: return 0L
    return try {
      if (Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)) Files.size(file) else 0L
    } catch (_: Exception) {
      0L
    }
  }

  /** Deletes one session's log (after its record was dismissed). */
  fun delete(sessionId: String): Boolean {
    val file = fileFor(sessionId) ?: return false
    return try {
      Files.deleteIfExists(file)
    } catch (_: Exception) {
      false
    }
  }

  /** Deletes logs past retention; returns how many files were removed. */
  fun prune(): Int {
    if (!Files.isDirectory(root, LinkOption.NOFOLLOW_LINKS)) return 0
    var removed = 0
    val at = now()
    try {
      Files.newDirectoryStream(root, "*.log").use { stream ->
        for (file in stream) {
          if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)) continue
          val modified = try {
            Files.getLastModifiedTime(file, LinkOption.NOFOLLOW_LINKS).toMillis()
          } catch (_: Exception) {
            continue
          }
          if (at - modified > retentionMs && Files.deleteIfExists(file)) removed += 1
        }
      }
    } catch (_: Exception) {
      return removed
    }
    return removed
  }

  /** Keeps the newest lines that fit in [keepBytes]. */
  private fun compact(file: Path, keepBytes: Long) {
    val lines = Files.readAllLines(file, Charsets.UTF_8)
    var total = 0L
    val kept = ArrayDeque<String>()
    for (line in lines.asReversed()) {
      val size = line.toByteArray(Charsets.UTF_8).size + 1L
      if (total + size > keepBytes && kept.isNotEmpty()) break
      total += size
      kept.addFirst(line)
    }
    val text = if (kept.isEmpty()) "" else kept.joinToString("\n", postfix = "\n")
    val temp = file.resolveSibling(file.fileName.toString() + ".tmp")
    Files.write(temp, text.toByteArray(Charsets.UTF_8))
    try {
      Files.move(temp, file, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)
    } catch (_: AtomicMoveNotSupportedException) {
      Files.move(temp, file, StandardCopyOption.REPLACE_EXISTING)
    }
  }

  private fun fileFor(sessionId: String): Path? {
    if (!SAFE_ID.matches(sessionId)) return null
    return root.resolve("$sessionId.log").normalize().takeIf { it.parent == root.normalize() }
  }

  companion object {
    private val SAFE_ID = Regex("^[A-Za-z0-9._-]{1,128}$")
  }
}
