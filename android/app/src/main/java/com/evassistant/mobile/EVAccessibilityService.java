package com.evassistant.mobile;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.AccessibilityServiceInfo;
import android.accessibilityservice.GestureDescription;
import android.content.Context;
import android.graphics.Path;
import android.content.res.Configuration;
import android.graphics.Rect;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.DisplayMetrics;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.Locale;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.regex.Pattern;

/**
 * EV's single Android accessibility and execution service.
 * Modified to add bounded multi-window observation and stronger element re-identification.
 */
public final class EVAccessibilityService extends AccessibilityService {
    private static final Pattern SENSITIVE_CONTENT = Pattern.compile(
            "\\b(password|passcode|passwd|pin|otp|code|verification|one[- ]time|2fa|mfa|cvv|cvc|card number|payment|security code|ssn)\\b",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern LONG_NUMBER = Pattern.compile("(?:\\d[ -]?){8,}");
    private static final Pattern CONSEQUENTIAL_LABEL = Pattern.compile(
            "\\b(send|reply|publish|post|comment|delete|remove|erase|unfollow|pay|purchase|buy|checkout|submit|confirm|share)\\b",
            Pattern.CASE_INSENSITIVE);
    private static final long SNAPSHOT_TTL_MS = 15_000L;
    private static final int MAX_ELEMENTS = 50;
    private static volatile EVAccessibilityService activeService;
    private final Handler commandHandler = new Handler(Looper.getMainLooper());
    private DeviceControlClient deviceControlClient;
    private static final long SETTLE_TIMEOUT_MS = 2_000L;
    private EVOverlay overlay;
    private HandlerThread gestureThread;
    private long lastStatusAt;
    private String lastSnapshotId = "";
    private String lastSnapshotPackage = "";
    private String lastSnapshotFingerprint = "";
    private long lastSnapshotElapsedMs;
    private final Map<String, ElementSnapshot> lastElements = new HashMap<>();

    private static final class ElementSnapshot {
        final String refId;
        final String label;
        final String role;
        final String resourceId;
        final Rect bounds;
        ElementSnapshot(String refId, String label, String role, String resourceId, Rect bounds) {
            this.refId = refId;
            this.label = label;
            this.role = role;
            this.resourceId = resourceId;
            this.bounds = new Rect(bounds);
        }
    }
    private final Runnable commandPoll = new Runnable() {
        @Override public void run() {
            if (deviceControlClient == null) return;
            deviceControlClient.pollCommand();
            if (SystemClock.elapsedRealtime() - lastStatusAt >= 60_000L) {
                lastStatusAt = SystemClock.elapsedRealtime();
                deviceControlClient.refreshStatus();
            }
            long delayMs = DeviceControlClient.recentlyActive() ? 400L : (isScreenInteractive() ? 1_500L : 5_000L);
            commandHandler.postDelayed(this, delayMs);
        }
    };

    public static boolean isEnabled(Context context) {
        return activeService != null;
    }

    static void setOverlayEnabled(Context context, boolean enabled) {
        context.getApplicationContext()
                .getSharedPreferences("ev_control", Context.MODE_PRIVATE)
                .edit().putBoolean("overlay_hidden", !enabled).apply();
        EVAccessibilityService service = activeService;
        if (service == null) return;
        service.commandHandler.post(() -> {
            if (service.overlay == null) service.overlay = new EVOverlay(service);
            service.overlay.setHidden(!enabled);
        });
    }

    private boolean isScreenInteractive() {
        PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
        return pm == null || pm.isInteractive();
    }

    static void updateVoiceOverlayState(String voiceState) {
        EVAccessibilityService service = activeService;
        if (service == null) return;
        service.commandHandler.post(() -> {
            if (service.overlay == null) return;
            if ("listening_command".equals(voiceState) || "listening_wake".equals(voiceState)) {
                service.overlay.setVoiceState(EVOverlay.State.LISTENING);
            } else if ("command_captured".equals(voiceState)) {
                service.overlay.setVoiceState(EVOverlay.State.THINKING);
            } else if ("speaking".equals(voiceState)) {
                service.overlay.setVoiceState(EVOverlay.State.EXECUTING);
            } else {
                service.overlay.setVoiceState(EVOverlay.State.IDLE);
            }
        });
    }

    static boolean isSensitiveForegroundActive() {
        EVAccessibilityService service = activeService;
        if (service == null) return false;
        FutureTask<Boolean> task = new FutureTask<>(() -> {
            AccessibilityNodeInfo root = service.getRootInActiveWindow();
            if (root == null) return false;
            ArrayDeque<AccessibilityNodeInfo> pending = new ArrayDeque<>();
            pending.add(root);
            int visited = 0;
            while (!pending.isEmpty() && visited++ < 150) {
                AccessibilityNodeInfo node = pending.removeFirst();
                if (node == null || !node.isVisibleToUser()) continue;
                if (node.isPassword()) return true;
                if (node.isEditable()) {
                    String label = (text(node.getHintText()) + " " + text(node.getContentDescription())).trim();
                    if (SENSITIVE_CONTENT.matcher(label).find()) return true;
                }
                for (int i = 0; i < node.getChildCount() && pending.size() < 150; i++) {
                    AccessibilityNodeInfo child = node.getChild(i);
                    if (child != null) pending.addLast(child);
                }
            }
            return false;
        });
        service.commandHandler.post(task);
        try {
            return Boolean.TRUE.equals(task.get(350L, TimeUnit.MILLISECONDS));
        } catch (Exception ignored) {
            return false;
        }
    }

    static JSONObject verifyForegroundPackage(String expectedPackage, long maxWaitMs) {
        if (expectedPackage == null || expectedPackage.isEmpty()) return null;
        return verifyForegroundPackages(new String[]{expectedPackage}, maxWaitMs);
    }

    static JSONObject verifyForegroundPackages(String[] expectedPackages, long maxWaitMs) {
        EVAccessibilityService service = activeService;
        if (service == null || expectedPackages == null || expectedPackages.length == 0) return null;
        long deadline = SystemClock.elapsedRealtime() + Math.min(3_000L, Math.max(150L, maxWaitMs));
        while (SystemClock.elapsedRealtime() <= deadline) {
            FutureTask<JSONObject> task = new FutureTask<>(() -> {
                AccessibilityNodeInfo root = service.getRootInActiveWindow();
                if (root == null || root.getPackageName() == null) return null;
                String pkg = root.getPackageName().toString();
                boolean matched = false;
                for (String candidate : expectedPackages) {
                    if (candidate != null && candidate.equals(pkg)) {
                        matched = true;
                        break;
                    }
                }
                if (!matched) return null;
                return service.buildSnapshotSummary(root);
            });
            service.commandHandler.post(task);
            try {
                JSONObject observed = task.get(400, TimeUnit.MILLISECONDS);
                if (observed != null) return observed;
            } catch (Exception ignored) {
                if (Thread.currentThread().isInterrupted()) break;
            }
            try { Thread.sleep(150L); } catch (InterruptedException ignored) { Thread.currentThread().interrupt(); break; }
        }
        return null;
    }

    static JSONObject performAction(String action, JSONObject arguments) {
        EVAccessibilityService service = activeService;
        if (service == null) return AndroidCommandExecutor.failure("ACCESSIBILITY_REQUIRED", "Enable EV Accessibility Service manually in Android Settings before using UI interaction.");
        if (isGated(action, arguments)) {
            JSONObject blocked = service.gate(action, arguments);
            if (blocked != null) return blocked;
        }
        final String[] before = {""};
        FutureTask<JSONObject> task = new FutureTask<>(() -> {
            before[0] = service.currentFingerprint();
            return service.performOnMainThread(action, arguments);
        });
        service.commandHandler.post(task);
        try {
            JSONObject result = task.get(8, TimeUnit.SECONDS);
            return service.awaitSettled(action, before[0], result);
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
            return AndroidCommandExecutor.failure("ACTION_INTERRUPTED", "The Android UI action was interrupted.");
        } catch (TimeoutException error) {
            task.cancel(true);
            return AndroidCommandExecutor.failure("ACCESSIBILITY_TIMEOUT", "The Android accessibility action timed out.");
        } catch (ExecutionException error) {
            return AndroidCommandExecutor.failure("ACCESSIBILITY_FAILED", "Android could not complete the accessibility action.");
        }
    }

    /** A non-null status marks EV as working and shows it; null ends the working state. */
    static void showWorking(String status) {
        EVAccessibilityService service = activeService;
        if (service == null) return;
        service.commandHandler.post(() -> {
            if (service.overlay == null) return;
            service.overlay.setWorking(status != null);
            if (status == null) return;
            if (status.isEmpty()) service.overlay.hideStatus(); // keep screenshots clean
            else service.overlay.showStatus(status);
        });
    }

    private static final long CONFIRM_TIMEOUT_MS = 25_000L;

    /** What a command is about to touch, read from the live screen. */
    private static final class Target {
        String packageName = "";
        String label = "";
        boolean risky;
        JSONObject refusal;
    }

    private static boolean isGated(String action, JSONObject args) {
        return "tap_element".equals(action) || "long_press_element".equals(action) || "tap_point".equals(action)
                || ("type_text".equals(action) && args.optBoolean("submit", false))
                || ("swipe".equals(action) && ("left".equals(args.optString("direction"))
                        || "right".equals(args.optString("direction"))));
    }

    private Target onMain(String action, JSONObject args) {
        FutureTask<Target> task = new FutureTask<>(() -> inspect(action, args));
        commandHandler.post(task);
        try {
            return task.get(3, TimeUnit.SECONDS);
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
            return null;
        } catch (ExecutionException | TimeoutException error) {
            return null;
        }
    }

    /** Returns null when the action may run, otherwise the failure to report. */
    private JSONObject gate(String action, JSONObject args) {
        Target first = onMain(action, args);
        if (first == null) return AndroidCommandExecutor.failure("GATE_UNAVAILABLE", "EV could not check the screen, so it did not act.");
        if (first.refusal != null) return first.refusal;
        // Freshness was just checked; the owner may take longer than the snapshot lasts.
        args.remove("expected_snapshot_id");
        if (!first.risky) return null;
        if (overlay == null) return AndroidCommandExecutor.failure("GATE_UNAVAILABLE", "EV cannot show its Allow card, so it did not act.");
        String verb = "type_text".equals(action) ? "type and send in" : "swipe".equals(action) ? "swipe" : "tap";
        String what = first.label.isEmpty() ? "an unlabelled control" : "\u201c" + first.label + "\u201d";
        boolean allowed = overlay.confirm(commandHandler,
                "Allow EV to " + verb + " " + what + " in " + appName(first.packageName) + "?", CONFIRM_TIMEOUT_MS);
        if (!allowed) return AndroidCommandExecutor.failure("USER_DECLINED", "The owner did not allow this action. Do not retry.");
        try {
            Thread.sleep(400L);
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
            return AndroidCommandExecutor.failure("ACTION_INTERRUPTED", "The Android UI action was interrupted.");
        }
        Target again = onMain(action, args);
        if (again == null || again.refusal != null || !again.packageName.equals(first.packageName)
                || !again.label.equals(first.label)) {
            return AndroidCommandExecutor.failure("SCREEN_CHANGED", "The screen changed while waiting for approval. Read it again.");
        }
        return null;
    }

    private Target inspect(String action, JSONObject args) {
        Target target = new Target();
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null || root.getPackageName() == null) {
            target.refusal = AndroidCommandExecutor.failure("NO_ACTIVE_WINDOW", "No accessible Android app window is available.");
            return target;
        }
        target.packageName = root.getPackageName().toString();
        if (getPackageName().equals(target.packageName)) {
            target.refusal = AndroidCommandExecutor.failure("OWN_APP", "EV never taps inside its own app. The owner does that.");
            return target;
        }
        String expected = args.optString("expected_snapshot_id", "").trim();
        if (!expected.isEmpty()) {
            target.refusal = checkSnapshotFreshness(expected);
            if (target.refusal != null) return target;
        }
        if (RiskGate.isPinPrompt(subtreeText(root, 150, 4_000))) {
            target.refusal = AndroidCommandExecutor.failure("SENSITIVE_TARGET", "Enter your PIN yourself.");
            return target;
        }
        if ("swipe".equals(action)) {
            target.label = "sideways";
            target.risky = RiskGate.isSensitiveApp(target.packageName);
            return target;
        }
        if ("type_text".equals(action)) {
            target.label = args.optString("target", "").trim();
        } else if ("tap_point".equals(action)) {
            float[] point = screenPoint(args);
            AccessibilityNodeInfo node = point == null ? null : nodeAt(root, Math.round(point[0]), Math.round(point[1]));
            if (node != null) target.label = subtreeText(node, 20, 80);
        } else {
            String wanted = args.optString("target", "").trim();
            String matchBy = args.optString("match_by", "");
            ArrayList<AccessibilityNodeInfo> matches = new ArrayList<>();
            if ("ref_id".equals(matchBy)) {
                ElementSnapshot snap = lastElements.get(wanted);
                if (snap != null) matches = findNodesBySnapshot(root, snap);
            } else if (!wanted.isEmpty()) {
                matches = findMatchingNodes(root, wanted, matchBy, false, false);
            }
            // With no match the action itself reports the error, so there is nothing to approve.
            if (matches.isEmpty()) return target;
            AccessibilityNodeInfo clickable = findClickableAncestor(matches.get(0), "long_press_element".equals(action));
            if (clickable == null) return target;
            target.label = subtreeText(clickable, 20, 80);
        }
        if (AndroidCommandExecutor.isSensitiveTarget(target.label) && "tap_point".equals(action)) {
            target.refusal = AndroidCommandExecutor.failure("SENSITIVE_TARGET", "EV will not interact with sensitive credential or payment controls.");
        }
        target.risky = RiskGate.needsConfirmation(target.packageName, target.label);
        return target;
    }

