package com.smar.harness.linux.contract

/**
 * Mirror of mobile/src/services/terminal/sessionLog.ts.
 *
 * Append-only per-session output with contiguous sequence numbers, bounded
 * retention (oldest chunks dropped and counted), per-reader cursors, and an
 * explicit gap marker when a cursor is older than what is retained. The
 * delivery window bounds unacknowledged bytes between the engine and a slow
 * consumer while keeping the newest data.
 */
enum class StreamKind { stdout, stderr }

data class LogChunk(val seq: Long, val stream: StreamKind, val text: String, val bytes: Int)

data class ReadPage(
  val sessionId: String,
  val chunks: List<LogChunk>,
  val next: Long,
  val truncatedBefore: Long?,
  val dropped: Long,
  val status: String,
)

class SeqLog(
  val sessionId: String,
  maxBytes: Long,
  private val maxChunks: Int = Int.MAX_VALUE,
) {
  private val maxBytes: Long = if (maxBytes > 0) maxBytes else 1
  private val chunks = ArrayDeque<LogChunk>()
  private var seq = 0L
  private var total = 0L
  private var droppedCount = 0L
  private var droppedByteCount = 0L

  /** A single chunk larger than the cap is kept: never lose the newest output. */
  @Synchronized
  fun append(stream: StreamKind, text: String): LogChunk {
    val chunk = LogChunk(seq + 1, stream, text, text.toByteArray(Charsets.UTF_8).size)
    seq = chunk.seq
    chunks.addLast(chunk)
    total += chunk.bytes
    while (chunks.size > 1 && (total > maxBytes || chunks.size > maxChunks)) {
      val removed = chunks.removeFirst()
      total -= removed.bytes
      droppedCount += 1
      droppedByteCount += removed.bytes
    }
    return chunk
  }

  @Synchronized
  fun oldestSeq(): Long? = chunks.firstOrNull()?.seq

  @Synchronized
  fun newestSeq(): Long = seq

  @Synchronized
  fun size(): Int = chunks.size

  @Synchronized
  fun totalBytes(): Long = total

  @Synchronized
  fun droppedChunks(): Long = droppedCount

  @Synchronized
  fun droppedBytes(): Long = droppedByteCount

  /** Read from `cursor` (the next seq wanted) without moving anyone else's. */
  @Synchronized
  fun read(cursor: Long, maxChunks: Int = 100): ReadPage {
    val from = maxOf(1L, cursor)
    val count = if (maxChunks > 0) maxChunks else 100
    val oldest = oldestSeq()
    var start = from
    var truncatedBefore: Long? = null
    var dropped = 0L
    if (oldest != null && from < oldest) {
      truncatedBefore = oldest
      dropped = oldest - from
      start = oldest
    }
    val base = oldest ?: (seq + 1)
    val begin = maxOf(0L, start - base).toInt()
    val page = chunks.drop(begin).take(count)
    val next = if (page.isNotEmpty()) page.last().seq + 1 else maxOf(start, seq + 1)
    return ReadPage(sessionId, page, next, truncatedBefore, dropped, if (truncatedBefore != null) "gap" else "ok")
  }
}

data class OfferResult(val queued: Long, val dropped: Long)

class DeliveryWindow(capacityBytes: Long) {
  private val capacity: Long = if (capacityBytes > 0) capacityBytes else 1
  private var pendingBytes = 0L
  private var droppedBytes = 0L

  fun capacity(): Long = capacity

  @Synchronized
  fun pending(): Long = pendingBytes

  @Synchronized
  fun dropped(): Long = droppedBytes

  @Synchronized
  fun offer(bytes: Long): OfferResult {
    val incoming = maxOf(0L, bytes)
    if (incoming == 0L) return OfferResult(0, 0)
    val keep = minOf(incoming, capacity)
    val discard = maxOf(0L, pendingBytes + keep - capacity)
    pendingBytes -= discard
    pendingBytes += keep
    val notKept = incoming - keep
    droppedBytes += discard + notKept
    return OfferResult(keep, discard + notKept)
  }

  @Synchronized
  fun ack(bytes: Long) {
    pendingBytes = maxOf(0L, pendingBytes - maxOf(0L, bytes))
  }
}
