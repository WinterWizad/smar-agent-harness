package com.smar.harness.linux.packs

import com.google.gson.JsonArray
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.smar.harness.linux.contract.Machines
import com.smar.harness.linux.contract.PackInstallState
import com.smar.harness.linux.contract.ReleaseResult
import com.smar.harness.linux.contract.ReservationLedger
import com.smar.harness.linux.contract.ReserveResult

data class PackRecord(
  val packId: String,
  val version: String,
  val state: PackInstallState,
  val archivePath: String? = null,
  val extractPath: String? = null,
  val installedPath: String? = null,
  val reservationId: String? = null,
  val downloadBytes: Long = 0,
  val installedBytes: Long = 0,
  val error: String? = null,
  val createdAt: Long = 0,
  val updatedAt: Long = 0,
)

interface PackJournalStore {
  fun read(): String?
  fun write(text: String)
}

sealed class PackOutcome {
  data class Ok(val record: PackRecord) : PackOutcome()
  data class Error(val code: String, val message: String) : PackOutcome()
}

enum class PackRecoveryAction { none, discard_download, discard_extract, retry_register, mark_broken, resume_removal }

data class PackRecoveryPlan(val packId: String, val action: PackRecoveryAction, val gcPaths: List<String>, val note: String)

data class PackRecoveryReport(val plans: List<PackRecoveryPlan>, val released: List<String>)

/**
 * Resumable pack installation journal (state/packs.json), driven by the pack
 * state machine from the protocol contract.
 *
 * Storage is reserved on `reserved` (download + installed size, because the
 * archive and the extracted tree can coexist), committed to the installed size
 * on `installed`, and released on failure or removal. Transitions are persisted
 * before they are reported, so a crash leaves a record that [recover] can
 * resolve: partial downloads/extractions are discarded and their reservation
 * released, a registration with a present tree is retried, a missing tree is
 * marked broken, and a removal resumes.
 */
