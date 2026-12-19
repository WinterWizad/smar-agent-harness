package com.smar.harness.linux.contract

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** Parity checks for the approval book (see APPROVALS in mobile/scripts/smoke.ts). */
class ApprovalBookTest {
  private class MemoryStore(var text: String? = null) : ApprovalStore {
    var failNext = false
    override fun read(): String? = text
    override fun write(text: String) {
      if (failNext) {
        failNext = false
        throw IllegalStateException("disk full")
      }
      this.text = text
    }
  }

  @Test
  fun `hash binding, single use, and expiry`() {
    var clock = 1_700_000_000_000L
    val book = ApprovalBook.load(MemoryStore(), ttlMs = 60_000, now = { clock })

    assertTrue(book.request("a1", ApprovalKind.import_, "hash-1", "Import report.csv") is ApprovalResult.Ok)
    val wrong = book.decide("a1", ApprovalState.approved, "hash-other")
    assertTrue(wrong is ApprovalResult.Error && wrong.code == "HASH_MISMATCH")
    assertEquals(ApprovalState.invalidated, book.peek("a1")?.state)

    book.request("a2", ApprovalKind.import_, "hash-2")
    assertTrue(book.decide("a2", ApprovalState.approved, "hash-2") is ApprovalResult.Ok)
    assertTrue(book.consume("a2", "hash-2") is ApprovalResult.Ok)
    assertTrue(book.consume("a2", "hash-2") is ApprovalResult.Error)

    book.request("a3", ApprovalKind.upload, "hash-3")
    clock += 60_001
    val expired = book.decide("a3", ApprovalState.approved, "hash-3")
    assertTrue(expired is ApprovalResult.Error && expired.code == "EXPIRED")
    assertEquals(ApprovalState.expired, book.peek("a3")?.state)

    // An approval that is never used also lapses.
    book.request("a4", ApprovalKind.payment, "hash-4")
    book.decide("a4", ApprovalState.approved, "hash-4")
    clock += 60_001
    val lapsed = book.consume("a4", "hash-4")
    assertTrue(lapsed is ApprovalResult.Error && lapsed.code == "EXPIRED")
    assertEquals(ApprovalState.expired, book.peek("a4")?.state)
  }

  @Test
  fun `pending requests survive a reload`() {
    val store = MemoryStore()
    val clock = 1_700_000_000_000L
    val book = ApprovalBook.load(store, now = { clock })
    book.request("a1", ApprovalKind.import_, "hash-1")
    assertEquals(ApprovalState.pending, ApprovalBook.load(store, now = { clock }).peek("a1")?.state)
  }

  @Test
  fun `live requests are capped and failed writes publish nothing`() {
    val book = ApprovalBook.load(MemoryStore())
    for (index in 0 until ApprovalBook.MAX_APPROVALS) {
      assertTrue(book.request("bulk-$index", ApprovalKind.import_, "h$index") is ApprovalResult.Ok)
    }
    val over = book.request("over", ApprovalKind.import_, "hover")
    assertTrue(over is ApprovalResult.Error && over.code == "LIMIT")

    val failingStore = MemoryStore()
    val failing = ApprovalBook.load(failingStore)
    failingStore.failNext = true
    assertThrows(IllegalStateException::class.java) { failing.request("x", ApprovalKind.import_, "h") }
    assertNull(failing.peek("x"))
  }

  @Test
  fun `damaged entries are counted`() {
    val text =
      """{"version":1,"requests":[{"approvalId":"ok","kind":"import","requestHash":"h","state":"pending","createdAt":1,"expiresAt":2,"consumed":false},{"approvalId":"","kind":"import","requestHash":"h","state":"pending","createdAt":1,"expiresAt":2,"consumed":false}]}"""
    val (requests, discarded) = ApprovalBook.parse(text)
    assertEquals(1, requests.size)
    assertEquals(1, discarded)
    assertThrows(ApprovalCorruptException::class.java) { ApprovalBook.parse("{oops") }
  }
}
