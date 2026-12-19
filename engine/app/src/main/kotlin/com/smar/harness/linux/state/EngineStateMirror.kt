package com.smar.harness.linux.state

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.smar.harness.linux.contract.Limits
import com.smar.harness.linux.contract.RootfsRef

/** The subset of Power settings the engine mirrors. */
data class MirroredSettings(
  val terminalEnabled: Boolean = true,
  val browserAutomation: Boolean = false,
  val maxSessions: Int = Limits.MAX_SESSIONS,
  val storageBudgetBytes: Long = Limits.STORAGE_SOFT_BUDGET_BYTES,
)

data class EngineMirror(
  val epoch: String,
  val protocolVersion: Int,
  val engineVersion: String,
  val rootfs: RootfsRef?,
  val settings: MirroredSettings,
  val updatedAt: Long,
)

/** What loading the mirror had to repair or discard. */
data class MirrorLoad(val mirror: EngineMirror, val repaired: List<String>, val discarded: Int)

interface MirrorStore {
  fun read(): String?
  fun write(text: String)
}

/**
 * The engine's small authoritative state document (state/engine.json): epoch,
 * active rootfs pointer, protocol/version and the mirrored Power settings.
 *
 * Writes go through [MirrorStore] (file-backed with temp + rename in the
 * service). Loading never trusts the file: unknown/invalid fields are repaired
 * or discarded, a stale epoch is adopted, a rootfs pointer whose tree vanished
 * is cleared, and the repaired document is written back. A corrupt file starts
 * from safe defaults; the raw file is not used to guess values.
 */
