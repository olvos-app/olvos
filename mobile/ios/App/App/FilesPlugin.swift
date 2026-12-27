// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
import Capacitor
import Foundation
import UIKit

/// Saving a file the app made (an export, a backup, recovery codes). A web view has no downloads of its own, so the
/// page hands the file's name, kind and text here (src/lib/api.ts, saveFile). The phone's own "Save to Files" sheet
/// asks where it goes, and the page is told only once it is there: a file that wasn't saved (the sheet closed, or the
/// write failed) is never reported as saved.
@objc(FilesPlugin)
public class FilesPlugin: CAPPlugin, CAPBridgedPlugin, UIDocumentPickerDelegate {
    public let identifier = "FilesPlugin"
    public let jsName = "Files"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "save", returnType: CAPPluginReturnPromise)
    ]
    private var waiting: (call: CAPPluginCall, file: URL, picker: UIDocumentPickerViewController)?

    @objc func save(_ call: CAPPluginCall) {
        guard let text = call.getString("text") else {
            call.reject("Nothing to save.")
            return
        }
        let name = FilesPlugin.safeName(call.getString("name"))
        // A folder of its own in the app's temporary space, so two saves never share a file.
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let file = folder.appendingPathComponent(name)
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try Data(text.utf8).write(to: file, options: [.atomic, .completeFileProtection])
        } catch {
            call.reject("The file could not be saved.")
            return
        }
        DispatchQueue.main.async {
            // A sheet that went away without an answer didn't save its file, and doesn't hold up the next one.
            if let earlier = self.waiting, earlier.picker.presentingViewController == nil {
                self.finish(earlier.picker, saved: false)
            }
            // One sheet at a time: a save asked for while another is open is refused, and the open one goes on.
            guard self.waiting == nil, let presenter = self.bridge?.viewController,
                presenter.viewIfLoaded?.window != nil, presenter.presentedViewController == nil
            else {
                FilesPlugin.tidy(file)
                call.reject("The file could not be saved.")
                return
            }
            let picker = UIDocumentPickerViewController(forExporting: [file], asCopy: true)
            picker.delegate = self
            self.waiting = (call, file, picker)
            presenter.present(picker, animated: true)
        }
    }

    public func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        finish(controller, saved: !urls.isEmpty)
    }

    public func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        finish(controller, saved: false)
    }

    private func finish(_ picker: UIDocumentPickerViewController, saved: Bool) {
        guard let pending = waiting, pending.picker === picker else { return }
        waiting = nil
        FilesPlugin.tidy(pending.file)
        if saved {
            pending.call.resolve()
        } else {
            pending.call.reject("The file was not saved.")
        }
    }

    /// The copy handed to the sheet is removed once the sheet is done with it.
    private static func tidy(_ file: URL) {
        try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
    }

    /// A plain file name: no folders, nothing a file system minds, never empty or hidden.
    static func safeName(_ name: String?) -> String {
        let allowed = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._ -")
        var plain = String((name ?? "").unicodeScalars.map { allowed.contains($0) ? Character($0) : "_" })
        while let first = plain.first, first == "." || first == " " { plain.removeFirst() }
        if plain.count > 120 { plain = String(plain.suffix(120)) }
        return plain.isEmpty ? "olvos-export.txt" : plain
    }
}