    private static String subtreeText(AccessibilityNodeInfo start, int maxNodes, int maxChars) {
        StringBuilder result = new StringBuilder();
        ArrayDeque<AccessibilityNodeInfo> pending = new ArrayDeque<>();
        pending.add(start);
        int visited = 0;
        while (!pending.isEmpty() && visited++ < maxNodes && result.length() < maxChars) {
            AccessibilityNodeInfo node = pending.removeFirst();
            if (node == null || !node.isVisibleToUser()) continue;
            String label = readNodeLabel(node).trim();
            if (!label.isEmpty()) result.append(result.length() == 0 ? "" : " ").append(label);
            for (int i = 0; i < node.getChildCount(); i++) {
                AccessibilityNodeInfo child = node.getChild(i);
                if (child != null) pending.addLast(child);
            }
        }
        return result.length() > maxChars ? result.substring(0, maxChars) : result.toString();
    }

    private static AccessibilityNodeInfo nodeAt(AccessibilityNodeInfo root, int x, int y) {
        AccessibilityNodeInfo best = null;
        ArrayDeque<AccessibilityNodeInfo> pending = new ArrayDeque<>();
        pending.add(root);
        Rect bounds = new Rect();
        int visited = 0;
        while (!pending.isEmpty() && visited++ < 400) {
            AccessibilityNodeInfo node = pending.removeFirst();
            if (node == null || !node.isVisibleToUser()) continue;
            node.getBoundsInScreen(bounds);
            if (node.isClickable() && bounds.contains(x, y)) best = node;
            for (int i = 0; i < node.getChildCount(); i++) {
                AccessibilityNodeInfo child = node.getChild(i);
                if (child != null) pending.addLast(child);
            }
        }
        return best;
    }

    private String appName(String packageName) {
        try {
            return getPackageManager().getApplicationLabel(
                    getPackageManager().getApplicationInfo(packageName, 0)).toString();
        } catch (Exception ignored) {
            return packageName;
        }
    }

    /** x and y are 0 to 1000 across the screen, so screenshot scaling does not matter. */
    private float[] screenPoint(JSONObject args) {
        int x = args.optInt("x", -1);
        int y = args.optInt("y", -1);
        WindowManager wm = (WindowManager) getSystemService(WINDOW_SERVICE);
        if (x < 0 || x > 1000 || y < 0 || y > 1000 || wm == null) return null;
        DisplayMetrics dm = new DisplayMetrics();
        wm.getDefaultDisplay().getRealMetrics(dm);
        return new float[]{x / 1000f * (dm.widthPixels - 1), y / 1000f * (dm.heightPixels - 1)};
    }

