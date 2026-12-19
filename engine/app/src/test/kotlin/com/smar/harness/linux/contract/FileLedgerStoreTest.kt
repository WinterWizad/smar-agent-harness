package com.smar.harness.linux.contract

import java.nio.file.Files
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** The ledger's persistence layer really lives in a file. */
class FileLedgerStoreTest {
  private lateinit var dir: java.nio.file.Path
  private lateinit var file: java.nio.file.Path

  @Before
  fun setUp() {
    dir = Files.createTempDirectory("ledger-store")
    file = dir.resolve("state/storage-ledger.json")
  }

  @After
  fun tearDown() {
    dir.toFile().deleteRecursively()
  }

  @Test
  fun `missing files read as null`() {
    assertNull(FileLedgerStore(file).read())
  }

  @Test
  fun `writes are atomic and readable again`() {
    val store = FileLedgerStore(file)
    store.write("""{"version":1}""")
    assertEquals("""{"version":1}""", store.read())
    store.write("""{"version":1,"next":true}""")
    assertEquals("""{"version":1,"next":true}""", store.read())
    assertFalse(Files.exists(file.resolveSibling("storage-ledger.json.tmp")))
  }

  @Test
  fun `a ledger reopens from the file with its committed bytes`() {
    val first = ReservationLedger.load(FileLedgerStore(file), "e1", softBudgetBytes = 1_000, now = { 1L })
    assertTrue(first.reserve("in-1", 10) is ReserveResult.Ok)
    first.commit("in-1", 10)

    val reopened = ReservationLedger.load(FileLedgerStore(file), "e2", softBudgetBytes = 1_000, now = { 1L })
    assertEquals(10L, reopened.usedBytes())
    assertEquals(0L, reopened.reservedBytes())
  }
}
