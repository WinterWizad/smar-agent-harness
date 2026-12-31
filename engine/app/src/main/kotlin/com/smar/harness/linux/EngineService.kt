package com.smar.harness.linux

import android.app.Service
import android.content.Intent
import android.os.IBinder
import android.os.ParcelFileDescriptor
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.smar.harness.linux.bridge.BatchState
import com.smar.harness.linux.bridge.BridgeClaims
import com.smar.harness.linux.bridge.BridgeJournal
import com.smar.harness.linux.bridge.BridgeQuota
import com.smar.harness.linux.bridge.BridgeRetention
import com.smar.harness.linux.bridge.DiskBatch
import com.smar.harness.linux.bridge.InboxStager
import com.smar.harness.linux.bridge.IncomingFile
import com.smar.harness.linux.bridge.OutboxStore
import com.smar.harness.linux.approval.ApprovalGate
import com.smar.harness.linux.contract.ApprovalBook
import com.smar.harness.linux.contract.FileApprovalStore
import com.smar.harness.linux.contract.FileJournalStore
import com.smar.harness.linux.contract.FileLedgerStore
import com.smar.harness.linux.contract.Limits
import com.smar.harness.linux.contract.ProvisioningJournal
import com.smar.harness.linux.contract.ReservationLedger
import com.smar.harness.linux.packs.ArchivePackExtractor
import com.smar.harness.linux.packs.DirectoryPackRegistrar
import com.smar.harness.linux.packs.FilePackJournalStore
import com.smar.harness.linux.packs.HttpPackDownloader
import com.smar.harness.linux.packs.PackCatalogProvider
import com.smar.harness.linux.packs.PackCatalogResult
import com.smar.harness.linux.packs.PackInstallJournal
import com.smar.harness.linux.packs.PackInstallResult
import com.smar.harness.linux.packs.PackInstaller
import com.smar.harness.linux.packs.PackJobKind
import com.smar.harness.linux.packs.PackJobResult
import com.smar.harness.linux.packs.PackManager
import com.smar.harness.linux.packs.PackOutcome
import com.smar.harness.linux.packs.PackPaths
import com.smar.harness.linux.packs.PackStartupRecovery
import com.smar.harness.linux.rootfs.BundledRootfs
import com.smar.harness.linux.rootfs.ProotConfig
import com.smar.harness.linux.rootfs.ProotMount
import com.smar.harness.linux.rootfs.ProotPtySpawner
import com.smar.harness.linux.rootfs.RootfsProvisioner
import com.smar.harness.linux.rootfs.RootfsWorker
import com.smar.harness.linux.rootfs.resolveActiveRootfs
import com.smar.harness.linux.session.NativePtySpawner
import com.smar.harness.linux.packs.PackWorker
import com.smar.harness.linux.packs.Sha256PackVerifier
import com.smar.harness.linux.packs.deleteTreeSafely
import com.smar.harness.linux.recovery.StartupRecovery
import com.smar.harness.linux.session.FileSessionRecordStore
import com.smar.harness.linux.session.SessionLogStore
import com.smar.harness.linux.session.SessionRecords
import com.smar.harness.linux.logging.EngineLog
import com.smar.harness.linux.logging.FileLogStore
import com.smar.harness.linux.logging.LogLevel
import com.smar.harness.linux.state.EngineStateMirror
import com.smar.harness.linux.state.FileMirrorStore
import com.smar.harness.linux.storage.StorageArea
import com.smar.harness.linux.storage.StorageBreakdown
import com.smar.harness.linux.ipc.EngineSupervisor
import com.smar.harness.linux.ipc.IEngineEvents
import com.smar.harness.linux.ipc.ISmarEngine
import com.smar.harness.linux.lifecycle.EngineForegroundService
import com.smar.harness.linux.audit.AuditLog
import com.smar.harness.linux.apps.AppSupervisor
import com.smar.harness.linux.audit.FileAuditStore
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream

