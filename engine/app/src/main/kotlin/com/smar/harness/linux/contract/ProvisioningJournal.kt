package com.smar.harness.linux.contract

import com.google.gson.JsonArray
import com.google.gson.JsonElement
import com.google.gson.JsonObject
import com.google.gson.JsonParser

/**
 * Mirror of mobile/src/services/terminal/provisioningJournal.ts.
 *
 * Persisted rootfs lifecycle: every transition is written atomically before it
 * is reported, activation is refused while sessions run, the swap is one
 * atomic write, and recover() resolves whatever a crash left behind.
 */
data class RootfsRef(val version: String, val schema: Int, val path: String)

data class ProvisioningJob(
  val id: String,
  val target: RootfsRef,
  val downloadPath: String? = null,
  val extractPath: String? = null,
  val error: String? = null,
  val updatedAt: Long,
)

data class JournalState(
  val epoch: String,
  val state: ProvisioningState,
  val active: RootfsRef? = null,
  val previous: RootfsRef? = null,
  val job: ProvisioningJob? = null,
)

interface JournalStore {
  fun read(): String?
  fun write(text: String)
}

class JournalCorruptException(message: String) : Exception(message)

sealed class JournalResult {
  data class Ok(val state: ProvisioningState) : JournalResult()
  data class Error(val code: String, val message: String) : JournalResult()
}

sealed class ResetResult {
  data class Ok(val gcPaths: List<String>) : ResetResult()
  data class Error(val message: String) : ResetResult()
}

enum class RecoveryAction {
  none, resume_download, restart_verification, discard_extract, finalize_activation, blocked_activation, finalize_reset, repair, offer_retry
}

data class RecoveryPlan(
  val action: RecoveryAction,
  val state: ProvisioningState,
  val gcPaths: List<String>,
  val keepPath: String? = null,
  val note: String,
)

