import ExpoModulesCore

/// Starts listening for VoIP pushes at launch. When a push launches a closed app, this runs before
/// JavaScript, which is required: iOS expects the call to be reported within seconds.
public class Ap24CallAppDelegateSubscriber: ExpoAppDelegateSubscriber {
  public func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    IncomingCallManager.shared.start()
    return true
  }
}
