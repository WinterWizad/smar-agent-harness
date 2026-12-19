package com.smar.harness.linux.lifecycle

/** Inputs for the engine service decision. Counts are clamped to zero. */
data class ServiceInput(val sessions: Int, val activeJobs: Int)

sealed class ServiceDecision {
  data class Run(val wakeLock: Boolean, val notification: String) : ServiceDecision()
  object Stop : ServiceDecision()
}

/**
 * Foreground service and wake-lock policy (pure):
 *
 *  - the foreground service runs while any session exists or any job is active;
 *  - the partial wake lock is held only while CPU work (a job) is active;
 *  - an idle shell keeps the service and its notification, but not the wake lock;
 *  - nothing exists -> stop the service.
 *
 * Screen lock does not change this: jobs continue while the screen is off.
 */
fun decideService(input: ServiceInput): ServiceDecision {
  val sessions = maxOf(0, input.sessions)
  val jobs = maxOf(0, input.activeJobs)
  if (sessions == 0 && jobs == 0) return ServiceDecision.Stop
  val notification = if (jobs > 0) {
    "$sessions session${if (sessions == 1) "" else "s"}, $jobs job${if (jobs == 1) "" else "s"} running"
  } else {
    "$sessions session${if (sessions == 1) "" else "s"} open"
  }
  return ServiceDecision.Run(wakeLock = jobs > 0, notification = notification)
}
