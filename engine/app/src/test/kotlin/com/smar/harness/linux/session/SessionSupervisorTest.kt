package com.smar.harness.linux.session

import com.smar.harness.linux.contract.GuestSignal
import com.smar.harness.linux.contract.SessionState
import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Supervisor behaviour with a fake PTY (the NDK backend is tested on device). */
class SessionSupervisorTest {
  private class FakePty(
    private val chunks: MutableList<ByteArray> = mutableListOf(),
    var alive: Boolean = true,
    var code: Int? = null,
  ) : PtyProcess {
    val written = mutableListOf<ByteArray>()
    var resized: Pair<Int, Int>? = null
    val signals = mutableListOf<GuestSignal>()
    var closed = false
    override val pid = 42L
    override fun write(bytes: ByteArray) {
      written.add(bytes)
    }
    override fun resize(cols: Int, rows: Int) {
      resized = cols to rows
    }
    override fun signal(signal: GuestSignal) {
      signals.add(signal)
    }
    override fun close() {
      closed = true
      alive = false
    }
    override fun read(): ByteArray = if (chunks.isEmpty()) ByteArray(0) else chunks.removeAt(0)
    override fun isAlive(): Boolean = alive
    override fun exitCode(): Int? = code
  }

  private class MemoryRecords(var text: String? = null) : SessionRecordStore {
    override fun read(): String? = text
    override fun write(text: String) {
      this.text = text
    }
  }

  private fun supervisor(pty: FakePty, clock: () -> Long = { 1_000L }): SessionSupervisor =
    SessionSupervisor({ pty }, now = clock, leaseExpiryMs = 100)

  private fun startInput(command: List<String> = listOf("echo", "hi")): StartInput =
    StartInput(command = command, mode = if (command.isEmpty()) SessionMode.interactive else SessionMode.command)

  @Test
  fun `output is pumped into the log and read by cursor`() {
    val pty = FakePty(mutableListOf("hello ".toByteArray(), "world".toByteArray()))
    val supervisor = supervisor(pty)
    val started = supervisor.start(startInput()) as StartOutcome.Ok
    assertEquals(2, supervisor.pump().values.sum())
    val page = supervisor.read(started.sessionId, 1L) as ReadOutcome.Ok
    assertEquals("hello world", page.page.chunks.joinToString("") { it.text })
    assertEquals(3L, page.page.next)
    assertEquals(0, (supervisor.read(started.sessionId, page.page.next) as ReadOutcome.Ok).page.chunks.size)
  }

  @Test
  fun `ownership and control gate mutations but not reads`() {
    val supervisor = supervisor(FakePty())
    val started = supervisor.start(startInput(), agentId = "senku") as StartOutcome.Ok
    val id = started.sessionId

    assertEquals(AccessCode.permission_denied, (supervisor.input(id, "x", agentId = "fashion") as ActionOutcome.Error).code)
    assertEquals(AccessCode.permission_denied, (supervisor.read(id, 1L, agentId = "fashion") as ReadOutcome.Error).code)

    // The user typing takes control; the agent can still read but not write.
    assertTrue(supervisor.input(id, "user text") is ActionOutcome.Ok)
    assertEquals(ControlState.user, (supervisor.read(id, 1L, agentId = "senku") as ReadOutcome.Ok).control)
    assertEquals(AccessCode.user_in_control, (supervisor.input(id, "x", agentId = "senku") as ActionOutcome.Error).code)

    supervisor.resumeAgent(id)
    assertTrue(supervisor.input(id, "agent text", agentId = "senku") is ActionOutcome.Ok)
  }

  @Test
  fun `user-owned sessions are off limits to agents`() {
    val supervisor = supervisor(FakePty())
    val started = supervisor.start(startInput()) as StartOutcome.Ok
    assertEquals(AccessCode.permission_denied, (supervisor.input(started.sessionId, "x", agentId = "senku") as ActionOutcome.Error).code)
  }