class ProvisioningJournal private constructor(
  private val store: JournalStore,
  private val now: () -> Long,
  private var state: JournalState,
) {
  companion object {
    const val VERSION = 1
    private val SESSION_STATES_WITH_JOB = setOf(
      ProvisioningState.downloading,
      ProvisioningState.verifying,
      ProvisioningState.extracting,
      ProvisioningState.activating,
    )

    fun load(store: JournalStore, epoch: String, now: () -> Long = { System.currentTimeMillis() }): ProvisioningJournal {
      val cleanEpoch = epoch.trim().ifEmpty { "unknown" }.take(128)
      val text = store.read()
      val state = if (!text.isNullOrBlank()) {
        // A new engine epoch keeps the committed rootfs; the dead job is still
        // recovered because its files outlive its processes.
        parse(text).copy(epoch = cleanEpoch)
      } else {
        JournalState(cleanEpoch, ProvisioningState.idle)
      }
      return ProvisioningJournal(store, now, state)
    }

    private fun cleanString(value: String?, max: Int): String? {
      val text = value?.trim().orEmpty()
      if (text.isEmpty() || text.length > max) return null
      if (text.any { it.code < 0x20 || it.code == 0x7f }) return null
      return text
    }

    private fun cleanPath(value: String?): String? {
      val path = cleanString(value, 512) ?: return null
      // Portable absolute check: POSIX on Android, drive-letter paths on the
      // Windows JVM the unit tests run on. ".." is refused either way.
      val absolute = path.startsWith("/") || java.nio.file.Path.of(path).isAbsolute()
      if (!absolute || path.split("/", "\\").contains("..")) return null
      return path
    }

    private fun parseRootfs(element: JsonElement?): RootfsRef? {
      if (element == null || !element.isJsonObject) return null
      val item = element.asJsonObject
      val version = cleanString(item.get("version")?.takeIf { it.isJsonPrimitive }?.asString, 64) ?: return null
      val schema = item.get("schema")?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isNumber }?.asInt ?: return null
      val path = cleanPath(item.get("path")?.takeIf { it.isJsonPrimitive }?.asString) ?: return null
      if (schema <= 0) return null
      return RootfsRef(version, schema, path)
    }

    private fun parseJob(element: JsonElement?): ProvisioningJob? {
      if (element == null || !element.isJsonObject) return null
      val item = element.asJsonObject
      val id = cleanString(item.get("id")?.takeIf { it.isJsonPrimitive }?.asString, 128) ?: return null
      val target = parseRootfs(item.get("target")) ?: return null
      val updatedAt = item.get("updatedAt")?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isNumber }?.asLong ?: return null
      if (updatedAt <= 0) return null
      val downloadPath = if (item.has("downloadPath")) cleanPath(item.get("downloadPath")?.takeIf { it.isJsonPrimitive }?.asString) else null
      val extractPath = if (item.has("extractPath")) cleanPath(item.get("extractPath")?.takeIf { it.isJsonPrimitive }?.asString) else null
      val error = if (item.has("error")) cleanString(item.get("error")?.takeIf { it.isJsonPrimitive }?.asString, 200) else null
      return ProvisioningJob(id, target, downloadPath, extractPath, error, updatedAt)
    }

    /** Strict: a single record is either fully valid or corrupt. */
    fun parse(text: String): JournalState {
      val raw = try {
        JsonParser.parseString(text)
      } catch (_: Exception) {
        throw JournalCorruptException("The provisioning journal is not valid JSON.")
      }
      if (!raw.isJsonObject) throw JournalCorruptException("The provisioning journal has an unsupported shape.")
      val item = raw.asJsonObject
      if (item.get("version")?.asInt != VERSION) {
        throw JournalCorruptException("The provisioning journal has an unsupported version.")
      }
      val epoch = cleanString(item.get("epoch")?.takeIf { it.isJsonPrimitive }?.asString, 128)
        ?: throw JournalCorruptException("The provisioning journal has no valid epoch.")
      val stateName = item.get("state")?.takeIf { it.isJsonPrimitive }?.asString
      val state = ProvisioningState.entries.find { it.name == stateName }
        ?: throw JournalCorruptException("The provisioning journal has no valid state.")
      val active = if (item.has("active") && !item.get("active").isJsonNull) parseRootfs(item.get("active")) ?: throw JournalCorruptException("The provisioning journal has an invalid active rootfs.") else null
      val previous = if (item.has("previous") && !item.get("previous").isJsonNull) parseRootfs(item.get("previous")) ?: throw JournalCorruptException("The provisioning journal has an invalid previous rootfs.") else null
      val job = if (item.has("job") && !item.get("job").isJsonNull) parseJob(item.get("job")) ?: throw JournalCorruptException("The provisioning journal has an invalid job.") else null
      if (state in SESSION_STATES_WITH_JOB && job == null) {
        throw JournalCorruptException("The provisioning journal is \"$state\" without a job.")
      }
      return JournalState(epoch, state, active, previous, job)
    }

    fun serialize(state: JournalState): String {
      fun rootfs(ref: RootfsRef?): JsonElement? = ref?.let {
        JsonObject().apply {
          addProperty("version", it.version)
          addProperty("schema", it.schema)
          addProperty("path", it.path)
        }
      }
      return JsonObject().apply {
        addProperty("version", VERSION)
        addProperty("epoch", state.epoch)
        addProperty("state", state.state.name)
        state.active?.let { add("active", rootfs(it)) }
        state.previous?.let { add("previous", rootfs(it)) }
        state.job?.let { job ->
          add("job", JsonObject().apply {
            addProperty("id", job.id)
            add("target", rootfs(job.target))
            job.downloadPath?.let { addProperty("downloadPath", it) }
            job.extractPath?.let { addProperty("extractPath", it) }
            job.error?.let { addProperty("error", it) }
            addProperty("updatedAt", job.updatedAt)
          })
        }
      }.toString()
    }
  }

  @Synchronized
  fun snapshot(): JournalState = state.copy()

  @Synchronized
  fun stateName(): ProvisioningState = state.state

  @Synchronized
  fun activeRootfs(): RootfsRef? = state.active

  @Synchronized
  fun previousRootfs(): RootfsRef? = state.previous

  /** Every rootfs/archive/extraction path the journal still references. */
  @Synchronized
  fun garbagePaths(): List<String> = listOfNotNull(
    state.active?.path,
    state.previous?.path,
    state.job?.downloadPath,
    state.job?.extractPath,
  ).distinct()

  @Synchronized
  fun start(id: String, target: RootfsRef, downloadPath: String? = null): JournalResult {
    val cleanId = cleanString(id, 128)
    val cleanDownload = downloadPath?.let { cleanPath(it) }
    if (cleanId == null || cleanDownload != null && downloadPath != cleanDownload) {
      return JournalResult.Error("INVALID", "A job needs an id and a safe download path.")
    }
    val blocked = check(ProvisioningState.downloading)
    if (blocked != null) return blocked
    val job = ProvisioningJob(cleanId, target, cleanDownload, null, null, now())
    return apply(state.copy(state = ProvisioningState.downloading, job = job))
  }

  @Synchronized
  fun markVerifying(): JournalResult {
    val job = state.job ?: return JournalResult.Error("NO_JOB", "No provisioning job.")
    val blocked = check(ProvisioningState.verifying)
    if (blocked != null) return blocked
    return apply(state.copy(state = ProvisioningState.verifying, job = job.copy(updatedAt = now())))
  }

  @Synchronized
  fun markExtracting(extractPath: String): JournalResult {
    val path = cleanPath(extractPath)
      ?: return JournalResult.Error("INVALID", "extractPath must be an absolute environment path.")
    val job = state.job ?: return JournalResult.Error("NO_JOB", "No provisioning job.")
    val blocked = check(ProvisioningState.extracting)
    if (blocked != null) return blocked
    return apply(state.copy(state = ProvisioningState.extracting, job = job.copy(extractPath = path, updatedAt = now())))
  }

  /** Activation is refused while any terminal session runs. */
  @Synchronized
  fun markActivating(runningSessions: Int): JournalResult {
    if (runningSessions > 0) {
      return JournalResult.Error("SESSIONS_RUNNING", "Stop running sessions before activating a new rootfs.")
    }
    val job = state.job ?: return JournalResult.Error("NO_JOB", "No provisioning job.")
    val blocked = check(ProvisioningState.activating)
    if (blocked != null) return blocked
    return apply(state.copy(state = ProvisioningState.activating, job = job.copy(updatedAt = now())))
  }

  /** The swap: one atomic write with the new active rootfs and a rollback pointer. */
  @Synchronized
  fun finalize(): JournalResult {
    val job = state.job ?: return JournalResult.Error("NO_JOB", "No provisioning job.")
    val blocked = check(ProvisioningState.ready)
    if (blocked != null) return blocked
    return apply(state.copy(state = ProvisioningState.ready, active = job.target, previous = state.active, job = null))
  }

  @Synchronized
  fun fail(reason: String): JournalResult {
    val blocked = check(ProvisioningState.failed)
    if (blocked != null) return blocked
    val job = state.job?.copy(error = reason.trim().take(200).ifEmpty { "failed" }, updatedAt = now())
    return apply(state.copy(state = ProvisioningState.failed, job = job))
  }

  @Synchronized
  fun beginRepair(): JournalResult {
    val blocked = check(ProvisioningState.repairing)
    if (blocked != null) return blocked
    return apply(state.copy(state = ProvisioningState.repairing))
  }

  /** Begin a factory reset (never touches the SMAR Workspace). */
  @Synchronized
  fun reset(): JournalResult {
    val blocked = check(ProvisioningState.resetting)
    if (blocked != null) return blocked
    return apply(state.copy(state = ProvisioningState.resetting))
  }

  @Synchronized
  fun finishReset(): ResetResult {
    if (state.state != ProvisioningState.resetting) {
      return ResetResult.Error("${state.state} -> idle is not allowed.")
    }
    val gcPaths = garbagePaths()
    persist(state.copy(state = ProvisioningState.idle, active = null, previous = null, job = null))
    return ResetResult.Ok(gcPaths)
  }

  /** Resolve whatever a crash left behind; persists what it can decide safely. */
  @Synchronized
  fun recover(runningSessions: Int = 0): RecoveryPlan {
    val at = now()
    when (state.state) {
      ProvisioningState.downloading -> return RecoveryPlan(
        RecoveryAction.resume_download,
        state.state,
        emptyList(),
        state.job?.downloadPath,
        "The download can resume; the archive is verified before use.",
      )
      ProvisioningState.verifying -> return RecoveryPlan(
        RecoveryAction.restart_verification,
        state.state,
        emptyList(),
        state.job?.downloadPath,
        "Verification restarts from the downloaded archive.",
      )
      ProvisioningState.extracting -> {
        val gcPaths = listOfNotNull(state.job?.extractPath)
        val job = state.job?.copy(error = "interrupted while extracting", updatedAt = at)
        persist(state.copy(state = ProvisioningState.failed, job = job))
        return RecoveryPlan(RecoveryAction.discard_extract, ProvisioningState.failed, gcPaths, null, "The partial extraction was discarded; retry when ready.")
      }
      ProvisioningState.activating -> {
        val active = state.active
        val target = state.job?.target
        if (active != null && target != null && active.version == target.version) {
          persist(state.copy(state = ProvisioningState.ready, job = null))
          return RecoveryPlan(RecoveryAction.finalize_activation, ProvisioningState.ready, emptyList(), null, "The activation had already been written; the journal is consistent now.")
        }
        if (runningSessions > 0) {
          return RecoveryPlan(RecoveryAction.blocked_activation, state.state, emptyList(), null, "Stop running sessions, then recover again.")
        }
        if (target == null) {
          val job = state.job?.copy(error = "activation had no target", updatedAt = at)
          persist(state.copy(state = ProvisioningState.failed, job = job))
          return RecoveryPlan(RecoveryAction.discard_extract, ProvisioningState.failed, emptyList(), null, "The job was incomplete; retry.")
        }
        persist(state.copy(state = ProvisioningState.ready, active = target, previous = state.active, job = null))
        return RecoveryPlan(RecoveryAction.finalize_activation, ProvisioningState.ready, emptyList(), null, "Activation completed during recovery.")
      }
      ProvisioningState.resetting -> {
        val gcPaths = garbagePaths()
        persist(state.copy(state = ProvisioningState.idle, active = null, previous = null, job = null))
        return RecoveryPlan(RecoveryAction.finalize_reset, ProvisioningState.idle, gcPaths, null, "The reset finished; the SMAR Workspace was never touched.")
      }
      ProvisioningState.repairing -> return RecoveryPlan(RecoveryAction.repair, state.state, emptyList(), null, "Start a new download to repair the environment.")
      ProvisioningState.failed -> return RecoveryPlan(RecoveryAction.offer_retry, state.state, emptyList(), null, "Show the error and offer retry or repair.")
      else -> return RecoveryPlan(RecoveryAction.none, state.state, emptyList(), null, "Nothing to recover.")
    }
  }

  private fun check(to: ProvisioningState): JournalResult.Error? =
    if (Machines.provisioning.canTransition(state.state, to)) null
    else JournalResult.Error("ILLEGAL_TRANSITION", "${state.state} -> $to is not allowed.")

  private fun apply(next: JournalState): JournalResult {
    persist(next)
    return JournalResult.Ok(next.state)
  }

  /** Persist first, publish second. */
  private fun persist(next: JournalState) {
    val text = serialize(next)
    if (text == serialize(state)) return
    store.write(text)
    state = next
  }
}
