package com.evassistant.mobile;

import android.content.Context;
import android.content.Intent;
import android.content.pm.ResolveInfo;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.SystemClock;
import android.provider.Settings;
import android.view.KeyEvent;

import org.json.JSONArray;
import org.json.JSONObject;

import java.net.URI;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

final class AndroidCommandExecutor {
    private static final int MAX_APPS = 150;
    private static final java.util.regex.Pattern SENSITIVE_TARGET = java.util.regex.Pattern.compile(
            "\\b(password|passcode|passwd|pin|otp|code|verification|one[- ]time|2fa|mfa|cvv|cvc|card number|payment|security code|ssn)\\b",
            java.util.regex.Pattern.CASE_INSENSITIVE);
    private static final java.util.regex.Pattern SENSITIVE_VALUE = java.util.regex.Pattern.compile(
            "^(?:\\d{4,8}|(?:\\d[ -]?){13,19})$");
    private static final java.util.regex.Pattern SEARCH_SUBMIT_TARGET = java.util.regex.Pattern.compile(
            "^(search|find|go|शोध|ढूँढ|వెతు|శోధ)$",
            java.util.regex.Pattern.CASE_INSENSITIVE);

    private AndroidCommandExecutor() {}

    private static String describe(String action, JSONObject args) {
        switch (action) {
            case "open_app": return "Opening " + args.optString("app_name");
            case "tap_element":
                return "ref_id".equals(args.optString("match_by")) ? "Tapping" : "Tapping " + args.optString("target");
            case "tap_point":
            case "long_press_element": return "Tapping";
            case "type_text": return "Typing";
            case "scroll":
            case "swipe": return "Scrolling";
            case "capture_screen":
            case "get_visible_state": return "";
            default: return "Working";
        }
    }

    private static JSONObject enrichOperationMeta(JSONObject result, JSONObject command) {
        if (result == null || command == null) return result;
        try {
            JSONObject data = result.optJSONObject("data");
            if (data == null) {
                data = new JSONObject();
                result.put("data", data);
            }
            String opId = command.optString("operationId", command.optString("id", ""));
            String taskId = command.optString("taskId", "");
            if (!opId.isEmpty() && !data.has("operationId")) data.put("operationId", opId);
            if (!taskId.isEmpty() && !data.has("taskId")) data.put("taskId", taskId);
            if (!data.has("executedAt")) data.put("executedAt", java.time.Instant.now().toString());
            if (!data.has("executionStatus")) {
                String execStatus = !result.optBoolean("ok")
                        ? "failed"
                        : (result.optBoolean("verified") ? "verified" : "unverified");
                data.put("executionStatus", execStatus);
            }
            if (!data.has("verificationStatus")) {
                JSONObject errObj = result.optJSONObject("error");
                String errCode = errObj == null ? "" : errObj.optString("code", "");
                String vStatus;
                if (result.optBoolean("ok")) {
                    if (result.optBoolean("partial", false) || data.optBoolean("partial", false)) {
                        vStatus = "PARTIAL";
                    } else if (result.optBoolean("verified")) {
                        vStatus = "VERIFIED";
                    } else {
                        vStatus = "UNVERIFIED";
                    }
                } else if ("USER_STOPPED".equals(errCode) || "SENSITIVE_TARGET".equals(errCode)
                        || "VOLUME_POLICY_BLOCKED".equals(errCode) || "ACCESSIBILITY_REQUIRED".equals(errCode)
                        || "BUSY".equals(errCode) || "UNSUPPORTED_SEARCH_SUBMIT".equals(errCode)) {
                    vStatus = "BLOCKED";
                } else if (errCode.endsWith("_UNVERIFIED")) {
                    vStatus = "UNVERIFIED";
                } else {
                    vStatus = "FAILED";
                }
                data.put("verificationStatus", vStatus);
            }
        } catch (Exception ignored) { }
        return result;
    }

    static JSONObject execute(Context context, JSONObject command) {
        return enrichOperationMeta(executeInternal(context, command), command);
    }

