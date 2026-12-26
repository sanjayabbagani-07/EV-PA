# EV-PA Security and Reliability Report

## Security Controls Audited & Preserved

1. **Android WebView Hardening (`MainActivity.java`):**
   - `setAllowFileAccess(false)`, `setAllowContentAccess(false)`, `setAllowFileAccessFromFileURLs(false)`, `setAllowUniversalAccessFromFileURLs(false)`.
   - `setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW)`.
   - `setSafeBrowsingEnabled(true)`.
   - `EVNative` and `EVAdvanced` bridges strictly gated by `isTrustedCurrentPage()` (exact HTTPS origin + path prefix).
   - New `shouldInterceptRequest()` bundled-frontend dev path (`EV_USE_BUNDLED_FRONTEND`, default `false`) enforces `GET`-only, `isTrustedPage(u)`, rejects `..`, `\`, `\0`, leading `/`, and returns `Cache-Control: no-store`.
   - Crash recorder redacts API key patterns (`AIza`, `sk-`, `gsk_`, `tvly-`) before saving locally.
2. **Android Permissions & Device Security:**
   - Exact **6** `<uses-permission>` entries preserved in `AndroidManifest.xml`.
   - `DeviceCredentialStore.java` retains encrypted storage and `CredentialCorruptedException`.
   - `DeviceControlClient.java` validates UUID `commandId` before execution, deduplicates via `completedCommands`, separates `controlExecutor` and `commandExecutor`, and retries ACKs.
   - `EVOverlay.java` uses `setFilterTouchesWhenObscured(true)`, `finally { confirming = false; }`, and owner long-press emergency stop.
   - `EVAccessibilityService.java` keeps `info.eventTypes = 0` (no passive screen monitoring).
   - `RiskGate.java` guards risky English and Telugu/Indic actions.
3. **Backend API & Agent Security:**
   - All provider secrets remain strictly server-side; zero secrets in frontend, Android APK, or `git diff` (`ZERO_SECRETS_IN_DIFF`).
   - Owner token authentication, CORS allowlist (`https://ev-pa-frontend.vercel.app`), brute-force throttle + global login cap preserved.
   - Approval gates require explicit owner decision for sensitive actions; `background_speaker` attribution blocks privileged actions.
   - Single-task `actionFingerprints` duplicate-action guard preserved (with pre-dispatch release on definitive pre-dispatch errors).
   - `save_memory` refuses secrets and refuses to claim persistence when durable storage is unavailable.
   - Secret redaction verified (`redact` test passing).

## Reliability Highlights

- Malformed provider tool calls detected across Gemini, OpenAI-compatible, and Anthropic adapters (`MODEL_EMPTY` retryable where safe).
- Graceful degradation when memory store is unavailable (`task.memoryStatus`, HTTP `503 MEMORY_UNAVAILABLE`).
- Orphaned `pending` approvals expired on `recoverInterruptedTasks()`.
- Expired memories excluded from PG quota count and pruned on `sweep()`.
- Truthful terminal states & receipts (`completed`, `partial`, `failed`, `blocked`, `cancelled`, `unverified`, `timed_out`, `expired`).
- Full `evVoiceState` integrity preserved after fixing `setVoiceModeStatus()` clobbering bug.
