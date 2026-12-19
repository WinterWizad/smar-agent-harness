package com.smar.harness.linux.bridge

import com.smar.harness.linux.contract.BatchManifest
import com.smar.harness.linux.contract.BridgeManifest
import com.smar.harness.linux.contract.Limits
import com.smar.harness.linux.contract.ManifestFile
import com.smar.harness.linux.contract.ReservationLedger
import com.smar.harness.linux.contract.ReserveResult
import com.smar.harness.linux.contract.StorageFailure
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.security.MessageDigest
import java.util.UUID

/** One file Power sends to the engine: a raw name plus its bytes. */
class IncomingFile(val name: String, val bytes: ByteArray, val mime: String? = null)

/** A file as it was actually written into the inbox batch. */
data class StagedFile(val name: String, val size: Long, val sha256: String, val mime: String)

/** A published inbox batch: the directory and the manifest it carries. */
data class StagedBatch(
  val batchId: String,
  val directory: Path,
  val files: List<StagedFile>,
  val totalBytes: Long,
) {
  /** Guest path the shell sees (the rootfs binds the inbox there). */
  val guestPath: String get() = "/home/smar/inbox/$batchId"
}

/** Staging failed; [limit] marks cap violations so callers can report them precisely. */
class InboxStagingException(message: String, val limit: Boolean = false) : Exception(message)

/**
 * The engine side of "Send to Terminal".
 *
 * Files are written into a hidden staging directory first, together with
 * `manifest.json`, and only then renamed to `<inboxRoot>/<batchId>`. A batch
 * therefore never appears half-written: either the whole directory and its
 * manifest exist, or nothing does.
 *
 * Names are flattened and made safe, case-insensitive duplicates get a
 * numbered suffix, and the batch is capped by file count and total bytes.
 * ParcelFileDescriptor -> stream conversion is done by the Android service
 * layer before it calls [stage].
 */
