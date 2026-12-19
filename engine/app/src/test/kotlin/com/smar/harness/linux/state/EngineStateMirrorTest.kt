package com.smar.harness.linux.state

import com.smar.harness.linux.contract.FileLedgerStore
import com.smar.harness.linux.contract.Limits
import com.smar.harness.linux.contract.RootfsRef
import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Load validation, repair and crash reconciliation of the engine mirror. */
class EngineStateMirrorTest {
  private class MemoryStore(var text: String? = null) : MirrorStore {
    override fun read(): String? = text
    override fun write(text: String) {
      this.text = text
    }
  }

  private var clock = 1_000L

  private fun mirror(store: MirrorStore) = EngineStateMirror(store, now = { clock })

  @Test
  fun `a missing file starts from defaults and is persisted`() {
    val store = MemoryStore()
    val load = mirror(store).load("epoch-1")
    assertEquals("epoch-1", load.mirror.epoch)
    assertEquals(0, load.discarded)
    assertTrue(load.repaired.isEmpty())
    assertTrue(store.text != null)
    assertEquals(load.mirror, mirror(store).load("epoch-1").mirror)
  }

  @Test
  fun `settings round-trip and are clamped to the contract bounds`() {
    val store = MemoryStore()
    val first = mirror(store)
    first.load("e1")
    val updated = first.updateSettings(
      MirroredSettings(terminalEnabled = false, browserAutomation = true, maxSessions = 99, storageBudgetBytes = 1),
    )
    assertEquals(Limits.MAX_SESSIONS, updated.settings.maxSessions)
    assertEquals(EngineStateMirror.MIN_STORAGE_BYTES, updated.settings.storageBudgetBytes)

    val reread = mirror(store).load("e1")
    assertEquals(updated.settings, reread.mirror.settings)
    assertEquals(false, reread.mirror.settings.terminalEnabled)
    assertEquals(true, reread.mirror.settings.browserAutomation)
  }

  @Test
  fun `a corrupt file is discarded and replaced by defaults`() {
    val store = MemoryStore("not json")
    val load = mirror(store).load("e1")
    assertEquals(1, load.discarded)
    assertEquals("e1", load.mirror.epoch)
    // The defaults were written back, so the next load is clean.
    assertEquals(0, mirror(store).load("e1").discarded)
  }

  @Test
  fun `an unsupported version is discarded`() {
    val store = MemoryStore("""{"version":99,"epoch":"e1"}""")
    assertEquals(1, mirror(store).load("e1").discarded)
  }

  @Test
  fun `a partial file is repaired field by field`() {
    val store = MemoryStore(
      """{"version":1,"epoch":"old","protocolVersion":-5,"rootfs":{"version":"","schema":-1,"path":""},"settings":{"maxSessions":99,"storageBudgetBytes":1},"updatedAt":5}""",
    )
    val load = mirror(store).load("new-epoch", rootfsExists = { true })
    assertTrue(load.repaired.contains("epoch"))
    assertTrue(load.repaired.contains("protocolVersion"))
    assertTrue(load.repaired.contains("rootfs"))
    assertTrue(load.repaired.contains("settings"))
    assertEquals("new-epoch", load.mirror.epoch)
    assertEquals(0, load.mirror.protocolVersion)
    assertNull(load.mirror.rootfs)
    assertEquals(Limits.MAX_SESSIONS, load.mirror.settings.maxSessions)
    assertEquals(EngineStateMirror.MIN_STORAGE_BYTES, load.mirror.settings.storageBudgetBytes)

    val again = mirror(store).load("new-epoch")
    assertTrue(again.repaired.isEmpty())
  }

  @Test
  fun `a vanished rootfs pointer is cleared`() {
    val store = MemoryStore()
    val first = mirror(store)
    first.load("e1")
    first.setRootfs(RootfsRef("1.0", 1, "/data/rootfs/1.0"))

    val kept = mirror(store).load("e1", rootfsExists = { true })
    assertEquals("1.0", kept.mirror.rootfs?.version)

    val cleared = mirror(store).load("e1", rootfsExists = { false })
    assertNull(cleared.mirror.rootfs)
    assertTrue(cleared.repaired.contains("rootfs"))
    assertNull(mirror(store).load("e1", rootfsExists = { false }).mirror.rootfs)
  }

  @Test
  fun `a stale epoch is adopted and persisted`() {
    val store = MemoryStore()
    mirror(store).load("old-epoch")
    val load = mirror(store).load("new-epoch")
    assertEquals("new-epoch", load.mirror.epoch)
    assertTrue(load.repaired.contains("epoch"))
    assertEquals("new-epoch", mirror(store).load("new-epoch").mirror.epoch)
  }

  @Test
  fun `protocol and rootfs updates persist across instances`() {
    val store = MemoryStore()
    val first = mirror(store)
    first.load("e1")
    first.setProtocol(3, "0.2.0")
    first.setRootfs(RootfsRef("1.0", 1, "/data/rootfs/1.0"))

    val reloaded = mirror(store).load("e1")
    assertEquals(3, reloaded.mirror.protocolVersion)
    assertEquals("0.2.0", reloaded.mirror.engineVersion)
    assertEquals("/data/rootfs/1.0", reloaded.mirror.rootfs?.path)
  }

  @Test
  fun `the file-backed store keeps the mirror across instances`() {
    val dir = Files.createTempDirectory("engine-mirror")
    try {
      val file = dir.resolve("state/engine.json")
      fun fileStore() = object : MirrorStore {
        private val inner = FileLedgerStore(file)
        override fun read(): String? = inner.read()
        override fun write(text: String) = inner.write(text)
      }
      val first = mirror(fileStore())
      first.load("e1")
      first.updateSettings(MirroredSettings(maxSessions = 2))
      val reloaded = mirror(fileStore()).load("e1")
      assertEquals(2, reloaded.mirror.settings.maxSessions)
    } finally {
      dir.toFile().deleteRecursively()
    }
  }
}
