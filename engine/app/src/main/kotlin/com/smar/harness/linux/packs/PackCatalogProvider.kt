package com.smar.harness.linux.packs

import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.Path
import java.security.MessageDigest

/**
 * Loads the signed pack catalog from disk only after checking its pinned
 * SHA-256. The expected hash comes from the verified release metadata, so a
 * swapped or truncated catalog is refused before it is parsed.
 */
class PackCatalogProvider(
  private val file: Path,
  private val expectedSha256: () -> String?,
  private val maxBytes: Long = 512 * 1024,
) {
  fun load(): PackCatalogResult {
    if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)) {
      return PackCatalogResult.Invalid(listOf("The signed pack catalog is not installed."))
    }
    val expected = expectedSha256()?.trim()?.lowercase()
    if (expected == null || !SHA256.matches(expected)) {
      return PackCatalogResult.Invalid(listOf("The pinned pack catalog hash is missing."))
    }
    val bytes = try {
      Files.readAllBytes(file)
    } catch (_: Exception) {
      return PackCatalogResult.Invalid(listOf("The pack catalog could not be read."))
    }
    if (bytes.size > maxBytes) {
      return PackCatalogResult.Invalid(listOf("The pack catalog is too large."))
    }
    if (sha256(bytes) != expected) {
      return PackCatalogResult.Invalid(listOf("The pack catalog does not match the pinned hash."))
    }
    return PackCatalog.parse(String(bytes, Charsets.UTF_8))
  }

  private fun sha256(bytes: ByteArray): String =
    MessageDigest.getInstance("SHA-256").digest(bytes)
      .joinToString("") { (it.toInt() and 0xff).toString(16).padStart(2, '0') }

  companion object {
    private val SHA256 = Regex("^[0-9a-f]{64}$")
  }
}
