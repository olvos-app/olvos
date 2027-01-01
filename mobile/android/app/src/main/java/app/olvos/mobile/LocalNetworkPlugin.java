// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
package app.olvos.mobile;

import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.UnknownHostException;

/**
 * From Android 17 an app reaches a server at home, or over Tailscale, only when the person allows it; without that the
 * web view's requests are dropped with no error. Asked only when the server is at such an address, so someone with a
 * public one never sees the question (src/lib/localnetwork.ts).
 */
@CapacitorPlugin(
    name = "LocalNetwork",
    permissions = @Permission(alias = LocalNetworkPlugin.ALIAS, strings = { "android.permission.ACCESS_LOCAL_NETWORK" })
)
public class LocalNetworkPlugin extends Plugin {

    static final String ALIAS = "localNetwork";
    private static final int ANDROID_17 = 37;

    /** Asks when `host` needs it; answers whether the phone blocks that address. */
    @PluginMethod
    public void allow(PluginCall call) {
        String host = call.getString("host", "");
        if (Build.VERSION.SDK_INT < ANDROID_17 || getPermissionState(ALIAS) == PermissionState.GRANTED) {
            answer(call, false);
            return;
        }
        // Looking a name up waits on the network, which the plugin thread shared by every call mustn't.
        new Thread(() -> {
            if (isLocal(host)) requestPermissionForAlias(ALIAS, call, "asked");
            else answer(call, false);
        }).start();
    }

    @PermissionCallback
    private void asked(PluginCall call) {
        answer(call, getPermissionState(ALIAS) != PermissionState.GRANTED);
    }

    private static void answer(PluginCall call, boolean blocked) {
        JSObject result = new JSObject();
        result.put("blocked", blocked);
        call.resolve(result);
    }

    private static boolean isLocal(String host) {
        // These names are looked up on the local network itself, which needs the permission too.
        if (host.endsWith(".local") || (!host.contains(".") && !host.contains(":") && !host.equals("localhost"))) return true;
        try {
            for (InetAddress address : InetAddress.getAllByName(host)) {
                if (address.isSiteLocalAddress() || address.isLinkLocalAddress() || isShared(address)) return true;
            }
        } catch (UnknownHostException unknown) {
            // No such name: connecting says so.
        }
        return false;
    }

    /** What Java has no name for: 100.64.0.0/10 (Tailscale's addresses) and IPv6's private fc00::/7. */
    private static boolean isShared(InetAddress address) {
        byte[] bytes = address.getAddress();
        if (address instanceof Inet4Address) return bytes[0] == 100 && (bytes[1] & 0xc0) == 64;
        return (bytes[0] & 0xfe) == 0xfc;
    }
}
