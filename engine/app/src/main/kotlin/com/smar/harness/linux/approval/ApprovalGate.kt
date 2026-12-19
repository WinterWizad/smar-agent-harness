package com.smar.harness.linux.approval

import com.smar.harness.linux.contract.ApprovalBook
import com.smar.harness.linux.contract.ApprovalKind
import com.smar.harness.linux.contract.ApprovalResult
import java.security.MessageDigest

/**
 * Canonical target hashes for approvals. Power must compute the same string,
 * so both sides bind an approval to exactly the action it authorizes.
 */
object ApprovalTargets {
  fun packRemoval(packId: String, version: String): String = hash("pack-removal|$packId|$version")

  fun outboxImport(batchId: String, importIds: List<String>): String =
    hash("outbox-import|$batchId|${importIds.sorted().joinToString(",")}")

  private fun hash(text: String): String =
    MessageDigest.getInstance("SHA-256").digest(text.toByteArray(Charsets.UTF_8))
      .joinToString("") { (it.toInt() and 0xff).toString(16).padStart(2, '0') }
}

/**
 * Request/consume wrapper over the approval book.
 *
 * A sensitive action requests an approval bound to its target hash, the user
 * decides, and the action consumes the approval immediately before acting.
 * Consumption is single-use, so a replayed approval cannot run the action
 * twice, and a decision for a different target is invalidated.
 */
class ApprovalGate(private val book: ApprovalBook) {
  fun request(
    approvalId: String,
    kind: ApprovalKind,
    targetHash: String,
    summary: String = "",
    ttlMs: Long = ApprovalBook.TTL_MS,
  ): ApprovalResult = book.request(approvalId, kind, targetHash, summary, ttlMs)

  fun authorize(approvalId: String?, targetHash: String): ApprovalResult {
    if (approvalId.isNullOrBlank()) return ApprovalResult.Error("APPROVAL_REQUIRED")
    return book.consume(approvalId, targetHash)
  }
}
