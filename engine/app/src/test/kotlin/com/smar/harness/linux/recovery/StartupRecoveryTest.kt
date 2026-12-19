package com.smar.harness.linux.recovery

import com.smar.harness.linux.contract.FileJournalStore
import com.smar.harness.linux.contract.FileLedgerStore
import com.smar.harness.linux.contract.JournalResult
import com.smar.harness.linux.contract.ProvisioningJournal
import com.smar.harness.linux.contract.ProvisioningState
import com.smar.harness.linux.contract.RecoveryAction
import com.smar.harness.linux.contract.ReservationLedger
import com.smar.harness.linux.contract.ReserveResult
import com.smar.harness.linux.contract.RootfsRef
import java.nio.file.Files
import java.nio.file.Path
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** Startup recovery: journal GC stays in bounds and the ledger is reconciled. */
class StartupRecoveryTest {
  @get:Rule
  val folder = TemporaryFolder()

  private lateinit var base: Path
  private lateinit var data: Path
  private var clock = 1_000_000L

  @Before
  fun setUp() {
    base = folder.newFolder("recovery").toPath()
    data = base.resolve("data")
    Files.createDirectories(data)
  }

  private fun journal(): ProvisioningJournal =
    ProvisioningJournal.load(FileJournalStore(data.resolve("state/journal.json")), "e1", now = { clock })

  private fun ledger(budget: Long = 1_000): ReservationLedger =
    ReservationLedger.load(
      FileLedgerStore(data.resolve("state/reservations.json")),
      "e1",
      softBudgetBytes = budget,
      staleReservationMs = 30 * 60_000,
      now = { clock },
    )

  private fun normalized(path: String): Path = Path.of(path).toAbsolutePath().normalize()

  @Test
  fun `an interrupted extraction is discarded and its allocation released`() {
    val staging = data.resolve("tmp/extract")
    Files.createDirectories(staging)
    Files.write(staging.resolve("a.txt"), ByteArray(64))
    val rootfs = data.resolve("rootfs/1.0")
    val journal = journal()
    assertTrue(journal.start("job-1", RootfsRef("1.0", 1, rootfs.toString())) is JournalResult.Ok)
    assertTrue(journal.markVerifying() is JournalResult.Ok)
    assertTrue(journal.markExtracting(staging.toString()) is JournalResult.Ok)

    val ledger = ledger()
    assertTrue(ledger.reserve("rootfs:1.0:job-1", 100) is ReserveResult.Ok)
    ledger.commit("rootfs:1.0:job-1", 64)
    assertEquals(64L, ledger.usedBytes())

    val outcome = StartupRecovery(
      journal,
      ledger,
      allowedRoots = listOf(data),
      allocationGone = { id -> id.startsWith("rootfs:") && !Files.exists(rootfs) },
    ).run()

    assertEquals(RecoveryAction.discard_extract, outcome.plan.action)
    assertEquals(staging.toAbsolutePath().normalize(), normalized(outcome.deleted.single()))
    assertFalse(Files.exists(staging))
    assertEquals(0L, ledger.usedBytes())
    assertEquals(listOf("rootfs:1.0:job-1"), outcome.released)
    assertEquals(ProvisioningState.failed, journal.stateName())
  }

  @Test
  fun `a garbage path outside the allowed roots is never deleted`() {
    val workspace = base.resolve("workspace")
    Files.createDirectories(workspace)
    Files.write(workspace.resolve("note.md"), "keep".toByteArray())
    val old = data.resolve("rootfs/0.9")
    Files.createDirectories(old)
    Files.write(old.resolve("f"), byteArrayOf(1))

    val journal = journal()
    // An earlier environment, then one pointing at the Workspace, then reset.
    assertTrue(journal.start("job-0", RootfsRef("0.9", 1, old.toString())) is JournalResult.Ok)
    assertTrue(journal.markVerifying() is JournalResult.Ok)
    assertTrue(journal.markExtracting(data.resolve("tmp/x").toString()) is JournalResult.Ok)
    assertTrue(journal.markActivating(0) is JournalResult.Ok)
    assertTrue(journal.finalize() is JournalResult.Ok)
    assertTrue(journal.start("job-1", RootfsRef("1.0", 1, workspace.toString())) is JournalResult.Ok)
    assertTrue(journal.markVerifying() is JournalResult.Ok)
    assertTrue(journal.markExtracting(data.resolve("tmp/y").toString()) is JournalResult.Ok)
    assertTrue(journal.markActivating(0) is JournalResult.Ok)
    assertTrue(journal.finalize() is JournalResult.Ok)
    assertTrue(journal.reset() is JournalResult.Ok)

    val outcome = StartupRecovery(journal, ledger(), allowedRoots = listOf(data)).run()

    assertEquals(RecoveryAction.finalize_reset, outcome.plan.action)
    assertFalse(Files.exists(old))
    assertTrue(Files.exists(workspace.resolve("note.md")))
    assertEquals("keep", Files.readAllBytes(workspace.resolve("note.md")).toString(Charsets.UTF_8))
    assertTrue(outcome.skipped.any { normalized(it) == workspace.toAbsolutePath().normalize() })
  }

  @Test
  fun `allocations for vanished bridge batches are released`() {
    val inbox = data.resolve("inbox")
    val outbox = data.resolve("outbox")
    Files.createDirectories(inbox.resolve("in-1"))
    val ledger = ledger()
    assertTrue(ledger.reserve("inbox:in-1", 10) is ReserveResult.Ok)
    ledger.commit("inbox:in-1", 10)
    assertTrue(ledger.reserve("outbox:out-1", 20) is ReserveResult.Ok)
    ledger.commit("outbox:out-1", 20)

    val outcome = StartupRecovery(
      journal(),
      ledger,
      allowedRoots = listOf(data),
      allocationGone = { id ->
        when {
          id.startsWith("inbox:") -> !Files.exists(inbox.resolve(id.removePrefix("inbox:")))
          id.startsWith("outbox:") -> !Files.exists(outbox.resolve(id.removePrefix("outbox:")))
          else -> false
        }
      },
    ).run()

    assertEquals(listOf("outbox:out-1"), outcome.released)
    assertEquals(setOf("inbox:in-1"), ledger.snapshot().committed.keys)
  }

  @Test
  fun `stale reservations from a dead engine are dropped`() {
    val ledger = ledger()
    assertTrue(ledger.reserve("in-flight", 5) is ReserveResult.Ok)
    clock += 31 * 60_000

    val outcome = StartupRecovery(journal(), ledger, allowedRoots = listOf(data)).run()
    assertEquals(1, outcome.droppedReservations)
    assertEquals(0L, ledger.reservedBytes())
  }
}
