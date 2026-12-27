// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
package app.olvos.mobile;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * The phone's text size, for the page to put on the app's own text-size steps (src/lib/textsize.ts). The web view
 * would otherwise scale every font by the phone's setting on its own, past what the layouts are made for, so its text
 * zoom stays at 100% and the page grows text through its steps, as on an iPhone. A change of the setting reaches
 * the page through MainActivity (olvos:textsize).
 */
@CapacitorPlugin(name = "TextSize")
public class TextSizePlugin extends Plugin {

    @Override
    public void load() {
        getActivity().runOnUiThread(() -> getBridge().getWebView().getSettings().setTextZoom(100));
    }

    /** The phone's font scale: 1 by default, up to 2 at the largest. */
    @PluginMethod
    public void get(PluginCall call) {
        JSObject answer = new JSObject();
        answer.put("scale", getContext().getResources().getConfiguration().fontScale);
        call.resolve(answer);
    }
}
