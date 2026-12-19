package com.smar.harness.linux.rootfs

import com.smar.harness.linux.contract.JournalResult
import com.smar.harness.linux.contract.ProvisioningJournal
import com.smar.harness.linux.contract.ReservationLedger
import com.smar.harness.linux.contract.ReserveResult
import com.smar.harness.linux.contract.RootfsRef
import java.io.IOException
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.security.MessageDigest

/** SHA-256 of a file's bytes (the archive is verified before it is unpacked). */
fun sha256OfFile(path: Path): String {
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

fun deleteTree(path: Path) {
  if (!Files.exists(path)) return
  Files.walk(path).use { stream ->
    stream.sorted(Comparator.reverseOrder()).forEach { Files.deleteIfExists(it) }
  }
}

/** Bytes of regular files below [path] (symlinks are not followed). */
fun treeSize(path: Path): Long {
  if (!Files.exists(path)) return 0L
  return Files.walk(path).use { stream ->
    stream.filter { Files.isRegularFile(it) }.mapToLong { Files.size(it) }.sum()
  }
}

data class ProvisionInput(
  val jobId: String,
  val archive: Path,
  val expectedSha256: String,
  val target: RootfsRef,
  /** Versioned final tree, for example rootfs/1.0. */
  val rootfsPath: Path,
  /** Temporary extraction directory (inside the engine's storage). */
  val stagingPath: Path,
  val runningSessions: Int = 0,
  val limits: ExtractLimits = ExtractLimits(),
)

sealed class ProvisionResult {
  data class Ok(val rootfs: RootfsRef) : ProvisionResult()
  data class Error(val code: String, val message: String) : ProvisionResult()
}

/**
 * Verify -> extract -> activate one rootfs, with the journal recording every
 * step. Activation is the journal's atomic swap; this class only moves the
 * verified tree into its versioned path first.
 */
class RootfsProvisioner(
  private val journal: ProvisioningJournal,
  /** Device-wide storage accounting; reserved before extraction starts. */
  private val ledger: ReservationLedger? = null,
) {
  fun provision(input: ProvisionInput): ProvisionResult {
    if (!sha256OfFile(input.archive).equals(input.expectedSha256.trim(), ignoreCase = true)) {
      return ProvisionResult.Error("CHECKSUM_MISMATCH", "The rootfs archive does not match the signed manifest.")
    }

    // Reserve the extraction's upper bound before any work. The ledger's
    // commit later replaces it with the real extracted size.
    val reserveId = "rootfs:${input.target.version}:${input.jobId}".take(128)
    val ledgerReserved = ledger != null && input.limits.maxBytes > 0
    if (ledger != null && ledgerReserved) {
      when (val reserved = ledger.reserve(reserveId, input.limits.maxBytes, "rootfs ${input.target.version}")) {
        is ReserveResult.Error -> return ProvisionResult.Error(reserved.code.name, reserved.message)
        is ReserveResult.Ok -> Unit
      }
    }

    val started = journal.start(input.jobId, input.target, input.archive.toAbsolutePath().normalize().toString())
    if (started is JournalResult.Error) {
      if (ledgerReserved) ledger?.release(reserveId)
      return ProvisionResult.Error(started.code, started.message)
    }
    journal.markVerifying()

    try {
      if (Files.exists(input.stagingPath)) deleteTree(input.stagingPath)
    } catch (_: IOException) {
      // A leftover tree is retried/deleted by startup GC; extraction recreates it.
    }
    when (val extracted = ArchiveExtractor.extractGzipTar(input.archive, input.stagingPath, input.limits)) {
      is ExtractResult.Error -> {
        journal.fail(extracted.reason)
        runCatching { deleteTree(input.stagingPath) }
        if (ledgerReserved) ledger?.release(reserveId)
        return ProvisionResult.Error("EXTRACT_FAILED", extracted.reason)
      }
      is ExtractResult.Ok -> Unit
    }
    // The bytes now exist: turn the reservation into a committed allocation.
    if (ledger != null && ledgerReserved) ledger.commit(reserveId, treeSize(input.stagingPath))

    val extracting = journal.markExtracting(input.stagingPath.toAbsolutePath().normalize().toString())
    if (extracting is JournalResult.Error) {
      runCatching { deleteTree(input.stagingPath) }
      if (ledgerReserved) ledger?.releaseCommitted(reserveId)
      return ProvisionResult.Error(extracting.code, extracting.message)
    }

    val activating = journal.markActivating(input.runningSessions)
    if (activating is JournalResult.Error) {
      // Keep the verified staging tree: stop sessions and retry activation.
      return ProvisionResult.Error(activating.code, activating.message)
    }

    try {
      Files.createDirectories(input.rootfsPath.toAbsolutePath().parent)
      val active = journal.activeRootfs()
      if (active != null && Path.of(active.path).toAbsolutePath().normalize() == input.rootfsPath.toAbsolutePath().normalize()) {
        journal.fail("refusing to replace the active rootfs")
        return ProvisionResult.Error("ACTIVE_ROOTFS", "The target path is the active rootfs.")
      }
      if (Files.exists(input.rootfsPath)) deleteTree(input.rootfsPath)
      try {
        Files.move(input.stagingPath, input.rootfsPath, StandardCopyOption.ATOMIC_MOVE)
      } catch (_: IOException) {
        Files.move(input.stagingPath, input.rootfsPath)
      }
    } catch (error: IOException) {
      journal.fail("could not install the rootfs: ${error.message}")
      return ProvisionResult.Error("IO_ERROR", error.message ?: "I/O error")
    }

    val finalized = journal.finalize()
    if (finalized is JournalResult.Error) return ProvisionResult.Error(finalized.code, finalized.message)
    return ProvisionResult.Ok(input.target)
  }
}
