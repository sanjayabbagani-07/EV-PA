# EV-PA Test Report (Local Integration Mission)

- **Date:** 2026-12-26
- **Workspace:** `/home/antigravity/EV-PA` (local-only; zero GitHub writes performed)
- **Android Package:** `com.evassistant.mobile` (`versionName = "0.6.2"`, `versionCode = 10`)

## Summary of Executed Checks

| Suite / Check | Result | Pass | Fail | Skip | Notes |
| --- | --- | ---: | ---: | ---: | --- |
| Node.js Backend + Integration + Regression + 13-Scenario Suite (`cd backend && npm test`) | **PASSED** | 178 | 0 | 4 | 4 PostgreSQL-gated tests skipped (no `TEST_DATABASE_URL` in VM). |
| Baseline Backend Test Run (before `npm ci`) | **FAILED (env)** | 45 | 1 | 0 | Failed on missing `node_modules/pg`; resolved by `npm ci --no-audit --no-fund`. |
| Baseline Backend Test Run (after `npm ci`) | **PASSED** | 165 | 0 | 4 | Baseline before edits. |
| New 13-Scenario Suite (`node --test backend/agent/test/scenario-coverage.test.mjs`) | **PASSED** | 13 | 0 | 0 | Initial run had 2 test-bug failures (mocked `ev_remember` instead of registered `save_memory`); fixed and re-ran (`13/13` passed). |
| Python Desktop Agent (`python3 -m unittest discover -s deektop-agent -p "test_*.py"`) | **PASSED** | 26 | 0 | 0 | Both `ev_desktop_agent` and `kalki_desktop_agent` test suites passed. |
| Website Static Check (`node website/check.mjs`) | **PASSED** | 1 | 0 | 0 | All 7 effects, relative URLs, reduced-motion, and no new mic permission verified. |
| JS/MJS Syntax Checks (`node --check` on all 10 modified JS/MJS files) | **PASSED** | 10 | 0 | 0 | `server.js`, `engine.mjs`, `fast-router.mjs`, `gemini.mjs`, `providers.mjs`, `http.mjs`, `store.mjs`, `postgres-store.mjs`, `frontend/script.js`, `frontend/ev-theme.js`. |
| Android Java Compilation (`javac --release 17 -cp android-35/android.jar`) | **PASSED** | 12/12 files | 0 | 0 | Compiled all 12 Java source files cleanly with zero errors using minimal stubs for `BuildConfig`, `R`, and `ContextCompat`. Deprecation note emitted. |
| Gradle Android Build & Lint (`./gradlew :app:testDebugUnitTest :app:lintDebug :app:assembleDebug`) | **BLOCKED (env)** | — | — | — | Initial run failed in 2m44s with upstream `HTTP 429 Too Many Requests` from `repo.maven.apache.org` (AGP 8.7.3 transitive Maven artifacts). Retry with `--max-workers=2` stalled >120s on the same upstream rate limit and was terminated. |
| Secret Scan (`git diff` regex check) | **PASSED** | — | 0 | — | Zero hardcoded API keys or tokens in changed lines. |

## 13 Required Mission Scenarios

All 13 scenarios are automated in `backend/agent/test/scenario-coverage.test.mjs` and verified passing:

