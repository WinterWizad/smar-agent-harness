package com.smar.harness.linux.lifecycle

import org.junit.Assert.assertEquals
import org.junit.Test

/** The pump interval matrix. */
class PumpPolicyTest {
  @Test
  fun `nothing connected or nothing running is idle`() {
    assertEquals(PumpDecision.Idle, decidePump(PumpInput(1, 1, connected = false)))
    assertEquals(PumpDecision.Idle, decidePump(PumpInput(0, 0, connected = true)))
    assertEquals(PumpDecision.Idle, decidePump(PumpInput(-2, -1, connected = true)))
  }

  @Test
  fun `an idle shell pumps slowly and a job pumps fast`() {
    assertEquals(PumpDecision.Pump(PUMP_IDLE_INTERVAL_MS), decidePump(PumpInput(1, 0, connected = true)))
    assertEquals(PumpDecision.Pump(PUMP_ACTIVE_INTERVAL_MS), decidePump(PumpInput(1, 1, connected = true)))
    assertEquals(PumpDecision.Pump(PUMP_ACTIVE_INTERVAL_MS), decidePump(PumpInput(0, 3, connected = true)))
  }

  @Test
  fun `the fast interval is the shorter one`() {
    assert(PUMP_ACTIVE_INTERVAL_MS < PUMP_IDLE_INTERVAL_MS)
  }
}
