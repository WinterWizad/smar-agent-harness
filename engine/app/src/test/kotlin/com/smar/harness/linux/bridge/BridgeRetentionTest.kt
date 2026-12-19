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

/** Expiry policy, claims and the guarantee that only the bridge roots are touched. */
class BridgeRetentionTest {
  private lateinit var base: Path
  private lateinit var inbox: Path
  private lateinit var outbox: Path
  private lateinit var claimsFile: Path
  private var clock = 100L * DAY

  @Before
  fun setUp() {
    base = Files.createTempDirectory("retention-test")
    inbox = base.resolve("data/inbox")
    outbox = base.resolve("data/outbox")
    claimsFile = base.resolve("data/state/bridge-claims.json")
    Files.createDirectories(inbox)
    Files.createDirectories(outbox)
  }

  @After
  fun tearDown() {
    base.toFile().deleteRecursively()
  }

  private fun retention(): BridgeRetention =
    BridgeRetention(inbox, outbox, BridgeClaims(claimsFile, now = { clock }), now = { clock })

  private fun diskBytes(root: Path): Long =
    root.toFile().walkTopDown().filter { it.isFile }.sumOf { it.length() }

  private fun sha(bytes: ByteArray): String =
    MessageDigest.getInstance("SHA-256").digest(bytes)
      .joinToString("") { (it.toInt() and 0xff).toString(16).padStart(2, '0') }

  private fun batch(root: Path, id: String, createdAt: Long, bytes: Int = 10): Path {
    val dir = root.resolve(id)
    Files.createDirectories(dir)
    val content = ByteArray(bytes) { it.toByte() }
    Files.write(dir.resolve("a.txt"), content)
    val direction = if (root == inbox) "inbox" else "outbox"
    val manifest = BatchManifest(direction = direction, batchId = id, createdAt = createdAt, files = listOf(ManifestFile("a.txt", bytes.toLong(), sha(content), "text/plain")))
    Files.write(dir.resolve("manifest.json"), BridgeManifest.serialize(manifest).toByteArray())
    return dir
  }

  @Test
  fun `counts both directions and their bytes`() {
    batch(inbox, "in-1", clock, bytes = 10)
    batch(outbox, "out-1", clock, bytes = 25)
    val batches = retention().batches()
    assertEquals(listOf("in-1", "out-1"), batches.map { it.batchId })
    assertEquals(listOf("inbox", "outbox"), batches.map { it.direction })
    // Everything on disk counts, manifests included.
    assertEquals(diskBytes(inbox) + diskBytes(outbox), retention().totalBytes())
  }

  @Test
  fun `warns a day early and keeps the batch until the warning is a day old`() {
    batch(inbox, "in-1", clock - 6 * DAY - HOUR)
    val warnedAt = clock
    val first = retention().review()
    assertTrue(first.warned.contains("in-1"))
    assertTrue(first.expired.isEmpty())

    // At the 7-day mark, but only 23 h after the warning: still kept.
    clock = warnedAt + 23 * HOUR
    val second = retention().sweep()
    assertTrue(second.expired.isEmpty())
    assertTrue(Files.isDirectory(inbox.resolve("in-1")))

    // A full warning day has passed: the sweep may now delete it.
    clock = warnedAt + DAY
    val stored = diskBytes(inbox.resolve("in-1"))
    val third = retention().sweep()
    assertTrue(third.expired.contains("in-1"))
    assertEquals(stored, third.freedBytes)
    assertFalse(Files.exists(inbox.resolve("in-1")))
  }

  @Test
  fun `a batch first seen after expiry is warned before it is deleted`() {
    clock = 10 * DAY
    batch(outbox, "out-old", clock - 8 * DAY)
    val first = retention().sweep()
    assertTrue(first.expired.isEmpty())
    assertTrue(Files.isDirectory(outbox.resolve("out-old")))

    clock += DAY
    val second = retention().sweep()
    assertTrue(second.expired.contains("out-old"))
    assertFalse(Files.exists(outbox.resolve("out-old")))
  }

  @Test
  fun `a claimed batch is never expired`() {
    batch(outbox, "out-claimed", clock - 30 * DAY)
    retention().claim("out-claimed")
    val report = retention().sweep()
    assertTrue(report.expired.isEmpty())
    assertTrue(Files.isDirectory(outbox.resolve("out-claimed")))
  }

  @Test
  fun `sweep only touches the bridge roots`() {
    val workspace = base.resolve("workspace")
    Files.createDirectories(workspace.resolve("in-old"))
    Files.write(workspace.resolve("in-old/note.md"), "keep me".toByteArray())

    batch(inbox, "in-old", clock - 8 * DAY)
    retention().sweep()
    clock += DAY
    val report = retention().sweep()
    assertTrue(report.expired.contains("in-old"))
    assertFalse(Files.exists(inbox.resolve("in-old")))

    assertTrue(Files.isDirectory(workspace.resolve("in-old")))
    assertEquals("keep me", Files.readAllBytes(workspace.resolve("in-old/note.md")).toString(Charsets.UTF_8))
  }

  @Test
  fun `hidden staging directories are not batches`() {
    val staging = inbox.resolve(".staging-in-9-x")
    Files.createDirectories(staging)
    Files.write(staging.resolve("a.txt"), ByteArray(5))
    val report = retention().sweep()
    assertTrue(report.expired.isEmpty())
    assertTrue(Files.isDirectory(staging))
    // Quota accounting still counts their bytes.
    assertEquals(5L, retention().totalBytes())
  }

  @Test
  fun `claims are durable across restarts and pruned with deleted batches`() {
    val dir = batch(outbox, "out-2", clock - 20 * DAY)
    retention().claim("out-2")
    // A fresh instance (a restart) still sees the claim.
    assertTrue(BridgeClaims(claimsFile).entry("out-2")?.claimedAt != null)

    dir.toFile().deleteRecursively()
    retention().review()
    assertNull(BridgeClaims(claimsFile).entry("out-2"))
  }

  @Test
  fun `a deleted batch is reported for ledger release`() {
    batch(inbox, "in-1", clock - 8 * DAY)
    val deleted = mutableListOf<String>()
    val retention = BridgeRetention(
      inbox,
      outbox,
      BridgeClaims(claimsFile, now = { clock }),
      now = { clock },
      onDeleted = { deleted.add("${it.direction}:${it.batchId}") },
    )
    retention.sweep() // first sweep only warns
    clock += DAY
    val report = retention.sweep()
    assertTrue(report.expired.contains("in-1"))
    assertEquals(listOf("inbox:in-1"), deleted)
  }

  private companion object {
    const val DAY = 24L * 60 * 60 * 1000
    const val HOUR = 60L * 60 * 1000
  }
}
