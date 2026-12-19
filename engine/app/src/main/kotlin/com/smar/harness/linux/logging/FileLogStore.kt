package com.smar.harness.linux.logging

import java.io.File

/** Rotated engine log segments as plain files: `engine.N.log` in one directory. */
class FileLogStore(private val directory: File, private val baseName: String = "engine") : LogStore {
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
