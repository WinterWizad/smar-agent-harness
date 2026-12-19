package com.smar.harness.linux.bridge

import com.smar.harness.linux.contract.BridgeManifest
import com.smar.harness.linux.contract.Limits
import com.smar.harness.linux.contract.ManifestParse
import java.io.IOException
import java.nio.file.FileVisitResult
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.Path
import java.nio.file.SimpleFileVisitor
import java.nio.file.attribute.BasicFileAttributes

/**
 * Retention for the inbox/outbox bridge.
 *
 * Batches are direct children of the two roots. Sizes are counted without
 * following symlinks, and only those two roots are ever scanned or deleted, so
 * the SMAR Workspace (a different directory) can never be touched.
 *
 * Policy: an unclaimed batch is warned 24 h before its 7-day expiry and kept
 * until 24 h after the first warning, even across engine restarts. A claimed
 * batch (an import started) is never expired by this sweep.
 */
class BridgeRetention(
  private val inboxRoot: Path,
  private val outboxRoot: Path,
  private val claims: BridgeClaims,
  private val now: () -> Long = { System.currentTimeMillis() },
  private val retentionMs: Long = Limits.UNCLAIMED_BATCH_RETENTION_MS,
  private val warnMs: Long = WARN_BEFORE_EXPIRY_MS,
  /** Called after a batch tree was deleted (for example to release ledger bytes). */
  private val onDeleted: ((Batch) -> Unit)? = null,
) {
  data class Batch(
    val batchId: String,
    val direction: String,
    val bytes: Long,
    val createdAt: Long,
    val claimed: Boolean,
  )

  data class Report(val warned: List<String>, val expired: List<String>, val freedBytes: Long)

  fun batches(): List<Batch> {
    val found = mutableListOf<Batch>()
    for ((root, direction) in listOf(inboxRoot to "inbox", outboxRoot to "outbox")) {
      if (!Files.isDirectory(root, LinkOption.NOFOLLOW_LINKS)) continue
      Files.newDirectoryStream(root).use { stream ->
        for (entry in stream) {
          val name = entry.fileName.toString()
          if (!SAFE_BATCH.matches(name) || !Files.isDirectory(entry, LinkOption.NOFOLLOW_LINKS)) continue
          val createdAt = manifestCreatedAt(entry) ?: mtime(entry)
          found.add(Batch(name, direction, sizeOfTree(entry), createdAt, claims.entry(name)?.claimedAt != null))
        }
      }
    }
    return found.sortedWith(compareBy({ it.createdAt }, { it.batchId }))
  }

  /** Everything stored under both roots (including hidden staging dirs). */
  fun totalBytes(): Long = sizeOfTree(inboxRoot) + sizeOfTree(outboxRoot)

  /** Marks a batch as claimed so retention will never expire it. */
  fun claim(batchId: String) {
    claims.claim(batchId)
  }

  /** Computes warnings/expiries and records first warnings, without deleting. */
  fun review(): Report = evaluate(delete = false)

  /** Like [review], but also deletes expired unclaimed batches. */
  fun sweep(): Report = evaluate(delete = true)

  private fun evaluate(delete: Boolean): Report {
    val batches = batches()
    claims.prune(batches.map { it.batchId }.toSet())
    val at = now()
    val warned = mutableListOf<String>()
    val expired = mutableListOf<String>()
    var freed = 0L
    for (batch in batches) {
      if (batch.claimed) continue
      val age = at - batch.createdAt
      var warnedAt = claims.entry(batch.batchId)?.warnedAt
      if (age >= retentionMs - warnMs) {
        warned.add(batch.batchId)
        if (warnedAt == null) {
          // Persist the first warning so the 24 h window survives a restart.
          claims.markWarned(batch.batchId)
          warnedAt = at
        }
      }
      if (age < retentionMs || warnedAt == null) continue
      if (at - warnedAt < warnMs) continue
      expired.add(batch.batchId)
      if (delete && deleteTree(rootOf(batch.direction).resolve(batch.batchId))) {
        freed += batch.bytes
        try {
          onDeleted?.invoke(batch)
        } catch (_: Exception) {
          // Accounting cleanup must never undo a completed deletion.
        }
      }
    }
    return Report(warned.sorted(), expired.sorted(), freed)
  }

  private fun rootOf(direction: String): Path = if (direction == "inbox") inboxRoot else outboxRoot

  private fun manifestCreatedAt(dir: Path): Long? {
    val manifest = dir.resolve(MANIFEST)
    if (!Files.isRegularFile(manifest, LinkOption.NOFOLLOW_LINKS)) return null
    return try {
      when (val parsed = BridgeManifest.parse(String(Files.readAllBytes(manifest), Charsets.UTF_8))) {
        is ManifestParse.Ok -> parsed.manifest.createdAt.takeIf { it > 0 }
        is ManifestParse.Invalid -> null
      }
    } catch (_: Exception) {
      null
    }
  }

  private fun mtime(path: Path): Long = try {
    Files.getLastModifiedTime(path, LinkOption.NOFOLLOW_LINKS).toMillis()
  } catch (_: Exception) {
    0L
  }

  private fun sizeOfTree(root: Path): Long {
    if (!Files.exists(root, LinkOption.NOFOLLOW_LINKS)) return 0L
    var total = 0L
    try {
      Files.walkFileTree(root, object : SimpleFileVisitor<Path>() {
        override fun visitFile(file: Path, attrs: BasicFileAttributes): FileVisitResult {
          if (attrs.isRegularFile) total += attrs.size()
          return FileVisitResult.CONTINUE
        }

        override fun visitFileFailed(file: Path, error: IOException): FileVisitResult = FileVisitResult.CONTINUE
      })
    } catch (_: Exception) {
      return total
    }
    return total
  }

  /** Deletes one batch tree without following symlinks. */
  private fun deleteTree(root: Path): Boolean {
    if (!Files.isDirectory(root, LinkOption.NOFOLLOW_LINKS)) return false
    return try {
      Files.walkFileTree(root, object : SimpleFileVisitor<Path>() {
        override fun visitFile(file: Path, attrs: BasicFileAttributes): FileVisitResult {
          Files.deleteIfExists(file)
          return FileVisitResult.CONTINUE
        }

        override fun postVisitDirectory(dir: Path, error: IOException?): FileVisitResult {
          if (error != null) throw error
          Files.deleteIfExists(dir)
          return FileVisitResult.CONTINUE
        }
      })
      true
    } catch (_: Exception) {
      false
    }
  }

  companion object {
    const val WARN_BEFORE_EXPIRY_MS = 24L * 60 * 60 * 1000
    private const val MANIFEST = "manifest.json"
    private val SAFE_BATCH = Regex("^[A-Za-z0-9._-]{1,128}$")
  }
}