  @Test
  fun `sessions are capped`() {
    val supervisor = supervisor(FakePty())
    repeat(4) { assertTrue(supervisor.start(startInput()) is StartOutcome.Ok) }
    val fifth = supervisor.start(startInput())
    assertTrue(fifth is StartOutcome.Error && fifth.code == AccessCode.limit)
  }

  @Test
  fun `leases expire into detached sessions without killing them`() {
    var clock = 1_000L
    val pty = FakePty()
    val supervisor = supervisor(pty) { clock }
    val started = supervisor.start(startInput(), agentId = "senku") as StartOutcome.Ok

    clock += 50
    assertEquals(1, supervisor.renewLease("senku"))
    clock += 50
    assertEquals(0, supervisor.expireLeases())
    clock += 60
    assertEquals(1, supervisor.expireLeases())
    assertEquals(SessionState.detached, supervisor.facts(started.sessionId)?.status)
    assertFalse(pty.closed)
    // A detached job keeps running; its log is still readable by its agent.
    assertTrue(supervisor.read(started.sessionId, 1L, agentId = "senku") is ReadOutcome.Ok)
  }

  @Test
  fun `signals, resize and kill reach the process`() {
    val pty = FakePty()
    val supervisor = supervisor(pty)
    val started = supervisor.start(startInput()) as StartOutcome.Ok
    supervisor.interrupt(started.sessionId)
    assertEquals(listOf(GuestSignal.INT), pty.signals)
    supervisor.resize(started.sessionId, 120, 40)
    assertEquals(120 to 40, pty.resized)
    supervisor.kill(started.sessionId)
    assertTrue(pty.closed)
    assertEquals(SessionState.killed, supervisor.facts(started.sessionId)?.status)
  }

  @Test
  fun `a dead process is recorded as exited with its code`() {
    val pty = FakePty(alive = false, code = 3)
    val supervisor = supervisor(pty)
    val started = supervisor.start(startInput()) as StartOutcome.Ok
    supervisor.pump()
    val facts = supervisor.facts(started.sessionId)
    assertEquals(SessionState.exited, facts?.status)
    assertEquals(3, facts?.exitCode)
  }

  @Test
  fun `pump is bounded per call`() {
    val pty = FakePty(MutableList(100) { "x".toByteArray() })
    val supervisor = SessionSupervisor({ pty }, maxChunksPerPump = 4, maxBytesPerPump = 1024)
    supervisor.start(startInput())
    assertEquals(4, supervisor.pump().values.sum())
    assertEquals(4, supervisor.pump().values.sum())
  }

  @Test
  fun `wait returns when new output arrives`() {
    val pty = FakePty(mutableListOf("hello".toByteArray()))
    val supervisor = SessionSupervisor({ pty }, now = { 1_000L }, waitMaxMs = 100, sleepMs = {})
    val id = (supervisor.start(startInput()) as StartOutcome.Ok).sessionId
    val waited = supervisor.wait(id, timeoutMs = 100) as WaitResult.Ok
    assertFalse(waited.timedOut)
    assertEquals(SessionState.running, waited.status)
  }

  @Test
  fun `wait returns on exit with the code`() {
    val pty = FakePty(alive = false, code = 7)
    val supervisor = SessionSupervisor({ pty }, now = { 1_000L }, waitMaxMs = 100, sleepMs = {})
    val id = (supervisor.start(startInput()) as StartOutcome.Ok).sessionId
    val waited = supervisor.wait(id, timeoutMs = 100) as WaitResult.Ok
    assertFalse(waited.timedOut)
    assertEquals(SessionState.exited, waited.status)
    assertEquals(7, waited.exitCode)
  }

  @Test
  fun `wait times out and is clamped to the maximum`() {
    var clock = 1_000L
    val supervisor = SessionSupervisor({ FakePty() }, now = { clock }, waitMaxMs = 100, sleepMs = { clock += it })
    val id = (supervisor.start(startInput()) as StartOutcome.Ok).sessionId
    val waited = supervisor.wait(id, timeoutMs = 10_000) as WaitResult.Ok
    assertTrue(waited.timedOut)
    assertEquals(SessionState.running, waited.status)
    assertEquals(1_100L, clock)
  }

