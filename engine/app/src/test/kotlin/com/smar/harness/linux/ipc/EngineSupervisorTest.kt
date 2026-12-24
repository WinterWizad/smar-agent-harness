package com.smar.harness.linux.ipc

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.smar.harness.linux.contract.GuestSignal
import com.smar.harness.linux.session.PtyProcess
import com.smar.harness.linux.session.SessionMode
import com.smar.harness.linux.session.SessionRecord
import com.smar.harness.linux.session.SessionRecordState
import com.smar.harness.linux.session.SessionRecordStore
import com.smar.harness.linux.session.SessionRecords
import com.smar.harness.linux.session.SessionLogStore
import com.smar.harness.linux.rootfs.ProotConfig
import com.smar.harness.linux.rootfs.ProotPtySpawner
import com.smar.harness.linux.contract.LogChunk
import com.smar.harness.linux.contract.StreamKind
import com.smar.harness.linux.audit.AuditLog
import com.smar.harness.linux.audit.AuditStore
import com.smar.harness.linux.bridge.InboxStager
import com.smar.harness.linux.bridge.IncomingFile
import com.smar.harness.linux.bridge.OutboxStore
import com.smar.harness.linux.contract.ApprovalBook
import com.smar.harness.linux.contract.ApprovalStore
import com.smar.harness.linux.contract.BatchManifest
import com.smar.harness.linux.contract.Limits
import com.smar.harness.linux.state.EngineStateMirror
import com.smar.harness.linux.state.MirrorStore
import com.smar.harness.linux.contract.BridgeManifest
import com.smar.harness.linux.contract.ManifestFile
import com.smar.harness.linux.browser.BrowserActionResult
import com.smar.harness.linux.browser.BrowserController
import com.smar.harness.linux.browser.BrowserScreenshot
import com.smar.harness.linux.browser.BrowserService
import com.smar.harness.linux.packs.PackCatalog
import com.smar.harness.linux.packs.PackCatalogResult
import com.smar.harness.linux.packs.PackInstallJournal
import com.smar.harness.linux.packs.PackJobResult
import com.smar.harness.linux.packs.PackJournalStore
import com.smar.harness.linux.packs.PackManager
import com.smar.harness.linux.packs.PackWorker
import java.nio.file.Files
import java.security.MessageDigest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Dispatcher behaviour with a fake PTY: envelopes, ownership, events. */
class EngineSupervisorTest {
  private class FakePty(
    private val chunks: MutableList<ByteArray> = mutableListOf(),
    var alive: Boolean = true,
    private val code: Int? = null,
  ) : PtyProcess {
    override val pid = 7L
    val written = mutableListOf<String>()
    override fun write(bytes: ByteArray) {
      written.add(bytes.toString(Charsets.UTF_8))
    }
    override fun resize(cols: Int, rows: Int) {}
    override fun signal(signal: GuestSignal) {}
    override fun close() {
      alive = false
    }
    override fun read(): ByteArray = if (chunks.isEmpty()) ByteArray(0) else chunks.removeAt(0)
    override fun isAlive(): Boolean = alive
    override fun exitCode(): Int? = code
  }

  private class FakeBrowser : BrowserController {
    override fun open(url: String) = BrowserActionResult(generation = 1, url = url)
    override fun snapshot() = BrowserActionResult()
    override fun click(ref: String) = BrowserActionResult()
    override fun type(ref: String, text: String, submit: Boolean) = BrowserActionResult()
    override fun press(key: String) = BrowserActionResult()
    override fun scroll(dx: Int, dy: Int) = BrowserActionResult()
    override fun waitFor(ms: Long) = BrowserActionResult()
    override fun screenshot() = BrowserScreenshot("data:image/png;base64,AA==")
    override fun back() = BrowserActionResult()
    override fun close() {}
  }

  private fun json(text: String): JsonObject = JsonParser.parseString(text).asJsonObject

  private fun code(response: JsonObject): String = response.getAsJsonObject("error").get("code").asString

  private fun request(operationId: String, params: String): String =
    """{"operationId":"$operationId","params":$params}"""

