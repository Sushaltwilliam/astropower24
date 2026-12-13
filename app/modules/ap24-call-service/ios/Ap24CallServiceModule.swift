import ExpoModulesCore

public class Ap24CallServiceModule: Module {
  public func definition() -> ModuleDefinition {
    Name("Ap24CallService")
    Events("onCallAction", "onVoipToken")

    OnStartObserving("onCallAction") {
      NotificationCenter.default.addObserver(self, selector: #selector(self.actionsChanged),
                                             name: IncomingCallManager.actionsChanged, object: nil)
      self.flushActions() // choices made before JavaScript was listening (e.g. answered from the lock screen)
    }
    OnStopObserving("onCallAction") {
      NotificationCenter.default.removeObserver(self, name: IncomingCallManager.actionsChanged, object: nil)
    }
    OnStartObserving("onVoipToken") {
      NotificationCenter.default.addObserver(self, selector: #selector(self.tokenChanged(_:)),
                                             name: IncomingCallManager.tokenChanged, object: nil)
    }
    OnStopObserving("onVoipToken") {
      NotificationCenter.default.removeObserver(self, name: IncomingCallManager.tokenChanged, object: nil)
    }

    Function("getVoipToken") { () -> String? in
      IncomingCallManager.shared.voipToken()
    }
    Function("endCall") { (consultationId: String) in
      IncomingCallManager.shared.endCall(consultationId)
    }
    // Android keeps the microphone alive with a foreground service; on iOS the "audio" background mode does it.
    Function("start") { (_: String) in }
    Function("stop") {}
  }

  private func flushActions() {
    for action in IncomingCallManager.shared.takeActions() {
      sendEvent("onCallAction", action)
    }
  }

  @objc private func actionsChanged() {
    flushActions()
  }

  @objc private func tokenChanged(_ notification: Notification) {
    if let token = notification.userInfo?["token"] as? String {
      sendEvent("onVoipToken", ["token": token])
    }
  }
}
