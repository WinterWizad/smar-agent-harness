package com.smar.harness.linux.recovery

import com.smar.harness.linux.contract.ProvisioningJournal
import com.smar.harness.linux.contract.RecoveryPlan
import com.smar.harness.linux.contract.ReleaseResult
import com.smar.harness.linux.contract.ReservationLedger
import com.smar.harness.linux.rootfs.deleteTree
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.Path

data class RecoveryOutcome(
  val plan: RecoveryPlan,
  val deleted: List<String>,
  val kept: List<String>,
  val skipped: List<String>,
  val released: List<String>,
  val droppedReservations: Int,
)

/**
 * Startup recovery across the provisioning journal and the storage ledger.
 *
 * The journal decides what a crash left behind ([ProvisioningJournal.recover]);
 * this class then only acts on paths it is allowed to touch:
 *   - every garbage path must be inside one of [allowedRoots] (never the root
 *     itself, never the Workspace, never the active/previous rootfs or a path
 *     the plan says to keep);
 *   - deletions happen before the ledger is reconciled, so an allocation whose
 *     backing directory is gone is released;
 *   - stale reservations from a dead engine process are dropped.
 *
 * A path outside the allowed roots is reported as skipped, never deleted.
 */
class StartupRecovery(
  private val journal: ProvisioningJournal,
  private val ledger: ReservationLedger? = null,
  private val allowedRoots: List<Path>,
  /** True when nothing on disk backs this committed allocation id anymore. */
  private val allocationGone: (String) -> Boolean = { false },
  private val runningSessions: Int = 0,
) {
  fun run(): RecoveryOutcome {
    val plan = journal.recover(runningSessions)
    val protected = mutableSetOf<Path>()
    plan.keepPath?.let { path ->
      runCatching { normalize(path) }.getOrNull()?.let { protected.add(it) }
    }
    journal.activeRootfs()?.let { protected.add(normalize(it.path)) }
    journal.previousRootfs()?.let { protected.add(normalize(it.path)) }

    val deleted = mutableListOf<String>()
    val kept = mutableListOf<String>()
    val skipped = mutableListOf<String>()
    for (raw in plan.gcPaths) {
      val path = runCatching { normalize(raw) }.getOrNull()
      if (path == null) {
        skipped.add(raw)
        continue
      }
      if (path in protected) {
        kept.add(raw)
        continue
      }
      if (!withinAllowed(path) || !Files.exists(path, LinkOption.NOFOLLOW_LINKS)) {
        skipped.add(raw)
        continue
      }
      if (runCatching { deleteTree(path) }.isSuccess) deleted.add(raw) else skipped.add(raw)
    }

    val released = mutableListOf<String>()
    if (ledger != null) {
      for (id in ledger.snapshot().committed.keys.toList()) {
        if (!allocationGone(id)) continue
        if (ledger.releaseCommitted(id) is ReleaseResult.Ok) released.add(id)
      }
    }
    val dropped = ledger?.recover() ?: 0
    return RecoveryOutcome(plan, deleted, kept, skipped, released, dropped)
  }

  private fun normalize(raw: String): Path = Path.of(raw).toAbsolutePath().normalize()

  private fun withinAllowed(path: Path): Boolean = allowedRoots.any { root ->
    val allowed = root.toAbsolutePath().normalize()
    path.startsWith(allowed) && path != allowed
  }
}
