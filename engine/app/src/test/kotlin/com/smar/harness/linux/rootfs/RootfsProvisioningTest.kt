package com.smar.harness.linux.rootfs

import com.smar.harness.linux.contract.FileLedgerStore
import com.smar.harness.linux.contract.JournalStore
import com.smar.harness.linux.contract.ProvisioningJournal
import com.smar.harness.linux.contract.ReservationLedger
import com.smar.harness.linux.contract.RootfsRef
import java.io.ByteArrayOutputStream
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.attribute.PosixFilePermissions
import java.util.zip.GZIPOutputStream
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assume
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** Minimal ustar writer for test archives. */
private class Tar {
  private val out = ByteArrayOutputStream()

  private fun header(name: String, size: Long, type: Char, link: String, mode: String = "0000644"): ByteArray {
    val block = ByteArray(512)
    fun put(text: String, offset: Int, length: Int) {
      val bytes = text.toByteArray(Charsets.UTF_8)
      System.arraycopy(bytes, 0, block, offset, minOf(bytes.size, length))
    }
    put(name, 0, 100)
    put(mode, 100, 8)
    put("0000000", 108, 8)
    put("0000000", 116, 8)
    put(size.toString(8).padStart(11, '0'), 124, 12)
    put("00000000000", 136, 12)
    block[156] = type.code.toByte()
    put(link, 157, 100)
    put("ustar", 257, 6)
    put("00", 263, 2)
    for (index in 148 until 156) block[index] = ' '.code.toByte()
    var sum = 0
    for (byte in block) sum += byte.toInt() and 0xff
    put(sum.toString(8).padStart(6, '0'), 148, 6)
    block[154] = 0
    block[155] = ' '.code.toByte()
    return block
  }

  private fun padding(size: Int): Int = if (size % 512 == 0) 0 else 512 - (size % 512)

  fun file(name: String, data: ByteArray, mode: String = "0000644"): Tar {
    out.write(header(name, data.size.toLong(), '0', "", mode))
    out.write(data)
    out.write(ByteArray(padding(data.size)))
    return this
  }

  fun dir(name: String, mode: String = "0000755"): Tar {
    out.write(header(name, 0, '5', "", mode))
    return this
  }

  fun symlink(name: String, target: String): Tar {
    out.write(header(name, 0, '2', target))
    return this
  }

  fun raw(name: String, type: Char, data: ByteArray = ByteArray(0)): Tar {
    out.write(header(name, data.size.toLong(), type, ""))
    out.write(data)
    out.write(ByteArray(padding(data.size)))
    return this
  }

  fun bytes(): ByteArray = out.toByteArray()

  fun writeGz(path: Path): Path {
    GZIPOutputStream(Files.newOutputStream(path)).use {
      it.write(out.toByteArray())
      it.write(ByteArray(1024))
    }
    return path
  }
}

class ArchiveExtractorTest {
  @get:Rule
  val folder = TemporaryFolder()

  private fun archive(name: String = "rootfs.tar.gz"): Path = folder.newFile(name).toPath()

  @Test
  fun `extracts regular files and directories`() {
    val root = folder.newFolder("root").toPath()
    val source = archive()
    Tar()
      .dir("etc")
      .file("etc/hostname", "smar\n".toByteArray())
      .dir("usr")
      .dir("usr/bin")
      .file("usr/bin/tool", byteArrayOf(1, 2, 3))
      .writeGz(source)

    val result = ArchiveExtractor.extractGzipTar(source, root)
    assertTrue(result is ExtractResult.Ok)
    assertEquals("smar\n", String(Files.readAllBytes(root.resolve("etc/hostname"))))
    assertArrayEquals(byteArrayOf(1, 2, 3), Files.readAllBytes(root.resolve("usr/bin/tool")))
    assertTrue(Files.isDirectory(root.resolve("usr/bin")))
  }

  @Test
  fun `a leading archive-root marker is skipped`() {
    // Tars made with "tar -czf ... ." lead with a "./" directory entry; the
    // bundled Debian rootfs does too. It must be skipped, not refused.
    val root = folder.newFolder("rootdot").toPath()
    val source = archive("rootdot.tar.gz")
    Tar()
      .dir("./")
      .dir("./etc")
      .file("./etc/hostname", "smar\n".toByteArray())
      .writeGz(source)

    val result = ArchiveExtractor.extractGzipTar(source, root)
    assertTrue("$result", result is ExtractResult.Ok)
    assertEquals("smar\n", String(Files.readAllBytes(root.resolve("etc/hostname"))))
    assertTrue(Files.isDirectory(root.resolve("etc")))
  }

