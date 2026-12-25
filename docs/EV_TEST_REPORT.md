# EV Test Report (Milestone 10)

- **Date:** 2026-12-13
- **Command run:** `npm test` in `backend/` (`node --test ../tests/*.test.cjs agent/test/run-all.mjs`)
- **Result summary:** **125 total tests — 122 passed, 0 failed, 3 skipped** (`TEST_DATABASE_URL` not configured on host).

## 1. Execution Breakdown by Verification Layer

| Layer | Status | Passed / Total | Notes |
| --- | --- | --- | --- |
| **Automated Backend & Config Tests** | **Passed** | 122 / 122 active | Covers release config, frontend chat/storage, engine budgets, receipts, idempotency, restart `unverified` recovery, approval digest binding, provider abstraction & fallback, fast router, memory ranking/expiry/controls, skills/MCP/SSRF-safe browser, DST/timezone scheduler, opt-in notification redaction, YouTube workflow (mocked device), and security/owner-isolation tests. |
| **Live PostgreSQL Integration Tests** | **Skipped** | 0 / 3 skipped | Skipped automatically when `TEST_DATABASE_URL` is unset (`postgres-store.test.mjs` and `server-integration.test.mjs` restart test). Mock-pool `PostgresStore` error-surfacing test passed. |
| **Android Gradle Build & Lint** | **Blocked / Not Run Locally** | — | Android SDK 35, `gradle`, and `adb` are not installed on this Windows host. Static release-config tests (`tests/android-release-config.test.cjs`) and Java source contract checks (`milestone-2.test.mjs`, `milestone-5.test.mjs`) passed. Pre-existing baseline APK remains at `build-artifacts/EV-release.apk`. |
| **Emulator / Physical Device Tests** | **Pending Physical Device** | — | No Android emulator or physical Motorola device connected via ADB on this host. Real-device acceptance checklist is documented in `docs/EV_RELEASE_GUIDE.md`. |

## 2. Test Coverage Matrix

- **Milestone 1 (`milestone-1.test.mjs`):** Step receipts (`ToolReceipt`), `canonicalStatus`, `stepPlan`, `checkpoint`, HTTP & engine `idempotencyKey`, approval argument mutation rejection (`APPROVAL_DIGEST_MISMATCH`), cancellation clearing queued effects, restart recovery marking in-flight side-effect tasks `unverified`.
- **Milestone 2 (`milestone-2.test.mjs` & `android-tools.test.mjs`):** Fresh `snapshotId` tracking, `STALE_SNAPSHOT` rejection without device dispatch, `commandId` & `postObservation` propagation, `EVAccessibilityService.java` & `AndroidCommandExecutor.java` contract checks.
- **Milestone 3 (`milestone-3.test.mjs`):** OpenAI-compatible & Anthropic provider adapters, server-side key isolation, pre-side-effect fallback vs post-side-effect fallback prohibition, deterministic fast router (`get_time`, `android.open_app`).
- **Milestone 4 (`milestone-4.test.mjs`):** Memory metadata (`type`, `source`, `confidence`, `importance`, `expiresAt`, `lastUsedAt`, `provenance`), ranking, TTL expiry filtering, disable/enable toggle, search & update HTTP endpoints, sensitive filtering, cross-owner isolation.
- **Milestone 5 (`milestone-5.test.mjs`):** Single foreground microphone `WakeWordService`, channel ID `ev_wake_word`, `AudioFocusRequest`, TTS `onBeginningOfSpeech` barge-in, push-to-talk `ACTION_PUSH_TO_TALK`, `en-IN`/`te-IN` support, runtime permission revocation handling.
- **Milestone 6 (`milestone-6.test.mjs`):** Normalized `ToolDefinition` manifests, owner disablement, `McpClient` HTTPS allowlists & description sanitization, `browser.read_page` SSRF/redirect/download blocking and `untrusted` isolation.
- **Milestone 7 (`milestone-7.test.mjs`):** `America/New_York` spring-forward & fall-back DST math, schedule persistence, slot idempotency duplicate prevention, missed-run count, pause/resume/cancel, `safeRetry` backoff.
- **Milestone 8 (`milestone-8.test.mjs`):** Opt-in notification gate (`NOTIFICATION_OPT_IN_REQUIRED`), OTP/payment redaction, revocation clearing, two-stage YouTube workflow (`search` -> observed results -> owner approval -> `play_selected` -> playback control verification).
- **Milestone 9 (`milestone-9.test.mjs`):** Canonical approval digest binding, prompt-injection isolation across browser/screen/MCP/notifications, owner isolation on schedules/tasks/memories, `.env.example` secret scan.
