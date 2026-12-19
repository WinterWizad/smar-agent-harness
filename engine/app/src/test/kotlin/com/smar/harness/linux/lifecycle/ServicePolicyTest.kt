package com.smar.harness.linux.lifecycle

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The foreground-service/wake-lock matrix. */
class ServicePolicyTest {
  @Test
  fun `nothing running stops the service`() {
    assertEquals(ServiceDecision.Stop, decideService(ServiceInput(0, 0)))
    assertEquals(ServiceDecision.Stop, decideService(ServiceInput(-3, -1)))
  }

  @Test
  fun `an idle shell keeps the service without a wake lock`() {
    val decision = decideService(ServiceInput(1, 0))
    assertTrue(decision is ServiceDecision.Run)
    assertEquals(false, (decision as ServiceDecision.Run).wakeLock)
    assertEquals("1 session open", decision.notification)
  }

  @Test
  fun `a running job holds the wake lock`() {
    val decision = decideService(ServiceInput(0, 1))
    assertTrue(decision is ServiceDecision.Run)
    assertEquals(true, (decision as ServiceDecision.Run).wakeLock)
    assertEquals("0 sessions, 1 job running", decision.notification)
  }

  @Test
  fun `many sessions and jobs are reported`() {
    val decision = decideService(ServiceInput(2, 3)) as ServiceDecision.Run
    assertEquals(true, decision.wakeLock)
    assertEquals("2 sessions, 3 jobs running", decision.notification)
  }
}