  @Test
  fun `a non-directory archive-root marker is refused`() {
    val root = folder.newFolder("rootfile").toPath()
    val source = archive("rootfile.tar.gz")
    Tar().raw("./", '0', "x".toByteArray()).writeGz(source)
    assertTrue(ArchiveExtractor.extractGzipTar(source, root) is ExtractResult.Error)
  }

  @Test
  fun `file modes are preserved so executables stay executable`() {
    Assume.assumeTrue(hasPosix(root()))
    val root = folder.newFolder("modes").toPath()
    val source = archive("modes.tar.gz")
    Tar()
      .dir("bin", "0000755")
      .file("bin/tool", byteArrayOf(1, 2, 3), "0000755")
      .file("etc/plain", "x".toByteArray(), "0000644")
      .writeGz(source)

    val result = ArchiveExtractor.extractGzipTar(source, root)
    assertTrue("$result", result is ExtractResult.Ok)
    // PRoot refuses a binary without the execute bit ("not executable").
    assertTrue(Files.isExecutable(root.resolve("bin/tool")))
    assertEquals("rwxr-xr-x", PosixFilePermissions.toString(Files.getPosixFilePermissions(root.resolve("bin/tool"))))
    assertEquals("rw-r--r--", PosixFilePermissions.toString(Files.getPosixFilePermissions(root.resolve("etc/plain"))))
    assertEquals("rwxr-xr-x", PosixFilePermissions.toString(Files.getPosixFilePermissions(root.resolve("bin"))))
  }

  @Test
  fun `setuid bits are dropped and the owner keeps access`() {
    Assume.assumeTrue(hasPosix(root()))
    val root = folder.newFolder("setuid").toPath()
    val source = archive("setuid.tar.gz")
    Tar()
      .file("sbin/suid", byteArrayOf(1), "004755")
      .dir("readonly", "000555")
      .file("readonly/x", "x".toByteArray(), "000400")
      .writeGz(source)

    val result = ArchiveExtractor.extractGzipTar(source, root)
    assertTrue("$result", result is ExtractResult.Ok)
    // 04755 -> 0755 (no setuid), 0555 -> 0755 (owner can still manage it).
    assertEquals("rwxr-xr-x", PosixFilePermissions.toString(Files.getPosixFilePermissions(root.resolve("sbin/suid"))))
    assertEquals("rwxr-xr-x", PosixFilePermissions.toString(Files.getPosixFilePermissions(root.resolve("readonly"))))
    assertEquals("rw-r-----", PosixFilePermissions.toString(Files.getPosixFilePermissions(root.resolve("readonly/x"))))
  }

  private fun hasPosix(root: Path): Boolean =
    Files.getFileStore(root).supportsFileAttributeView("posix")

  private fun root(): Path = folder.root.toPath()

  @Test
  fun `entries cannot escape the root`() {
    val parent = folder.newFolder("sandbox").toPath()
    val root = Files.createDirectories(parent.resolve("root"))
    val relative = archive("relative.tar.gz")
    Tar().file("../evil.txt", "x".toByteArray()).writeGz(relative)
    assertTrue(ArchiveExtractor.extractGzipTar(relative, root) is ExtractResult.Error)
    assertFalse(Files.exists(parent.resolve("evil.txt")))

    val absolute = archive("absolute.tar.gz")
    Tar().file("/etc/passwd", "x".toByteArray()).writeGz(absolute)
    assertTrue(ArchiveExtractor.extractGzipTar(absolute, root) is ExtractResult.Error)
  }

  @Test
  fun `symlinks cannot escape`() {
    val root = folder.newFolder("linkroot").toPath()
    val source = archive("link.tar.gz")
    Tar().symlink("escape", "../../etc").writeGz(source)
    assertTrue(ArchiveExtractor.extractGzipTar(source, root) is ExtractResult.Error)
  }

  @Test
  fun `entries cannot write through a symlink`() {
    Assume.assumeFalse(System.getProperty("os.name").startsWith("Windows"))
    val root = folder.newFolder("through").toPath()
    val source = archive("through.tar.gz")
    Tar().dir("real").symlink("link", "real").file("link/x.txt", "x".toByteArray()).writeGz(source)
    assertTrue(ArchiveExtractor.extractGzipTar(source, root) is ExtractResult.Error)
  }

