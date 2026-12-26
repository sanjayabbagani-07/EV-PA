# EV-PA UI Integration Report

## External UI Attachment Notice

The user prompt stated: *"I will attach the UI files/design separately."* Inspection confirmed `/home/antigravity/upload` does **not** exist in this workspace. No external UI attachment was present, so this rebuild integrated, repaired, and verified the existing EV-PA frontend UI inside `frontend/` (`index.html`, `script.js`, `ev-theme.js`, `ev-theme.css`, `professional-ui.css`, `overrides.css`).

## Root Cause: Why Local UI Changes Were Invisible in the Installed APK

`android/app/build.gradle.kts` defaults `EV_START_URL` to `https://ev-pa-frontend.vercel.app/`, and `MainActivity.java` loads `BuildConfig.EV_START_URL` directly into the `WebView`. As a result, local modifications to `frontend/` do not appear inside an installed APK until either:
1. Deployed to Vercel (production workflow), **or**
2. Bundled into the APK via a secure local asset strategy.

### Fix Implemented (Production Safe)

- Added opt-in Gradle flag `EV_USE_BUNDLED_FRONTEND` (default: **`false`**) in `android/app/build.gradle.kts`.
- When `-PEV_USE_BUNDLED_FRONTEND=true`, Gradle task `syncEvBundledFrontend` copies `../frontend/` (excluding dotfiles, `.map`, `.bak`, `.tmp`) into `build/generated/evFrontendAssets/ev-frontend` and registers it as a generated assets directory (keeping `src/main/assets` clean and avoiding duplicate repo copies).
- In `MainActivity.java`, `WebViewClient.shouldInterceptRequest()` serves files from `assets/ev-frontend/` strictly for `GET` requests matching `isTrustedPage(url)` with canonical path-traversal rejection (`..`, `\`, `\0`, leading `/`), proper MIME types, `Cache-Control: no-store`, and header `X-EV-Frontend-Source: bundled`.
- `setAllowFileAccess(false)`, `setAllowContentAccess(false)`, `setAllowFileAccessFromFileURLs(false)`, `setAllowUniversalAccessFromFileURLs(false)`, `MIXED_CONTENT_NEVER_ALLOW`, HTTPS origin enforcement, and `EVNative`/`EVAdvanced` trust guards remain 100% intact.

## Core State & Runtime UI Fixes

1. **Fixed `setVoiceModeStatus()` overwriting native `window.evVoiceState` (`frontend/script.js`):**
   - Previously, `ev-native-voice-state` called `setVoiceModeStatus()`, which replaced `window.evVoiceState` with `{ active: false, listening: false, processing: false, status: ... }` — deleting `speaking: true`, `listening: true`, and `rmsDb`!
   - Added `updateState = true` parameter to `setVoiceModeStatus()`. Calls from `ev-native-voice-state` now pass `updateState = false` (and `active = false` for error states so errors never show a fake Stop button).
2. **Added `understanding` and `planning` real core states (`frontend/script.js`, `frontend/ev-theme.js`, `frontend/ev-theme.css`):**
   - Mapped `queued`/`thinking` → `understanding`, `canonicalStatus === "planning"`/`planned` → `planning`, `running_tool`/`resuming`/`verifying` → `executing`, `awaiting_approval` → `approval`, plus `completed`/`success`, `failed`, `blocked`, `unverified`, `cancelled`.
   - Animated HUD arc during `understanding` and `planning` while preserving `approval: "AWAITING APPROVAL"`, `executing: "EXECUTING"`, and `document.body.dataset.state`.
3. **Prior CSS/layout fixes already preserved from `e956f86`:**
   - Removed stray `7` before `:root` in `frontend/ev-theme.css`.
   - Overrode legacy `position: fixed !important` on `#ev-reactor-dock` so it sits cleanly between `.app-header` and `.welcome h2`.
   - Desktop `1280×800` suggestions sit cleanly above composer (`559.47px <= 600px`); mobile `390×844` orb clears header (`72px >= 64px`).

## Chromium Verification

Headless Playwright verified both viewports against `/home/antigravity/EV-PA-REBUILD-COPY/frontend`:
- **Mobile (`390×844`):** `142,869` non-transparent sphere pixels, `hdrBottom: 64`, `orbTop: 72`, `orbBottom: 228`, `h2Top: 350.5`, `sugBottom: 514.97`, `compTop: 644.5`.
- **Desktop (`1280×800`):** `142,986` non-transparent sphere pixels, `hdrBottom: 72`, `orbTop: 82`, `orbBottom: 238`, `h2Top: 360.5`, `sugBottom: 559.47`, `compTop: 600`.
- **11/11 core states verified:** `listening`, `understanding`, `planning`, `executing`, `approval`, `speaking`, `success`, `failed`, `blocked`, `unverified`, `cancelled`.
- **`app_tts` sync verified:** `speaking` and `idle` preserve active `WakeWordService` `listening: true` and `rmsDb: -18`.
- **Honest `tts_lang_missing` UI verified:** Displays missing `te-IN` notice clearly.
- **Note on console:** Only expected local `http://127.0.0.1` CORS block (`net::ERR_FAILED`) against production `https://ev-pa-backend.onrender.com/api/health`. Zero JS exceptions or asset 404s.
