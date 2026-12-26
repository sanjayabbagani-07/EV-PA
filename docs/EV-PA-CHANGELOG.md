# EV-PA Changelog (Complete Local Integration Mission)

- **Scope:** Local-only upgrades on existing `EV-PA` architecture (`main` base tree; zero GitHub writes, pushes, branches, or commits performed).
- **Preserved Identity:** Android package `com.evassistant.mobile` (`versionName = "0.6.2"`, `versionCode = 10`, exact 6 manifest permissions).
- **Summary of Changes:** `12` existing files modified (`+228 / -88` lines) + `1` new end-to-end scenario test file (`backend/agent/test/scenario-coverage.test.mjs`).

## Classification Table (KEEP / MODIFY / MERGE / REPLACE / DELETE)

| Component | Action | Rationale |
| --- | --- | --- |
| `android/app/src/main/AndroidManifest.xml` | **KEEP** | Exact 6 least-privilege permissions, TTS/STT queries, `configChanges`, and single `EVAccessibilityService` preserved. |
| `android/app/build.gradle.kts` | **KEEP** | Preserves `com.evassistant.mobile`, HTTPS URL validation, v1+v2+v3 signing config, and release signing gate. |
| `EVAccessibilityService.java`, `EVOverlay.java`, `AndroidCommandExecutor.java`, `DeviceControlClient.java`, `DeviceCredentialStore.java`, `RiskGate.java`, `OwnerVoiceProfile.java`, `ScreenCaptureService.java`, `VoiceClarity.java`, `AdvancedIntelligenceBridge.java` | **KEEP** | Existing hardened implementations verified via `javac --release 17` against Android SDK 35 and regression tests. |
| `WakeWordService.java` | **MODIFY** | Fix voice lifecycle, error reporting, echo-safe barge-in, permission revocation preservation, and push-to-talk language unification. |
| `MainActivity.java` | **MODIFY** | Stop `appTts` before forwarding `speakText()` to `WakeWordService` to prevent overlapping dual-TTS playback. |
| `backend/agent/engine.mjs` | **MODIFY** | Graceful degradation when persistent memory/context storage is unavailable; release `sideEffectFingerprint` on definitive pre-dispatch failures; remove optimistic `'Done.'` fallback without receipt. |
| `backend/agent/fast-router.mjs` | **MODIFY** | Replace optimistic success fallback strings with truthful unverified messages when no receipt summary exists. |
| `backend/agent/gemini.mjs` | **MODIFY** | Mark `malformed: true` when a Gemini `functionCall` has an empty `name` or non-object `args`. |
| `backend/agent/providers.mjs` | **MODIFY** | Validate OpenAI-compatible `tool_calls` name/args shape and Anthropic `tool_use` name/input shape; throw retryable `MODEL_EMPTY` on empty/invalid Anthropic HTTP 200 responses. |
| `backend/agent/http.mjs` | **MODIFY** | Include `OPENROUTER_API_KEY` and `DEEPSEEK_API_KEY` in `/api/agent/status` `model.configured`; return explicit `503 MEMORY_UNAVAILABLE` on memory store failures. |
| `backend/agent/postgres-store.mjs` | **MODIFY** | Expire orphaned `pending` approvals during `recoverInterruptedTasks()`; exclude expired memories from per-user quota count; prune expired memories in `sweep()`. |
| `backend/agent/store.mjs` | **MODIFY** | Expire orphaned `pending` approvals during `InMemoryStore.recoverInterruptedTasks()` for parity with PostgreSQL. |
| `backend/server.js` | **MODIFY** | Degrade gracefully in `/api/chat` when personal memory read fails, returning `memoryUnavailable: true` instead of crashing with HTTP 500. |
| `frontend/script.js` | **MODIFY** | Surface `wake_error` and `recognizer_unavailable` in `ev-native-voice-state` listener; hide Cancel button on all 8 terminal task states; map terminal task outcomes to `window.evAssistantState`. |
| `frontend/ev-theme.js` | **MODIFY** | Add clear red/blue/amber reactor HUD states for `failed`, `blocked`, `unverified`, and `cancelled`. |
| `backend/agent/test/scenario-coverage.test.mjs` | **MODIFY (NEW TEST)** | Dedicated automated verification of all 13 required mission scenarios. |
| `deektop-agent/`, `website/`, `backend/agent/migrations/001..004`, `THIRD_PARTY_NOTICES.md`, `build-artifacts/` | **KEEP** | All existing working integrations, migrations, licenses, and artifacts preserved untouched. |
| Duplicates / deletions | **NONE** | Zero duplicate engines, services, or schedulers introduced; zero working features deleted. |

