package com.smar.harness.linux.contract

import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.Path
import java.nio.file.StandardCopyOption

/**
 * File-backed [LedgerStore]: one JSON document, written through temp + rename
 * so a crash can never leave a half-written ledger. A missing or unreadable
 * file reads as null (the ledger then starts empty).
 */
class FileLedgerStore(private val file: Path) : LedgerStore {
  override fun read(): String? {
    if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)) return null
    return try {
      String(Files.readAllBytes(file), Charsets.UTF_8)
    } catch (_: Exception) {
      null
    }
  }

  override fun write(text: String) {
    file.parent?.let { Files.createDirectories(it) }
    val temp = file.resolveSibling(file.fileName.toString() + ".tmp")
    Files.write(temp, text.toByteArray(Charsets.UTF_8))
    try {
      Files.move(temp, file, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)
    } catch (_: AtomicMoveNotSupportedException) {
      Files.move(temp, file, StandardCopyOption.REPLACE_EXISTING)
    }
  }
}
