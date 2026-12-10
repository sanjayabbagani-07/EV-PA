# EV 2.0 Agent - Part 1

This backend runtime provides a bounded `Think -> Plan -> Validate -> Permission-check -> Execute -> Observe -> Verify` loop under the `/api/agent` namespace.

## Authentication

Agent routes use a separate owner passphrase and short-lived signed owner session:

- `EV_OWNER_PASSPHRASE`: at least 12 characters.
- `EV_SESSION_SECRET`: at least 32 characters.
- `EV_SESSION_TTL_HOURS`: optional, 1-72 hours; defaults to 12.

`POST /api/agent/login` exchanges the passphrase for a bearer session token. This is separate from `EV_API_TOKEN`, which continues to protect the existing admin and provider-management routes.

## API

- `GET /api/agent/status`
- `POST /api/agent/providers/test`
- `GET /api/agent/tools`
- `POST /api/agent/vision`
- `POST /api/agent/tasks`
- `GET /api/agent/tasks`
- `GET /api/agent/tasks/:id`
- `POST /api/agent/tasks/:id/cancel`
- `GET|POST /api/agent/routines`
- `GET|DELETE /api/agent/routines/:id` (deletion only after cancellation/completion)
- `POST /api/agent/routines/:id/{pause,resume,cancel}`
- `POST /api/agent/approvals/:id`
- `GET /api/agent/memory`
- `POST /api/agent/memory/delete`
- `POST /api/agent/devices/pairings` (owner session; one-time, five-minute code)
- `GET /api/agent/devices` and `POST /api/agent/devices/:id/revoke` (owner session)
- `POST /api/agent/device/pair` (one-time code exchange; returns a device credential once)
- `GET|POST /api/agent/device/status`, `POST /api/agent/device/disconnect`, and `GET /api/agent/device/commands/next` (paired Android credential)
- `POST /api/agent/device/commands/:id/result` (paired Android credential; one result per dispatched command)

Every task, approval, memory, provider diagnostic, vision request, and routine operation is owner-scoped. Consequential tools remain paused until the exact approval is approved by the authenticated owner. Approvals are single-use and expire. Identical side-effecting tool calls are fingerprinted per task before execution to prevent repeats; there is no cross-task deduplication.

Routines accept a first run time from one minute to one year in the future, then optionally repeat at fixed 24-hour or 7-day intervals. They run through the same agent and approval gates. The scheduler starts with the backend runtime and requires that process to remain running; PostgreSQL deployments claim due work with row locking. Run history is bounded. Repeats are elapsed-time intervals, not local-time/DST-aware schedules.

Android pairing codes are stored as SHA-256 hashes, expire after five minutes, and are single-use. Device bearer credentials are random 256-bit values; only their SHA-256 hashes are stored server-side. The Android app encrypts its credential with an Android Keystore AES-GCM key. A device is considered connected when its last authenticated status check is no more than 90 seconds old.

The Android tool registry sends allow-listed app discovery, app/URL launch, back navigation, and accessibility actions through a single-use command queue to the paired connected device. Accessibility operations require the service to be manually enabled by the user. Visible-state requests are explicit, bounded, and exclude editable field values. Device-originated results are size/type validated before returning to the tool caller. Launch results verify intent acceptance, not that an application completed loading.

## Built-in tools

Part 1 includes current time, weather, Hacker News, optional Tavily web search, and owner-approved saved memory. Tool arguments are schema-validated, tools have allowlisted implementations and timeouts, and tool output is treated as untrusted data.

An unambiguous single-step Android app launch (for example, `Open Calculator`) is routed directly through the same registry, availability, and policy checks without a model call. Multi-step requests are not routed this way; Android's existing exact/unique app matcher returns candidate choices instead of guessing when a name is ambiguous.

The browser adapter reports `not_configured`. Android actions are available only through the authenticated device command channel and the registered `android.*` tools; they are not simulated when no paired device is connected.

## Persistent storage

Production uses PostgreSQL when `DATABASE_URL` is configured. The backend applies ordered, idempotent schemas from `agent/migrations/` at startup under a transaction-scoped migration lock. Tasks, approvals, memories, one-time pairing codes, device credential hashes, pending Android commands, conversations, and messages are owner-scoped in the database; credential plaintext is never stored. Conversation messages are retained until the owner explicitly deletes the conversation. Configure the managed PostgreSQL connection URL as a private Render environment variable, then verify `/api/agent/status` reports `persistence.durable: true`.

Without `DATABASE_URL`, the development/test `InMemoryStore` remains available, but its status reports `durable: false`; saved personal memories are refused instead of being presented as permanent. Production data never uses Render's temporary filesystem.

## Provider configuration

The agent uses a normalized tool-calling contract for Gemini, Anthropic, and OpenAI-compatible chat-completions endpoints. Provider credentials and endpoint configuration are read only from backend environment variables; the authenticated status route exposes provider names, model names, and configured flags, never credentials or custom endpoint URLs.

- `EV_MODEL_PROVIDER`: `gemini` (default), `anthropic`, or `openai`.
- `EV_MODEL_FALLBACKS`: optional comma-separated provider order, for example `anthropic,openai`. Fallback is attempted only for retryable provider failures and is disabled after a side-effecting tool has run.
- `GEMINI_API_KEY` / `GEMINI_MODEL`: Gemini credentials and optional model override.
- `ANTHROPIC_API_KEY` / `ANTHROPIC_MODEL`: Anthropic credentials and optional model override.
- `OPENAI_API_KEY` / `OPENAI_MODEL`: OpenAI-compatible credentials and optional model override.
- `OPENAI_BASE_URL`: optional OpenAI-compatible API base URL; defaults to `https://api.openai.com/v1`. HTTPS is required except for loopback HTTP endpoints used by a locally hosted backend.

The provider adapters support tool calling and explicitly requested image analysis, but not streaming. Image analysis is owner-authenticated, tool-free, size-limited, and not recorded as a task. `POST /api/agent/providers/test` makes a minimal upstream request and returns no credential or endpoint data. There is no bundled on-device model runtime or persistent credential manager. An OpenAI-compatible loopback endpoint works only when the backend can reach that local server; it does not make the Android app independently offline-capable. Do not put keys in frontend configuration, APK resources, task history, or logs. `TAVILY_API_KEY` remains optional for web search.
