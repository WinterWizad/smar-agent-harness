package com.smar.harness.linux.audit

import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Parity checks for the audit log (see AUDIT-LOG in mobile/scripts/smoke.ts). */
class AuditLogTest {
  private class SegmentStore : AuditStore {
    val segments = mutableMapOf<Int, String>()
    override fun read(segment: Int): String? = segments[segment]
    override fun write(segment: Int, text: String) {
      segments[segment] = text
    }
    override fun remove(segment: Int) {
      segments.remove(segment)
    }
  }

  @Test
  fun `entries round-trip with their correlation id`() {
    val log = AuditLog(SegmentStore(), now = { 1_700_000_000_000L })
    assertTrue(log.append("You", "terminal.shell-access", "Shell access enabled for Senku", "turn-1") is AppendResult.Ok)
    val read = log.entries()
    assertEquals(1, read.entries.size)
    assertEquals("turn-1", read.entries[0].correlationId)
    assertEquals("terminal.shell-access", read.entries[0].action)
  }

  @Test
  fun `secrets are redacted before writing`() {
    val log = AuditLog(SegmentStore(), now = { 1L })
    log.append(
      "Senku",
      "terminal.command",
      "curl -H \"Authorization: Bearer abc123\" https://x?token=sekret sk-abcdefghijklmnop",
    )
    val summary = log.entries().entries[0].summary
    assertFalse(summary, summary.contains("abc123"))
    assertFalse(summary, summary.contains("sekret"))
    assertFalse(summary, summary.contains("sk-abcdefghijklmnop"))
    assertFalse(AuditRedaction.redactSecrets("password=hunter2").contains("hunter2"))
  }

  @Test
  fun `a custom hook replaces the default`() {
    val log = AuditLog(SegmentStore(), now = { 1L }, redact = { it.replace("email", "[e]") })
    log.append("You", "test.action", "email sent")
    assertEquals("[e] sent", log.entries().entries[0].summary)
  }

  @Test
  fun `invalid entries are refused`() {
    val log = AuditLog(SegmentStore())
    assertTrue(log.append("", "x.y", "no actor") is AppendResult.Error)
    assertTrue(log.append("You", "Bad Action", "x") is AppendResult.Error)
    assertTrue(log.append("You", "x.y", "x", "bad id!") is AppendResult.Error)
  }

  @Test
  fun `rotation keeps the newest segments within the cap`() {
    val store = SegmentStore()
    var clock = 1_700_000_000_000L
    val log = AuditLog(store, now = { clock }, maxBytes = 400, maxSegments = 3)
    for (index in 0 until 30) {
      clock += 1
      log.append("You", "terminal.command", "command $index ${"x".repeat(60)}")
    }
    assertEquals(3, log.segments())
    for ((segment, text) in store.segments) {
      assertTrue("segment $segment is ${text.toByteArray(Charsets.UTF_8).size} bytes", text.toByteArray(Charsets.UTF_8).size <= 400)
    }
    val recent = log.entries(5)
    assertEquals(5, recent.entries.size)
    assertTrue(recent.entries[0].summary.contains("command 29"))
    assertFalse(log.entries(100).entries.any { it.summary.contains("command 0 ") })
  }

  @Test
  fun `malformed lines are skipped and counted`() {
    val store = SegmentStore()
    store.segments[0] =
      """{"at":1,"actor":"You","action":"a.b","summary":"good"}
not json
{"at":0}
"""
    val read = AuditLog(store, now = { 1L }).entries()
    assertEquals(1, read.entries.size)
    assertEquals(2, read.discarded)
  }

  @Test
  fun `the file store persists segments`() {
    val directory = Files.createTempDirectory("audit-test").toFile()
    try {
      AuditLog(FileAuditStore(directory), now = { 1_000L }).append("You", "engine.install", "Engine installed")
      val reread = AuditLog(FileAuditStore(directory), now = { 1_000L }).entries()
      assertEquals(1, reread.entries.size)
      assertEquals("Engine installed", reread.entries[0].summary)
    } finally {
      directory.deleteRecursively()
    }
  }
}
