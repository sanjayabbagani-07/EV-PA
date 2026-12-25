# EV Baseline Audit (Milestone 0)

- **Audit date:** 2026-12-13
- **Target product:** EV (`com.evassistant.mobile`)
- **Repository reference:** `sanjayabbagani-07/EV-PA`
- **Specification baseline commit:** `515b034a4d12f3f6c568e8631a9c76eea0c23989`
- **Input archive:** `EV-PA-main (4).zip` (GitHub archive export; `.git` metadata is omitted in the ZIP export, and `git` is not installed in the host PATH).
- **Verified baseline artifact:** `build-artifacts/EV-release.apk` (SHA-256 `19ebfc3f24c715dedb8dd20b6feaa2e2f5777cbf31db9ca36ac1ed69043b5f5e`, matches `build-artifacts/EV-release.apk.sha256`).

---

## 1. Environment & Toolchain Inspection

| Component | Baseline Status | Notes |
| --- | --- | --- |
| Node.js / npm | `v22.17.0` / `10.9.2` | Installed; `backend/node_modules` was missing in archive and installed via `npm ci` (`14 packages`, 0 vulnerabilities). |
| Java | JDK 21 (`21.0.8`) & JDK 8 | Available; `android/app/build.gradle.kts` targets Java 17 (`compileSdk = 35`, `minSdk = 26`, `targetSdk = 35`). |
| Android SDK / Gradle / ADB | Not installed | No `ANDROID_HOME`/`ANDROID_SDK_ROOT`, no `gradlew` wrapper in `android/`, no `gradle` or `adb` in PATH, no physical Motorola device connected. |
| Git | Not installed | Clean baseline copy saved to `../EV-PA-baseline-backup` before source modifications. |
| PostgreSQL | Installed on host (`PostgreSQL 17`), `TEST_DATABASE_URL` unset | DB persistence tests skip when `TEST_DATABASE_URL` is unset; `PostgresStore` falls back to `InMemoryStore` when `DATABASE_URL` is unset. |

## 2. Baseline Test Execution (Before Edits)

Executed `npm test` from `backend/` (`node --test ../tests/*.test.cjs agent/test/run-all.mjs`):
- **First run (inside sandbox, no `node_modules`):** Failed on `pg` import (`ERR_MODULE_NOT_FOUND`).
- **Second run (sandboxed, after `npm ci`):** 91 passed, 6 failed (`server-integration.test.mjs` `fetch failed` due to sandbox port-binding isolation on Windows), 3 skipped (`TEST_DATABASE_URL` unset).
- **Third run (full suite with port binding allowed):** **100 tests total: 97 passed, 0 failed, 3 skipped** (`PostgresStore` live DB tests skipped because `TEST_DATABASE_URL` is unset).

## 3. Component-by-Component Baseline Classification

