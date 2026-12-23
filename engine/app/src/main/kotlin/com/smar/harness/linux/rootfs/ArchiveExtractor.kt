package com.smar.harness.linux.rootfs

import java.io.BufferedInputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.attribute.PosixFilePermission
import java.nio.file.StandardCopyOption
import java.nio.file.StandardOpenOption
import java.util.zip.GZIPInputStream

/**
 * Safe extraction of a gzip-compressed tar rootfs.
 *
 * The archive is untrusted. Every entry is checked before anything is written:
 *  - names are relative, have no ".." segment and stay under the destination;
 *  - no entry may write through a symlink created earlier;
 *  - symlink targets are relative and resolve inside the destination;
 *  - hard links point at an existing regular file inside the destination;
 *  - device nodes, FIFOs and unknown types are refused;
 *  - entry count, total bytes and per-file size are capped.
 *
 * On any error the caller deletes the staging directory; this function never
 * writes outside it.
 */
data class ExtractLimits(
  val maxEntries: Int = 50_000,
  val maxBytes: Long = 1024L * 1024 * 1024,
  val maxFileBytes: Long = 512L * 1024 * 1024,
  val maxPathChars: Int = 1024,
  val maxExtendedHeader: Int = 64 * 1024,
)

sealed class ExtractResult {
  data class Ok(val entries: Int, val bytes: Long) : ExtractResult()
  data class Error(val reason: String) : ExtractResult()
}

object ArchiveExtractor {
  private const val BLOCK = 512

