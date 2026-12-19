package com.smar.harness.linux.bridge

import java.nio.file.Files
import java.nio.file.Path
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** Durable batch records, atomic writes and startup reconciliation. */
class BridgeJournalTest {
  private lateinit var dir: Path
  private lateinit var file: Path
  private var clock = 1_000L

  @Before
  fun setUp() {
    dir = Files.createTempDirectory("journal-test")
    file = dir.resolve("state/batches.json")
  }

  @After
  fun tearDown() {
    dir.toFile().deleteRecursively()
  }

  private fun journal(maxRecords: Int = BridgeJournal.MAX_RECORDS) =
    BridgeJournal(file, now = { clock }, maxRecords = maxRecords)

  @Test
  fun `records survive a restart and leave no temp file`() {
    journal().upsert("in-1", "inbox", 10, BatchState.STAGED)
    assertFalse(Files.exists(file.resolveSibling("batches.json.tmp")))

    val record = journal().records().single()
    assertEquals("in-1", record.batchId)
    assertEquals("inbox", record.direction)
    assertEquals(10L, record.bytes)
    assertEquals(1_000L, record.createdAt)
    assertEquals(BatchState.STAGED, record.state)
  }

  @Test
  fun `upsert keeps the creation time and validates its input`() {
    journal().upsert("in-1", "inbox", 10, BatchState.STAGED)
    clock = 2_000L
    journal().upsert("in-1", "inbox", 12, BatchState.ACKED, createdAt = 999L)

    val record = journal().record("in-1")!!
    assertEquals(1_000L, record.createdAt)
    assertEquals(2_000L, record.updatedAt)
    assertEquals(12L, record.bytes)
    assertEquals(BatchState.ACKED, record.state)

    assertThrows(IllegalArgumentException::class.java) {
      journal().upsert("../escape", "inbox", 1, BatchState.STAGED)
    }
    assertThrows(IllegalArgumentException::class.java) {
      journal().upsert("in-2", "sideways", 1, BatchState.STAGED)
    }
  }

  @Test
  fun `transitions persist and unknown ids fail`() {
    journal().upsert("out-1", "outbox", 5, BatchState.STAGED)
    assertTrue(journal().transition("out-1", BatchState.IMPORTING))
    assertEquals(BatchState.IMPORTING, journal().record("out-1")!!.state)
    assertFalse(journal().transition("missing", BatchState.ACKED))
  }

  @Test
  fun `recover reconciles records with the directories on disk`() {
    journal().upsert("keep", "inbox", 1, BatchState.STAGED, createdAt = 10)
    journal().upsert("importing", "outbox", 2, BatchState.IMPORTING, createdAt = 20)
    journal().upsert("gone", "inbox", 3, BatchState.STAGED, createdAt = 30)
    journal().upsert("done", "outbox", 4, BatchState.ACKED, createdAt = 40)

    val report = journal().recover(
      listOf(
        DiskBatch("keep", "inbox", 1, 10),
        DiskBatch("importing", "outbox", 2, 20),
        DiskBatch("new", "outbox", 9, 50),
      ),
    )
    assertEquals(RecoveryReport(recovered = 1, adopted = 1, failed = 1, dropped = 1), report)

    val records = journal().records().associateBy { it.batchId }
    assertEquals(BatchState.STAGED, records.getValue("keep").state)
    assertEquals(BatchState.STAGED, records.getValue("importing").state)
    assertEquals(BatchState.FAILED, records.getValue("gone").state)
    assertNull(records["done"])
    assertEquals(BatchState.STAGED, records.getValue("new").state)
    assertEquals(9L, records.getValue("new").bytes)
    assertEquals(50L, records.getValue("new").createdAt)
  }

  @Test
  fun `a damaged journal is ignored and bad records are counted`() {
    Files.createDirectories(file.parent)
    Files.write(file, "not json".toByteArray())
    assertTrue(journal().records().isEmpty())

    Files.write(
      file,
      """{"version":1,"records":[
        {"batchId":"ok","direction":"inbox","bytes":1,"createdAt":5,"updatedAt":5,"state":"STAGED"},
        {"batchId":"bad","direction":"inbox"}
      ]}""".toByteArray(),
    )
    val loaded = journal()
    assertEquals(listOf("ok"), loaded.records().map { it.batchId })
    assertEquals(1, loaded.discarded)
  }

  @Test
  fun `the record count is bounded with terminal records evicted first`() {
    clock = 1
    journal(maxRecords = 2).upsert("a", "inbox", 1, BatchState.STAGED)
    clock = 2
    journal(maxRecords = 2).upsert("b", "inbox", 1, BatchState.ACKED)
    clock = 3
    journal(maxRecords = 2).upsert("c", "inbox", 1, BatchState.STAGED)

    assertEquals(setOf("a", "c"), journal(maxRecords = 2).records().map { it.batchId }.toSet())
  }
}
