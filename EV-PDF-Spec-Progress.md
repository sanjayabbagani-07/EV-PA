# EV-PA — Engineering Specification Progress & Gate Status

Reference document: `EV_Jarvis_Level_Engineering_Specification-g73gfo.pdf` (Stages 0–10)  
Repository: `sanjayabbagani-07/EV-PA` (`com.evassistant.mobile`, `versionCode = 10`, `versionName = "0.6.2"`)  
Identity: EV only (no fictional branding)  
UI Policy: **Zero CSS/visual/emblem changes** (`git diff --stat -- 'frontend/*.css'` is empty)

> [!IMPORTANT]
> Automated tests, static checks, `javac --release 17`, Playwright browser verification, and GitHub Actions APK builds are verified directly. Gates requiring a **physical Android device**, **live Render environment variables**, or **release signing secrets** are marked `[ ]` honestly below.

---

## Live Backend Audit (Verified Before Release)

Live checks against `https://ev-pa-backend.onrender.com`:

- `GET /api/tts/status` → **`tts.configured: false`** (`ELEVENLABS_API_KEY` is not yet set on Render; configured voice ID is `oyjIr5XAhIyRjfNq6spl`, model `eleven_multilingual_v2`).
- `GET /api/health` → **`persistence.configured: false`** (`DATABASE_URL` is not yet set on Render; backend is currently running in-memory).

To activate live ElevenLabs voice and durable PostgreSQL memory on Render, set these two server-side environment variables in your Render service dashboard (never inside Android or frontend code):

1. `ELEVENLABS_API_KEY` (voice ID `oyjIr5XAhIyRjfNq6spl`, optional `ELEVENLABS_MODEL_ID=eleven_multilingual_v2`)
2. `DATABASE_URL` (PostgreSQL connection string; migrations run automatically via `backend/agent/postgres-store.mjs`)

---

## Root Causes Fixed: "EV Still Not Speaking"

1. **Fresh Android install had `ttsAutoRead` defaulted to `false`** (`frontend/script.js`). Typed replies and suggestions never triggered `speak()` unless the user manually turned on the toggle in Settings.
   - **Fix:** Default `ttsAutoRead.checked = true` inside Android WebView (`window.EVNative?.speakText`) when `localStorage.getItem("ev.tts.autoRead") === null`. Explicit `"false"` opt-out and web default (`false`) are preserved.
2. **Premature `scheduleVoiceListening(750)` cut off EV's own voice** (`frontend/script.js`).
   - **Fix:** Removed premature 750 ms mic restart after `EVNative.speakText()`.
3. **Fast replies were interrupted by `"On it."` acknowledgement timer** (`frontend/script.js`).
   - **Fix:** Bumped `ackTimer` in `runMainAgentTask()` from `450 ms` to `1200 ms`.
4. **Ghost/uninstalled Android TTS voices were selected** (`VoiceClarity.java`).
   - **Fix:** Added `isVoiceNotInstalled(Voice)` checking `TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED` and boosted offline voices (`+80` / `-40`).
5. **Wrong audio stream (`USAGE_ASSISTANT`) and silent `speak()` failures** (`ElevenLabsPlayer.java`, `MainActivity.java`, `WakeWordService.java`).
   - **Fix:** Switched all audio playback and `AudioFocusRequest` paths to `AudioAttributes.USAGE_MEDIA` + `CONTENT_TYPE_SPEECH`, added Google TTS fallback (`"com.google.android.tts"`), checked `STREAM_MUSIC == 0` to emit `"tts_muted"` (displayed in `#voice-mode-status` and `#tts-status`), checked `tts.speak()` return values with `Locale.US` retry fallback, and reported `"tts_error"` honestly when rejected.
6. **Self-cancellation echo grace window too short** (`WakeWordService.java`).
   - **Fix:** Bumped `isWithinEchoGraceWindow()` from `350L` ms to `650L` ms.

---

## Stage-by-Stage Gate Status (PDF Stages 0–10)

### Stage 0 — Baseline, Safety & Single-Architecture Preservation
- [x] Single agent engine (`backend/agent/engine.mjs`), single policy engine (`backend/agent/policy.mjs`), single accessibility service (`EVAccessibilityService.java`), single floating overlay (`EVOverlay.java`), single microphone/wake service (`WakeWordService.java`), single device transport (`DeviceControlClient.java` + `DeviceCredentialStore.java`), single automation scheduler (`backend/automation.js`).
- [x] Exact **6** `<uses-permission>` entries preserved in `AndroidManifest.xml`.
- [x] Zero CSS/visual/emblem modifications (`frontend/*.css` untouched).
- [x] All provider and TTS keys kept strictly server-side.

### Stage 1 — Agent Core, State Machine, Receipts & Recovery
- [x] Canonical task states (`queued`, `planning`, `running`, `awaiting_approval`, `verifying`, `completed`, `partial`, `unverified`, `blocked`, `failed`, `cancelled`).
- [x] Side-effecting tools without verification record `status: 'unverified'`, `observedOutcome: 'unverified'`, `executions[0].verified: false`, and `evidenceRef` (verified in `pdf-spec-gates.test.mjs`).
- [x] Idempotency keys, duplicate operation blocking, restart recovery marking in-flight side effects `unverified`, cancellation stopping remaining queued steps.

### Stage 2 — Android Accessibility Control & Snapshot Verification
- [x] `expected_snapshot_id`, `STALE_SNAPSHOT` rejection, `FLAG_REPORT_VIEW_IDS`, `resolveElementLabel`, `findNodesBySnapshot`, `field.refresh()`, explicit `verificationStatus` (`VERIFIED`/`PARTIAL`/`FAILED`/`BLOCKED`/`UNVERIFIED`).
- [ ] Physical-device accessibility interaction test (blocked: no Android device/emulator in this VM).