  @Test
  fun `start, pump and read through the dispatcher`() {
    val pty = FakePty(mutableListOf("hello".toByteArray()))
    val supervisor = EngineSupervisor({ pty })

    val start = json(supervisor.dispatch("session.start", request("op-1", """{"command":["/bin/echo","hi"],"mode":"command"}""")))
    assertEquals("op-1", start.get("operationId").asString)
    assertEquals(true, start.get("ok").asBoolean)
    assertEquals("s1", start.getAsJsonObject("result").get("sessionId").asString)

    assertEquals(1, supervisor.pump())
    val read = json(supervisor.dispatch("session.read", request("op-2", """{"session_id":"s1","cursor":1}""")))
    val readResult = read.getAsJsonObject("result")
    val chunk = readResult.getAsJsonArray("chunks")[0].asJsonObject
    assertEquals("hello", chunk.get("text").asString)
    assertEquals("hello", readResult.get("output").asString)
    assertEquals(readResult.get("next").asLong, readResult.get("cursor").asLong)

    val events = supervisor.events().map { json(it) }
    assertEquals(2, events.size)
    assertEquals(supervisor.epoch, events[0].get("engineEpoch").asString)
    assertEquals(1L, events[0].get("seq").asLong)
    assertEquals(2L, events[1].get("seq").asLong)
    assertEquals("session", events[0].get("type").asString)
    assertEquals("output", events[1].get("type").asString)
  }

  @Test
  fun `invalid envelopes and unknown methods are typed errors`() {
    val supervisor = EngineSupervisor({ FakePty() })

    val invalid = json(supervisor.dispatch("session.start", "not json"))
    assertEquals(false, invalid.get("ok").asBoolean)
    assertEquals("unknown", invalid.get("operationId").asString)

    val unknown = json(supervisor.dispatch("nope", request("op-1", "{}")))
    assertEquals(false, unknown.get("ok").asBoolean)
    assertEquals("FAILED", code(unknown))

    val missing = json(supervisor.dispatch("session.read", request("op-2", "{}")))
    assertEquals("NOT_FOUND", code(missing))
    assertEquals("op-2", missing.get("operationId").asString)
  }

  @Test
  fun `ownership and control are enforced through the dispatcher`() {
    val supervisor = EngineSupervisor({ FakePty() })
    supervisor.dispatch(
      "session.start",
      request("op-1", """{"mode":"interactive","agentId":"senku"}"""),
    )

    val denied = json(
      supervisor.dispatch("session.input", request("op-2", """{"session_id":"s1","text":"x","agentId":"fashion"}""")),
    )
    assertEquals("PERMISSION_DENIED", code(denied))

    // User input takes control; the agent can still read but not type.
    supervisor.dispatch("session.input", request("op-3", """{"session_id":"s1","text":"x"}"""))
    val blocked = json(
      supervisor.dispatch("session.input", request("op-4", """{"session_id":"s1","text":"y","agentId":"senku"}""")),
    )
    assertEquals("USER_IN_CONTROL", code(blocked))
    val read = json(supervisor.dispatch("session.read", request("op-5", """{"session_id":"s1","agentId":"senku"}""")))
    assertEquals(true, read.get("ok").asBoolean)

    // Handing control back lets the agent type again; taking it over pauses it.
    val resumed = json(supervisor.dispatch("session.control", request("op-6", """{"session_id":"s1","control":"agent"}""")))
    assertEquals("agent", resumed.getAsJsonObject("result").get("control").asString)
    val typed = json(
      supervisor.dispatch("session.input", request("op-7", """{"session_id":"s1","text":"y","agentId":"senku"}""")),
    )
    assertEquals(true, typed.get("ok").asBoolean)
    val taken = json(supervisor.dispatch("session.control", request("op-8", """{"session_id":"s1","control":"user"}""")))
    assertEquals("user", taken.getAsJsonObject("result").get("control").asString)
    assertEquals(
      "FAILED",
      code(json(supervisor.dispatch("session.control", request("op-9", """{"session_id":"s1","control":"nobody"}""")))),
    )
    assertEquals(
      "NOT_FOUND",
      code(json(supervisor.dispatch("session.control", request("op-10", """{"session_id":"nope","control":"user"}""")))),
    )
  }