    private static JSONObject executeInternal(Context context, JSONObject command) {
        String action = command == null ? "" : command.optString("action", "");
        JSONObject args = command == null ? null : command.optJSONObject("arguments");
        if (args == null) return failure("INVALID_COMMAND", "The Android command arguments were invalid.");
        if (EVOverlay.isStopped(context)) {
            return failure("USER_STOPPED", "The owner stopped phone control. Long press the EV emblem to resume. Do not retry.");
        }
        if (EVOverlay.isConfirming()) return failure("BUSY", "EV is waiting for the owner to answer. Do not retry.");
        EVAccessibilityService.showWorking(describe(action, args));
        try {
            switch (action) {
                case "list_apps":
                    if (!hasOnlyKeys(args)) return failure("INVALID_ARGUMENTS", "Application listing does not accept arguments.");
                    return listApps(context);
                case "open_app":
                    if (!hasOnlyKeys(args, "app_name", "beside") || !args.has("app_name")) return failure("INVALID_ARGUMENTS", "Provide only an application name.");
                    return openApp(context, args.optString("app_name", ""), args.optBoolean("beside", false));
                case "open_url":
                    if (!hasOnlyKeys(args, "url") || !args.has("url")) return failure("INVALID_ARGUMENTS", "Provide only a URL.");
                    return openUrl(context, args.optString("url", ""));
                case "go_back":
                    if (!hasOnlyKeys(args, "expected_snapshot_id")) return failure("INVALID_ARGUMENTS", "Back navigation accepts only an optional snapshot id.");
                    return EVAccessibilityService.performAction("go_back", args);
                case "global_action":
                    if (!hasOnlyKeys(args, "action", "expected_snapshot_id") || !args.has("action")) return failure("INVALID_ARGUMENTS", "Provide a supported Android global navigation action.");
                    return EVAccessibilityService.performAction("global_action", args);
                case "open_settings":
                    if (!hasOnlyKeys(args, "panel") || !args.has("panel")) return failure("INVALID_ARGUMENTS", "Provide a supported settings panel.");
                    return openSettings(context, args.optString("panel", "general"));
                case "media_control":
                    if (!hasOnlyKeys(args, "command") || !args.has("command")) return failure("INVALID_ARGUMENTS", "Provide a supported media playback command.");
                    return mediaControl(context, args.optString("command", ""));
                case "adjust_volume":
                    if (!hasOnlyKeys(args, "stream", "action") || !args.has("stream") || !args.has("action")) return failure("INVALID_ARGUMENTS", "Provide stream and volume action.");
                    return adjustVolume(context, args.optString("stream", "media"), args.optString("action", ""));
                case "capture_screen":
                    if (!hasOnlyKeys(args)) return failure("INVALID_ARGUMENTS", "Screen capture does not accept arguments.");
                    return ScreenCaptureService.captureSnapshotWithScreen(context);
                case "tap_element":
                    if (!hasOnlyKeys(args, "target", "match_by", "expected_snapshot_id", "gate") || !args.has("target") || !args.has("match_by")) return failure("INVALID_ARGUMENTS", "Provide an accessible target and match type.");
                    return EVAccessibilityService.performAction("tap_element", args);
                case "long_press_element":
                    if (!hasOnlyKeys(args, "target", "match_by", "expected_snapshot_id", "gate") || !args.has("target") || !args.has("match_by")) return failure("INVALID_ARGUMENTS", "Provide an accessible target and match type.");
                    return EVAccessibilityService.performAction("long_press_element", args);
                case "type_text":
                    if (!hasOnlyKeys(args, "target", "text", "submit", "expected_snapshot_id") || !args.has("target") || !args.has("text")) return failure("INVALID_ARGUMENTS", "Provide an ordinary text field target and text.");
                    if (args.optString("target").length() > 120 || args.optString("text").isEmpty() || args.optString("text").length() > 500) {
                        return failure("INVALID_ARGUMENTS", "The text target or value is outside the allowed length.");
                    }
                    if (isSensitiveTarget(args.optString("target")) || isSensitiveTarget(args.optString("text")) || SENSITIVE_VALUE.matcher(args.optString("text").trim()).matches()) {
                        return failure("SENSITIVE_TARGET", "EV will not enter passwords, verification codes, payment data, or other sensitive values.");
                    }
                    return EVAccessibilityService.performAction("type_text", args);
                case "tap_point":
                    if (!hasOnlyKeys(args, "x", "y", "expected_snapshot_id", "gate") || !args.has("x") || !args.has("y")) return failure("INVALID_ARGUMENTS", "Provide x and y from 0 to 1000.");
                    return EVAccessibilityService.performAction("tap_point", args);
                case "scroll":
                    if (!hasOnlyKeys(args, "direction", "target", "expected_snapshot_id") || !args.has("direction")) return failure("INVALID_ARGUMENTS", "Provide a scroll direction and optional container.");
                    return EVAccessibilityService.performAction("scroll", args);
                case "swipe":
                    if (!hasOnlyKeys(args, "direction", "distance", "expected_snapshot_id") || !args.has("direction")) return failure("INVALID_ARGUMENTS", "Provide a swipe direction.");
                    return EVAccessibilityService.performAction("swipe", args);
                case "get_visible_state":
                    if (!hasOnlyKeys(args, "include_screenshot")) return failure("INVALID_ARGUMENTS", "Visible state inspection accepts only optional include_screenshot.");
                    if (args.optBoolean("include_screenshot", false) && ScreenCaptureService.isActive()) {
                        return ScreenCaptureService.captureSnapshotWithScreen(context);
                    }
                    return EVAccessibilityService.performAction("get_visible_state", args);
                case "search_in_app":
                    if (!hasOnlyKeys(args, "field_target", "query", "submit_target", "submit_match_by", "expected_snapshot_id") ||
                            !args.has("field_target") || !args.has("query") ||
                            !args.has("submit_target") || !args.has("submit_match_by")) {
                        return failure("INVALID_ARGUMENTS", "Provide a search field, query, and accessible submit control.");
                    }
                    if (args.optString("field_target").length() > 120 || args.optString("query").isEmpty() ||
                            args.optString("query").length() > 200 || args.optString("submit_target").length() > 120) {
                        return failure("INVALID_ARGUMENTS", "The search field, query, or submit target is outside the allowed length.");
                    }
                    if (isSensitiveTarget(args.optString("field_target")) ||
                            isSensitiveTarget(args.optString("query")) ||
                            SENSITIVE_VALUE.matcher(args.optString("query").trim()).matches()) {
                        return failure("SENSITIVE_TARGET", "EV will not submit passwords, verification codes, payment data, or other sensitive values.");
                    }
                    if (!SEARCH_SUBMIT_TARGET.matcher(args.optString("submit_target").trim()).matches()) {
                        return failure("UNSUPPORTED_SEARCH_SUBMIT", "The submit control must be clearly labelled Search, Find, or Go.");
                    }
                    return EVAccessibilityService.performAction("search_in_app", args);
                default:
                    return failure("UNSUPPORTED_ACTION", "This Android action is not supported.");
            }
        } catch (Exception error) {
            return failure("ANDROID_ACTION_FAILED", "Android could not complete the requested action.");
        } finally {
            EVAccessibilityService.showWorking(null);
        }
    }

