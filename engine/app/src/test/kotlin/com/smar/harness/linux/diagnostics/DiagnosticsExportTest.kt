package com.smar.harness.linux.diagnostics

import com.google.gson.JsonParser
import com.smar.harness.linux.audit.AuditEntry
import com.smar.harness.linux.audit.AuditRead
import com.smar.harness.linux.logging.LogLine
import com.smar.harness.linux.logging.LogRead
import com.smar.harness.linux.session.SessionMode
import com.smar.harness.linux.session.SessionRecord
import com.smar.harness.linux.session.SessionRecordState
import com.smar.harness.linux.storage.StorageAreaUsage
import com.smar.harness.linux.storage.StorageSnapshot
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Redaction, bounds and shape of the diagnostics bundle. */
class DiagnosticsExportTest {
  private fun session(id: String = "s1", label: String? = "build") = SessionRecord(
    sessionId = id,
    ownerAgentId = "senku",
    mode = SessionMode.command,
    cwd = "/home/smar/project",
    label = label,
    state = SessionRecordState.interrupted,
    exitCode = null,
    cursor = 4,
    leaseAgentId = null,
    leaseRenewedAt = 0,
    createdAt = 10,
    updatedAt = 20,
  )

  private fun export(
    logs: LogRead = LogRead(listOf(LogLine(1, "info", "service", "started")), 0),
    audit: AuditRead = AuditRead(listOf(AuditEntry(2, "You", "engine.install", "Engine installed")), 0),
    sessions: List<SessionRecord> = listOf(session()),
    storage: StorageSnapshot = StorageSnapshot(listOf(StorageAreaUsage("base", 100)), 25, 1_000),
  ): String = DiagnosticsExport(now = { 99L }).build(
    engineVersion = "0.1.0",
    protocolVersion = 3,
    epoch = "epoch-1",
    logs = logs,
    audit = audit,
    sessions = sessions,
    storage = storage,
  )

  @Test
  fun `the bundle includes every section`() {
    val root = JsonParser.parseString(export()).asJsonObject
    assertEquals("smar-engine-diagnostics", root.get("kind").asString)
    assertEquals(1, root.get("version").asInt)
    assertEquals(99L, root.get("generatedAt").asLong)
    assertEquals("0.1.0", root.getAsJsonObject("engine").get("version").asString)
    assertEquals(3, root.getAsJsonObject("engine").get("protocolVersion").asInt)
    assertEquals("epoch-1", root.getAsJsonObject("engine").get("epoch").asString)
    assertEquals(1, root.getAsJsonObject("logs").getAsJsonArray("lines").size())
    assertEquals(1, root.getAsJsonObject("audit").getAsJsonArray("entries").size())
    assertEquals(1, root.getAsJsonArray("sessions").size())
    val storage = root.getAsJsonObject("storage")
    assertEquals(100L, storage.getAsJsonArray("areas")[0].asJsonObject.get("bytes").asLong)
    assertEquals(25L, storage.get("reservedBytes").asLong)
    assertEquals(125L, storage.get("totalBytes").asLong)
  }

  @Test
  fun `secrets are redacted from every free-text field`() {
    val text = export(
      logs = LogRead(listOf(LogLine(1, "info", "net", "Authorization: Bearer abc.def")), 0),
      audit = AuditRead(listOf(AuditEntry(2, "You", "a.b", "password=hunter2")), 0),
      sessions = listOf(session(label = "key sk-abcdefghijklmnop")),
    )
    assertFalse(text.contains("hunter2"))
    assertFalse(text.contains("abc.def"))
    assertFalse(text.contains("abcdefghijklmnop"))
    assertTrue(text.contains("[redacted]"))
  }

  @Test
  fun `collections are bounded`() {
    val manyLogs = LogRead((1..300).map { LogLine(it.toLong(), "info", "loop", "line-$it") }, 0)
    val manyAudit = AuditRead((1..300).map { AuditEntry(it.toLong(), "You", "a.b", "entry-$it") }, 0)
    val manySessions = (1..300).map { session(id = "s$it") }
    val root = JsonParser.parseString(export(logs = manyLogs, audit = manyAudit, sessions = manySessions)).asJsonObject
    assertEquals(DiagnosticsExport.MAX_LOG_LINES, root.getAsJsonObject("logs").getAsJsonArray("lines").size())
    assertEquals(DiagnosticsExport.MAX_AUDIT_ENTRIES, root.getAsJsonObject("audit").getAsJsonArray("entries").size())
    assertEquals(DiagnosticsExport.MAX_SESSIONS, root.getAsJsonArray("sessions").size())
    // Newest-first sources keep the newest entries.
    assertEquals(
      "line-1",
      root.getAsJsonObject("logs").getAsJsonArray("lines")[0].asJsonObject.get("message").asString,
    )
  }

  @Test
  fun `discarded counts and optional fields are preserved`() {
    val root = JsonParser.parseString(
      export(
        logs = LogRead(emptyList(), 3),
        audit = AuditRead(emptyList(), 2),
        sessions = listOf(session(label = null).copy(exitCode = 7)),
      ),
    ).asJsonObject
    assertEquals(3, root.getAsJsonObject("logs").get("discarded").asInt)
    assertEquals(2, root.getAsJsonObject("audit").get("discarded").asInt)
    val record = root.getAsJsonArray("sessions")[0].asJsonObject
    assertEquals(7, record.get("exitCode").asInt)
    assertFalse(record.has("label"))
  }

  @Test
  fun `long text is capped, not fatal`() {
    val root = JsonParser.parseString(
      DiagnosticsExport(now = { 1L }).build(
        engineVersion = "v".repeat(500),
        protocolVersion = -3,
        epoch = "z".repeat(500),
        logs = LogRead(listOf(LogLine(1, "info", "x", "m".repeat(10_000))), 0),
        audit = AuditRead(emptyList(), 0),
        sessions = listOf(session().copy(cwd = "/" + "q".repeat(2_000))),
        storage = StorageSnapshot(emptyList(), 0, 0),
      ),
    ).asJsonObject
    assertEquals(128, root.getAsJsonObject("engine").get("version").asString.length)
    assertEquals(128, root.getAsJsonObject("engine").get("epoch").asString.length)
    assertEquals(0, root.getAsJsonObject("engine").get("protocolVersion").asInt)
    assertEquals(
      DiagnosticsExport.MAX_TEXT,
      root.getAsJsonObject("logs").getAsJsonArray("lines")[0].asJsonObject.get("message").asString.length,
    )
    assertEquals(512, root.getAsJsonArray("sessions")[0].asJsonObject.get("cwd").asString.length)
  }

  @Test
  fun `the same input produces the same bundle`() {
    assertEquals(export(), export())
  }
}
