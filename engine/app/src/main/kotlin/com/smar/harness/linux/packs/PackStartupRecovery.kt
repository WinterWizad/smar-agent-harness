package com.smar.harness.linux.packs

import com.smar.harness.linux.contract.PackInstallState
import com.smar.harness.linux.contract.ReleaseResult
import com.smar.harness.linux.contract.ReservationLedger
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.Path

data class PackStartupOutcome(
  val report: PackRecoveryReport,
  val deleted: List<String>,
  val skipped: List<String>,
  val releasedCommitted: List<String>,
)

/**
 * Resolves a crashed pack installation at engine startup.
 *
 * The journal decides what happened ([PackInstallJournal.recover]); this class
 * then deletes only the reported garbage paths that live inside the engine's
 * data root (never the Workspace or the installed pack root itself), removes
 * leftover archives/extractions of finished records, and releases committed
 * allocations for removed/failed packs whose tree is gone.
 */
class PackStartupRecovery(
  private val journal: PackInstallJournal,
  private val ledger: ReservationLedger,
  private val allowedRoots: List<Path>,
  private val installedRoot: Path,
) {
  fun run(): PackStartupOutcome {
    val report = journal.recover(
      extractExists = { Files.exists(Path.of(it), LinkOption.NOFOLLOW_LINKS) },
      installedExists = { Files.isDirectory(Path.of(it), LinkOption.NOFOLLOW_LINKS) },
    )

    val candidates = linkedSetOf<String>()
    report.plans.forEach { candidates.addAll(it.gcPaths) }
    for (record in journal.records()) {
      // Finished records never need their archive or extraction again.
      if (record.state == PackInstallState.failed || record.state == PackInstallState.removed ||
        record.state == PackInstallState.installed || record.state == PackInstallState.broken
      ) {
        record.archivePath?.let { candidates.add(it) }
        record.extractPath?.let { candidates.add(it) }
      }
    }

    val deleted = mutableListOf<String>()
    val skipped = mutableListOf<String>()
    for (raw in candidates) {
      val path = runCatching { Path.of(raw).toAbsolutePath().normalize() }.getOrNull()
      if (path == null || !withinAllowed(path) || !Files.exists(path, LinkOption.NOFOLLOW_LINKS)) {
        skipped.add(raw)
        continue
      }
      if (runCatching { deleteTreeSafely(path) }.getOrDefault(false)) deleted.add(raw) else skipped.add(raw)
    }

    val released = mutableListOf<String>()
    for (record in journal.records()) {
      if (record.state != PackInstallState.removed && record.state != PackInstallState.failed) continue
      val id = record.reservationId ?: continue
      if (!Files.exists(installedRoot.resolve(record.packId), LinkOption.NOFOLLOW_LINKS) &&
        ledger.releaseCommitted(id) is ReleaseResult.Ok
      ) {
        released.add(id)
      }
    }
    return PackStartupOutcome(report, deleted, skipped, released)
  }

  private fun withinAllowed(path: Path): Boolean = allowedRoots.any { root ->
    val allowed = root.toAbsolutePath().normalize()
    path.startsWith(allowed) && path != allowed
  }
}
