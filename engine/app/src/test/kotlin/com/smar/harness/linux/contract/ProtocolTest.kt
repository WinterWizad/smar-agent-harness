package com.smar.harness.linux.contract

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Parity checks for the protocol mirror (see mobile terminal-protocol-check.ts). */
class ProtocolTest {
  private fun <S> reachable(machine: StateMachine<S>): Set<S> {
    val reached = linkedSetOf(machine.initial)
    val queue = ArrayDeque<S>(listOf(machine.initial))
    while (queue.isNotEmpty()) {
      val state = queue.removeFirst()
      for (next in machine.table[state].orEmpty()) {
        if (reached.add(next)) queue.add(next)
      }
    }
    return reached
  }

  private fun <S> checkMachine(machine: StateMachine<S>, terminal: Set<S>) {
    val reached = reachable(machine)
    for (state in machine.states) assertTrue("$state is unreachable", reached.contains(state))
    for (state in machine.states) {
      assertEquals("$state terminal?", terminal.contains(state), machine.isTerminal(state))
    }
  }

  @Test
  fun `every machine is reachable and has the expected terminal states`() {
    checkMachine(Machines.session, setOf(SessionState.closed))
    checkMachine(Machines.turnLease, setOf(TurnLeaseState.completed, TurnLeaseState.cancelled, TurnLeaseState.expired))
    checkMachine(Machines.provisioning, emptySet())
    checkMachine(Machines.packInstall, setOf(PackInstallState.removed))
    checkMachine(Machines.importBatch, setOf(ImportBatchState.source_cleaned))
    checkMachine(Machines.approval, setOf(ApprovalState.denied, ApprovalState.expired, ApprovalState.invalidated))
    checkMachine(
      Machines.browserAction,
      setOf(
        BrowserActionState.done,
        BrowserActionState.timeout,
        BrowserActionState.cancelled,
        BrowserActionState.stale,
        BrowserActionState.user_taken_over,
      ),
    )
  }

  @Test
  fun `key transitions match the TypeScript spec`() {
    assertTrue(Machines.session.canTransition(SessionState.running, SessionState.detached))
    assertTrue(Machines.session.canTransition(SessionState.detached, SessionState.running))
    assertFalse(Machines.session.canTransition(SessionState.closed, SessionState.running))
    assertTrue(Machines.provisioning.canTransition(ProvisioningState.ready, ProvisioningState.downloading))
    assertFalse(Machines.provisioning.canTransition(ProvisioningState.downloading, ProvisioningState.activating))
    assertTrue(Machines.approval.canTransition(ApprovalState.approved, ApprovalState.expired))
    assertFalse(Machines.approval.canTransition(ApprovalState.approved, ApprovalState.denied))
    assertTrue(Machines.importBatch.canTransition(ImportBatchState.verified, ImportBatchState.applied))
    assertFalse(Machines.importBatch.canTransition(ImportBatchState.applied, ImportBatchState.failed))
  }

  @Test
  fun `retry classes follow the taxonomy`() {
    assertEquals(RetryClass.transient, ErrorCode.BUSY.retry)
    assertEquals(RetryClass.idempotent, ErrorCode.TIMEOUT.retry)
    assertEquals(RetryClass.never, ErrorCode.PERMISSION_DENIED.retry)
    assertEquals(RetryClass.never, ErrorCode.QUOTA_EXCEEDED.retry)
    assertEquals(RetryClass.transient, ErrorCode.ENGINE_EPOCH_CHANGED.retry)
  }

  @Test
  fun `limit constants are consistent`() {
    assertTrue(Limits.TURN_LEASE_EXPIRY_MS > Limits.TURN_LEASE_HEARTBEAT_MS)
    assertTrue(Limits.BRIDGE_TOTAL_BYTES >= Limits.BATCH_MAX_BYTES)
    assertTrue(Limits.STORAGE_SOFT_BUDGET_BYTES > Limits.DEVICE_FREE_RESERVE_BYTES)
    assertTrue(Limits.MAX_GUEST_PROCESSES >= Limits.MAX_SESSIONS)
  }
}