  @Test
  fun `relative symlinks inside the root are kept`() {
    Assume.assumeFalse(System.getProperty("os.name").startsWith("Windows"))
    val root = folder.newFolder("inside").toPath()
    val source = archive("inside.tar.gz")
    Tar().dir("usr/bin").symlink("bin", "usr/bin").writeGz(source)
    assertTrue(ArchiveExtractor.extractGzipTar(source, root) is ExtractResult.Ok)
    assertTrue(Files.isSymbolicLink(root.resolve("bin")))
  }

  @Test
  fun `absolute symlinks inside the root are kept`() {
    Assume.assumeFalse(System.getProperty("os.name").startsWith("Windows"))
    val root = folder.newFolder("absolute-link").toPath()
    val source = archive("absolute-link.tar.gz")
    Tar().dir("usr/bin").dir("etc/alternatives").symlink("etc/alternatives/awk", "/usr/bin/mawk").writeGz(source)
    assertTrue(ArchiveExtractor.extractGzipTar(source, root) is ExtractResult.Ok)
    assertTrue(Files.isSymbolicLink(root.resolve("etc/alternatives/awk")))
    assertEquals("/usr/bin/mawk", Files.readSymbolicLink(root.resolve("etc/alternatives/awk")).toString())
  }

  @Test
  fun `device nodes are refused`() {
    val root = folder.newFolder("dev").toPath()
    val source = archive("dev.tar.gz")
    Tar().raw("dev/null", '3').writeGz(source)
    assertTrue(ArchiveExtractor.extractGzipTar(source, root) is ExtractResult.Error)
  }

  @Test
  fun `entry, byte and file budgets are enforced`() {
    val root = folder.newFolder("budget").toPath()
    val many = archive("many.tar.gz")
    Tar().file("a", ByteArray(1)).file("b", ByteArray(1)).writeGz(many)
    assertTrue(ArchiveExtractor.extractGzipTar(many, root, ExtractLimits(maxEntries = 1)) is ExtractResult.Error)

    val big = archive("big.tar.gz")
    Tar().file("a", ByteArray(100)).writeGz(big)
    assertTrue(ArchiveExtractor.extractGzipTar(big, root, ExtractLimits(maxFileBytes = 10)) is ExtractResult.Error)
    assertTrue(ArchiveExtractor.extractGzipTar(big, root, ExtractLimits(maxBytes = 10)) is ExtractResult.Error)
  }

  @Test
  fun `truncated archives fail`() {
    val root = folder.newFolder("trunc").toPath()
    val source = archive("trunc.tar.gz")
    val full = Tar().file("a.txt", ByteArray(1000) { 1 }).bytes()
    GZIPOutputStream(Files.newOutputStream(source)).use { it.write(full.copyOfRange(0, 512 + 100)) }
    assertTrue(ArchiveExtractor.extractGzipTar(source, root) is ExtractResult.Error)
  }
}

class RootfsProvisionerTest {
  @get:Rule
  val folder = TemporaryFolder()

  private class MemoryStore : JournalStore {
    var text: String? = null
    override fun read(): String? = text
    override fun write(text: String) {
      this.text = text
    }
  }

  private fun journal(): ProvisioningJournal = ProvisioningJournal.load(MemoryStore(), "e1")

  private fun archive(base: Path, name: String = "rootfs.tar.gz"): Path =
    Tar().dir("etc").file("etc/hostname", "smar\n".toByteArray()).writeGz(base.resolve(name))

  @Test
  fun `a verified archive is extracted and activated`() {
    val journal = journal()
    val provisioner = RootfsProvisioner(journal)
    val base = folder.newFolder("prov").toPath()
    val source = archive(base)
    val target = RootfsRef("1.0", 1, base.resolve("rootfs/1.0").toString())

    val result = provisioner.provision(
      ProvisionInput("job-1", source, sha256OfFile(source), target, base.resolve("rootfs/1.0"), base.resolve("staging")),
    )
    assertTrue("$result", result is ProvisionResult.Ok)
    assertEquals("ready", journal.stateName().name)
    assertEquals("1.0", journal.activeRootfs()?.version)
    assertEquals("smar\n", String(Files.readAllBytes(base.resolve("rootfs/1.0/etc/hostname"))))
    assertFalse(Files.exists(base.resolve("staging")))
  }

