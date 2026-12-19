package com.smar.harness.linux.audit

import java.io.File

/**
 * Rotated audit segments as plain files: `audit.N.log` in one directory.
 * Uses java.io so it runs both on Android and in host tests; the engine keeps
 * the directory in its private storage.
 */
class FileAuditStore(private val directory: File, private val baseName: String = "audit") : AuditStore {
  private fun file(segment: Int): File = File(directory, "$baseName.$segment.log")

  override fun read(segment: Int): String? {
    val file = file(segment)
    return if (file.exists()) file.readText() else null
  }

  override fun write(segment: Int, text: String) {
    directory.mkdirs()
    file(segment).writeText(text)
  }

  override fun remove(segment: Int) {
    file(segment).delete()
  }
}