  @Test
  fun `session limit and snapshot`() {
    val supervisor = EngineSupervisor({ FakePty() })
    repeat(4) { index ->
      val response = json(
        supervisor.dispatch(
          "session.start",
          request("op-$index", """{"mode":"interactive"}"""),
        ),
      )
      assertEquals(true, response.get("ok").asBoolean)
    }
    val fifth = json(
      supervisor.dispatch(
        "session.start",
        request("op-5", """{"mode":"interactive"}"""),
      ),
    )
    assertEquals("LIMIT_REACHED", code(fifth))

    val snapshot = json(supervisor.snapshot())
    assertEquals(supervisor.epoch, snapshot.get("engineEpoch").asString)
    assertEquals(4, snapshot.getAsJsonArray("sessions").size())
    assertTrue(snapshot.get("seq").asLong > 0)
  }

  @Test
  fun `counts and stop all are reported`() {
    val pty = FakePty()
    val supervisor = EngineSupervisor({ pty })
    val seen = mutableListOf<EngineCounts>()
    supervisor.onCountsChanged = { seen.add(it) }

    supervisor.dispatch("session.start", request("op-1", """{"mode":"interactive"}"""))
    supervisor.dispatch("session.start", request("op-2", """{"command":["/bin/echo","hi"],"mode":"command"}"""))
    assertEquals(EngineCounts(2, 1), supervisor.counts())
    assertEquals(EngineCounts(2, 1), seen.last())

    assertEquals(2, supervisor.stopAll())
    assertEquals(EngineCounts(0, 0), supervisor.counts())
    assertEquals(EngineCounts(0, 0), seen.last())
  }

  @Test
  fun `audit records starts, exits, kills and imports`() {
    val segments = mutableMapOf<Int, String>()
    val store = object : AuditStore {
      override fun read(segment: Int): String? = segments[segment]
      override fun write(segment: Int, text: String) {
        segments[segment] = text
      }
      override fun remove(segment: Int) {
        segments.remove(segment)
      }
    }
    val audit = AuditLog(store, now = { 1_000L })
    val pty = FakePty(alive = false, code = 0)
    val supervisor = EngineSupervisor({ pty }, auditLog = audit)
    supervisor.dispatch("session.start", request("op-1", """{"command":["/bin/echo","hi"],"mode":"command"}"""))
    supervisor.pump()
    supervisor.dispatch("session.kill", request("op-2", """{"session_id":"s1"}"""))
    supervisor.dispatch("bridge.ackOutbox", request("op-3", """{"batchId":"out-1","importIds":["i1"]}"""))

    val entries = audit.entries(10).entries
    val actions = entries.map { it.action }
    assertTrue(actions.contains("session.start"))
    assertTrue(actions.contains("session.exit"))
    assertTrue(actions.contains("session.kill"))
    assertTrue(actions.contains("bridge.import"))
    assertEquals("s1", entries.first { it.action == "session.start" }.correlationId)
    assertEquals("out-1", entries.first { it.action == "bridge.import" }.correlationId)
  }

  @Test
  fun `bridge staging writes a manifest batch and keeps the id on failure`() {
    val root = Files.createTempDirectory("inbox-supervisor")
    try {
      val supervisor = EngineSupervisor({ FakePty() }, inboxStager = InboxStager(root, now = { 1_000L }))
      val tooMany = (1..21).map { IncomingFile("f$it.txt", byteArrayOf(1)) }
      val failed = json(
        supervisor.dispatch("bridge.stageInbox", request("op-1", "{}"), fileCount = 21, incoming = tooMany),
      )
      assertEquals(false, failed.get("ok").asBoolean)
      assertEquals("LIMIT_REACHED", failed.getAsJsonObject("error").get("code").asString)

      val staged = json(
        supervisor.dispatch(
          "bridge.stageInbox",
          request("op-2", "{}"),
          fileCount = 1,
          incoming = listOf(IncomingFile("a.txt", "hi".toByteArray())),
        ),
      ).getAsJsonObject("result")
      assertEquals("in-1", staged.get("batchId").asString)
      assertEquals(2L, staged.get("bytes").asLong)
      assertTrue(Files.exists(root.resolve("in-1").resolve(InboxStager.MANIFEST)))
    } finally {
      root.toFile().deleteRecursively()
    }
  }

