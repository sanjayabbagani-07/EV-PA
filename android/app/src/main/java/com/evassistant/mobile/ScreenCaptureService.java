package com.evassistant.mobile;

import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.PixelFormat;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.Image;
import android.media.ImageReader;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.Looper;
import android.util.Base64;
import android.util.DisplayMetrics;
import android.view.WindowManager;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/**
 * User-authorized, visible MediaProjection foreground service for on-demand screen understanding.
 * Never starts silently; requires explicit MediaProjection consent dialog and displays a persistent
 * notification with a one-tap Stop button. Refuses capture when sensitive/password UI is active.
 */
public final class ScreenCaptureService extends Service {
    public static final String ACTION_START = "com.evassistant.mobile.START_SCREEN_CAPTURE";
    public static final String ACTION_STOP = "com.evassistant.mobile.STOP_SCREEN_CAPTURE";
    public static final String ACTION_STATE = "com.evassistant.mobile.SCREEN_CAPTURE_STATE";
    public static final String EXTRA_RESULT_CODE = "resultCode";
    public static final String EXTRA_RESULT_DATA = "resultData";
    public static final String EXTRA_ACTIVE = "active";

    private static final String CHANNEL = "ev_screen_capture";
    private static final int NOTIFICATION_ID = 813;
    private static final int MAX_CAPTURE_WIDTH = 720;
    private static final int JPEG_QUALITY = 68;

    private static volatile ScreenCaptureService activeService;

    private MediaProjection mediaProjection;
    private VirtualDisplay virtualDisplay;
    private ImageReader imageReader;
    private HandlerThread captureThread;
    private Handler captureHandler;
    private int captureWidth;
    private int captureHeight;
    private int[] prevGrid;

    private final MediaProjection.Callback projectionCallback = new MediaProjection.Callback() {
        @Override
        public void onStop() {
            stopCaptureAndSelf();
        }
    };

    public static boolean isActive() {
        return activeService != null && activeService.mediaProjection != null;
    }

    public static void stop(Context context) {
        if (activeService == null) return;
        Intent intent = new Intent(context, ScreenCaptureService.class).setAction(ACTION_STOP);
        context.startService(intent);
    }

    static JSONObject captureSnapshotWithScreen(Context context) {
        if (EVAccessibilityService.isSensitiveForegroundActive()) {
            return AndroidCommandExecutor.failure(
                    "SENSITIVE_SCREEN_BLOCKED",
                    "EV blocked screen capture because a password, OTP, or payment field is visible.");
        }
        ScreenCaptureService service = activeService;
        if (service == null || service.mediaProjection == null) {
            return AndroidCommandExecutor.failure(
                    "SCREEN_CAPTURE_CONSENT_REQUIRED",
                    "Grant screen capture consent in EV first before asking EV to inspect the screen visually.");
        }
        JSONObject visibleState = EVAccessibilityService.isEnabled(context)
                ? EVAccessibilityService.performAction("get_visible_state", new JSONObject())
                : null;
        if (EVAccessibilityService.isSensitiveForegroundActive()) {
            return AndroidCommandExecutor.failure(
                    "SENSITIVE_SCREEN_BLOCKED",
                    "EV blocked screen capture because a password, OTP, or payment field is visible.");
        }
        CaptureResult frame = service.captureFrameBlocking();
        if (!frame.ok) {
            return AndroidCommandExecutor.failure(frame.errorCode, frame.errorMessage);
        }
        JSONObject data = new JSONObject();
        try {
            if (visibleState != null && visibleState.optBoolean("ok")) {
                JSONObject visData = visibleState.optJSONObject("data");
                if (visData != null) {
                    data.put("snapshotId", visData.optString("snapshotId", ""));
                    data.put("packageName", visData.optString("packageName", ""));
                    data.put("visibleLabels", visData.optJSONArray("visibleLabels"));
                    data.put("editableFields", visData.optJSONArray("editableFields"));
                    data.put("elements", visData.optJSONArray("elements"));
                }
            } else {
                data.put("snapshotId", "screen-" + System.currentTimeMillis());
            }
            data.put("width", frame.width);
            data.put("height", frame.height);
            data.put("frameDiffScore", frame.diffScore);
            data.put("_ephemeralScreenshotBase64", frame.base64Jpeg);
        } catch (Exception ignored) {
            return AndroidCommandExecutor.failure("CAPTURE_FORMAT_FAILED", "Could not format captured screen frame.");
        }
        return AndroidCommandExecutor.success(data, "Captured user-authorized screen frame for visual analysis.", true);
    }