/**
 * Binder entry point. It only delegates: all state lives in EngineSupervisor.
 * The service is protected by the signature-level BIND_ENGINE permission
 * declared in the manifest, and Power verifies the engine's signing
 * certificate before binding.
 */
class EngineService : Service() {
  private lateinit var supervisor: EngineSupervisor
  private lateinit var rootfsWorker: RootfsWorker
  private lateinit var outbox: OutboxStore
  private lateinit var retention: BridgeRetention
  private lateinit var journal: BridgeJournal
  private lateinit var packWorker: PackWorker
  private lateinit var engineLog: EngineLog
  private val listeners = mutableListOf<IEngineEvents>()

  private val eventListener: (String) -> Unit = { event ->
    val current = synchronized(listeners) { listeners.toList() }
    for (callback in current) {
      try {
        callback.onEvent(event)
      } catch (_: Exception) {
        synchronized(listeners) { listeners.remove(callback) }
      }
    }
  }

  private val binder = object : ISmarEngine.Stub() {
    override fun hello(protocolVersion: Int, engineVersion: String?): String =
      supervisor.hello(protocolVersion, engineVersion)

    override fun snapshot(): String = supervisor.snapshot()

    override fun ping() = Unit

    override fun start(argsJson: String?): String = supervisor.dispatch("session.start", argsJson)
    override fun read(argsJson: String?): String = supervisor.dispatch("session.read", argsJson)
    override fun waitFor(argsJson: String?): String = supervisor.dispatch("session.wait", argsJson)
    override fun input(argsJson: String?): String = supervisor.dispatch("session.input", argsJson)
    override fun interrupt(argsJson: String?): String = supervisor.dispatch("session.interrupt", argsJson)
    override fun kill(argsJson: String?): String = supervisor.dispatch("session.kill", argsJson)
    override fun listSessions(): String = supervisor.dispatch("session.list", null)
    override fun close(argsJson: String?): String = supervisor.dispatch("session.close", argsJson)
    override fun sessionFacts(argsJson: String?): String = supervisor.dispatch("session.facts", argsJson)
    override fun setControl(argsJson: String?): String = supervisor.dispatch("session.control", argsJson)
    override fun dismissSession(argsJson: String?): String = supervisor.dispatch("session.dismiss", argsJson)

    override fun stageInbox(argsJson: String?, files: Array<out ParcelFileDescriptor>?): String =
      supervisor.dispatch("bridge.stageInbox", argsJson, files?.size ?: 0, incomingFiles(argsJson, files))

    override fun listOutbox(): String = supervisor.dispatch("bridge.listOutbox", null)

    override fun fetchOutboxFile(batchId: String?, name: String?): ParcelFileDescriptor? {
      if (batchId == null || name == null) return null
      // Hash-check against the manifest first; only then hand out a read-only
      // descriptor. The outbox is engine-owned, so the window between the two
      // is not a trust boundary (the Android UID separation is).
      val file = outbox.verify(batchId, name) ?: return null
      // An import is active: keep this batch out of the expiry sweep, and
      // record it so a restart can roll an interrupted import back to STAGED.
      retention.claim(batchId)
      try {
        journal.upsert(batchId, "outbox", java.nio.file.Files.size(file), BatchState.IMPORTING)
      } catch (_: Exception) {
        return null
      }
      return try {
        ParcelFileDescriptor.open(file.toFile(), ParcelFileDescriptor.MODE_READ_ONLY)
      } catch (_: Exception) {
        journal.transition(batchId, BatchState.STAGED)
        null
      }
    }

    override fun ackOutbox(argsJson: String?): String =
      supervisor.dispatch("bridge.ackOutbox", argsJson)

    override fun listPacks(): String = supervisor.dispatch("pack.list", null)

    override fun installPack(argsJson: String?): String = supervisor.dispatch("pack.install", argsJson)

    override fun removePack(argsJson: String?): String = supervisor.dispatch("pack.remove", argsJson)

    override fun cancelPack(argsJson: String?): String = supervisor.dispatch("pack.cancel", argsJson)

    override fun browserAction(argsJson: String?): String = supervisor.dispatch("browser.action", argsJson)

    override fun listApprovals(): String = supervisor.dispatch("approval.list", null)

    override fun requestApproval(argsJson: String?): String = supervisor.dispatch("approval.request", argsJson)

    override fun decideApproval(argsJson: String?): String = supervisor.dispatch("approval.decide", argsJson)

    override fun storageBreakdown(): String = supervisor.dispatch("storage.breakdown", null)
    override fun rootfsStatus(): String = supervisor.dispatch("rootfs.status", null)
    override fun provisionRootfs(argsJson: String?): String = supervisor.dispatch("rootfs.provision", argsJson)

    override fun getSettings(): String = supervisor.dispatch("settings.get", null)

    override fun updateSettings(argsJson: String?): String = supervisor.dispatch("settings.update", argsJson)

    override fun exportDiagnostics(): String = supervisor.dispatch("diagnostics.export", null)

    // Headless local apps
    override fun listApps(): String = supervisor.dispatch("app.list", null)
    override fun startApp(argsJson: String?): String = supervisor.dispatch("app.start", argsJson)
    override fun stopApp(argsJson: String?): String = supervisor.dispatch("app.stop", argsJson)
    override fun restartApp(argsJson: String?): String = supervisor.dispatch("app.restart", argsJson)
    override fun appStatus(argsJson: String?): String = supervisor.dispatch("app.status", argsJson)
    override fun appLogs(argsJson: String?): String = supervisor.dispatch("app.logs", argsJson)
    override fun touchApp(argsJson: String?): String = supervisor.dispatch("app.touch", argsJson)
    override fun deleteApp(argsJson: String?): String = supervisor.dispatch("app.delete", argsJson)

    override fun subscribe(events: IEngineEvents?) {
      if (events == null) return
      synchronized(listeners) { listeners.add(events) }
    }

    override fun unsubscribe(events: IEngineEvents?) {
      if (events == null) return
      synchronized(listeners) { listeners.remove(events) }
    }
  }

