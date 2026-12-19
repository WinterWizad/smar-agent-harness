package com.smar.harness.linux.packs

import com.google.gson.JsonElement
import com.google.gson.JsonObject
import com.google.gson.JsonParser

/**
 * One curated pack, pinned to a Debian snapshot. The archive is fetched from
 * the release URL, verified against [sha256] and only then extracted.
 */
data class PackManifest(
  val id: String,
  val version: String,
  val snapshot: String,
  val archiveUrl: String,
  val sha256: String,
  val downloadBytes: Long,
  val installedBytes: Long,
  val dependencies: List<String> = emptyList(),
  val conflicts: List<String> = emptyList(),
)

sealed class PackCatalogResult {
  data class Ok(val catalog: PackCatalog, val discarded: Int) : PackCatalogResult()
  data class Invalid(val errors: List<String>) : PackCatalogResult()
}

sealed class PackOrder {
  data class Ok(val order: List<String>) : PackOrder()
  data class Error(val message: String) : PackOrder()
}

/**
 * The signed catalog of curated packs. Every pack shares the catalog's pinned
 * snapshot, so a resolved install can never mix two Debian snapshots.
 */
class PackCatalog private constructor(private val byId: Map<String, PackManifest>) {
  fun all(): List<PackManifest> = byId.values.toList()

  fun get(id: String): PackManifest? = byId[id]

  /**
   * Install order for [requested], dependencies first. Already installed packs
   * (and their dependencies) are skipped; conflicts are checked across the
   * requested, resolved and installed sets.
   */
  fun installOrder(requested: Set<String>, installed: Set<String> = emptySet()): PackOrder {
    val order = mutableListOf<String>()
    val resolved = mutableSetOf<String>()
    val visiting = linkedSetOf<String>()

    fun visit(id: String): String? {
      if (id in installed || id in resolved) return null
      if (id in visiting) return "Pack dependency cycle: ${(visiting + id).joinToString(" -> ")}."
      val manifest = byId[id] ?: return "Unknown pack \"$id\"."
      visiting.add(id)
      for (dependency in manifest.dependencies) {
        val error = visit(dependency)
        if (error != null) return error
      }
      visiting.remove(id)
      resolved.add(id)
      order.add(id)
      return null
    }

    for (id in requested.sorted()) {
      val error = visit(id)
      if (error != null) return PackOrder.Error(error)
    }

    val relevant = requested + resolved + installed
    for (id in relevant.sorted()) {
      val manifest = byId[id] ?: continue
      val clash = manifest.conflicts.firstOrNull { it in relevant && it != id }
      if (clash != null) return PackOrder.Error("Pack \"$id\" conflicts with \"$clash\".")
    }
    return PackOrder.Ok(order)
  }

  companion object {
    const val VERSION = 1
    const val MAX_PACKS = 64
    private val ID = Regex("^[a-z0-9][a-z0-9-]{0,63}$")
    private val VERSION_TEXT = Regex("^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")
    private val SNAPSHOT = Regex("^[0-9]{8}T[0-9]{6}Z$")
    private val SHA256 = Regex("^[0-9a-f]{64}$")

    fun parse(text: String): PackCatalogResult {
      val root = try {
        JsonParser.parseString(text)
      } catch (_: Exception) {
        return PackCatalogResult.Invalid(listOf("The catalog is not valid JSON."))
      }
      if (!root.isJsonObject) return PackCatalogResult.Invalid(listOf("The catalog is not an object."))
      val envelope = root.asJsonObject
      if (envelope.get("version")?.asInt != VERSION) {
        return PackCatalogResult.Invalid(listOf("Unsupported catalog version."))
      }
      val snapshot = envelope.string("snapshot")
      if (snapshot == null || !SNAPSHOT.matches(snapshot)) {
        return PackCatalogResult.Invalid(listOf("The catalog snapshot is missing or invalid."))
      }
      val packs = envelope.get("packs")
      if (packs == null || !packs.isJsonArray) {
        return PackCatalogResult.Invalid(listOf("The catalog has no pack list."))
      }
      if (packs.asJsonArray.size() > MAX_PACKS) {
        return PackCatalogResult.Invalid(listOf("The catalog has too many packs (max $MAX_PACKS)."))
      }

      val errors = mutableListOf<String>()
      val parsed = mutableListOf<PackManifest>()
      var discarded = 0
      for (element in packs.asJsonArray) {
        val manifest = parseManifest(element, snapshot)
        if (manifest == null) discarded += 1 else parsed.add(manifest)
      }
      val duplicates = parsed.groupBy { it.id }.filterValues { it.size > 1 }.keys
      if (duplicates.isNotEmpty()) errors.add("Duplicate pack ids: ${duplicates.sorted().joinToString(", ")}.")
      if (parsed.isEmpty()) errors.add("The catalog has no valid packs.")
      if (errors.isNotEmpty()) return PackCatalogResult.Invalid(errors)
      return PackCatalogResult.Ok(PackCatalog(parsed.associateBy { it.id }), discarded)
    }

    private fun parseManifest(element: JsonElement, snapshot: String): PackManifest? {
      if (!element.isJsonObject) return null
      val item = element.asJsonObject
      val id = item.string("id")?.trim() ?: return null
      val version = item.string("version")?.trim() ?: return null
      val url = item.string("archiveUrl")?.trim() ?: return null
      val sha = item.string("sha256")?.trim()?.lowercase() ?: return null
      val download = item.long("downloadBytes") ?: return null
      val installed = item.long("installedBytes") ?: return null
      if (!ID.matches(id) || !VERSION_TEXT.matches(version)) return null
      if (!SHA256.matches(sha) || download <= 0 || installed <= 0) return null
      if (!safeUrl(url)) return null
      val dependencies = names(item, "dependencies") ?: return null
      val conflicts = names(item, "conflicts") ?: return null
      if (id in dependencies || id in conflicts) return null
      if (dependencies.any { it in conflicts }) return null
      return PackManifest(id, version, snapshot, url, sha, download, installed, dependencies, conflicts)
    }

    /** An https URL with a host, no credentials, and no pin-breaking parts. */
    private fun safeUrl(raw: String): Boolean {
      if (!raw.startsWith("https://")) return false
      val rest = raw.removePrefix("https://")
      if (rest.isEmpty() || rest.startsWith("/") || rest.contains('@') || rest.contains(' ')) return false
      val host = rest.substringBefore('/').substringBefore(':')
      return host.contains('.') && !host.startsWith(".") && !host.endsWith(".")
    }

    private fun names(item: JsonObject, field: String): List<String>? {
      val element = item.get(field) ?: return emptyList()
      if (!element.isJsonArray) return null
      val names = mutableListOf<String>()
      for (entry in element.asJsonArray) {
        if (!entry.isJsonPrimitive || !entry.asJsonPrimitive.isString) return null
        val name = entry.asString
        if (!ID.matches(name) || name in names) return null
        names.add(name)
      }
      return names
    }
  }
}

private fun JsonObject.string(name: String): String? =
  get(name)?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isString }?.asString

private fun JsonObject.long(name: String): Long? =
  get(name)?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isNumber }?.asLong