class InboxStager(
  private val inboxRoot: Path,
  private val now: () -> Long = { System.currentTimeMillis() },
  private val maxFiles: Int = Limits.BATCH_MAX_FILES,
  private val maxBytes: Long = Limits.BATCH_MAX_BYTES,
  private val tempId: () -> String = { UUID.randomUUID().toString() },
  private val quota: BridgeQuota? = null,
  private val journal: BridgeJournal? = null,
  private val ledger: ReservationLedger? = null,
) {
  fun stage(batchId: String, incoming: List<IncomingFile>): StagedBatch {
    if (!BATCH_ID.matches(batchId) || batchId == "." || batchId == "..") {
      throw InboxStagingException("Batch id is missing or unsafe.")
    }
    if (incoming.isEmpty()) throw InboxStagingException("No files were sent.")
    if (incoming.size > maxFiles) {
      throw InboxStagingException("Too many files (max $maxFiles).", limit = true)
    }
    val total = incoming.sumOf { it.bytes.size.toLong() }
    if (total > maxBytes) {
      throw InboxStagingException("Batch is too large ($total bytes; max $maxBytes).", limit = true)
    }

    val names = uniqueNames(incoming)
    val files = incoming.mapIndexed { index, file ->
      StagedFile(names[index], file.bytes.size.toLong(), sha256(file.bytes), mimeFor(names[index], file.mime))
    }

    Files.createDirectories(inboxRoot)
    val target = inboxRoot.resolve(batchId)
    if (Files.exists(target)) throw InboxStagingException("Batch $batchId already exists.")
    // Reserve the bytes before writing: the combined inbox+outbox cap is
    // checked against what is on disk plus what other batches in flight hold,
    // and the device-wide ledger is charged too.
    val ledgerId = "inbox:$batchId"
    var ledgerReserved = false
    if (ledger != null && total > 0) {
      var reserved = ledger.reserve(ledgerId, total, "inbox $batchId")
      if (reserved is ReserveResult.Error && reserved.code == StorageFailure.DUPLICATE) {
        // The target directory does not exist (checked above), so this is a
        // committed record for a batch that was already deleted.
        ledger.releaseCommitted(ledgerId)
        reserved = ledger.reserve(ledgerId, total, "inbox $batchId")
      }
      if (reserved is ReserveResult.Error) {
        throw InboxStagingException(
          reserved.message,
          limit = reserved.code == StorageFailure.BUDGET || reserved.code == StorageFailure.DEVICE_SPACE,
        )
      }
      ledgerReserved = true
    }
    if (quota != null && !quota.reserve(batchId, total)) {
      if (ledgerReserved) ledger?.release(ledgerId)
      throw InboxStagingException("Not enough bridge space for $total bytes.", limit = true)
    }
    val temp = inboxRoot.resolve(".staging-$batchId-${tempId()}")
    try {
      Files.createDirectory(temp)
      incoming.forEachIndexed { index, file ->
        Files.write(temp.resolve(names[index]), file.bytes)
      }
      val createdAt = now()
      val manifest = BatchManifest(batchId, "inbox", createdAt, files.map {
        ManifestFile(it.name, it.size, it.sha256, it.mime)
      })
      Files.write(temp.resolve(MANIFEST), BridgeManifest.serialize(manifest).toByteArray(Charsets.UTF_8))
      publish(temp, target)
      quota?.commit(batchId)
      if (ledgerReserved) ledger?.commit(ledgerId, total)
      journal?.upsert(batchId, "inbox", total, BatchState.STAGED, createdAt)
    } catch (error: Exception) {
      quota?.release(batchId)
      if (ledgerReserved) ledger?.release(ledgerId)
      temp.toFile().deleteRecursively()
      throw error
    }
    return StagedBatch(batchId, target, files, total)
  }

  private fun publish(temp: Path, target: Path) {
    try {
      Files.move(temp, target, StandardCopyOption.ATOMIC_MOVE)
    } catch (_: AtomicMoveNotSupportedException) {
      Files.move(temp, target)
    }
  }

  /** Safe flat names, with a numbered suffix for case-insensitive duplicates. */
  private fun uniqueNames(incoming: List<IncomingFile>): List<String> {
    val used = mutableSetOf<String>()
    return incoming.mapIndexed { index, file ->
      val base = BridgeManifest.safeEntryName(file.name) ?: "file-${index + 1}"
      var candidate = base
      var suffix = 2
      while (!used.add(candidate.lowercase())) {
        candidate = withSuffix(base, suffix)
        suffix += 1
      }
      candidate
    }
  }

  private fun withSuffix(name: String, number: Int): String {
    val suffix = " ($number)"
    val dot = name.lastIndexOf('.')
    val hasExt = dot > 0 && name.length - dot <= 16
    val base = if (hasExt) name.substring(0, dot) else name
    val ext = if (hasExt) name.substring(dot) else ""
    val room = maxOf(1, BridgeManifest.MAX_ENTRY_NAME - suffix.length - ext.length)
    return base.take(room) + suffix + ext
  }

  private fun mimeFor(name: String, provided: String?): String {
    val given = provided?.trim()?.lowercase()
    if (given != null && MIME.matches(given)) return given
    val ext = name.substringAfterLast('.', "").lowercase()
    return MIME_BY_EXTENSION[ext] ?: "application/octet-stream"
  }

  private fun sha256(bytes: ByteArray): String =
    MessageDigest.getInstance("SHA-256").digest(bytes)
      .joinToString("") { (it.toInt() and 0xff).toString(16).padStart(2, '0') }

  companion object {
    const val MANIFEST = "manifest.json"
    private val BATCH_ID = Regex("^[A-Za-z0-9._-]{1,128}$")
    private val MIME = Regex("^[a-z0-9][a-z0-9.+-]*/[a-z0-9][a-z0-9.+-]*$")
    private val MIME_BY_EXTENSION = mapOf(
      "txt" to "text/plain",
      "md" to "text/markdown",
      "json" to "application/json",
      "js" to "text/javascript",
      "ts" to "text/typescript",
      "py" to "text/x-python",
      "sh" to "text/x-shellscript",
      "html" to "text/html",
      "css" to "text/css",
      "xml" to "application/xml",
      "csv" to "text/csv",
      "pdf" to "application/pdf",
      "png" to "image/png",
      "jpg" to "image/jpeg",
      "jpeg" to "image/jpeg",
      "gif" to "image/gif",
      "webp" to "image/webp",
      "zip" to "application/zip",
    )
  }
}
