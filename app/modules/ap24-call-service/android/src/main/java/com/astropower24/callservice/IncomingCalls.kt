package com.astropower24.callservice

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Person
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject

/**
 * The ringing screen for an incoming consultation call, shown even when the app is closed or the phone
 * is locked, and the answer/decline choices the person makes on it. The choices are kept until the
 * app's JavaScript is running to act on them (it accepts or declines the request with the server).
 */
object IncomingCalls {
  private const val TAG = "Ap24IncomingCalls"
  private const val CHANNEL = "incoming-calls"
  private const val PREFS = "ap24_incoming_calls"
  const val EXTRA_ACTION = "ap24_call_action"
  const val EXTRA_ID = "ap24_consultation_id"
  private const val RING_MS = 60_000L // the server marks an unanswered request missed after 60 s

  /** Called with each new answer/decline so a running app can act straight away. */
  @Volatile var listener: (() -> Unit)? = null

  private fun validId(id: String?) = id?.takeIf { it.matches(Regex("[0-9]{1,12}")) }

  private fun notificationId(id: String) = 24100 + (id.toLong() % 100_000).toInt()

  private fun launchIntent(context: Context, id: String, action: String?): Intent =
    context.packageManager.getLaunchIntentForPackage(context.packageName)!!.apply {
      setAction(Intent.ACTION_VIEW)
      data = Uri.parse("astropower24://astro")
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
      putExtra(EXTRA_ID, id)
      if (action != null) putExtra(EXTRA_ACTION, action)
    }

  private fun ensureChannel(manager: NotificationManager) {
    if (manager.getNotificationChannel(CHANNEL) != null) return
    val channel = NotificationChannel(CHANNEL, "Incoming calls", NotificationManager.IMPORTANCE_HIGH).apply {
      description = "Rings for incoming consultation calls"
      setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE),
        AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
          .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
      enableVibration(true)
      vibrationPattern = longArrayOf(0, 1000, 1000, 1000, 1000)
      lockscreenVisibility = Notification.VISIBILITY_PUBLIC
    }
    manager.createNotificationChannel(channel)
  }

  fun show(context: Context, rawId: String?, callerName: String?) {
    val id = validId(rawId) ?: return
    val name = callerName?.trim()?.take(60)?.ifEmpty { null } ?: "AstroPower24 customer"
    val manager = context.getSystemService(NotificationManager::class.java)
    ensureChannel(manager)
    val piFlags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    val code = notificationId(id)
    val open = PendingIntent.getActivity(context, code, launchIntent(context, id, null), piFlags)
    val answer = PendingIntent.getActivity(context, code + 1, launchIntent(context, id, "answer"), piFlags)
    // Decline opens the app for a moment, like Answer, so the decline reaches the server at once even
    // when the app was closed (a background receiver can't sign in to the API).
    val decline = PendingIntent.getActivity(context, code + 2, launchIntent(context, id, "decline"), piFlags)
    val builder = Notification.Builder(context, CHANNEL)
      .setSmallIcon(android.R.drawable.sym_call_incoming)
      .setContentTitle(name)
      .setContentText("Incoming AstroPower24 call")
      .setCategory(Notification.CATEGORY_CALL)
      .setVisibility(Notification.VISIBILITY_PUBLIC)
      .setOngoing(true)
      .setAutoCancel(false)
      .setTimeoutAfter(RING_MS)
      .setContentIntent(open)
      .setFullScreenIntent(open, true)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      val person = Person.Builder().setName(name).setImportant(true).build()
      builder.setStyle(Notification.CallStyle.forIncomingCall(person, decline, answer))
    } else {
      builder.addAction(Notification.Action.Builder(null, "Decline", decline).build())
      builder.addAction(Notification.Action.Builder(null, "Answer", answer).build())
    }
    val notification = builder.build()
    notification.flags = notification.flags or Notification.FLAG_INSISTENT // ring until answered
    try {
      manager.notify(code, notification)
    } catch (e: SecurityException) {
      Log.w(TAG, "Notifications are not allowed; cannot ring") // the in-app request list still shows it
    }
  }

  fun cancel(context: Context, rawId: String?) {
    val id = validId(rawId) ?: return
    context.getSystemService(NotificationManager::class.java).cancel(notificationId(id))
  }

  /** Remember an answer/decline until JavaScript takes it, then tell a running app. */
  fun record(context: Context, rawId: String?, action: String) {
    val id = validId(rawId) ?: return
    cancel(context, id)
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    synchronized(this) {
      val list = JSONArray(prefs.getString("pending", "[]"))
      list.put(JSONObject().put("consultationId", id).put("action", action).put("at", System.currentTimeMillis()))
      prefs.edit().putString("pending", list.toString()).apply()
    }
    listener?.invoke()
  }

  /** Answer/decline choices not yet handled, oldest first. Choices older than the ringing time are dropped. */
  fun take(context: Context): List<Map<String, String>> {
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val list = synchronized(this) {
      val stored = JSONArray(prefs.getString("pending", "[]"))
      prefs.edit().remove("pending").apply()
      stored
    }
    val fresh = System.currentTimeMillis() - 2 * RING_MS
    return (0 until list.length()).map { list.getJSONObject(it) }
      .filter { it.optLong("at") >= fresh }
      .map { mapOf("consultationId" to it.getString("consultationId"), "action" to it.getString("action")) }
  }

  /** Answer and Decline open the app with the choice attached; record it once and clear it from the intent. */
  fun fromIntent(context: Context, intent: Intent?) {
    val action = intent?.getStringExtra(EXTRA_ACTION)
    val id = intent?.getStringExtra(EXTRA_ID)
    if (id != null) cancel(context, id)
    if ((action == "answer" || action == "decline") && id != null) {
      intent?.removeExtra(EXTRA_ACTION)
      record(context, id, action)
    }
  }
}
