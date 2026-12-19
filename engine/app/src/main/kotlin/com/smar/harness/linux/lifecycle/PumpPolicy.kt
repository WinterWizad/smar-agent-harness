package com.smar.harness.linux.lifecycle

/** Inputs for the pump decision. */
data class PumpInput(val sessions: Int, val activeJobs: Int, val connected: Boolean)

sealed class PumpDecision {
  /** Keep pumping every [intervalMs]. */
  data class Pump(val intervalMs: Long) : PumpDecision()

  /** Nothing to read: stop the loop. */
  object Idle : PumpDecision()
}

/** Fast enough to feel live while a job runs, slow enough to be cheap for idle shells. */
const val PUMP_ACTIVE_INTERVAL_MS = 250L
const val PUMP_IDLE_INTERVAL_MS = 1000L

/**
 * Should the engine keep draining PTY output?
 *
 *  - no guest connection -> idle;
 *  - no session and no job -> idle;
 *  - a job is active -> pump fast (output is being produced);
 *  - only idle shells -> pump slowly (the user may still type).
 */
fun decidePump(input: PumpInput): PumpDecision {
  if (!input.connected) return PumpDecision.Idle
  val sessions = maxOf(0, input.sessions)
  val jobs = maxOf(0, input.activeJobs)
  if (sessions == 0 && jobs == 0) return PumpDecision.Idle
  return PumpDecision.Pump(if (jobs > 0) PUMP_ACTIVE_INTERVAL_MS else PUMP_IDLE_INTERVAL_MS)
}