class PackInstallJournal(
  private val store: PackJournalStore,
  private val now: () -> Long = { System.currentTimeMillis() },
  private val ledger: ReservationLedger? = null,
) {
  var discarded: Int = 0
    private set
  private val records = load()

  @Synchronized
  fun records(): List<PackRecord> = records.values.toList()

  @Synchronized
  fun record(packId: String): PackRecord? = records[packId]

  /** Starts (or restarts after failed/removed) one pack installation. */
  @Synchronized
  fun plan(manifest: PackManifest): PackOutcome {
    val existing = records[manifest.id]
    if (existing != null && existing.state != PackInstallState.failed && existing.state != PackInstallState.removed) {
      return PackOutcome.Error("EXISTS", "Pack \"${manifest.id}\" already has a ${existing.state} record.")
    }
    val record = PackRecord(
      packId = manifest.id,
      version = manifest.version,
      state = PackInstallState.planned,
      reservationId = "pack:${manifest.id}",
      downloadBytes = manifest.downloadBytes,
      installedBytes = manifest.installedBytes,
      createdAt = existing?.createdAt ?: now(),
      updatedAt = now(),
    )
    records[manifest.id] = record
    save()
    return PackOutcome.Ok(record)
  }

  @Synchronized
  fun transition(
    packId: String,
    to: PackInstallState,
    archivePath: String? = null,
    extractPath: String? = null,
    installedPath: String? = null,
  ): PackOutcome {
    val record = records[packId] ?: return PackOutcome.Error("NOT_FOUND", "No record for pack \"$packId\".")
    if (!Machines.packInstall.canTransition(record.state, to)) {
      return PackOutcome.Error("ILLEGAL_TRANSITION", "${record.state} -> $to is not allowed.")
    }
    if (to == PackInstallState.reserved && ledger != null) {
      val id = record.reservationId ?: "pack:$packId"
      when (val reserved = ledger.reserve(id, record.downloadBytes + record.installedBytes, "pack $packId")) {
        is ReserveResult.Error -> return PackOutcome.Error(reserved.code.name, reserved.message)
        is ReserveResult.Ok -> Unit
      }
    }
    val next = record.copy(
      state = to,
      archivePath = archivePath ?: record.archivePath,
      extractPath = extractPath ?: record.extractPath,
      installedPath = installedPath ?: record.installedPath,
      error = null,
      updatedAt = now(),
    )
    records[packId] = next
    if (ledger != null) {
      when (to) {
        PackInstallState.installed -> ledger.commit(next.reservationId ?: "pack:$packId", next.installedBytes)
        PackInstallState.removed -> {
          ledger.release(next.reservationId ?: "pack:$packId")
          ledger.releaseCommitted(next.reservationId ?: "pack:$packId")
        }
        else -> Unit
      }
    }
    save()
    return PackOutcome.Ok(next)
  }

  @Synchronized
  fun fail(packId: String, reason: String): PackOutcome {
    val record = records[packId] ?: return PackOutcome.Error("NOT_FOUND", "No record for pack \"$packId\".")
    if (!Machines.packInstall.canTransition(record.state, PackInstallState.failed)) {
      return PackOutcome.Error("ILLEGAL_TRANSITION", "${record.state} -> failed is not allowed.")
    }
    val next = record.copy(
      state = PackInstallState.failed,
      error = reason.trim().take(200).ifEmpty { "failed" },
      updatedAt = now(),
    )
    records[packId] = next
    ledger?.release(next.reservationId ?: "pack:$packId")
    save()
    return PackOutcome.Ok(next)
  }

  /** Resolves every non-terminal record after a crash and persists the result. */
  @Synchronized
  fun recover(
    extractExists: (String) -> Boolean = { true },
    installedExists: (String) -> Boolean = { true },
  ): PackRecoveryReport {
    val at = now()
    val plans = mutableListOf<PackRecoveryPlan>()
    val released = mutableListOf<String>()
    fun release(record: PackRecord) {
      val id = record.reservationId ?: return
      if (ledger?.release(id) is ReleaseResult.Ok) released.add(id)
    }
    for (packId in records.keys.toList()) {
      val record = records.getValue(packId)
      when (record.state) {
        PackInstallState.planned, PackInstallState.reserved,
        PackInstallState.downloading, PackInstallState.verifying,
        -> {
          release(record)
          records[packId] = record.copy(
            state = PackInstallState.failed,
            error = "interrupted during ${record.state}",
            updatedAt = at,
          )
          plans.add(
            PackRecoveryPlan(
              packId,
              PackRecoveryAction.discard_download,
              listOfNotNull(record.archivePath),
              "The unverified archive was discarded and its reservation released.",
            ),
          )
        }
        PackInstallState.extracting -> {
          release(record)
          records[packId] = record.copy(
            state = PackInstallState.failed,
            error = "interrupted during extraction",
            updatedAt = at,
          )
          plans.add(
            PackRecoveryPlan(
              packId,
              PackRecoveryAction.discard_extract,
              listOfNotNull(record.extractPath).filter(extractExists),
              "The partial extraction was discarded and its reservation released.",
            ),
          )
        }
        PackInstallState.registering -> {
          val path = record.installedPath
          if (path != null && installedExists(path)) {
            plans.add(
              PackRecoveryPlan(packId, PackRecoveryAction.retry_register, emptyList(), "The extracted tree is present; registration is retried."),
            )
          } else {
            release(record)
            records[packId] = record.copy(
              state = PackInstallState.broken,
              error = "the installed tree is missing",
              updatedAt = at,
            )
            plans.add(
              PackRecoveryPlan(packId, PackRecoveryAction.mark_broken, emptyList(), "No installed tree; the pack is marked broken."),
            )
          }
        }
        PackInstallState.removing -> {
          plans.add(
            PackRecoveryPlan(packId, PackRecoveryAction.resume_removal, emptyList(), "Removal resumes where it stopped."),
          )
        }
        else -> plans.add(PackRecoveryPlan(packId, PackRecoveryAction.none, emptyList(), "Nothing to recover."))
      }
    }
    save()
    return PackRecoveryReport(plans, released)
  }

  private fun trim() {
    while (records.size > MAX_RECORDS) {
      val victim = records.values
        .filter { it.state == PackInstallState.removed || it.state == PackInstallState.failed }
        .minByOrNull { it.updatedAt }?.packId
        ?: records.values.minByOrNull { it.updatedAt }?.packId
        ?: break
      records.remove(victim)
    }
  }

  private fun load(): MutableMap<String, PackRecord> {
    val loaded = linkedMapOf<String, PackRecord>()
    val text = try {
      store.read()
    } catch (_: Exception) {
      null
    }
    if (text.isNullOrBlank()) return loaded
    var skipped = 0
    try {
      val root = JsonParser.parseString(text)
      if (!root.isJsonObject || root.asJsonObject.get("version")?.asInt != VERSION) {
        discarded = 1
        return loaded
      }
      val list = root.asJsonObject.getAsJsonArray("records") ?: return loaded
      for (element in list) {
        val item = element.takeIf { it.isJsonObject }?.asJsonObject ?: run { skipped += 1; continue }
        val packId = item.string("packId")
        val version = item.string("version")
        val state = item.string("state")?.let { name -> PackInstallState.entries.firstOrNull { it.name == name } }
        val createdAt = item.long("createdAt")
        if (packId == null || !SAFE_ID.matches(packId) || version == null || state == null ||
          createdAt == null || createdAt <= 0
        ) {
          skipped += 1
          continue
        }
        loaded[packId] = PackRecord(
          packId = packId,
          version = version,
          state = state,
          archivePath = item.string("archivePath"),
          extractPath = item.string("extractPath"),
          installedPath = item.string("installedPath"),
          reservationId = item.string("reservationId"),
          downloadBytes = item.long("downloadBytes") ?: 0,
          installedBytes = item.long("installedBytes") ?: 0,
          error = item.string("error"),
          createdAt = createdAt,
          updatedAt = item.long("updatedAt") ?: createdAt,
        )
      }
    } catch (_: Exception) {
      discarded = 1
      return linkedMapOf()
    }
    discarded = skipped
    return loaded
  }

  private fun save() {
    trim()
    val root = JsonObject().apply {
      addProperty("version", VERSION)
      add("records", JsonArray().apply {
        records.values.forEach { record ->
          add(JsonObject().apply {
            addProperty("packId", record.packId)
            addProperty("version", record.version)
            addProperty("state", record.state.name)
            addProperty("archivePath", record.archivePath)
            addProperty("extractPath", record.extractPath)
            addProperty("installedPath", record.installedPath)
            addProperty("reservationId", record.reservationId)
            addProperty("downloadBytes", record.downloadBytes)
            addProperty("installedBytes", record.installedBytes)
            addProperty("error", record.error)
            addProperty("createdAt", record.createdAt)
            addProperty("updatedAt", record.updatedAt)
          })
        }
      })
    }
    store.write(root.toString())
  }

  companion object {
    const val VERSION = 1
    const val MAX_RECORDS = 64
    private val SAFE_ID = Regex("^[a-z0-9][a-z0-9-]{0,63}$")
  }
}

private fun JsonObject.string(name: String): String? =
  get(name)?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isString }?.asString

private fun JsonObject.long(name: String): Long? =
  get(name)?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isNumber }?.asLong
