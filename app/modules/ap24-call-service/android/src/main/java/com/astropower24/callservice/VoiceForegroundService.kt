package com.astropower24.callservice

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.Uri
import android.os.Build
import android.os.IBinder

/** Keeps an explicitly joined microphone call alive when the screen locks. */
class VoiceForegroundService : Service() {
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val manager = getSystemService(NotificationManager::class.java)
    manager.createNotificationChannel(NotificationChannel("voice-call", "Ongoing consultation", NotificationManager.IMPORTANCE_LOW))
    val consultationId = intent?.getStringExtra("consultationId")?.takeIf { it.matches(Regex("[0-9]+")) } ?: ""
    val open = packageManager.getLaunchIntentForPackage(packageName)!!.apply {
      action = Intent.ACTION_VIEW
      data = Uri.parse("astropower24://consult/$consultationId")
      addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
    }
    val pending = PendingIntent.getActivity(this, 2401, open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    val notification = Notification.Builder(this, "voice-call")
      .setSmallIcon(android.R.drawable.stat_sys_phone_call)
      .setContentTitle("AstroPower24 voice consultation")
      .setContentText("Microphone active · Tap to return to your call")
      .setCategory(Notification.CATEGORY_CALL)
      .setOngoing(true).setContentIntent(pending).build()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      startForeground(2401, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
    } else {
      startForeground(2401, notification)
    }
    return START_NOT_STICKY
  }

  override fun onTaskRemoved(rootIntent: Intent?) { stopSelf(); super.onTaskRemoved(rootIntent) }
  override fun onDestroy() { stopForeground(STOP_FOREGROUND_REMOVE); super.onDestroy() }
}