  override fun onCreate() {
    super.onCreate()
    // Rotated 5 MB x 3, redacted: never let a secret reach the log.
    engineLog = EngineLog(FileLogStore(java.io.File(filesDir, "logs"), "engine"))
    engineLog.append(LogLevel.info, "service", "Engine service started")
    // data/inbox and data/outbox are bound to /home/smar by the rootfs launch.
    val inboxRoot = java.nio.file.Paths.get(filesDir.absolutePath, "data", "inbox")
    val outboxRoot = java.nio.file.Paths.get(filesDir.absolutePath, "data", "outbox")
    // The PRoot launch binds these into the guest. Create them first: PRoot
    // warns "can't sanitize binding" and skips a mount whose host path is absent.
    java.nio.file.Files.createDirectories(inboxRoot)
    java.nio.file.Files.createDirectories(outboxRoot)
    val ledger = ReservationLedger.load(
      FileLedgerStore(java.nio.file.Paths.get(filesDir.absolutePath, "data", "state", "reservations.json")),
      epoch = java.util.UUID.randomUUID().toString(),
      freeBytes = { filesDir.usableSpace },
    )
    // Resolve whatever a crash left behind before anything else runs: the
    // journal's garbage paths (bounded to data/) are deleted and allocations
    // whose backing directory vanished are released.
    val dataRoot = java.nio.file.Paths.get(filesDir.absolutePath, "data")
    // The authoritative small state document: validated, repaired and written
    // back atomically on load.
    val settingsMirror = EngineStateMirror(FileMirrorStore(dataRoot.resolve("state").resolve("engine.json")))
    val mirrorLoad = settingsMirror.load(epoch = java.util.UUID.randomUUID().toString())
    // The mirror is what Settings reads: keep the engine's own version there.
    settingsMirror.setProtocol(mirrorLoad.mirror.protocolVersion, com.smar.harness.linux.ipc.EngineSupervisor.ENGINE_VERSION)
    engineLog.append(
      LogLevel.info,
      "state",
      "mirror: repaired=${mirrorLoad.repaired.size} discarded=${mirrorLoad.discarded}",
    )
    val provisioningJournal = ProvisioningJournal.load(
      FileJournalStore(dataRoot.resolve("state").resolve("journal.json")),
      epoch = java.util.UUID.randomUUID().toString(),
    )
    val startup = StartupRecovery(
      journal = provisioningJournal,
      ledger = ledger,
      allowedRoots = listOf(dataRoot),
      allocationGone = { id ->
        when {
          id.startsWith("inbox:") -> java.nio.file.Files.notExists(inboxRoot.resolve(id.removePrefix("inbox:")))
          id.startsWith("outbox:") -> java.nio.file.Files.notExists(outboxRoot.resolve(id.removePrefix("outbox:")))
          id.startsWith("rootfs:") ->
            // Ids are "rootfs:<version>:<jobId>"; the version names the tree.
            java.nio.file.Files.notExists(dataRoot.resolve("rootfs").resolve(id.removePrefix("rootfs:").substringBefore(":")))
          else -> false
        }
      },
    ).run()
    engineLog.append(
      LogLevel.info,
      "recovery",
      "startup: deleted=${startup.deleted.size} skipped=${startup.skipped.size} released=${startup.released.size}",
    )

    // Sessions from a previous process are gone: mark them interrupted, but
    // keep their records and logs instead of leaving phantom running sessions.
    val sessionRecords = SessionRecords(FileSessionRecordStore(dataRoot.resolve("state").resolve("sessions.json")))
    val sessionRecovery = sessionRecords.recover()
    val sessionLogs = SessionLogStore(java.nio.file.Paths.get(filesDir.absolutePath, "logs", "sessions"))
    val prunedLogs = sessionLogs.prune()
    engineLog.append(
      LogLevel.info,
      "sessions",
      "interrupted=${sessionRecovery.interrupted.size} dropped=${sessionRecovery.dropped} logs-pruned=$prunedLogs",
    )

    retention = BridgeRetention(
      inboxRoot,
      outboxRoot,
      BridgeClaims(java.nio.file.Paths.get(filesDir.absolutePath, "data", "state", "bridge-claims.json")),
      // Expiring a batch frees its committed storage allocation too.
      onDeleted = { ledger.releaseCommitted("${it.direction}:${it.batchId}") },
    )
    journal = BridgeJournal(java.nio.file.Paths.get(filesDir.absolutePath, "data", "state", "batches.json"))
    outbox = OutboxStore(
      outboxRoot,
      java.nio.file.Paths.get(filesDir.absolutePath, "data", "state", "outbox-acks.json"),
      journal = journal,
    )
    // The catalog is only used when its pinned hash (from verified release
    // metadata) matches, so a swapped file is refused before parsing.
    val stateRoot = dataRoot.resolve("state")
    val catalogFile = stateRoot.resolve("pack-catalog.json")
    val pinnedCatalogSha = run {
      val hashFile = stateRoot.resolve("pack-catalog.sha256")
      if (java.nio.file.Files.isRegularFile(hashFile)) {
        String(java.nio.file.Files.readAllBytes(hashFile), Charsets.UTF_8).trim().lowercase()
      } else {
        null
      }
    }
    val catalogResult = PackCatalogProvider(catalogFile, expectedSha256 = { pinnedCatalogSha }).load()
    val catalog = (catalogResult as? PackCatalogResult.Ok)?.catalog
    // Reported to Power so the pack manager can explain why installs are
    // unavailable, without exposing the full device path.
    val catalogStatus = when (catalogResult) {
      is PackCatalogResult.Ok -> PackManager.CatalogStatus(
        configured = true,
        source = catalogFile.fileName.toString(),
        pinnedSha256 = pinnedCatalogSha?.takeIf { Regex("^[0-9a-f]{64}$").matches(it) },
        packCount = catalogResult.catalog.all().size,
      )
      is PackCatalogResult.Invalid -> PackManager.CatalogStatus(
        configured = false,
        source = catalogFile.fileName.toString(),
        pinnedSha256 = pinnedCatalogSha?.takeIf { Regex("^[0-9a-f]{64}$").matches(it) },
        error = catalogResult.errors.joinToString(" ").take(200),
      )
    }
    // A pinned catalog is what makes real installs possible; without one the
    // engine answers NOT_CONFIGURED instead of pretending.
    val packJournal = PackInstallJournal(FilePackJournalStore(stateRoot.resolve("packs.json")), ledger = ledger)
    // Resolve a crashed install before any new job can run: partial trees are
    // discarded (inside data/ only), reservations released, removals resumed.
    val packStartup = PackStartupRecovery(
      journal = packJournal,
      ledger = ledger,
      allowedRoots = listOf(dataRoot),
      installedRoot = dataRoot.resolve("tools"),
    ).run()
    engineLog.append(
      LogLevel.info,
      "packs",
      "startup: resolved=${packStartup.report.plans.size} deleted=${packStartup.deleted.size} released=${packStartup.releasedCommitted.size}",
    )
    val installer: ((String, () -> Boolean) -> PackInstallResult)? = catalog?.let { pinned ->
      { packId, cancelled ->
        PackInstaller(
          catalog = pinned,
          journal = packJournal,
          downloader = HttpPackDownloader(),
          verifier = Sha256PackVerifier(),
          extractor = ArchivePackExtractor(),
          registrar = DirectoryPackRegistrar(dataRoot.resolve("tools")),
          paths = PackPaths(
            downloads = dataRoot.resolve("downloads"),
            staging = dataRoot.resolve("tmp"),
            installed = dataRoot.resolve("tools"),
          ),
          isCancelled = cancelled,
        ).install(setOf(packId))
      }
    }
    val approvalBook = ApprovalBook.load(FileApprovalStore(stateRoot.resolve("approvals.json")))
    val packManager = PackManager(
      journal = packJournal,
      catalog = catalog,
      installer = installer,
      removeInstalled = { record -> deleteTreeSafely(dataRoot.resolve("tools").resolve(record.packId)) },
      ledger = ledger,
      approvals = ApprovalGate(approvalBook),
      catalogStatus = catalogStatus,
    )
    // Installs run on one worker thread, never on the Binder thread.
    packWorker = PackWorker(
      runner = { packId, kind, approvalId, cancelled ->
        when (kind) {
          PackJobKind.install -> when (val outcome = packManager.install(packId, cancelled)) {
            is PackOutcome.Ok -> PackJobResult.Ok(outcome.record.state.name)
            is PackOutcome.Error -> PackJobResult.Failed(outcome.message)
          }
          PackJobKind.remove -> when (val outcome = packManager.remove(packId, approvalId)) {
            is PackOutcome.Ok -> PackJobResult.Ok(outcome.record.state.name)
            is PackOutcome.Error -> PackJobResult.Failed(outcome.message)
          }
        }
      },
      onEvent = { job ->
        supervisor.publishNotice(JsonObject().apply {
          addProperty("kind", "pack-job")
          addProperty("jobId", job.jobId)
          addProperty("packId", job.packId)
          addProperty("state", job.state.name)
          job.message?.let { addProperty("message", it) }
        })
      },
    )
    val storage = StorageBreakdown(
      mapOf(
        StorageArea.base to dataRoot.resolve("rootfs"),
        StorageArea.packs to dataRoot.resolve("tools"),
        StorageArea.home to dataRoot.resolve("home"),
        StorageArea.caches to dataRoot.resolve("cache"),
        StorageArea.logs to java.nio.file.Paths.get(filesDir.absolutePath, "logs"),
        StorageArea.audit to java.nio.file.Paths.get(filesDir.absolutePath, "audit"),
        StorageArea.inbox to inboxRoot,
        StorageArea.outbox to outboxRoot,
        StorageArea.downloads to dataRoot.resolve("downloads"),
      ),
      ledger = ledger,
    )
    val auditLog = AuditLog(FileAuditStore(java.io.File(filesDir, "audit")))
    // Guest sessions always run inside the active rootfs through PRoot. With no
    // provisioned rootfs the start fails with a clear error instead of running
    // a shell as the Android app user.
    val homeRoot = dataRoot.resolve("home")
    val toolsRoot = dataRoot.resolve("tools")
    val tmpRoot = dataRoot.resolve("tmp")
    for (directory in listOf(homeRoot, toolsRoot, tmpRoot)) {
      java.nio.file.Files.createDirectories(directory)
    }
    // PRoot and its loader ship as APK native libraries: app-private data files
    // cannot be executed with targetSdk >= 29, only lib/<abi>/ files can.
    val nativeLibraryDir = applicationInfo.nativeLibraryDir
    rootfsWorker = RootfsWorker(
      journal = provisioningJournal,
      provisioner = RootfsProvisioner(journal = provisioningJournal, ledger = ledger),
      bundled = BundledRootfs(ROOTFS_VERSION, ROOTFS_SCHEMA, ROOTFS_SHA256, ROOTFS_ASSET),
      downloadsDir = dataRoot.resolve("downloads"),
      rootfsDir = dataRoot.resolve("rootfs"),
      stagingDir = dataRoot.resolve("tmp").resolve("rootfs-staging"),
      copyAsset = { destination ->
        java.nio.file.Files.createDirectories(destination.parent)
        assets.open(ROOTFS_ASSET).use { input ->
          java.nio.file.Files.newOutputStream(destination).use { output -> input.copyTo(output) }
        }
      },
      runningSessions = { if (::supervisor.isInitialized) supervisor.counts().sessions else 0 },
    )
    val ptySpawner = ProotPtySpawner(
      delegate = NativePtySpawner,
      config = ProotConfig(
        prootBinary = java.io.File(nativeLibraryDir, "libproot.so").absolutePath,
        homePath = homeRoot.toString(),
        toolsPath = toolsRoot.toString(),
        tmpPath = tmpRoot.toString(),
        extraMounts = listOf(
          ProotMount(inboxRoot.toString(), "/home/smar/inbox"),
          ProotMount(outboxRoot.toString(), "/home/smar/outbox"),
        ),
        extraEnv = mapOf(
          "PROOT_LOADER" to java.io.File(nativeLibraryDir, "libproot-loader.so").absolutePath,
          "PROOT_TMP_DIR" to tmpRoot.toString(),
          "PROOT_L2S_DIR" to tmpRoot.resolve("l2s").toString(),
        ),
      ),
      activeRootfs = { resolveActiveRootfs(provisioningJournal) },
    )
    val appsRoot = homeRoot.resolve("apps")
    java.nio.file.Files.createDirectories(appsRoot)
    val appSupervisor = AppSupervisor(
      spawner = ptySpawner,
      appsHostRoot = appsRoot,
    )
    supervisor = EngineSupervisor(
      spawner = ptySpawner,
      auditLog = auditLog,
      engineLog = engineLog,
      approvalBook = approvalBook,
      storage = storage,
      settingsMirror = settingsMirror,
      inboxStager = InboxStager(
        inboxRoot,
        quota = BridgeQuota(usedBytes = { retention.totalBytes() }),
        journal = journal,
        ledger = ledger,
      ),
      outboxStore = outbox,
      sessionRecords = sessionRecords,
      sessionLogs = sessionLogs,
      packManager = packManager,
      packWorker = packWorker,
      rootfsWorker = rootfsWorker,
      appSupervisor = appSupervisor,
    )
    // Warn-then-expire: a first sweep only records warnings, so nothing is
    // deleted before its 24 h warning has existed.
    val swept = retention.sweep()
    for (batchId in swept.expired) journal.transition(batchId, BatchState.EXPIRED)
    // Reconcile the journal with what actually survived on disk.
    val bridgeRecovered = journal.recover(
      retention.batches().map { DiskBatch(it.batchId, it.direction, it.bytes, it.createdAt) },
    )
    engineLog.append(
      LogLevel.info,
      "bridge",
      "retention: warned=${swept.warned.size} expired=${swept.expired.size} " +
        "recovered=${bridgeRecovered.recovered} adopted=${bridgeRecovered.adopted} failed=${bridgeRecovered.failed}",
    )
    supervisor.subscribe(eventListener)
    supervisor.onCountsChanged = { counts ->
      EngineForegroundService.sync(this, counts.sessions, counts.activeJobs)
    }
    EngineForegroundService.onStopAll = { supervisor.stopAll() }
    EngineForegroundService.onPump = { supervisor.pump() }
  }

