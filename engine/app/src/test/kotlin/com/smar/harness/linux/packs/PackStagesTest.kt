package com.smar.harness.linux.packs

import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.nio.file.Files
import java.nio.file.Path
import java.security.MessageDigest
import java.util.zip.GZIPOutputStream
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** The real download, verify, extract and register stages (offline parts). */
class PackStagesTest {
  private lateinit var dir: Path

  @Before
  fun setUp() {
    dir = Files.createTempDirectory("pack-stages")
  }

  @After
  fun tearDown() {
    dir.toFile().deleteRecursively()
  }

  private fun sha(bytes: ByteArray): String =
    MessageDigest.getInstance("SHA-256").digest(bytes)
      .joinToString("") { (it.toInt() and 0xff).toString(16).padStart(2, '0') }

  private fun manifest(
    download: Long = 5,
    installed: Long = 100,
    sha256: String = sha("hello".toByteArray()),
    url: String = "https://github.com/smar/node.tar.gz",
  ) = PackManifest("node", "1.0.0", "20260101T000000Z", url, sha256, download, installed)

  private fun transport(bytes: ByteArray, opened: MutableList<String>? = null): PackTransport =
    PackTransport { url, _, _ ->
      opened?.add(url)
      ByteArrayInputStream(bytes)
    }

  @Test
  fun `a download streams the exact bytes and renames the part file`() {
    val destination = dir.resolve("downloads/node.tar.gz")
    val result = HttpPackDownloader(transport("hello".toByteArray())).download(manifest(), destination)
    assertTrue("$result", result is PackStageResult.Ok)
    assertEquals("hello", Files.readAllBytes(destination).toString(Charsets.UTF_8))
    assertFalse(Files.exists(destination.resolveSibling("node.tar.gz.part")))
  }

  @Test
  fun `an oversized or short download is refused and cleaned up`() {
    val destination = dir.resolve("downloads/node.tar.gz")
    val oversized = HttpPackDownloader(transport("hello!".toByteArray())).download(manifest(), destination)
    assertTrue(oversized is PackStageResult.Error)
    assertFalse(Files.exists(destination))
    assertFalse(Files.exists(destination.resolveSibling("node.tar.gz.part")))

    val short = HttpPackDownloader(transport("hi".toByteArray())).download(manifest(), destination)
    assertTrue(short is PackStageResult.Error)
    assertFalse(Files.exists(destination))
  }

  @Test
  fun `non-https urls are refused without opening a connection`() {
    val opened = mutableListOf<String>()
    val result = HttpPackDownloader(transport(ByteArray(0), opened))
      .download(manifest(url = "http://github.com/smar/node.tar.gz"), dir.resolve("x.tar.gz"))
    assertTrue(result is PackStageResult.Error)
    assertTrue(opened.isEmpty())
  }

  @Test
  fun `a transport failure leaves no partial file`() {
    val destination = dir.resolve("downloads/node.tar.gz")
    val failing = PackTransport { _, _, _ ->
      object : InputStream() {
        private var read = 0
        override fun read(): Int {
          if (read >= 2) throw IOException("connection reset")
          read += 1
          return 'h'.code
        }
      }
    }
    val result = HttpPackDownloader(failing).download(manifest(), destination)
    assertTrue(result is PackStageResult.Error)
    assertFalse(Files.exists(destination))
    assertFalse(Files.exists(destination.resolveSibling("node.tar.gz.part")))
  }

  @Test
  fun `the verifier checks size and hash`() {
    val archive = dir.resolve("node.tar.gz")
    Files.write(archive, "hello".toByteArray())
    val verifier = Sha256PackVerifier()
    assertTrue(verifier.verify(manifest(), archive) is PackStageResult.Ok)
    assertTrue(verifier.verify(manifest(sha256 = "0".repeat(64)), archive) is PackStageResult.Error)
    assertTrue(verifier.verify(manifest(download = 4), archive) is PackStageResult.Error)
    assertTrue(verifier.verify(manifest(), dir.resolve("missing.tar.gz")) is PackStageResult.Error)
  }

