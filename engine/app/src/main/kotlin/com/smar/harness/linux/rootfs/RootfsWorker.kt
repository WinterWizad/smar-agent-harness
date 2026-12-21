package com.smar.harness.linux.rootfs

import com.smar.harness.linux.contract.ProvisioningJournal
import com.smar.harness.linux.contract.ProvisioningState
import com.smar.harness.linux.contract.RootfsRef
import java.nio.file.Files
import java.nio.file.Path
import java.util.concurrent.Executor
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/** The rootfs that ships inside the engine APK. */
data class BundledRootfs(
  val version: String,
  val schema: Int,
  val sha256: String,
  /** Asset path inside the APK, for example rootfs/rootfs-1.0.tar.gz. */
  val asset: String,
)

data class RootfsStatus(
  val state: String,
  val busy: Boolean,
  val activeVersion: String?,
  val activeSchema: Int?,
  val error: String?,
  val jobId: String?,
)

/**
 * One-time setup of the Linux base environment from the bundled rootfs asset.
 *
 * Runs on its own single-thread executor so Binder calls never block on the
 * archive copy, verification or extraction. The journal records every step and
 * the provisioner activates the extracted tree; failures keep whatever rootfs
 * was active before.
 */
class RootfsWorker(
  private val journal: ProvisioningJournal,
  private val provisioner: RootfsProvisioner,
  private val bundled: BundledRootfs,
  private val downloadsDir: Path,
  private val rootfsDir: Path,
  private val stagingDir: Path,
  /** Copies the bundled asset bytes to the given file. */
  private val copyAsset: (Path) -> Unit,
  private val runningSessions: () -> Int,
  private val onChanged: (() -> Unit)? = null,
  private val executor: Executor = Executors.newSingleThreadExecutor(),
  private val now: () -> Long = { System.currentTimeMillis() },
) {
  private val busy = AtomicBoolean(false)

  @Volatile
  private var failure: String? = null

  fun status(): RootfsStatus {
    val snapshot = journal.snapshot()
    val active = if (snapshot.state == ProvisioningState.ready) snapshot.active else null
    return RootfsStatus(
      state = snapshot.state.name,
      busy = busy.get(),
      activeVersion = active?.version,
      activeSchema = active?.schema,
      error = snapshot.job?.error ?: failure,
      jobId = snapshot.job?.id,
    )
  }

  /** True when a rootfs is active and sessions may start. */
  fun hasActiveRootfs(): Boolean =
    journal.stateName() == ProvisioningState.ready && journal.activeRootfs() != null

  /**
   * Starts the setup off the Binder thread. Returns false when a setup is
   * already running or a rootfs is already active.
   */
  fun start(): Boolean {
    if (hasActiveRootfs()) return false
    if (!busy.compareAndSet(false, true)) return false
    failure = null
    val jobId = "rootfs-${now()}"
    try {
      executor.execute { run(jobId) }
    } catch (error: Exception) {
      busy.set(false)
      failure = error.message ?: "The setup could not start."
      throw error
    }
    return true
  }

  fun shutdown() {
    (executor as? ExecutorService)?.shutdownNow()
  }

  private fun run(jobId: String) {
    try {
      val versionDir = rootfsDir.resolve(bundled.version)
      val archive = downloadsDir.resolve("rootfs-${bundled.version}.tar.gz")
      Files.createDirectories(downloadsDir)
      Files.createDirectories(stagingDir)
      copyAsset(archive)
      val target = RootfsRef(bundled.version, bundled.schema, versionDir.toAbsolutePath().normalize().toString())
      val result = provisioner.provision(
        ProvisionInput(
          jobId = jobId,
          archive = archive,
          expectedSha256 = bundled.sha256,
          target = target,
          rootfsPath = versionDir,
          stagingPath = stagingDir,
          runningSessions = runningSessions(),
          limits = ExtractLimits(maxBytes = 512L * 1024 * 1024, maxFileBytes = 256L * 1024 * 1024),
        ),
      )
      if (result is ProvisionResult.Error) {
        if (journal.snapshot().state != ProvisioningState.failed) {
          failure = result.message
          runCatching { journal.fail(result.message) }
        }
      }
    } catch (error: Exception) {
      val message = error.message ?: "The Linux environment setup failed."
      if (journal.snapshot().state != ProvisioningState.failed) {
        failure = message
        runCatching { journal.fail(message) }
      }
    } finally {
      busy.set(false)
      try {
        onChanged?.invoke()
      } catch (_: Exception) {
        // A broken listener must never keep the setup locked.
      }
    }
  }
}
