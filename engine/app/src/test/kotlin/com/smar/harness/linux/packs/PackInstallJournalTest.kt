package com.smar.harness.linux.packs

import com.smar.harness.linux.contract.LedgerStore
import com.smar.harness.linux.contract.PackInstallState
import com.smar.harness.linux.contract.ReservationLedger
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** Install transitions, ledger reservations and crash recovery. */
class PackInstallJournalTest {
  private class TextStore(var text: String? = null) : PackJournalStore, LedgerStore {
    override fun read(): String? = text
    override fun write(text: String) {
      this.text = text
    }
  }

  private lateinit var journalStore: TextStore
  private lateinit var ledgerStore: TextStore
  private var clock = 1_000L

  @Before
  fun setUp() {
    journalStore = TextStore()
    ledgerStore = TextStore()
  }

  private fun ledger(budget: Long = 1_000): ReservationLedger =
    ReservationLedger.load(ledgerStore, "e1", softBudgetBytes = budget, now = { clock })

  private fun journal(ledger: ReservationLedger? = null) =
    PackInstallJournal(journalStore, now = { clock }, ledger = ledger)

  private fun manifest(id: String = "node", download: Long = 10, installed: Long = 20) =
    PackManifest(id, "1.0.0", "20260101T000000Z", "https://github.com/smar/$id.tar.gz", "a".repeat(64), download, installed)

  private fun advance(vararg states: PackInstallState, ledger: ReservationLedger? = null) {
    for (state in states) {
      val outcome = journal(ledger).transition(
        "node",
        state,
        archivePath = if (state == PackInstallState.downloading) ARCHIVE else null,
        extractPath = if (state == PackInstallState.extracting) EXTRACT else null,
        installedPath = if (state == PackInstallState.registering) INSTALLED else null,
      )
      assertTrue("$state: $outcome", outcome is PackOutcome.Ok)
    }
  }

  private fun install(ledger: ReservationLedger) {
    assertTrue(journal(ledger).plan(manifest()) is PackOutcome.Ok)
    advance(
      PackInstallState.reserved,
      PackInstallState.downloading,
      PackInstallState.verifying,
      PackInstallState.extracting,
      PackInstallState.registering,
      PackInstallState.installed,
      ledger = ledger,
    )
  }

  @Test
  fun `a full lifecycle reserves, commits and persists`() {
    val ledger = ledger()
    install(ledger)
    assertEquals(0L, ledger.reservedBytes())
    assertEquals(20L, ledger.usedBytes())

    val saved = PackInstallJournal(journalStore).record("node")!!
    assertEquals(PackInstallState.installed, saved.state)
    assertEquals(ARCHIVE, saved.archivePath)
    assertEquals(EXTRACT, saved.extractPath)
    assertEquals(INSTALLED, saved.installedPath)
  }

  @Test
  fun `an illegal transition changes nothing`() {
    journal().plan(manifest())
    val outcome = journal().transition("node", PackInstallState.installed)
    assertTrue(outcome is PackOutcome.Error && outcome.code == "ILLEGAL_TRANSITION")
    assertEquals(PackInstallState.planned, journal().record("node")!!.state)
  }

  @Test
  fun `a reservation is refused when the budget is full`() {
    val ledger = ledger(budget = 5)
    journal(ledger).plan(manifest())
    val outcome = journal(ledger).transition("node", PackInstallState.reserved)
    assertTrue(outcome is PackOutcome.Error && outcome.code == "BUDGET")
    assertEquals(PackInstallState.planned, journal(ledger).record("node")!!.state)
    assertEquals(0L, ledger.reservedBytes())
  }

  @Test
  fun `a failed install releases its reservation`() {
    val ledger = ledger()
    journal(ledger).plan(manifest())
    advance(PackInstallState.reserved, ledger = ledger)
    assertEquals(30L, ledger.reservedBytes())

    assertTrue(journal(ledger).fail("node", "download broke") is PackOutcome.Ok)
    assertEquals(PackInstallState.failed, journal(ledger).record("node")!!.state)
    assertEquals(0L, ledger.reservedBytes())
    assertEquals(0L, ledger.usedBytes())
  }

  @Test
  fun `removal releases the committed bytes`() {
    val ledger = ledger()
    install(ledger)
    advance(PackInstallState.removing, PackInstallState.removed, ledger = ledger)
    assertEquals(0L, ledger.usedBytes())
    assertEquals(0L, ledger.reservedBytes())
  }

