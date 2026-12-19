package com.smar.harness.linux.packs

import com.smar.harness.linux.approval.ApprovalGate
import com.smar.harness.linux.approval.ApprovalTargets
import com.smar.harness.linux.contract.ApprovalResult
import com.smar.harness.linux.contract.PackInstallState
import com.smar.harness.linux.contract.ReservationLedger

/**
 * The pack operations the engine exposes to Power: what is installed, asking
 * for an install, and removing one.
 *
 * Install runs through an injected [installer] because it needs the signed
 * catalog and the network; when those are not configured the engine says so
 * with a typed error instead of pretending a pack was installed. Removal only
 * needs the installed tree, so it works whenever the record does.
 */
class PackManager(
  private val journal: PackInstallJournal,
  private val catalog: PackCatalog? = null,
  private val installer: ((String, () -> Boolean) -> PackInstallResult)? = null,
  private val removeInstalled: ((PackRecord) -> Boolean)? = null,
  private val ledger: ReservationLedger? = null,
  /** When set, a removal must consume an approval bound to the exact pack. */
  private val approvals: ApprovalGate? = null,
  /** What the engine knows about the signed catalog, for the status surface. */
  private val catalogStatus: CatalogStatus? = null,
) {
  data class CatalogStatus(
    val configured: Boolean,
    val source: String,
    val pinnedSha256: String? = null,
    val packCount: Int = 0,
    val error: String? = null,
  )

  data class Entry(
    val packId: String,
    val version: String?,
    val state: String,
    val downloadBytes: Long,
    val installedBytes: Long,
    val available: Boolean,
    val error: String?,
  )

  data class Listing(
    val entries: List<Entry>,
    val installedBytes: Long,
    val reservedBytes: Long,
    val budgetBytes: Long,
    val catalog: CatalogStatus? = null,
  )

  @Synchronized
  fun list(): Listing {
    val entries = linkedMapOf<String, Entry>()
    for (record in journal.records()) {
      entries[record.packId] = Entry(
        packId = record.packId,
        version = record.version,
        state = record.state.name,
        downloadBytes = record.downloadBytes,
        installedBytes = record.installedBytes,
        available = catalog == null || catalog.get(record.packId) != null,
        error = record.error,
      )
    }
    catalog?.all()?.forEach { manifest ->
      if (!entries.containsKey(manifest.id)) {
        entries[manifest.id] = Entry(
          packId = manifest.id,
          version = manifest.version,
          state = NOT_INSTALLED,
          downloadBytes = manifest.downloadBytes,
          installedBytes = manifest.installedBytes,
          available = true,
          error = null,
        )
      }
    }
    val all = entries.values.sortedBy { it.packId }
    val onDisk = all.filter { it.state in TREE_STATES }.sumOf { it.installedBytes }
    return Listing(all, onDisk, ledger?.reservedBytes() ?: 0L, ledger?.budgetBytes() ?: 0L, catalogStatus)
  }

  @Synchronized
  fun install(packId: String, cancelled: () -> Boolean = { false }): PackOutcome {
    if (!SAFE_ID.matches(packId)) return PackOutcome.Error("INVALID", "Unsafe pack id.")
    val run = installer ?: return PackOutcome.Error(
      "NOT_CONFIGURED",
      "The signed pack catalog is not installed; packs cannot be downloaded yet.",
    )
    catalog?.let { if (it.get(packId) == null) return PackOutcome.Error("NOT_FOUND", "Unknown pack \"$packId\".") }
    val existing = journal.record(packId)
    if (existing != null && existing.state != PackInstallState.failed && existing.state != PackInstallState.removed) {
      return PackOutcome.Error("EXISTS", "Pack \"$packId\" is ${existing.state}.")
    }
    return when (val result = run(packId, cancelled)) {
      is PackInstallResult.Ok -> PackOutcome.Ok(journal.record(packId)!!)
      is PackInstallResult.Failed -> PackOutcome.Error("FAILED", result.reason)
      is PackInstallResult.Cancelled -> PackOutcome.Error("CANCELLED", "The install was cancelled.")
      is PackInstallResult.Invalid -> PackOutcome.Error("INVALID", result.message)
    }
  }

  @Synchronized
  fun remove(packId: String, approvalId: String? = null): PackOutcome {
    if (!SAFE_ID.matches(packId)) return PackOutcome.Error("INVALID", "Unsafe pack id.")
    val record = journal.record(packId) ?: return PackOutcome.Error("NOT_FOUND", "Pack \"$packId\" is not recorded.")
    val resumable = record.state == PackInstallState.removing
    if (!resumable && record.state != PackInstallState.installed && record.state != PackInstallState.broken) {
      return PackOutcome.Error("BUSY", "Pack \"$packId\" is ${record.state}.")
    }
    val remover = removeInstalled ?: return PackOutcome.Error("NOT_CONFIGURED", "Removal is not available.")
    approvals?.let { gate ->
      // Consume first: a removal that fails later needs a fresh approval.
      when (val authorized = gate.authorize(approvalId, ApprovalTargets.packRemoval(record.packId, record.version))) {
        is ApprovalResult.Ok -> Unit
        is ApprovalResult.Error -> return PackOutcome.Error(
          "APPROVAL_${authorized.code}",
          "The pack removal is not approved (${authorized.code}).",
        )
      }
    }
    if (!resumable) {
      val removing = journal.transition(packId, PackInstallState.removing)
      if (removing is PackOutcome.Error) return removing
    }
    if (!remover(record)) {
      // The record stays `removing`: the next attempt resumes the removal.
      return PackOutcome.Error("IO_ERROR", "Could not remove the installed files; retry.")
    }
    return journal.transition(packId, PackInstallState.removed)
  }

  companion object {
    const val NOT_INSTALLED = "not-installed"
    private val TREE_STATES = setOf("installed", "broken", "registering", "removing")
    private val SAFE_ID = Regex("^[a-z0-9][a-z0-9-]{0,63}$")
  }
}
