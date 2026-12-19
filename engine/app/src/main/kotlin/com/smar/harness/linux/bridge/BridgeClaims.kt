package com.smar.harness.linux.bridge

import com.google.gson.JsonArray
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.Path
import java.nio.file.StandardCopyOption

/**
 * Durable per-batch bridge state: when a batch was first claimed (an import
 * started) and when the user was first warned that it is about to expire.
 *
 * A claimed batch is never expired by retention. `warnedAt` is persisted so a
 * restart cannot skip the 24 h warning window and delete a batch that the user
 * never had a chance to see.
 */
class BridgeClaims(
  private val file: Path,
  private val now: () -> Long = { System.currentTimeMillis() },
) {
  data class Entry(val claimedAt: Long?, val warnedAt: Long?)

  private val entries = load()

  @Synchronized
  fun entry(batchId: String): Entry? = entries[batchId]

  /** Marks the batch claimed; returns true when this call changed it. */
  @Synchronized
  fun claim(batchId: String): Boolean {
    val existing = entries[batchId]
    if (existing?.claimedAt != null) return false
    entries[batchId] = Entry(now(), existing?.warnedAt)
    trim()
    save()
    return true
  }

  /** Records the first warning; returns true when this call changed it. */
  @Synchronized
  fun markWarned(batchId: String): Boolean {
    val existing = entries[batchId]
    if (existing?.warnedAt != null) return false
    entries[batchId] = Entry(existing?.claimedAt, now())
    trim()
    save()
    return true
  }

  /** Drops state for batches that no longer exist; returns the removed count. */
  @Synchronized
  fun prune(existing: Set<String>): Int {
    val removed = entries.keys.count { it !in existing }
    if (removed > 0) {
      for (batchId in entries.keys.toList()) if (batchId !in existing) entries.remove(batchId)
      save()
    }
    return removed
  }

  private fun trim() {
    while (entries.size > MAX_ENTRIES) entries.remove(entries.keys.first())
  }

  private fun load(): MutableMap<String, Entry> {
    val loaded = linkedMapOf<String, Entry>()
    if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)) return loaded
    try {
      val root = JsonParser.parseString(String(Files.readAllBytes(file), Charsets.UTF_8))
      val list = root.takeIf { it.isJsonObject }?.asJsonObject?.getAsJsonArray("claims") ?: return loaded
      for (element in list) {
        val item = element.takeIf { it.isJsonObject }?.asJsonObject ?: continue
        val batchId = item.string("batchId") ?: continue
        val claimedAt = item.long("claimedAt")
        val warnedAt = item.long("warnedAt")
        if (claimedAt == null && warnedAt == null) continue
        loaded[batchId] = Entry(claimedAt, warnedAt)
      }
    } catch (_: Exception) {
      // A damaged ledger is dropped; retention then re-warns from scratch.
    }
    while (loaded.size > MAX_ENTRIES) loaded.remove(loaded.keys.first())
    return loaded
  }

  private fun save() {
    val root = JsonObject().apply {
      addProperty("version", VERSION)
      add("claims", JsonArray().apply {
        entries.forEach { (batchId, entry) ->
          add(JsonObject().apply {
            addProperty("batchId", batchId)
            entry.claimedAt?.let { addProperty("claimedAt", it) }
            entry.warnedAt?.let { addProperty("warnedAt", it) }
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
    const val MAX_ENTRIES = 2_000
  }
}

private fun JsonObject.string(name: String): String? =
  get(name)?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isString }?.asString

private fun JsonObject.long(name: String): Long? =
  get(name)?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isNumber }?.asLong
