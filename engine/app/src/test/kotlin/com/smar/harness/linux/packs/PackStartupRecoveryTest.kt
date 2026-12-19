package com.smar.harness.linux.packs

import com.smar.harness.linux.contract.FileLedgerStore
import com.smar.harness.linux.contract.PackInstallState
import com.smar.harness.linux.contract.ReservationLedger
import java.nio.file.Files
import java.nio.file.Path
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** Startup pack recovery over file-backed journal and ledger stores. */
class PackStartupRecoveryTest {
  private lateinit var dir: Path
  private lateinit var journalFile: Path
  private lateinit var ledgerFile: Path

  @Before
  fun setUp() {
    dir = Files.createTempDirectory("pack-recovery")
    journalFile = dir.resolve("data/state/packs.json")
    ledgerFile = dir.resolve("data/state/reservations.json")
  }

  @After
  fun tearDown() {
    dir.toFile().deleteRecursively()
  }

  private fun ledger(): ReservationLedger =
    ReservationLedger.load(FileLedgerStore(ledgerFile), "e1", softBudgetBytes = 1_000, now = { 1L })

  private fun journal(ledger: ReservationLedger? = null): PackInstallJournal =
    PackInstallJournal(FilePackJournalStore(journalFile), now = { 1L }, ledger = ledger)

  private fun manifest(id: String = "node", download: Long = 10, installed: Long = 20) =
    PackManifest(id, "1.0.0", "20260101T000000Z", "https://github.com/smar/$id.tar.gz", "a".repeat(64), download, installed)

  private fun advance(
    vararg states: PackInstallState,
    ledger: ReservationLedger? = null,
    archive: String? = null,
    extract: String? = null,
    installed: String? = null,
  ) {
    for (state in states) {
      val outcome = journal(ledger).transition(
        "node",
        state,
        archivePath = if (state == PackInstallState.downloading) archive else null,
        extractPath = if (state == PackInstallState.extracting) extract else null,
        installedPath = if (state == PackInstallState.registering) installed else null,
      )
      assertTrue("$state: $outcome", outcome is PackOutcome.Ok)
    }
  }

  private fun recovery(ledger: ReservationLedger) = PackStartupRecovery(
    journal = journal(ledger),
    ledger = ledger,
    allowedRoots = listOf(dir.resolve("data")),
    installedRoot = dir.resolve("data/tools"),
  )

  @Test
  fun `a partial download is discarded and its reservation released`() {
    val ledger = ledger()
    val archive = dir.resolve("data/downloads/node.tar.gz")
    Files.createDirectories(archive.parent)
    Files.write(archive, ByteArray(1))
    journal(ledger).plan(manifest())
    advance(PackInstallState.reserved, PackInstallState.downloading, ledger = ledger, archive = archive.toString())

    val outcome = recovery(ledger).run()
    assertEquals(PackRecoveryAction.discard_download, outcome.report.plans.single().action)
    assertEquals(listOf(archive.toString()), outcome.deleted)
    assertFalse(Files.exists(archive))
    assertEquals(0L, ledger.reservedBytes())
    assertEquals(PackInstallState.failed, journal().record("node")!!.state)
  }

  @Test
  fun `a partial extraction is discarded`() {
    val ledger = ledger()
    val extract = dir.resolve("data/tmp/node")
    Files.createDirectories(extract)
    Files.write(extract.resolve("bin"), ByteArray(1))
    journal(ledger).plan(manifest())
    advance(
      PackInstallState.reserved,
      PackInstallState.downloading,
      PackInstallState.verifying,
      PackInstallState.extracting,
      ledger = ledger,
      extract = extract.toString(),
    )

    val outcome = recovery(ledger).run()
    assertEquals(PackRecoveryAction.discard_extract, outcome.report.plans.single().action)
    assertTrue(outcome.deleted.contains(extract.toString()))
    assertFalse(Files.exists(extract))
    assertEquals(0L, ledger.reservedBytes())
  }