  @Test
  fun `outbox listing and ack go through the store`() {
    val root = Files.createTempDirectory("outbox-supervisor")
    val ledger = root.resolveSibling("${root.fileName}-acks.json")
    try {
      val dir = root.resolve("out-1")
      Files.createDirectories(dir)
      val bytes = "hi".toByteArray()
      Files.write(dir.resolve("a.txt"), bytes)
      val sha = MessageDigest.getInstance("SHA-256").digest(bytes)
        .joinToString("") { (it.toInt() and 0xff).toString(16).padStart(2, '0') }
      val manifest = BatchManifest("out-1", "outbox", 1_000L, listOf(ManifestFile("a.txt", 2, sha, "text/plain")))
      Files.write(dir.resolve(OutboxStore.MANIFEST), BridgeManifest.serialize(manifest).toByteArray())

      val supervisor = EngineSupervisor({ FakePty() }, outboxStore = OutboxStore(root, ledger))
      // The AIDL listOutbox() call has no envelope, exactly like the service uses it.
      val listed = json(supervisor.dispatch("bridge.listOutbox", null)).getAsJsonArray("result")
      assertEquals(1, listed.size())
      val file = listed[0].asJsonObject.getAsJsonArray("files")[0].asJsonObject
      assertEquals("a.txt", file.get("name").asString)
      assertEquals(true, file.get("complete").asBoolean)
      val importId = file.get("importId").asString

      val acked = json(
        supervisor.dispatch("bridge.ackOutbox", request("op-9", """{"batchId":"out-1","importIds":["$importId"]}""")),
      ).getAsJsonObject("result").get("acked").asInt
      assertEquals(1, acked)
      assertTrue(Files.notExists(dir.resolve("a.txt")))
      assertTrue(Files.notExists(dir))
      assertEquals(0, json(supervisor.dispatch("bridge.listOutbox", null)).getAsJsonArray("result").size())
    } finally {
      root.toFile().deleteRecursively()
      ledger.toFile().delete()
    }
  }

  @Test
  fun `pack listing and a not-configured install go through the dispatcher`() {
    val store = object : PackJournalStore {
      var text: String? = null
      override fun read(): String? = text
      override fun write(text: String) {
        this.text = text
      }
    }
    val catalog = (
      PackCatalog.parse(
        """{"version":1,"snapshot":"20260101T000000Z","packs":[
          {"id":"node","version":"1.0.0","archiveUrl":"https://github.com/smar/node.tar.gz","sha256":"${"a".repeat(64)}","downloadBytes":10,"installedBytes":20}
        ]}""",
      ) as PackCatalogResult.Ok
      ).catalog
    val manager = PackManager(
      PackInstallJournal(store, now = { 1_000L }),
      catalog,
      catalogStatus = PackManager.CatalogStatus(
        configured = true,
        source = "pack-catalog.json",
        pinnedSha256 = "b".repeat(64),
        packCount = 1,
      ),
    )
    val supervisor = EngineSupervisor({ FakePty() }, packManager = manager)

    val listed = json(supervisor.dispatch("pack.list", null)).getAsJsonObject("result")
    assertEquals(1, listed.getAsJsonArray("packs").size())
    assertEquals("not-installed", listed.getAsJsonArray("packs")[0].asJsonObject.get("state").asString)
    val catalogJson = listed.getAsJsonObject("catalog")
    assertEquals(true, catalogJson.get("configured").asBoolean)
    assertEquals("pack-catalog.json", catalogJson.get("source").asString)
    assertEquals("b".repeat(64), catalogJson.get("pinnedSha256").asString)
    assertEquals(1, catalogJson.get("packCount").asInt)
    assertFalse(catalogJson.has("error"))

    val install = json(supervisor.dispatch("pack.install", request("op-p", """{"packId":"node"}"""))).getAsJsonObject("result")
    assertEquals("failed", install.get("state").asString)
    assertTrue(install.get("message").asString.contains("catalog"))
  }

  @Test
  fun `pack installs are queued on the worker`() {
    val worker = PackWorker({ _, _, _, _ -> PackJobResult.Ok("installed") }, executor = { it.run() }, now = { 1_000L })
    val supervisor = EngineSupervisor({ FakePty() }, packWorker = worker)

    val result = json(
      supervisor.dispatch("pack.install", request("op-w", """{"packId":"node"}""")),
    ).getAsJsonObject("result")
    assertEquals("pack-job-1", result.get("jobId").asString)
    assertEquals("done", result.get("state").asString)

    val list = json(supervisor.dispatch("pack.list", null)).getAsJsonObject("result")
    assertEquals(1, list.getAsJsonArray("jobs").size())
    // No pack manager: catalog status is absent rather than invented.
    assertFalse(list.has("catalog"))

    val cancel = json(
      supervisor.dispatch("pack.cancel", request("op-c", """{"jobId":"pack-job-1"}""")),
    ).getAsJsonObject("result")
    assertEquals(false, cancel.get("cancelled").asBoolean)
  }

