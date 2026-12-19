package com.smar.harness.linux.guest

import com.smar.harness.linux.session.PtySpawner
import com.smar.harness.linux.session.SpawnRequest

/**
 * One guest-init connection serving many sessions.
 *
 * smar-init is a single process hosting every PTY, so exactly one component
 * may read from the connection: if each session read for itself, one session's
 * consumer would steal another's frames. This bootstrap owns that read loop,
 * routes messages to the session they belong to, and exposes a [PtySpawner]
 * so the SessionSupervisor creates guest-backed sessions like any other.
 */
class GuestBootstrap(
  private val control: GuestControl,
  private val maxQueuedBytesPerSession: Int = 256 * 1024,
) {
  private val processes = linkedMapOf<String, GuestPtyProcess>()

  val spawner: PtySpawner = PtySpawner { request: SpawnRequest ->
    val process = GuestPtyProcess(control, request.sessionId, maxQueuedBytesPerSession)
    processes[request.sessionId] = process
    if (!control.spawn(request.sessionId, request.command, request.cwd, request.env, request.cols, request.rows)) {
      processes.remove(request.sessionId)
      throw IllegalStateException("Could not send the spawn frame to smar-init.")
    }
    process
  }

  fun process(sessionId: String): GuestPtyProcess? = processes[sessionId]

  /** Route available guest frames to their sessions. Returns handled frames. */
  fun pump(): Int {
    var handled = 0
    for (message in control.receive()) {
      val process = processes[message.sessionId] ?: continue
      if (process.accept(message)) handled += 1
    }
    return handled
  }
}