    @Override
    public void onCreate() {
        super.onCreate();
        createChannel();
        captureThread = new HandlerThread("ev-screen-capture");
        captureThread.start();
        captureHandler = new Handler(captureThread.getLooper());
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent == null ? null : intent.getAction();
        if (ACTION_STOP.equals(action)) {
            stopCaptureAndSelf();
            return START_NOT_STICKY;
        }
        if (ACTION_START.equals(action)) {
            try {
                if (Build.VERSION.SDK_INT >= 34) {
                    startForeground(NOTIFICATION_ID, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION);
                } else {
                    startForeground(NOTIFICATION_ID, notification());
                }
            } catch (SecurityException error) {
                stopCaptureAndSelf();
                return START_NOT_STICKY;
            }
            int resultCode = intent.getIntExtra(EXTRA_RESULT_CODE, Activity.RESULT_CANCELED);
            Intent resultData = Build.VERSION.SDK_INT >= 33
                    ? intent.getParcelableExtra(EXTRA_RESULT_DATA, Intent.class)
                    : intent.getParcelableExtra(EXTRA_RESULT_DATA);
            if (resultCode != Activity.RESULT_OK || resultData == null) {
                stopCaptureAndSelf();
                return START_NOT_STICKY;
            }
            MediaProjectionManager manager = (MediaProjectionManager) getSystemService(MEDIA_PROJECTION_SERVICE);
            if (manager == null) {
                stopCaptureAndSelf();
                return START_NOT_STICKY;
            }
            cleanupProjection();
            mediaProjection = manager.getMediaProjection(resultCode, resultData);
            if (mediaProjection == null) {
                stopCaptureAndSelf();
                return START_NOT_STICKY;
            }
            mediaProjection.registerCallback(projectionCallback, new Handler(Looper.getMainLooper()));
            initVirtualDisplay();
            activeService = this;
            broadcastState(true);
            return START_NOT_STICKY;
        }
        return START_NOT_STICKY;
    }

    private void initVirtualDisplay() {
        DisplayMetrics metrics = new DisplayMetrics();
        WindowManager wm = (WindowManager) getSystemService(WINDOW_SERVICE);
        if (wm != null && wm.getDefaultDisplay() != null) {
            wm.getDefaultDisplay().getRealMetrics(metrics);
        } else {
            metrics.widthPixels = 1080;
            metrics.heightPixels = 2400;
            metrics.densityDpi = DisplayMetrics.DENSITY_XHIGH;
        }
        int rawW = Math.max(360, metrics.widthPixels);
        int rawH = Math.max(640, metrics.heightPixels);
        float scale = rawW > MAX_CAPTURE_WIDTH ? (float) MAX_CAPTURE_WIDTH / rawW : 1.0f;
        captureWidth = Math.max(320, Math.round(rawW * scale));
        captureHeight = Math.max(480, Math.round(rawH * scale));
        imageReader = ImageReader.newInstance(captureWidth, captureHeight, PixelFormat.RGBA_8888, 2);
        virtualDisplay = mediaProjection.createVirtualDisplay(
                "EVScreenCapture",
                captureWidth,
                captureHeight,
                metrics.densityDpi,
                DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
                imageReader.getSurface(),
                null,
                captureHandler);
    }

