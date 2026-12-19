package com.smar.harness.linux.packs

import com.smar.harness.linux.contract.LedgerStore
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

/** Stage orchestration, rollback and cancellation. */
class PackInstallerTest {
  private class TextStore(var text: String? = null) : PackJournalStore, LedgerStore {
    override fun read(): String? = text
    override fun write(text: String) {
      this.text = text
    }
  }

  private lateinit var dir: Path
  private lateinit var journalStore: TextStore
  private lateinit var ledgerStore: TextStore

  @Before
  fun setUp() {
    dir = Files.createTempDirectory("pack-installer")
    journalStore = TextStore()
    ledgerStore = TextStore()
  }

  @After
  fun tearDown() {
    dir.toFile().deleteRecursively()
  }

  private inner class Harness(
    private val failAt: String? = null,
    private val cancelAfter: String? = null,
    budget: Long = 1_000,
  ) {
    val calls = mutableListOf<String>()
    val rolledBack = mutableListOf<String>()
    var cancelled = false
    val ledger: ReservationLedger = ReservationLedger.load(ledgerStore, "e1", softBudgetBytes = budget, now = { 1_000L })
    val journal: PackInstallJournal = PackInstallJournal(journalStore, now = { 1_000L }, ledger = ledger)
    private val paths = PackPaths(dir.resolve("downloads"), dir.resolve("staging"), dir.resolve("installed"))

    private fun stage(name: String): PackStageResult {
      calls.add(name)
      val result = if (failAt == name) PackStageResult.Error("$name failed") else PackStageResult.Ok
      if (cancelAfter == name) cancelled = true
      return result
    }

    val downloader = PackDownloader { manifest, destination ->
      Files.createDirectories(destination.parent)
      Files.write(destination, ByteArray(1))
      stage("download:${manifest.id}")
    }
    val verifier = PackVerifier { manifest, _ -> stage("verify:${manifest.id}") }
    val extractor = PackExtractor { manifest, _, destination ->
      Files.createDirectories(destination)
      Files.write(destination.resolve("bin"), ByteArray(1))
      stage("extract:${manifest.id}")
    }
    val registrar = object : PackRegistrar {
      override fun register(manifest: PackManifest, tree: Path, installedPath: Path): PackStageResult {
        Files.createDirectories(installedPath)
        Files.write(installedPath.resolve("bin"), ByteArray(1))
        return stage("register:${manifest.id}")
      }

      override fun rollback(manifest: PackManifest, installedPath: Path) {
        rolledBack.add(manifest.id)
        installedPath.toFile().deleteRecursively()
      }
    }

    fun install(requested: Set<String>, installed: Set<String> = emptySet()): PackInstallResult =
      PackInstaller(catalog("node", "python"), journal, downloader, verifier, extractor, registrar, paths, { cancelled })
        .install(requested, installed)

    fun record(id: String): PackRecord? = PackInstallJournal(journalStore).record(id)
  }

  private fun catalog(vararg ids: String): PackCatalog {
    val packs = ids.joinToString(",") { id ->
      val dependencies = if (id == "python") "[\"node\"]" else "[]"
      """{"id":"$id","version":"1.0.0","archiveUrl":"https://github.com/smar/$id.tar.gz","sha256":"${"a".repeat(64)}","downloadBytes":10,"installedBytes":20,"dependencies":$dependencies}"""
    }
    val result = PackCatalog.parse("""{"version":1,"snapshot":"20260101T000000Z","packs":[$packs]}""")
    return (result as PackCatalogResult.Ok).catalog
  }

  @Test
  fun `a successful install runs every stage in dependency order and cleans up`() {
    val harness = Harness()
    val result = harness.install(setOf("python"))
    assertTrue("$result", result is PackInstallResult.Ok)
    assertEquals(listOf("node", "python"), (result as PackInstallResult.Ok).installed)
    assertEquals(
      listOf(
        "download:node", "verify:node", "extract:node", "register:node",
        "download:python", "verify:python", "extract:python", "register:python",
      ),
      harness.calls,
    )
    assertEquals(PackInstallState.installed, harness.record("node")!!.state)
    assertEquals(PackInstallState.installed, harness.record("python")!!.state)
    assertEquals(40L, harness.ledger.usedBytes())
    assertEquals(0L, harness.ledger.reservedBytes())
    assertFalse(Files.exists(dir.resolve("downloads/node-1.0.0.tar.gz")))
    assertFalse(Files.exists(dir.resolve("staging/node-1.0.0")))
    assertTrue(Files.isDirectory(dir.resolve("installed/node")))
  }