  fun extractGzipTar(archive: Path, destination: Path, limits: ExtractLimits = ExtractLimits()): ExtractResult {
    Files.createDirectories(destination)
    val root = destination.toAbsolutePath().normalize()
    var entries = 0
    var bytes = 0L
    val symlinks = mutableSetOf<Path>()
    val directories = mutableListOf<Pair<Path, Long>>()
    var pendingPath: String? = null
    var pendingLink: String? = null
    var pendingMode: Long? = null

    try {
      GZIPInputStream(BufferedInputStream(Files.newInputStream(archive))).use { input ->
        val header = ByteArray(BLOCK)
        while (true) {
          if (!readFully(input, header, BLOCK)) return ExtractResult.Error("truncated archive")
          if (header.all { it == 0.toByte() }) {
            // Directory modes are applied last, deepest first, so a read-only
            // directory cannot block extracting the entries below it.
            for ((path, dirMode) in directories.sortedByDescending { it.first.toString().length }) {
              applyPermissions(path, dirMode, directory = true)?.let { return ExtractResult.Error(it) }
            }
            return ExtractResult.Ok(entries, bytes)
          }

          val prefix = cString(header, 345, 155)
          val baseName = cString(header, 0, 100)
          var name = if (prefix.isNotEmpty()) "$prefix/$baseName" else baseName
          val size = numeric(header, 124, 12)
          val type = header[156].toInt().toChar()
          var link = cString(header, 157, 100)
          if (size < 0) return ExtractResult.Error("invalid entry size")

          // Metadata entries are consumed and never written.
          if (type == 'x' || type == 'g' || type == 'L' || type == 'K') {
            if (size > limits.maxExtendedHeader) return ExtractResult.Error("extended header too large")
            val data = ByteArray(size.toInt())
            if (!readFully(input, data, data.size)) return ExtractResult.Error("truncated archive")
            skip(input, padding(size))
            when (type) {
              'x', 'g' -> for ((key, value) in parsePax(String(data, Charsets.UTF_8))) {
                if (key == "path") pendingPath = value
                if (key == "linkpath") pendingLink = value
                if (key == "mode") pendingMode = value.toLongOrNull()
              }
              'L' -> pendingPath = String(data, Charsets.UTF_8).trimEnd('\u0000', '\n')
              'K' -> pendingLink = String(data, Charsets.UTF_8).trimEnd('\u0000', '\n')
            }
            continue
          }
          pendingPath?.let {
            name = it
            pendingPath = null
          }
          pendingLink?.let {
            link = it
            pendingLink = null
          }
          // The mode field (offset 100, octal). Files must keep their execute
          // bit or PRoot refuses them ("'/bin/bash' is not executable").
          val mode = pendingMode ?: numeric(header, 100, 8)
          pendingMode = null

          entries += 1
          if (entries > limits.maxEntries) return ExtractResult.Error("too many entries")
          val relative = validateRelative(name, limits.maxPathChars)
            ?: return ExtractResult.Error("unsafe entry path: $name")
          if (relative.isEmpty()) {
            // The archive-root marker ("./"): tars made with "tar -czf ... ."
            // lead with it. Only a directory entry may carry it and there is
            // nothing to write, so it is skipped, never extracted.
            if (type != '5') return ExtractResult.Error("archive-root entry is not a directory: $name")
            if (!skip(input, size + padding(size))) return ExtractResult.Error("truncated archive")
            continue
          }
          val target = root.resolve(relative).normalize()
          if (!target.startsWith(root)) return ExtractResult.Error("entry escapes the root: $name")
          var ancestor: Path? = target.parent
          while (ancestor != null && ancestor != root) {
            if (symlinks.contains(ancestor)) return ExtractResult.Error("entry writes through a symlink: $name")
            ancestor = ancestor.parent
          }

          when (type) {
            '5' -> {
              Files.createDirectories(target)
              directories.add(target to mode)
              if (!skip(input, size + padding(size))) return ExtractResult.Error("truncated archive")
            }
            '2' -> {
              val linkPath = validateLink(link, limits.maxPathChars)
                ?: return ExtractResult.Error("unsafe symlink target: $name -> $link")
              // Absolute targets are guest-root paths (e.g. /usr/bin/mawk); the
              // chroot resolves them inside the rootfs. Relative targets are
              // relative to the link's directory.
              val resolved = if (linkPath.startsWith("/")) {
                root.resolve(linkPath.trimStart('/')).normalize()
              } else {
                target.parent.resolve(linkPath).normalize()
              }
              if (!resolved.startsWith(root)) return ExtractResult.Error("symlink escapes the root: $name -> $link")
              Files.createDirectories(target.parent)
              Files.createSymbolicLink(target, Path.of(linkPath))
              symlinks.add(target)
              if (!skip(input, size + padding(size))) return ExtractResult.Error("truncated archive")
            }
            '1' -> {
              val linkPath = validateRelative(link, limits.maxPathChars)
                ?: return ExtractResult.Error("unsafe hard link target: $name -> $link")
              val source = root.resolve(linkPath).normalize()
              if (!source.startsWith(root) || symlinks.contains(source) || !Files.isRegularFile(source)) {
                return ExtractResult.Error("unsafe hard link: $name -> $link")
              }
              Files.createDirectories(target.parent)
              try {
                Files.createLink(target, source)
              } catch (_: IOException) {
                Files.copy(source, target, StandardCopyOption.REPLACE_EXISTING)
              }
              if (!skip(input, size + padding(size))) return ExtractResult.Error("truncated archive")
            }
            '0', '7' -> {
              if (size > limits.maxFileBytes) return ExtractResult.Error("file too large: $name")
              if (bytes + size > limits.maxBytes) return ExtractResult.Error("archive budget exceeded")
              Files.createDirectories(target.parent)
              Files.newOutputStream(
                target,
                StandardOpenOption.CREATE,
                StandardOpenOption.TRUNCATE_EXISTING,
                StandardOpenOption.WRITE,
              ).use { output ->
                if (copyExactly(input, output, size) != size) return ExtractResult.Error("truncated archive")
              }
              applyPermissions(target, mode, directory = false)?.let { return ExtractResult.Error(it) }
              bytes += size
              if (!skip(input, padding(size))) return ExtractResult.Error("truncated archive")
            }
            else -> return ExtractResult.Error("unsupported entry type '$type': $name")
          }
        }
      }
    } catch (error: IOException) {
      return ExtractResult.Error("could not read the archive: ${error.message ?: "I/O error"}")
    }
  }

  private fun padding(size: Long): Long = if (size % BLOCK == 0L) 0 else BLOCK - (size % BLOCK)

  private fun readFully(input: InputStream, buffer: ByteArray, length: Int): Boolean {
    var read = 0
    while (read < length) {
      val count = input.read(buffer, read, length - read)
      if (count < 0) return false
      read += count
    }
    return true
  }

  private fun skip(input: InputStream, count: Long): Boolean {
    var remaining = count
    val scratch = ByteArray(8192)
    while (remaining > 0) {
      val read = input.read(scratch, 0, minOf(remaining, scratch.size.toLong()).toInt())
      if (read < 0) return false
      remaining -= read
    }
    return true
  }

  private fun copyExactly(input: InputStream, output: OutputStream, count: Long): Long {
    var remaining = count
    val buffer = ByteArray(8192)
    while (remaining > 0) {
      val read = input.read(buffer, 0, minOf(remaining, buffer.size.toLong()).toInt())
      if (read < 0) break
      output.write(buffer, 0, read)
      remaining -= read
    }
    return count - remaining
  }