    private CaptureResult captureFrameBlocking() {
        if (imageReader == null || captureHandler == null) {
            return CaptureResult.fail("CAPTURE_UNAVAILABLE", "Screen capture surface is not ready.");
        }
        AtomicReference<CaptureResult> out = new AtomicReference<>(CaptureResult.fail("CAPTURE_TIMEOUT", "Timed out waiting for a screen frame."));
        CountDownLatch latch = new CountDownLatch(1);
        captureHandler.post(() -> {
            Image image = null;
            Bitmap fullBitmap = null;
            try {
                for (int i = 0; i < 6 && image == null; i++) {
                    image = imageReader.acquireLatestImage();
                    if (image == null) Thread.sleep(60L);
                }
                if (image == null) {
                    out.set(CaptureResult.fail("NO_FRAME_YET", "No screen frame is available yet. Try again in a moment."));
                    return;
                }
                Image.Plane[] planes = image.getPlanes();
                ByteBuffer buffer = planes[0].getBuffer();
                int pixelStride = planes[0].getPixelStride();
                int rowStride = planes[0].getRowStride();
                int rowPadding = rowStride - pixelStride * captureWidth;
                fullBitmap = Bitmap.createBitmap(
                        captureWidth + rowPadding / pixelStride,
                        captureHeight,
                        Bitmap.Config.ARGB_8888);
                fullBitmap.copyPixelsFromBuffer(buffer);
                Bitmap cropped = Bitmap.createBitmap(fullBitmap, 0, 0, captureWidth, captureHeight);
                double diffScore = computeLumaDiffScore(cropped);
                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                cropped.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, baos);
                byte[] jpeg = baos.toByteArray();
                if (jpeg.length > 220_000) {
                    baos.reset();
                    Bitmap smaller = Bitmap.createScaledBitmap(cropped, Math.max(320, captureWidth * 2 / 3), Math.max(480, captureHeight * 2 / 3), true);
                    smaller.compress(Bitmap.CompressFormat.JPEG, 55, baos);
                    if (smaller != cropped) smaller.recycle();
                    jpeg = baos.toByteArray();
                }
                if (cropped != fullBitmap && !cropped.isRecycled()) cropped.recycle();
                String b64 = Base64.encodeToString(jpeg, Base64.NO_WRAP);
                out.set(CaptureResult.ok(b64, captureWidth, captureHeight, diffScore));
            } catch (Exception e) {
                out.set(CaptureResult.fail("CAPTURE_FAILED", "Android could not encode the screen frame."));
            } finally {
                if (image != null) image.close();
                if (fullBitmap != null && !fullBitmap.isRecycled()) fullBitmap.recycle();
                latch.countDown();
            }
        });
        try {
            latch.await(2500L, TimeUnit.MILLISECONDS);
        } catch (InterruptedException ignored) {
            Thread.currentThread().interrupt();
            return CaptureResult.fail("CAPTURE_INTERRUPTED", "Screen capture was interrupted.");
        }
        return out.get();
    }

    // Freefall ChangeGate-inspired 24x40 luma grid diff score (0..255 scale).
    private double computeLumaDiffScore(Bitmap bmp) {
        final int gw = 24, gh = 40;
        int[] grid = new int[gw * gh];
        int stepX = Math.max(1, bmp.getWidth() / gw);
        int stepY = Math.max(1, bmp.getHeight() / gh);
        double diffSum = 0;
        int idx = 0;
        for (int gy = 0; gy < gh; gy++) {
            int y = Math.min(bmp.getHeight() - 1, gy * stepY);
            for (int gx = 0; gx < gw; gx++) {
                int x = Math.min(bmp.getWidth() - 1, gx * stepX);
                int px = bmp.getPixel(x, y);
                int luma = ((px >> 16) & 0xff) * 30 + ((px >> 8) & 0xff) * 59 + (px & 0xff) * 11;
                luma /= 100;
                grid[idx] = luma;
                if (prevGrid != null) diffSum += Math.abs(luma - prevGrid[idx]);
                idx++;
            }
        }
        double score = prevGrid == null ? 255.0 : diffSum / (gw * gh);
        prevGrid = grid;
        return Math.round(score * 100.0) / 100.0;
    }

    private void cleanupProjection() {
        if (virtualDisplay != null) {
            virtualDisplay.release();
            virtualDisplay = null;
        }
        if (imageReader != null) {
            imageReader.close();
            imageReader = null;
        }
        if (mediaProjection != null) {
            try { mediaProjection.unregisterCallback(projectionCallback); } catch (Exception ignored) { }
            try { mediaProjection.stop(); } catch (Exception ignored) { }
            mediaProjection = null;
        }
    }

    private void stopCaptureAndSelf() {
        cleanupProjection();
        if (activeService == this) activeService = null;
        broadcastState(false);
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    private void broadcastState(boolean active) {
        Intent intent = new Intent(ACTION_STATE)
                .setPackage(getPackageName())
                .putExtra(EXTRA_ACTIVE, active);
        sendBroadcast(intent);
    }

    private Notification notification() {
        Intent stop = new Intent(this, ScreenCaptureService.class).setAction(ACTION_STOP);
        PendingIntent pi = PendingIntent.getService(this, 2, stop, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.ev_notification)
                .setLargeIcon(BitmapFactory.decodeResource(getResources(), R.drawable.ev_logo))
                .setContentTitle("EV screen capture active")
                .setContentText("User-authorized screen understanding · tap Stop to end")
                .setOngoing(true)
                .setCategory(Notification.CATEGORY_SERVICE)
                .addAction(new Notification.Action.Builder(null, "Stop", pi).build())
                .build();
    }

    private void createChannel() {
        ((NotificationManager) getSystemService(NOTIFICATION_SERVICE))
                .createNotificationChannel(new NotificationChannel(CHANNEL, "EV screen capture", NotificationManager.IMPORTANCE_LOW));
    }

    @Override
    public void onDestroy() {
        cleanupProjection();
        if (activeService == this) activeService = null;
        if (captureThread != null) captureThread.quitSafely();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private static final class CaptureResult {
        final boolean ok;
        final String base64Jpeg;
        final int width;
        final int height;
        final double diffScore;
        final String errorCode;
        final String errorMessage;

        private CaptureResult(boolean ok, String base64Jpeg, int width, int height, double diffScore, String errorCode, String errorMessage) {
            this.ok = ok;
            this.base64Jpeg = base64Jpeg;
            this.width = width;
            this.height = height;
            this.diffScore = diffScore;
            this.errorCode = errorCode;
            this.errorMessage = errorMessage;
        }

        static CaptureResult ok(String b64, int w, int h, double diff) {
            return new CaptureResult(true, b64, w, h, diff, null, null);
        }

        static CaptureResult fail(String code, String msg) {
            return new CaptureResult(false, null, 0, 0, 0, code, msg);
        }
    }
}
