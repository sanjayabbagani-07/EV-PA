# EV-PA Phone Control Report

## Architecture Verified

EV preserves a single Android phone-control pipeline without duplicating accessibility services:

`AgentEngine (backend/agent/engine.mjs)` → `backend/agent/tools/android.mjs` → `DeviceControlClient.java` (validates UUID `commandId`, deduplicates via `completedCommands`, separates `controlExecutor`/`commandExecutor`, retries ACK) → `AndroidCommandExecutor.java` → `EVAccessibilityService.java` → `EVOverlay.java`.

## Supported Actions Verified in `AndroidCommandExecutor.java`

- `list_apps` (bounded `MAX_APPS = 150`)
- `open_app` (verifies foreground package via `verifyForegroundPackages`)
- `open_url`
- `go_back`
- `global_action` (does **not** hardcode `verified = true`; checks actual screen diff)
- `open_settings` (`wifi`, `bluetooth`, `display`, `sound`, etc.)
- `media_control` (checks `audio.isMusicActive()`)
- `adjust_volume`
- `capture_screen` (opt-in `ScreenCaptureService.java` with API 34 `FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION` and bitmap scaling)
- `tap_element`, `long_press_element`, `tap_point`
- `type_text`, `search_in_app` (refreshes editable nodes with `field.refresh()` before verification; guards sensitive targets with `isSensitiveTarget()`)
- `scroll`, `swipe`
- `get_visible_state` (on-demand only: `info.eventTypes = 0`, `FLAG_REPORT_VIEW_IDS`, unified `resolveElementLabel` + `findNodesBySnapshot`)

## Safety & Permission Controls

- **Exact 6 Android permissions preserved** in `AndroidManifest.xml`.
- **Owner long-press emergency stop** on `EVOverlay` (`KEY_STOPPED` survives service restarts).
- **RiskGate (`RiskGate.java`)** enforces risk checks including Telugu/Indic risky verbs (`RISKY_INDIC`, `UnicodeScript.TELUGU`).
- **Pre-dispatch fingerprint release** in `backend/agent/engine.mjs` prevents deadlocks on `STALE_SNAPSHOT`, `ACCESSIBILITY_REQUIRED`, or `ANDROID_DEVICE_OFFLINE`.
- **Overlay move-aside:** `EVOverlay.moveAsideFrom(x, y)` shifts the floating emblem off target tap coordinates before gesture dispatch.
- **No hidden surveillance:** `info.eventTypes = 0` ensures EV inspects screens only on explicit command.

## Limitations

Physical Android device verification of `open_app`, `tap_element`, `type_text`, `scroll`, and `ScreenCaptureService` could not be executed in this remote Linux VM (no connected phone/emulator). See `EV-Test-Report.md` for the physical-device acceptance procedure.
