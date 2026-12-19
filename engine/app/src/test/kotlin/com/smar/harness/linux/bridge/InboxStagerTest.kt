package com.smar.harness.linux.bridge

import com.smar.harness.linux.contract.BridgeManifest
import com.smar.harness.linux.contract.FileLedgerStore
import com.smar.harness.linux.contract.ManifestParse
import com.smar.harness.linux.contract.ReservationLedger
import com.smar.harness.linux.contract.ReserveResult
import java.nio.file.Files
import java.nio.file.Path
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** Inbox staging: safe names, caps, a valid manifest and an atomic publish. */
class InboxStagerTest {
  private lateinit var root: Path

  @Before
  fun setUp() {
    root = Files.createTempDirectory("inbox-test")
  }

  @After
  fun tearDown() {
    root.toFile().deleteRecursively()
  }

  private fun stager(maxFiles: Int = 20, maxBytes: Long = 1000) =
    InboxStager(root, now = { 1_000L }, maxFiles = maxFiles, maxBytes = maxBytes, tempId = { "t" })

  private fun bytes(text: String) = text.toByteArray(Charsets.UTF_8)

  private fun sizeOnDisk(): Long = root.toFile().walkTopDown().filter { it.isFile }.sumOf { it.length() }

  private fun ledger(budget: Long = 1_000): Pair<ReservationLedger, Path> {
    val file = Files.createTempFile("inbox-ledger", ".json")
    Files.delete(file)
    return ReservationLedger.load(FileLedgerStore(file), "e1", softBudgetBytes = budget, now = { 1L }) to file
  }

  private fun read(path: Path): String = Files.readAllBytes(path).toString(Charsets.UTF_8)

  private fun manifestOf(batch: StagedBatch) =
    BridgeManifest.parse(read(batch.directory.resolve(InboxStager.MANIFEST)))

  private fun leftovers(): List<Path> {
    val found = mutableListOf<Path>()
    Files.list(root).use { stream ->
      stream.filter { it.fileName.toString().startsWith(".staging-") }.forEach { found.add(it) }
    }
    return found
  }

  @Test
  fun `stages files and publishes a valid manifest`() {
    val batch = stager().stage(
      "in-1",
      listOf(IncomingFile("notes.txt", bytes("hello")), IncomingFile("data.bin", byteArrayOf(1, 2, 3))),
    )

    assertEquals("in-1", batch.batchId)
    assertEquals("/home/smar/inbox/in-1", batch.guestPath)
    assertEquals(8L, batch.totalBytes)
    assertEquals(listOf("notes.txt", "data.bin"), batch.files.map { it.name })
    assertEquals(5L, batch.files[0].size)
    assertEquals("text/plain", batch.files[0].mime)
    assertEquals("application/octet-stream", batch.files[1].mime)
    assertEquals("hello", read(batch.directory.resolve("notes.txt")))

    val parsed = manifestOf(batch)
    assertTrue(parsed is ManifestParse.Ok)
    val manifest = (parsed as ManifestParse.Ok).manifest
    assertEquals("inbox", manifest.direction)
    assertEquals(batch.files.map { it.sha256 }, manifest.files.map { it.sha256 })
    assertTrue(leftovers().isEmpty())
  }

  @Test
  fun `duplicate names are suffixed case-insensitively`() {
    val batch = stager().stage(
      "in-2",
      listOf(
        IncomingFile("Readme.md", bytes("a")),
        IncomingFile("readme.md", bytes("b")),
        IncomingFile("Readme.md", bytes("c")),
      ),
    )
    assertEquals(listOf("Readme.md", "readme (2).md", "Readme (3).md"), batch.files.map { it.name })
    assertTrue(manifestOf(batch) is ManifestParse.Ok)
  }

  @Test
  fun `unsafe names are flattened and sanitized`() {
    val batch = stager().stage(
      "in-3",
      listOf(
        IncomingFile("../../etc/passwd", bytes("x")),
        IncomingFile("a:b?.txt", bytes("y")),
        IncomingFile("   ", bytes("z")),
      ),
    )
    assertEquals(listOf("passwd", "a_b_.txt", "file-3"), batch.files.map { it.name })
    assertFalse(Files.exists(root.resolve("in-3").resolve("..").resolve("etc")))
  }

  @Test
  fun `file count cap is enforced`() {
    val error = assertThrows(InboxStagingException::class.java) {
      stager(maxFiles = 2).stage("in-4", (1..3).map { IncomingFile("f$it.txt", bytes("x")) })
    }
    assertTrue(error.message!!.contains("Too many files"))
    assertFalse(Files.exists(root.resolve("in-4")))
  }

  @Test
  fun `byte cap is enforced`() {
    val error = assertThrows(InboxStagingException::class.java) {
      stager(maxBytes = 4).stage("in-5", listOf(IncomingFile("a.txt", bytes("123")), IncomingFile("b.txt", bytes("45"))))
    }
    assertTrue(error.message!!.contains("too large"))
    assertFalse(Files.exists(root.resolve("in-5")))
    assertTrue(leftovers().isEmpty())
  }

  @Test
  fun `an empty batch is rejected`() {
    assertThrows(InboxStagingException::class.java) { stager().stage("in-6", emptyList()) }
  }

