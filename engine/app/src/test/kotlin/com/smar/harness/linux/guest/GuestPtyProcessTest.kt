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
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** Guest-backed PtyProcess against a fake smar-init over a socket pair. */
class GuestPtyProcessTest {
  private lateinit var server: ServerSocketChannel
  private lateinit var guestSide: SocketChannel
  private lateinit var guestChannel: GuestChannel
  private lateinit var control: GuestControl
  private lateinit var process: GuestPtyProcess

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
    control = GuestControl(channelOf(engineSide), sessionExists = { it == "s1" })
    process = GuestPtyProcess(control, "s1", maxQueuedBytes = 8192)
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
  fun `only its own session's output is queued`() {
    assertTrue(process.accept(GuestMessage.Output("s1", "hello".toByteArray())))
    assertFalse(process.accept(GuestMessage.Output("s2", "nope".toByteArray())))
    assertEquals("hello", String(process.read()))
    assertEquals("", String(process.read()))
  }

  @Test
  fun `exit updates liveness and the exit code`() {
    assertTrue(process.accept(GuestMessage.State("s1", com.smar.harness.linux.contract.SessionState.running, "bash", 7)))
    assertTrue(process.isAlive())
    assertTrue(process.accept(GuestMessage.Exit("s1", 3, null)))
    assertFalse(process.isAlive())
    assertEquals(3, process.exitCode())
  }

  @Test
  fun `writes map to guest frames`() {
    process.write("ls\n".toByteArray())
    assertTrue((next() as GuestMessage.Input).data.contentEquals("ls\n".toByteArray()))

    process.resize(120, 40)
    val resize = next() as GuestMessage.Resize
    assertEquals(120, resize.cols)
    assertEquals(40, resize.rows)

    process.signal(GuestSignal.INT)
    assertEquals(GuestSignal.INT, (next() as GuestMessage.Signal).signal)

    process.close()
    assertEquals(GuestMessage.Close::class, next()!!::class)
  }

  @Test
  fun `the output queue is bounded and counts drops`() {
    val chunk = ByteArray(4096)
    repeat(8) { process.accept(GuestMessage.Output("s1", chunk)) }
    val first = process.read()
    assertTrue(first.isNotEmpty())
    assertTrue(process.droppedBytes() > 0)
    assertTrue(process.queuedBytes() <= 8192)
    assertArrayEquals(chunk, first)
  }
}

