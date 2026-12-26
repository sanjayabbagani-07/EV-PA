# EV-PA Architecture

EV-PA preserves a **single unified architecture** across Android, Web Frontend, Node.js Backend, and Python Desktop Companion — with zero duplicate agent engines, accessibility services, pairing channels, or schedulers.

```mermaid
flowchart TD
    User["User (Web / Android / Desktop)"] --> App["EV Frontend (frontend/index.html, script.js, ev-theme.js)"]
    User --> Site["Product Site (website/src -> index.html, assets/ev-site/)"]
    App --> HUD["Circular EV Reactor HUD (standby / listening / thinking / speaking / approval / executing / failed / blocked / unverified / cancelled)"]
    App <-->|"HTTPS + Signed Bearer Owner Token / SSE"| Server["Node.js Backend (backend/server.js)"]
    App <-->|"EVNative / EVAdvanced Bridges"| Android["Android Companion (com.evassistant.mobile)"]

    subgraph AndroidApp["Android App (Exact 6 Permissions)"]
        Android --> Main["MainActivity (Trusted HTTPS WebView, Crash Log, Direct TTS, Contact Dialer)"]
        Android --> Voice["WakeWordService + VoiceClarity + OwnerVoiceProfile (Echo-safe Barge-in, Telugu/English/Hindi)"]
        Android --> A11y["EVAccessibilityService + EVOverlay (50 element refs, Snapshot IDs, Floating Emblem)"]
        Android --> Exec["AndroidCommandExecutor + DeviceControlClient + DeviceCredentialStore (Keystore AES-GCM)"]
        Android --> Screen["ScreenCaptureService (Opt-in MediaProjection, Luma Gate, Sensitive Screen Block)"]
    end

    subgraph BackendCore["Single Unified Backend Runtime"]
        Server --> HTTP["Agent HTTP API (backend/agent/http.mjs)"]
        HTTP --> Engine["AgentEngine (Observe -> Plan -> Validate -> Authorize -> Act -> Observe -> Verify)"]
        Engine --> Router["Fast Router + Decider (English & Telugu deterministic commands, obfuscation guard)"]
        Engine --> Providers["Provider Chain (Gemini, OpenAI, OpenRouter, Groq, DeepSeek, Anthropic)"]
        Engine --> Policy["Policy & Risk Gate (ALLOW / CONFIRM / DENY, SHA-256 Approval Digest)"]
        Engine --> Tools["Single ToolRegistry (Android, Builtin, Browser, YouTube, Skills, MCP)"]
        Engine --> Store["PostgresStore (Migrations 001-004) / InMemoryStore (Honest Durability Flag)"]
        Server --> Sched["Single Scheduler (backend/automation.js)"]
    end
```

## Core Contracts & Safety Boundaries

1. **Android Identity & Least Privilege:**
   - Package ID: `com.evassistant.mobile` (`versionCode = 10`, `versionName = "0.6.2"`).
   - Permissions (exact 6): `INTERNET`, `RECORD_AUDIO`, `POST_NOTIFICATIONS`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_MICROPHONE`, `FOREGROUND_SERVICE_MEDIA_PROJECTION`.
   - No `READ_CONTACTS`, `CALL_PHONE`, or `SYSTEM_ALERT_WINDOW` added; floating emblem uses `TYPE_ACCESSIBILITY_OVERLAY`.
2. **Server-Side Secrets Only:**
   - Provider API keys (`GEMINI_API_KEY`, `OPENAI_API_KEY`, `OPENROUTER_API_KEY`, `GROQ_API_KEY`, `DEEPSEEK_API_KEY`, `ANTHROPIC_API_KEY`, `TAVILY_API_KEY`) stay strictly server-side.
   - `validateProviderBaseUrl()` enforces HTTPS (loopback HTTP only) without credentials, query, or fragment.
3. **Truthful Execution Receipts & Epistemic States:**
   - Unified 9-state task model: `pending`, `running`, `waiting_for_approval`, `succeeded`, `partially_succeeded`, `failed`, `blocked`, `cancelled`, `unverified`.
   - Side-effecting actions count as `succeeded` only when `ok === true` and `verified === true`.
   - Missing receipts or unconfirmed foreground launches never claim success.
   - Task-level SHA-256 `sideEffectFingerprint` blocks duplicate side-effecting calls while releasing fingerprints only for definitive pre-dispatch failures (`STALE_SNAPSHOT`, `ACCESSIBILITY_REQUIRED`, etc.) so bounded recovery succeeds.
4. **Memory Lifecycle & Graceful Degradation:**
   - Epistemic categories (`confirmed_fact`, `user_preference`, `temporary_task`, `model_inference`, `unverified_observation`) with provenance, confidence, expiry, owner approval, and owner correction.
   - Sensitive data refused via `looksSensitive()`.
   - When memory storage is unavailable, tasks continue honestly with `memoryStatus.degraded = true`, `/api/chat` sets `memoryUnavailable: true`, and memory endpoints return `503 MEMORY_UNAVAILABLE`.
5. **Restart Recovery:**
   - On initialization, `PostgresStore.recoverInterruptedTasks()` (and `InMemoryStore.recoverInterruptedTasks()`) converts interrupted `queued`/`running`/`planning`/`verifying` tasks to `unverified` (`UNCERTAIN_SIDE_EFFECT_ON_RESTART`) or `failed` (`BACKEND_RESTARTED`), clears `_internal`, records an interruption receipt, and expires any orphaned `pending` approvals.
6. **Third-Party Licensing:**
   - Existing `THIRD_PARTY_NOTICES.md` and `THIRD_PARTY_LICENSES/Apache-2.0.txt` preserved unchanged. No new third-party dependencies or external code were copied.
