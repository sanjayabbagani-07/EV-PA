# EV Architecture Map (Milestone 0)

All upgrades extend the **single coherent EV system** without introducing duplicate engines, accessibility services, device channels, memory databases, or schedulers.

```
+-------------------------------------------------------------------------+
| Android App (com.evassistant.mobile)                                    |
|  - MainActivity.java (Trusted HTTPS WebView + EVNative/EVAdvanced)      |
|  - WakeWordService.java (Single foreground mic service, AudioFocus,     |
|    VAD/barge-in, push-to-talk, en-IN / te-IN TTS)                       |
|  - EVAccessibilityService.java (Single on-demand AccessibilityService,  |
|    snapshotId, redacted node tree, bounds, stale-ref rejection)         |
|  - AndroidCommandExecutor.java (App launch + post-launch verification,  |
|    URL open, UI action dispatch, bounded recovery, structured receipts) |
|  - DeviceControlClient.java + DeviceCredentialStore.java (Keystore      |
|    AES-GCM token, single authenticated polling & result channel)        |
+------------------------------------+------------------------------------+
                                     | HTTPS (/api/agent/device/*)
                                     v
+-------------------------------------------------------------------------+
| Node.js Backend (backend/server.js -> ESM Agent Runtime)                |
|  - backend/agent/http.mjs (Owner auth, device API, tasks, approvals,    |
|    memory, conversations, schedules, skills/MCP, notifications)         |
|  - backend/agent/engine.mjs (Single bounded loop:                       |
|    Observe -> Plan -> Validate -> Authorize -> Act -> Observe -> Verify)|
|  - backend/agent/fast-router.mjs (Deterministic fast path, policy-gated)|
|  - backend/agent/providers.mjs + gemini.mjs (Provider-neutral adapter:  |
|    Gemini + OpenAI-compat + Anthropic-compat; safe pre-effect fallback) |
|  - backend/agent/policy.mjs (Single ALLOW/ASK/DENY + approval digest)   |
|  - backend/agent/registry.mjs + schema.mjs (Normalized ToolDefinition,  |
|    strict schema validation, timeouts, output caps)                     |
|  - backend/agent/tools/android.mjs (Phone control & YouTube workflow)   |
|  - backend/agent/tools/builtin.mjs + browser.mjs (Safe read-only web)   |
|  - backend/agent/skills-adapter.mjs + mcp-client.mjs (Unified skills)   |
|  - backend/automation.js (Single durable scheduler & routine runner)    |
|  - backend/agent/store.mjs + postgres-store.mjs + migrations/001..003   |
|    (Single owner-scoped persistence layer for tasks, receipts,          |
|     approvals, memories, devices, commands, schedules, notifications)   |
+------------------------------------+------------------------------------+
                                     ^
                                     | HTTPS (/api/agent/*, /api/chat)
+------------------------------------+------------------------------------+
| Mobile-First Frontend (frontend/index.html, script.js, connectors.html) |
|  - Dark EV Arc-Reactor UI (red & blue, no purple gradients)             |
|  - Conversation + Voice + Task Receipts + Exact Approval UI             |
|  - Memory Manager (view/edit/delete/disable + provenance)               |
|  - Schedule/Routine Manager + Opt-in Notification Settings              |
+-------------------------------------------------------------------------+
```

## Preserved Contracts (Non-Negotiable)
- Android package ID: `com.evassistant.mobile`
- Existing `/api/health`, `/api/chat`, `/api/command`, `/api/tools`, `/api/skills`, `/api/connectors/status`, `/api/google/oauth/*`, `/api/agent/*` routes remain backward-compatible.
- Existing `ev_agent_records`, `ev_conversations`, `ev_conversation_messages` tables preserved; new fields/kinds added backwards-compatibly via `003_agent_extensions.sql`.
- Existing `EV_API_TOKEN`, `EV_SESSION_SECRET`, `EV_OWNER_PASSPHRASE` auth boundaries preserved and strengthened.
