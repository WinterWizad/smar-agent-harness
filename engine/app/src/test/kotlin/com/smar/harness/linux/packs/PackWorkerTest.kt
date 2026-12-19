package com.smar.harness.linux.packs

import java.util.concurrent.Executor
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Single-worker queue, progress events and cancellation. */
class PackWorkerTest {
  private class ManualExecutor : Executor {
    val tasks = mutableListOf<Runnable>()
    override fun execute(command: Runnable) {
      tasks.add(command)
    }

    fun runNext() {
      tasks.removeAt(0).run()
    }
  }

  private val sync = Executor { task -> task.run() }

  @Test
  fun `a job runs and reports its progress`() {
    val events = mutableListOf<PackJobState>()
    val calls = mutableListOf<String>()
    val worker = PackWorker(
      runner = { packId, kind, _, _ ->
        calls.add("$kind:$packId")
        PackJobResult.Ok("installed")
      },
      executor = sync,
      onEvent = { events.add(it.state) },
      now = { 1L },
    )
    val job = worker.install("node")!!
    assertEquals(PackJobState.done, job.state)
    assertEquals("installed", job.message)
    assertEquals(listOf("install:node"), calls)
    assertEquals(listOf(PackJobState.queued, PackJobState.running, PackJobState.done), events)
  }

  @Test
  fun `a failed or thrown runner marks the job failed`() {
    val failed = PackWorker({ _, _, _, _ -> PackJobResult.Failed("download broke") }, executor = sync)
    assertEquals(PackJobState.failed, failed.install("node")!!.state)
    assertEquals("download broke", failed.job("pack-job-1")!!.message)

    val thrown = PackWorker({ _, _, _, _ -> throw IllegalStateException("boom") }, executor = sync)
    assertEquals(PackJobState.failed, thrown.install("node")!!.state)
    assertEquals("boom", thrown.job("pack-job-1")!!.message)
  }

  @Test
  fun `a queued job can be cancelled before it runs`() {
    var calls = 0
    val executor = ManualExecutor()
    val worker = PackWorker({ _, _, _, _ ->
      calls += 1
      PackJobResult.Ok("installed")
    }, executor = executor)
    val job = worker.install("node")!!
    assertTrue(worker.cancel(job.jobId))
    assertEquals(PackJobState.cancelled, worker.job(job.jobId)!!.state)
    executor.runNext()
    assertEquals(0, calls)
    assertFalse(worker.cancel(job.jobId))
  }

  @Test
  fun `a running job sees cancellation`() {
    val executor = ManualExecutor()
    lateinit var worker: PackWorker
    val seen = mutableListOf<Boolean>()
    worker = PackWorker({ _, _, _, cancelled ->
      worker.cancel("pack-job-1")
      seen.add(cancelled())
      PackJobResult.Cancelled
    }, executor = executor)
    worker.install("node")
    executor.runNext()
    assertEquals(listOf(true), seen)
    assertEquals(PackJobState.cancelled, worker.job("pack-job-1")!!.state)
  }

  @Test
  fun `too many active jobs are refused`() {
    val executor = ManualExecutor()
    val worker = PackWorker({ _, _, _, _ -> PackJobResult.Ok("installed") }, executor = executor, maxActive = 1)
    assertTrue(worker.install("node") != null)
    assertNull(worker.install("python"))
  }

  @Test
  fun `finished jobs are trimmed`() {
    val worker = PackWorker({ _, _, _, _ -> PackJobResult.Ok("installed") }, executor = sync, maxJobs = 2)
    worker.install("a")
    worker.install("b")
    worker.install("c")
    assertEquals(listOf("b", "c"), worker.jobs().map { it.packId })
  }

  @Test
  fun `remove jobs share the same queue`() {
    val kinds = mutableListOf<PackJobKind>()
    val worker = PackWorker({ packId, kind, _, _ ->
      kinds.add(kind)
      PackJobResult.Ok("removed")
    }, executor = sync)
    worker.remove("node")
    assertEquals(listOf(PackJobKind.remove), kinds)
  }
}
