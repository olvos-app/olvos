// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
import Capacitor
import Foundation
import LocalAuthentication

/// The app lock: what the phone can unlock with, and asking for it. The page decides when to lock (src/lib/applock.ts);
/// this only answers whether the person holding the phone is the one it belongs to, with Face ID or Touch ID and the
/// phone's passcode as the way in when those fail. Nothing is stored here: the phone keeps the face, the finger and
/// the passcode, and the page only hears yes or no.
@objc(LockPlugin)
public class LockPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "LockPlugin"
    public let jsName = "Lock"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "kind", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "unlock", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setOn", returnType: CAPPluginReturnPromise)
    ]
    private static let onKey = "olvos.appLock"

    /// Whether the lock is on, for the cover the scene puts over the app as it goes to the background (SceneDelegate).
    static var isOn: Bool { UserDefaults.standard.bool(forKey: onKey) }

    /// The page says when the lock is turned on or off; only the cover needs to know.
    @objc func setOn(_ call: CAPPluginCall) {
        UserDefaults.standard.set(call.getBool("on") ?? false, forKey: LockPlugin.onKey)
        call.resolve()
    }

    /// What unlocks this phone: "face", "fingerprint", "optic", "passcode" (a passcode with no biometrics set up), or
    /// "none" when the phone has no lock at all, so the app has nothing to ask for; "unknown" when it couldn't say, and
    /// the page then stays locked.
    @objc func kind(_ call: CAPPluginCall) {
        let context = LAContext()
        var error: NSError?
        guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error) else {
            call.resolve(["kind": error?.code == LAError.passcodeNotSet.rawValue ? "none" : "unknown"])
            return
        }
        let biometric = context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil)
        switch biometric ? context.biometryType : .none {
        case .faceID: call.resolve(["kind": "face"])
        case .touchID: call.resolve(["kind": "fingerprint"])
        case .opticID: call.resolve(["kind": "optic"])
        default: call.resolve(["kind": "passcode"])
        }
    }

    /// Asks for Face ID, Touch ID or the passcode. Resolves once it is confirmed; rejects when it was cancelled
    /// or failed, so the app stays locked.
    @objc func unlock(_ call: CAPPluginCall) {
        let context = LAContext()
        context.localizedCancelTitle = call.getString("cancel")
        let reason = call.getString("reason") ?? "Unlock Olvos"
        context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason) { success, error in
            if success {
                call.resolve(["unlocked": true])
            } else {
                call.reject(error?.localizedDescription ?? "Not unlocked.")
            }
        }
    }
}
