package com.smar.harness.linux.contract

import com.google.gson.JsonArray
import com.google.gson.JsonElement
import com.google.gson.JsonObject
import com.google.gson.JsonParser

/**
 * Mirror of mobile/src/services/terminal/bridgeManifest.ts (the validate/parse
 * side the engine needs when it receives a batch).
 *
 * A stored manifest with a damaged entry reports the damage; a manifest that
 * breaks a cap or repeats a name is rejected whole.
 */
data class ManifestFile(val name: String, val size: Long, val sha256: String, val mime: String)
data class BatchManifest(val batchId: String, val direction: String, val createdAt: Long, val files: List<ManifestFile>)

sealed class ManifestValidation {
  data class Ok(val manifest: BatchManifest) : ManifestValidation()
  data class Invalid(val errors: List<String>) : ManifestValidation()
}

sealed class ManifestParse {
  data class Ok(val manifest: BatchManifest, val discarded: Int) : ManifestParse()
  data class Invalid(val error: String, val discarded: Int) : ManifestParse()
}

object BridgeManifest {
  const val VERSION = 1
  const val MAX_ENTRY_NAME = 200
  const val MAX_FILES = 20
  const val MAX_BYTES = 100L * 1024 * 1024
  private val MIME = Regex("^[a-z0-9][a-z0-9.+-]*/[a-z0-9][a-z0-9.+-]*$")
  private val SHA256 = Regex("^[0-9a-f]{64}$")
  private val BATCH_ID = Regex("^[A-Za-z0-9._-]{1,128}$")
  private val UNSAFE_NAME = Regex("[<>:\"/\\\\|?*]")
  private val SPACES = Regex("\\s+")

  private fun fit(name: String): String {
    if (name.length <= MAX_ENTRY_NAME) return name
    val dot = name.lastIndexOf('.')
    val ext = if (dot > 0 && name.length - dot <= 16) name.substring(dot) else ""
    val base = if (ext.isNotEmpty()) name.substring(0, dot) else name
    return base.take(maxOf(1, MAX_ENTRY_NAME - ext.length)) + ext
  }

  /** One safe flat entry name, or null when nothing usable remains. */
  fun safeEntryName(raw: String?): String? {
    val last = (raw ?: "").replace('\\', '/').split('/').filter { it.isNotEmpty() }.lastOrNull() ?: ""
    val printable = buildString {
      for (char in last) if (char.code >= 0x20 && char.code != 0x7f) append(char)
    }
    val cleaned = printable.replace(UNSAFE_NAME, "_").replace(SPACES, " ").trim()
    if (cleaned.isEmpty() || cleaned == "." || cleaned == "..") return null
    return fit(cleaned)
  }

  private fun stringValue(element: JsonElement?): String? {
    if (element == null || !element.isJsonPrimitive || !element.asJsonPrimitive.isString) return null
    return element.asString
  }

  fun parseFileEntry(element: JsonElement?): ManifestFile? {
    if (element == null || !element.isJsonObject) return null
    val item = element.asJsonObject
    val name = safeEntryName(stringValue(item.get("name"))) ?: return null
    val sizeElement = item.get("size") ?: return null
    if (!sizeElement.isJsonPrimitive || !sizeElement.asJsonPrimitive.isNumber) return null
    val size = sizeElement.asLong
    if (size < 0 || sizeElement.asDouble != size.toDouble()) return null
    val sha256 = stringValue(item.get("sha256"))?.trim()?.lowercase() ?: return null
    if (!SHA256.matches(sha256)) return null
    val mime = stringValue(item.get("mime"))?.trim()?.lowercase() ?: return null
    if (mime.length > 100 || !MIME.matches(mime)) return null
    return ManifestFile(name, size, sha256, mime)
  }

