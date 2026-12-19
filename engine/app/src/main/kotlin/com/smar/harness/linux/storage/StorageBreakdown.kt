package com.smar.harness.linux.storage

import com.smar.harness.linux.contract.ReservationLedger
import java.io.IOException
import java.nio.file.FileVisitResult
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.Path
import java.nio.file.SimpleFileVisitor
import java.nio.file.attribute.BasicFileAttributes

/** Engine-managed storage buckets, matching the Power breakdown labels. */
enum class StorageArea(val wire: String) {
  base("base"),
  packs("packs"),
  home("home"),
  caches("caches"),
  logs("logs"),
  audit("audit"),
  inbox("inbox"),
  outbox("outbox"),
  downloads("downloads"),
}

data class StorageAreaUsage(val area: String, val bytes: Long)

data class StorageSnapshot(val areas: List<StorageAreaUsage>, val reservedBytes: Long, val budgetBytes: Long) {
  val totalBytes: Long get() = areas.sumOf { it.bytes } + reservedBytes
}

/**
 * Sizes the engine's own directories (never following symlinks) and adds the
 * reservation ledger's reserved bytes and budget. Only the configured roots
 * are walked; missing roots count as zero.
 */
class StorageBreakdown(
  private val roots: Map<StorageArea, Path>,
  private val ledger: ReservationLedger? = null,
) {
  fun compute(): StorageSnapshot {
    val areas = StorageArea.entries
      .filter { roots.containsKey(it) }
      .map { area -> StorageAreaUsage(area.wire, sizeOfTree(roots.getValue(area))) }
    return StorageSnapshot(areas, ledger?.reservedBytes() ?: 0L, ledger?.budgetBytes() ?: 0L)
  }

  private fun sizeOfTree(root: Path): Long {
    val path = root.toAbsolutePath().normalize()
    if (!Files.exists(path, LinkOption.NOFOLLOW_LINKS)) return 0L
    if (!Files.isDirectory(path, LinkOption.NOFOLLOW_LINKS)) {
      return try {
        Files.size(path)
      } catch (_: Exception) {
        0L
      }
    }
    var total = 0L
    try {
      Files.walkFileTree(path, object : SimpleFileVisitor<Path>() {
        override fun visitFile(file: Path, attrs: BasicFileAttributes): FileVisitResult {
          if (attrs.isRegularFile) total += attrs.size()
          return FileVisitResult.CONTINUE
        }

        override fun visitFileFailed(file: Path, error: IOException): FileVisitResult = FileVisitResult.CONTINUE
      })
    } catch (_: Exception) {
      return total
    }
    return total
  }
}
