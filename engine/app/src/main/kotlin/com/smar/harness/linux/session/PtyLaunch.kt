package com.smar.harness.linux.session

import com.smar.harness.linux.contract.GuestSignal

/**
 * Pure launch mapping for the native PTY: what argv/cwd/env/dimensions the
 * JNI layer receives. Host-JVM testable; it never loads native code.
 */
data class PtyLaunch(val argv: List<String>, val cwd: String, val env: List<String>, val cols: Int, val rows: Int)

fun launchFor(request: SpawnRequest): PtyLaunch {
  require(request.command.isNotEmpty()) { "A PTY needs a command." }
  require(request.command.first().startsWith("/")) { "The executable must be an absolute path." }
  require(request.command.all { !it.contains(Char(0)) }) { "Arguments cannot contain NUL." }
  require(request.cwd.startsWith("/") && !request.cwd.split("/").contains("..")) {
    "cwd must be an absolute environment path."
  }
  require(request.cols in 1..1000 && request.rows in 1..1000) { "cols and rows must be 1..1000." }
  val env = request.env.entries.map { "${it.key}=${it.value}" }
  require(env.all { !it.contains(Char(0)) }) { "Environment values cannot contain NUL." }
  return PtyLaunch(request.command, request.cwd, env, request.cols, request.rows)
}

/** Terminal signal name -> POSIX number. */
fun signalNumber(signal: GuestSignal): Int = when (signal) {
  GuestSignal.INT -> 2
  GuestSignal.TERM -> 15
  GuestSignal.KILL -> 9
  GuestSignal.HUP -> 1
  GuestSignal.QUIT -> 3
}
