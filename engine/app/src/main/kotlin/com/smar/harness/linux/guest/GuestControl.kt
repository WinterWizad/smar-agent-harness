package com.smar.harness.linux.guest

import com.smar.harness.linux.contract.Frames
import com.smar.harness.linux.contract.GuestDecode
import com.smar.harness.linux.contract.GuestMessage
import com.smar.harness.linux.contract.GuestMessages
import com.smar.harness.linux.contract.GuestSignal

/**
 * One guest-init control connection.
 *
 * The engine is the server: it sends spawn/input/resize/signal/close and
 * receives output/exit/state/heartbeat/ack. The transport is injected
 * ([GuestChannel]): `android.net.LocalSocket` on the device, a Unix-domain
 * `SocketChannel` on the JVM tests.
 *
 * Frames are decoded incrementally (fragmentation is normal on a stream
 * socket), and the pending buffer is bounded: a guest that never completes a
 * frame is disconnected rather than allowed to grow memory.
 *
 * Commands that target a session are refused unless the session is known to
 * the caller's table ([sessionExists]); spawn is the call that creates it.
 */
interface GuestChannel {
  /** Read into the buffer: bytes read, 0 when nothing is available now, -1 at EOF. */
  fun read(buffer: ByteArray): Int
  fun write(bytes: ByteArray)
  fun close()
}

class GuestControl(
  private val channel: GuestChannel,
  private val sessionExists: (String) -> Boolean = { true },
  private val now: () -> Long = { System.currentTimeMillis() },
) {
  companion object {
    const val MAX_PENDING_BYTES = Frames.MAX_FRAME * 2
  }

  private var pending = ByteArray(0)
  private var closed = false

  fun isClosed(): Boolean = closed

  fun close() {
    if (closed) return
    closed = true
    runCatching { channel.close() }
  }

  /** Encode and send one message. Spawn and heartbeats skip the session check. */
  fun send(message: GuestMessage): Boolean {
    if (closed) return false
    val needsSession = message !is GuestMessage.Spawn && message !is GuestMessage.Heartbeat
    if (needsSession && !sessionExists(message.sessionId)) return false
    // An invalid message is a caller bug: refuse it without killing the link.
    val bytes = try {
      GuestMessages.encode(message)
    } catch (_: Exception) {
      return false
    }
    return try {
      channel.write(bytes)
      true
    } catch (_: Exception) {
      close()
      false
    }
  }

  fun spawn(
    sessionId: String,
    command: List<String>,
    cwd: String,
    env: Map<String, String>,
    cols: Int,
    rows: Int,
    label: String? = null,
  ): Boolean = send(GuestMessage.Spawn(sessionId, command, cwd, env, cols, rows, label))

  fun input(sessionId: String, data: ByteArray): Boolean = send(GuestMessage.Input(sessionId, data))

  fun resize(sessionId: String, cols: Int, rows: Int): Boolean = send(GuestMessage.Resize(sessionId, cols, rows))

  fun signal(sessionId: String, signal: GuestSignal): Boolean = send(GuestMessage.Signal(sessionId, signal))

  fun closeSession(sessionId: String): Boolean = send(GuestMessage.Close(sessionId, null))

  fun heartbeat(sessionId: String): Boolean = send(GuestMessage.Heartbeat(sessionId, now()))

  fun ack(sessionId: String, seq: Long): Boolean = send(GuestMessage.Ack(sessionId, seq))

  /**
   * Read what is available and return up to [maxFrames] complete messages.
   * A malformed frame (other than "incomplete") closes the connection: the
   * stream cannot be trusted after it.
   */
  fun receive(maxFrames: Int = 16): List<GuestMessage> {
    val messages = mutableListOf<GuestMessage>()
    if (closed) return messages
    val scratch = ByteArray(8192)
    while (messages.size < maxFrames) {
      var progressed = true
      while (progressed && messages.size < maxFrames) {
        progressed = false
        when (val decoded = GuestMessages.decode(pending)) {
          is GuestDecode.Ok -> {
            messages.add(decoded.message)
            pending = pending.copyOfRange(decoded.consumed, pending.size)
            progressed = true
          }
          is GuestDecode.Invalid -> {
            if (decoded.reason != "incomplete") {
              close()
              return messages
            }
          }
        }
      }
      if (messages.size >= maxFrames) break
      val count = try {
        channel.read(scratch)
      } catch (_: Exception) {
        close()
        return messages
      }
      if (count < 0) {
        close()
        break
      }
      if (count == 0) break
      if (pending.size + count > MAX_PENDING_BYTES) {
        close()
        break
      }
      pending += scratch.copyOf(count)
    }
    return messages
  }
}
