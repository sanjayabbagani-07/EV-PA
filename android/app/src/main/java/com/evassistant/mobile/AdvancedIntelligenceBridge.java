package com.evassistant.mobile;

import android.app.Activity;
import android.content.Intent;
import android.media.projection.MediaProjectionManager;
import android.provider.Settings;
import android.webkit.JavascriptInterface;
import android.widget.Toast;
import java.util.function.BooleanSupplier;

/** Explicit-consent native boundary. It never captures, launches, or executes by itself. */
public final class AdvancedIntelligenceBridge {
    public static final int SCREEN_CAPTURE_REQUEST = 1201;
    private final Activity activity;
    private final EventSink sink;
    private final BooleanSupplier trustedPage;
    public interface EventSink { void emit(String event, String payload); }
    public AdvancedIntelligenceBridge(Activity activity, EventSink sink, BooleanSupplier trustedPage) { this.activity=activity; this.sink=sink; this.trustedPage=trustedPage; }

    @JavascriptInterface public void requestScreenCapture() {
        if(!trustedPage.getAsBoolean()) return;
        activity.runOnUiThread(() -> {
            MediaProjectionManager manager=(MediaProjectionManager)activity.getSystemService(Activity.MEDIA_PROJECTION_SERVICE);
            if(manager==null){ sink.emit("ev-native-capability", "{\"execution\":\"screen capture unavailable\"}"); return; }
            activity.startActivityForResult(manager.createScreenCaptureIntent(), SCREEN_CAPTURE_REQUEST);
        });
    }
    @JavascriptInterface public void stopScreenCapture() {
        if(!trustedPage.getAsBoolean()) return;
        activity.runOnUiThread(() -> ScreenCaptureService.stop(activity));
    }
    @JavascriptInterface public void chooseSourceFile() {
        if(!trustedPage.getAsBoolean()) return;
        activity.runOnUiThread(() -> { Intent i=new Intent(Intent.ACTION_OPEN_DOCUMENT); i.addCategory(Intent.CATEGORY_OPENABLE); i.setType("*/*"); activity.startActivityForResult(i,1203); });
    }
    @JavascriptInterface public void launchSafeIntent(String action) {
        if(!trustedPage.getAsBoolean()) return;
        // Allowlist only; callers cannot pass arbitrary component/package names.
        if(!"open_settings".equals(action) && !"open_app_settings".equals(action)) return;
        activity.runOnUiThread(() -> { Intent i="open_settings".equals(action) ? new Intent(Settings.ACTION_SETTINGS) : new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, android.net.Uri.parse("package:"+activity.getPackageName())); activity.startActivity(i); });
    }
    public void screenResult(boolean granted) { sink.emit("ev-native-capability", "{\"screenCapture\":"+granted+",\"execution\":\""+(granted?"screen consent granted":"screen consent denied")+"\"}"); }
    public void fileResult(boolean chosen) { sink.emit("ev-native-capability", "{\"execution\":\""+(chosen?"source selected":"source selection cancelled")+"\"}"); }
}
