package com.smar.harness.linux.contract

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** Parity checks for the frame codec (see the FRAMES block in mobile/scripts/smoke.ts). */
class FramesTest {
  private fun decodeOk(bytes: ByteArray): FrameDecode.Ok {
    val result = Frames.decode(bytes)
    assertTrue("expected ok, got $result", result is FrameDecode.Ok)
    return result as FrameDecode.Ok
  }

  private fun invalid(bytes: ByteArray): FrameError = (Frames.decode(bytes) as FrameDecode.Invalid).reason

  @Test
  fun `every frame type round trips`() {
    for (type in GuestFrameType.entries) {
      assertEquals(type, Frames.typeFromCode(Frames.typeCode(type)))
      val payload = "payload-$type".toByteArray()
      val encoded = Frames.encode(GuestFrame(type, "sess-1", payload))
      val decoded = decodeOk(encoded)
      assertEquals(type, decoded.frame.type)
      assertEquals("sess-1", decoded.frame.sessionId)
      assertArrayEquals(payload, decoded.frame.payload)
      assertEquals(encoded.size, decoded.consumed)
    }
  }

  @Test
  fun `fragmented frames decode only when complete`() {
    val encoded = Frames.encode(GuestFrame(GuestFrameType.output, "s1", "hello".toByteArray()))
    for (end in 1..encoded.size) {
      val result = Frames.decode(encoded.copyOfRange(0, end))
      if (end < encoded.size) {
        assertEquals("length $end", FrameError.incomplete, (result as FrameDecode.Invalid).reason)
      } else {
        assertEquals("s1", (result as FrameDecode.Ok).frame.sessionId)
      }
    }
  }

  @Test
  fun `pipelined frames are split by consumed`() {
    val first = Frames.encode(GuestFrame(GuestFrameType.input, "a", byteArrayOf(1)))
    val second = Frames.encode(GuestFrame(GuestFrameType.exit, "", byteArrayOf()))
    val joined = first + second
    val one = decodeOk(joined)
    val two = decodeOk(joined.copyOfRange(one.consumed, joined.size))
    assertEquals(GuestFrameType.exit, two.frame.type)
    assertEquals("", two.frame.sessionId)
  }

  @Test
  fun `oversized payloads are refused`() {
    assertThrows(IllegalArgumentException::class.java) {
      Frames.encode(GuestFrame(GuestFrameType.output, "s1", ByteArray(Frames.MAX_PAYLOAD + 1)))
    }
    val oversized = Frames.encode(GuestFrame(GuestFrameType.output, "s1", byteArrayOf()))
    // The payload length starts after magic/version/type/flags/idLen/id.
    java.nio.ByteBuffer.wrap(oversized, 9 + 2, 4).putInt(Frames.MAX_PAYLOAD + 1)
    assertEquals(FrameError.oversized, invalid(oversized))
  }

  @Test
  fun `malformed headers are rejected`() {
    fun corrupt(mutate: (ByteArray) -> Unit): FrameError {
      val copy = Frames.encode(GuestFrame(GuestFrameType.output, "s1", byteArrayOf(1)))
      mutate(copy)
      return invalid(copy)
    }
    assertEquals(FrameError.bad_magic, corrupt { it[0] = 0 })
    assertEquals(FrameError.bad_version, corrupt { it[4] = 9 })
    assertEquals(FrameError.unknown_type, corrupt { it[5] = 200.toByte() })
    assertEquals(FrameError.bad_session_id, corrupt { it[8] = 65 })
    assertEquals(FrameError.bad_session_id, corrupt { it[9] = '/'.code.toByte() })
    assertEquals(FrameError.incomplete, invalid(byteArrayOf(0x53)))
  }
}
