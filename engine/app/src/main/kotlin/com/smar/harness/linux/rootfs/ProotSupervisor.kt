package com.smar.harness.linux.rootfs

import com.smar.harness.linux.contract.ProvisioningJournal
import com.smar.harness.linux.contract.ProvisioningState
import com.smar.harness.linux.contract.RootfsRef

/**
 * PRoot supervisor.
 *
 * The engine never runs a shell as the Android app user directly. It starts
 * PRoot on the active rootfs, which then starts smar-init; all guest processes
 * live below that. This file builds the launch (validated absolute paths, bind
 * mounts, environment) and manages the one running process.
 *
 * Actually executing PRoot is the M0 device gate: it needs the ARM64 device and
 * the PRoot binary, neither of which exists in a host unit test. The launch
 * construction and lifecycle are tested here.
 */
data class ProotMount(val hostPath: String, val guestPath: String)

data class ProotConfig(
  val prootBinary: String,
  val homePath: String,
  val toolsPath: String,
  val tmpPath: String,
  val cwd: String = "/home/smar",
  val initCommand: List<String> = listOf("/usr/lib/smar/smar-init"),
  val extraMounts: List<ProotMount> = emptyList(),
  /** Extra environment entries (for example PROOT_LOADER and PROOT_TMP_DIR). */
  val extraEnv: Map<String, String> = emptyMap(),
)

data class ProotLaunch(
  val executable: String,
  val arguments: List<String>,
  val environment: Map<String, String>,
  val rootfs: RootfsRef,
)

/** The rootfs may only be used when provisioning is ready. */
fun resolveActiveRootfs(journal: ProvisioningJournal): RootfsRef? =
  if (journal.stateName() == ProvisioningState.ready) journal.activeRootfs() else null

private fun absolutePath(value: String, what: String): String {
  val path = value.trim()
  require(path.startsWith("/") && !path.split("/").contains("..")) {
    "$what must be an absolute environment path."
  }
  return path
}

fun buildProotLaunch(config: ProotConfig, rootfs: RootfsRef): ProotLaunch {
  val executable = absolutePath(config.prootBinary, "prootBinary")
  val rootfsPath = absolutePath(rootfs.path, "rootfs")
  val home = absolutePath(config.homePath, "homePath")
  val tools = absolutePath(config.toolsPath, "toolsPath")
  val tmp = absolutePath(config.tmpPath, "tmpPath")
  val cwd = absolutePath(config.cwd, "cwd")
  require(config.initCommand.isNotEmpty()) { "initCommand is required." }
  absolutePath(config.initCommand.first(), "init command")

  val mounts = listOf(
    ProotMount("/dev", "/dev"),
    ProotMount("/proc", "/proc"),
    ProotMount(home, "/home/smar"),
    ProotMount(tools, "/opt/smar"),
    ProotMount(tmp, "/tmp"),
  ) + config.extraMounts

  val arguments = mutableListOf("-0", "--link2symlink", "-r", rootfsPath)
  for (mount in mounts) {
    val host = absolutePath(mount.hostPath, "mount host")
    val guest = absolutePath(mount.guestPath, "mount guest")
    arguments += listOf("-b", "$host:$guest")
  }
  arguments += listOf("-w", cwd)
  arguments += config.initCommand

  return ProotLaunch(
    executable = executable,
    arguments = arguments,
    environment = mapOf(
      "HOME" to "/home/smar",
      "TERM" to "xterm-256color",
      "PATH" to "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/opt/smar/node/bin",
      "LANG" to "C.UTF-8",
      "PROOT_TMP_DIR" to tmp,
    ) + config.extraEnv,
    rootfs = rootfs,
  )
}

interface ProotProcess {
  val pid: Long
  fun destroy()
  fun isAlive(): Boolean
  fun exitCode(): Int?
}

fun interface ProotLauncher {
  fun launch(launch: ProotLaunch): ProotProcess
}

sealed class ProotStatus {
  object Stopped : ProotStatus()
  data class Running(val pid: Long) : ProotStatus()
  data class Exited(val code: Int?) : ProotStatus()
}

sealed class ProotResult {
  data class Ok(val launch: ProotLaunch, val pid: Long) : ProotResult()
  data class Error(val code: String, val message: String) : ProotResult()
}

/**
 * Owns the single PRoot process. It resolves the active rootfs from the
 * journal (never from a caller-supplied path), refuses a second start, and
 * reports the exit code after the process ends.
 */
class ProotSupervisor(
  private val journal: ProvisioningJournal,
  private val launcher: ProotLauncher,
) {
  private var process: ProotProcess? = null
  private var lastCode: Int? = null

  @Synchronized
  fun start(config: ProotConfig): ProotResult {
    val current = process
    if (current != null && current.isAlive()) {
      return ProotResult.Error("ALREADY_RUNNING", "The guest init is already running.")
    }
    val rootfs = resolveActiveRootfs(journal)
      ?: return ProotResult.Error("NO_ROOTFS", "No active rootfs. Finish provisioning first.")
    val launch = try {
      buildProotLaunch(config, rootfs)
    } catch (error: IllegalArgumentException) {
      return ProotResult.Error("INVALID_LAUNCH", error.message ?: "Invalid launch configuration.")
    }
    return try {
      val started = launcher.launch(launch)
      process = started
      lastCode = null
      ProotResult.Ok(launch, started.pid)
    } catch (error: Exception) {
      ProotResult.Error("LAUNCH_FAILED", error.message ?: "Could not start the guest init.")
    }
  }

  @Synchronized
  fun stop(): Boolean {
    val current = process ?: return false
    current.destroy()
    return true
  }

  @Synchronized
  fun status(): ProotStatus {
    val current = process ?: return ProotStatus.Stopped
    if (current.isAlive()) return ProotStatus.Running(current.pid)
    lastCode = current.exitCode()
    process = null
    return ProotStatus.Exited(lastCode)
  }
}
