package com.smar.harness.engine

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import com.smar.harness.linux.ipc.ISmarEngine

/**
 * Binds to the SMAR Linux Engine service and hands out its AIDL interface.
 *
 * The service lives in another package with its own UID and is protected by
 * the signature-level BIND_ENGINE permission, so a build signed with a
 * different key simply cannot bind. Binding happens on the main thread (the
 * platform delivers ServiceConnection callbacks there); the actual Binder
 * calls are made by the caller on a worker thread.
 */
class EngineConnection(private val context: Context) {
  private val main = Handler(Looper.getMainLooper())
  private val waiting = mutableListOf<(ISmarEngine?) -> Unit>()
  private var service: ISmarEngine? = null
  private var binding = false
  private var timeout: Runnable? = null

  private val connection = object : ServiceConnection {
    override fun onServiceConnected(name: ComponentName?, binder: IBinder?) {
      cancelTimeout()
      binding = false
      service = ISmarEngine.Stub.asInterface(binder)
      drain(service)
    }

    override fun onServiceDisconnected(name: ComponentName?) {
      service = null
    }

    override fun onBindingDied(name: ComponentName?) {
      cancelTimeout()
      binding = false
      service = null
      drain(null)
    }

    override fun onNullBinding(name: ComponentName?) {
      cancelTimeout()
      binding = false
      drain(null)
    }
  }

  /** Calls [onReady] on the main thread with the engine, or null if unavailable. */
  fun withEngine(onReady: (ISmarEngine?) -> Unit) {
    main.post {
      service?.let {
        onReady(it)
        return@post
      }
      waiting.add(onReady)
      if (binding) return@post
      binding = true
      val intent = Intent().setComponent(ComponentName(ENGINE_PACKAGE, ENGINE_SERVICE))
      val started = try {
        context.bindService(intent, connection, Context.BIND_AUTO_CREATE)
      } catch (_: Exception) {
        false
      }
      if (!started) {
        binding = false
        drain(null)
        return@post
      }
      val pending = Runnable {
        if (!binding) return@Runnable
        binding = false
        try {
          context.unbindService(connection)
        } catch (_: Exception) {
          // Already gone.
        }
        drain(null)
      }
      timeout = pending
      main.postDelayed(pending, BIND_TIMEOUT_MS)
    }
  }

  /** Releases the binding (module teardown). */
  fun unbind() {
    main.post {
      cancelTimeout()
      binding = false
      service = null
      try {
        context.unbindService(connection)
      } catch (_: Exception) {
        // Not bound.
      }
      drain(null)
    }
  }

  private fun cancelTimeout() {
    timeout?.let { main.removeCallbacks(it) }
    timeout = null
  }

  private fun drain(engine: ISmarEngine?) {
    val callbacks = waiting.toList()
    waiting.clear()
    callbacks.forEach { it(engine) }
  }

  companion object {
    const val ENGINE_PACKAGE = "com.smar.harness.linux"
    const val ENGINE_SERVICE = "com.smar.harness.linux.EngineService"
    private const val BIND_TIMEOUT_MS = 5_000L
  }
}
