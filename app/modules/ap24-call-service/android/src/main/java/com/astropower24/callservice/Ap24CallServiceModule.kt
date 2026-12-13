package com.astropower24.callservice

import android.content.Intent
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class Ap24CallServiceModule : Module() {
  private val context get() = requireNotNull(appContext.reactContext)

  /** Send answer/decline choices made on the ringing screen to JavaScript, once each. */
  private fun flush() {
    for (action in IncomingCalls.take(context)) sendEvent("onCallAction", action)
  }

  override fun definition() = ModuleDefinition {
    Name("Ap24CallService")
    Events("onCallAction")

    OnStartObserving("onCallAction") {
      // A cold start from the Answer button: the choice is on the launch intent.
      IncomingCalls.fromIntent(context, appContext.currentActivity?.intent)
      IncomingCalls.listener = { flush() }
      flush()
    }
    OnStopObserving("onCallAction") { IncomingCalls.listener = null }
    OnNewIntent { intent -> IncomingCalls.fromIntent(context, intent) }

    Function("start") { consultationId: String ->
      check(appContext.currentActivity != null) { "Open the app before joining a call" }
      context.startForegroundService(Intent(context, VoiceForegroundService::class.java).putExtra("consultationId", consultationId))
    }
    Function("stop") {
      appContext.reactContext?.let { it.stopService(Intent(it, VoiceForegroundService::class.java)) }
    }
    /** Stop ringing for a request handled inside the app. */
    Function("endCall") { consultationId: String -> IncomingCalls.cancel(context, consultationId) }
    /** iOS only (PushKit). Android uses the normal FCM token. */
    Function("getVoipToken") { null as String? }
  }
}
