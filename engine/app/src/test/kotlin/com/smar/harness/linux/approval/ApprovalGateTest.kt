package com.smar.harness.linux.approval

import com.smar.harness.linux.contract.ApprovalBook
import com.smar.harness.linux.contract.ApprovalKind
import com.smar.harness.linux.contract.ApprovalResult
import com.smar.harness.linux.contract.ApprovalState
import com.smar.harness.linux.contract.ApprovalStore
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Approve, deny, expiry, hash drift and single use. */
class ApprovalGateTest {
  private class MemoryStore : ApprovalStore {
    var text: String? = null
    override fun read(): String? = text
    override fun write(text: String) {
      this.text = text
    }
  }

  private var clock = 1_000L
  private val store = MemoryStore()
  private val book = ApprovalBook.load(store, now = { clock })
  private val gate = ApprovalGate(book)
  private val target = ApprovalTargets.packRemoval("node", "1.0.0")

  private fun request(id: String = "ap-1"): ApprovalResult =
    gate.request(id, ApprovalKind.pack_removal, target, "Remove node")

  @Test
  fun `an approved request is consumed once`() {
    assertTrue(request() is ApprovalResult.Ok)
    assertTrue(book.decide("ap-1", ApprovalState.approved, target) is ApprovalResult.Ok)

    val first = gate.authorize("ap-1", target)
    assertTrue(first is ApprovalResult.Ok)
    assertTrue((first as ApprovalResult.Ok).request.consumed)

    val second = gate.authorize("ap-1", target)
    assertTrue(second is ApprovalResult.Error && second.code == "ALREADY_CONSUMED")
  }

  @Test
  fun `a denied request is not authorized`() {
    request()
    book.decide("ap-1", ApprovalState.denied, target)
    val outcome = gate.authorize("ap-1", target)
    assertTrue(outcome is ApprovalResult.Error && outcome.code == "NOT_APPROVED")
  }

  @Test
  fun `an expired approval is not authorized`() {
    request()
    book.decide("ap-1", ApprovalState.approved, target)
    clock += ApprovalBook.TTL_MS + 1
    val outcome = gate.authorize("ap-1", target)
    assertTrue(outcome is ApprovalResult.Error && outcome.code == "EXPIRED")
  }

  @Test
  fun `a decision for a different target invalidates the request`() {
    request()
    val decision = book.decide("ap-1", ApprovalState.approved, "other-target")
    assertTrue(decision is ApprovalResult.Error && decision.code == "HASH_MISMATCH")
    val outcome = gate.authorize("ap-1", target)
    assertTrue(outcome is ApprovalResult.Error && outcome.code == "NOT_APPROVED")
  }

  @Test
  fun `a missing approval id is refused`() {
    val outcome = gate.authorize(null, target)
    assertTrue(outcome is ApprovalResult.Error && outcome.code == "APPROVAL_REQUIRED")
  }

  @Test
  fun `target hashes are deterministic and order-insensitive`() {
    // Pinned values: Power (approvalTargets.ts) must produce exactly these.
    assertEquals("dc3a792da41e70fa0bf7071acc461eef965b6fd298d654a75b76e65f107554d2", target)
    assertEquals(
      "13c56446c39407c83b734b953ea0bd7f75e81669571d3a88c97fea2928ce3c83",
      ApprovalTargets.outboxImport("out-1", listOf("a", "b")),
    )
    assertEquals(target, ApprovalTargets.packRemoval("node", "1.0.0"))
    assertNotEquals(target, ApprovalTargets.packRemoval("python", "1.0.0"))
    assertEquals(
      ApprovalTargets.outboxImport("out-1", listOf("b", "a")),
      ApprovalTargets.outboxImport("out-1", listOf("a", "b")),
    )
    assertNotEquals(
      ApprovalTargets.outboxImport("out-1", listOf("a")),
      ApprovalTargets.outboxImport("out-1", listOf("a", "b")),
    )
  }
}
