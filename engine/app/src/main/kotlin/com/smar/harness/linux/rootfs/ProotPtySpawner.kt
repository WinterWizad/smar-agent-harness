package com.smar.harness.linux.rootfs

import com.smar.harness.linux.contract.RootfsRef
import com.smar.harness.linux.session.PtyProcess
import com.smar.harness.linux.session.PtySpawner
import com.smar.harness.linux.session.SpawnRequest

/**
 * A PtySpawner that runs each session inside the active rootfs.
 *
 * The native PTY executes `proot ... <session command>` instead of the command
 * directly, so the shell sees the Debian userland while the PTY itself stays in
 * the engine (no guest helper binary needed). PRoot sets the guest working
 * directory with `-w`; the host cwd is just "/".
 *
 * This is the v1 runtime choice (see docs/ENGINE-DESIGN.md): engine-owned PTYs
 * over PRoot-per-session. The guest-init protocol remains the alternative for
 * the M0 decision, and actually booting PRoot is still the device gate.
 */
class ProotPtySpawner(
  private val delegate: PtySpawner,
  private val config: ProotConfig,
  private val activeRootfs: () -> RootfsRef?,
) : PtySpawner {
  override fun spawn(request: SpawnRequest): PtyProcess {
    val rootfs = activeRootfs()
      ?: throw IllegalStateException("No active rootfs. Finish provisioning first.")
    val launch = buildProotLaunch(config.copy(initCommand = request.command), rootfs)
    return delegate.spawn(
      request.copy(
        command = listOf(launch.executable) + launch.arguments,
        // PRoot sets the guest cwd (-w); the host side only needs an absolute dir.
        cwd = "/",
        env = launch.environment + request.env,
      ),
    )
  }
}
