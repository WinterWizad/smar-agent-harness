package com.smar.harness.linux.bridge

import com.google.gson.JsonArray
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.smar.harness.linux.contract.BridgeManifest
import com.smar.harness.linux.contract.ManifestParse
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.security.MessageDigest

/**
 * Deterministic import id for one manifest entry. Mirrors
 * mobile/src/services/terminal/importFlow.ts `importIdFor`, so Power and the
 * engine agree on which entry an ack refers to.
 */
fun importIdFor(batchId: String, index: Int, sha256: String): String =
  "${batchId.take(64)}:$index:${sha256.take(16)}"

/** One outbox file as the engine sees it on disk. */
data class OutboxFile(
  val name: String,
  val size: Long,
  val sha256: String,
  val mime: String,
  val mtime: Long,
  /** The on-disk size matches the manifest (the full hash is checked on fetch). */
  val complete: Boolean,
  val importId: String,
)

data class OutboxBatch(val batchId: String, val createdAt: Long, val files: List<OutboxFile>)

/**
 * The engine side of "Import from Terminal".
 *
 * Outbox batches are directories under [outboxRoot], each with a
 * `manifest.json` (direction "outbox") and flat regular files. Listing only
 * reports batches whose manifest is valid and whose entries exist as regular
 * files (symlinks, special files and `.part`/`.tmp` names are excluded).
 *
 * [verify] re-checks size and SHA-256 against the manifest before a descriptor
 * is handed out. [ack] records applied import ids in a small durable ledger,
 * then deletes the acknowledged files; the batch directory goes away once every
 * manifest entry is gone. Recording before deleting makes a crash in between
 * recoverable: the next ack for the batch finishes the deletion.
 */
