package com.astropower24.callservice

import com.google.firebase.messaging.RemoteMessage
import expo.modules.notifications.service.ExpoFirebaseMessagingService

/**
 * Receives every FCM message for the app. Incoming-call messages (data-only, high priority) ring the
 * phone; everything else, including the token refresh, goes to expo-notifications as before.
 */
class IncomingCallMessagingService : ExpoFirebaseMessagingService() {
  override fun onMessageReceived(remoteMessage: RemoteMessage) {
    val data = remoteMessage.data
    when (data["type"]) {
      "call_request" -> IncomingCalls.show(this, data["consultation_id"], data["caller_name"])
      "call_cancel" -> IncomingCalls.cancel(this, data["consultation_id"])
      else -> super.onMessageReceived(remoteMessage)
    }
  }
}
