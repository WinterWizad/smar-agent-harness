package com.smar.harness.linux.guest

import com.smar.harness.linux.contract.GuestDecode
import com.smar.harness.linux.contract.GuestMessage
import com.smar.harness.linux.contract.GuestMessages
import com.smar.harness.linux.contract.SessionState
import com.smar.harness.linux.session.ReadOutcome
import com.smar.harness.linux.session.SessionMode
import com.smar.harness.linux.session.SessionSupervisor
import com.smar.harness.linux.session.StartInput
import com.smar.harness.linux.session.StartOutcome
import java.net.InetSocketAddress
import java.nio.ByteBuffer
import java.nio.channels.ServerSocketChannel
import java.nio.channels.SocketChannel
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** Two guest-backed sessions over one fake smar-init connection. */
class GuestBootstrapTest {
  private lateinit var server: ServerSocketChannel
  private lateinit var guestSide: SocketChannel
  private lateinit var guestChannel: GuestChannel
  private lateinit var control: GuestControl
  private lateinit var bootstrap: GuestBootstrap

  @Before
  fun setUp() {
    server = ServerSocketChannel.open()
    server.bind(InetSocketAddress("127.0.0.1", 0))
    guestSide = SocketChannel.open()
    guestSide.connect(server.localAddress)
    val engineSide = server.accept()
    engineSide.configureBlocking(false)
    guestSide.configureBlocking(false)
    guestChannel = channelOf(guestSide)
    control = GuestControl(channelOf(engineSide), sessionExists = { it == "s1" || it == "s2" })
    bootstrap = GuestBootstrap(control)
  }

  @After
  fun tearDown() {
    control.close()
    runCatching { guestSide.close() }
    runCatching { server.close() }
  }

  private fun channelOf(socket: SocketChannel): GuestChannel = object : GuestChannel {
    override fun read(buffer: ByteArray): Int = socket.read(ByteBuffer.wrap(buffer))

    override fun write(bytes: ByteArray) {
      val buffer = ByteBuffer.wrap(bytes)
      while (buffer.hasRemaining()) socket.write(buffer)
    }

    override fun close() {
      socket.close()
    }
  }

  private fun send(message: GuestMessage) {
    guestChannel.write(GuestMessages.encode(message))
  }

  private var pending = ByteArray(0)

  private fun next(): GuestMessage? {
    val buffer = ByteArray(8192)
    repeat(400) {
      val decoded = GuestMessages.decode(pending)
      if (decoded is GuestDecode.Ok) {
        pending = pending.copyOfRange(decoded.consumed, pending.size)
        return decoded.message
      }
      val read = guestSide.read(ByteBuffer.wrap(buffer))
      if (read > 0) pending += buffer.copyOf(read)
      else if (read < 0) return null
      else Thread.sleep(5)
    }
    return null
  }

  @Test
  fun `two sessions share one guest connection`() {
    val supervisor = SessionSupervisor(bootstrap.spawner, now = { 1_000L })
    val one = supervisor.start(StartInput(emptyList(), SessionMode.interactive)) as StartOutcome.Ok
    val two = supervisor.start(StartInput(emptyList(), SessionMode.interactive)) as StartOutcome.Ok
    assertEquals("s1", one.sessionId)
    assertEquals("s2", two.sessionId)

    val spawnOne = next() as GuestMessage.Spawn
    val spawnTwo = next() as GuestMessage.Spawn
    assertEquals("s1", spawnOne.sessionId)
    assertEquals("s2", spawnTwo.sessionId)

    send(GuestMessage.Output("s1", "one".toByteArray()))
    send(GuestMessage.Output("s2", "two".toByteArray()))
    send(GuestMessage.Exit("s1", 0, null))
    assertEquals(3, bootstrap.pump())
    supervisor.pump()

    assertEquals("one", (supervisor.read("s1", 1L) as ReadOutcome.Ok).page.chunks.joinToString("") { it.text })
    assertEquals("two", (supervisor.read("s2", 1L) as ReadOutcome.Ok).page.chunks.joinToString("") { it.text })
    assertEquals(SessionState.exited, supervisor.facts("s1")?.status)
    assertEquals(0, supervisor.facts("s1")?.exitCode ?: -1)

    supervisor.input("s2", "ls\n")
    assertTrue((next() as GuestMessage.Input).data.contentEquals("ls\n".toByteArray()))

    // Frames for unknown sessions are ignored, not delivered anywhere.
    send(GuestMessage.Output("s9", "ghost".toByteArray()))
    assertEquals(0, bootstrap.pump())
    assertNull(bootstrap.process("s9"))
  }
}