  @Test
  fun `a download failure rolls back and releases the reservation`() {
    val harness = Harness(failAt = "download:node")
    val result = harness.install(setOf("node"))
    assertTrue(result is PackInstallResult.Failed && result.packId == "node")
    assertEquals(PackInstallState.failed, harness.record("node")!!.state)
    assertEquals(0L, harness.ledger.reservedBytes())
    assertEquals(0L, harness.ledger.usedBytes())
    assertFalse(Files.exists(dir.resolve("downloads/node-1.0.0.tar.gz")))
    assertFalse(Files.exists(dir.resolve("staging/node-1.0.0")))
  }

  @Test
  fun `a verification failure rolls back`() {
    val harness = Harness(failAt = "verify:node")
    assertTrue(harness.install(setOf("node")) is PackInstallResult.Failed)
    assertEquals(PackInstallState.failed, harness.record("node")!!.state)
    assertEquals(0L, harness.ledger.reservedBytes())
    assertFalse(Files.exists(dir.resolve("downloads/node-1.0.0.tar.gz")))
  }

  @Test
  fun `an extraction failure deletes the staging tree`() {
    val harness = Harness(failAt = "extract:node")
    assertTrue(harness.install(setOf("node")) is PackInstallResult.Failed)
    assertEquals(PackInstallState.failed, harness.record("node")!!.state)
    assertEquals(0L, harness.ledger.reservedBytes())
    assertFalse(Files.exists(dir.resolve("staging/node-1.0.0")))
  }

  @Test
  fun `a registration failure calls the registrar rollback`() {
    val harness = Harness(failAt = "register:node")
    assertTrue(harness.install(setOf("node")) is PackInstallResult.Failed)
    assertEquals(listOf("node"), harness.rolledBack)
    assertEquals(PackInstallState.failed, harness.record("node")!!.state)
    assertEquals(0L, harness.ledger.reservedBytes())
    assertFalse(Files.exists(dir.resolve("installed/node")))
  }

  @Test
  fun `cancellation rolls back the pack in flight`() {
    val harness = Harness(cancelAfter = "download:node")
    val result = harness.install(setOf("node"))
    assertTrue("$result", result is PackInstallResult.Cancelled)
    assertEquals("node", (result as PackInstallResult.Cancelled).packId)
    assertEquals(listOf("download:node"), harness.calls)
    assertEquals(PackInstallState.failed, harness.record("node")!!.state)
    assertEquals(0L, harness.ledger.reservedBytes())
  }

  @Test
  fun `cancellation between packs keeps the completed one`() {
    val harness = Harness(cancelAfter = "download:python")
    val result = harness.install(setOf("python"))
    assertTrue("$result", result is PackInstallResult.Cancelled)
    assertEquals(listOf("node"), (result as PackInstallResult.Cancelled).installed)
    assertEquals("python", result.packId)
    assertEquals(PackInstallState.installed, harness.record("node")!!.state)
    assertEquals(PackInstallState.failed, harness.record("python")!!.state)
    assertEquals(20L, harness.ledger.usedBytes())
    assertEquals(0L, harness.ledger.reservedBytes())
  }

  @Test
  fun `cancellation before the first pack does nothing`() {
    val harness = Harness()
    harness.cancelled = true
    val result = harness.install(setOf("node"))
    assertTrue(result is PackInstallResult.Cancelled)
    assertTrue(harness.calls.isEmpty())
    assertEquals(null, harness.record("node"))
  }

  @Test
  fun `a full budget fails before any download`() {
    val harness = Harness(budget = 1)
    val result = harness.install(setOf("node"))
    assertTrue("$result", result is PackInstallResult.Failed)
    assertTrue(harness.calls.isEmpty())
    assertEquals(PackInstallState.failed, harness.record("node")!!.state)
    assertEquals(0L, harness.ledger.reservedBytes())
  }

  @Test
  fun `an unknown pack is rejected before any work`() {
    val harness = Harness()
    val result = harness.install(setOf("ghost"))
    assertTrue(result is PackInstallResult.Invalid)
    assertTrue(harness.calls.isEmpty())
    assertEquals(null, harness.record("ghost"))
  }

  @Test
  fun `already installed packs are skipped`() {
    val harness = Harness()
    val result = harness.install(setOf("node", "python"), installed = setOf("node"))
    assertTrue("$result", result is PackInstallResult.Ok)
    assertEquals(listOf("python"), (result as PackInstallResult.Ok).installed)
    assertEquals(listOf("node"), result.skipped)
    assertEquals(listOf("download:python", "verify:python", "extract:python", "register:python"), harness.calls)
  }
}