### Stage 3 — Multi-Provider Model Routing & Fallback Rules
- [x] 6 providers preserved (Gemini, OpenAI, OpenRouter, Groq, DeepSeek, Anthropic).
- [x] `createProviderChain()` falls back when retryable and `canFallback = true`, and **blocks** fallback when `canFallback = false`.
- [x] `AgentEngine.#callModel()` passes `{ canFallback: !st.sideEffectStarted }` (verified in `pdf-spec-gates.test.mjs`).
- [ ] Live provider API round-trip with production keys (blocked: no live keys in VM).

### Stage 4 — Memory Provenance, Expiry & Owner Isolation
- [x] Added `summarizeMemoriesWithProvenance()` in `backend/agent/memory.mjs` returning `{ summary, memoryIds, sources, avgConfidence, excludedSensitive, excludedExpired }` (verified in `pdf-spec-gates.test.mjs`).
- [x] Uncertain inferences/observations auto-expire and never become permanent confirmed facts without owner approval.
- [ ] Live PostgreSQL persistence test (blocked: `DATABASE_URL` unset on Render and no `TEST_DATABASE_URL` in VM; 4 PG-gated tests skipped honestly).

### Stage 5 — Voice & TTS Pipeline (English / Telugu / Mixed)
- [x] Fixed Android fresh-install `ttsAutoRead` default, removed premature 750 ms mic restart, bumped ack timer to 1200 ms, excluded uninstalled ghost voices (`KEY_FEATURE_NOT_INSTALLED`), standardized `USAGE_MEDIA` across all 3 Java audio classes, added `com.google.android.tts` fallback, `tts_muted` warning, `tts.speak()` return-code check + `Locale.US` retry, and 650 ms echo grace window.
- [x] Verified runtime behavior in Chromium via Playwright (`androidFresh: true`, `androidOptOut: false`, `webFresh: false`, `ttsMuted: true`, `elevenLabsState: true`, `errors: 0`).
- [x] Verified `javac --release 17` across all 13 Android Java files against `android-35/android.jar`.
- [ ] Live ElevenLabs audio synthesis on Render (blocked until `ELEVENLABS_API_KEY` is added to Render env vars).
- [ ] Physical-device acoustics, Telugu voice pack, speaker volume & battery benchmark (blocked: no physical Motorola phone in VM).

### Stage 6 — MCP Client & Safe Read-Only Browser
- [x] Added `maxOutputBytes` cap (default `24_000`, max `64_000`) to `backend/agent/mcp-client.mjs` checking both `Content-Length`, raw UTF-8 response size, and serialized redacted payload size, returning `MCP_OUTPUT_TOO_LARGE` when exceeded (verified in `pdf-spec-gates.test.mjs`).
- [x] Existing SSRF, private-IP, credential, download, and redirect protections preserved.

### Stage 7 — Durable Automation Scheduler & Run Receipts
- [x] Added structured `receipt` (`runId`, `scheduleId`, `idempotencyKey`, `status`, `startedAt`, `completedAt`, `evidenceRef`) to every run record in `backend/automation.js` (verified in `pdf-spec-gates.test.mjs`).
- [x] Duplicate slot delivery blocked by `idempotencyKey`; DST-aware daily schedule math, missed-run tracking, safe backoff retry, pause/resume/cancel preserved.

### Stage 8 — Notification Privacy & Truthful YouTube Workflow
- [x] Added `PASSWORD_PATTERN` redaction (`password`, `passcode`, `passwd`, `secret`/`secret_key`, `api_key`/`api-key`, `access_token`, `bearer <token>`) to `backend/agent/notifications.mjs` alongside OTP and payment redaction (verified in `pdf-spec-gates.test.mjs`).
- [x] YouTube workflow `step="search"` returns `stage: 'results_observed'` and `playbackStarted: false` (never claims playback without observed playback controls; verified in `pdf-spec-gates.test.mjs`).

### Stage 9 — Cryptographic Approval Binding & Security Isolation
- [x] Canonical SHA-256 `computeApprovalDigest()` and constant-time `verifyApprovalBinding()` reject altered args, wrong owner, wrong task/call, and expired approvals (verified in `pdf-spec-gates.test.mjs`).
- [x] Owner isolation across tasks, schedules, notifications, memory, and devices preserved.

### Stage 10 — Device Validation & Signed Release Packaging
- [ ] Physical Android device end-to-end validation (blocked: no device/emulator in VM).
- [ ] Signed release APK (blocked: `EV_RELEASE_KEYSTORE_BASE64` not configured in GitHub Secrets).
- [x] Debug CI APKs (`ev-android-debug-bundled` and `ev-android-debug`) built and verified via GitHub Actions `Android validation`.

---

## Automated Verification Summary (Pre-Push)

| Check | Result |
| --- | --- |
| `node --check` (modified JS/MJS files) | PASS |
| `git diff --stat -- 'frontend/*.css'` | Empty (0 CSS changes) |
| `node --test backend/agent/test/pdf-spec-gates.test.mjs` | **10 / 10 passed, 0 failed** |
| `npm --prefix backend test` | **196 passed, 0 failed, 4 skipped** (PG-gated) |
| `node --test tests/*.test.cjs` | **34 / 34 passed, 0 failed** |
| `python3 -m unittest discover -s deektop-agent -p "test_*.py"` | **26 / 26 passed** |
| `node website/check.mjs` | PASS |
| `javac --release 17` (`android-35/android.jar`, 13 Java files) | **13 / 13 compiled cleanly** |
| Playwright runtime voice checks (Chromium) | **PASS** (0 page errors) |
