package com.smar.harness.linux.contract

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** Parity checks for the storage ledger (see STORAGE-LEDGER in mobile/scripts/smoke.ts). */
class ReservationLedgerTest {
  private class MemoryStore(var text: String? = null) : LedgerStore {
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
  fun `budget, duplicates, shortfall and commits`() {
    val ledger = ReservationLedger.load(MemoryStore(), "e1", softBudgetBytes = 1000, now = { 1_700_000_000_000L })
    assertTrue(ledger.reserve("r1", 750L) is ReserveResult.Ok)
    assertEquals(250L, ledger.availableBytes())
    assertEquals(StorageLevel.warning, ledger.level())
    assertEquals(StorageFailure.DUPLICATE, (ledger.reserve("r1", 1L) as ReserveResult.Error).code)
    val short = ledger.reserve("r2", 251L) as ReserveResult.Error
    assertEquals(StorageFailure.BUDGET, short.code)
    assertEquals(1L, short.shortfall)
    val commit = ledger.commit("r1", 450L) as CommitResult.Ok
    assertEquals(450L, commit.committed)
    assertEquals(300L, commit.released)
  }

  @Test
  fun `device reserve is checked`() {
    val ledger = ReservationLedger.load(
      MemoryStore(),
      "e1",
      softBudgetBytes = 100_000,
      deviceReserveBytes = 1000,
      freeBytes = { 1100 },
    )
    assertEquals(StorageFailure.DEVICE_SPACE, (ledger.reserve("d1", 101L) as ReserveResult.Error).code)
    assertTrue(ledger.reserve("d2", 100L) is ReserveResult.Ok)
  }

  @Test
  fun `epoch and stale reservations are recovered`() {
    val store = MemoryStore()
    var clock = 1_700_000_000_000L
    val first = ReservationLedger.load(store, "e1", now = { clock })
    first.reserve("r1", 10L)
    assertEquals(10L, ReservationLedger.load(store, "e1", now = { clock }).reservedBytes())
    assertEquals(0L, ReservationLedger.load(store, "e2", now = { clock }).reservedBytes())
    clock += 31 * 60_000
    assertEquals(1, first.recover())
  }

  @Test
  fun `committed allocations are freed once`() {
    val ledger = ReservationLedger.load(MemoryStore(), "e1")
    ledger.reserve("pack", 300L)
    ledger.commit("pack")
    assertEquals(300L, ledger.usedBytes())
    assertEquals(300L, (ledger.releaseCommitted("pack") as ReleaseResult.Ok).released)
    assertEquals(0L, ledger.usedBytes())
    assertEquals("NOT_FOUND", (ledger.releaseCommitted("pack") as ReleaseResult.Error).code)
  }

  @Test
  fun `failed writes publish nothing`() {
    val store = MemoryStore()
    val ledger = ReservationLedger.load(store, "e1")
    store.failNext = true
    assertThrows(IllegalStateException::class.java) { ledger.reserve("x", 1L) }
    assertEquals(0L, ledger.reservedBytes())
  }

  @Test
  fun `damaged entries are counted and the envelope enforced`() {
    val text =
      """{"version":1,"epoch":"e1","committed":{},"reservations":[{"id":"ok","bytes":1,"purpose":"","createdAt":1},{"id":"bad","bytes":-1,"purpose":"","createdAt":1}]}"""
    val (state, discarded) = ReservationLedger.parse(text)
    assertEquals(1, state.reservations.size)
    assertEquals(1, discarded)
    assertThrows(LedgerCorruptException::class.java) { ReservationLedger.parse("{oops") }
  }
}
