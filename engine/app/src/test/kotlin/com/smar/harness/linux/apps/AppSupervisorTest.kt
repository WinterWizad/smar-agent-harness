package com.smar.harness.linux.apps

import com.smar.harness.linux.contract.GuestSignal
import com.smar.harness.linux.session.PtyProcess
import com.smar.harness.linux.session.PtySpawner
import com.smar.harness.linux.session.SpawnRequest
import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** JVM unit tests for AppSupervisor static-server fallback and startup error reporting. */
class AppSupervisorTest {
  private class FakeAppPty(
    private val chunks: MutableList<ByteArray> = mutableListOf(),
    var alive: Boolean = true,
    var code: Int? = null,
  ) : PtyProcess {
    override val pid = 99L
    override fun write(bytes: ByteArray) {}
    override fun resize(cols: Int, rows: Int) {}
    override fun signal(signal: GuestSignal) {
      alive = false
    }
    override fun close() {
      alive = false
    }
    override fun read(): ByteArray = if (chunks.isEmpty()) ByteArray(0) else chunks.removeAt(0)
    override fun isAlive(): Boolean = alive
    override fun exitCode(): Int? = code
  }

  @Test
  fun `default static server command includes perl fallback without single quotes`() {
    val cmd = AppSupervisor.defaultStaticServerCommand(4321)
    assertEquals(3, cmd.size)
    assertEquals("/bin/bash", cmd[0])
    assertEquals("-lc", cmd[1])
    val script = cmd[2]
    assertTrue(script.contains("python3 -m http.server 4321 --bind 127.0.0.1"))
    assertTrue(script.contains("busybox httpd"))
    assertTrue(script.contains("perl -e '"))
    assertTrue(script.contains("exit 127"))
    // Ensure the single-quoted perl -e body contains no inner single quotes.
    val perlStart = script.indexOf("perl -e '") + "perl -e '".length
    val perlEnd = script.indexOf("'; else", perlStart)
    assertTrue(perlEnd > perlStart)
    assertFalse(script.substring(perlStart, perlEnd).contains("'"))
  }

  @Test
  fun `python http server manifest command is replaced by the static fallback chain`() {
    assertTrue(AppSupervisor.isPythonHttpServerCommand(listOf("/bin/bash", "-lc", "python3 -m http.server 3000")))
    assertTrue(AppSupervisor.isPythonHttpServerCommand(listOf("python3", "-m", "http.server", "3000")))
    assertFalse(AppSupervisor.isPythonHttpServerCommand(listOf("/bin/bash", "-lc", "node server.js")))
    assertFalse(AppSupervisor.isPythonHttpServerCommand(emptyList()))
  }

  @Test
  fun `start reports clear error line when static server runtime is missing`() {
    val root = Files.createTempDirectory("app-supervisor-test")
    try {
      Files.createDirectories(root.resolve("bill-splitter"))
      val requests = mutableListOf<SpawnRequest>()
      val spawner = PtySpawner { req ->
        requests.add(req)
        FakeAppPty(
          chunks = mutableListOf("No static HTTP server runtime found (tried python3, busybox, perl).\n".toByteArray()),
          alive = false,
          code = 127,
        )
      }
      var clock = 1_000L
      val supervisor = AppSupervisor(
        spawner = spawner,
        appsHostRoot = root,
        now = { clock },
        allocatePort = { 41234 },
        healthProbe = { _, _ -> false },
        sleepMs = { clock += it },
      )

      val outcome = supervisor.start("bill-splitter", overrideName = "Bill Splitter")
      assertTrue(outcome is AppStartOutcome.Error)
      val err = outcome as AppStartOutcome.Error
      assertEquals("FAILED", err.code)
      assertEquals(127, err.exitCode)
      assertTrue(err.message.contains("No static HTTP server runtime found"))
      assertTrue(err.logs.contains("No static HTTP server runtime found"))
      assertEquals(1, requests.size)
      assertTrue(requests[0].command[2].contains("perl -e"))
      assertTrue(requests[0].command[2].startsWith("cd '/home/smar/apps/bill-splitter' && "))
    } finally {
      root.toFile().deleteRecursively()
    }
  }
}