| Capability / Module | Classification | Verified Evidence & Observations |
| --- | --- | --- |
| `backend/agent/engine.mjs` | **Implemented & verified (unit)** | Bounded `queued -> running -> awaiting_approval -> completed/failed/cancelled/timed_out` loop; step/tool/time budgets enforced. Missing: canonical `verifying`/`partial`/`unverified`/`blocked`/`expired` task states, step checkpoints, operation IDs, idempotency keys, atomic approval digest binding, restart recovery as `unverified`. |
| `backend/agent/registry.mjs` & `schema.mjs` | **Implemented & verified (unit)** | Strict JSON-schema subset validation, unknown-key rejection, timeouts, output truncation (`MAX_RESULT_CHARS = 6000`). Missing: normalized `ToolDefinition` metadata (`id`, `version`, `scopes`, `risk`, `idempotency`, `outputSchema`, `enabledByOwner`), unified skill/MCP manifest adaptation. |
| `backend/agent/policy.mjs` | **Implemented & verified (unit)** | Central `evaluate()` returning `allow` / `confirm` / `deny`, CAPTCHA/credential backstops, consequential action classification. Missing: canonical immutable approval digest binding (`action + args + target + owner + task + expiry`) verified before dispatch. |
| `backend/agent/auth.mjs` & `http.mjs` | **Implemented & verified (unit + HTTP)** | HMAC-SHA256 bearer tokens, `EV_API_TOKEN` & `EV_SESSION_SECRET`/`EV_OWNER_PASSPHRASE` separation, rate limiting, owner isolation, device pairing & command queue routes. Missing: task idempotency-key header/field, approval digest verification, schedule/memory/notification/workflow routes. |
| `backend/agent/gemini.mjs` & `backend/server.js` (`/api/chat`) | **Implemented & verified (mocked HTTP)** | `agent/gemini.mjs` supports Gemini function calling only; `server.js` `/api/chat` has hardcoded Groq-to-Gemini fallback without tool support or provider-neutral interface. No OpenAI-compatible/Anthropic-compatible provider abstraction inside `agent/`. |
| `backend/agent/store.mjs` & `postgres-store.mjs` | **Implemented & verified (InMemory); Partially verified (Postgres)** | Migrations `001_agent_records.sql` and `002_conversations.sql` exist. `PostgresStore` marks interrupted `queued`/`running` tasks as `failed` on restart (`BACKEND_RESTARTED`), even if a side effect occurred (`unverified` needed). Memory schema stores only `{id, text, createdAt, updatedAt}` with no type, source, confidence, importance, expiry, links, or ranking. |
| `backend/agent/adapters.mjs` | **Placeholder / unconfigured** | `AdapterHub` defines `{browser, android}` contracts; `browser` is `{state: 'not_configured'}` with no implementation. |
| `backend/agent/tools/android.mjs` | **Implemented & verified (mocked device)** | 10 strict-schema tools (`get_device_status`, `list_apps`, `open_app`, `open_url`, `go_back`, `tap_element`, `type_text`, `scroll`, `get_visible_state`, `search_in_app`). Missing: fresh `snapshotId` enforcement, stale-element rejection, post-action state verification, bounded recovery, verified YouTube workflow. |
| `AndroidCommandExecutor.java` & `EVAccessibilityService.java` | **Implemented, not verified on device** | Uses `AccessibilityService` with `eventTypes = 0` (on-demand only), sensitive target filtering, `ACTION_SET_TEXT` verification. Missing: `snapshotId`/bounds/element refs, stale-reference rejection, post-action observation/package check after `open_app`/`go_back`/`tap_element`/`scroll`, bounded retry/recovery, Android unit tests. |
| `DeviceControlClient.java` & `DeviceCredentialStore.java` | **Implemented, not verified on device** | AndroidKeyStore AES-GCM token storage, HTTPS origin enforcement, single-use polling (`1500ms`), status heartbeat (`60s`). Missing: structured receipt metadata (`operationId`, `snapshotId`, `observedAt`). |
| `WakeWordService.java` & `MainActivity.java` | **Partially implemented, not verified on device** | Foreground mic service with `SpeechRecognizer` + `TextToSpeech` (`te-IN` / `en-IN` fallback). Missing: AudioFocus management, push-to-talk action, explicit barge-in/TTS interruption on speech start, structured voice state events to WebView, latency tracking, permission revocation recovery. Also contains legacy notification channel ID `"jarvis_wake_word"`. |
| `backend/everyday-tools.js`, `skills.js`, `zapia-skills.js` | **Partially implemented / disconnected** | Separate CommonJS registries disconnected from `AgentEngine` (`ToolRegistry`). Several `everyday-tools` live proxies (`weather`, `techNews`, `meaning`) return static "not connected" messages; `zapia-skills.js` is status-only. |
| `backend/automation.js` | **Placeholder / non-durable** | In-memory `workflows` Map only; `approve()` always marks `blocked` ("unavailable in this credential-free scaffold"). No persistence, no cron/timezone/DST scheduler, no execution receipts, no idempotency, no restart recovery. |
| `backend/interaction-brain.js` | **Implemented (conversational guidance only)** | Intent/emotion/clarification heuristics; contains legacy regex `/^kalki|j.a.r.v.i.s$/i` in `contextSignals`. |
| `frontend/*` & `website/*` | **Implemented (chat/pairing/settings); Partial (agent UI)** | Chat, owner sign-in, device pairing, basic Android task approval work. Contains legacy identifiers/files (`kalki-effects.css`, `kalki.preferences` storage keys, `assets/kalki-site/`, `deektop-agent/kalki_desktop_agent.py`) and lacks task receipt timeline, memory metadata controls, schedule UI, and notification opt-in controls. |
| `backend/google-oauth.js` | **Implemented, requires external keys** | Signed state + AES-256-GCM in-memory token store; needs `GOOGLE_CLIENT_ID`/`SECRET`/`REDIRECT_URI`/`STATE_SECRET`/`TOKEN_ENCRYPTION_KEY` and durable storage for tokens. |
| `backend/whatsapp-bridge.js` | **Implemented (stub/bridge client)** | Requires external `WPP_BRIDGE_URL` and `WPP_BRIDGE_TOKEN`. |

## 4. Security & Architectural Risks Identified in Baseline

1. **Approval Replay / Argument Mutation Gap:** `engine.mjs` matches `approvalId` and `task.pendingApprovalId`, but does not bind an immutable cryptographic digest of `{ownerId, taskId, callId, tool, canonicalArgs, target, expiresAt}` checked atomically immediately prior to dispatch.
2. **Uncertain Side Effects on Restart:** `PostgresStore.#failInterruptedTasks()` transitions `running` tasks to `failed` rather than distinguishing whether a non-idempotent tool was in-flight (`unverified`).
3. **Stale UI Element Targeting:** `EVAccessibilityService.java` matches by label string without a `snapshotId` or structural bounds check, risking tapping a wrong control if the UI changes between `get_visible_state` and `tap_element`.
4. **Open App / Tap / Scroll Blindness:** `AndroidCommandExecutor.openApp` returns `verified: false` without performing a bounded post-launch window/package observation check.
5. **Non-Durable Automation & Disconnected Skills:** `backend/automation.js` uses an ephemeral `Map` and never runs schedules; `skills.js`/`everyday-tools.js` are disconnected from the `AgentEngine` policy & receipt pipeline.
6. **Legacy Branding Residue:** `WakeWordService.java` (`CHANNEL = "jarvis_wake_word"`), `backend/interaction-brain.js` (`/^kalki|j.a.r.v.i.s$/i`), and several frontend internal identifiers still carry legacy names. Note: localStorage migration keys (`jarvis_chat_memory`) and Gradle legacy-rejection assertions must remain intact to preserve upgrade compatibility and existing tests.
