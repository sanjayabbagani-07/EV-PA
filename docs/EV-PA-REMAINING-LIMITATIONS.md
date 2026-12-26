# EV-PA Remaining Limitations

This document honestly lists verified gaps, environment constraints, and work requiring external credentials or physical hardware.

1. **Gradle Full Android Build & Lint Blocked by Upstream Rate Limiting:**
   - Attempting `./gradlew :app:testDebugUnitTest :app:lintDebug :app:assembleDebug` in this shared remote VM hit `HTTP 429 Too Many Requests` from `https://repo.maven.apache.org/maven2/...` while fetching transitive AGP 8.7.3 Maven artifacts.
   - All 12 Android Java source files were independently verified to compile with **zero errors** using `javac --release 17 -cp /opt/android-sdk/platforms/android-35/android.jar` (with minimal stubs for generated `BuildConfig`, `R`, and `ContextCompat`).
   - Full Gradle lint, debug APK assembly, `zipalign`, and `apksigner` verification should be re-run in a non-rate-limited environment (or via GitHub Actions CI once pushed by the owner).

2. **Live PostgreSQL Integration Tests Skipped (4 Tests):**
   - `TEST_DATABASE_URL` / a local PostgreSQL server is not installed in this VM, so the 4 PostgreSQL-gated tests in `backend/agent/test/postgres-store.test.mjs` and `backend/agent/test/server-integration.test.mjs` were skipped (not fabricated as passed).
   - PostgreSQL edits (`recoverInterruptedTasks()` approval expiry, expired-memory quota exclusion, and `sweep()` memory pruning) were inspected statically and mirrored in `InMemoryStore` (tested). Run with `TEST_DATABASE_URL` against PostgreSQL 16+ before production release.

3. **Physical Android Device Testing Not Available:**
   - No physical Android phone (e.g., Motorola Android 14–16) or USB ADB emulator is attached in this VM.
   - Runtime verification of `WakeWordService` microphone audio focus, Telugu/English/Hindi TTS pronunciation clarity, echo-grace barge-in timing (`350ms`), `EVAccessibilityService` node traversal across real apps, `EVOverlay` floating emblem drag/rotation, `ScreenCaptureService` MediaProjection consent, and Play Protect sideload behavior still requires a physical device check using `docs/MOTOROLA_DEVICE_TEST_CHECKLIST.md`.

4. **Production Release Signing Keystore:**
   - No `EV_RELEASE_*` signing keystore or passwords exist in this local environment. `build-artifacts/EV-release.apk` and `build-artifacts/EV-debug-0.6.2.apk` were preserved untouched and were **not** re-signed or rebuilt with the new changes.

5. **Live AI Provider & External Connector Calls:**
   - Provider API keys (`GEMINI_API_KEY`, `OPENAI_API_KEY`, `OPENROUTER_API_KEY`, `GROQ_API_KEY`, `DEEPSEEK_API_KEY`, `ANTHROPIC_API_KEY`, `TAVILY_API_KEY`) and OAuth tokens are not configured locally. All provider adapters and error/malformed-response paths were verified with mocked `fetch` implementations, keeping secrets strictly server-side.

6. **Offline Wake-Word ML / On-Device LLM:**
   - Wake-word listening relies on Android OS `SpeechRecognizer` inside the user-visible foreground `WakeWordService` (requires `RECORD_AUDIO` and `POST_NOTIFICATIONS`). No offline neural wake-word model or on-device LLM is bundled.

7. **GitHub Pages CORS Note:**
   - Frontend hosted on Vercel (`https://ev-pa-frontend.vercel.app`) matches the default backend CORS configuration. Any secondary origin (such as GitHub Pages) must be explicitly included in the server's `ALLOWED_ORIGIN` env var.

8. **Legacy `backend/server.js` `/api/chat` Provider Chain:**
   - `/api/chat` preserves the existing Groq → Gemini fallback for legacy chat compatibility while `/api/agent/*` uses the full 6-provider `createProviderChain()`. Unifying `/api/chat` onto `createProviderChain()` is a future enhancement once legacy response contracts are audited against live clients.