  @Test
  fun `a checksum mismatch provisions nothing`() {
    val journal = journal()
    val base = folder.newFolder("bad").toPath()
    val source = archive(base)
    val target = RootfsRef("1.0", 1, base.resolve("rootfs/1.0").toString())

    val result = RootfsProvisioner(journal).provision(
      ProvisionInput("job-1", source, "0".repeat(64), target, base.resolve("rootfs/1.0"), base.resolve("staging")),
    )
    assertTrue(result is ProvisionResult.Error && result.code == "CHECKSUM_MISMATCH")
    assertEquals("idle", journal.stateName().name)
    assertFalse(Files.exists(base.resolve("rootfs/1.0")))
  }

  @Test
  fun `activation waits for running sessions and keeps the staging tree`() {
    val journal = journal()
    val base = folder.newFolder("busy").toPath()
    val source = archive(base)
    val target = RootfsRef("1.0", 1, base.resolve("rootfs/1.0").toString())

    val result = RootfsProvisioner(journal).provision(
      ProvisionInput("job-1", source, sha256OfFile(source), target, base.resolve("rootfs/1.0"), base.resolve("staging"), runningSessions = 2),
    )
    assertTrue("$result", result is ProvisionResult.Error && result.code == "SESSIONS_RUNNING")
    assertEquals("extracting", journal.stateName().name)
    assertTrue("staging kept", Files.exists(base.resolve("staging")))
    assertFalse(Files.exists(base.resolve("rootfs/1.0")))
  }

  private fun ledger(base: Path, budget: Long = 4_096): Pair<ReservationLedger, Path> {
    val file = base.resolve("state/storage-ledger.json")
    return ReservationLedger.load(FileLedgerStore(file), "e1", softBudgetBytes = budget, now = { 1L }) to file
  }

  @Test
  fun `a successful provision commits the extracted size`() {
    val journal = journal()
    val base = folder.newFolder("ledger-ok").toPath()
    val source = archive(base)
    val target = RootfsRef("1.0", 1, base.resolve("rootfs/1.0").toString())
    val (ledger, ledgerFile) = ledger(base)

    val result = RootfsProvisioner(journal, ledger).provision(
      ProvisionInput(
        "job-1", source, sha256OfFile(source), target, base.resolve("rootfs/1.0"), base.resolve("staging"),
        limits = ExtractLimits(maxBytes = 1_024),
      ),
    )
    assertTrue("$result", result is ProvisionResult.Ok)
    assertEquals(0L, ledger.reservedBytes())
    assertEquals(treeSize(base.resolve("rootfs/1.0")), ledger.usedBytes())

    // The committed bytes survive a process restart (a new epoch).
    val reopened = ReservationLedger.load(FileLedgerStore(ledgerFile), "e2", softBudgetBytes = 4_096, now = { 1L })
    assertEquals(ledger.usedBytes(), reopened.usedBytes())
  }

  @Test
  fun `a full storage budget refuses to start`() {
    val journal = journal()
    val base = folder.newFolder("ledger-budget").toPath()
    val source = archive(base)
    val target = RootfsRef("1.0", 1, base.resolve("rootfs/1.0").toString())
    val (ledger, _) = ledger(base, budget = 100)

    val result = RootfsProvisioner(journal, ledger).provision(
      ProvisionInput(
        "job-1", source, sha256OfFile(source), target, base.resolve("rootfs/1.0"), base.resolve("staging"),
        limits = ExtractLimits(maxBytes = 1_024),
      ),
    )
    assertTrue("$result", result is ProvisionResult.Error && result.code == "BUDGET")
    assertEquals("idle", journal.stateName().name)
    assertFalse(Files.exists(base.resolve("rootfs/1.0")))
    assertEquals(0L, ledger.reservedBytes())
  }

  @Test
  fun `a checksum mismatch reserves nothing`() {
    val base = folder.newFolder("ledger-sum").toPath()
    val source = archive(base)
    val target = RootfsRef("1.0", 1, base.resolve("rootfs/1.0").toString())
    val (ledger, ledgerFile) = ledger(base)

    val result = RootfsProvisioner(journal(), ledger).provision(
      ProvisionInput("job-1", source, "0".repeat(64), target, base.resolve("rootfs/1.0"), base.resolve("staging")),
    )
    assertTrue(result is ProvisionResult.Error && result.code == "CHECKSUM_MISMATCH")
    assertEquals(0L, ledger.reservedBytes())
    assertEquals(0L, ledger.usedBytes())
    assertFalse(Files.exists(ledgerFile))
  }

