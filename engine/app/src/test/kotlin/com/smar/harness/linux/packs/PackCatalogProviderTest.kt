package com.smar.harness.linux.packs

import java.nio.file.Files
import java.nio.file.Path
import java.security.MessageDigest
import org.junit.After
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** Catalog delivery is gated on the pinned hash. */
class PackCatalogProviderTest {
  private lateinit var dir: Path
  private lateinit var file: Path
  private val catalog =
    """{"version":1,"snapshot":"20260101T000000Z","packs":[
      {"id":"node","version":"1.0.0","archiveUrl":"https://github.com/smar/node.tar.gz","sha256":"${"a".repeat(64)}","downloadBytes":10,"installedBytes":20}
    ]}"""

  @Before
  fun setUp() {
    dir = Files.createTempDirectory("pack-catalog")
    file = dir.resolve("pack-catalog.json")
    Files.write(file, catalog.toByteArray())
  }

  @After
  fun tearDown() {
    dir.toFile().deleteRecursively()
  }

  private fun sha(bytes: ByteArray): String =
    MessageDigest.getInstance("SHA-256").digest(bytes)
      .joinToString("") { (it.toInt() and 0xff).toString(16).padStart(2, '0') }

  private fun provider(hash: String?, max: Long = 512 * 1024) =
    PackCatalogProvider(file, expectedSha256 = { hash }, maxBytes = max)

  @Test
  fun `a matching pinned hash yields the catalog`() {
    val result = provider(sha(catalog.toByteArray())).load()
    assertTrue("$result", result is PackCatalogResult.Ok)
    assertTrue((result as PackCatalogResult.Ok).catalog.get("node") != null)
  }

  @Test
  fun `the expected hash is case-insensitive`() {
    assertTrue(provider(sha(catalog.toByteArray()).uppercase()).load() is PackCatalogResult.Ok)
  }

  @Test
  fun `a mismatched hash is refused before parsing`() {
    val result = provider("0".repeat(64)).load()
    assertTrue(result is PackCatalogResult.Invalid)
    assertTrue((result as PackCatalogResult.Invalid).errors.any { it.contains("pinned hash") })
  }

  @Test
  fun `a missing file or hash is refused`() {
    Files.delete(file)
    assertTrue(provider(sha(catalog.toByteArray())).load() is PackCatalogResult.Invalid)

    Files.write(file, catalog.toByteArray())
    assertTrue(provider(null).load() is PackCatalogResult.Invalid)
    assertTrue(provider("not-a-hash").load() is PackCatalogResult.Invalid)
  }

  @Test
  fun `an oversized catalog is refused`() {
    assertTrue(provider(sha(catalog.toByteArray()), max = 10).load() is PackCatalogResult.Invalid)
  }

  @Test
  fun `a valid hash over malformed content still fails parsing`() {
    val garbage = "not a catalog".toByteArray()
    Files.write(file, garbage)
    assertTrue(provider(sha(garbage)).load() is PackCatalogResult.Invalid)
  }
}