  private fun cString(header: ByteArray, offset: Int, length: Int): String {
    var end = offset
    while (end < offset + length && header[end] != 0.toByte()) end += 1
    return String(header, offset, end - offset, Charsets.UTF_8)
  }

  private fun numeric(header: ByteArray, offset: Int, length: Int): Long {
    if ((header[offset].toInt() and 0x80) != 0) {
      var value = (header[offset].toLong() and 0x7f)
      for (index in 1 until length) value = (value shl 8) or (header[offset + index].toLong() and 0xff)
      return value
    }
    val text = String(header, offset, length, Charsets.US_ASCII).trim(' ', '\u0000')
    return if (text.isEmpty()) 0 else text.toLongOrNull(8) ?: -1
  }

  /**
   * Applies the tar mode's nine permission bits and returns an error, or null.
   *
   * Only rwx bits are honoured: setuid/setgid/sticky are dropped because PRoot
   * emulates the guest root as the app user. The owner always keeps read/write
   * (files) or rwx (directories), so the app can manage and clean up its own
   * rootfs. Filesystems without POSIX modes (host unit tests) are left alone.
   */
  private fun applyPermissions(path: Path, rawMode: Long, directory: Boolean): String? {
    // Default modes: 0644 for files, 0755 for directories.
    val fallback = if (directory) 0x1ed else 0x1a4
    // Owner floor: 0700 for directories, 0600 for files.
    val owner = if (directory) 0x1c0 else 0x180
    val bits = (if (rawMode == 0L) fallback else (rawMode and 0x1ff).toInt()) or owner
    val permissions = mutableSetOf<PosixFilePermission>()
    if (bits and 0x100 != 0) permissions.add(PosixFilePermission.OWNER_READ)
    if (bits and 0x080 != 0) permissions.add(PosixFilePermission.OWNER_WRITE)
    if (bits and 0x040 != 0) permissions.add(PosixFilePermission.OWNER_EXECUTE)
    if (bits and 0x020 != 0) permissions.add(PosixFilePermission.GROUP_READ)
    if (bits and 0x010 != 0) permissions.add(PosixFilePermission.GROUP_WRITE)
    if (bits and 0x008 != 0) permissions.add(PosixFilePermission.GROUP_EXECUTE)
    if (bits and 0x004 != 0) permissions.add(PosixFilePermission.OTHERS_READ)
    if (bits and 0x002 != 0) permissions.add(PosixFilePermission.OTHERS_WRITE)
    if (bits and 0x001 != 0) permissions.add(PosixFilePermission.OTHERS_EXECUTE)
    return try {
      Files.setPosixFilePermissions(path, permissions)
      null
    } catch (_: UnsupportedOperationException) {
      null
    } catch (_: IOException) {
      "could not set file mode: ${path.fileName}"
    }
  }

  private fun parsePax(text: String): List<Pair<String, String>> {
    val records = mutableListOf<Pair<String, String>>()
    var index = 0
    while (index < text.length) {
      val space = text.indexOf(' ', index)
      if (space < 0) break
      val length = text.substring(index, space).toIntOrNull() ?: break
      if (length <= 0 || index + length > text.length) break
      val record = text.substring(space + 1, index + length).trimEnd('\n')
      val equals = record.indexOf('=')
      if (equals > 0) records.add(record.substring(0, equals) to record.substring(equals + 1))
      index += length
    }
    return records
  }

  /**
   * Relative, no "..", bounded. Leading "./" is normal tar noise and is
   * dropped; a name of only "." segments (".", "./") is the archive-root
   * marker and returns "" (the caller skips it).
   */
  internal fun validateRelative(raw: String, maxChars: Int): String? {
    if (raw.isEmpty() || raw.length > maxChars) return null
    if (raw.startsWith("/") || raw.contains('\u0000')) return null
    val parts = raw.split('/').filter { it.isNotEmpty() && it != "." }
    if (parts.any { it == ".." }) return null
    if (parts.isEmpty()) return if (raw.all { it == '.' || it == '/' }) "" else null
    return parts.joinToString("/")
  }

  /** Link targets may be relative with ".." or absolute (guest root), but must resolve inside the root (checked by the caller). */
  internal fun validateLink(raw: String, maxChars: Int): String? {
    if (raw.isEmpty() || raw.length > maxChars) return null
    if (raw.contains('\u0000')) return null
    return raw
  }
}
