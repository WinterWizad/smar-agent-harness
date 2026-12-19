package com.smar.harness.linux.bridge

import com.smar.harness.linux.contract.BatchManifest
import com.smar.harness.linux.contract.BridgeManifest
import com.smar.harness.linux.contract.ManifestFile
import java.nio.file.Files
import java.nio.file.Path
import java.security.MessageDigest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** Outbox listing, verified fetch and the ack ledger. */
class OutboxStoreTest {
  private lateinit var root: Path
  private lateinit var ledger: Path

  @Before
  fun setUp() {
    root = Files.createTempDirectory("outbox-test")
    ledger = root.resolveSibling("${root.fileName}-acks.json")
  }

  @After
  fun tearDown() {
    root.toFile().deleteRecursively()
    ledger.toFile().deleteRecursively()
    ledger.resolveSibling(ledger.fileName.toString() + ".tmp").toFile().delete()
  }

  private fun store() = OutboxStore(root, ledger, now = { 2_000L })

  private fun sha(bytes: ByteArray): String =
    MessageDigest.getInstance("SHA-256").digest(bytes)
      .joinToString("") { (it.toInt() and 0xff).toString(16).padStart(2, '0') }

  private fun manifest(id: String, files: List<ManifestFile>, direction: String = "outbox", createdAt: Long = 1_000L) =
    BridgeManifest.serialize(BatchManifest(id, direction, createdAt, files))

  private fun publish(id: String, files: Map<String, ByteArray>, direction: String = "outbox"): Path {
    val dir = root.resolve(id)
    Files.createDirectories(dir)
    for ((name, bytes) in files) Files.write(dir.resolve(name), bytes)
    val entries = files.map { (name, bytes) -> ManifestFile(name, bytes.size.toLong(), sha(bytes), "text/plain") }
    Files.write(dir.resolve(OutboxStore.MANIFEST), manifest(id, entries, direction).toByteArray(Charsets.UTF_8))
    return dir
  }

  @Test
  fun `lists completed batches with manifest facts`() {
    publish("out-1", linkedMapOf("a.txt" to "hello".toByteArray(), "b.bin" to byteArrayOf(1, 2, 3)))

    val batches = store().list()
    assertEquals(1, batches.size)
    val batch = batches[0]
    assertEquals("out-1", batch.batchId)
    assertEquals(1_000L, batch.createdAt)
    assertEquals(listOf("a.txt", "b.bin"), batch.files.map { it.name })
    assertEquals(5L, batch.files[0].size)
    assertEquals("text/plain", batch.files[0].mime)
    assertTrue(batch.files[0].complete)
    assertTrue(batch.files[0].mtime > 0)
    assertEquals(importIdFor("out-1", 0, batch.files[0].sha256), batch.files[0].importId)
    assertEquals(importIdFor("out-1", 1, batch.files[1].sha256), batch.files[1].importId)
  }

  @Test
  fun `skips hidden, invalid and non-regular entries`() {
    publish("good", mapOf("ok.txt" to "ok".toByteArray()))
    publish(".hidden", mapOf("h.txt" to "h".toByteArray()))
    publish("wrong-direction", mapOf("w.txt" to "w".toByteArray()), direction = "inbox")
    Files.createDirectories(root.resolve("no-manifest"))

    val mismatched = root.resolve("mismatched")
    Files.createDirectories(mismatched)
    Files.write(mismatched.resolve("m.txt"), byteArrayOf(1))
    Files.write(mismatched.resolve(OutboxStore.MANIFEST), manifest("other", listOf(ManifestFile("m.txt", 1, sha(byteArrayOf(1)), "text/plain"))).toByteArray())

    val partial = root.resolve("partial")
    Files.createDirectories(partial)
    Files.write(partial.resolve("report.txt.part"), byteArrayOf(1))
    Files.write(partial.resolve("kept.txt"), "k".toByteArray())
    Files.write(
      partial.resolve(OutboxStore.MANIFEST),
      manifest(
        "partial",
        listOf(
          ManifestFile("report.txt.part", 1, sha(byteArrayOf(1)), "text/plain"),
          ManifestFile("kept.txt", 1, sha("k".toByteArray()), "text/plain"),
        ),
      ).toByteArray(),
    )

    val directoryEntry = root.resolve("dir-entry")
    Files.createDirectories(directoryEntry.resolve("folder.txt"))
    Files.write(
      directoryEntry.resolve(OutboxStore.MANIFEST),
      manifest("dir-entry", listOf(ManifestFile("folder.txt", 1, sha(byteArrayOf(1)), "text/plain"))).toByteArray(),
    )

    val batches = store().list()
    assertEquals(listOf("good", "partial"), batches.map { it.batchId })
    assertEquals(listOf("kept.txt"), batches[1].files.map { it.name })
  }