class EngineStateMirror(
  private val store: MirrorStore,
  private val now: () -> Long = { System.currentTimeMillis() },
) {
  private var state: EngineMirror = defaults("unknown")

  fun current(): EngineMirror = state

  @Synchronized
  fun load(epoch: String, rootfsExists: (String) -> Boolean = { true }): MirrorLoad {
    val cleanEpoch = cleanEpoch(epoch)
    val text = store.read()
    val repaired = mutableListOf<String>()
    var discarded = 0
    var next = if (text.isNullOrBlank()) {
      defaults(cleanEpoch)
    } else {
      when (val parsed = parse(text, repaired)) {
        null -> {
          discarded = 1
          defaults(cleanEpoch)
        }
        else -> parsed
      }
    }
    if (next.epoch != cleanEpoch) {
      next = next.copy(epoch = cleanEpoch, updatedAt = now())
      repaired.add("epoch")
    }
    val rootfs = next.rootfs
    if (rootfs != null && !rootfsExists(rootfs.path)) {
      next = next.copy(rootfs = null, updatedAt = now())
      repaired.add("rootfs")
    }
    state = next
    if (text == null || serialize(state) != text) store.write(serialize(state))
    return MirrorLoad(state, repaired, discarded)
  }

  @Synchronized
  fun updateSettings(settings: MirroredSettings): EngineMirror {
    state = state.copy(settings = clamp(settings), updatedAt = now())
    store.write(serialize(state))
    return state
  }

  @Synchronized
  fun setRootfs(rootfs: RootfsRef?): EngineMirror {
    state = state.copy(rootfs = rootfs, updatedAt = now())
    store.write(serialize(state))
    return state
  }

  @Synchronized
  fun setProtocol(protocolVersion: Int, engineVersion: String?): EngineMirror {
    state = state.copy(
      protocolVersion = maxOf(0, protocolVersion),
      engineVersion = (engineVersion ?: "").trim().take(128),
      updatedAt = now(),
    )
    store.write(serialize(state))
    return state
  }

  @Synchronized
  fun setEpoch(epoch: String): EngineMirror {
    state = state.copy(epoch = cleanEpoch(epoch), updatedAt = now())
    store.write(serialize(state))
    return state
  }

  private fun parse(text: String, repaired: MutableList<String>): EngineMirror? {
    val root = try {
      JsonParser.parseString(text)
    } catch (_: Exception) {
      return null
    }
    if (!root.isJsonObject) return null
    val item = root.asJsonObject
    if (item.get("version")?.asInt != VERSION) return null
    val protocol = item.int("protocolVersion") ?: 0
    if (protocol < 0) repaired.add("protocolVersion")
    val version = item.string("engineVersion")?.trim() ?: ""
    if (version.length > 128) repaired.add("engineVersion")
    return EngineMirror(
      epoch = item.string("epoch")?.let(::cleanEpoch) ?: "unknown",
      protocolVersion = maxOf(0, protocol),
      engineVersion = version.take(128),
      rootfs = parseRootfs(item.get("rootfs")?.takeIf { it.isJsonObject }?.asJsonObject, repaired),
      settings = parseSettings(item.get("settings")?.takeIf { it.isJsonObject }?.asJsonObject, repaired),
      updatedAt = item.long("updatedAt")?.takeIf { it > 0 } ?: now(),
    )
  }

  private fun parseSettings(item: JsonObject?, repaired: MutableList<String>): MirroredSettings {
    if (item == null) {
      repaired.add("settings")
      return MirroredSettings()
    }
    val raw = MirroredSettings(
      terminalEnabled = item.boolean("terminalEnabled") ?: true,
      browserAutomation = item.boolean("browserAutomation") ?: false,
      maxSessions = item.int("maxSessions") ?: Limits.MAX_SESSIONS,
      storageBudgetBytes = item.long("storageBudgetBytes") ?: Limits.STORAGE_SOFT_BUDGET_BYTES,
    )
    val clamped = clamp(raw)
    if (clamped != raw) repaired.add("settings")
    return clamped
  }

  private fun parseRootfs(item: JsonObject?, repaired: MutableList<String>): RootfsRef? {
    if (item == null) return null
    val version = item.string("version")?.trim().orEmpty()
    val schema = item.int("schema")
    val path = item.string("path")?.trim().orEmpty()
    if (version.isEmpty() || version.length > 64 || version.any { it.code < 0x20 } ||
      schema == null || schema < 0 || path.isEmpty() || path.length > 1024 || path.any { it.code < 0x20 }
    ) {
      repaired.add("rootfs")
      return null
    }
    return RootfsRef(version, schema, path)
  }

  private fun clamp(settings: MirroredSettings): MirroredSettings = settings.copy(
    maxSessions = settings.maxSessions.coerceIn(1, Limits.MAX_SESSIONS),
    storageBudgetBytes = settings.storageBudgetBytes.coerceIn(MIN_STORAGE_BYTES, MAX_STORAGE_BYTES),
  )

  private fun defaults(epoch: String) =
    EngineMirror(epoch, 0, "", null, MirroredSettings(), now())

  private fun cleanEpoch(value: String): String {
    val text = value.trim().take(128)
    if (text.isEmpty() || text.any { it.code < 0x20 || it.code == 0x7f }) return "unknown"
    return text
  }

  companion object {
    const val VERSION = 1
    const val MIN_STORAGE_BYTES = 256L * 1024 * 1024
    const val MAX_STORAGE_BYTES = 8L * 1024 * 1024 * 1024

    fun serialize(mirror: EngineMirror): String = JsonObject().apply {
      addProperty("version", VERSION)
      addProperty("epoch", mirror.epoch)
      addProperty("protocolVersion", mirror.protocolVersion)
      addProperty("engineVersion", mirror.engineVersion)
      add("rootfs", mirror.rootfs?.let { rootfs ->
        JsonObject().apply {
          addProperty("version", rootfs.version)
          addProperty("schema", rootfs.schema)
          addProperty("path", rootfs.path)
        }
      })
      add("settings", JsonObject().apply {
        addProperty("terminalEnabled", mirror.settings.terminalEnabled)
        addProperty("browserAutomation", mirror.settings.browserAutomation)
        addProperty("maxSessions", mirror.settings.maxSessions)
        addProperty("storageBudgetBytes", mirror.settings.storageBudgetBytes)
      })
      addProperty("updatedAt", mirror.updatedAt)
    }.toString()
  }
}

private fun JsonObject.string(name: String): String? =
  get(name)?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isString }?.asString

private fun JsonObject.long(name: String): Long? =
  get(name)?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isNumber }?.asLong

private fun JsonObject.int(name: String): Int? = long(name)?.takeIf { it in Int.MIN_VALUE..Int.MAX_VALUE }?.toInt()

private fun JsonObject.boolean(name: String): Boolean? =
  get(name)?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isBoolean }?.asBoolean
