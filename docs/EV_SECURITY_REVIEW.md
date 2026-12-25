# EV Security & Privacy Review (Milestone 9)

- **Review date:** 2026-12-13
- **Scope:** Backend agent runtime, HTTP API, Android companion app (`com.evassistant.mobile`), frontend web client, MCP/browser adapters, automation scheduler, notifications, and memory store.

## 1. Threat Model by Input Source

| Untrusted Input Source | Threat | Mitigations Implemented & Verified |
| --- | --- | --- |
| **LLM responses** | Arbitrary tool dispatch, parameter smuggling, runaway loops, false completion claims | Strict JSON-schema subset (`schema.mjs` rejects unknown keys), `ToolRegistry` allowlist, bounded `maxSteps`/`maxToolCalls`/`runBudgetMs`, `sideEffects` require `verified === true` for `succeeded`, central `policy.mjs` gating. |
| **Android screen / Accessibility tree** | Prompt injection in app labels, credential/OTP harvesting, stale UI tap after transition | `eventTypes = 0` (on-demand only, no continuous screen telemetry), password & sensitive-field exclusion in `EVAccessibilityService.java`, `expected_snapshot_id` + `STALE_SNAPSHOT` rejection, wrapped in `untrusted_data` with secret redaction. |
| **Web / Safe Browser pages** | SSRF to localhost/cloud metadata, redirect smuggling, malicious JS/downloads, prompt injection | `browser.mjs` enforces HTTPS-only, blocks private/loopback/link-local IPs & embedded URL credentials, validates redirects (`redirect: 'manual'`), blocks binary downloads, strips `<script>`/`<style>`, caps text, wraps as `untrusted: true`. |
| **MCP servers & external skills** | Malicious tool descriptions injecting policy overrides, oversized output, invalid schemas | `McpClient` requires HTTPS public endpoints & tool allowlists, validates `inputSchema` with `assertValidSchema`, strips policy-override directives from descriptions, enforces `timeoutMs` & `MAX_RESULT_CHARS`, redacts output, treats output as untrusted. |
| **Notifications** | Silent background collection, OTP/payment leakage, notification text triggering privileged tools | `notifications.mjs` + `http.mjs` enforce explicit opt-in (`enabled && allowContextRead`), clear stored items on disable, redact OTP/verification/payment strings before storage, mark `untrusted: true`. |
| **Client / Network requests** | Approval replay, argument tampering after approval, cross-owner access, brute force | Single-use atomic `claimApproval`, immutable SHA-256 `digest` bound to `{ownerId, taskId, callId, tool, canonicalArgs, target, expiresAt}`, HMAC-SHA256 bearer auth, rate limiting (`loginLimiter`, `globalLoginLimiter`, `taskLimiter`, `pairingLimiter`), strict owner-ID filtering across all store queries. |

## 2. Secret & Credential Hygiene

- Provider keys (`GEMINI_API_KEY`, `OPENAI_API_KEY`, `GROQ_API_KEY`, `ANTHROPIC_API_KEY`, `TAVILY_API_KEY`) live strictly server-side (`engine.env` / `engine.toolEnv`) and never enter `frontend/`, `android/`, prompts, or HTTP responses.
- `DeviceCredentialStore.java` encrypts the paired Android device token using `AndroidKeyStore` AES-GCM (`NoPadding`, randomized IV).
- `redact.mjs` strips Google, OpenAI, Anthropic, Groq, Tavily keys, Bearer tokens, JWTs, EV session tokens, and 13–19 digit card numbers from logs, task previews, and tool outputs.
- `.env.example` provides documented placeholders with zero live secrets.

## 3. Remaining External Dependencies & Operational Recommendations

- Configure `DATABASE_URL` with PostgreSQL TLS in production so tasks, approvals, schedules, devices, and memories survive restarts.
- Configure `EV_RELEASE_STORE_FILE` / passwords via secure CI secrets (never committed in repo) when building signed release APKs.
- Keep `ALLOWED_ORIGIN` restricted to the exact deployed frontend HTTPS origin.
