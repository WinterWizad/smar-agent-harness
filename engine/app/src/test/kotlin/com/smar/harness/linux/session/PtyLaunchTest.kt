package com.smar.harness.linux.session

import com.smar.harness.linux.contract.GuestSignal
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

/** Host-JVM checks for the native PTY mapping (the PTY itself runs on the device). */
class PtyLaunchTest {
  private val request = SpawnRequest(
    "s1",
    listOf("/bin/bash", "-l"),
    "/home/smar",
    mapOf("TERM" to "xterm-256color"),
    80,
    24,
  )

  @Test
  fun `a valid request maps to native arguments`() {
    val launch = launchFor(request)
    assertEquals(listOf("/bin/bash", "-l"), launch.argv)
    assertEquals("/home/smar", launch.cwd)
    assertEquals(listOf("TERM=xterm-256color"), launch.env)
    assertEquals(80, launch.cols)
    assertEquals(24, launch.rows)
  }

  @Test
  fun `unsafe requests are refused`() {
    assertThrows(IllegalArgumentException::class.java) { launchFor(request.copy(command = emptyList())) }
    assertThrows(IllegalArgumentException::class.java) { launchFor(request.copy(command = listOf("bash"))) }
    assertThrows(IllegalArgumentException::class.java) { launchFor(request.copy(cwd = "relative")) }
    assertThrows(IllegalArgumentException::class.java) { launchFor(request.copy(cwd = "/home/../etc")) }
    assertThrows(IllegalArgumentException::class.java) { launchFor(request.copy(cols = 0)) }
  }

  @Test
  fun `signals map to POSIX numbers`() {
    assertEquals(2, signalNumber(GuestSignal.INT))
    assertEquals(9, signalNumber(GuestSignal.KILL))
    assertEquals(15, signalNumber(GuestSignal.TERM))
  }
}
