# EV-PA Test Report

**Baseline Commit (read-only origin/main):** `e956f8683790e493a9f4a814a45d106c5c9526fa`  
**Local Rebuild Copy:** `/home/antigravity/EV-PA-REBUILD-COPY`  
**GitHub Modifications:** **None** (strictly local rebuild and verification).

## Executed Checks & Exact Results

| Suite / Command | Passed | Failed | Skipped | Status | Notes |
|---|---:|---:|---:|---|---|
| `node --check frontend/script.js frontend/ev-theme.js tests/ev-rebuild-integration.test.cjs` | 3 | 0 | 0 | **PASS** | Zero syntax errors |
| `npm --prefix backend test` | 181 | 0 | 4 | **PASS** | 4 skipped tests require `TEST_DATABASE_URL` (PostgreSQL not installed in VM) |
| `node --test tests/*.test.cjs` (incl. new `ev-rebuild-integration.test.cjs`) | 34 | 0 | 0 | **PASS** | Note: re-ran 4 targeted suites (`13/13` pass) after final `setVoiceModeStatus` fix |
| `python3 -m unittest discover -s deektop-agent -p "test_*.py"` | 26 | 0 | 0 | **PASS** | `0.004s` |
| `node website/check.mjs` | 1 | 0 | 0 | **PASS** | All 7 effects, reduced motion, no extra mic permission |
| `javac --release 17` across all 12 Android Java files (`android-35` SDK) | 12 | 0 | 0 | **PASS** | Compiled with stubs including `EV_USE_BUNDLED_FRONTEND` |
| Headless Chromium (Playwright) mobile `390×844` + desktop `1280×800` | All assertions | 0 UI errors | 0 | **PASS** | `142,869` / `142,986` sphere px, 11/11 core states, zero overlap, `app_tts_sync=OK`, `tts_lang_missing` UI OK. Expected local CORS `net::ERR_FAILED` against prod backend. |
| Manifest permission count (`AndroidManifest.xml`) | 6 exact | 0 | 0 | **PASS** | No permissions added |
| Diff secret scan | Clean | 0 | 0 | **PASS** | `ZERO_SECRETS_IN_DIFF` |

## Upstream CI Reference (Read-Only, Commit `e956f86`)

- `Android validation` (run `51995048814`): **SUCCESS**
- `Deploy static content to Pages` (run `51995048839`): **SUCCESS**
- `Deploy Jekyll with GitHub Pages dependencies preinstalled` (run `51995048781`): **SUCCESS**
- `Android signed release` (run `51996775145`): **FAILURE** — `Secret EV_RELEASE_KEYSTORE_BASE64 is not set` (expected without signing keystore in GitHub Secrets).

## Not Executed / Blocked Locally

- **Local Gradle `./gradlew :app:assembleDebug` / `:app:lintDebug`:** Not re-run locally because Maven Central returned `HTTP 429 Too Many Requests` on transitive AGP dependencies in this VM earlier. Local `javac --release 17` verified all 12 Java sources compile cleanly.
- **PostgreSQL restart/persistence tests (4 skipped):** No local PostgreSQL server or `TEST_DATABASE_URL` in this VM.
- **Live AI provider API calls:** No live provider keys configured in this VM.
- **Physical Android device tests:** No physical phone or ADB emulator attached.

## Physical-Device End-to-End Acceptance Procedure

1. Build & install the debug APK with `-PEV_USE_BUNDLED_FRONTEND=true` (see `EV-Build-and-Install-Instructions.md`).
2. Grant Microphone, Notifications, and Accessibility permissions; verify exact 6 permissions in App Info.
3. Sign in with the EV owner passphrase in Settings and pair the device.
4. Say `"Hey EV, open YouTube"` (or tap the 3D sphere / Push-to-Talk). Confirm:
   - Sphere moves `LISTENING` → `UNDERSTANDING` → `PLANNING` → `EXECUTING` → `SPEAKING` → `COMPLETE`.
   - EV speaks brief acknowledgement (`"On it."`) for longer tasks and speaks the final verified outcome aloud even with Auto-Read unchecked.
   - YouTube actually launches and receipt records real verification.
5. Repeat with `"Stop EV"` / tapping the sphere while speaking — confirm immediate TTS interruption and clean return to listening/idle.
6. Test Telugu speech (`te-IN`): if the Telugu TTS voice pack is absent on the phone, confirm EV shows the honest `VOICE PACK` / `te-IN` fallback notice and speaks in available English.
7. Long-press the floating EV emblem to confirm immediate phone-control stop and persistence across service restart.
