package com.smar.harness.linux.packs

import java.util.concurrent.Executor
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

enum class PackJobState { queued, running, done, failed, cancelled }

enum class PackJobKind { install, remove }

data class PackJob(
  val jobId: String,
  val packId: String,
  val kind: PackJobKind,
  val state: PackJobState,
  val message: String?,
  val createdAt: Long,
  val updatedAt: Long,
  /** Approval the removal must consume; carried to the worker thread. */
  val approvalId: String? = null,
) {
  val terminal: Boolean get() = state == PackJobState.done || state == PackJobState.failed || state == PackJobState.cancelled
}

sealed class PackJobResult {
  data class Ok(val state: String) : PackJobResult()
  data class Failed(val reason: String) : PackJobResult()
  data object Cancelled : PackJobResult()
}

fun interface PackJobRunner {
  fun run(packId: String, kind: PackJobKind, approvalId: String?, cancelled: () -> Boolean): PackJobResult
}

/**
 * One heavy pack operation at a time, off the Binder thread.
 *
 * [submit] enqueues a job on the single-thread executor and returns its id
 * immediately. A queued job can be cancelled outright; a running one sees
 * [cancel] through its `cancelled` token, which the installer checks between
 * stages and uses to roll back. State changes are published through [onEvent]
 * so the engine can forward them to Power.
 */
class PackWorker(
  private val runner: PackJobRunner,
  private val executor: Executor = Executors.newSingleThreadExecutor(),
  private val onEvent: ((PackJob) -> Unit)? = null,
  private val now: () -> Long = { System.currentTimeMillis() },
  private val maxJobs: Int = 32,
  private val maxActive: Int = 4,
) {
  private val jobs = linkedMapOf<String, PackJob>()
  private val cancelled = mutableSetOf<String>()
  private var nextId = 1

  fun install(packId: String, approvalId: String? = null): PackJob? =
    submit(PackJobKind.install, packId, approvalId)

  fun remove(packId: String, approvalId: String? = null): PackJob? =
    submit(PackJobKind.remove, packId, approvalId)

  @Synchronized
  fun submit(kind: PackJobKind, packId: String, approvalId: String? = null): PackJob? {
    require(SAFE_ID.matches(packId)) { "Unsafe pack id." }
    if (jobs.values.count { !it.terminal } >= maxActive) return null
    val at = now()
    val job = PackJob("pack-job-${nextId}", packId, kind, PackJobState.queued, null, at, at, approvalId)
    nextId += 1
    jobs[job.jobId] = job
    trim()
    publish(job)
    executor.execute { run(job.jobId) }
    return synchronized(this) { jobs[job.jobId] ?: job }
  }

  /** Cancels a queued or running job; false when it already finished. */
  @Synchronized
  fun cancel(jobId: String): Boolean {
    val job = jobs[jobId] ?: return false
    if (job.terminal) return false
    cancelled.add(jobId)
    if (job.state == PackJobState.queued) {
      val next = job.copy(state = PackJobState.cancelled, message = "Cancelled before it ran.", updatedAt = now())
      jobs[jobId] = next
      cancelled.remove(jobId)
      publish(next)
    }
    return true
  }

  @Synchronized
  fun job(jobId: String): PackJob? = jobs[jobId]

  @Synchronized
  fun jobs(): List<PackJob> = jobs.values.toList()

  fun shutdown() {
    (executor as? ExecutorService)?.shutdownNow()
  }

  private fun run(jobId: String) {
    val running = synchronized(this) {
      val job = jobs[jobId] ?: return
      if (job.state != PackJobState.queued) return
      val next = job.copy(state = PackJobState.running, updatedAt = now())
      jobs[jobId] = next
      next
    }
    publish(running)
    val result = try {
      runner.run(running.packId, running.kind, running.approvalId) { synchronized(this) { jobId in cancelled } }
    } catch (error: Exception) {
      PackJobResult.Failed(error.message ?: "pack job failed")
    }
    val finished = synchronized(this) {
      val job = jobs[jobId] ?: return
      val next = when (result) {
        is PackJobResult.Ok -> job.copy(state = PackJobState.done, message = result.state, updatedAt = now())
        is PackJobResult.Failed -> job.copy(
          state = if (jobId in cancelled) PackJobState.cancelled else PackJobState.failed,
          message = result.reason.take(200),
          updatedAt = now(),
        )
        is PackJobResult.Cancelled -> job.copy(state = PackJobState.cancelled, message = "Cancelled.", updatedAt = now())
      }
      jobs[jobId] = next
      cancelled.remove(jobId)
      next
    }
    publish(finished)
  }

  private fun trim() {
    while (jobs.size > maxJobs) {
      val victim = jobs.values.filter { it.terminal }.minByOrNull { it.updatedAt }?.jobId ?: break
      jobs.remove(victim)
    }
  }

  private fun publish(job: PackJob) {
    try {
      onEvent?.invoke(job)
    } catch (_: Exception) {
      // Progress reporting must never break the job.
    }
  }

  companion object {
    private val SAFE_ID = Regex("^[a-z0-9][a-z0-9-]{0,63}$")
  }
}
