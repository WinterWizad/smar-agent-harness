package com.smar.harness.linux.contract

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** Parity checks for the guest message model (see GUEST-MESSAGES in mobile/scripts/smoke.ts). */
class GuestMessagesTest {
  @Test
  fun `every message round trips`() {
    val messages = listOf(
      GuestMessage.Spawn("s1", listOf("bash", "-l"), "/home/smar", mapOf("TERM" to "xterm-256color"), 80, 24, "shell"),
      GuestMessage.Input("s1", "ls\n".toByteArray()),
      GuestMessage.Resize("s1", 120, 40),
      GuestMessage.Signal("s1", GuestSignal.INT),
      GuestMessage.Close("s1", 0),
      GuestMessage.Output("s1", "file.txt\n".toByteArray()),
      GuestMessage.Exit("s1", 1, "TERM"),
      GuestMessage.State("s1", SessionState.running, "bash", 42),
      GuestMessage.Heartbeat("s1", 123),
      GuestMessage.Ack("s1", 7),
    )
    for (message in messages) {
      val decoded = GuestMessages.decode(GuestMessages.encode(message))
      assertTrue("$message -> $decoded", decoded is GuestDecode.Ok)
      assertEquals(message, (decoded as GuestDecode.Ok).message)
    }
    assertEquals(messages.size, messages.map { it::class }.toSet().size)
  }

  @Test
  fun `wrong session and malformed payloads are refused`() {
    val encoded = GuestMessages.encode(GuestMessage.Input("s1", "x".toByteArray()))
    assertEquals("wrong-session", (GuestMessages.decode(encoded, "other") as GuestDecode.Invalid).reason)

    fun invalid(type: GuestFrameType, payload: String): String =
      (GuestMessages.decode(Frames.encode(GuestFrame(type, "s1", payload.toByteArray()))) as GuestDecode.Invalid).reason

    assertEquals("malformed-payload", invalid(GuestFrameType.resize, """{"cols":0,"rows":10}"""))
    assertEquals("malformed-payload", invalid(GuestFrameType.resize, "not json"))
    assertEquals("malformed-payload", invalid(GuestFrameType.ack, """{"seq":-1}"""))

    val noSession =
      GuestMessages.decode(Frames.encode(GuestFrame(GuestFrameType.heartbeat, "", """{"at":1}""".toByteArray())))
    assertEquals("malformed-payload", (noSession as GuestDecode.Invalid).reason)
  }

  @Test
  fun `encoding refuses what decoding would reject`() {
    assertThrows(IllegalStateException::class.java) {
      GuestMessages.encode(GuestMessage.Spawn("s1", emptyList(), null, null, 80, 24, null))
    }
    assertThrows(IllegalStateException::class.java) {
      GuestMessages.encode(GuestMessage.Spawn("s1", listOf("bash"), "relative", null, 80, 24, null))
    }
  }

  @Test
  fun `truncated frames ask for more bytes`() {
    val encoded = GuestMessages.encode(GuestMessage.Ack("s1", 1))
    assertEquals("incomplete", (GuestMessages.decode(encoded.copyOfRange(0, 6)) as GuestDecode.Invalid).reason)
  }
}
