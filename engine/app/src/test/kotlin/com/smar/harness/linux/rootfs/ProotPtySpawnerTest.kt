package com.smar.harness.linux.rootfs

import com.smar.harness.linux.contract.GuestSignal
import com.smar.harness.linux.contract.RootfsRef
import com.smar.harness.linux.session.PtyProcess
import com.smar.harness.linux.session.PtySpawner
import com.smar.harness.linux.session.SpawnRequest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** Sessions are launched through PRoot on the active rootfs. */
class ProotPtySpawnerTest {
  private class FakeProcess : PtyProcess {
    override val pid = 5L
    override fun write(bytes: ByteArray) {}
    override fun resize(cols: Int, rows: Int) {}
    override fun signal(signal: GuestSignal) {}
    override fun close() {}
    override fun read(): ByteArray = ByteArray(0)
    override fun isAlive(): Boolean = true
    override fun exitCode(): Int? = null
  }

  private class CapturingSpawner : PtySpawner {
    var captured: SpawnRequest? = null
    override fun spawn(request: SpawnRequest): PtyProcess {
      captured = request
      return FakeProcess()
    }
  }

  private val config = ProotConfig(
    prootBinary = "/data/data/com.smar.harness.linux/files/proot",
    homePath = "/data/data/com.smar.harness.linux/files/home",
    toolsPath = "/data/data/com.smar.harness.linux/files/tools",
    tmpPath = "/data/data/com.smar.harness.linux/files/tmp",
  )

  private fun request() = SpawnRequest(
    "s1",
    listOf("/bin/bash", "-l"),
    "/home/smar",
    mapOf("TERM" to "xterm-256color"),
    80,
    24,
  )

  @Test
  fun `a session runs inside the active rootfs`() {
    val delegate = CapturingSpawner()
    val spawner = ProotPtySpawner(delegate, config, { RootfsRef("1.0", 1, "/data/rootfs/1.0") })
    spawner.spawn(request())
    val captured = delegate.captured!!
    assertEquals("/data/data/com.smar.harness.linux/files/proot", captured.command.first())
    assertTrue(captured.command.windowed(2).contains(listOf("-r", "/data/rootfs/1.0")))
    assertEquals(listOf("/bin/bash", "-l"), captured.command.takeLast(2))
    assertEquals("/", captured.cwd)
    // Guest environment and the session environment are both present.
    assertEquals("/home/smar", captured.env["HOME"])
    assertEquals("xterm-256color", captured.env["TERM"])
  }

  @Test
  fun `without an active rootfs nothing spawns`() {
    val spawner = ProotPtySpawner(CapturingSpawner(), config, { null })
    assertThrows(IllegalStateException::class.java) { spawner.spawn(request()) }
  }
}