  @Test
  fun `a pack is not planned twice while it is installed`() {
    val ledger = ledger()
    install(ledger)
    val again = journal(ledger).plan(manifest())
    assertTrue(again is PackOutcome.Error && again.code == "EXISTS")
  }

  @Test
  fun `recovery discards a partial download and releases it`() {
    val ledger = ledger()
    journal(ledger).plan(manifest())
    advance(PackInstallState.reserved, PackInstallState.downloading, ledger = ledger)

    val report = PackInstallJournal(journalStore, now = { clock }, ledger = ledger).recover()
    assertEquals(PackRecoveryAction.discard_download, report.plans.single().action)
    assertEquals(listOf(ARCHIVE), report.plans.single().gcPaths)
    assertEquals(listOf("pack:node"), report.released)
    assertEquals(PackInstallState.failed, journal(ledger).record("node")!!.state)
    assertEquals(0L, ledger.reservedBytes())
  }

  @Test
  fun `recovery discards a partial extraction and releases it`() {
    val ledger = ledger()
    journal(ledger).plan(manifest())
    advance(
      PackInstallState.reserved,
      PackInstallState.downloading,
      PackInstallState.verifying,
      PackInstallState.extracting,
      ledger = ledger,
    )

    val report = PackInstallJournal(journalStore, now = { clock }, ledger = ledger).recover(extractExists = { it == EXTRACT })
    assertEquals(PackRecoveryAction.discard_extract, report.plans.single().action)
    assertEquals(listOf(EXTRACT), report.plans.single().gcPaths)
    assertEquals(0L, ledger.reservedBytes())
  }

  @Test
  fun `recovery retries registration when the tree is present`() {
    val ledger = ledger()
    journal(ledger).plan(manifest())
    advance(
      PackInstallState.reserved,
      PackInstallState.downloading,
      PackInstallState.verifying,
      PackInstallState.extracting,
      PackInstallState.registering,
      ledger = ledger,
    )

    val report = PackInstallJournal(journalStore, now = { clock }, ledger = ledger).recover(installedExists = { it == INSTALLED })
    assertEquals(PackRecoveryAction.retry_register, report.plans.single().action)
    assertEquals(PackInstallState.registering, journal(ledger).record("node")!!.state)
    assertEquals(30L, ledger.reservedBytes())
  }

  @Test
  fun `recovery marks a pack broken when the tree is gone`() {
    val ledger = ledger()
    journal(ledger).plan(manifest())
    advance(
      PackInstallState.reserved,
      PackInstallState.downloading,
      PackInstallState.verifying,
      PackInstallState.extracting,
      PackInstallState.registering,
      ledger = ledger,
    )

    val report = PackInstallJournal(journalStore, now = { clock }, ledger = ledger).recover(installedExists = { false })
    assertEquals(PackRecoveryAction.mark_broken, report.plans.single().action)
    assertEquals(PackInstallState.broken, journal(ledger).record("node")!!.state)
    assertEquals(0L, ledger.reservedBytes())
  }

  @Test
  fun `recovery resumes a removal`() {
    val ledger = ledger()
    install(ledger)
    advance(PackInstallState.removing, ledger = ledger)

    val report = PackInstallJournal(journalStore, now = { clock }, ledger = ledger).recover()
    assertEquals(PackRecoveryAction.resume_removal, report.plans.single().action)
    assertEquals(PackInstallState.removing, journal(ledger).record("node")!!.state)
    assertEquals(20L, ledger.usedBytes())
  }

  @Test
  fun `recovery leaves an installed pack alone`() {
    val ledger = ledger()
    install(ledger)
    val report = PackInstallJournal(journalStore, now = { clock }, ledger = ledger).recover()
    assertEquals(PackRecoveryAction.none, report.plans.single().action)
    assertEquals(PackInstallState.installed, journal(ledger).record("node")!!.state)
    assertEquals(20L, ledger.usedBytes())
  }

  @Test
  fun `a damaged journal is ignored`() {
    journalStore.text = "not json"
    assertTrue(PackInstallJournal(journalStore).records().isEmpty())
  }

  private companion object {
    const val ARCHIVE = "/data/downloads/node.tar.gz"
    const val EXTRACT = "/data/tmp/node"
    const val INSTALLED = "/opt/smar/node"
  }
}