  @Test
  fun `wait does not return the existing backlog`() {
    var clock = 1_000L
    val pty = FakePty(mutableListOf("old".toByteArray()))
    val supervisor = SessionSupervisor({ pty }, now = { clock }, waitMaxMs = 100, sleepMs = { clock += it })
    val id = (supervisor.start(startInput()) as StartOutcome.Ok).sessionId
    supervisor.pump() // the old output is already in the log
    val waited = supervisor.wait(id, timeoutMs = 50) as WaitResult.Ok
    assertTrue(waited.timedOut)
  }

  @Test
  fun `wait rejects missing sessions and foreign agents`() {
    val supervisor = supervisor(FakePty())
    val missing = supervisor.wait("nope", timeoutMs = 10)
    assertTrue(missing is WaitResult.Error && missing.code == AccessCode.not_found)
    val id = (supervisor.start(startInput(), agentId = "senku") as StartOutcome.Ok).sessionId
    val foreign = supervisor.wait(id, timeoutMs = 10, agentId = "fashion")
    assertTrue(foreign is WaitResult.Error && foreign.code == AccessCode.permission_denied)
  }

  @Test
  fun `records and logs survive a restart as interrupted`() {
    val logRoot = Files.createTempDirectory("supervisor-logs")
    try {
      val store = MemoryRecords()
      val records = SessionRecords(store, now = { 1_000L })
      val logs = SessionLogStore(logRoot, now = { 1_000L })
      val pty = FakePty(mutableListOf("hello".toByteArray()))
      val supervisor = SessionSupervisor({ pty }, now = { 1_000L }, records = records, logs = logs)
      val started = supervisor.start(startInput(), agentId = "senku") as StartOutcome.Ok
      supervisor.pump()

      // "Restart": a fresh process reads the records and interrupts the session.
      val restarted = SessionRecords(store, now = { 2_000L })
      val report = restarted.recover()
      assertEquals(listOf(started.sessionId), report.interrupted.map { it.sessionId })
      assertEquals(SessionRecordState.interrupted, restarted.record(started.sessionId)!!.state)
      // The output is still on disk after the restart.
      assertEquals("hello", SessionLogStore(logRoot).read(started.sessionId).joinToString("") { it.text })
      // The next session does not overwrite the interrupted record.
      val next = SessionSupervisor({ FakePty() }, records = restarted).start(startInput()) as StartOutcome.Ok
      assertEquals("s2", next.sessionId)
    } finally {
      logRoot.toFile().deleteRecursively()
    }
  }

  @Test
  fun `a killed session is recorded as closed`() {
    val store = MemoryRecords()
    val records = SessionRecords(store, now = { 1_000L })
    val supervisor = SessionSupervisor({ FakePty() }, now = { 1_000L }, records = records)
    val started = supervisor.start(startInput()) as StartOutcome.Ok
    supervisor.kill(started.sessionId)
    assertEquals(SessionRecordState.closed, records.record(started.sessionId)!!.state)
    assertTrue(records.recover().interrupted.isEmpty())
  }

  @Test
  fun `exited and killed sessions do not exhaust the session limit`() {
    val ptys = mutableListOf<FakePty>()
    val supervisor = SessionSupervisor({
      FakePty().also { ptys.add(it) }
    }, maxSessions = 4)
    val ids = (1..4).map { (supervisor.start(startInput()) as StartOutcome.Ok).sessionId }
    // Mark first two as exited naturally and kill the third; only 1 live session remains.
    ptys[0].alive = false
    ptys[0].code = 0
    ptys[1].alive = false
    ptys[1].code = 0
    supervisor.kill(ids[2])

    val fifth = supervisor.start(startInput())
    assertTrue(fifth is StartOutcome.Ok)
  }
}

