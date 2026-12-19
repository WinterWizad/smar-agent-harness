package com.smar.harness.linux.contract

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Parity checks for the sequence log (see SESSION-LOG in mobile/scripts/smoke.ts). */
class SeqLogTest {
  @Test
  fun `bounded retention reports a gap to a lagging cursor`() {
    val log = SeqLog("s1", maxBytes = 10)
    assertEquals(1L, log.append(StreamKind.stdout, "hello").seq)
    log.append(StreamKind.stderr, "world!") // 11 bytes: the oldest chunk is dropped
    assertEquals(2L, log.oldestSeq())
    assertEquals(2L, log.newestSeq())
    assertEquals(1L, log.droppedChunks())
    assertEquals(5L, log.droppedBytes())

    val lagging = log.read(1)
    assertEquals("gap", lagging.status)
    assertEquals(2L, lagging.truncatedBefore)
    assertEquals(1L, lagging.dropped)
    assertEquals(2L, lagging.chunks.first().seq)
    assertEquals(3L, lagging.next)
    assertNull(log.read(2).truncatedBefore)
  }

  @Test
  fun `cursors are independent and paging works`() {
    val log = SeqLog("s2", maxBytes = 1000)
    log.append(StreamKind.stdout, "a")
    log.append(StreamKind.stderr, "b")
    val first = log.read(1)
    assertEquals(2, first.chunks.size)
    assertEquals(3L, first.next)
    // Reading again from the returned cursor sees nothing new, but a second
    // reader that kept the old cursor still sees both chunks.
    assertEquals(0, log.read(first.next).chunks.size)
    assertEquals(2, log.read(1).chunks.size)

    val page = log.read(1, maxChunks = 1)
    assertEquals(1, page.chunks.size)
    assertEquals(2L, page.next)
    assertEquals(2L, log.read(page.next, maxChunks = 1).chunks.first().seq)
  }

  @Test
  fun `chunk cap and oversized chunk rules`() {
    val counted = SeqLog("s3", maxBytes = 1000, maxChunks = 2)
    counted.append(StreamKind.stdout, "1")
    counted.append(StreamKind.stdout, "2")
    counted.append(StreamKind.stdout, "3")
    assertEquals(2, counted.size())
    assertEquals(2L, counted.oldestSeq())

    val tiny = SeqLog("s4", maxBytes = 4)
    tiny.append(StreamKind.stdout, "123456789")
    assertEquals(1, tiny.size())
    tiny.append(StreamKind.stdout, "x")
    assertEquals(1, tiny.size())
    assertEquals(2L, tiny.oldestSeq())
    assertEquals(9L, tiny.droppedBytes())
  }

  @Test
  fun `byte length is UTF-8`() {
    val unicode = SeqLog("s5", maxBytes = 100)
    unicode.append(StreamKind.stdout, "é😀")
    assertEquals(6L, unicode.totalBytes())
  }

  @Test
  fun `delivery window keeps the newest bytes and counts drops`() {
    val window = DeliveryWindow(10)
    assertEquals(OfferResult(4, 0), window.offer(4))
    assertEquals(OfferResult(8, 2), window.offer(8))
    assertEquals(10L, window.pending())
    assertEquals(OfferResult(10, 20), window.offer(20))
    assertEquals(10L, window.pending())
    window.ack(10)
    assertEquals(0L, window.pending())
    window.ack(100)
    assertEquals(0L, window.pending())
    assertEquals(22L, window.dropped())
  }
}