  @Test
  fun `a failed extraction releases the reservation`() {
    val base = folder.newFolder("ledger-extract").toPath()
    val source = base.resolve("garbage.tar.gz")
    Files.write(source, byteArrayOf(1, 2, 3, 4))
    val target = RootfsRef("1.0", 1, base.resolve("rootfs/1.0").toString())
    val (ledger, _) = ledger(base)

    val result = RootfsProvisioner(journal(), ledger).provision(
      ProvisionInput(
        "job-1", source, sha256OfFile(source), target, base.resolve("rootfs/1.0"), base.resolve("staging"),
        limits = ExtractLimits(maxBytes = 1_024),
      ),
    )
    assertTrue(result is ProvisionResult.Error && result.code == "EXTRACT_FAILED")
    assertEquals(0L, ledger.reservedBytes())
    assertEquals(0L, ledger.usedBytes())
  }

  @Test
  fun `bytes kept for a later activation stay committed`() {
    val base = folder.newFolder("ledger-busy").toPath()
    val source = archive(base)
    val target = RootfsRef("1.0", 1, base.resolve("rootfs/1.0").toString())
    val (ledger, _) = ledger(base)

    val result = RootfsProvisioner(journal(), ledger).provision(
      ProvisionInput(
        "job-1", source, sha256OfFile(source), target, base.resolve("rootfs/1.0"), base.resolve("staging"),
        runningSessions = 2,
        limits = ExtractLimits(maxBytes = 1_024),
      ),
    )
    assertTrue("$result", result is ProvisionResult.Error && result.code == "SESSIONS_RUNNING")
    assertTrue(Files.exists(base.resolve("staging")))
    assertEquals(0L, ledger.reservedBytes())
    assertEquals(treeSize(base.resolve("staging")), ledger.usedBytes())
  }

  @Test
  fun `a corrupt archive fails cleanly`() {
    val journal = journal()
    val base = folder.newFolder("corrupt").toPath()
    val source = base.resolve("garbage.tar.gz")
    Files.write(source, byteArrayOf(1, 2, 3, 4))
    val target = RootfsRef("1.0", 1, base.resolve("rootfs/1.0").toString())

    val result = RootfsProvisioner(journal).provision(
      ProvisionInput("job-1", source, sha256OfFile(source), target, base.resolve("rootfs/1.0"), base.resolve("staging")),
    )
    assertTrue(result is ProvisionResult.Error && result.code == "EXTRACT_FAILED")
    assertEquals("failed", journal.stateName().name)
    assertFalse(Files.exists(base.resolve("staging")))
    assertFalse(Files.exists(base.resolve("rootfs/1.0")))
  }
}

class RootfsWorkerTest {
  @get:Rule
  val folder = TemporaryFolder()

  @Test
  fun `bundled rootfs is staged activated and reported`() {
    val data = folder.newFolder("worker-data").toPath()
    var stored: String? = null
    val journal = ProvisioningJournal.load(object : JournalStore {
      override fun read(): String? = stored
      override fun write(text: String) {
        stored = text
      }
    }, epoch = "e1")
    val archive = folder.newFile("worker-source.tar.gz").toPath()
    Tar().dir("etc").file("etc/os-release", "Debian\n".toByteArray()).writeGz(archive)
    val worker = RootfsWorker(
      journal = journal,
      provisioner = RootfsProvisioner(journal),
      bundled = BundledRootfs("1.0", 1, sha256OfFile(archive), "rootfs/rootfs-1.0.tar.gz"),
      downloadsDir = data.resolve("downloads"),
      rootfsDir = data.resolve("rootfs"),
      stagingDir = data.resolve("tmp/staging"),
      copyAsset = { destination ->
        Files.copy(archive, destination, java.nio.file.StandardCopyOption.REPLACE_EXISTING)
      },
      runningSessions = { 0 },
    )
    assertFalse(worker.hasActiveRootfs())
    assertTrue(worker.start())
    val deadline = System.currentTimeMillis() + 10_000
    while (worker.status().busy && System.currentTimeMillis() < deadline) Thread.sleep(20)
    val status = worker.status()
    assertEquals("ready", status.state)
    assertEquals("1.0", status.activeVersion)
    assertTrue(worker.hasActiveRootfs())
    assertEquals("Debian\n", String(Files.readAllBytes(data.resolve("rootfs/1.0/etc/os-release"))))
    // A second start is refused once a rootfs is active.
    assertFalse(worker.start())
    worker.shutdown()
  }
}


