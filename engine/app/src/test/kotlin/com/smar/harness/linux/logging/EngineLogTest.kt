package com.smar.harness.linux.logging

import java.nio.file.Files
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** Append, redaction, rotation order and retention. */
class EngineLogTest {
  private class MemoryStore : LogStore {
    val segments = mutableMapOf<Int, String>()
    override fun read(segment: Int): String? = segments[segment]
    override fun write(segment: Int, text: String) {
      segments[segment] = text
    }
    override fun remove(segment: Int) {
      segments.remove(segment)
    }
  }

  private lateinit var store: MemoryStore
  private var clock = 1_000L

  @Before
  fun setUp() {
    store = MemoryStore()
    clock = 1_000L
  }

  private fun log(maxBytes: Long = 5_000, maxSegments: Int = 3) =
    EngineLog(store, now = { clock++ }, maxBytes = maxBytes, maxSegments = maxSegments)

  @Test
  fun `lines are written and read newest first`() {
    log().append(LogLevel.info, "service", "first")
    log().append(LogLevel.warn, "session", "second")
    val read = log().tail()
    assertEquals(listOf("second", "first"), read.lines.map { it.message })
    assertEquals(listOf("warn", "info"), read.lines.map { it.level })
    assertEquals(listOf("session", "service"), read.lines.map { it.tag })
    assertEquals(0, read.discarded)
  }

  @Test
  fun `secrets are redacted before they reach the store`() {
    val log = log()
    log.append(LogLevel.info, "auth", "Authorization: Bearer abc.def.ghi")
    log.append(LogLevel.info, "auth", "password=hunter2")
    log.append(LogLevel.info, "auth", "key sk-abcdefghijklmnop")
    log.append(LogLevel.info, "auth", "token ${"a".repeat(40)}")
    log.append(LogLevel.info, "net", "https://x.test/path?token=abc123&x=1")

    val all = store.segments.values.joinToString("")
    assertFalse(all.contains("hunter2"))
    assertFalse(all.contains("abcdefghijklmnop"))
    assertFalse(all.contains("abc.def.ghi"))
    assertFalse(all.contains("a".repeat(40)))
    assertFalse(all.contains("token=abc123"))
    assertTrue(all.contains("[redacted]"))
  }

  @Test
  fun `rotation keeps the configured segments and drops the oldest`() {
    val log = log(maxBytes = 160, maxSegments = 3)
    for (index in 0 until 24) log.append(LogLevel.info, "loop", "line-$index")
    assertEquals(3, log.segments())
    val kept = log.tail(limit = 1_000).lines.map { it.message }
    assertEquals("line-23", kept.first())
    assertFalse(kept.contains("line-0"))
    assertTrue(kept.size < 24)
    // Segment 0 is newer than segment 1: the rotation order is preserved.
    val newest = store.read(0)!!
    val older = store.read(1)!!
    assertTrue(newest.contains("line-23"))
    assertFalse(older.contains("line-23"))
  }

  @Test
  fun `an oversized line is shortened to fit the segment cap`() {
    val log = log(maxBytes = 120, maxSegments = 2)
    log.append(LogLevel.error, "svc", "x".repeat(1_000))
    assertTrue(store.read(0)!!.toByteArray(Charsets.UTF_8).size <= 120)
    val line = log.tail().lines.single()
    assertTrue(line.message.endsWith("…"))
    assertTrue(line.message.length < 1_000)
  }

  @Test
  fun `invalid tags are rejected and malformed lines counted`() {
    assertTrue(log().append(LogLevel.info, "bad tag", "x") is LogAppendResult.Error)
    store.write(0, "not json\n")
    val read = log().tail()
    assertTrue(read.lines.isEmpty())
    assertEquals(1, read.discarded)
  }

  @Test
  fun `the file store keeps the log across instances`() {
    val dir = Files.createTempDirectory("engine-log").toFile()
    try {
      val fileStore = FileLogStore(dir)
      EngineLog(fileStore, now = { 1L }).append(LogLevel.info, "service", "persisted")
      val read = EngineLog(FileLogStore(dir), now = { 1L }).tail()
      assertEquals("persisted", read.lines.single().message)
      assertTrue(java.io.File(dir, "engine.0.log").exists())
    } finally {
      dir.deleteRecursively()
    }
  }
}
