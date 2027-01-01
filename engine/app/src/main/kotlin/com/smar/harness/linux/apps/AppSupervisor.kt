package com.smar.harness.linux.apps

import com.google.gson.GsonBuilder
import com.google.gson.JsonArray
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.smar.harness.linux.contract.GuestSignal
import com.smar.harness.linux.session.PtyProcess
import com.smar.harness.linux.session.PtySpawner
import com.smar.harness.linux.session.SpawnRequest
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.ServerSocket
import java.net.URL
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption

enum class ManagedAppStatus {
  running, stopped, crashed
}

data class AppManifest(
  val id: String,
  val name: String,
  val description: String? = null,
  val command: List<String> = emptyList(),
  val cwd: String = "/home/smar/apps/$id",
  val healthPath: String = "/",
  val env: Map<String, String> = emptyMap(),
  val idleTimeoutMs: Long = AppSupervisor.DEFAULT_IDLE_TIMEOUT_MS,
  val agentId: String? = null,
)

data class AppSummary(
  val appId: String,
  val name: String,
  val description: String?,
  val status: ManagedAppStatus,
  val port: Int?,
  val url: String?,
  val pid: Long?,
  val cwd: String,
  val healthPath: String,
  val startedAt: Long?,
  val lastActiveAt: Long?,
  val exitCode: Int?,
  val error: String?,
  val agentId: String?,
)

sealed class AppStartOutcome {
  data class Ok(
    val summary: AppSummary,
    val alreadyRunning: Boolean,
    val logs: String,
  ) : AppStartOutcome()

  data class Error(
    val code: String,
    val message: String,
    val logs: String = "",
    val exitCode: Int? = null,
  ) : AppStartOutcome()
}

data class AppLogsResult(
  val appId: String,
  val status: ManagedAppStatus,
  val lines: List<String>,
  val text: String,
)

/**
 * Headless supervisor for agent-built local web apps in `/home/smar/apps/<app-id>/`.
 *
 * Each app has a `smar-app.json` manifest, gets a dynamically allocated
 * `127.0.0.1:<PORT>`, runs inside the PRoot Linux environment via [PtySpawner],
 * is verified with an HTTP healthcheck on startup (returning crash logs on
 * failure), and is subject to idle timeout and max-running-app caps.
 */
