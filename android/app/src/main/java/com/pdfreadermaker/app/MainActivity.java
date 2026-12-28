package com.pdfreadermaker.app;

import android.os.Bundle;
import android.view.View;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;
import java.util.Locale;

/**
 * The only place that deals with the status bar, navigation bar, camera cut-out and keyboard.
 * Capacitor's own handling is switched off in capacitor.config.ts so the two cannot disagree.
 */
public class MainActivity extends BridgeActivity {

    private static final int BARS = WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout();

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(DeviceBridgePlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);

        View content = findViewById(android.R.id.content);
        ViewCompat.setOnApplyWindowInsetsListener(content, (v, insets) -> {
            Insets bars = insets.getInsets(BARS);
            // Sideways bars and the keyboard shrink the page. Top and bottom are left to the page,
            // so its background can run behind the clock while its buttons stay clear of it.
            v.setPadding(bars.left, 0, bars.right, insets.getInsets(WindowInsetsCompat.Type.ime()).bottom);
            int[] px = pageInsets(insets);
            WebView web = getBridge() == null ? null : getBridge().getWebView();
            if (web != null) web.evaluateJavascript(String.format(Locale.US,
                "document.documentElement.style.setProperty('--sat-px','%dpx');" +
                "document.documentElement.style.setProperty('--sab-px','%dpx');", px[0], px[1]), null);
            // Hand zeros down, or newer WebViews would add the same space a second time.
            return new WindowInsetsCompat.Builder(insets)
                .setInsets(BARS, Insets.NONE)
                .setInsets(WindowInsetsCompat.Type.ime(), Insets.NONE)
                .build();
        });
        ViewCompat.requestApplyInsets(content);
    }

    /** Top and bottom space in CSS pixels, measured now. The page asks for this itself once it has loaded. */
    int[] currentInsets() {
        WindowInsetsCompat insets = ViewCompat.getRootWindowInsets(getWindow().getDecorView());
        return insets == null ? null : pageInsets(insets);
    }

    private int[] pageInsets(WindowInsetsCompat insets) {
        Insets bars = insets.getInsets(BARS);
        boolean keyboard = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom > 0;
        float density = getResources().getDisplayMetrics().density;
        return new int[] {
            (int) Math.ceil(bars.top / density),
            keyboard ? 0 : (int) Math.ceil(bars.bottom / density)
        };
    }
}
