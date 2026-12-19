package com.smar.harness.linux.bridge

import com.google.gson.JsonArray
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.Path
import java.nio.file.StandardCopyOption

/** Lifecycle of one bridge batch. Only the last four are terminal. */
enum class BatchState {
  STAGING,
  STAGED,
  IMPORTING,
  ACKED,
  EXPIRED,
  FAILED;

  val terminal: Boolean get() = this == ACKED || this == EXPIRED || this == FAILED
}

data class BatchRecord(
  val batchId: String,
  val direction: String,
  val bytes: Long,
  val createdAt: Long,
  val updatedAt: Long,
  val state: BatchState,
)

/** A batch directory found on disk during reconciliation. */
data class DiskBatch(val batchId: String, val direction: String, val bytes: Long, val createdAt: Long)

data class RecoveryReport(val recovered: Int, val adopted: Int, val failed: Int, val dropped: Int)

/**
 * Durable record of bridge batches, written through temp + rename.
 *
 * Records are a recovery aid, not an audit history: after a restart,
 * [recover] reconciles them with the directories that actually exist.
 *   - a non-terminal record whose directory is gone is closed as FAILED;
 *   - IMPORTING is rolled back to STAGED (an import cannot survive the process);
 *   - a directory without a record is adopted as STAGED;
 *   - terminal records whose directory is gone are dropped.
 *
 * The journal never decides what to delete; retention and the ack ledger do.
 */
class BridgeJournal(
  private val file: Path,
  private val now: () -> Long = { System.currentTimeMillis() },
  private val maxRecords: Int = MAX_RECORDS,
) {
  var discarded: Int = 0
    private set
  private val records = load()

  @Synchronized
  fun records(): List<BatchRecord> = records.values.toList()

  @Synchronized
  fun record(batchId: String): BatchRecord? = records[batchId]

  /** Inserts or updates a record, preserving its original creation time. */
  @Synchronized
  fun upsert(
    batchId: String,
    direction: String,
    bytes: Long,
    state: BatchState,
    createdAt: Long = now(),
  ): BatchRecord {
    require(SAFE_BATCH.matches(batchId) && batchId != "." && batchId != "..") { "Unsafe batch id." }
    require(direction == "inbox" || direction == "outbox") { "Direction must be inbox or outbox." }
    val existing = records[batchId]
    val record = BatchRecord(
      batchId = batchId,
      direction = direction,
      bytes = maxOf(0, bytes),
      createdAt = existing?.createdAt ?: createdAt,
      updatedAt = now(),
      state = state,
    )
    records[batchId] = record
    trim()
    save()
    return record
  }

  /** Changes the state of a known record; false when it is not recorded. */
  @Synchronized
  fun transition(batchId: String, state: BatchState): Boolean {
    val existing = records[batchId] ?: return false
    records[batchId] = existing.copy(state = state, updatedAt = now())
    save()
    return true
  }

  @Synchronized
  fun recover(onDisk: List<DiskBatch>): RecoveryReport {
    val disk = onDisk.filter { SAFE_BATCH.matches(it.batchId) }.associateBy { it.batchId }
    var recovered = 0
    var adopted = 0
    var failed = 0
    var dropped = 0
    for (batchId in records.keys.toList()) {
      val record = records.getValue(batchId)
      val present = disk.containsKey(batchId)
      if (record.state.terminal) {
        if (!present) {
          records.remove(batchId)
          dropped += 1
        }
        continue
      }
      if (!present) {
        records[batchId] = record.copy(state = BatchState.FAILED, updatedAt = now())
        failed += 1
      } else if (record.state == BatchState.IMPORTING) {
        records[batchId] = record.copy(state = BatchState.STAGED, updatedAt = now())
        recovered += 1
      }
    }
    for (batch in disk.values) {
      if (records.containsKey(batch.batchId)) continue
      records[batch.batchId] = BatchRecord(
        batchId = batch.batchId,
        direction = batch.direction,
        bytes = batch.bytes,
        createdAt = batch.createdAt,
        updatedAt = now(),
        state = BatchState.STAGED,
      )
      adopted += 1
    }
    trim()
    save()
    return RecoveryReport(recovered, adopted, failed, dropped)
  }

  private fun trim() {
    while (records.size > maxRecords) {
      val victim = records.values.filter { it.state.terminal }.minByOrNull { it.updatedAt }?.batchId
        ?: records.values.minByOrNull { it.updatedAt }?.batchId
        ?: break
      records.remove(victim)
    }
  }

  private fun load(): MutableMap<String, BatchRecord> {
    val loaded = linkedMapOf<String, BatchRecord>()
    if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)) return loaded
    var skipped = 0
    try {
      val root = JsonParser.parseString(String(Files.readAllBytes(file), Charsets.UTF_8))
      if (!root.isJsonObject || root.asJsonObject.get("version")?.asInt != VERSION) {
        discarded = 1
        return loaded
      }
      val list = root.asJsonObject.getAsJsonArray("records") ?: return loaded
      for (element in list) {
        val item = element.takeIf { it.isJsonObject }?.asJsonObject ?: run { skipped += 1; continue }
        val batchId = item.string("batchId")
        val direction = item.string("direction")
        val state = item.string("state")?.let { name -> BatchState.entries.firstOrNull { it.name == name } }
        val bytes = item.long("bytes")
        val createdAt = item.long("createdAt")
        val updatedAt = item.long("updatedAt") ?: createdAt ?: 0L
        if (batchId == null || !SAFE_BATCH.matches(batchId) || (direction != "inbox" && direction != "outbox") ||
          state == null || bytes == null || bytes < 0 || createdAt == null || createdAt <= 0
        ) {
          skipped += 1
          continue
        }
        loaded[batchId] = BatchRecord(batchId, direction, bytes, createdAt, updatedAt, state)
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
            addProperty("batchId", record.batchId)
            addProperty("direction", record.direction)
            addProperty("bytes", record.bytes)
            addProperty("createdAt", record.createdAt)
            addProperty("updatedAt", record.updatedAt)
            addProperty("state", record.state.name)
          })
        }
      })
    }
    file.parent?.let { Files.createDirectories(it) }
    val temp = file.resolveSibling(file.fileName.toString() + ".tmp")
    Files.write(temp, root.toString().toByteArray(Charsets.UTF_8))
    try {
      Files.move(temp, file, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)
    } catch (_: AtomicMoveNotSupportedException) {
      Files.move(temp, file, StandardCopyOption.REPLACE_EXISTING)
    }
  }

  companion object {
    const val VERSION = 1
    const val MAX_RECORDS = 512
    private val SAFE_BATCH = Regex("^[A-Za-z0-9._-]{1,128}$")
  }
}

private fun JsonObject.string(name: String): String? =
  get(name)?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isString }?.asString

private fun JsonObject.long(name: String): Long? =
  get(name)?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isNumber }?.asLong
