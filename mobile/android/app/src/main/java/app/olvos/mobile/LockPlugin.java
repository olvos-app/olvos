// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
package app.olvos.mobile;

import android.app.KeyguardManager;
import android.content.Context;
import android.view.WindowManager;
import androidx.annotation.NonNull;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * The app lock: what the phone can unlock with, and asking for it. The page decides when to lock (src/lib/applock.ts);
 * this only answers whether the person holding the phone is the one it belongs to, with a fingerprint or face and the
 * phone's own PIN, pattern or password as the way in when those fail. Nothing is stored here: the page only hears yes
 * or no.
 * BIOMETRIC_WEAK with DEVICE_CREDENTIAL is the pair Android supports from version 10, the app's oldest.
 */
@CapacitorPlugin(name = "Lock")
public class LockPlugin extends Plugin {

    private static final String PREFS = "olvos";
    private static final String ON = "appLock";

    /** With the lock on, the app's window is marked secure: the recent-apps view shows it blank. */
    @Override
    public void load() {
        boolean on = getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(ON, false);
        getActivity().runOnUiThread(() -> secure(on));
    }

    /** The page says when the lock is turned on or off. */
    @PluginMethod
    public void setOn(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean(ON, on).apply();
        getActivity().runOnUiThread(() -> secure(on));
        call.resolve();
    }

    private void secure(boolean on) {
        if (on) getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        else getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
    }

    private static final int AUTHENTICATORS = BiometricManager.Authenticators.BIOMETRIC_WEAK | BiometricManager.Authenticators.DEVICE_CREDENTIAL;

    /**
     * "biometric" when a fingerprint or face is set up, "passcode" with only a screen lock, "none" when the phone has no
     * screen lock, "unknown" when it has one that can't be asked for now: the page then stays locked.
     */
    @PluginMethod
    public void kind(PluginCall call) {
        BiometricManager manager = BiometricManager.from(getContext());
        JSObject result = new JSObject();
        if (manager.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_WEAK) == BiometricManager.BIOMETRIC_SUCCESS) {
            result.put("kind", "biometric");
        } else if (manager.canAuthenticate(AUTHENTICATORS) == BiometricManager.BIOMETRIC_SUCCESS) {
            result.put("kind", "passcode");
        } else {
            boolean secure = getContext().getSystemService(KeyguardManager.class).isDeviceSecure();
            result.put("kind", secure ? "unknown" : "none");
        }
        call.resolve(result);
    }

    /** Shows the phone's own unlock sheet. Resolves once it is confirmed; rejects when cancelled or failed. */
    @PluginMethod
    public void unlock(PluginCall call) {
        FragmentActivity activity = getActivity();
        String title = call.getString("reason", "Unlock Olvos");
        activity.runOnUiThread(() -> {
            // An activity on its way out can't show the sheet, and BiometricPrompt would then never answer: say no now,
            // so the page can ask again when it is back in front.
            if (activity.isFinishing() || activity.getSupportFragmentManager().isStateSaved()) {
                call.reject("Not in front.");
                return;
            }
            BiometricPrompt prompt = new BiometricPrompt(
                activity,
                ContextCompat.getMainExecutor(activity),
                new BiometricPrompt.AuthenticationCallback() {
                    @Override
                    public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult result) {
                        JSObject answer = new JSObject();
                        answer.put("unlocked", true);
                        call.resolve(answer);
                    }

                    @Override
                    public void onAuthenticationError(int code, @NonNull CharSequence message) {
                        call.reject(message.toString());
                    }
                }
            );
            prompt.authenticate(new BiometricPrompt.PromptInfo.Builder().setTitle(title).setAllowedAuthenticators(AUTHENTICATORS).build());
        });
    }
}