1. **User asks EV to open an app (English & Telugu):** Verified `fast_open_app` routes deterministically without LLM calls and reports `succeeded`/`verified` only when the paired Android device confirms `observedForeground: true`.
2. **User interrupts EV while speaking:** Verified contract checks for `WakeWordService.isWithinEchoGraceWindow()` (350ms guard against initial TTS self-echo), `onBeginningOfSpeech()` barge-in `cancelSpeech()`, `MainActivity.speakText()` stopping `appTts` before forwarding to `WakeWordService`, and `frontend/script.js` calling `EVNative.cancelSpeech()`.
3. **Wake-word recognition fails:** Verified `ERROR_NO_MATCH`/`ERROR_SPEECH_TIMEOUT` restart promptly without 5s backoff, real recognizer errors emit `wake_error`, missing recognizer on push-to-talk emits `recognizer_unavailable`, and `frontend/script.js` surfaces both states clearly.
4. **Microphone permission is revoked:** Verified `permissionRevoked` flag prevents `onDestroy()` from overwriting `permission_revoked` with `stopped`, and `frontend/script.js` displays guidance to re-enable mic permission.
5. **Accessibility permission is disabled:** Verified `android.scroll` fast route returns `taskState: 'blocked'`, `canonicalStatus: 'blocked'`, and `errorCode: 'ACCESSIBILITY_REQUIRED'`.
6. **Internet connection disappears during a task:** Verified `MODEL_NETWORK` error fails truthfully with `canonicalStatus: 'failed'` and safe error code.
7. **AI provider returns an error or malformed response:** Verified malformed tool calls are flagged `malformed: true` across Gemini (`args: 'not-an-object'`), OpenAI-compatible (empty name / array args), and Anthropic (`input: 'bad'`), empty HTTP 200 from Anthropic throws retryable `MODEL_EMPTY`, and `AgentEngine` fails cleanly with `MODEL_MALFORMED_CALL` after 3 malformed attempts.
8. **Tool fails halfway through execution:** Verified `STALE_SNAPSHOT` pre-dispatch failure releases `sideEffectFingerprint` so re-observing via `android.get_visible_state` and retrying `android.tap_element` succeeds cleanly (not blocked by `DUPLICATE_ACTION_BLOCKED`) with honest `canonicalStatus: 'partial'`.
9. **Task is cancelled:** Verified cancelling a task awaiting approval sets `taskState: 'cancelled'`, records a `CANCELLED` receipt, and transitions the pending approval to `cancelled`.
10. **Backend restarts during a task:** Verified `InMemoryStore.recoverInterruptedTasks()` marks an in-flight side-effecting task as `unverified` (`UNCERTAIN_SIDE_EFFECT_ON_RESTART`), appends an unverified receipt, clears `_internal`, and expires any orphaned `pending` approval. (Equivalent expiry logic added to `PostgresStore.recoverInterruptedTasks()`; live PG verification pending `TEST_DATABASE_URL`.)
11. **Persistent memory is unavailable:** Verified `/api/agent/memory` returns `503 MEMORY_UNAVAILABLE`, `/api/agent/status` accurately reports `model.configured: true` for OpenRouter-only configs, and tasks still succeed with `memoryStatus.degraded: true`, `memoryStatus.available: false`, and a `memory` degradation event.
12. **Sensitive action requires approval:** Verified `save_memory` pauses at `awaiting_approval` without writing memory, rejection prevents execution, and re-claiming the same approval fails with `APPROVAL_ALREADY_RESOLVED`.
13. **EV cannot verify whether an action succeeded:** Verified `open_app` with `ok: true, verified: false` reports `canonicalStatus: 'unverified'` and `"could not be verified"` text; verified all 7 fast-router fallback strings return `"could not be verified"` when receipts are empty.

## Skipped Tests (4)

- `backend/agent/test/postgres-store.test.mjs` (3 tests): skipped — `TEST_DATABASE_URL` not configured in VM.
- `backend/agent/test/server-integration.test.mjs` (1 test: restart persistence across live PostgreSQL): skipped — `TEST_DATABASE_URL` not configured in VM.

## Device & Environment Testing Limitations

- Physical Android device testing (audio focus, Telugu/English TTS pronunciation, real barge-in latency, AccessibilityService live app traversal, MediaProjection consent, Play Protect sideloading) could not be executed in this remote VM (no attached device/emulator).
- Full Gradle APK build/lint (`./gradlew :app:assembleDebug :app:lintDebug`) was blocked by upstream `repo.maven.apache.org` `HTTP 429` rate limiting.
- Live external AI provider calls were not executed (no API keys configured locally).
