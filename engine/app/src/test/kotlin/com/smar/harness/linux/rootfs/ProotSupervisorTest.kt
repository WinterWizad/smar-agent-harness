package com.smar.harness.linux.rootfs

import com.smar.harness.linux.contract.JournalState
import com.smar.harness.linux.contract.JournalStore
import com.smar.harness.linux.contract.ProvisioningJournal
import com.smar.harness.linux.contract.ProvisioningState
import com.smar.harness.linux.contract.RootfsRef
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** PRoot launch construction and lifecycle (execution is the device gate). */
class ProotSupervisorTest {
  private class MemoryStore(var text: String? = null) : JournalStore {
    override fun read(): String? = text
    override fun write(text: String) {
      this.text = text
    }
  }

  private class FakeProot : ProotProcess {
    override val pid = 99L
    var alive = true
    var destroyed = false
    override fun destroy() {
      destroyed = true
      alive = false
    }
    override fun isAlive(): Boolean = alive
    override fun exitCode(): Int? = if (alive) null else 0
  }

  private fun readyJournal(active: RootfsRef? = RootfsRef("1.0", 1, "/data/rootfs/1.0")): ProvisioningJournal {
    val store = MemoryStore()
    if (active != null) {
      store.text = ProvisioningJournal.serialize(JournalState("e1", ProvisioningState.ready, active, null, null))
    }
    return ProvisioningJournal.load(store, "e1")
  }

  private val config = ProotConfig(
    prootBinary = "/data/data/com.smar.harness.linux/files/proot",
    homePath = "/data/data/com.smar.harness.linux/files/home",
    toolsPath = "/data/data/com.smar.harness.linux/files/tools",
    tmpPath = "/data/data/com.smar.harness.linux/files/tmp",
  )

  @Test
  fun `the launch binds the environment around the active rootfs`() {
    val rootfs = RootfsRef("1.0", 1, "/data/rootfs/1.0")
    val launch = buildProotLaunch(config, rootfs)
    assertEquals("/data/data/com.smar.harness.linux/files/proot", launch.executable)
    assertEquals(rootfs, launch.rootfs)
    assertEquals(
      listOf(
        "-0", "--link2symlink", "-r", "/data/rootfs/1.0",
        "-b", "/dev:/dev",
        "-b", "/proc:/proc",
        "-b", "/data/data/com.smar.harness.linux/files/home:/home/smar",
        "-b", "/data/data/com.smar.harness.linux/files/tools:/opt/smar",
        "-b", "/data/data/com.smar.harness.linux/files/tmp:/tmp",
        "-w", "/home/smar",
        "/usr/lib/smar/smar-init",
      ),
      launch.arguments,
    )
    assertEquals("/home/smar", launch.environment["HOME"])
    assertEquals("xterm-256color", launch.environment["TERM"])
    assertEquals("/data/data/com.smar.harness.linux/files/tmp", launch.environment["PROOT_TMP_DIR"])
  }

  @Test
  fun `unsafe paths are refused`() {
    val rootfs = RootfsRef("1.0", 1, "/data/rootfs/1.0")
    assertThrows(IllegalArgumentException::class.java) { buildProotLaunch(config.copy(prootBinary = "proot"), rootfs) }
    assertThrows(IllegalArgumentException::class.java) { buildProotLaunch(config.copy(cwd = "/home/../etc"), rootfs) }
    assertThrows(IllegalArgumentException::class.java) {
      buildProotLaunch(config.copy(extraMounts = listOf(ProotMount("/data/x", "../escape"))), rootfs)
    }
    assertThrows(IllegalArgumentException::class.java) { buildProotLaunch(config, RootfsRef("1.0", 1, "relative")) }
  }

  @Test
  fun `the supervisor runs one process and reports its exit`() {
    val fake = FakeProot()
    val supervisor = ProotSupervisor(readyJournal(), { fake })
    assertTrue(supervisor.start(config) is ProotResult.Ok)
    assertEquals(ProotStatus.Running(99L), supervisor.status())
    val second = supervisor.start(config)
    assertTrue(second is ProotResult.Error && second.code == "ALREADY_RUNNING")
    assertTrue(supervisor.stop())
    assertTrue(fake.destroyed)
    assertEquals(ProotStatus.Exited(0), supervisor.status())
    assertEquals(ProotStatus.Stopped, supervisor.status())
  }

  @Test
  fun `no active rootfs means no launch`() {
    val supervisor = ProotSupervisor(readyJournal(active = null), { error("must not launch") })
    val result = supervisor.start(config)
    assertTrue(result is ProotResult.Error && result.code == "NO_ROOTFS")
    assertEquals(ProotStatus.Stopped, supervisor.status())
  }

  @Test
  fun `a launcher failure is reported, not hidden`() {
    val supervisor = ProotSupervisor(readyJournal(), { throw IllegalStateException("no such binary") })
    val result = supervisor.start(config)
    assertTrue(result is ProotResult.Error && result.code == "LAUNCH_FAILED")
    assertEquals(ProotStatus.Stopped, supervisor.status())
  }
}