class OutboxStore(
  private val outboxRoot: Path,
  private val ledgerFile: Path,
  private val now: () -> Long = { System.currentTimeMillis() },
  private val journal: BridgeJournal? = null,
) {
  private data class AckEntry(val importId: String, val batchId: String, val name: String, val ackedAt: Long)

  fun list(): List<OutboxBatch> {
    if (!Files.isDirectory(outboxRoot, LinkOption.NOFOLLOW_LINKS)) return emptyList()
    val batches = mutableListOf<OutboxBatch>()
    Files.newDirectoryStream(outboxRoot).use { stream ->
      for (entry in stream) {
        val name = entry.fileName.toString()
        if (name.startsWith(".") || !Files.isDirectory(entry, LinkOption.NOFOLLOW_LINKS)) continue
        val manifest = readManifest(entry) ?: continue
        if (manifest.batchId != name) continue
        val files = manifest.files.mapIndexedNotNull { index, file ->
          val path = safePath(entry, file.name) ?: return@mapIndexedNotNull null
          if (!Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS)) return@mapIndexedNotNull null
          val size = try {
            Files.size(path)
          } catch (_: Exception) {
            return@mapIndexedNotNull null
          }
          OutboxFile(
            name = file.name,
            size = file.size,
            sha256 = file.sha256,
            mime = file.mime,
            mtime = mtime(path),
            complete = size == file.size,
            importId = importIdFor(name, index, file.sha256),
          )
        }
        if (files.isNotEmpty()) batches.add(OutboxBatch(name, manifest.createdAt, files))
      }
    }
    return batches.sortedWith(compareBy({ it.createdAt }, { it.batchId }))
  }

  /**
   * The file to serve, only when it is a regular file whose size and SHA-256
   * still match the manifest. Null means gone, changed or unsafe.
   */
  fun verify(batchId: String, name: String): Path? {
    if (!BATCH_ID.matches(batchId)) return null
    val dir = outboxRoot.resolve(batchId)
    if (!Files.isDirectory(dir, LinkOption.NOFOLLOW_LINKS)) return null
    val manifest = readManifest(dir) ?: return null
    val file = manifest.files.firstOrNull { it.name == name } ?: return null
    val path = safePath(dir, file.name) ?: return null
    if (!Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS)) return null
    return try {
      when {
        Files.size(path) != file.size -> null
        sha256Of(path) != file.sha256 -> null
        else -> path
      }
    } catch (_: Exception) {
      null
    }
  }

  /** Record the ids Power applied, delete their files and return the new acks. */
  fun ack(batchId: String, importIds: List<String>): Int {
    if (!BATCH_ID.matches(batchId)) return 0
    val dir = outboxRoot.resolve(batchId)
    if (!Files.isDirectory(dir, LinkOption.NOFOLLOW_LINKS)) return 0
    val manifest = readManifest(dir) ?: return 0
    val byImport = manifest.files
      .mapIndexed { index, file -> importIdFor(batchId, index, file.sha256) to file }
      .toMap()
    val ledger = loadLedger()
    var added = 0
    for (id in importIds.distinct()) {
      if (!byImport.containsKey(id) || ledger.containsKey(id)) continue
      ledger[id] = AckEntry(id, batchId, byImport.getValue(id).name, now())
      added += 1
    }
    // Ledger first: a crash before deletion is finished by the next ack.
    saveLedger(ledger.values)
    for (entry in ledger.values.filter { it.batchId == batchId }) {
      val path = safePath(dir, entry.name) ?: continue
      try {
        Files.deleteIfExists(path)
      } catch (_: Exception) {
        // Kept for the next attempt.
      }
    }
    val anyLeft = manifest.files.any { file ->
      val path = safePath(dir, file.name)
      path != null && Files.exists(path, LinkOption.NOFOLLOW_LINKS)
    }
    if (!anyLeft) {
      dir.toFile().deleteRecursively()
      journal?.upsert(batchId, "outbox", manifest.files.sumOf { it.size }, BatchState.ACKED, manifest.createdAt)
      for (id in ledger.keys.toList()) if (ledger[id]?.batchId == batchId) ledger.remove(id)
      saveLedger(ledger.values)
    }
    return added
  }

  private fun readManifest(dir: Path): com.smar.harness.linux.contract.BatchManifest? {
    val manifest = dir.resolve(MANIFEST)
    if (!Files.isRegularFile(manifest, LinkOption.NOFOLLOW_LINKS)) return null
    val text = try {
      String(Files.readAllBytes(manifest), Charsets.UTF_8)
    } catch (_: Exception) {
      return null
    }
    return when (val parsed = BridgeManifest.parse(text)) {
      is ManifestParse.Ok -> parsed.manifest.takeIf { it.direction == "outbox" }
      is ManifestParse.Invalid -> null
    }
  }

  private fun safePath(dir: Path, name: String): Path? {
    if (name.isEmpty() || name == "." || name == "..") return null
    if (name.contains('/') || name.contains('\\')) return null
    if (name.endsWith(".part") || name.endsWith(".tmp")) return null
    val path = dir.resolve(name).normalize()
    return path.takeIf { it.parent == dir.normalize() }
  }

  private fun mtime(path: Path): Long = try {
    Files.getLastModifiedTime(path, LinkOption.NOFOLLOW_LINKS).toMillis()
  } catch (_: Exception) {
    0L
  }

  private fun sha256Of(path: Path): String {
    val digest = MessageDigest.getInstance("SHA-256")
    Files.newInputStream(path).use { input ->
      val buffer = ByteArray(64 * 1024)
      while (true) {
        val read = input.read(buffer)
        if (read < 0) break
        digest.update(buffer, 0, read)
      }
    }
    return digest.digest().joinToString("") { (it.toInt() and 0xff).toString(16).padStart(2, '0') }
  }

  private fun loadLedger(): MutableMap<String, AckEntry> {
    val entries = linkedMapOf<String, AckEntry>()
    if (Files.isRegularFile(ledgerFile, LinkOption.NOFOLLOW_LINKS)) {
      try {
        val root = JsonParser.parseString(String(Files.readAllBytes(ledgerFile), Charsets.UTF_8))
        if (root.isJsonObject) {
          root.asJsonObject.getAsJsonArray("entries")?.forEach { element ->
            val item = element.takeIf { it.isJsonObject }?.asJsonObject ?: return@forEach
            val importId = item.string("importId") ?: return@forEach
            val batchId = item.string("batchId") ?: return@forEach
            val name = item.string("name") ?: return@forEach
            val ackedAt = item.get("ackedAt")?.takeIf { it.isJsonPrimitive }?.asLong ?: 0L
            entries[importId] = AckEntry(importId, batchId, name, ackedAt)
          }
        }
      } catch (_: Exception) {
        // A damaged ledger is rebuilt from the batches that still exist.
      }
    }
    // Entries for deleted batches carry no information; keep the file bounded.
    for (id in entries.keys.toList()) {
      if (!Files.isDirectory(outboxRoot.resolve(entries.getValue(id).batchId), LinkOption.NOFOLLOW_LINKS)) {
        entries.remove(id)
      }
    }
    while (entries.size > MAX_LEDGER_ENTRIES) entries.remove(entries.keys.first())
    return entries
  }

  private fun saveLedger(entries: Collection<AckEntry>) {
    val root = JsonObject().apply {
      addProperty("version", 1)
      add("entries", JsonArray().apply {
        entries.forEach { entry ->
          add(JsonObject().apply {
            addProperty("importId", entry.importId)
            addProperty("batchId", entry.batchId)
            addProperty("name", entry.name)
            addProperty("ackedAt", entry.ackedAt)
          })
        }
      })
    }
    ledgerFile.parent?.let { Files.createDirectories(it) }
    val temp = ledgerFile.resolveSibling(ledgerFile.fileName.toString() + ".tmp")
    Files.write(temp, root.toString().toByteArray(Charsets.UTF_8))
    try {
      Files.move(temp, ledgerFile, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)
    } catch (_: AtomicMoveNotSupportedException) {
      Files.move(temp, ledgerFile, StandardCopyOption.REPLACE_EXISTING)
    }
  }

  companion object {
    /** Outbox batches use the same manifest file name as the inbox. */
    const val MANIFEST = "manifest.json"
    private const val MAX_LEDGER_ENTRIES = 5_000
    private val BATCH_ID = Regex("^[A-Za-z0-9._-]{1,128}$")
  }
}

private fun JsonObject.string(name: String): String? =
  get(name)?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isString }?.asString