## Detailed Changes

### Android Voice & Interruption (`WakeWordService.java`, `MainActivity.java`)
- Distinguished normal silence (`ERROR_NO_MATCH`, `ERROR_SPEECH_TIMEOUT`) from real recognizer failures in `WakeWordService.onError()` so silent intervals restart promptly without triggering 5-second exponential backoff.
- Emitted `wake_error` on repeated or real audio/client/server/network/rate-limit recognition errors, and `recognizer_unavailable` when `ACTION_PUSH_TO_TALK` runs without an available `SpeechRecognizer`.
- Added `isWithinEchoGraceWindow()` (350ms from `ttsStartedAtMs`) to guard `onBeginningOfSpeech()` barge-in against initial TTS speaker self-echo while keeping user speech interruption responsive.
- Added `permissionRevoked` flag so `onDestroy()` does not overwrite `permission_revoked` with `stopped`.
- Unified `ACTION_PUSH_TO_TALK` language handling to use `VoiceClarity.isSupportedLanguage()` and `VoiceClarity.setLanguage()`.
- Called `stopAppTts()` in `MainActivity.NativeBridge.speakText()` before forwarding speech to `WakeWordService`.

### Backend Agent Intelligence, Truthfulness & Recovery (`engine.mjs`, `fast-router.mjs`, `gemini.mjs`, `providers.mjs`, `http.mjs`, `store.mjs`, `postgres-store.mjs`, `server.js`)
- Wrapped memory and optional context reads (`getMemorySettings`, `listMemories`, `touchMemories`, `listTasks`, `listAppNotes`, `listNotifications`) in `AgentEngine.startTask()` with safe `try/catch` degradation, recording `task.memoryStatus` and emitting a `memory` degradation event instead of failing the user's request.
- Added graceful memory fallback in `/api/chat` (`memoryUnavailable: true`) and honest `503 MEMORY_UNAVAILABLE` responses in `GET /api/agent/memory`, `POST /api/agent/memory/settings`, and `POST /api/agent/memory/search`.
- Released task-level `sideEffectFingerprint` when a side-effecting tool definitively fails *before* acting (e.g. `STALE_SNAPSHOT`, `ACCESSIBILITY_REQUIRED`, `ANDROID_DEVICE_OFFLINE`, `POLICY_DENIED`), enabling bounded recovery after re-observation while still blocking duplicate execution of succeeded or uncertain side effects.
- Replaced optimistic `'Done.'` and fast-router success fallback strings (`'Navigated back...'`, `'Performed Android...'`, etc.) with truthful `"could not be verified (no receipt recorded)"` messages.
- Hardened malformed tool-call detection across Gemini (`gemini.mjs`), OpenAI-compatible (`providers.mjs`), and Anthropic (`providers.mjs`) adapters, and threw retryable `MODEL_EMPTY` for empty/invalid Anthropic HTTP 200 responses.
- Updated `/api/agent/status` `model.configured` to include `OPENROUTER_API_KEY` and `DEEPSEEK_API_KEY`.
- Hardened restart recovery in both `InMemoryStore` and `PostgresStore` to expire orphaned `pending` approvals for recovered interrupted tasks; excluded expired memories from PostgreSQL `maxMemoriesPerUser` quota counts and pruned expired memories in `sweep()`.

### Frontend Execution States & Voice Feedback (`frontend/script.js`, `frontend/ev-theme.js`)
- Surfaced `recognizer_unavailable` and `wake_error` states in the `ev-native-voice-state` listener with honest user guidance.
- Updated `renderMainAgentTask()` to hide the Cancel button across all 8 terminal states (`completed`, `failed`, `cancelled`, `timed_out`, `unverified`, `blocked`, `partial`, `expired`).
- Extended `syncFloatingTask()` and `frontend/ev-theme.js` to display `FAILED`, `BLOCKED`, `UNVERIFIED`, and `CANCELLED` HUD reactor states using the controlled red/blue/amber EV identity.