  @Test
  fun `recovered session records are listed and explained`() {
    val store = object : SessionRecordStore {
      var text: String? = null
      override fun read(): String? = text
      override fun write(text: String) {
        this.text = text
      }
    }
    val records = SessionRecords(store, now = { 5_000L })
    records.upsert(
      SessionRecord(
        sessionId = "s1",
        ownerAgentId = "senku",
        mode = SessionMode.interactive,
        cwd = "/home/smar",
        label = "build",
        state = SessionRecordState.running,
        exitCode = null,
        cursor = 12,
        leaseAgentId = "senku",
        leaseRenewedAt = 4_000,
        createdAt = 1_000,
        updatedAt = 1_000,
      ),
    )
    val recovery = records.recover()
    assertEquals(1, recovery.interrupted.size)

    val logRoot = java.nio.file.Files.createTempDirectory("smar-recovered")
    try {
      // The durable log survived the restart; the PTY did not.
      val logs = SessionLogStore(logRoot)
      logs.append("s1", LogChunk(3, StreamKind.stdout, "old ", 4))
      logs.append("s1", LogChunk(4, StreamKind.stdout, "middle ", 7))
      logs.append("s1", LogChunk(5, StreamKind.stdout, "new", 3))
      val auditStore = object : AuditStore {
        var text: String? = null
        override fun read(segment: Int): String? = if (segment == 0) text else null
        override fun write(segment: Int, text: String) {
          this.text = text
        }
        override fun remove(segment: Int) {
          text = null
        }
      }
      val auditLog = AuditLog(auditStore, now = { 6_000L })
      val supervisor = EngineSupervisor(
        { FakePty() },
        sessionRecords = records,
        sessionLogs = logs,
        auditLog = auditLog,
      )

      val listed = json(supervisor.dispatch("session.list", null)).getAsJsonArray("result")
      val entry = listed.map { it.asJsonObject }.single { it.get("sessionId").asString == "s1" }
      assertEquals("detached", entry.get("status").asString)
      assertEquals(true, entry.get("recovered").asBoolean)
      assertEquals(5_000L, entry.get("updatedAt").asLong)
      assertEquals("build", entry.get("label").asString)
      assertEquals(12L, entry.get("cursor").asLong)
      assertTrue(entry.get("error").asString.contains("restart"))

      val facts = json(supervisor.dispatch("session.facts", request("op-f", """{"session_id":"s1"}""")))
        .getAsJsonObject("result")
      assertEquals("detached", facts.get("status").asString)
      assertTrue(facts.get("error").asString.contains("restart"))

      // Read-only log: a cursor behind retention gets a gap page.
      val read = json(
        supervisor.dispatch("session.read", request("op-r", """{"session_id":"s1","cursor":1}""")),
      ).getAsJsonObject("result")
      assertEquals(3L, read.get("truncatedBefore").asLong)
      assertEquals(2L, read.get("dropped").asLong)
      assertEquals(3, read.getAsJsonArray("chunks").size())
      assertEquals("old ", read.getAsJsonArray("chunks")[0].asJsonObject.get("text").asString)
      assertEquals(6L, read.get("next").asLong)
      assertEquals(6L, read.get("cursor").asLong)
      assertEquals(
        read.getAsJsonArray("chunks").joinToString("") { it.asJsonObject.get("text").asString },
        read.get("output").asString,
      )
      assertEquals("detached", read.get("status").asString)

      // From a retained cursor there is no gap.
      val fresh = json(
        supervisor.dispatch("session.read", request("op-r2", """{"session_id":"s1","cursor":4}""")),
      ).getAsJsonObject("result")
      assertFalse(fresh.has("truncatedBefore"))
      assertEquals(2, fresh.getAsJsonArray("chunks").size())

      // Wait answers at once for a recovered session instead of blocking.
      val waited = json(
        supervisor.dispatch("session.wait", request("op-w", """{"session_id":"s1"}""")),
      ).getAsJsonObject("result")
      assertEquals("detached", waited.get("status").asString)
      assertEquals(false, waited.get("timedOut").asBoolean)

      // Dismissing needs ownership; then it removes the record and the log.
      val denied = json(
        supervisor.dispatch("session.dismiss", request("op-x", """{"session_id":"s1","agentId":"fashion"}""")),
      )
      assertEquals("PERMISSION_DENIED", code(denied))
      val dismissed = json(
        supervisor.dispatch("session.dismiss", request("op-d", """{"session_id":"s1"}""")),
      ).getAsJsonObject("result")
      assertEquals(true, dismissed.get("dismissed").asBoolean)
      assertEquals(true, dismissed.get("logDeleted").asBoolean)
      assertEquals(0, json(supervisor.dispatch("session.list", null)).getAsJsonArray("result").size())
      assertTrue(logs.read("s1").isEmpty())
      val auditEntry = auditLog.entries().entries.first()
      assertEquals("session.dismiss", auditEntry.action)
      assertEquals("s1", auditEntry.correlationId)
      val again = json(supervisor.dispatch("session.dismiss", request("op-d2", """{"session_id":"s1"}""")))
      assertEquals("NOT_FOUND", code(again))

      // A live session must be closed, not dismissed.
      val liveStart = json(
        supervisor.dispatch("session.start", request("op-live", """{"mode":"interactive"}""")),
      ).getAsJsonObject("result").get("sessionId").asString
      val live = json(supervisor.dispatch("session.dismiss", request("op-live2", """{"session_id":"$liveStart"}""")))
      assertEquals("FAILED", code(live))
    } finally {
      logRoot.toFile().deleteRecursively()
    }
  }