    private JSONObject tapPoint(JSONObject args) {
        float[] point = screenPoint(args);
        if (point == null) return AndroidCommandExecutor.failure("INVALID_POINT", "x and y must be from 0 to 1000.");
        if (overlay != null && overlay.covers(point[0], point[1]) && !overlay.moveAsideFrom(point[0], point[1])) {
            return AndroidCommandExecutor.failure("POINT_COVERED", "The EV emblem covers that point. Ask the owner to move it.");
        }
        Path path = new Path();
        path.moveTo(point[0], point[1]);
        GestureDescription gesture = new GestureDescription.Builder()
                .addStroke(new GestureDescription.StrokeDescription(path, 0L, 60L))
                .build();
        if (!dispatchGesture(gesture, null, null)) {
            return AndroidCommandExecutor.failure("TAP_FAILED", "Android did not accept the tap.");
        }
        JSONObject data = new JSONObject();
        try {
            data.put("actionInitiated", true);
        } catch (JSONException ignored) { }
        return AndroidCommandExecutor.success(data, "Tap dispatched; the result is not verified yet.", false);
    }

    private String currentFingerprint() {
        // EV subscribes to no accessibility events, so cached nodes must be dropped explicitly.
        if (Build.VERSION.SDK_INT >= 33) clearCache();
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return "";
        StringBuilder fingerprint = new StringBuilder()
                .append(root.getPackageName()).append('|').append(computeWindowFingerprint(root));
        // Include other visible app panes so a split-screen change invalidates old targets too.
        int included = 0;
        try {
            for (AccessibilityWindowInfo window : getWindows()) {
                if (window == null || included >= 8) continue;
                AccessibilityNodeInfo other = window.getRoot();
                if (other == null || other.getPackageName() == null) continue;
                String pkg = other.getPackageName().toString();
                if (pkg.isEmpty() || window.isActive()) continue;
                Rect bounds = new Rect();
                window.getBoundsInScreen(bounds);
                fingerprint.append("|window:").append(pkg).append(':').append(bounds.flattenToString())
                        .append(':').append(computeWindowFingerprint(other));
                included++;
            }
        } catch (RuntimeException ignored) {
            // The active window fingerprint remains a valid conservative fallback.
        }
        return fingerprint.toString();
    }

    /** Apps redraw after accepting an action, so keep looking briefly (off the main thread). */
    private JSONObject awaitSettled(String action, String before, JSONObject result) {
        boolean navigates = "go_back".equals(action) || "global_action".equals(action)
                || "tap_element".equals(action) || "long_press_element".equals(action)
                || "scroll".equals(action) || "swipe".equals(action) || "tap_point".equals(action)
                || "search_in_app".equals(action)
                || ("type_text".equals(action) && result != null
                        && result.optJSONObject("data") != null
                        && result.optJSONObject("data").optBoolean("submitted", false));
        if (!navigates || before.isEmpty() || result == null
                || !result.optBoolean("ok") || result.optBoolean("verified")) return result;
        long deadline = SystemClock.elapsedRealtime() + SETTLE_TIMEOUT_MS;
        while (SystemClock.elapsedRealtime() < deadline && !EVOverlay.isStopped(this)) {
            try {
                Thread.sleep(200L);
                FutureTask<JSONObject> check = new FutureTask<>(() -> {
                    String now = currentFingerprint();
                    AccessibilityNodeInfo root = getRootInActiveWindow();
                    if (root == null || now.isEmpty() || now.equals(before)) return null;
                    return buildSnapshotSummary(root);
                });
                commandHandler.post(check);
                JSONObject seen = check.get(500L, TimeUnit.MILLISECONDS);
                if (seen == null) continue;
                JSONObject data = result.optJSONObject("data");
                if (data != null) {
                    data.put("postObservation", seen);
                    data.put("scroll".equals(action) || "swipe".equals(action)
                            ? "viewportChanged" : "screenChanged", true);
                }
                result.put("verified", true);
                result.put("verification", "A screen change was observed after the interface settled.");
                return result;
            } catch (InterruptedException error) {
                Thread.currentThread().interrupt();
                return result;
            } catch (ExecutionException | TimeoutException | JSONException error) {
                return result;
            }
        }
        return result;
    }

