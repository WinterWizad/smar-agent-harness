package com.smar.harness.linux.contract

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** Parity checks for the provisioning journal (see PROVISIONING-JOURNAL in mobile/scripts/smoke.ts). */
class ProvisioningJournalTest {
  private class MemoryStore(var text: String? = null) : JournalStore {
    var failNext = false
    override fun read(): String? = text
    override fun write(text: String) {
      if (failNext) {
        failNext = false
        throw IllegalStateException("disk full")
      }
      this.text = text
    }
  }

  private fun rootfs(version: String) = RootfsRef(version, 1, "/data/rootfs/$version")

  @Test
  fun `the swap is guarded and remembers the previous rootfs`() {
    val store = MemoryStore()
    var clock = 1_700_000_000_000L
    val journal = ProvisioningJournal.load(store, "e1") { clock }
    assertEquals(ProvisioningState.idle, journal.stateName())

    assertTrue(journal.start("job-1", rootfs("1.0"), "/data/dl/1.0.tar.zst") is JournalResult.Ok)
    assertEquals(ProvisioningState.downloading, journal.stateName())
    assertTrue(journal.finalize() is JournalResult.Error)
    assertTrue(journal.markVerifying() is JournalResult.Ok)
    assertTrue(journal.markExtracting("/data/tmp/extract") is JournalResult.Ok)

    val blocked = journal.markActivating(2)
    assertTrue(blocked is JournalResult.Error && blocked.code == "SESSIONS_RUNNING")
    assertEquals(ProvisioningState.extracting, journal.stateName())
    assertTrue(journal.markActivating(0) is JournalResult.Ok)

    assertTrue(journal.finalize() is JournalResult.Ok)
    assertEquals(ProvisioningState.ready, journal.stateName())
    assertEquals("1.0", journal.activeRootfs()?.version)
    assertNull(journal.previousRootfs())

    journal.start("job-2", rootfs("1.1"))
    journal.markVerifying()
    journal.markExtracting("/data/tmp/extract-2")
    journal.markActivating(0)
    journal.finalize()
    assertEquals("1.1", journal.activeRootfs()?.version)
    assertEquals("1.0", journal.previousRootfs()?.version)
  }

  @Test
  fun `failed writes publish nothing and committed state persists`() {
    val store = MemoryStore()
    val journal = ProvisioningJournal.load(store, "e1")
    journal.start("job-1", rootfs("1.0"))
    journal.markVerifying()
    journal.markExtracting("/data/tmp/x")
    journal.markActivating(0)
    journal.finalize()
    store.failNext = true
    assertThrows(IllegalStateException::class.java) { journal.start("job-2", rootfs("1.1")) }
    assertEquals("1.0", journal.activeRootfs()?.version)
    assertEquals("1.0", ProvisioningJournal.load(store, "e1").activeRootfs()?.version)
    assertEquals("1.0", ProvisioningJournal.load(store, "e2").activeRootfs()?.version)
  }

  @Test
  fun `recovery decides each interrupted state`() {
    val store = MemoryStore()
    val active = rootfs("2.0")
    val target = rootfs("2.1")

    store.text = ProvisioningJournal.serialize(
      JournalState("e1", ProvisioningState.extracting, active, null, ProvisioningJob("j", target, null, "/data/tmp/x", null, 1)),
    )
    val extracting = ProvisioningJournal.load(store, "e1")
    val extractingPlan = extracting.recover()
    assertEquals(RecoveryAction.discard_extract, extractingPlan.action)
    assertEquals(listOf("/data/tmp/x"), extractingPlan.gcPaths)
    assertEquals(ProvisioningState.failed, extracting.stateName())

    store.text = ProvisioningJournal.serialize(
      JournalState("e1", ProvisioningState.activating, active, null, ProvisioningJob("j", target, null, null, null, 1)),
    )
    val activating = ProvisioningJournal.load(store, "e1")
    assertEquals(RecoveryAction.blocked_activation, activating.recover(1).action)
    assertEquals("2.0", activating.activeRootfs()?.version)
    assertEquals(RecoveryAction.finalize_activation, activating.recover(0).action)
    assertEquals("2.1", activating.activeRootfs()?.version)
    assertEquals("2.0", activating.previousRootfs()?.version)

    // A crash after the swap write is finalized, not redone.
    store.text = ProvisioningJournal.serialize(
      JournalState("e1", ProvisioningState.activating, target, active, ProvisioningJob("j", target, null, null, null, 1)),
    )
    val halfDone = ProvisioningJournal.load(store, "e1")
    assertEquals(RecoveryAction.finalize_activation, halfDone.recover().action)
    assertEquals(ProvisioningState.ready, halfDone.stateName())

    // A crash during reset completes it and reports every path.
    store.text = ProvisioningJournal.serialize(
      JournalState(
        "e1",
        ProvisioningState.resetting,
        active,
        target,
        ProvisioningJob("j", target, "/data/dl/a", "/data/tmp/b", null, 1),
      ),
    )
    val resetting = ProvisioningJournal.load(store, "e1")
    val resetPlan = resetting.recover()
    assertEquals(RecoveryAction.finalize_reset, resetPlan.action)
    assertEquals(4, resetPlan.gcPaths.size)
    assertEquals(ProvisioningState.idle, resetting.stateName())
    assertNull(resetting.activeRootfs())

    // A resumable download keeps its archive.
    store.text = ProvisioningJournal.serialize(
      JournalState("e1", ProvisioningState.downloading, null, null, ProvisioningJob("j", target, "/data/dl/x", null, null, 1)),
    )
    val downloadPlan = ProvisioningJournal.load(store, "e1").recover()
    assertEquals(RecoveryAction.resume_download, downloadPlan.action)
    assertEquals("/data/dl/x", downloadPlan.keepPath)
  }

  @Test
  fun `corrupt journals are refused`() {
    assertThrows(JournalCorruptException::class.java) { ProvisioningJournal.parse("{oops") }
    assertThrows(JournalCorruptException::class.java) {
      ProvisioningJournal.parse("""{"version":99,"epoch":"e1","state":"idle"}""")
    }
    assertThrows(JournalCorruptException::class.java) {
      ProvisioningJournal.parse("""{"version":1,"epoch":"e1","state":"extracting"}""")
    }
  }
}
