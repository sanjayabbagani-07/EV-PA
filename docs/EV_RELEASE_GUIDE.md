# EV Build, Validation & Release Guide (Milestone 10)

## 1. Prerequisites
- **Backend:** Node.js 20+ (tested on Node v22.17.0), npm 10+, PostgreSQL 15+ (for durable persistence).
- **Android Build:** JDK 17, Gradle 8.9, Android SDK Platform 35 & Build-Tools `35.0.0` (matching `.github/workflows/android.yml`).
- **Physical Device Validation:** Android phone (e.g., Motorola target device, Android 8.0+ / API 26+) with USB debugging enabled for `adb` validation.

## 2. Backend Setup & Verification
1. Copy `.env.example` to `.env` and populate server-side secrets (`EV_SESSION_SECRET`, `EV_OWNER_PASSPHRASE`, `EV_API_TOKEN`, `GEMINI_API_KEY`, `DATABASE_URL`, and optional `OPENAI_API_KEY` / `GROQ_API_KEY` / `ANTHROPIC_API_KEY` / `TAVILY_API_KEY`).
2. Install dependencies and run tests:
   ```sh
   cd backend
   npm ci
   npm test
   ```
3. To include live PostgreSQL migration (`001`–`003`) and restart persistence tests:
   ```sh
   TEST_DATABASE_URL="postgres://user:pass@host:5432/ev_test" npm test
   ```
4. Start the backend:
   ```sh
   npm start
   ```

## 3. Android Build Instructions
- **Package ID:** `com.evassistant.mobile` (`minSdk = 26`, `targetSdk = 35`, `compileSdk = 35`, `isDebuggable = false` on release).
- **Lint & Debug APK:**
  ```sh
  gradle --no-daemon -p android :app:lintDebug :app:assembleDebug
  ```
- **Signed Non-Debuggable Release APK (with legitimate release keystore):**
  ```sh
  export EV_RELEASE_STORE_FILE=/secure/path/ev-release.jks
  export EV_RELEASE_STORE_PASSWORD=...
  export EV_RELEASE_KEY_ALIAS=...
  export EV_RELEASE_KEY_PASSWORD=...
  gradle --no-daemon -p android :app:assembleRelease
  ```
  Verify package ID and non-debuggable flag with `apkanalyzer` or `aapt2 dump badging`.

## 4. Physical Device Validation Checklist (Pending Real Device)
1. Clean install `app-release.apk` via `adb install -r` and upgrade over prior `0.5.2` APK (`versionCode 7`).
2. Pair device using owner passphrase -> single-use 48-hex pairing code; confirm encrypted token stored in Android Keystore.
3. Verify `open_app`, `open_url`, `get_visible_state` (`snapshotId`), `tap_element`, `type_text`, `scroll`, `go_back`, `search_in_app`, and YouTube `search -> select -> play -> verify`.
4. Test Accessibility disabled -> `ACCESSIBILITY_REQUIRED` -> re-enable -> recovery succeeds.
5. Test stale snapshot rejection when navigating away mid-step.
6. Test Wake Word (`"Hey EV"` / `"హే ఈవీ"`), push-to-talk, barge-in TTS interruption, `RECORD_AUDIO` revocation, and low-battery/background behavior.
