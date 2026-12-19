package com.smar.harness.linux.session

import com.smar.harness.linux.contract.Limits
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The durable session record ledger and its restart recovery. */
class SessionRecordsTest {
  private class MemoryStore(var text: String? = null) : SessionRecordStore {
    override fun read(): String? = text
    override fun write(text: String) {
      this.text = text
    }
  }

  private var clock = 1_000L

  private fun records(store: MemoryStore, max: Int = SessionRecords.MAX_RECORDS) =
    SessionRecords(store, now = { clock }, maxRecords = max)

  private fun record(
    id: String,
    state: SessionRecordState = SessionRecordState.running,
    lease: String? = null,
    createdAt: Long = 0L,
  ) = SessionRecord(
    sessionId = id,
    ownerAgentId = "senku",
    mode = SessionMode.command,
    cwd = "/home/smar",
    label = null,
    state = state,
    exitCode = null,
    cursor = 3,
    leaseAgentId = lease,
    leaseRenewedAt = if (lease == null) 0 else clock,
    createdAt = createdAt,
    updatedAt = 0L,
  )

  @Test
  fun `records survive a restart and preserve their creation time`() {
    val store = MemoryStore()
    records(store).upsert(record("s1"))
    clock = 2_000L
    records(store).upsert(record("s1", state = SessionRecordState.closed))

    val record = records(store).record("s1")!!
    assertEquals(1_000L, record.createdAt)
    assertEquals(2_000L, record.updatedAt)
    assertEquals(SessionRecordState.closed, record.state)
  }

  @Test
  fun `recover marks running sessions interrupted and clears leases`() {
    val store = MemoryStore()
    val ledger = records(store)
    ledger.upsert(record("s1", lease = "senku"))
    ledger.upsert(record("s2", state = SessionRecordState.closed))

    clock = 5_000L
    val report = records(store).recover()
    assertEquals(listOf("s1"), report.interrupted.map { it.sessionId })
    val recovered = records(store).record("s1")!!
    assertEquals(SessionRecordState.interrupted, recovered.state)
    assertNull(recovered.leaseAgentId)
    assertEquals(0L, recovered.leaseRenewedAt)
    assertEquals(SessionRecordState.closed, records(store).record("s2")!!.state)

    // Nothing is left to interrupt on a second recovery.
    assertTrue(records(store).recover().interrupted.isEmpty())
  }

  @Test
  fun `allocateId never reuses a recovered session id`() {
    val store = MemoryStore()
    records(store).upsert(record("s1", state = SessionRecordState.interrupted))
    records(store).upsert(record("s3", state = SessionRecordState.closed))
    assertEquals("s4", records(store).allocateId())
  }

  @Test
  fun `ended records are pruned after retention but running ones never are`() {
    val store = MemoryStore()
    records(store).upsert(record("old", state = SessionRecordState.interrupted))
    records(store).upsert(record("live"))
    clock += Limits.SESSION_LOG_RETENTION_MS + 1

    val report = records(store).recover()
    assertEquals(1, report.dropped)
    assertNull(records(store).record("old"))
    assertEquals(SessionRecordState.interrupted, records(store).record("live")!!.state)
  }

  @Test
  fun `records are bounded with ended records evicted first`() {
    val store = MemoryStore()
    clock = 1
    records(store, max = 2).upsert(record("s1"))
    clock = 2
    records(store, max = 2).upsert(record("s2", state = SessionRecordState.closed))
    clock = 3
    records(store, max = 2).upsert(record("s3", state = SessionRecordState.interrupted))
    clock = 4
    records(store, max = 2).upsert(record("s4"))

    assertEquals(setOf("s1", "s4"), records(store, max = 2).records().map { it.sessionId }.toSet())
  }

  @Test
  fun `a damaged ledger is ignored and bad records are counted`() {
    val store = MemoryStore("not json")
    assertTrue(records(store).records().isEmpty())

    store.text = """{"version":1,"records":[
      {"sessionId":"s1","mode":"command","cwd":"/home/smar","state":"running","cursor":1,"createdAt":5},
      {"sessionId":"bad id","mode":"command","state":"running","cursor":1,"createdAt":5}
    ]}"""
    val loaded = records(store)
    assertEquals(listOf("s1"), loaded.records().map { it.sessionId })
    assertEquals(1, loaded.discarded)
  }
}
