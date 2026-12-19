package com.smar.harness.linux.storage

import com.smar.harness.linux.contract.LedgerStore
import com.smar.harness.linux.contract.ReservationLedger
import com.smar.harness.linux.contract.ReserveResult
import java.nio.file.Files
import java.nio.file.Path
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** Directory sizes plus the reservation ledger, never following links. */
class StorageBreakdownTest {
  private class MemoryStore(var text: String? = null) : LedgerStore {
    override fun read(): String? = text
    override fun write(text: String) {
      this.text = text
    }
  }

  private lateinit var dir: Path

  @Before
  fun setUp() {
    dir = Files.createTempDirectory("storage-breakdown")
  }

  @After
  fun tearDown() {
    dir.toFile().deleteRecursively()
  }

  private fun file(path: Path, bytes: Int) {
    Files.createDirectories(path.parent)
    Files.write(path, ByteArray(bytes))
  }

  private fun ledger(): ReservationLedger =
    ReservationLedger.load(MemoryStore(), "e1", softBudgetBytes = 1_000, now = { 1L })

  @Test
  fun `areas are sized in contract order with missing roots at zero`() {
    file(dir.resolve("rootfs/1.0/a"), 10)
    file(dir.resolve("rootfs/1.0/b"), 20)
    file(dir.resolve("tools/node/bin"), 5)
    file(dir.resolve("inbox/in-1/x"), 7)

    val snapshot = StorageBreakdown(
      mapOf(
        StorageArea.base to dir.resolve("rootfs"),
        StorageArea.packs to dir.resolve("tools"),
        StorageArea.home to dir.resolve("home"),
        StorageArea.inbox to dir.resolve("inbox"),
      ),
    ).compute()

    assertEquals(listOf("base", "packs", "home", "inbox"), snapshot.areas.map { it.area })
    assertEquals(listOf(30L, 5L, 0L, 7L), snapshot.areas.map { it.bytes })
    assertEquals(42L, snapshot.totalBytes)
    assertEquals(0L, snapshot.reservedBytes)
  }

  @Test
  fun `reservations and the budget come from the ledger`() {
    val ledger = ledger()
    assertTrue(ledger.reserve("in-1", 100) is ReserveResult.Ok)
    val snapshot = StorageBreakdown(mapOf(StorageArea.downloads to dir.resolve("downloads")), ledger).compute()
    assertEquals(100L, snapshot.reservedBytes)
    assertEquals(1_000L, snapshot.budgetBytes)
    assertEquals(100L, snapshot.totalBytes)

    ledger.commit("in-1", 60)
    // Committed bytes are real files in an area, never counted twice here.
    assertEquals(60L, ledger.usedBytes())
    val committed = StorageBreakdown(mapOf(StorageArea.downloads to dir.resolve("downloads")), ledger).compute()
    assertEquals(0L, committed.reservedBytes)
    assertEquals(0L, committed.totalBytes)
  }

  @Test
  fun `a file root counts its own size`() {
    file(dir.resolve("single.log"), 12)
    val snapshot = StorageBreakdown(mapOf(StorageArea.logs to dir.resolve("single.log"))).compute()
    assertEquals(12L, snapshot.areas.single().bytes)
  }

  @Test
  fun `an unconfigured area is not reported`() {
    val snapshot = StorageBreakdown(mapOf(StorageArea.audit to dir.resolve("audit"))).compute()
    assertEquals(listOf("audit"), snapshot.areas.map { it.area })
  }
}