  @Test
  fun `the extractor unpacks a verified archive within the installed cap`() {
    val archive = dir.resolve("pack.tar.gz")
    Files.write(archive, tarGz(mapOf("bin/node" to "binary".toByteArray())))
    val destination = dir.resolve("staging/node")
    val result = ArchivePackExtractor().extract(manifest(installed = 100), archive, destination)
    assertTrue("$result", result is PackStageResult.Ok)
    assertEquals("binary", Files.readAllBytes(destination.resolve("bin/node")).toString(Charsets.UTF_8))
  }

  @Test
  fun `the extractor removes a tree that exceeds the installed cap`() {
    val archive = dir.resolve("pack.tar.gz")
    Files.write(archive, tarGz(mapOf("bin/node" to ByteArray(100))))
    val destination = dir.resolve("staging/node")
    val result = ArchivePackExtractor().extract(manifest(installed = 10), archive, destination)
    assertTrue(result is PackStageResult.Error)
    assertFalse(Files.exists(destination))
  }

  @Test
  fun `the registrar moves the tree and records a manifest`() {
    val tools = dir.resolve("tools")
    val tree = dir.resolve("staging/node")
    Files.createDirectories(tree)
    Files.write(tree.resolve("bin"), byteArrayOf(1))
    val registrar = DirectoryPackRegistrar(tools, now = { 7L })

    val target = tools.resolve("node")
    assertTrue(registrar.register(manifest(), tree, target) is PackStageResult.Ok)
    assertFalse(Files.exists(tree))
    assertTrue(Files.exists(target.resolve("bin")))
    val record = Files.readAllBytes(tools.resolve(".manifests/node.json")).toString(Charsets.UTF_8)
    assertTrue(record.contains("\"id\":\"node\""))
    assertTrue(record.contains("\"installedAt\":7"))

    registrar.rollback(manifest(), target)
    assertFalse(Files.exists(target))
    assertFalse(Files.exists(tools.resolve(".manifests/node.json")))
  }

  @Test
  fun `the registrar refuses an existing target, a missing tree or an outside path`() {
    val tools = dir.resolve("tools")
    Files.createDirectories(tools.resolve("node"))
    val tree = dir.resolve("staging/node")
    Files.createDirectories(tree)
    val registrar = DirectoryPackRegistrar(tools)
    assertTrue(registrar.register(manifest(), tree, tools.resolve("node")) is PackStageResult.Error)
    assertTrue(registrar.register(manifest(), dir.resolve("missing"), tools.resolve("python")) is PackStageResult.Error)
    assertTrue(registrar.register(manifest(), tree, dir.resolve("elsewhere/node")) is PackStageResult.Error)
  }

  /** Minimal ustar writer: one header per file, then the end marker. */
  private fun tarGz(files: Map<String, ByteArray>): ByteArray {
    val out = ByteArrayOutputStream()
    GZIPOutputStream(out).use { gzip ->
      for ((name, data) in files) {
        val header = ByteArray(512)
        fun put(text: String, offset: Int, length: Int) {
          val bytes = text.toByteArray(Charsets.UTF_8)
          System.arraycopy(bytes, 0, header, offset, minOf(bytes.size, length))
        }
        put(name, 0, 100)
        put("0000644", 100, 8)
        put("0000000", 108, 8)
        put("0000000", 116, 8)
        put(data.size.toString(8).padStart(11, '0'), 124, 12)
        put("00000000000", 136, 12)
        header[156] = '0'.code.toByte()
        put("ustar", 257, 6)
        put("00", 263, 2)
        for (index in 148 until 156) header[index] = ' '.code.toByte()
        var sum = 0
        for (byte in header) sum += byte.toInt() and 0xff
        put(sum.toString(8).padStart(6, '0'), 148, 6)
        header[154] = 0
        header[155] = ' '.code.toByte()
        gzip.write(header)
        gzip.write(data)
        val pad = if (data.size % 512 == 0) 0 else 512 - data.size % 512
        gzip.write(ByteArray(pad))
      }
      gzip.write(ByteArray(1024))
    }
    return out.toByteArray()
  }
}