  override fun onDestroy() {
    engineLog.append(LogLevel.info, "service", "Engine service stopped")
    supervisor.onCountsChanged = null
    EngineForegroundService.onStopAll = null
    EngineForegroundService.onPump = null
    runCatching { supervisor.stopAll() }
    packWorker.shutdown()
    rootfsWorker.shutdown()
    supervisor.unsubscribe(eventListener)
    super.onDestroy()
  }

  override fun onBind(intent: Intent?): IBinder = binder

  /**
   * Pair the JSON metadata with the descriptors: file i's bytes come from
   * descriptor i. When a client sends text entries without descriptors, the
   * text itself is the content. Nothing is read past the batch byte cap.
   */
  private fun incomingFiles(
    argsJson: String?,
    descriptors: Array<out ParcelFileDescriptor>?,
  ): List<IncomingFile> {
    val entries = try {
      val root = JsonParser.parseString(argsJson ?: "{}")
      if (root.isJsonObject) root.asJsonObject.getAsJsonArray("files") else null
    } catch (_: Exception) {
      null
    }
    if (descriptors.isNullOrEmpty()) {
      return entries?.mapIndexedNotNull { index, element ->
        val item = element.takeIf { it.isJsonObject }?.asJsonObject ?: return@mapIndexedNotNull null
        val text = item.string("text") ?: return@mapIndexedNotNull null
        IncomingFile(nameOf(item, index), text.toByteArray(Charsets.UTF_8), item.string("mime"))
      } ?: emptyList()
    }
    return descriptors.mapIndexed { index, descriptor ->
      val element = entries?.let { if (index < it.size()) it[index] else null }
      val item = element?.takeIf { it.isJsonObject }?.asJsonObject
      try {
        val bytes = ParcelFileDescriptor.AutoCloseInputStream(descriptor)
          .use { input -> readBounded(input, Limits.BATCH_MAX_BYTES) }
        IncomingFile(item?.let { nameOf(it, index) } ?: "file-${index + 1}", bytes, item?.let { it.string("mime") })
      } catch (error: Exception) {
        // Close the descriptors this call did not consume, then report.
        for (rest in descriptors.drop(index + 1)) {
          try {
            rest.close()
          } catch (_: Exception) {
            // Already closed or broken; nothing more to do.
          }
        }
        throw error
      }
    }
  }

  private fun nameOf(item: JsonObject, index: Int): String = item.string("name") ?: "file-${index + 1}"

  private fun JsonObject.string(name: String): String? =
    get(name)?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isString }?.asString

  companion object {
    /** Matches engine/scripts/fetch-runtime.mjs and the staged APK asset. */
    private const val ROOTFS_VERSION = "1.0"
    private const val ROOTFS_SCHEMA = 1
    private const val ROOTFS_SHA256 = "e8aec582d9747d2837a39db4c7b4a443b1e28562159b1ad600f6237f25b83900"
    private const val ROOTFS_ASSET = "rootfs/rootfs-1.0.bin"
  }

  private fun readBounded(input: InputStream, limit: Long): ByteArray {
    val out = ByteArrayOutputStream()
    val buffer = ByteArray(64 * 1024)
    var total = 0L
    while (true) {
      val read = input.read(buffer)
      if (read < 0) break
      total += read
      if (total > limit) throw IOException("Batch is too large.")
      out.write(buffer, 0, read)
    }
    return out.toByteArray()
  }
}