    @Override public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        if (overlay != null) overlay.reposition();
    }

    @Override protected void onServiceConnected() {
        super.onServiceConnected();
        activeService = this;
        try {
            if (overlay == null) overlay = new EVOverlay(this);
            overlay.show();
        } catch (RuntimeException ignored) { }
        try {
            AccessibilityServiceInfo info = getServiceInfo();
            if (info != null) {
                info.eventTypes = 0;
                info.feedbackType = 0;
                // Retrieve window roots only during explicit screen-read/action requests. EV still
                // subscribes to no accessibility events and never streams screen contents.
                info.flags = AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS
                        | AccessibilityServiceInfo.FLAG_REPORT_VIEW_IDS;
                info.notificationTimeout = 100;
                setServiceInfo(info);
            }
        } catch (RuntimeException ignored) { }
        try {
            deviceControlClient = new DeviceControlClient(this, (event, payload) -> { });
            lastStatusAt = 0;
            commandHandler.removeCallbacks(commandPoll);
            commandHandler.post(commandPoll);
        } catch (RuntimeException ignored) {
            deviceControlClient = null;
        }
    }

    @Override public void onAccessibilityEvent(AccessibilityEvent event) {
        // Events are intentionally not inspected or retained. UI state is read only for an explicit tool request.
    }

    @Override public void onInterrupt() { }

    @Override public boolean onUnbind(android.content.Intent intent) {
        stopCommandPolling();
        return super.onUnbind(intent);
    }

    @Override public void onDestroy() {
        stopCommandPolling();
        if (activeService == this) activeService = null;
        super.onDestroy();
    }

    private void stopCommandPolling() {
        if (overlay != null) overlay.remove();
        if (gestureThread != null) {
            gestureThread.quitSafely();
            gestureThread = null;
        }
        commandHandler.removeCallbacksAndMessages(null);
        if (deviceControlClient != null) {
            deviceControlClient.close();
            deviceControlClient = null;
        }
        if (activeService == this) activeService = null;
    }

    private JSONObject performOnMainThread(String action, JSONObject args) {
        if (AndroidCommandExecutor.isSensitiveTarget(args.optString("target", ""))) {
            return AndroidCommandExecutor.failure("SENSITIVE_TARGET", "EV will not interact with password, verification, payment, or other sensitive fields.");
        }
        if (!"get_visible_state".equals(action)) {
            String expectedSnapshot = args.optString("expected_snapshot_id", "").trim();
            if (!expectedSnapshot.isEmpty()) {
                JSONObject stale = checkSnapshotFreshness(expectedSnapshot);
                if (stale != null) return stale;
            }
        }
        switch (action) {
            case "go_back":
                return goBack();
            case "global_action":
                return performSystemGlobalAction(args);
            case "tap_element":
                return tapElement(args, false);
            case "long_press_element":
                return tapElement(args, true);
            case "type_text":
                return typeText(args);
            case "scroll":
                return scroll(args);
            case "swipe":
                return swipe(args);
            case "tap_point":
                return tapPoint(args);
            case "get_visible_state":
                return getVisibleState();
            case "search_in_app":
                return searchInApp(args);
            default:
                return AndroidCommandExecutor.failure("UNSUPPORTED_ACTION", "This accessibility action is not supported.");
        }
    }

    private JSONObject checkSnapshotFreshness(String expectedSnapshotId) {
        long ageMs = SystemClock.elapsedRealtime() - lastSnapshotElapsedMs;
        AccessibilityNodeInfo root = getRootInActiveWindow();
        String currentPackage = root != null && root.getPackageName() != null ? root.getPackageName().toString() : "";
        boolean expired = lastSnapshotId.isEmpty() || ageMs > SNAPSHOT_TTL_MS;
        boolean idMismatch = !lastSnapshotId.equals(expectedSnapshotId);
        boolean packageChanged = !lastSnapshotPackage.isEmpty() && !currentPackage.isEmpty() && !lastSnapshotPackage.equals(currentPackage);
        String currentFingerprint = currentFingerprint();
        boolean screenChanged = !lastSnapshotFingerprint.isEmpty() && !lastSnapshotFingerprint.equals(currentFingerprint);
        if (expired || idMismatch || packageChanged || screenChanged) {
            JSONObject data = new JSONObject();
            try {
                data.put("expectedSnapshotId", expectedSnapshotId);
                data.put("currentSnapshotId", lastSnapshotId);
                data.put("currentPackage", currentPackage);
                data.put("staleReason", expired ? "snapshot_expired" : (packageChanged ? "package_changed" : (screenChanged ? "screen_changed" : "snapshot_mismatch")));
            } catch (Exception ignored) { }
            return AndroidCommandExecutor.failure(
                    "STALE_SNAPSHOT",
                    "The Android screen changed or the UI snapshot expired. Read fresh visible state before acting.",
                    data);
        }
        return null;
    }

    private JSONObject goBack() {
        AccessibilityNodeInfo beforeRoot = getRootInActiveWindow();
        String beforePkg = beforeRoot != null && beforeRoot.getPackageName() != null ? beforeRoot.getPackageName().toString() : "";
        String beforeFp = beforeRoot != null ? computeWindowFingerprint(beforeRoot) : "";
        if (!performGlobalAction(GLOBAL_ACTION_BACK)) {
            return AndroidCommandExecutor.failure("BACK_UNAVAILABLE", "Android could not navigate back from the current screen.");
        }
        AccessibilityNodeInfo afterRoot = getRootInActiveWindow();
        JSONObject post = afterRoot != null ? buildSnapshotSummary(afterRoot) : null;
        String afterPkg = afterRoot != null && afterRoot.getPackageName() != null ? afterRoot.getPackageName().toString() : "";
        String afterFp = afterRoot != null ? computeWindowFingerprint(afterRoot) : "";
        boolean changed = afterRoot != null && (!afterPkg.equals(beforePkg) || !afterFp.equals(beforeFp));
        JSONObject data = new JSONObject();
        try {
            if (post != null) data.put("postObservation", post);
            data.put("screenChanged", changed);
        } catch (Exception ignored) { }
        return changed
                ? AndroidCommandExecutor.success(data, "Android navigated back and post-action observation confirmed the screen changed.", true)
                : AndroidCommandExecutor.success(data, "Android accepted the accessibility back action; screen transition was not yet observable.", false);
    }

    private JSONObject performSystemGlobalAction(JSONObject args) {
        String actionName = args.optString("action", "").trim();
        int globalActionId;
        switch (actionName) {
            case "back": globalActionId = GLOBAL_ACTION_BACK; break;
            case "home": globalActionId = GLOBAL_ACTION_HOME; break;
            case "recents": globalActionId = GLOBAL_ACTION_RECENTS; break;
            case "notifications": globalActionId = GLOBAL_ACTION_NOTIFICATIONS; break;
            case "quick_settings": globalActionId = GLOBAL_ACTION_QUICK_SETTINGS; break;
            case "split_screen": globalActionId = GLOBAL_ACTION_TOGGLE_SPLIT_SCREEN; break;
            default:
                return AndroidCommandExecutor.failure("UNSUPPORTED_GLOBAL_ACTION", "Use back, home, recents, notifications, quick_settings, or split_screen.");
        }
        AccessibilityNodeInfo beforeRoot = getRootInActiveWindow();
        String beforePkg = beforeRoot != null && beforeRoot.getPackageName() != null ? beforeRoot.getPackageName().toString() : "";
        String beforeFp = beforeRoot != null ? computeWindowFingerprint(beforeRoot) : "";
        if (!performGlobalAction(globalActionId)) {
            return AndroidCommandExecutor.failure("GLOBAL_ACTION_UNAVAILABLE", "Android could not perform the " + actionName + " action.");
        }
        AccessibilityNodeInfo afterRoot = getRootInActiveWindow();
        JSONObject post = afterRoot != null ? buildSnapshotSummary(afterRoot) : null;
        String afterPkg = afterRoot != null && afterRoot.getPackageName() != null ? afterRoot.getPackageName().toString() : "";
        String afterFp = afterRoot != null ? computeWindowFingerprint(afterRoot) : "";
        boolean changed = afterRoot != null && (!afterPkg.equals(beforePkg) || !afterFp.equals(beforeFp));
        JSONObject data = new JSONObject();
        try {
            data.put("action", actionName);
            data.put("actionInitiated", true);
            data.put("screenChanged", changed);
            if (post != null) data.put("postObservation", post);
        } catch (Exception ignored) { }
        return changed
                ? AndroidCommandExecutor.success(data, "Android performed " + actionName + " and observed the transition.", true)
                : AndroidCommandExecutor.success(data, "Android accepted " + actionName + "; transition was not yet observable.", false);
    }

    private JSONObject searchInApp(JSONObject args) {
        String fieldTarget = args.optString("field_target", "").trim();
        String query = args.optString("query", "");
        String submitTarget = args.optString("submit_target", "").trim();
        String submitMatchBy = args.optString("submit_match_by", "");
        if (fieldTarget.isEmpty() || query.isEmpty() || submitTarget.isEmpty() ||
                fieldTarget.length() > 120 || query.length() > 200 || submitTarget.length() > 120 ||
                !("text".equals(submitMatchBy) || "content_description".equals(submitMatchBy))) {
            return AndroidCommandExecutor.failure("INVALID_SEARCH", "Provide a supported search field, query, and visible submit control.");
        }
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return AndroidCommandExecutor.failure("NO_ACTIVE_WINDOW", "No accessible Android app window is available.");
        ArrayList<AccessibilityNodeInfo> fields = findMatchingNodes(root, fieldTarget, "any", true, false);
        if (fields.isEmpty()) {
            return AndroidCommandExecutor.failure("SEARCH_FIELD_NOT_FOUND", "No matching ordinary editable search field was found.");
        }
        if (fields.size() > 1) return AndroidCommandExecutor.failure("SEARCH_FIELD_AMBIGUOUS", "More than one editable field matched; provide a more specific accessible label.");
        AccessibilityNodeInfo field = fields.get(0);
        ArrayList<AccessibilityNodeInfo> submits = findMatchingNodes(root, submitTarget, submitMatchBy, false, true);
        if (submits.isEmpty()) return AndroidCommandExecutor.failure("SEARCH_SUBMIT_NOT_FOUND", "No matching accessible search submit control was found.");
        if (submits.size() > 1) return AndroidCommandExecutor.failure("SEARCH_SUBMIT_AMBIGUOUS", "More than one submit control matched; provide its exact accessible label.");
        AccessibilityNodeInfo submit = submits.get(0);
        if (AndroidCommandExecutor.isSensitiveTarget(readNodeLabel(submit))) {
            return AndroidCommandExecutor.failure("SENSITIVE_TARGET", "EV will not activate a credential or payment control as a search submit action.");
        }

        Bundle bundle = new Bundle();
        bundle.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, query);
        if (!field.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, bundle)) {
            return AndroidCommandExecutor.failure("SEARCH_INPUT_FAILED", "Android did not accept the search query.");
        }
        field.refresh();
        CharSequence entered = field.getText();
        if (entered == null || !query.contentEquals(entered)) {
            return AndroidCommandExecutor.failure("SEARCH_INPUT_UNVERIFIED", "Android accepted text entry, but the search query could not be verified in the field.");
        }

        root = getRootInActiveWindow();
        if (root == null) return AndroidCommandExecutor.failure("NO_ACTIVE_WINDOW", "The app window changed before EV could submit the search.");
        submits = findMatchingNodes(root, submitTarget, submitMatchBy, false, true);
        if (submits.isEmpty()) return AndroidCommandExecutor.failure("SEARCH_SUBMIT_NOT_FOUND", "The search submit control changed before EV could activate it.");
        if (submits.size() > 1) return AndroidCommandExecutor.failure("SEARCH_SUBMIT_AMBIGUOUS", "More than one submit control matched after entering the query.");
        submit = submits.get(0);
        AccessibilityNodeInfo clickable = findClickableAncestor(submit);
        String clickableLabel = clickable == null ? "" : readNodeLabel(clickable);
        String submitLabels = readNodeLabel(submit) + " " + clickableLabel;
        if (AndroidCommandExecutor.isSensitiveTarget(submitLabels)) {
            return AndroidCommandExecutor.failure("SENSITIVE_TARGET", "EV will not activate a credential or payment control as a search submit action.");
        }
        if (isConsequentialLabel(clickableLabel)) {
            return AndroidCommandExecutor.failure("UNEXPECTED_SEARCH_SUBMIT", "The search control is nested in a consequential action; EV did not activate it.");
        }
        if (clickable == null || !clickable.isEnabled() || !clickable.performAction(AccessibilityNodeInfo.ACTION_CLICK)) {
            return AndroidCommandExecutor.failure("SEARCH_SUBMIT_FAILED", "Android did not accept the accessible search submit action.");
        }
        String beforeFp = computeWindowFingerprint(root);
        AccessibilityNodeInfo afterRoot = getRootInActiveWindow();
        JSONObject post = afterRoot != null ? buildSnapshotSummary(afterRoot) : null;
        boolean changed = afterRoot != null && !computeWindowFingerprint(afterRoot).equals(beforeFp);
        JSONObject data = new JSONObject();
        try {
            data.put("fieldTarget", fieldTarget);
            data.put("submitTarget", submitTarget);
            data.put("queryEntered", true);
            data.put("searchSubmitted", true);
            data.put("screenChanged", changed);
            if (post != null) data.put("postObservation", post);
        } catch (Exception ignored) {
            return AndroidCommandExecutor.failure("RESULT_FORMAT_FAILED", "Android could not format the search result.");
        }
        return AndroidCommandExecutor.success(data,
                changed ? "Search query entered, submitted, and post-action UI update observed."
                        : "The accessible field contained the requested query and the submit control accepted ACTION_CLICK; result loading was not verified.",
                changed);
    }

    private JSONObject tapElement(JSONObject args, boolean longPress) {
        String target = args.optString("target", "").trim();
        String matchBy = args.optString("match_by", "");
        if (target.isEmpty() || target.length() > 120 ||
                !("text".equals(matchBy) || "content_description".equals(matchBy) || "ref_id".equals(matchBy))) {
            return AndroidCommandExecutor.failure("INVALID_TARGET", "Provide a visible text, content description, or ref_id to interact with.");
        }
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return AndroidCommandExecutor.failure("NO_ACTIVE_WINDOW", "No accessible Android app window is available.");
        ArrayList<AccessibilityNodeInfo> matches;
        if ("ref_id".equals(matchBy)) {
            ElementSnapshot snap = lastElements.get(target);
            if (snap == null) {
                return AndroidCommandExecutor.failure("STALE_ELEMENT_REF", "Element reference \"" + target + "\" is missing or expired. Read visible state first.");
            }
            matches = findNodesBySnapshot(root, snap);
            if (matches.isEmpty()) {
                return AndroidCommandExecutor.failure("STALE_TARGET", "The referenced element \"" + snap.label + "\" moved or disappeared. Read visible state again.");
            }
        } else {
            matches = findMatchingNodes(root, target, matchBy, false, false);
        }
        if (matches.isEmpty()) return AndroidCommandExecutor.failure("ELEMENT_NOT_FOUND", "No visible accessible element matched that target.");
        ArrayList<AccessibilityNodeInfo> clickTargets = new ArrayList<>();
        for (AccessibilityNodeInfo match : matches) {
            AccessibilityNodeInfo clickable = findClickableAncestor(match, longPress);
            if (clickable == null) continue;
            boolean alreadyPresent = false;
            for (AccessibilityNodeInfo existing : clickTargets) {
                if (existing.equals(clickable)) {
                    alreadyPresent = true;
                    break;
                }
            }
            if (!alreadyPresent) clickTargets.add(clickable);
        }
        if (clickTargets.size() > 1) return AndroidCommandExecutor.failure("ELEMENT_AMBIGUOUS", "More than one clickable accessible element matched; use a more specific label or ref_id.");
        if (clickTargets.isEmpty()) return AndroidCommandExecutor.failure(longPress ? "LONG_PRESS_FAILED" : "TAP_FAILED", "The matching accessible element has no interactive control.");
        AccessibilityNodeInfo clickable = clickTargets.get(0);
        String clickLabel = readNodeLabel(clickable);
        if (AndroidCommandExecutor.isSensitiveTarget(readNodeLabel(matches.get(0)) + " " + clickLabel)) {
            return AndroidCommandExecutor.failure("SENSITIVE_TARGET", "EV will not interact with sensitive credential or payment controls.");
        }
        if (isConsequentialLabel(clickLabel) && !isConsequentialLabel(target) && !"ref_id".equals(matchBy)) {
            return AndroidCommandExecutor.failure("CONSEQUENTIAL_TARGET_MISMATCH", "The clickable control has a consequential label different from the approved target. Review that exact control before retrying.");
        }
        String beforeFp = computeWindowFingerprint(root);
        int actionId = longPress ? AccessibilityNodeInfo.ACTION_LONG_CLICK : AccessibilityNodeInfo.ACTION_CLICK;
        if (!clickable.isEnabled() || !clickable.performAction(actionId)) {
            return AndroidCommandExecutor.failure(longPress ? "LONG_PRESS_FAILED" : "TAP_FAILED", "Android did not accept the accessible interaction.");
        }
        AccessibilityNodeInfo afterRoot = getRootInActiveWindow();
        JSONObject post = afterRoot != null ? buildSnapshotSummary(afterRoot) : null;
        boolean changed = afterRoot != null && !computeWindowFingerprint(afterRoot).equals(beforeFp);
        JSONObject data = new JSONObject();
        try {
            data.put("target", target);
            data.put("longPress", longPress);
            data.put("actionInitiated", true);
            data.put("screenChanged", changed);
            if (post != null) data.put("postObservation", post);
        } catch (Exception ignored) {
            return AndroidCommandExecutor.failure("RESULT_FORMAT_FAILED", "Android could not format the interaction result.");
        }
        return AndroidCommandExecutor.success(data,
                changed ? (longPress ? "Long press accepted and post-action UI state transition was observed." : "Tap accepted and post-action UI state transition was observed.")
                        : "The matched accessible element accepted the action; the resulting app state was not verified.",
                changed);
    }

    private JSONObject typeText(JSONObject args) {
        String target = args.optString("target", "").trim();
        String text = args.optString("text", "");
        if (target.isEmpty() || target.length() > 120 || text.isEmpty() || text.length() > 500) {
            return AndroidCommandExecutor.failure("INVALID_TEXT_REQUEST", "Provide a supported ordinary text field and a value up to 500 characters.");
        }
        if (AndroidCommandExecutor.isSensitiveTarget(target)) {
            return AndroidCommandExecutor.failure("SENSITIVE_TARGET", "EV will not type into password, verification, payment, or other sensitive fields.");
        }
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return AndroidCommandExecutor.failure("NO_ACTIVE_WINDOW", "No accessible Android app window is available.");
        ArrayList<AccessibilityNodeInfo> fields = findMatchingNodes(root, target, "any", true, false);
        if (fields.isEmpty()) {
            return AndroidCommandExecutor.failure("TEXT_FIELD_NOT_FOUND", "No matching ordinary editable text field was found.");
        }
        if (fields.size() > 1) return AndroidCommandExecutor.failure("TEXT_FIELD_AMBIGUOUS", "More than one editable field matched; provide a more specific accessible label.");
        AccessibilityNodeInfo field = fields.get(0);
        if (!field.isEditable() || field.isPassword()) return AndroidCommandExecutor.failure("TEXT_FIELD_NOT_FOUND", "No matching ordinary editable text field was found.");
        Bundle bundle = new Bundle();
        bundle.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text);
        if (!field.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, bundle)) {
            return AndroidCommandExecutor.failure("TYPE_TEXT_FAILED", "Android did not accept text entry in that field.");
        }
        field.refresh();
        CharSequence entered = field.getText();
        if (entered == null || !text.contentEquals(entered)) {
            return AndroidCommandExecutor.failure("TYPE_TEXT_UNVERIFIED", "Android accepted text entry, but the resulting field value could not be verified.");
        }
        boolean wantSubmit = args.optBoolean("submit", false);
        boolean submitted = false;
        if (wantSubmit && Build.VERSION.SDK_INT >= 30) {
            submitted = field.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.getId());
        }
        JSONObject data = new JSONObject();
        try {
            data.put("target", target);
            data.put("textEntered", true);
            if (wantSubmit) data.put("submitted", submitted);
        } catch (Exception ignored) {
            return AndroidCommandExecutor.failure("RESULT_FORMAT_FAILED", "Android could not format the text entry result.");
        }
        boolean verified = !wantSubmit;
        String verification = wantSubmit
                ? (submitted
                        ? "The field contained the requested text and accepted IME submit; screen update is pending verification."
                        : "The field contained the requested text, but IME submit was not accepted.")
                : "The field contained the requested text after ACTION_SET_TEXT; the value is not returned or logged.";
        return AndroidCommandExecutor.success(data, verification, verified);
    }

    private JSONObject swipe(JSONObject args) {
        String direction = args.optString("direction", "").trim();
        String distance = args.optString("distance", "medium").trim();
        if (!("up".equals(direction) || "down".equals(direction) || "left".equals(direction) || "right".equals(direction))) {
            return AndroidCommandExecutor.failure("INVALID_SWIPE", "Use up, down, left, or right.");
        }
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return AndroidCommandExecutor.failure("NO_ACTIVE_WINDOW", "No accessible Android app window is available.");
        String beforeFp = computeWindowFingerprint(root);

        DisplayMetrics dm = new DisplayMetrics();
        WindowManager wm = (WindowManager) getSystemService(WINDOW_SERVICE);
        if (wm != null && wm.getDefaultDisplay() != null) wm.getDefaultDisplay().getRealMetrics(dm);
        int w = Math.max(400, dm.widthPixels);
        int h = Math.max(800, dm.heightPixels);
        float factor = "short".equals(distance) ? 0.20f : ("long".equals(distance) ? 0.55f : 0.38f);
        float cx = w * 0.5f;
        float cy = h * 0.5f;
        float dx = 0f, dy = 0f;
        if ("up".equals(direction)) dy = -h * factor;
        else if ("down".equals(direction)) dy = h * factor;
        else if ("left".equals(direction)) dx = -w * factor;
        else dx = w * factor;

        Path path = new Path();
        path.moveTo(cx - dx * 0.5f, cy - dy * 0.5f);
        path.lineTo(cx + dx * 0.5f, cy + dy * 0.5f);
        GestureDescription gesture = new GestureDescription.Builder()
                .addStroke(new GestureDescription.StrokeDescription(path, 0L, 260L))
                .build();
        CountDownLatch latch = new CountDownLatch(1);
        final boolean[] completed = {false};
        if (gestureThread == null) {
            gestureThread = new HandlerThread("ev-gesture");
            gestureThread.start();
        }
        boolean dispatched = dispatchGesture(gesture, new GestureResultCallback() {
            @Override public void onCompleted(GestureDescription gestureDescription) {
                completed[0] = true;
                latch.countDown();
            }
            @Override public void onCancelled(GestureDescription gestureDescription) {
                latch.countDown();
            }
        }, new Handler(gestureThread.getLooper()));
        if (!dispatched) {
            return AndroidCommandExecutor.failure("SWIPE_FAILED", "Android did not accept the swipe gesture.");
        }
        try { latch.await(800L, TimeUnit.MILLISECONDS); } catch (InterruptedException ignored) { Thread.currentThread().interrupt(); }
        AccessibilityNodeInfo afterRoot = getRootInActiveWindow();
        JSONObject post = afterRoot != null ? buildSnapshotSummary(afterRoot) : null;
        boolean changed = afterRoot != null && !computeWindowFingerprint(afterRoot).equals(beforeFp);
        JSONObject data = new JSONObject();
        try {
            data.put("direction", direction);
            data.put("distance", distance);
            data.put("gestureCompleted", completed[0]);
            data.put("viewportChanged", changed);
            if (post != null) data.put("postObservation", post);
        } catch (Exception ignored) { }
        return AndroidCommandExecutor.success(data,
                changed ? "Swipe gesture completed and screen content updated."
                        : "Swipe gesture was dispatched; screen transition was not verified.",
                changed);
    }

    private JSONObject scroll(JSONObject args) {
        String direction = args.optString("direction", "");
        String target = args.optString("target", "").trim();
        if (!("up".equals(direction) || "down".equals(direction) || "left".equals(direction) || "right".equals(direction)) || target.length() > 120) {
            return AndroidCommandExecutor.failure("INVALID_SCROLL", "Use up, down, left, or right and an optional accessible container.");
        }
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return AndroidCommandExecutor.failure("NO_ACTIVE_WINDOW", "No accessible Android app window is available.");
        AccessibilityNodeInfo scrollable = findScrollable(root, target);
        if (scrollable == null) return AndroidCommandExecutor.failure("SCROLL_CONTAINER_NOT_FOUND", "No matching accessible scroll container was found.");
        int action;
        if ("up".equals(direction)) action = AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD;
        else if ("down".equals(direction)) action = AccessibilityNodeInfo.ACTION_SCROLL_FORWARD;
        else if ("left".equals(direction)) action = AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_LEFT.getId();
        else action = AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_RIGHT.getId();
        String beforeFp = computeWindowFingerprint(root);
        if (!scrollable.performAction(action)) return AndroidCommandExecutor.failure("SCROLL_FAILED", "Android did not accept the scroll action.");
        AccessibilityNodeInfo afterRoot = getRootInActiveWindow();
        JSONObject post = afterRoot != null ? buildSnapshotSummary(afterRoot) : null;
        boolean viewportChanged = afterRoot != null && !computeWindowFingerprint(afterRoot).equals(beforeFp);
        JSONObject data = new JSONObject();
        try {
            data.put("direction", direction);
            data.put("actionInitiated", true);
            data.put("viewportChanged", viewportChanged);
            if (post != null) data.put("postObservation", post);
        } catch (Exception ignored) {
            return AndroidCommandExecutor.failure("RESULT_FORMAT_FAILED", "Android could not format the scroll result.");
        }
        return AndroidCommandExecutor.success(data,
                viewportChanged ? "Scroll completed and viewport content updated."
                        : "The accessible scroll container accepted the requested scroll action; the resulting viewport was not verified.",
                viewportChanged);
    }

    private JSONObject getVisibleState() {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return AndroidCommandExecutor.failure("NO_ACTIVE_WINDOW", "No accessible Android app window is available.");
        JSONArray labels = new JSONArray();
        JSONArray editableFields = new JSONArray();
        JSONArray elements = new JSONArray();
        lastElements.clear();
        ArrayDeque<AccessibilityNodeInfo> pending = new ArrayDeque<>();
        pending.add(root);
        int visited = 0;
        while (!pending.isEmpty() && visited++ < 250 && (labels.length() < 35 || editableFields.length() < 20 || elements.length() < MAX_ELEMENTS)) {
            AccessibilityNodeInfo node = pending.removeFirst();
            if (node == null || !node.isVisibleToUser()) continue;
            if (node.isEditable() && !node.isPassword()) {
                addSafeEditableField(editableFields, node);
            } else if (!node.isPassword()) {
                addSafeLabel(labels, node.getText());
                addSafeLabel(labels, node.getContentDescription());
            }
            if (!node.isPassword() && elements.length() < MAX_ELEMENTS) {
                addSafeElementRef(elements, lastElements, node);
            }
            for (int i = 0; i < node.getChildCount() && pending.size() < 250; i++) {
                AccessibilityNodeInfo child = node.getChild(i);
                if (child != null) pending.addLast(child);
            }
        }
        JSONObject summary = buildSnapshotSummary(root, true);
        JSONObject data = new JSONObject();
        try {
            CharSequence packageName = root.getPackageName();
            data.put("snapshotId", summary.optString("snapshotId"));
            data.put("observedAt", summary.optString("observedAt"));
            data.put("packageName", packageName == null ? "" : packageName.toString());
            data.put("visibleLabels", labels);
            data.put("editableFields", editableFields);
            data.put("elements", elements);
            JSONArray windowSummaries = summarizeWindows(root);
            data.put("windowSummaries", windowSummaries);
            data.put("splitScreenDetected", detectSplitScreen(windowSummaries));
            data.put("editableValuesIncluded", false);
        } catch (Exception ignored) {
            return AndroidCommandExecutor.failure("RESULT_FORMAT_FAILED", "Android could not format the visible interface state.");
        }
        return AndroidCommandExecutor.success(data, "Read visible accessible labels with fresh snapshotId on explicit request; editable values were excluded.");
    }

    /**
     * Reads a bounded summary of visible app windows on an explicit request. This gives EV
     * awareness of split-screen and floating app windows without subscribing to UI events.
     * Editable values, password nodes, and sensitive labels are never returned.
     */
    private JSONArray summarizeWindows(AccessibilityNodeInfo activeRoot) {
        JSONArray summaries = new JSONArray();
        List<AccessibilityWindowInfo> windows;
        try {
            windows = getWindows();
        } catch (RuntimeException unavailable) {
            windows = java.util.Collections.emptyList();
        }
        int included = 0;
        for (AccessibilityWindowInfo window : windows) {
            if (window == null || included >= 8) continue;
            AccessibilityNodeInfo root = null;
            try { root = window.getRoot(); } catch (RuntimeException ignored) { }
            if (root == null || root.getPackageName() == null) continue;
            String pkg = root.getPackageName().toString();
            if (pkg.isEmpty() || getPackageName().equals(pkg)) continue;
            Rect bounds = new Rect();
            try { window.getBoundsInScreen(bounds); } catch (RuntimeException ignored) { }
            JSONArray labels = new JSONArray();
            int controls = 0;
            ArrayDeque<AccessibilityNodeInfo> pending = new ArrayDeque<>();
            pending.add(root);
            int visited = 0;
            while (!pending.isEmpty() && visited++ < 100 && labels.length() < 20) {
                AccessibilityNodeInfo node = pending.removeFirst();
                if (node == null || !node.isVisibleToUser() || node.isPassword()) continue;
                if (node.isEditable()) {
                    // Report only the field's safe hint/description, never its entered value.
                    addSafeLabel(labels, node.getHintText());
                    addSafeLabel(labels, node.getContentDescription());
                } else {
                    addSafeLabel(labels, node.getText());
                    addSafeLabel(labels, node.getContentDescription());
                }
                if (node.isClickable() || node.isScrollable() || node.isEditable()) controls++;
                for (int i = 0; i < node.getChildCount() && pending.size() < 100; i++) {
                    AccessibilityNodeInfo child = node.getChild(i);
                    if (child != null) pending.addLast(child);
                }
            }
            JSONObject item = new JSONObject();
            try {
                item.put("windowId", window.getId());
                item.put("windowType", window.getType());
                item.put("active", window.isActive());
                item.put("focused", window.isFocused());
                item.put("packageName", pkg);
                item.put("bounds", new JSONObject().put("left", bounds.left).put("top", bounds.top)
                        .put("right", bounds.right).put("bottom", bounds.bottom));
                item.put("visibleLabels", labels);
                item.put("interactiveControlCount", controls);
                summaries.put(item);
                included++;
            } catch (JSONException ignored) { }
        }
        // Some Android builds omit the active root from getWindows(); retain a minimal fallback.
        boolean activeIncluded = false;
        String activePackage = activeRoot == null || activeRoot.getPackageName() == null
                ? "" : activeRoot.getPackageName().toString();
        for (int i = 0; i < summaries.length(); i++) {
            JSONObject existing = summaries.optJSONObject(i);
            if (existing != null && activePackage.equals(existing.optString("packageName"))) {
                activeIncluded = true;
                break;
            }
        }
        if (!activeIncluded && !activePackage.isEmpty()) {
            JSONObject item = new JSONObject();
            try {
                item.put("windowId", -1);
                item.put("windowType", AccessibilityWindowInfo.TYPE_APPLICATION);
                item.put("active", true);
                item.put("focused", true);
                item.put("packageName", activeRoot.getPackageName().toString());
                item.put("visibleLabels", new JSONArray());
                item.put("interactiveControlCount", 0);
                summaries.put(item);
            } catch (JSONException ignored) { }
        }
        return summaries;
    }

    private static boolean detectSplitScreen(JSONArray windows) {
        java.util.HashSet<String> appPackages = new java.util.HashSet<>();
        for (int i = 0; i < windows.length(); i++) {
            JSONObject item = windows.optJSONObject(i);
            if (item == null || item.optInt("windowType", -1) != AccessibilityWindowInfo.TYPE_APPLICATION) continue;
            String pkg = item.optString("packageName", "");
            if (!pkg.isEmpty()) appPackages.add(pkg);
        }
        return appPackages.size() > 1;
    }

    private JSONObject buildSnapshotSummary(AccessibilityNodeInfo root) {
        return buildSnapshotSummary(root, false);
    }

    private JSONObject buildSnapshotSummary(AccessibilityNodeInfo root, boolean preserveElementRefs) {
        if (!preserveElementRefs) lastElements.clear();
        String snapshotId = "snap-" + UUID.randomUUID().toString();
        String pkg = root.getPackageName() == null ? "" : root.getPackageName().toString();
        lastSnapshotId = snapshotId;
        lastSnapshotPackage = pkg;
        lastSnapshotFingerprint = currentFingerprint();
        lastSnapshotElapsedMs = SystemClock.elapsedRealtime();
        JSONObject summary = new JSONObject();
        try {
            summary.put("snapshotId", snapshotId);
            summary.put("packageName", pkg);
            summary.put("observedAt", java.time.Instant.now().toString());
        } catch (Exception ignored) { }
        return summary;
    }

    private static String computeWindowFingerprint(AccessibilityNodeInfo root) {
        StringBuilder sb = new StringBuilder();
        ArrayDeque<AccessibilityNodeInfo> pending = new ArrayDeque<>();
        pending.add(root);
        int count = 0;
        while (!pending.isEmpty() && count++ < 40) {
            AccessibilityNodeInfo node = pending.removeFirst();
            if (node == null || !node.isVisibleToUser()) continue;
            if (!node.isPassword() && !node.isEditable()) {
                CharSequence t = node.getText();
                CharSequence d = node.getContentDescription();
                if (t != null && !SENSITIVE_CONTENT.matcher(t).find()) sb.append(t).append('|');
                if (d != null && !SENSITIVE_CONTENT.matcher(d).find()) sb.append(d).append('|');
            }
            Rect bounds = new Rect();
            node.getBoundsInScreen(bounds);
            sb.append(node.getClassName()).append(':').append(bounds.left).append(',')
                    .append(bounds.top).append(',').append(bounds.right).append(',').append(bounds.bottom)
                    .append(':').append(node.isClickable()).append(':').append(node.isScrollable())
                    .append(':').append(node.isChecked()).append(':').append(node.isSelected()).append('|');
            for (int i = 0; i < node.getChildCount() && pending.size() < 40; i++) {
                AccessibilityNodeInfo c = node.getChild(i);
                if (c != null) pending.addLast(c);
            }
        }
        return Integer.toHexString(sb.toString().hashCode());
    }

    private static String resolveElementLabel(AccessibilityNodeInfo node) {
        String label = node.isEditable()
                ? safeFieldLabel(node.getHintText())
                : safeFieldLabel(node.getText() != null ? node.getText() : node.getContentDescription());
        if (label.isEmpty()) label = safeFieldLabel(node.getContentDescription());
        boolean control = node.isClickable() || node.isLongClickable() || node.isEditable() || node.isCheckable();
        if (label.isEmpty() && control) label = safeFieldLabel(innerControlText(node));
        return label;
    }

    private static void addSafeElementRef(JSONArray elements, Map<String, ElementSnapshot> store, AccessibilityNodeInfo node) {
        String label = resolveElementLabel(node);
        String resourceId = safeFieldLabel(node.getViewIdResourceName());
        if (label.isEmpty() && resourceId.isEmpty()) return;
        if (elements.length() >= MAX_ELEMENTS) return;

        android.graphics.Rect bounds = new android.graphics.Rect();
        node.getBoundsInScreen(bounds);
        String refId = "el_" + elements.length();
        String cls = node.getClassName() == null ? "" : node.getClassName().toString();
        String role = semanticRole(cls, node);
        store.put(refId, new ElementSnapshot(refId, label, role, resourceId, bounds));
        JSONObject item = new JSONObject();
        try {
            item.put("refId", refId);
            item.put("label", label);
            item.put("role", role);
            if (!resourceId.isEmpty()) item.put("resourceId", resourceId);
            item.put("clickable", node.isClickable());
            item.put("longClickable", node.isLongClickable());
            item.put("editable", node.isEditable());
            item.put("checkable", node.isCheckable());
            item.put("scrollable", node.isScrollable());
            item.put("focused", node.isFocused());
            if (node.isCheckable()) item.put("checked", node.isChecked());
            JSONObject rect = new JSONObject();
            rect.put("left", bounds.left);
            rect.put("top", bounds.top);
            rect.put("right", bounds.right);
            rect.put("bottom", bounds.bottom);
            item.put("bounds", rect);
            elements.put(item);
        } catch (Exception ignored) { }
    }

    /** Semantic roles make screen descriptions easier for EV to reason about. */
    private static String semanticRole(String className, AccessibilityNodeInfo node) {
        String cls = className == null ? "" : className.substring(className.lastIndexOf('.') + 1);
        if (node.isEditable() || cls.contains("EditText")) return "field";
        if (node.isCheckable() && cls.contains("Switch")) return "switch";
        if (node.isCheckable() && cls.contains("CheckBox")) return "checkbox";
        if (node.isCheckable() && cls.contains("Radio")) return "radio";
        if (node.isCheckable()) return "toggle";
        if (cls.contains("Menu")) return "menu";
        if (cls.contains("Tab")) return "tab";
        if (node.isClickable() || node.isLongClickable()) return "button";
        if (node.isScrollable() || cls.contains("RecyclerView") || cls.contains("ListView")) return "list";
        if (cls.contains("Image")) return "image";
        return "text";
    }

    /** Finds a short safe label inside an otherwise unlabeled interactive control. */
    private static String innerControlText(AccessibilityNodeInfo node) {
        LinkedHashSet<String> parts = new LinkedHashSet<>();
        ArrayDeque<AccessibilityNodeInfo> pending = new ArrayDeque<>();
        for (int i = 0; i < node.getChildCount(); i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (child != null) pending.addLast(child);
        }
        int visited = 0;
        while (!pending.isEmpty() && parts.size() < 5 && visited++ < 40) {
            AccessibilityNodeInfo child = pending.removeFirst();
            if (child == null || !child.isVisibleToUser() || child.isPassword()) continue;
            String label = safeFieldLabel(child.getText() != null ? child.getText() : child.getContentDescription());
            if (!label.isEmpty()) parts.add(label);
            for (int i = 0; i < child.getChildCount() && pending.size() < 40; i++) {
                AccessibilityNodeInfo nested = child.getChild(i);
                if (nested != null) pending.addLast(nested);
            }
        }
        return String.join(" · ", parts);
    }

    private static ArrayList<AccessibilityNodeInfo> findNodesBySnapshot(AccessibilityNodeInfo root, ElementSnapshot snap) {
        ArrayList<AccessibilityNodeInfo> out = new ArrayList<>();
        ArrayDeque<AccessibilityNodeInfo> pending = new ArrayDeque<>();
        pending.add(root);
        int visited = 0;
        Rect rect = new Rect();
        while (!pending.isEmpty() && visited++ < 250) {
            AccessibilityNodeInfo node = pending.removeFirst();
            if (node == null || !node.isVisibleToUser() || node.isPassword()) continue;
            node.getBoundsInScreen(rect);
            String label = resolveElementLabel(node);
            String cls = node.getClassName() == null ? "" : node.getClassName().toString();
            String role = semanticRole(cls, node);
            String resourceId = safeFieldLabel(node.getViewIdResourceName());
            int tolerance = Math.max(24, Math.max(rect.width(), rect.height()) / 4);
            boolean roleMatches = snap.role.isEmpty() || snap.role.equals(role);
            boolean resourceMatches = snap.resourceId.isEmpty() || snap.resourceId.equals(resourceId);
            boolean labelMatches = snap.label.isEmpty() || snap.label.equals(label);
            if (labelMatches && roleMatches && resourceMatches &&
                    Math.abs(rect.centerX() - snap.bounds.centerX()) <= tolerance &&
                    Math.abs(rect.centerY() - snap.bounds.centerY()) <= tolerance) {
                out.add(node);
            }
            for (int i = 0; i < node.getChildCount() && pending.size() < 250; i++) {
                AccessibilityNodeInfo child = node.getChild(i);
                if (child != null) pending.addLast(child);
            }
        }
        return out;
    }

    private static ArrayList<AccessibilityNodeInfo> findMatchingNodes(
            AccessibilityNodeInfo root, String target, String matchBy, boolean editableOnly, boolean exactMatch) {
        ArrayList<AccessibilityNodeInfo> matches = new ArrayList<>();
        ArrayDeque<AccessibilityNodeInfo> pending = new ArrayDeque<>();
        pending.add(root);
        String query = target.trim().replaceAll("\\s+", " ").toLowerCase(Locale.ROOT);
        int visited = 0;
        while (!pending.isEmpty() && visited++ < 250) {
            AccessibilityNodeInfo node = pending.removeFirst();
            if (node == null || !node.isVisibleToUser()) continue;
            if ((!editableOnly || node.isEditable()) && !node.isPassword()) {
                String label;
                if (node.isEditable()) {
                    label = text(node.getHintText()) + " " + text(node.getContentDescription());
                } else if ("text".equals(matchBy)) {
                    label = text(node.getText());
                } else if ("content_description".equals(matchBy)) {
                    label = text(node.getContentDescription());
                } else {
                    label = text(node.getHintText()) + " " + text(node.getContentDescription()) + " " + text(node.getText());
                }
                String normalizedLabel = label.trim().replaceAll("\\s+", " ").toLowerCase(Locale.ROOT);
                if (exactMatch ? normalizedLabel.equals(query) : normalizedLabel.contains(query)) matches.add(node);
            }
            for (int i = 0; i < node.getChildCount() && pending.size() < 250; i++) {
                AccessibilityNodeInfo child = node.getChild(i);
                if (child != null) pending.addLast(child);
            }
        }
        return matches;
    }

    private static AccessibilityNodeInfo findClickableAncestor(AccessibilityNodeInfo node, boolean longPress) {
        AccessibilityNodeInfo clickable = node;
        while (clickable != null && !(longPress ? clickable.isLongClickable() : clickable.isClickable())) {
            clickable = clickable.getParent();
        }
        return clickable;
    }

    private static AccessibilityNodeInfo findClickableAncestor(AccessibilityNodeInfo node) {
        return findClickableAncestor(node, false);
    }

    private static boolean isConsequentialLabel(String value) {
        return CONSEQUENTIAL_LABEL.matcher(value == null ? "" : value).find();
    }

    private static AccessibilityNodeInfo findScrollable(AccessibilityNodeInfo root, String target) {
        ArrayDeque<AccessibilityNodeInfo> pending = new ArrayDeque<>();
        pending.add(root);
        int visited = 0;
        while (!pending.isEmpty() && visited++ < 250) {
            AccessibilityNodeInfo node = pending.removeFirst();
            if (node == null || !node.isVisibleToUser()) continue;
            boolean labelMatches = target.isEmpty() || readNodeLabel(node).toLowerCase(Locale.ROOT).contains(target.toLowerCase(Locale.ROOT));
            if (node.isScrollable() && labelMatches) return node;
            for (int i = 0; i < node.getChildCount() && pending.size() < 250; i++) {
                AccessibilityNodeInfo child = node.getChild(i);
                if (child != null) pending.addLast(child);
            }
        }
        return null;
    }

    private static String readNodeLabel(AccessibilityNodeInfo node) {
        String nodeText = node.isEditable() || node.isPassword() ? "" : text(node.getText());
        return nodeText + " " + text(node.getContentDescription()) + " " + text(node.getHintText());
    }

    private static String text(CharSequence value) {
        return value == null ? "" : value.toString();
    }

    private static void addSafeLabel(JSONArray labels, CharSequence raw) {
        String label = raw == null ? "" : raw.toString().trim();
        if (label.isEmpty() || label.length() > 120 || SENSITIVE_CONTENT.matcher(label).find() || LONG_NUMBER.matcher(label).find()) return;
        labels.put(label);
    }

    private static void addSafeEditableField(JSONArray fields, AccessibilityNodeInfo node) {
        if (fields.length() >= 20 || node.isPassword()) return;
        String hint = safeFieldLabel(node.getHintText());
        if (hint.isEmpty()) hint = safeFieldLabel(node.getContentDescription());
        if (hint.isEmpty()) return;
        JSONObject field = new JSONObject();
        try {
            field.put("hint", hint);
            field.put("editable", true);
            fields.put(field);
        } catch (Exception ignored) {
            // A malformed optional field is omitted; no user-entered value is read.
        }
    }

    private static String safeFieldLabel(CharSequence raw) {
        String label = raw == null ? "" : raw.toString().trim();
        if (label.length() > 120 || SENSITIVE_CONTENT.matcher(label).find() || LONG_NUMBER.matcher(label).find()) return "";
        return label;
    }
}
