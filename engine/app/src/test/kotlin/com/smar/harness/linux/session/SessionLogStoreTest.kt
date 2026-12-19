package com.smar.harness.linux.session

import com.smar.harness.linux.contract.LogChunk
import com.smar.harness.linux.contract.StreamKind
import java.nio.file.Files
import java.nio.file.Path
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** Durable per-session output, capped and pruned. */
class SessionLogStoreTest {
  private lateinit var root: Path
  private var clock = 1_000_000L

  @Before
  fun setUp() {
    root = Files.createTempDirectory("session-logs")
  }

  @After
  fun tearDown() {
    root.toFile().deleteRecursively()
  }

  private fun store(max: Long = 1_000) = SessionLogStore(root, maxBytesPerSession = max, now = { clock })

  private fun chunk(seq: Long, text: String) = LogChunk(seq, StreamKind.stdout, text, text.toByteArray().size)

  @Test
  fun `chunks are readable after a restart`() {
    store().append("s1", chunk(1, "hello "))
    store().append("s1", chunk(2, "world\n\"quoted\""))
    store().append("s2", chunk(1, "other"))

    val chunks = SessionLogStore(root).read("s1")
    assertEquals(listOf(1L, 2L), chunks.map { it.seq })
    assertEquals("hello world\n\"quoted\"", chunks.joinToString("") { it.text })
    assertEquals(listOf("other"), SessionLogStore(root).read("s2").map { it.text })
  }

  @Test
  fun `unsafe session ids touch nothing`() {
    assertFalse(store().append("../escape", chunk(1, "x")))
    assertTrue(store().read("../escape").isEmpty())
    assertEquals(0L, store().bytes("../escape"))
  }

  @Test
  fun `the per-session cap keeps the newest output`() {
    var seq = 0L
    repeat(30) {
      seq += 1
      store(max = 300).append("s1", chunk(seq, "line-$seq-${"x".repeat(20)}"))
    }
    assertTrue(store(max = 300).bytes("s1") <= 300)
    val kept = store(max = 300).read("s1")
    assertTrue(kept.isNotEmpty())
    assertEquals(30L, kept.last().seq)
    assertTrue(kept.first().seq > 1)
    assertFalse(Files.exists(root.resolve("s1.log.tmp")))
  }

  @Test
  fun `malformed lines are skipped`() {
    Files.write(
      root.resolve("s1.log"),
      listOf(
        "not json",
        """{"seq":1,"stream":"stdout","text":"good"}""",
        """{"seq":2,"stream":"nope","text":"bad stream"}""",
        """{"seq":3,"stream":"stdout","text":"also good"}""",
      ).joinToString("\n", postfix = "\n").toByteArray(),
    )
    assertEquals(listOf("good", "also good"), store().read("s1").map { it.text })
  }

  @Test
  fun `expired logs are pruned and fresh ones are kept`() {
    store().append("old", chunk(1, "old"))
    store().append("fresh", chunk(1, "fresh"))
    val old = root.resolve("old.log")
    Files.setLastModifiedTime(old, java.nio.file.attribute.FileTime.fromMillis(clock - 10_000))
    clock += 5_000
    val pruned = SessionLogStore(root, retentionMs = 10_000, now = { clock }).prune()
    assertEquals(1, pruned)
    assertFalse(Files.exists(old))
    assertTrue(Files.exists(root.resolve("fresh.log")))
  }
}
