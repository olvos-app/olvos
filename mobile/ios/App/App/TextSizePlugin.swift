// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
import Capacitor
import UIKit

/// The phone's text size (Settings → Accessibility → Larger Text), for the page to put on the app's own text-size
/// steps (src/lib/textsize.ts): the web view doesn't follow it by itself. Told again whenever it changes.
@objc(TextSizePlugin)
public class TextSizePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "TextSizePlugin"
    public let jsName = "TextSize"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "get", returnType: CAPPluginReturnPromise)
    ]
    /// Body text's size at the phone's default text size.
    private static let defaultBody: CGFloat = 17

    override public func load() {
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(changed),
            name: UIContentSizeCategory.didChangeNotification,
            object: nil
        )
    }

    @objc private func changed() {
        bridge?.triggerWindowJSEvent(eventName: "olvos:textsize")
    }

    /// The scale against the default: 1 by default, about 3 at the largest accessibility size.
    @objc func get(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let body = UIFont.preferredFont(forTextStyle: .body).pointSize
            call.resolve(["scale": Double(body / TextSizePlugin.defaultBody)])
        }
    }
}
