package com.smar.harness.linux.session

import com.smar.harness.linux.contract.GuestSignal

/**
 * NDK/JNI PTY backend (see app/src/main/cpp/pty_bridge.c).
 *
 * The native library is loaded only when the engine actually spawns a process.
 * Host JVM tests cover launchFor/signalNumber; the PTY itself is exercised on
 * the device.
 */
object NativePtySpawner : PtySpawner {
  init {
    System.loadLibrary("smarpty")
  }

  override fun spawn(request: SpawnRequest): PtyProcess {
    val launch = launchFor(request)
    val handle = nativeSpawn(
      launch.argv.toTypedArray(),
      launch.cwd,
      launch.env.toTypedArray(),
      launch.cols,
      launch.rows,
    )
    check(handle != 0L) { "Could not start the PTY process." }
    return NativePty(handle)
  }

  @JvmStatic external fun nativeSpawn(argv: Array<String>, cwd: String, env: Array<String>, cols: Int, rows: Int): Long
  @JvmStatic external fun nativePid(handle: Long): Long
  @JvmStatic external fun nativeWrite(handle: Long, data: ByteArray): Int
  @JvmStatic external fun nativeRead(handle: Long, maxBytes: Int): ByteArray?
  @JvmStatic external fun nativeResize(handle: Long, cols: Int, rows: Int): Int
  @JvmStatic external fun nativeSignal(handle: Long, signalNumber: Int): Int
  @JvmStatic external fun nativeClose(handle: Long): Int
  @JvmStatic external fun nativeAlive(handle: Long): Boolean
  @JvmStatic external fun nativeExitCode(handle: Long): Int
}

private class NativePty(private val handle: Long) : PtyProcess {
  override val pid: Long get() = NativePtySpawner.nativePid(handle)

  override fun write(bytes: ByteArray) {
    NativePtySpawner.nativeWrite(handle, bytes)
  }

  override fun resize(cols: Int, rows: Int) {
    NativePtySpawner.nativeResize(handle, cols, rows)
  }

  override fun signal(signal: GuestSignal) {
    NativePtySpawner.nativeSignal(handle, signalNumber(signal))
  }

  override fun close() {
    NativePtySpawner.nativeClose(handle)
  }

  override fun read(): ByteArray = NativePtySpawner.nativeRead(handle, 64 * 1024) ?: ByteArray(0)

  override fun isAlive(): Boolean = NativePtySpawner.nativeAlive(handle)

  override fun exitCode(): Int? = NativePtySpawner.nativeExitCode(handle).takeIf { it >= 0 }
}