class AppSupervisor(
  private val spawner: PtySpawner,
  private val appsHostRoot: Path,
  private val now: () -> Long = { System.currentTimeMillis() },
  private val maxRunningApps: Int = MAX_RUNNING_APPS,
  private val allocatePort: (Set<Int>) -> Int = ::defaultAllocatePort,
  private val healthProbe: (Int, String) -> Boolean = ::defaultHttpHealthProbe,
  private val sleepMs: (Long) -> Unit = { ms -> Thread.sleep(ms) },
  private val defaultServerCommand: (Int) -> List<String> = ::defaultStaticServerCommand,
) {
  companion object {
    const val MAX_RUNNING_APPS = 3
    const val DEFAULT_IDLE_TIMEOUT_MS = 10L * 60_000L
    const val MIN_IDLE_TIMEOUT_MS = 30_000L
    const val MAX_IDLE_TIMEOUT_MS = 60L * 60_000L
    const val DEFAULT_STARTUP_TIMEOUT_MS = 8_000L
    const val MAX_STARTUP_TIMEOUT_MS = 15_000L
    const val MAX_LOG_CHARS = 64 * 1024
    const val MAX_LOG_LINES = 400
    const val MANIFEST_FILE = "smar-app.json"
    val APP_ID_REGEX = Regex("^[a-z0-9][a-z0-9-]{0,62}$")

    // Minimal Perl static file server for rootfs images without python3 (Debian bookworm-slim has perl-base).
    private const val PERL_STATIC_SERVER =
      "use strict; use warnings; use IO::Socket::INET; " +
        "my \$port = \$ENV{SMAR_APP_PORT} || 8000; " +
        "my \$srv = IO::Socket::INET->new(LocalAddr=>q(127.0.0.1),LocalPort=>\$port,Proto=>q(tcp),Listen=>16,ReuseAddr=>1) or die \"bind \$port: \$!\"; " +
        "my %mime=(html=>q(text/html; charset=utf-8),htm=>q(text/html; charset=utf-8),css=>q(text/css; charset=utf-8),js=>q(application/javascript; charset=utf-8),mjs=>q(application/javascript; charset=utf-8),json=>q(application/json; charset=utf-8),svg=>q(image/svg+xml),png=>q(image/png),jpg=>q(image/jpeg),jpeg=>q(image/jpeg),gif=>q(image/gif),ico=>q(image/x-icon),txt=>q(text/plain; charset=utf-8),wasm=>q(application/wasm)); " +
        "while(my \$c=\$srv->accept()){ \$c->autoflush(1); my \$req=<\$c>//q(); while(my \$h=<\$c>){ last if \$h eq \"\\r\\n\"||\$h eq \"\\n\"; } " +
        "my (\$m,\$p)=(\$req=~/^(\\S+)\\s+(\\S+)/); \$p//=q(/); \$p=~s/\\?.*//; \$p=~s/%([0-9A-Fa-f]{2})/chr(hex(\$1))/ge; " +
        "if(\$p=~/\\.\\./){ print \$c \"HTTP/1.1 403 Forbidden\\r\\nContent-Length: 9\\r\\nConnection: close\\r\\n\\r\\nForbidden\"; close \$c; next; } " +
        "\$p=~s|^/+||; \$p=q(index.html) if \$p eq q(); \$p=\"\$p/index.html\" if -d \$p && -f \"\$p/index.html\"; " +
        "if(-f \$p && open(my \$fh,q(<),\$p)){ binmode \$fh; local \$/; my \$body=<\$fh>; close \$fh; my (\$ext)=(\$p=~/\\.([^.]+)\$/); my \$ct=\$mime{lc(\$ext//q())}//q(application/octet-stream); " +
        "print \$c \"HTTP/1.1 200 OK\\r\\nContent-Type: \$ct\\r\\nContent-Length: \".length(\$body).\"\\r\\nCache-Control: no-store\\r\\nConnection: close\\r\\n\\r\\n\".\$body; } " +
        "else { print \$c \"HTTP/1.1 404 Not Found\\r\\nContent-Length: 9\\r\\nConnection: close\\r\\n\\r\\nNot Found\"; } close \$c; }"

    fun defaultStaticServerCommand(port: Int): List<String> {
      val script =
        "if command -v python3 >/dev/null 2>&1; then exec python3 -m http.server $port --bind 127.0.0.1; " +
          "elif command -v busybox >/dev/null 2>&1; then exec busybox httpd -f -p 127.0.0.1:$port -h .; " +
          "elif command -v perl >/dev/null 2>&1; then exec perl -e '$PERL_STATIC_SERVER'; " +
          "else echo 'No static HTTP server runtime found (tried python3, busybox, perl).' >&2; exit 127; fi"
      return listOf("/bin/bash", "-lc", script)
    }

    // Agents often write "python3 -m http.server 3000" into smar-app.json even when
    // python3 is missing and the port is hardcoded. Treat that as the built-in static
    // server so the fallback chain uses the allocated port.
    private val PYTHON_HTTP_SERVER_REGEX = Regex("""\bpython3?\b.*\s-m\s+http\.server\b""")

    fun isPythonHttpServerCommand(command: List<String>): Boolean =
      command.isNotEmpty() && PYTHON_HTTP_SERVER_REGEX.containsMatchIn(command.joinToString(" "))

    fun isValidAppId(appId: String): Boolean = APP_ID_REGEX.matches(appId)

    fun defaultAllocatePort(usedPorts: Set<Int>): Int {
      for (attempt in 0 until 16) {
        ServerSocket(0, 1, InetAddress.getByName("127.0.0.1")).use { socket ->
          val port = socket.localPort
          if (port > 0 && !usedPorts.contains(port)) return port
        }
      }
      throw IllegalStateException("Could not allocate a free loopback port.")
    }

    fun defaultHttpHealthProbe(port: Int, healthPath: String): Boolean {
      val path = if (healthPath.startsWith("/")) healthPath else "/$healthPath"
      val conn = (URL("http://127.0.0.1:$port$path").openConnection() as HttpURLConnection).apply {
        instanceFollowRedirects = false
        connectTimeout = 300
        readTimeout = 300
        requestMethod = "GET"
      }
      return try {
        val code = conn.responseCode
        code in 100..499
      } catch (_: Exception) {
        false
      } finally {
        conn.disconnect()
      }
    }
  }

  private class AppHandle(
    var manifest: AppManifest,
    var status: ManagedAppStatus,
    var process: PtyProcess? = null,
    var port: Int? = null,
    var startedAt: Long? = null,
    var lastActiveAt: Long? = null,
    var exitCode: Int? = null,
    var error: String? = null,
    val logBuffer: StringBuilder = StringBuilder(),
  ) {
    fun appendOutput(chunk: String) {
      if (chunk.isEmpty()) return
      logBuffer.append(chunk)
      if (logBuffer.length > MAX_LOG_CHARS) {
        val excess = logBuffer.length - MAX_LOG_CHARS
        logBuffer.delete(0, excess)
      }
    }

    fun logLines(tail: Int = MAX_LOG_LINES): List<String> {
      val raw = logBuffer.toString()
      if (raw.isEmpty()) return emptyList()
      val lines = raw.replace("\r\n", "\n").replace("\r", "\n").split("\n")
        .let { if (it.isNotEmpty() && it.last().isEmpty()) it.dropLast(1) else it }
      val limit = tail.coerceIn(1, MAX_LOG_LINES)
      return if (lines.size <= limit) lines else lines.takeLast(limit)
    }

    fun summary(): AppSummary = AppSummary(
      appId = manifest.id,
      name = manifest.name,
      description = manifest.description,
      status = status,
      port = if (status == ManagedAppStatus.running) port else null,
      url = if (status == ManagedAppStatus.running && port != null) "http://127.0.0.1:$port" else null,
      pid = if (status == ManagedAppStatus.running) process?.pid else null,
      cwd = manifest.cwd,
      healthPath = manifest.healthPath,
      startedAt = startedAt,
      lastActiveAt = lastActiveAt,
      exitCode = exitCode,
      error = error,
      agentId = manifest.agentId,
    )
  }

  private val handles = linkedMapOf<String, AppHandle>()
  private var spawnSeq = 0L
  private val gson = GsonBuilder().setPrettyPrinting().create()

  private fun appDir(appId: String): Path = appsHostRoot.resolve(appId)
  private fun manifestPath(appId: String): Path = appDir(appId).resolve(MANIFEST_FILE)

  private fun sanitizeCwd(raw: String?, appId: String): String {
    val fallback = "/home/smar/apps/$appId"
    val candidate = raw?.trim()?.takeIf { it.isNotEmpty() } ?: return fallback
    if (!candidate.startsWith("/") || candidate.split("/").contains("..")) return fallback
    return candidate
  }

  private fun sanitizeHealthPath(raw: String?): String {
    val candidate = raw?.trim()?.takeIf { it.isNotEmpty() } ?: return "/"
    return if (candidate.startsWith("/")) candidate else "/$candidate"
  }

  private fun parseCommand(obj: JsonObject): List<String> {
    val el = obj.get("command") ?: return emptyList()
    return when {
      el.isJsonArray -> el.asJsonArray.mapNotNull {
        if (it.isJsonPrimitive && it.asJsonPrimitive.isString) it.asString else null
      }
      el.isJsonPrimitive && el.asJsonPrimitive.isString -> {
        val raw = el.asString.trim()
        if (raw.isEmpty()) emptyList() else listOf("/bin/bash", "-lc", raw)
      }
      else -> emptyList()
    }
  }

  private fun readManifestFromDisk(appId: String): AppManifest? {
    val file = manifestPath(appId)
    if (!Files.isRegularFile(file)) return null
    val raw = try {
      String(Files.readAllBytes(file), Charsets.UTF_8)
    } catch (_: Exception) {
      return null
    }
    val obj = try {
      JsonParser.parseString(raw).takeIf { it.isJsonObject }?.asJsonObject
    } catch (_: Exception) {
      return null
    } ?: return null

    val name = obj.get("name")?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isString }?.asString?.trim()
      ?.takeIf { it.isNotEmpty() } ?: appId
    val description = obj.get("description")?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isString }?.asString
    val command = parseCommand(obj)
    val cwd = sanitizeCwd(
      obj.get("cwd")?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isString }?.asString,
      appId,
    )
    val healthPath = sanitizeHealthPath(
      obj.get("healthPath")?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isString }?.asString,
    )
    val idleTimeoutMs = obj.get("idleTimeoutMs")?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isNumber }
      ?.asLong?.coerceIn(MIN_IDLE_TIMEOUT_MS, MAX_IDLE_TIMEOUT_MS) ?: DEFAULT_IDLE_TIMEOUT_MS
    val agentId = obj.get("agentId")?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isString }?.asString
    val env = mutableMapOf<String, String>()
    obj.get("env")?.takeIf { it.isJsonObject }?.asJsonObject?.entrySet()?.forEach { (k, v) ->
      if (v.isJsonPrimitive && v.asJsonPrimitive.isString) {
        env[k] = v.asString
      }
    }
    return AppManifest(
      id = appId,
      name = name,
      description = description,
      command = command,
      cwd = cwd,
      healthPath = healthPath,
      env = env,
      idleTimeoutMs = idleTimeoutMs,
      agentId = agentId,
    )
  }

  private fun writeManifestToDisk(manifest: AppManifest) {
    val dir = appDir(manifest.id)
    Files.createDirectories(dir)
    val obj = JsonObject().apply {
      addProperty("id", manifest.id)
      addProperty("name", manifest.name)
      manifest.description?.let { addProperty("description", it) }
      if (manifest.command.isNotEmpty()) {
        add("command", JsonArray().apply { manifest.command.forEach { add(it) } })
      }
      addProperty("cwd", manifest.cwd)
      addProperty("healthPath", manifest.healthPath)
      addProperty("idleTimeoutMs", manifest.idleTimeoutMs)
      manifest.agentId?.let { addProperty("agentId", it) }
      if (manifest.env.isNotEmpty()) {
        add("env", JsonObject().apply { manifest.env.forEach { (k, v) -> addProperty(k, v) } })
      }
    }
    val tmp = dir.resolve("$MANIFEST_FILE.tmp")
    Files.write(tmp, gson.toJson(obj).toByteArray(Charsets.UTF_8))
    Files.move(tmp, manifestPath(manifest.id), StandardCopyOption.REPLACE_EXISTING)
  }

  private fun drainProcess(handle: AppHandle) {
    val proc = handle.process ?: return
    for (i in 0 until 16) {
      val bytes = try {
        proc.read()
      } catch (_: Exception) {
        ByteArray(0)
      }
      if (bytes.isEmpty()) break
      handle.appendOutput(String(bytes, Charsets.UTF_8))
    }
  }

  private fun stopHandle(handle: AppHandle, reason: String? = null) {
    val proc = handle.process
    if (proc != null) {
      try {
        if (proc.isAlive()) {
          proc.signal(GuestSignal.TERM)
          var dead = false
          for (i in 0 until 5) {
            sleepMs(50)
            drainProcess(handle)
            if (!proc.isAlive()) {
              dead = true
              break
            }
          }
          if (!dead) {
            proc.signal(GuestSignal.KILL)
          }
        }
        drainProcess(handle)
        handle.exitCode = proc.exitCode()
      } catch (_: Exception) {
        // Best-effort cleanup.
      } finally {
        runCatching { proc.close() }
      }
    }
    handle.process = null
    handle.port = null
    handle.status = ManagedAppStatus.stopped
    handle.error = reason
  }

  @Synchronized
  fun runningCount(): Int {
    reapExitedLocked()
    return handles.values.count { it.status == ManagedAppStatus.running }
  }

  private fun reapExitedLocked() {
    val currentNow = now()
    for (handle in handles.values) {
      if (handle.status != ManagedAppStatus.running) continue
      val proc = handle.process
      if (proc == null) {
        handle.status = ManagedAppStatus.stopped
        continue
      }
      drainProcess(handle)
      if (!proc.isAlive()) {
        val code = proc.exitCode()
        handle.exitCode = code
        runCatching { proc.close() }
        handle.process = null
        handle.port = null
        handle.status = if (code == 0) ManagedAppStatus.stopped else ManagedAppStatus.crashed
        if (code != 0) {
          handle.error = "App exited with code ${code ?: "unknown"}."
        }
        continue
      }
      val lastActive = handle.lastActiveAt ?: handle.startedAt ?: currentNow
      if (currentNow - lastActive > handle.manifest.idleTimeoutMs) {
        stopHandle(handle, reason = null)
      }
    }
  }

  @Synchronized
  fun pump(): Int {
    val before = handles.values.count { it.status == ManagedAppStatus.running }
    reapExitedLocked()
    val after = handles.values.count { it.status == ManagedAppStatus.running }
    return if (before != after) 1 else 0
  }

  @Synchronized
  fun list(): List<AppSummary> {
    reapExitedLocked()
    val discovered = mutableSetOf<String>()
    if (Files.isDirectory(appsHostRoot)) {
      Files.list(appsHostRoot).use { stream ->
        stream.filter { Files.isDirectory(it) }.forEach { dir ->
          val id = dir.fileName.toString()
          if (isValidAppId(id) && Files.isRegularFile(dir.resolve(MANIFEST_FILE))) {
            discovered.add(id)
          }
        }
      }
    }
    for (id in discovered) {
      val diskManifest = readManifestFromDisk(id) ?: continue
      val existing = handles[id]
      if (existing == null) {
        handles[id] = AppHandle(manifest = diskManifest, status = ManagedAppStatus.stopped)
      } else if (existing.status != ManagedAppStatus.running) {
        existing.manifest = diskManifest
      }
    }
    return handles.values.map { it.summary() }.sortedBy { it.appId }
  }

  @Synchronized
  fun status(appId: String): AppSummary? {
    if (!isValidAppId(appId)) return null
    reapExitedLocked()
    val existing = handles[appId]
    if (existing != null) {
      if (existing.status != ManagedAppStatus.running) {
        readManifestFromDisk(appId)?.let { existing.manifest = it }
      }
      return existing.summary()
    }
    val disk = readManifestFromDisk(appId) ?: return null
    val handle = AppHandle(manifest = disk, status = ManagedAppStatus.stopped)
    handles[appId] = handle
    return handle.summary()
  }

  @Synchronized
  fun touch(appId: String): AppSummary? {
    if (!isValidAppId(appId)) return null
    reapExitedLocked()
    val handle = handles[appId] ?: return null
    if (handle.status == ManagedAppStatus.running) {
      handle.lastActiveAt = now()
    }
    return handle.summary()
  }

  @Synchronized
  fun logs(appId: String, tailLines: Int = 100): AppLogsResult? {
    if (!isValidAppId(appId)) return null
    reapExitedLocked()
    val handle = handles[appId] ?: status(appId)?.let { handles[appId] } ?: return null
    if (handle.status == ManagedAppStatus.running) {
      drainProcess(handle)
    }
    val lines = handle.logLines(tailLines)
    return AppLogsResult(
      appId = appId,
      status = handle.status,
      lines = lines,
      text = lines.joinToString("\n"),
    )
  }

  @Synchronized
  fun stop(appId: String): AppSummary? {
    if (!isValidAppId(appId)) return null
    val handle = handles[appId] ?: status(appId)?.let { handles[appId] } ?: return null
    if (handle.status == ManagedAppStatus.running) {
      stopHandle(handle, reason = null)
    }
    return handle.summary()
  }

  @Synchronized
  fun stopAll(): Int {
    var stopped = 0
    for (handle in handles.values) {
      if (handle.status == ManagedAppStatus.running) {
        stopHandle(handle, reason = "Stopped by user.")
        stopped += 1
      }
    }
    return stopped
  }

  @Synchronized
  fun delete(appId: String): Boolean {
    if (!isValidAppId(appId)) return false
    val handle = handles.remove(appId)
    if (handle != null && handle.status == ManagedAppStatus.running) {
      stopHandle(handle, reason = null)
    }
    val dir = appDir(appId)
    if (!Files.exists(dir)) return handle != null
    Files.walk(dir).use { walk ->
      walk.sorted(Comparator.reverseOrder()).forEach { Files.deleteIfExists(it) }
    }
    return true
  }

  @Synchronized
  fun start(
    appId: String,
    overrideName: String? = null,
    overrideDescription: String? = null,
    overrideCommand: List<String>? = null,
    overrideCwd: String? = null,
    overrideHealthPath: String? = null,
    agentId: String? = null,
    startupTimeoutMs: Long = DEFAULT_STARTUP_TIMEOUT_MS,
  ): AppStartOutcome {
    if (!isValidAppId(appId)) {
      return AppStartOutcome.Error(
        code = "FAILED",
        message = "Invalid appId \"$appId\". Use 1-63 lowercase letters, numbers, or hyphens.",
      )
    }
    reapExitedLocked()

    val existing = handles[appId]
    if (existing != null && existing.status == ManagedAppStatus.running && existing.port != null) {
      val port = existing.port!!
      if (existing.process?.isAlive() == true && healthProbe(port, existing.manifest.healthPath)) {
        existing.lastActiveAt = now()
        return AppStartOutcome.Ok(
          summary = existing.summary(),
          alreadyRunning = true,
          logs = existing.logLines(40).joinToString("\n"),
        )
      }
      stopHandle(existing, reason = "Unhealthy; restarting.")
    }

    val diskManifest = readManifestFromDisk(appId)
    val manifest = when {
      diskManifest != null &&
        overrideCommand.isNullOrEmpty() &&
        overrideName == null &&
        overrideDescription == null &&
        overrideCwd == null &&
        overrideHealthPath == null ->
        diskManifest
      diskManifest != null -> diskManifest.copy(
        name = overrideName?.trim()?.takeIf { it.isNotEmpty() } ?: diskManifest.name,
        description = overrideDescription ?: diskManifest.description,
        command = if (!overrideCommand.isNullOrEmpty()) overrideCommand else diskManifest.command,
        cwd = if (overrideCwd != null) sanitizeCwd(overrideCwd, appId) else diskManifest.cwd,
        healthPath = if (overrideHealthPath != null) sanitizeHealthPath(overrideHealthPath) else diskManifest.healthPath,
        agentId = agentId ?: diskManifest.agentId,
      )
      else -> {
        val dir = appDir(appId)
        val hasAppFiles = Files.isDirectory(dir)
        if (!hasAppFiles && overrideCommand.isNullOrEmpty()) {
          return AppStartOutcome.Error(
            code = "NOT_FOUND",
            message = "App \"$appId\" not found at /home/smar/apps/$appId/smar-app.json.",
          )
        }
        AppManifest(
          id = appId,
          name = overrideName?.trim()?.takeIf { it.isNotEmpty() } ?: appId,
          description = overrideDescription,
          command = overrideCommand ?: emptyList(),
          cwd = sanitizeCwd(overrideCwd, appId),
          healthPath = sanitizeHealthPath(overrideHealthPath),
          agentId = agentId,
        )
      }
    }

    if (
      diskManifest == null ||
      !overrideCommand.isNullOrEmpty() ||
      overrideName != null ||
      overrideDescription != null ||
      overrideCwd != null ||
      overrideHealthPath != null
    ) {
      runCatching { writeManifestToDisk(manifest) }
    }

    // Enforce maxRunningApps via LRU eviction of the oldest running app.
    val running = handles.values.filter { it.status == ManagedAppStatus.running }
    if (running.size >= maxRunningApps) {
      val victim = running.minByOrNull { it.lastActiveAt ?: it.startedAt ?: 0L }
      if (victim != null) {
        stopHandle(victim, reason = "Stopped to free an app slot (max $maxRunningApps running).")
      }
    }

    val usedPorts = handles.values.mapNotNull { if (it.status == ManagedAppStatus.running) it.port else null }.toSet()
    val port = try {
      allocatePort(usedPorts)
    } catch (e: Exception) {
      return AppStartOutcome.Error("FAILED", e.message ?: "Failed to allocate port.")
    }

    val effectiveCommand = if (manifest.command.isEmpty() || isPythonHttpServerCommand(manifest.command)) {
      val base = defaultServerCommand(port)
      // The guest spawner may ignore cwd, so the static server must cd into the app
      // folder itself before serving index.html.
      if (base.size == 3 && base[1] == "-lc" && manifest.cwd.isNotBlank()) {
        val quoted = "'" + manifest.cwd.replace("'", "'\\''") + "'"
        listOf(base[0], base[1], "cd $quoted && ${base[2]}")
      } else {
        base
      }
    } else {
      manifest.command
    }

    val handle = (handles[appId] ?: AppHandle(manifest = manifest, status = ManagedAppStatus.stopped)).also {
      it.manifest = manifest
      it.logBuffer.setLength(0)
      it.exitCode = null
      it.error = null
      handles[appId] = it
    }

    Files.createDirectories(appDir(appId))
    spawnSeq += 1
    val proc = try {
      spawner.spawn(
        SpawnRequest(
          sessionId = "app-$appId-$spawnSeq",
          command = effectiveCommand,
          cwd = manifest.cwd,
          env = manifest.env + mapOf(
            "PORT" to port.toString(),
            "SMAR_APP_PORT" to port.toString(),
            "HOST" to "127.0.0.1",
            "SMAR_APP_ID" to appId,
            "SMAR_APP_DIR" to "/home/smar/apps/$appId",
          ),
          cols = 120,
          rows = 40,
        ),
      )
    } catch (e: Exception) {
      handle.status = ManagedAppStatus.crashed
      handle.error = e.message ?: "Failed to spawn app process."
      return AppStartOutcome.Error("FAILED", handle.error!!, logs = "")
    }

    handle.process = proc
    handle.port = port
    val startedAt = now()
    handle.startedAt = startedAt
    handle.lastActiveAt = startedAt
    handle.status = ManagedAppStatus.running

    val deadline = startedAt + startupTimeoutMs.coerceIn(1_000L, MAX_STARTUP_TIMEOUT_MS)
    while (true) {
      drainProcess(handle)
      if (!proc.isAlive()) {
        val code = proc.exitCode()
        drainProcess(handle)
        runCatching { proc.close() }
        handle.process = null
        handle.port = null
        handle.exitCode = code
        handle.status = ManagedAppStatus.crashed
        val crashLogs = handle.logLines(80).joinToString("\n")
        val lastLine = crashLogs.lineSequence().map { it.trim() }.lastOrNull { it.isNotEmpty() }
        handle.error = if (lastLine != null) {
          "App exited during startup (code ${code ?: "unknown"}): $lastLine"
        } else {
          "App exited during startup (code ${code ?: "unknown"})."
        }
        return AppStartOutcome.Error(
          code = "FAILED",
          message = handle.error!!,
          logs = crashLogs,
          exitCode = code,
        )
      }
      if (healthProbe(port, manifest.healthPath)) {
        handle.lastActiveAt = now()
        return AppStartOutcome.Ok(
          summary = handle.summary(),
          alreadyRunning = false,
          logs = handle.logLines(40).joinToString("\n"),
        )
      }
      if (now() >= deadline) {
        stopHandle(handle, reason = "Healthcheck timed out on http://127.0.0.1:$port${manifest.healthPath}.")
        handle.status = ManagedAppStatus.crashed
        val logs = handle.logLines(80).joinToString("\n")
        return AppStartOutcome.Error(
          code = "TIMEOUT",
          message = handle.error!!,
          logs = logs,
        )
      }
      sleepMs(150)
    }
  }
}
