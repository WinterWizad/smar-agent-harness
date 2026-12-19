package com.smar.harness.linux.packs

import com.google.gson.JsonObject
import com.smar.harness.linux.rootfs.ArchiveExtractor
import com.smar.harness.linux.rootfs.ExtractLimits
import com.smar.harness.linux.rootfs.ExtractResult
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.nio.file.StandardOpenOption
import java.security.MessageDigest

/** Opens the archive stream; injectable so the downloader is testable offline. */
fun interface PackTransport {
  fun open(url: String, connectTimeoutMs: Int, readTimeoutMs: Int): InputStream
}

/** The real transport: HTTPS GET with explicit timeouts. */
class HttpsPackTransport : PackTransport {
  override fun open(url: String, connectTimeoutMs: Int, readTimeoutMs: Int): InputStream {
    val connection = URL(url).openConnection() as HttpURLConnection
    connection.connectTimeout = connectTimeoutMs
    connection.readTimeout = readTimeoutMs
    connection.instanceFollowRedirects = true
    connection.requestMethod = "GET"
    return connection.inputStream
  }
}

/**
 * Streams an archive to a `.part` file, enforcing the manifest's exact size,
 * then renames it into place. A failed or oversized download leaves nothing.
 */
class HttpPackDownloader(
  private val transport: PackTransport = HttpsPackTransport(),
  private val connectTimeoutMs: Int = 30_000,
  private val readTimeoutMs: Int = 30_000,
) : PackDownloader {
  override fun download(manifest: PackManifest, destination: Path): PackStageResult {
    if (!manifest.archiveUrl.startsWith("https://")) {
      return PackStageResult.Error("Pack archives must use https.")
    }
    val part = destination.resolveSibling(destination.fileName.toString() + ".part")
    var complete = false
    try {
      Files.createDirectories(destination.parent)
      var total = 0L
      transport.open(manifest.archiveUrl, connectTimeoutMs, readTimeoutMs).use { input ->
        Files.newOutputStream(part, StandardOpenOption.CREATE, StandardOpenOption.TRUNCATE_EXISTING).use { output ->
          val buffer = ByteArray(64 * 1024)
          while (true) {
            val read = input.read(buffer)
            if (read < 0) break
            total += read
            if (total > manifest.downloadBytes) {
              return PackStageResult.Error("The archive is larger than the manifest says.")
            }
            output.write(buffer, 0, read)
          }
        }
      }
      if (total != manifest.downloadBytes) {
        return PackStageResult.Error("The archive is $total bytes; the manifest says ${manifest.downloadBytes}.")
      }
      try {
        Files.move(part, destination, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)
      } catch (_: AtomicMoveNotSupportedException) {
        Files.move(part, destination, StandardCopyOption.REPLACE_EXISTING)
      }
      complete = true
      return PackStageResult.Ok
    } catch (error: Exception) {
      return PackStageResult.Error("Download failed: ${error.message ?: "I/O error"}")
    } finally {
      if (!complete) {
        runCatching { Files.deleteIfExists(part) }
      }
    }
  }
}

/** Size and SHA-256 must match the pinned manifest before anything is extracted. */
class Sha256PackVerifier : PackVerifier {
  override fun verify(manifest: PackManifest, archive: Path): PackStageResult {
    if (!Files.isRegularFile(archive, LinkOption.NOFOLLOW_LINKS)) {
      return PackStageResult.Error("The archive is missing.")
    }
    val size = try {
      Files.size(archive)
    } catch (_: Exception) {
      return PackStageResult.Error("The archive cannot be read.")
    }
    if (size != manifest.downloadBytes) {
      return PackStageResult.Error("The archive is $size bytes; the manifest says ${manifest.downloadBytes}.")
    }
    val hash = try {
      sha256Of(archive)
    } catch (_: Exception) {
      return PackStageResult.Error("The archive cannot be hashed.")
    }
    if (!hash.equals(manifest.sha256, ignoreCase = true)) {
      return PackStageResult.Error("The archive does not match the pinned hash.")
    }
    return PackStageResult.Ok
  }