  @Test
  fun `sessions fail closed without a provisioned rootfs`() {
    val spawner = ProotPtySpawner(
      delegate = { throw AssertionError("the host PTY must not be used") },
      config = ProotConfig(
        prootBinary = "/data/proot",
        homePath = "/home",
        toolsPath = "/tools",
        tmpPath = "/tmp",
      ),
      activeRootfs = { null },
    )
    val supervisor = EngineSupervisor({ spawner.spawn(it) })
    val started = json(supervisor.dispatch("session.start", request("op-1", """{"mode":"interactive"}""")))
    assertEquals(false, started.get("ok").asBoolean)
    assertEquals("FAILED", code(started))
    assertTrue(started.getAsJsonObject("error").get("message").asString.contains("rootfs"))
  }

  @Test
  fun `browser actions go through the browser service`() {
    val supervisor = EngineSupervisor({ FakePty() }, browserService = BrowserService(FakeBrowser()))
    val opened = json(
      supervisor.dispatch("browser.action", request("op-b", """{"action":"open","args":{"url":"https://example.com"}}""")),
    ).getAsJsonObject("result")
    assertEquals("https://example.com", opened.get("url").asString)

    val refused = json(
      supervisor.dispatch("browser.action", request("op-b2", """{"action":"open","args":{"url":"file:///etc/passwd"}}""")),
    )
    assertEquals(false, refused.get("ok").asBoolean)
  }

  @Test
  fun `approval requests are hash-bound through the dispatcher`() {
    val store = object : ApprovalStore {
      var text: String? = null
      override fun read(): String? = text
      override fun write(text: String) {
        this.text = text
      }
    }
    val supervisor = EngineSupervisor({ FakePty() }, approvalBook = ApprovalBook.load(store, now = { 1_000L }))

    val created = json(
      supervisor.dispatch(
        "approval.request",
        request("op-a", """{"approvalId":"ap-1","kind":"import","requestHash":"h1","summary":"Import a file"}"""),
      ),
    ).getAsJsonObject("result")
    assertEquals("pending", created.get("state").asString)

    val listed = json(supervisor.dispatch("approval.list", null)).getAsJsonObject("result").getAsJsonArray("requests")
    assertEquals(1, listed.size())

    val decided = json(
      supervisor.dispatch("approval.decide", request("op-b", """{"approvalId":"ap-1","decision":"approved","requestHash":"h1"}""")),
    ).getAsJsonObject("result")
    assertEquals("approved", decided.get("state").asString)

    // A decision for a different target is refused and invalidates the request.
    supervisor.dispatch(
      "approval.request",
      request("op-c", """{"approvalId":"ap-2","kind":"overwrite","requestHash":"h2"}"""),
    )
    val mismatch = json(
      supervisor.dispatch("approval.decide", request("op-d", """{"approvalId":"ap-2","decision":"denied","requestHash":"other"}""")),
    )
    assertEquals(false, mismatch.get("ok").asBoolean)
    assertEquals("INVALIDATED", mismatch.getAsJsonObject("error").get("code").asString)
  }

