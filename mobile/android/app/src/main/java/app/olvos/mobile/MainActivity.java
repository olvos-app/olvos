// SPDX-FileCopyrightText: 2026 The Olvos Authors
// SPDX-License-Identifier: AGPL-3.0-only
package app.olvos.mobile;

import android.content.res.Configuration;
import android.os.Bundle;
import android.os.Environment;
import android.os.SystemClock;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import androidx.core.content.ContextCompat;
import androidx.core.splashscreen.SplashScreen;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;
import java.io.File;

/**
 * The phone app: the web app's own screens in a web view, with saving files (FilesPlugin), reaching a server at home
 * (LocalNetworkPlugin), the app lock (LockPlugin) and the text size (TextSizePlugin). Back puts away whatever is open on top, else goes back a page, and from the
 * first page leaves the app in the background.
 */
public class MainActivity extends BridgeActivity {

    // The launch screen stays until the page has painted, at most this long, so no blank frame shows between them.
    private static final long LAUNCH_SCREEN_MS = 3000;
    private volatile boolean painted = false;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        long until = SystemClock.uptimeMillis() + LAUNCH_SCREEN_MS;
        SplashScreen.installSplashScreen(this).setKeepOnScreenCondition(
            () -> !painted && SystemClock.uptimeMillis() < until
        );
        registerPlugin(FilesPlugin.class);
        registerPlugin(LocalNetworkPlugin.class);
        registerPlugin(LockPlugin.class);
        registerPlugin(TextSizePlugin.class);
        super.onCreate(savedInstanceState);
        clearPhotos();
        paintBehindPage();
        if (getBridge() != null) {
            getBridge()
                .addWebViewListener(
                    new WebViewListener() {
                        @Override
                        public void onPageCommitVisible(WebView view, String url) {
                            painted = true;
                        }
                    }
                );
        }
        getOnBackPressedDispatcher()
            .addCallback(
                this,
                new OnBackPressedCallback(true) {
                    @Override
                    public void handleOnBackPressed() {
                        WebView view = getBridge().getWebView();
                        // The page says whether it had something on top to put away (src/main.tsx).
                        view.evaluateJavascript(
                            "(window.olvosBack ? window.olvosBack() : false) === true",
                            handled -> {
                                if ("true".equals(handled)) return;
                                if (view.canGoBack()) view.goBack();
                                else moveTaskToBack(true);
                            }
                        );
                    }
                }
            );
    }

    /** Receipts photographed earlier: the web view keeps a copy of each in the app's folder once the page has it. */
    private void clearPhotos() {
        File folder = getExternalFilesDir(Environment.DIRECTORY_PICTURES);
        File[] photos = folder == null ? null : folder.listFiles();
        if (photos == null) return;
        for (File photo : photos) photo.delete();
    }

    /**
     * The phone switched between light and dark with the app open: the web view doesn't announce it to the page, so
     * the page is told here (olvos:scheme, src/app/preferences.tsx), and asked to set the status bar's icons again for
     * its own theme (src/lib/systembars.ts).
     */
    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        if (getBridge() == null) return;
        paintBehindPage();
        boolean night =
            (newConfig.uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        // The system text size is handled here too (AndroidManifest), so the app keeps its page: the page reads the
        // new size itself (src/lib/textsize.ts).
        getBridge()
            .getWebView()
            .evaluateJavascript(
                "window.olvosBars && window.olvosBars(); window.dispatchEvent(new Event('olvos:textsize'));" +
                " window.dispatchEvent(new CustomEvent('olvos:scheme', { detail: { dark: " + night + " } }))",
                null
            );
    }

    /** The page colour, light or dark, behind the web view: what shows before the page paints is never white. */
    private void paintBehindPage() {
        if (getBridge() == null) return;
        int page = ContextCompat.getColor(this, R.color.olvos_page);
        getWindow().getDecorView().setBackgroundColor(page);
        getBridge().getWebView().setBackgroundColor(page);
    }
}