  private fun sha256Of(path: Path): String {
    val digest = MessageDigest.getInstance("SHA-256")
    Files.newInputStream(path).use { input ->
      val buffer = ByteArray(64 * 1024)
      while (true) {
        val read = input.read(buffer)
        if (read < 0) break
        digest.update(buffer, 0, read)
      }
    }
    return digest.digest().joinToString("") { (it.toInt() and 0xff).toString(16).padStart(2, '0') }
  }
}

/** Verified archive -> staging tree, bounded by the manifest's installed size. */
class ArchivePackExtractor : PackExtractor {
  override fun extract(manifest: PackManifest, archive: Path, destination: Path): PackStageResult {
    deleteTreeSafely(destination)
    val limits = ExtractLimits(
      maxBytes = manifest.installedBytes,
      maxFileBytes = manifest.installedBytes,
    )
    return when (val result = ArchiveExtractor.extractGzipTar(archive, destination, limits)) {
      is ExtractResult.Ok -> PackStageResult.Ok
      is ExtractResult.Error -> {
        deleteTreeSafely(destination)
        PackStageResult.Error("Extraction failed: ${result.reason}")
      }
    }
  }
}

/**
 * Moves the extracted tree into `/opt/smar/<id>` and records a manifest next to
 * it (`/opt/smar/.manifests/<id>.json`), so removal knows what it owns.
 */
class DirectoryPackRegistrar(
  private val installedRoot: Path,
  private val now: () -> Long = { System.currentTimeMillis() },
) : PackRegistrar {
  override fun register(manifest: PackManifest, tree: Path, installedPath: Path): PackStageResult {
    val root = installedRoot.toAbsolutePath().normalize()
    val target = installedPath.toAbsolutePath().normalize()
    if (target.parent != root) return PackStageResult.Error("The install path is outside the pack root.")
    if (!Files.isDirectory(tree, LinkOption.NOFOLLOW_LINKS)) {
      return PackStageResult.Error("The extracted tree is missing.")
    }
    if (Files.exists(target, LinkOption.NOFOLLOW_LINKS)) {
      return PackStageResult.Error("Pack \"${manifest.id}\" is already installed.")
    }
    return try {
      Files.createDirectories(root)
      try {
        Files.move(tree, target, StandardCopyOption.ATOMIC_MOVE)
      } catch (_: AtomicMoveNotSupportedException) {
        Files.move(tree, target)
      }
      writeManifest(manifest)
      PackStageResult.Ok
    } catch (error: Exception) {
      deleteTreeSafely(target)
      PackStageResult.Error("Registration failed: ${error.message ?: "I/O error"}")
    }
  }

  override fun rollback(manifest: PackManifest, installedPath: Path) {
    deleteTreeSafely(installedPath)
    runCatching { Files.deleteIfExists(manifestFile(manifest.id)) }
  }

  private fun manifestFile(packId: String): Path = installedRoot.resolve(".manifests").resolve("$packId.json")

  private fun writeManifest(manifest: PackManifest) {
    val file = manifestFile(manifest.id)
    Files.createDirectories(file.parent)
    val record = JsonObject().apply {
      addProperty("id", manifest.id)
      addProperty("version", manifest.version)
      addProperty("snapshot", manifest.snapshot)
      addProperty("archiveUrl", manifest.archiveUrl)
      addProperty("sha256", manifest.sha256)
      addProperty("downloadBytes", manifest.downloadBytes)
      addProperty("installedBytes", manifest.installedBytes)
      addProperty("installedAt", now())
    }
    val temp = file.resolveSibling(file.fileName.toString() + ".tmp")
    Files.write(temp, record.toString().toByteArray(Charsets.UTF_8))
    try {
      Files.move(temp, file, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)
    } catch (_: AtomicMoveNotSupportedException) {
      Files.move(temp, file, StandardCopyOption.REPLACE_EXISTING)
    }
  }
}