    static boolean appDiscoveryAvailable(Context context) {
        return context.getPackageManager() != null;
    }

    private static JSONObject listApps(Context context) {
        Map<String, String> apps = launchableApps(context);
        JSONArray items = new JSONArray();
        int count = 0;
        for (Map.Entry<String, String> entry : apps.entrySet()) {
            if (count++ >= MAX_APPS) break;
            JSONObject item = new JSONObject();
            try {
                item.put("name", entry.getValue());
                item.put("packageName", entry.getKey());
                items.put(item);
            } catch (Exception ignored) {
                return failure("APP_DISCOVERY_FAILED", "Android returned an invalid application entry.");
            }
        }
        JSONObject data = new JSONObject();
        try {
            data.put("apps", items);
            data.put("truncated", apps.size() > MAX_APPS);
            data.put("count", items.length());
        } catch (Exception error) {
            return failure("APP_DISCOVERY_FAILED", "Could not format the Android application list.");
        }
        return success(data, "Queried launchable application labels and package identifiers.");
    }

    private static JSONObject openApp(Context context, String requested, boolean beside) {
        String query = requested.trim();
        if (query.isEmpty() || query.length() > 100) return failure("INVALID_APP_NAME", "Provide a valid installed application name or package id.");
        Map<String, String> apps = launchableApps(context);
        List<String> exact = new ArrayList<>();
        for (Map.Entry<String, String> entry : apps.entrySet()) {
            if (entry.getKey().equalsIgnoreCase(query) || entry.getValue().equalsIgnoreCase(query)) exact.add(entry.getKey());
        }
        List<String> matches = exact;
        if (matches.isEmpty()) {
            matches = new ArrayList<>();
            String lower = query.toLowerCase(Locale.ROOT);
            for (Map.Entry<String, String> entry : apps.entrySet()) {
                if (entry.getKey().toLowerCase(Locale.ROOT).contains(lower) ||
                        entry.getValue().toLowerCase(Locale.ROOT).contains(lower)) matches.add(entry.getKey());
            }
        }
        if (matches.isEmpty()) return failure("APP_NOT_FOUND", "No launchable installed app matched that name.");
        if (matches.size() > 1) {
            JSONObject data = new JSONObject();
            JSONArray candidates = new JSONArray();
            for (String packageName : matches.subList(0, Math.min(matches.size(), 10))) {
                JSONObject candidate = new JSONObject();
                try {
                    candidate.put("name", apps.get(packageName));
                    candidate.put("packageName", packageName);
                    candidates.put(candidate);
                } catch (Exception ignored) {
                    return failure("APP_LOOKUP_FAILED", "Android could not format the matching applications.");
                }
            }
            try { data.put("candidates", candidates); }
            catch (Exception error) { return failure("APP_LOOKUP_FAILED", "Android could not format the matching applications."); }
            return failure("APP_AMBIGUOUS", "More than one installed app matched; specify its exact name or package id.", data);
        }

        String packageName = matches.get(0);
        Intent launch = context.getPackageManager().getLaunchIntentForPackage(packageName);
        if (launch == null || launch.resolveActivity(context.getPackageManager()) == null) {
            return failure("APP_UNAVAILABLE", "Android could not resolve a launch activity for that application.");
        }
        if (beside) launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_LAUNCH_ADJACENT);
        try {
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(launch);
        } catch (Exception error) {
            return failure("APP_LAUNCH_FAILED", "Android refused to start that application.");
        }
        JSONObject observedForeground = EVAccessibilityService.verifyForegroundPackage(packageName, 2_500L);
        JSONObject data = new JSONObject();
        try {
            data.put("app", apps.get(packageName));
            data.put("packageName", packageName);
            data.put("launchInitiated", true);
            data.put("observedForeground", observedForeground != null);
            if (observedForeground != null) {
                data.put("snapshotId", observedForeground.optString("snapshotId"));
                data.put("observedAt", observedForeground.optString("observedAt"));
            }
        } catch (Exception error) {
            return failure("APP_LAUNCH_FAILED", "Android started the app but could not format its result.");
        }
        return observedForeground != null
                ? success(data, "Launched " + apps.get(packageName) + " and verified it reached the foreground.", true)
                : success(data, "Android accepted the resolved application launch intent; destination screen readiness was not verified.", false);
    }

    private static JSONObject openSettings(Context context, String panel) {
        Intent intent;
        switch (panel) {
            case "wifi":
                intent = Build.VERSION.SDK_INT >= 29
                        ? new Intent(Settings.Panel.ACTION_WIFI)
                        : new Intent(Settings.ACTION_WIFI_SETTINGS);
                break;
            case "bluetooth":
                intent = new Intent(Settings.ACTION_BLUETOOTH_SETTINGS);
                break;
            case "display":
                intent = new Intent(Settings.ACTION_DISPLAY_SETTINGS);
                break;
            case "sound":
                intent = Build.VERSION.SDK_INT >= 29
                        ? new Intent(Settings.Panel.ACTION_VOLUME)
                        : new Intent(Settings.ACTION_SOUND_SETTINGS);
                break;
            case "battery":
                intent = new Intent(Settings.ACTION_BATTERY_SAVER_SETTINGS);
                break;
            case "accessibility":
                intent = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
                break;
            case "notifications":
                intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                        .putExtra(Settings.EXTRA_APP_PACKAGE, context.getPackageName());
                break;
            case "apps":
                intent = new Intent(Settings.ACTION_APPLICATION_SETTINGS);
                break;
            case "location":
                intent = new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS);
                break;
            case "general":
                intent = new Intent(Settings.ACTION_SETTINGS);
                break;
            default:
                return failure("UNSUPPORTED_SETTINGS_PANEL", "Provide a supported Android settings panel.");
        }
        if (intent.resolveActivity(context.getPackageManager()) == null) {
            intent = new Intent(Settings.ACTION_SETTINGS);
        }
        try {
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(intent);
            JSONObject observedForeground = EVAccessibilityService.verifyForegroundPackages(
                    new String[]{"com.android.settings", "com.android.systemui"}, 1_500L);
            JSONObject data = new JSONObject();
            data.put("panel", panel);
            data.put("launchInitiated", true);
            data.put("observedForeground", observedForeground != null);
            if (observedForeground != null) {
                data.put("snapshotId", observedForeground.optString("snapshotId"));
                data.put("packageName", observedForeground.optString("packageName"));
            }
            return observedForeground != null
                    ? success(data, "Opened Android " + panel + " settings panel and verified it reached the foreground.", true)
                    : success(data, "Android accepted the " + panel + " settings intent; foreground display was not verified.", false);
        } catch (Exception error) {
            return failure("SETTINGS_LAUNCH_FAILED", "Android could not open that settings screen.");
        }
    }

    private static JSONObject mediaControl(Context context, String command) {
        AudioManager audio = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
        if (audio == null) return failure("AUDIO_UNAVAILABLE", "Android audio service is unavailable.");
        int keyCode;
        switch (command) {
            case "play_pause": keyCode = KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE; break;
            case "play": keyCode = KeyEvent.KEYCODE_MEDIA_PLAY; break;
            case "pause": keyCode = KeyEvent.KEYCODE_MEDIA_PAUSE; break;
            case "next": keyCode = KeyEvent.KEYCODE_MEDIA_NEXT; break;
            case "previous": keyCode = KeyEvent.KEYCODE_MEDIA_PREVIOUS; break;
            case "stop": keyCode = KeyEvent.KEYCODE_MEDIA_STOP; break;
            default:
                return failure("UNSUPPORTED_MEDIA_COMMAND", "Use play_pause, play, pause, next, previous, or stop.");
        }
        try {
            boolean wasActive = audio.isMusicActive();
            long eventTime = SystemClock.uptimeMillis();
            audio.dispatchMediaKeyEvent(new KeyEvent(eventTime, eventTime, KeyEvent.ACTION_DOWN, keyCode, 0));
            audio.dispatchMediaKeyEvent(new KeyEvent(eventTime, eventTime, KeyEvent.ACTION_UP, keyCode, 0));
            try { Thread.sleep(200L); } catch (InterruptedException interrupted) { Thread.currentThread().interrupt(); }
            boolean musicActive = audio.isMusicActive();
            boolean verified;
            if ("play".equals(command)) verified = musicActive;
            else if ("pause".equals(command) || "stop".equals(command)) verified = !musicActive;
            else if ("play_pause".equals(command)) verified = musicActive != wasActive;
            else verified = false;
            JSONObject data = new JSONObject();
            data.put("command", command);
            data.put("wasMusicActive", wasActive);
            data.put("musicActive", musicActive);
            String verification = verified
                    ? "Dispatched Android media control (" + command + ") and verified playback state (" + (musicActive ? "active" : "inactive") + ")."
                    : "Dispatched Android media control (" + command + "); playback state change was not independently verified.";
            return success(data, verification, verified);
        } catch (Exception error) {
            return failure("MEDIA_CONTROL_FAILED", "Android could not dispatch the media playback command.");
        }
    }

    private static JSONObject adjustVolume(Context context, String streamName, String actionName) {
        AudioManager audio = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
        if (audio == null) return failure("AUDIO_UNAVAILABLE", "Android audio service is unavailable.");
        int streamType;
        switch (streamName) {
            case "media": streamType = AudioManager.STREAM_MUSIC; break;
            case "ring": streamType = AudioManager.STREAM_RING; break;
            case "alarm": streamType = AudioManager.STREAM_ALARM; break;
            case "notification": streamType = AudioManager.STREAM_NOTIFICATION; break;
            default:
                return failure("UNSUPPORTED_STREAM", "Use media, ring, alarm, or notification stream.");
        }
        int direction;
        switch (actionName) {
            case "up": direction = AudioManager.ADJUST_RAISE; break;
            case "down": direction = AudioManager.ADJUST_LOWER; break;
            case "mute": direction = AudioManager.ADJUST_MUTE; break;
            case "unmute": direction = AudioManager.ADJUST_UNMUTE; break;
            default:
                return failure("UNSUPPORTED_VOLUME_ACTION", "Use up, down, mute, or unmute.");
        }
        try {
            audio.adjustStreamVolume(streamType, direction, AudioManager.FLAG_SHOW_UI);
            int current = audio.getStreamVolume(streamType);
            int max = audio.getStreamMaxVolume(streamType);
            JSONObject data = new JSONObject();
            data.put("stream", streamName);
            data.put("action", actionName);
            data.put("volume", current);
            data.put("maxVolume", max);
            return success(data, "Adjusted " + streamName + " volume (" + current + "/" + max + ").", true);
        } catch (SecurityException dnd) {
            return failure("VOLUME_POLICY_BLOCKED", "Android Do Not Disturb policy prevented changing that audio stream.");
        } catch (Exception error) {
            return failure("VOLUME_FAILED", "Android could not adjust the requested volume stream.");
        }
    }

    private static JSONObject openUrl(Context context, String value) {
        try {
            URI parsed = new URI(value.trim());
            String scheme = parsed.getScheme();
            if (scheme == null || !scheme.equalsIgnoreCase("https") ||
                    parsed.getHost() == null || parsed.getUserInfo() != null) {
                return failure("UNSUPPORTED_URL", "Only valid HTTPS URLs without embedded credentials are supported.");
            }
            Uri uri = Uri.parse(parsed.toASCIIString());
            Intent intent = new Intent(Intent.ACTION_VIEW, uri);
            if (intent.resolveActivity(context.getPackageManager()) == null) {
                return failure("NO_URL_HANDLER", "No installed Android application can open this URL.");
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(intent);
            JSONObject data = new JSONObject();
            data.put("url", uri.toString());
            data.put("launchInitiated", true);
            return success(data, "Android accepted the URL intent; page load was not independently verified.", false);
        } catch (java.net.URISyntaxException error) {
            return failure("UNSUPPORTED_URL", "The URL is malformed or unsupported.");
        } catch (Exception error) {
            return failure("URL_LAUNCH_FAILED", "Android could not open that URL.");
        }
    }

    private static Map<String, String> launchableApps(Context context) {
        Intent launcher = new Intent(Intent.ACTION_MAIN);
        launcher.addCategory(Intent.CATEGORY_LAUNCHER);
        List<ResolveInfo> resolved = context.getPackageManager().queryIntentActivities(launcher, 0);
        Map<String, String> apps = new LinkedHashMap<>();
        for (ResolveInfo item : resolved) {
            if (item.activityInfo == null || item.activityInfo.packageName == null) continue;
            String packageName = item.activityInfo.packageName;
            CharSequence label = item.loadLabel(context.getPackageManager());
            apps.put(packageName, label == null ? packageName : label.toString());
        }
        List<Map.Entry<String, String>> sorted = new ArrayList<>(apps.entrySet());
        sorted.sort((a, b) -> a.getValue().compareToIgnoreCase(b.getValue()));
        apps.clear();
        for (Map.Entry<String, String> entry : sorted) apps.put(entry.getKey(), entry.getValue());
        return apps;
    }

    private static boolean hasOnlyKeys(JSONObject object, String... allowed) {
        for (java.util.Iterator<String> keys = object.keys(); keys.hasNext();) {
            String key = keys.next();
            boolean accepted = false;
            for (String name : allowed) if (name.equals(key)) accepted = true;
            if (!accepted) return false;
        }
        return true;
    }

    static boolean isSensitiveTarget(String target) {
        return SENSITIVE_TARGET.matcher(target == null ? "" : target).find();
    }

    static JSONObject success(JSONObject data, String verification) {
        return success(data, verification, true);
    }

    static JSONObject success(JSONObject data, String verification, boolean verified) {
        JSONObject result = new JSONObject();
        try {
            result.put("ok", true);
            result.put("data", data == null ? JSONObject.NULL : data);
            result.put("verified", verified);
            result.put("verification", verification);
        } catch (Exception ignored) {
            return failure("RESULT_FORMAT_FAILED", "Android could not format the action result.");
        }
        return result;
    }

    static JSONObject failure(String code, String message) {
        return failure(code, message, null);
    }

    static JSONObject failure(String code, String message, JSONObject data) {
        JSONObject error = new JSONObject();
        JSONObject result = new JSONObject();
        try {
            error.put("code", code);
            error.put("message", message);
            result.put("ok", false);
            result.put("error", error);
            result.put("verified", false);
            if (data != null) result.put("data", data);
        } catch (Exception ignored) {
            return new JSONObject();
        }
        return result;
    }
}
