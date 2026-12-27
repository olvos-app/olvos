// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
import Capacitor
import UIKit
import WebKit

/// The app's one screen: Capacitor's web view, with the app's own plugins (saving files, the app lock, the text size)
/// registered beside it.
class AppViewController: CAPBridgeViewController, UIGestureRecognizerDelegate {
    /// The page colour, light or dark (src/styles/tokens.css), shown until the page paints and behind it after.
    static let page = UIColor { traits in
        traits.userInterfaceStyle == .dark
            ? UIColor(red: 0x16 / 255, green: 0x18 / 255, blue: 0x0f / 255, alpha: 1)
            : UIColor(red: 0xee / 255, green: 0xeb / 255, blue: 0xe1 / 255, alpha: 1)
    }

    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(FilesPlugin())
        bridge?.registerPluginInstance(LockPlugin())
        bridge?.registerPluginInstance(TextSizePlugin())
        // A web view draws white until its first paint unless it is see-through over the page colour.
        view.backgroundColor = Self.page
        webView?.isOpaque = false
        webView?.backgroundColor = Self.page
        webView?.scrollView.backgroundColor = Self.page
        // A swipe in from the left edge goes back, as Android's Back does (MainActivity): first whatever the page has
        // on top (a dialog, a menu; src/main.tsx), then a page, each a step in the web view's history
        // (src/app/router.tsx). The web view's own swipe stays off, so one swipe never goes back twice.
        webView?.allowsBackForwardNavigationGestures = false
        let edge = UIScreenEdgePanGestureRecognizer(target: self, action: #selector(swipedBack(_:)))
        edge.edges = .left
        edge.delegate = self
        webView?.addGestureRecognizer(edge)
    }

    @objc private func swipedBack(_ pan: UIScreenEdgePanGestureRecognizer) {
        guard pan.state == .ended, let webView = webView else { return }
        // A swipe that travelled, not a touch that rested at the edge.
        guard pan.translation(in: view).x > 60 || pan.velocity(in: view).x > 300 else { return }
        webView.evaluateJavaScript("(window.olvosBack ? window.olvosBack() : false) === true") { handled, _ in
            if (handled as? Bool) == true { return }
            if webView.canGoBack { webView.goBack() }
        }
    }

    /// The edge swipe and the page's own scrolling both see the touch, so a page scrolls as before.
    func gestureRecognizer(
        _ gestureRecognizer: UIGestureRecognizer,
        shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer
    ) -> Bool {
        true
    }
}
