package com.smar.harness.engine

import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.smar.harness.linux.ipc.ISmarEngine
import org.json.JSONObject
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * React Native bridge to the SMAR Linux Engine.
 *
 * One generic `call(method, envelope)` entry keeps the surface small: the
 * envelope is the same bounded JSON request the engine's RPC contract defines,
 * and the result is the engine's JSON string. Binder calls always run on a
 * worker thread: `session.wait` can block for seconds and must never freeze
 * the UI thread.
 */
class SmarEngineModule(private val reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  private val connection = EngineConnection(reactContext)
  private val worker: ExecutorService = Executors.newSingleThreadExecutor()

  override fun getName(): String = "SmarEngine"

  @ReactMethod
  fun call(method: String, envelope: String?, promise: Promise) {
    connection.withEngine { engine ->
      if (engine == null) {
        promise.reject("ENGINE_MISSING", "SMAR Linux Engine is not installed or not running.")
        return@withEngine
      }
      worker.execute {
        try {
          promise.resolve(invoke(engine, method, envelope))
        } catch (error: Exception) {
          promise.reject("ENGINE_ERROR", error.message ?: "The engine call failed.", error)
        }
      }
    }
  }

  /** Every AIDL method is reachable; file transfer and events are not bridged yet. */
  private fun invoke(engine: ISmarEngine, method: String, envelope: String?): String? =
    when (method) {
      "hello" -> {
        val args = JSONObject(envelope ?: "{}")
        engine.hello(args.optInt("protocolVersion", 1), args.optString("engineVersion", "smar-power"))
      }
      "ping" -> {
        engine.ping()
        null
      }
      "snapshot" -> engine.snapshot()
      "session.start" -> engine.start(envelope)
      "session.read" -> engine.read(envelope)
      "session.wait" -> engine.waitFor(envelope)
      "session.input" -> engine.input(envelope)
      "session.interrupt" -> engine.interrupt(envelope)
      "session.kill" -> engine.kill(envelope)
      "session.list" -> engine.listSessions()
      "session.close" -> engine.close(envelope)
      "session.facts" -> engine.sessionFacts(envelope)
      "session.control" -> engine.setControl(envelope)
      "session.dismiss" -> engine.dismissSession(envelope)
      "bridge.listOutbox" -> engine.listOutbox()
      "bridge.ackOutbox" -> engine.ackOutbox(envelope)
      "pack.list" -> engine.listPacks()
      "pack.install" -> engine.installPack(envelope)
      "pack.remove" -> engine.removePack(envelope)
      "pack.cancel" -> engine.cancelPack(envelope)
      "browser.action" -> engine.browserAction(envelope)
      "approval.list" -> engine.listApprovals()
      "approval.request" -> engine.requestApproval(envelope)
      "approval.decide" -> engine.decideApproval(envelope)
      "rootfs.status" -> engine.rootfsStatus()
      "rootfs.provision" -> engine.provisionRootfs(envelope)
      "storage.breakdown" -> engine.storageBreakdown()
      "settings.get" -> engine.getSettings()
      "settings.update" -> engine.updateSettings(envelope)
      "diagnostics.export" -> engine.exportDiagnostics()
      "app.list" -> engine.listApps()
      "app.start" -> engine.startApp(envelope)
      "app.stop" -> engine.stopApp(envelope)
      "app.restart" -> engine.restartApp(envelope)
      "app.status" -> engine.appStatus(envelope)
      "app.logs" -> engine.appLogs(envelope)
      "app.touch" -> engine.touchApp(envelope)
      "app.delete" -> engine.deleteApp(envelope)
      "bridge.stageInbox", "bridge.fetchOutboxFile" ->
        throw UnsupportedOperationException("$method moves files; the file bridge is not connected yet.")
      else -> throw IllegalArgumentException("Unknown engine method $method.")
    }

  override fun invalidate() {
    connection.unbind()
    worker.shutdownNow()
    super.invalidate()
  }
}