  @Test
  fun `reports a size mismatch as incomplete`() {
    val dir = root.resolve("short")
    Files.createDirectories(dir)
    Files.write(dir.resolve("a.txt"), "abc".toByteArray())
    Files.write(
      dir.resolve(OutboxStore.MANIFEST),
      manifest("short", listOf(ManifestFile("a.txt", 5, sha("abcde".toByteArray()), "text/plain"))).toByteArray(),
    )
    val batch = store().list().single()
    assertEquals(false, batch.files.single().complete)
  }

  @Test
  fun `verify only serves a file whose size and hash still match`() {
    publish("out-2", mapOf("a.txt" to "hello".toByteArray()))
    val store = store()
    assertTrue(store.verify("out-2", "a.txt") != null)

    // Same size, different content: the hash check must reject it.
    Files.write(root.resolve("out-2").resolve("a.txt"), "world".toByteArray())
    assertNull(store.verify("out-2", "a.txt"))

    publish("out-3", mapOf("b.txt" to "gone".toByteArray()))
    Files.delete(root.resolve("out-3").resolve("b.txt"))
    assertNull(store.verify("out-3", "b.txt"))

    assertNull(store.verify("out-2", "../a.txt"))
    assertNull(store.verify("..", "a.txt"))
    assertNull(store.verify("out-2", "missing.txt"))
  }

  @Test
  fun `ack deletes files, is idempotent and finishes after a crash`() {
    publish("out-4", linkedMapOf("a.txt" to "one".toByteArray(), "b.txt" to "two".toByteArray()))
    val batch = store().list().single()
    val a = batch.files[0]
    val b = batch.files[1]

    assertEquals(1, store().ack("out-4", listOf(a.importId)))
    assertFalse(Files.exists(root.resolve("out-4").resolve("a.txt")))
    assertTrue(Files.exists(root.resolve("out-4").resolve("b.txt")))
    assertEquals(listOf("b.txt"), store().list().single().files.map { it.name })
    assertEquals(0, store().ack("out-4", listOf(a.importId)))

    // Simulate a crash between the ledger write and the delete: the file is
    // back, but the persisted ack must still remove it on the next attempt.
    Files.write(root.resolve("out-4").resolve("a.txt"), "one".toByteArray())
    assertEquals(0, store().ack("out-4", listOf(a.importId)))
    assertFalse(Files.exists(root.resolve("out-4").resolve("a.txt")))

    assertEquals(1, store().ack("out-4", listOf(b.importId)))
    assertFalse(Files.exists(root.resolve("out-4")))
    assertEquals(0, store().ack("out-4", listOf(b.importId)))
  }

  @Test
  fun `unknown ids and batches change nothing`() {
    publish("out-5", mapOf("a.txt" to "keep".toByteArray()))
    assertEquals(0, store().ack("out-5", listOf("not-an-import")))
    assertEquals(0, store().ack("missing", listOf(importIdFor("missing", 0, "0".repeat(64)))))
    assertEquals(0, store().ack("../out-5", listOf("x")))
    assertTrue(Files.exists(root.resolve("out-5").resolve("a.txt")))
    assertEquals(1, store().list().size)
  }

  @Test
  fun `the ledger is durable and pruned with its batch`() {
    publish("out-6", mapOf("a.txt" to "x".toByteArray()))
    val id = store().list().single().files.single().importId
    store().ack("out-6", listOf(id))
    assertTrue(Files.isRegularFile(ledger))
    assertFalse(Files.exists(root.resolve("out-6")))
    val text = Files.readAllBytes(ledger).toString(Charsets.UTF_8)
    assertTrue(text.contains("\"entries\":[]"))
  }
}
