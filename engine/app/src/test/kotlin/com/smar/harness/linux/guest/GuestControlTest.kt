package com.smar.harness.linux.guest

import com.smar.harness.linux.contract.GuestDecode
import com.smar.harness.linux.contract.GuestMessage
import com.smar.harness.linux.contract.GuestMessages
import com.smar.harness.linux.contract.GuestSignal
import java.net.InetSocketAddress
import java.nio.ByteBuffer
import java.nio.channels.ServerSocketChannel
import java.nio.channels.SocketChannel
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** Guest-init protocol over a real socket pair (loopback TCP on the JVM, LocalSocket on device). */
class GuestControlTest {
  private lateinit var server: ServerSocketChannel
  private lateinit var guestSide: SocketChannel
  private lateinit var engineSide: SocketChannel
  private lateinit var control: GuestControl
  private val known = mutableSetOf<String>()

  @Before
  fun setUp() {
    server = ServerSocketChannel.open()
    server.bind(InetSocketAddress("127.0.0.1", 0))
    guestSide = SocketChannel.open()
    guestSide.connect(server.localAddress)
    engineSide = server.accept()
    engineSide.configureBlocking(false)
    guestSide.configureBlocking(false)
    control = GuestControl(channelOf(engineSide), sessionExists = { it in known }, now = { 5L })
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

  /** Read one message from the guest side, waiting briefly for it to arrive. */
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
  fun `spawn and input reach the guest`() {
    known.add("s1")
    assertTrue(control.spawn("s1", listOf("/bin/bash", "-l"), "/home/smar", emptyMap(), 80, 24, "shell"))
    val spawn = next() as GuestMessage.Spawn
    assertEquals("s1", spawn.sessionId)
    assertEquals(listOf("/bin/bash", "-l"), spawn.command)

    assertTrue(control.input("s1", "ls\n".toByteArray()))
    val input = next() as GuestMessage.Input
    assertTrue(input.data.contentEquals("ls\n".toByteArray()))

    assertTrue(control.signal("s1", GuestSignal.INT))
    assertEquals(GuestSignal.INT, (next() as GuestMessage.Signal).signal)
  }

  @Test
  fun `unknown sessions are refused`() {
    assertFalse(control.input("nope", "x".toByteArray()))
    assertFalse(control.signal("nope", GuestSignal.INT))
    // Spawn is how a session is created, so it is allowed.
    assertTrue(control.spawn("fresh", listOf("/bin/bash"), "/home/smar", emptyMap(), 80, 24))
  }

  @Test
  fun `fragmented guest output is reassembled`() {
    val guest = channelOf(guestSide)
    val encoded = GuestMessages.encode(GuestMessage.Output("s1", "hello".toByteArray()))
    guest.write(encoded.copyOfRange(0, 5))
    assertEquals(0, control.receive().size)
    guest.write(encoded.copyOfRange(5, encoded.size))
    val messages = control.receive()
    assertEquals(1, messages.size)
    assertTrue((messages[0] as GuestMessage.Output).data.contentEquals("hello".toByteArray()))
  }

  @Test
  fun `heartbeats use the injected clock`() {
    // An invalid message is refused without killing the connection.
    assertFalse(control.send(GuestMessage.Heartbeat("", 0)))
    assertFalse(control.isClosed())
    // Heartbeats are engine-wide: no session-table lookup.
    assertTrue(control.heartbeat("hb"))
    assertEquals(5L, (next() as GuestMessage.Heartbeat).at)
  }

  @Test
  fun `a malformed frame closes the connection`() {
    val guest = channelOf(guestSide)
    guest.write(byteArrayOf(0, 1, 2, 3, 4, 5, 6, 7, 8, 9))
    assertEquals(0, control.receive().size)
    assertTrue(control.isClosed())
    assertFalse(control.input("s1", byteArrayOf()))
  }
}