  fun validate(raw: JsonElement?): ManifestValidation {
    if (raw == null || !raw.isJsonObject) return ManifestValidation.Invalid(listOf("The manifest is not an object."))
    val item = raw.asJsonObject
    val errors = mutableListOf<String>()

    val batchId = stringValue(item.get("batchId"))?.trim()
    if (batchId == null || !BATCH_ID.matches(batchId) || batchId == "." || batchId == "..") {
      errors.add("batchId is missing or unsafe.")
    }
    val direction = stringValue(item.get("direction"))?.trim()
    if (direction != "inbox" && direction != "outbox") errors.add("direction must be \"inbox\" or \"outbox\".")
    val createdAtElement = item.get("createdAt")
    val createdAt = if (createdAtElement?.isJsonPrimitive == true && createdAtElement.asJsonPrimitive.isNumber) createdAtElement.asLong else -1L
    if (createdAt <= 0) errors.add("createdAt is invalid.")

    val parsed = mutableListOf<ManifestFile>()
    val filesElement = item.get("files")
    if (filesElement == null || !filesElement.isJsonArray) {
      errors.add("files must be an array.")
    } else {
      val files = filesElement.asJsonArray
      if (files.isEmpty()) errors.add("A batch needs at least one file.")
      if (files.size() > MAX_FILES) errors.add("Too many files (max $MAX_FILES).")
      val seen = mutableSetOf<String>()
      var total = 0L
      files.forEachIndexed { index, element ->
        val file = parseFileEntry(element)
        if (file == null) {
          errors.add("File ${index + 1} is invalid.")
        } else {
          if (!seen.add(file.name.lowercase())) errors.add("Duplicate file name \"${file.name}\".")
          total += file.size
          parsed.add(file)
        }
      }
      if (total > MAX_BYTES) errors.add("Batch is too large ($total bytes; max $MAX_BYTES).")
    }

    if (errors.isNotEmpty()) return ManifestValidation.Invalid(errors)
    return ManifestValidation.Ok(BatchManifest(batchId as String, direction as String, createdAt, parsed))
  }

  fun parse(text: String): ManifestParse {
    val raw = try {
      JsonParser.parseString(text)
    } catch (_: Exception) {
      return ManifestParse.Invalid("The manifest is not valid JSON.", 0)
    }
    if (!raw.isJsonObject) return ManifestParse.Invalid("The manifest is not an object.", 0)
    val envelope = raw.asJsonObject
    val filesElement = envelope.get("files")
    if (envelope.get("version")?.asInt != VERSION || filesElement == null || !filesElement.isJsonArray) {
      return ManifestParse.Invalid("The manifest has an unsupported version or shape.", 0)
    }
    val files = mutableListOf<ManifestFile>()
    var discarded = 0
    for (element in filesElement.asJsonArray) {
      val file = parseFileEntry(element)
      if (file == null) discarded += 1 else files.add(file)
    }
    val candidate = JsonObject().apply {
      add("batchId", envelope.get("batchId"))
      add("direction", envelope.get("direction"))
      add("createdAt", envelope.get("createdAt"))
      add(
        "files",
        JsonArray().apply {
          files.forEach { file ->
            add(
              JsonObject().apply {
                addProperty("name", file.name)
                addProperty("size", file.size)
                addProperty("sha256", file.sha256)
                addProperty("mime", file.mime)
              },
            )
          }
        },
      )
    }
    return when (val validated = validate(candidate)) {
      is ManifestValidation.Invalid -> ManifestParse.Invalid(validated.errors.joinToString(" "), discarded)
      is ManifestValidation.Ok -> ManifestParse.Ok(validated.manifest, discarded)
    }
  }

  fun serialize(manifest: BatchManifest): String = JsonObject().apply {
    addProperty("version", VERSION)
    addProperty("batchId", manifest.batchId)
    addProperty("direction", manifest.direction)
    addProperty("createdAt", manifest.createdAt)
    add(
      "files",
      JsonArray().apply {
        manifest.files.forEach { file ->
          add(
            JsonObject().apply {
              addProperty("name", file.name)
              addProperty("size", file.size)
              addProperty("sha256", file.sha256)
              addProperty("mime", file.mime)
            },
          )
        }
      },
    )
  }.toString()
}
