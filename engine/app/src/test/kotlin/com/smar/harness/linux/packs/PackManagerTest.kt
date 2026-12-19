package com.smar.harness.linux.packs

import com.smar.harness.linux.approval.ApprovalGate
import com.smar.harness.linux.approval.ApprovalTargets
import com.smar.harness.linux.contract.ApprovalBook
import com.smar.harness.linux.contract.ApprovalKind
import com.smar.harness.linux.contract.ApprovalState
import com.smar.harness.linux.contract.ApprovalStore
import com.smar.harness.linux.contract.LedgerStore
import com.smar.harness.linux.contract.PackInstallState
import com.smar.harness.linux.contract.ReservationLedger
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** The pack list/install/remove surface over the journal. */
class PackManagerTest {
  private class TextStore(var text: String? = null) : PackJournalStore, LedgerStore {
    override fun read(): String? = text
    override fun write(text: String) {
      this.text = text
    }
  }

  private lateinit var journalStore: TextStore
  private lateinit var ledgerStore: TextStore
  private lateinit var catalog: PackCatalog

  @Before
  fun setUp() {
    journalStore = TextStore()
    ledgerStore = TextStore()
    val result = PackCatalog.parse(
      """{"version":1,"snapshot":"20260101T000000Z","packs":[
        {"id":"node","version":"1.0.0","archiveUrl":"https://github.com/smar/node.tar.gz","sha256":"${"a".repeat(64)}","downloadBytes":10,"installedBytes":20},
        {"id":"python","version":"1.0.0","archiveUrl":"https://github.com/smar/python.tar.gz","sha256":"${"b".repeat(64)}","downloadBytes":10,"installedBytes":20}
      ]}""",
    )
    catalog = (result as PackCatalogResult.Ok).catalog
  }

  private fun newLedger(): ReservationLedger =
    ReservationLedger.load(ledgerStore, "e1", softBudgetBytes = 1_000, now = { 1L })

  private fun journal(ledger: ReservationLedger = newLedger()): PackInstallJournal =
    PackInstallJournal(journalStore, now = { 1L }, ledger = ledger)

  private fun installFake(journal: PackInstallJournal): (String, () -> Boolean) -> PackInstallResult = { id, _ ->
    journal.plan(catalog.get(id)!!)
    for (state in listOf(
      PackInstallState.reserved,
      PackInstallState.downloading,
      PackInstallState.verifying,
      PackInstallState.extracting,
      PackInstallState.registering,
      PackInstallState.installed,
    )) {
      journal.transition(id, state)
    }
    PackInstallResult.Ok(listOf(id), emptyList())
  }

  @Test
  fun `the list shows catalog packs and recorded state`() {
    val ledger = newLedger()
    val journal = journal(ledger)
    val manager = PackManager(journal, catalog, installFake(journal), ledger = ledger)
    manager.install("node")

    val listing = manager.list()
    assertEquals(listOf("node", "python"), listing.entries.map { it.packId })
    assertEquals("installed", listing.entries[0].state)
    assertEquals(PackManager.NOT_INSTALLED, listing.entries[1].state)
    assertEquals(20L, listing.installedBytes)
    assertEquals(1_000L, listing.budgetBytes)
  }

  @Test
  fun `install without an installer is not configured`() {
    val outcome = PackManager(journal()).install("node")
    assertTrue(outcome is PackOutcome.Error && outcome.code == "NOT_CONFIGURED")
  }

  @Test
  fun `install rejects an unknown pack`() {
    val journal = journal()
    val outcome = PackManager(journal, catalog, installFake(journal)).install("ghost")
    assertTrue(outcome is PackOutcome.Error && outcome.code == "NOT_FOUND")
  }

  @Test
  fun `install runs the installer and reports the record`() {
    val journal = journal()
    val outcome = PackManager(journal, catalog, installFake(journal)).install("node")
    assertTrue(outcome is PackOutcome.Ok)
    assertEquals(PackInstallState.installed, (outcome as PackOutcome.Ok).record.state)
  }

  @Test
  fun `install refuses a pack that is already installed`() {
    val journal = journal()
    val manager = PackManager(journal, catalog, installFake(journal))
    manager.install("node")
    val again = manager.install("node")
    assertTrue(again is PackOutcome.Error && again.code == "EXISTS")
  }

  @Test
  fun `remove without a remover is not configured`() {
    val journal = journal()
    PackManager(journal, catalog, installFake(journal)).install("node")
    val outcome = PackManager(journal).remove("node")
    assertTrue(outcome is PackOutcome.Error && outcome.code == "NOT_CONFIGURED")
  }

  @Test
  fun `remove deletes the installed tree and marks the pack removed`() {
    val journal = journal()
    PackManager(journal, catalog, installFake(journal)).install("node")
    var removedPath: String? = null
    val outcome = PackManager(journal, removeInstalled = { record ->
      removedPath = record.packId
      true
    }).remove("node")
    assertTrue(outcome is PackOutcome.Ok)
    assertEquals("node", removedPath)
    assertEquals(PackInstallState.removed, (outcome as PackOutcome.Ok).record.state)
  }

  @Test
  fun `a failed removal stays resumable`() {
    val journal = journal()
    PackManager(journal, catalog, installFake(journal)).install("node")
    val failed = PackManager(journal, removeInstalled = { false }).remove("node")
    assertTrue(failed is PackOutcome.Error && failed.code == "IO_ERROR")
    assertEquals(PackInstallState.removing, journal.record("node")!!.state)

    val resumed = PackManager(journal, removeInstalled = { true }).remove("node")
    assertTrue(resumed is PackOutcome.Ok)
    assertEquals(PackInstallState.removed, journal.record("node")!!.state)
  }

  @Test
  fun `removal consumes an approval and a failed removal burns it`() {
    val journal = journal()
    PackManager(journal, catalog, installFake(journal)).install("node")
    val approvalStore = object : ApprovalStore {
      var text: String? = null
      override fun read(): String? = text
      override fun write(text: String) {
        this.text = text
      }
    }
    val book = ApprovalBook.load(approvalStore, now = { 1L })
    val gate = ApprovalGate(book)
    val hash = ApprovalTargets.packRemoval("node", "1.0.0")
    var succeed = false
    val manager = PackManager(journal, removeInstalled = { succeed }, approvals = gate)

    val missing = manager.remove("node")
    assertTrue(missing is PackOutcome.Error && missing.code == "APPROVAL_APPROVAL_REQUIRED")
    assertTrue(journal.record("node")!!.state == PackInstallState.installed)

    gate.request("ap-1", ApprovalKind.pack_removal, hash)
    book.decide("ap-1", ApprovalState.approved, hash)
    val failed = manager.remove("node", "ap-1")
    assertTrue("$failed", failed is PackOutcome.Error && failed.code == "IO_ERROR")

    succeed = true
    val replayed = manager.remove("node", "ap-1")
    assertTrue("$replayed", replayed is PackOutcome.Error && replayed.code == "APPROVAL_ALREADY_CONSUMED")

    gate.request("ap-2", ApprovalKind.pack_removal, hash)
    book.decide("ap-2", ApprovalState.approved, hash)
    assertTrue(manager.remove("node", "ap-2") is PackOutcome.Ok)
  }

  @Test
  fun `the list only counts states that imply a tree`() {
    val journal = journal()
    journal.plan(catalog.get("node")!!)
    journal.fail("node", "download failed")
    val listing = PackManager(journal).list()
    assertEquals(0L, listing.installedBytes)
    assertEquals("failed", listing.entries.single().state)
  }
}