  @Test
  fun `a registration with a tree is retried and keeps its reservation`() {
    val ledger = ledger()
    val installed = dir.resolve("data/tools/node")
    Files.createDirectories(installed)
    journal(ledger).plan(manifest())
    advance(
      PackInstallState.reserved,
      PackInstallState.downloading,
      PackInstallState.verifying,
      PackInstallState.extracting,
      PackInstallState.registering,
      ledger = ledger,
      installed = installed.toString(),
    )

    val outcome = recovery(ledger).run()
    assertEquals(PackRecoveryAction.retry_register, outcome.report.plans.single().action)
    assertEquals(PackInstallState.registering, journal().record("node")!!.state)
    assertEquals(30L, ledger.reservedBytes())
  }

  @Test
  fun `a registration without a tree is marked broken and released`() {
    val ledger = ledger()
    val installed = dir.resolve("data/tools/node")
    journal(ledger).plan(manifest())
    advance(
      PackInstallState.reserved,
      PackInstallState.downloading,
      PackInstallState.verifying,
      PackInstallState.extracting,
      PackInstallState.registering,
      ledger = ledger,
      installed = installed.toString(),
    )

    val outcome = recovery(ledger).run()
    assertEquals(PackRecoveryAction.mark_broken, outcome.report.plans.single().action)
    assertEquals(PackInstallState.broken, journal().record("node")!!.state)
    assertEquals(0L, ledger.reservedBytes())
  }

  @Test
  fun `an installed pack keeps its committed bytes and loses its leftovers`() {
    val ledger = ledger()
    val archive = dir.resolve("data/downloads/node.tar.gz")
    val extract = dir.resolve("data/tmp/node")
    val installed = dir.resolve("data/tools/node")
    Files.createDirectories(archive.parent)
    Files.createDirectories(extract)
    Files.createDirectories(installed)
    Files.write(archive, ByteArray(1))
    Files.write(extract.resolve("bin"), ByteArray(1))
    journal(ledger).plan(manifest())
    advance(
      PackInstallState.reserved,
      PackInstallState.downloading,
      PackInstallState.verifying,
      PackInstallState.extracting,
      PackInstallState.registering,
      PackInstallState.installed,
      ledger = ledger,
      archive = archive.toString(),
      extract = extract.toString(),
      installed = installed.toString(),
    )

    recovery(ledger).run()
    assertEquals(PackInstallState.installed, journal().record("node")!!.state)
    assertEquals(20L, ledger.usedBytes())
    assertFalse(Files.exists(archive))
    assertFalse(Files.exists(extract))
    assertTrue(Files.isDirectory(installed))
  }

  @Test
  fun `a garbage path outside the allowed roots is never deleted`() {
    val ledger = ledger()
    val workspace = dir.resolve("workspace")
    Files.createDirectories(workspace)
    Files.write(workspace.resolve("note.md"), "keep".toByteArray())
    journal(ledger).plan(manifest())
    advance(PackInstallState.reserved, PackInstallState.downloading, ledger = ledger, archive = workspace.toString())

    val outcome = recovery(ledger).run()
    assertTrue(Files.exists(workspace.resolve("note.md")))
    assertTrue(outcome.skipped.contains(workspace.toString()))
  }

  @Test
  fun `a removed record releases a committed allocation whose tree is gone`() {
    journal().plan(manifest())
    advance(
      PackInstallState.reserved,
      PackInstallState.downloading,
      PackInstallState.verifying,
      PackInstallState.extracting,
      PackInstallState.registering,
      PackInstallState.installed,
      PackInstallState.removing,
      PackInstallState.removed,
    )
    val ledger = ledger()
    assertTrue(ledger.reserve("pack:node", 20) is com.smar.harness.linux.contract.ReserveResult.Ok)
    ledger.commit("pack:node", 20)
    assertEquals(20L, ledger.usedBytes())

    val outcome = recovery(ledger).run()
    assertEquals(listOf("pack:node"), outcome.releasedCommitted)
    assertEquals(0L, ledger.usedBytes())
  }
}