  @Test
  fun `the settings mirror is exposed and updated`() {
    val store = object : MirrorStore {
      var text: String? = null
      override fun read(): String? = text
      override fun write(text: String) {
        this.text = text
      }
    }
    val mirror = EngineStateMirror(store, now = { 1_000L })
    mirror.load("e1")
    val supervisor = EngineSupervisor({ FakePty() }, settingsMirror = mirror)

    val before = json(supervisor.dispatch("settings.get", null)).getAsJsonObject("result")
    assertEquals(true, before.getAsJsonObject("settings").get("terminalEnabled").asBoolean)

    val updated = json(
      supervisor.dispatch("settings.update", request("op-s", """{"terminalEnabled":false,"maxSessions":99}""")),
    ).getAsJsonObject("result")
    assertEquals(false, updated.getAsJsonObject("settings").get("terminalEnabled").asBoolean)
    assertEquals(Limits.MAX_SESSIONS, updated.getAsJsonObject("settings").get("maxSessions").asInt)
  }

  @Test
  fun `diagnostics export bundles the engine state`() {
    val supervisor = EngineSupervisor({ FakePty() })
    val result = json(supervisor.dispatch("diagnostics.export", null)).getAsJsonObject("result")
    assertEquals("smar-engine-diagnostics", result.get("kind").asString)
    assertEquals(1, result.get("version").asInt)
    assertTrue(result.has("engine") && result.has("logs") && result.has("audit"))
    assertTrue(result.has("sessions") && result.has("storage"))
  }

  @Test
  fun `bridge staging and ack are bounded`() {
    val supervisor = EngineSupervisor({ FakePty() })
    val staged = json(supervisor.dispatch("bridge.stageInbox", request("op-1", "{}"), fileCount = 2))
    assertEquals("in-1", staged.getAsJsonObject("result").get("batchId").asString)

    val none = json(supervisor.dispatch("bridge.stageInbox", request("op-2", "{}"), fileCount = 0))
    assertEquals(false, none.get("ok").asBoolean)

    val acked = json(supervisor.dispatch("bridge.ackOutbox", request("op-3", """{"importIds":["a","b"]}""")))
    assertEquals(2, acked.getAsJsonObject("result").get("acked").asInt)
  }

  @Test
  fun `agent string command, newline input, scoped list, and close response`() {
    val pty = FakePty(mutableListOf("ok\n".toByteArray()))
    val supervisor = EngineSupervisor({ pty })

    // 1. User session (no agentId) + Agent session with string command
    supervisor.dispatch("session.start", request("op-u", """{"mode":"interactive"}"""))
    val agentStart = json(
      supervisor.dispatch(
        "session.start",
        request("op-a", """{"command":"uname -a","mode":"command","agentId":"builder"}"""),
      ),
    )
    assertEquals(true, agentStart.get("ok").asBoolean)
    val startResult = agentStart.getAsJsonObject("result")
    assertEquals("s2", startResult.get("sessionId").asString)
    assertEquals("command", startResult.get("mode").asString)

    // 2. Interactive session with newline: true appends '\n'
    supervisor.dispatch(
      "session.start",
      request("op-i", """{"mode":"interactive","agentId":"builder"}"""),
    )
    val typed = json(
      supervisor.dispatch(
        "session.input",
        request("op-in", """{"session_id":"s3","text":"echo hi","newline":true,"agentId":"builder"}"""),
      ),
    )
    assertEquals(true, typed.get("ok").asBoolean)
    assertTrue(pty.written.last().endsWith("\n"))

    // 3. List with agentId returns only that agent's sessions
    val listed = json(supervisor.dispatch("session.list", request("op-l", """{"agentId":"builder"}""")))
    val sessions = listed.getAsJsonArray("result")
    assertEquals(2, sessions.size())
    assertTrue(sessions.all { it.asJsonObject.getAsJsonObject("owner").get("agentId").asString == "builder" })

    // 4. Close includes closed=true
    val closed = json(
      supervisor.dispatch("session.close", request("op-c", """{"session_id":"s3","agentId":"builder"}""")),
    )
    assertEquals(true, closed.get("ok").asBoolean)
    assertEquals(true, closed.getAsJsonObject("result").get("closed").asBoolean)
  }
}
