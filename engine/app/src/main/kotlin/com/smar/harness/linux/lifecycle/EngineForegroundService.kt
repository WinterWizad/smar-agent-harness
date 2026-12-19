package com.smar.harness.linux.lifecycle

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.graphics.drawable.Icon
import android.os.IBinder
import android.os.PowerManager
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

/**
 * Foreground service for the engine's running work.
 *
 * The policy is [decideService]: the service exists while sessions or jobs do,
 * and the partial wake lock is held only while a job runs. Jobs continue with
 * the screen locked; force-stop or reboot ends them. No boot receiver exists.
 *
 * Counts are pushed by the engine (the supervisor) with [update]; the
 * notification's Stop all action only tears this service down until the
 * supervisor is wired to it.
 */
class EngineForegroundService : Service() {
  companion object {
    const val CHANNEL_ID = "engine"
    const val NOTIFICATION_ID = 1
    const val ACTION_UPDATE = "com.smar.harness.linux.action.UPDATE"
    const val ACTION_STOP_ALL = "com.smar.harness.linux.action.STOP_ALL"
    const val EXTRA_SESSIONS = "sessions"
    const val EXTRA_JOBS = "jobs"

    fun update(context: Context, sessions: Int, jobs: Int) {
      context.startForegroundService(
        Intent(context, EngineForegroundService::class.java)
          .setAction(ACTION_UPDATE)
          .putExtra(EXTRA_SESSIONS, sessions)
          .putExtra(EXTRA_JOBS, jobs),
      )
    }

    /** Apply the policy: start/refresh the service, or stop it when nothing is left. */
    fun sync(context: Context, sessions: Int, jobs: Int) {
      when (decideService(ServiceInput(sessions, jobs))) {
        is ServiceDecision.Stop -> context.stopService(Intent(context, EngineForegroundService::class.java))
        is ServiceDecision.Run -> update(context, sessions, jobs)
      }
    }

    fun stopAll(context: Context) {
      context.startService(
        Intent(context, EngineForegroundService::class.java).setAction(ACTION_STOP_ALL),
      )
    }

    /**
     * Set by the engine service: the notification's Stop all kills sessions
     * before the service tears down. Null when nothing is bound.
     */
    var onStopAll: (() -> Unit)? = null

    /**
     * Set by the engine service: drains PTY output. The pump loop runs only
     * while the policy says there is work.
     */
    var onPump: (() -> Unit)? = null
  }

  private var wakeLock: PowerManager.WakeLock? = null
  private val scheduler = Executors.newSingleThreadScheduledExecutor()
  private var ticker: ScheduledFuture<*>? = null
  private var tickerInterval = 0L
  private var sessions = 0
  private var jobs = 0

  override fun onCreate() {
    super.onCreate()
    val manager = getSystemService(NotificationManager::class.java)
    if (manager.getNotificationChannel(CHANNEL_ID) == null) {
      manager.createNotificationChannel(
        NotificationChannel(CHANNEL_ID, "Linux engine", NotificationManager.IMPORTANCE_LOW),
      )
    }
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_STOP_ALL) {
      runCatching { onStopAll?.invoke() }
      releaseWakeLock()
      stopForeground(STOP_FOREGROUND_REMOVE)
      stopSelf()
      return START_NOT_STICKY
    }
    val sessions = intent?.getIntExtra(EXTRA_SESSIONS, 0) ?: 0
    val jobs = intent?.getIntExtra(EXTRA_JOBS, 0) ?: 0
    this.sessions = sessions
    this.jobs = jobs
    when (val decision = decideService(ServiceInput(sessions, jobs))) {
      is ServiceDecision.Stop -> {
        releaseWakeLock()
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
      }
      is ServiceDecision.Run -> {
        startForeground(NOTIFICATION_ID, notification(decision.notification))
        if (decision.wakeLock) acquireWakeLock() else releaseWakeLock()
      }
    }
    ensureTicker()
    // No boot receiver and no sticky restart: state does not survive a kill.
    return START_NOT_STICKY
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onDestroy() {
    releaseWakeLock()
    ticker?.cancel(false)
    ticker = null
    scheduler.shutdownNow()
    super.onDestroy()
  }

  /**
   * Start, retune or stop the pump loop from the current counts. Runs on the
   * main thread (service callbacks); the tick only invokes the drain hook.
   */
  private fun ensureTicker() {
    val decision = decidePump(PumpInput(sessions, jobs, connected = onPump != null))
    if (decision is PumpDecision.Idle) {
      ticker?.cancel(false)
      ticker = null
      tickerInterval = 0L
      return
    }
    val interval = (decision as PumpDecision.Pump).intervalMs
    if (ticker != null && interval == tickerInterval) return
    ticker?.cancel(false)
    tickerInterval = interval
    ticker = scheduler.scheduleWithFixedDelay(
      {
        try {
          onPump?.invoke()
        } catch (_: Exception) {
          // A failed drain must not kill the loop; the next tick retries.
        }
      },
      interval,
      interval,
      TimeUnit.MILLISECONDS,
    )
  }

  private fun notification(text: String): Notification {
    val stop = PendingIntent.getService(
      this,
      1,
      Intent(this, EngineForegroundService::class.java).setAction(ACTION_STOP_ALL),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    return Notification.Builder(this, CHANNEL_ID)
      .setSmallIcon(android.R.drawable.stat_sys_download_done)
      .setContentTitle("SMAR Linux engine")
      .setContentText(text)
      .setOngoing(true)
      .addAction(
        Notification.Action.Builder(
          Icon.createWithResource(this, android.R.drawable.ic_menu_close_clear_cancel),
          "Stop all",
          stop,
        ).build(),
      )
      .build()
  }

  private fun acquireWakeLock() {
    if (wakeLock == null) {
      val manager = getSystemService(PowerManager::class.java)
      wakeLock = manager
        .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "SMAR:engine")
        .apply { setReferenceCounted(false) }
    }
    if (wakeLock?.isHeld != true) wakeLock?.acquire()
  }

  private fun releaseWakeLock() {
    wakeLock?.let { if (it.isHeld) it.release() }
    wakeLock = null
  }
}