  @Test
  fun `an existing batch is not overwritten`() {
    stager().stage("in-7", listOf(IncomingFile("a.txt", bytes("first"))))
    assertThrows(InboxStagingException::class.java) {
      stager().stage("in-7", listOf(IncomingFile("a.txt", bytes("second"))))
    }
    assertEquals("first", read(root.resolve("in-7").resolve("a.txt")))
    assertTrue(leftovers().isEmpty())
  }

  @Test
  fun `an unsafe batch id is rejected`() {
    for (id in listOf("", "..", "../x", "a/b", "a b")) {
      assertThrows(InboxStagingException::class.java) {
        stager().stage(id, listOf(IncomingFile("a.txt", bytes("x"))))
      }
    }
  }

  @Test
  fun `quota rejects a batch that does not fit and frees it later`() {
    val quota = BridgeQuota(usedBytes = { sizeOnDisk() }, capBytes = 10)
    val stager = InboxStager(root, maxBytes = 1_000, quota = quota, tempId = { "t" })
    stager.stage("in-q1", listOf(IncomingFile("a.txt", bytes("123456"))))

    val error = assertThrows(InboxStagingException::class.java) {
      stager.stage("in-q2", listOf(IncomingFile("b.txt", bytes("12345"))))
    }
    assertTrue(error.message!!.contains("bridge space"))
    assertFalse(Files.exists(root.resolve("in-q2")))

    root.resolve("in-q1").toFile().deleteRecursively()
    stager.stage("in-q2", listOf(IncomingFile("b.txt", bytes("12345"))))
    assertTrue(Files.exists(root.resolve("in-q2").resolve("b.txt")))
  }

  @Test
  fun `a failed stage releases its reservation`() {
    val quota = BridgeQuota(usedBytes = { sizeOnDisk() }, capBytes = 100)
    val stager = InboxStager(root, quota = quota, tempId = { "fixed" })
    // Occupy the staging path so the write fails after the reservation.
    Files.createDirectories(root.resolve(".staging-in-f-fixed"))
    assertThrows(Exception::class.java) {
      stager.stage("in-f", listOf(IncomingFile("a.txt", bytes("x"))))
    }
    assertEquals(0L, quota.reservedBytes())
    assertEquals(100L, quota.availableBytes())
  }

  @Test
  fun `the storage ledger is committed with the staged bytes`() {
    val (ledger, ledgerFile) = ledger()
    try {
      InboxStager(root, ledger = ledger, tempId = { "t" })
        .stage("in-l1", listOf(IncomingFile("a.txt", bytes("12345"))))
      assertEquals(0L, ledger.reservedBytes())
      assertEquals(5L, ledger.usedBytes())
      val reopened = ReservationLedger.load(FileLedgerStore(ledgerFile), "e2", softBudgetBytes = 1_000, now = { 1L })
      assertEquals(5L, reopened.usedBytes())
    } finally {
      Files.deleteIfExists(ledgerFile)
    }
  }

  @Test
  fun `a ledger rejection writes nothing`() {
    val (ledger, ledgerFile) = ledger(budget = 2)
    try {
      val error = assertThrows(InboxStagingException::class.java) {
        InboxStager(root, ledger = ledger, tempId = { "t" })
          .stage("in-l2", listOf(IncomingFile("a.txt", bytes("123"))))
      }
      assertTrue(error.limit)
      assertFalse(Files.exists(root.resolve("in-l2")))
      assertEquals(0L, ledger.reservedBytes())
    } finally {
      Files.deleteIfExists(ledgerFile)
    }
  }

  @Test
  fun `a stale committed record is reclaimed`() {
    val (ledger, ledgerFile) = ledger()
    try {
      assertTrue(ledger.reserve("inbox:in-l3", 4) is ReserveResult.Ok)
      ledger.commit("inbox:in-l3", 4)
      assertEquals(4L, ledger.usedBytes())

      InboxStager(root, ledger = ledger, tempId = { "t" })
        .stage("in-l3", listOf(IncomingFile("a.txt", bytes("12"))))
      assertEquals(2L, ledger.usedBytes())
    } finally {
      Files.deleteIfExists(ledgerFile)
    }
  }

  @Test
  fun `a failed write releases the ledger reservation`() {
    val (ledger, ledgerFile) = ledger()
    try {
      Files.createDirectories(root.resolve(".staging-in-l4-fixed"))
      assertThrows(Exception::class.java) {
        InboxStager(root, ledger = ledger, tempId = { "fixed" })
          .stage("in-l4", listOf(IncomingFile("a.txt", bytes("x"))))
      }
      assertEquals(0L, ledger.reservedBytes())
      assertEquals(0L, ledger.usedBytes())
    } finally {
      Files.deleteIfExists(ledgerFile)
    }
  }

  @Test
  fun `provided mime is kept and invalid mime falls back`() {
    val batch = stager().stage(
      "in-8",
      listOf(
        IncomingFile("a.unknown", bytes("x"), mime = "image/png"),
        IncomingFile("b.json", bytes("{}"), mime = "not a mime"),
      ),
    )
    assertEquals("image/png", batch.files[0].mime)
    assertEquals("application/json", batch.files[1].mime)
  }
}
