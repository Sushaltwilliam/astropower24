import AVFoundation
import CallKit
import Foundation
import PushKit

/// Incoming consultation calls on iOS: VoIP pushes (PushKit) wake the app, even when it is closed, and
/// every one is shown as a native CallKit call at once. iOS requires that: an app that receives a VoIP
/// push without reporting a call is terminated, and repeated misses stop VoIP delivery to it.
/// Answer/decline/hang-up choices are queued until JavaScript is running to act on them.
final class IncomingCallManager: NSObject, PKPushRegistryDelegate, CXProviderDelegate {
  static let shared = IncomingCallManager()
  static let tokenChanged = Notification.Name("Ap24VoipTokenChanged")
  static let actionsChanged = Notification.Name("Ap24CallActionsChanged")

  private static let ringSeconds: TimeInterval = 75 // the server marks an unanswered request missed after 60 s

  private let provider: CXProvider
  private var registry: PKPushRegistry?
  private let lock = NSLock()
  private var token: String?
  private var calls: [UUID: String] = [:] // CallKit call -> consultation id
  private var answered: Set<UUID> = []
  private var pending: [[String: String]] = []

  private override init() {
    let configuration = CXProviderConfiguration()
    configuration.supportsVideo = false
    configuration.maximumCallGroups = 1
    configuration.maximumCallsPerCallGroup = 1
    configuration.supportedHandleTypes = [.generic]
    configuration.includesCallsInRecents = false // keep customers' names out of the Phone app's history
    provider = CXProvider(configuration: configuration)
    super.init()
    provider.setDelegate(self, queue: nil) // main queue
  }

  /// Called at launch, before JavaScript runs, so a VoIP push that launched the app is handled in time.
  func start() {
    DispatchQueue.main.async {
      guard self.registry == nil else { return }
      let registry = PKPushRegistry(queue: .main)
      registry.delegate = self
      registry.desiredPushTypes = [.voIP]
      self.registry = registry
    }
  }

  func voipToken() -> String? {
    lock.lock(); defer { lock.unlock() }
    return token
  }

  func takeActions() -> [[String: String]] {
    lock.lock(); defer { lock.unlock() }
    let actions = pending
    pending.removeAll()
    return actions
  }

  /// The app handled the call itself (accepted or declined in the app, or the consultation ended): stop CallKit.
  func endCall(_ consultationId: String) {
    DispatchQueue.main.async {
      for uuid in self.uuids(for: consultationId) {
        self.provider.reportCall(with: uuid, endedAt: Date(), reason: .remoteEnded)
        self.forget(uuid)
      }
    }
  }

  // MARK: - State

  private func uuids(for consultationId: String) -> [UUID] {
    lock.lock(); defer { lock.unlock() }
    return calls.filter { $0.value == consultationId }.map { $0.key }
  }

  private func consultation(for uuid: UUID) -> String? {
    lock.lock(); defer { lock.unlock() }
    return calls[uuid]
  }

  private func isAnswered(_ uuid: UUID) -> Bool {
    lock.lock(); defer { lock.unlock() }
    return answered.contains(uuid)
  }

  private func remember(_ uuid: UUID, _ consultationId: String) {
    lock.lock(); calls[uuid] = consultationId; lock.unlock()
  }

  private func forget(_ uuid: UUID) {
    lock.lock(); calls[uuid] = nil; answered.remove(uuid); lock.unlock()
  }

  private func emit(_ consultationId: String, _ action: String) {
    lock.lock(); pending.append(["consultationId": consultationId, "action": action]); lock.unlock()
    NotificationCenter.default.post(name: Self.actionsChanged, object: nil)
  }

  // MARK: - PushKit

  func pushRegistry(_ registry: PKPushRegistry, didUpdate pushCredentials: PKPushCredentials, for type: PKPushType) {
    let hex = pushCredentials.token.map { String(format: "%02x", $0) }.joined()
    lock.lock(); token = hex; lock.unlock()
    NotificationCenter.default.post(name: Self.tokenChanged, object: nil, userInfo: ["token": hex])
  }

  func pushRegistry(_ registry: PKPushRegistry, didInvalidatePushTokenFor type: PKPushType) {
    lock.lock(); token = nil; lock.unlock()
  }

  func pushRegistry(_ registry: PKPushRegistry, didReceiveIncomingPushWith payload: PKPushPayload,
                    for type: PKPushType, completion: @escaping () -> Void) {
    let data = payload.dictionaryPayload
    let kind = data["type"] as? String ?? ""
    let rawId = data["consultation_id"].map { "\($0)" } ?? ""
    let consultationId = rawId.range(of: "^[0-9]{1,12}$", options: .regularExpression) != nil ? rawId : ""
    let name = (data["caller_name"] as? String).map { String($0.prefix(60)) }.flatMap { $0.isEmpty ? nil : $0 }
      ?? "AstroPower24 customer"

    if kind == "call_cancel", let uuid = uuids(for: consultationId).first {
      provider.reportCall(with: uuid, endedAt: Date(), reason: isAnswered(uuid) ? .remoteEnded : .unanswered)
      forget(uuid)
      completion()
      return
    }

    // Anything else must still be reported as a call. A cancel for a call no longer showing, a duplicate,
    // or an unreadable push is reported and ended straight away.
    let real = kind == "call_request" && !consultationId.isEmpty && uuids(for: consultationId).isEmpty
    let uuid = UUID()
    let update = CXCallUpdate()
    update.remoteHandle = CXHandle(type: .generic, value: name)
    update.localizedCallerName = name
    update.hasVideo = false
    update.supportsHolding = false
    update.supportsGrouping = false
    update.supportsUngrouping = false
    update.supportsDTMF = false
    provider.reportNewIncomingCall(with: uuid, update: update) { error in
      if error == nil && real {
        self.remember(uuid, consultationId)
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.ringSeconds) {
          if self.consultation(for: uuid) != nil && !self.isAnswered(uuid) {
            self.provider.reportCall(with: uuid, endedAt: Date(), reason: .unanswered)
            self.forget(uuid)
          }
        }
      } else if error == nil {
        self.provider.reportCall(with: uuid, endedAt: Date(), reason: .remoteEnded)
      }
      completion()
    }
  }

  // MARK: - CallKit

  func providerDidReset(_ provider: CXProvider) {
    lock.lock(); calls.removeAll(); answered.removeAll(); lock.unlock()
  }

  func provider(_ provider: CXProvider, perform action: CXAnswerCallAction) {
    guard let consultationId = consultation(for: action.callUUID) else {
      action.fail()
      return
    }
    lock.lock(); answered.insert(action.callUUID); lock.unlock()
    emit(consultationId, "answer")
    action.fulfill()
  }

  func provider(_ provider: CXProvider, perform action: CXEndCallAction) {
    if let consultationId = consultation(for: action.callUUID) {
      emit(consultationId, isAnswered(action.callUUID) ? "end" : "decline")
    }
    forget(action.callUUID)
    action.fulfill()
  }

  func provider(_ provider: CXProvider, perform action: CXSetMutedCallAction) {
    action.fail() // mute is handled on the in-app call screen
  }

  // LiveKit configures and starts the audio session itself when it joins the call.
  func provider(_ provider: CXProvider, didActivate audioSession: AVAudioSession) {}
  func provider(_ provider: CXProvider, didDeactivate audioSession: AVAudioSession) {}
}
