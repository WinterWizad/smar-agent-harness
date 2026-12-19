package com.smar.harness.linux.guest

import com.smar.harness.linux.contract.GuestMessage
import com.smar.harness.linux.contract.GuestSignal
import com.smar.harness.linux.contract.SessionState
import com.smar.harness.linux.session.PtyProcess

/**
 * A [PtyProcess] whose process lives inside the guest: input/resize/signal/
 * close become guest frames, and output/exit/state messages received by
 * [GuestControl] fill a bounded per-session queue.
 *
 * There is no Android pid for a guest process, so [pid] is 0. Liveness and the
 * exit code come from the guest's own exit/state messages; the engine treats
 * them as advisory (the supervisor's bounds and ownership rules still apply).
 */
class GuestPtyProcess(
  private val control: GuestControl,
  private val sessionId: String,
  private val maxQueuedBytes: Int = 256 * 1024,
) : PtyProcess {
  private val output = ArrayDeque<ByteArray>()
  private var queuedBytes = 0
  private var droppedBytes = 0L
  private var alive = true
  private var code: Int? = null
  private var closed = false

  override val pid: Long = 0

  /**
   * Feed one message already received by the shared [GuestControl].
   * Returns false when it belongs to another session (the demultiplexer
   * in GuestBootstrap drops it).
   */
  fun accept(message: GuestMessage): Boolean {
    if (message.sessionId != sessionId) return false
    when (message) {
      is GuestMessage.Output -> enqueue(message.data)
      is GuestMessage.Exit -> {
        alive = false
        code = message.code
      }
      is GuestMessage.State -> {
        if (message.status == SessionState.exited || message.status == SessionState.killed || message.status == SessionState.failed) {
          alive = false
        }
      }
      else -> Unit
    }
    return true
  }

  private fun enqueue(data: ByteArray) {
    if (data.isEmpty()) return
    if (data.size > maxQueuedBytes) {
      droppedBytes += data.size
      return
    }
    while (queuedBytes + data.size > maxQueuedBytes && output.isNotEmpty()) {
      val removed = output.removeFirst()
      queuedBytes -= removed.size
      droppedBytes += removed.size
    }
    output.addLast(data)
    queuedBytes += data.size
  }

  override fun read(): ByteArray {
    val next = output.removeFirstOrNull() ?: return ByteArray(0)
    queuedBytes -= next.size
    return next
  }

  override fun write(bytes: ByteArray) {
    control.input(sessionId, bytes)
  }

  override fun resize(cols: Int, rows: Int) {
    control.resize(sessionId, cols, rows)
  }

  override fun signal(signal: GuestSignal) {
    control.signal(sessionId, signal)
  }

  override fun close() {
    if (closed) return
    closed = true
    control.closeSession(sessionId)
  }

  override fun isAlive(): Boolean = alive

  override fun exitCode(): Int? = code

  fun droppedBytes(): Long = droppedBytes

  fun queuedBytes(): Int = queuedBytes
}
