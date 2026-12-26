# EV-PA Architecture Map

**Baseline Commit (read-only origin/main):** `e956f8683790e493a9f4a814a45d106c5c9526fa`  
**Android Package:** `com.evassistant.mobile` (`versionCode = 10`, `versionName = "0.6.2"`)  
**Working Copy:** Local only (`/home/antigravity/EV-PA-REBUILD-COPY`). GitHub untouched.

## System Dependency Map

```mermaid
flowchart TD
    User["User (Voice / Touch / Floating Emblem)"] --> Wake["WakeWordService.java (Foreground Mic + ASR + TTS)"]
    User --> Overlay["EVOverlay.java (Accessibility Floating Core)"]
    User --> Web["WebView UI (frontend/index.html, script.js, ev-theme.js/css)"]

    Overlay -->|"Talk / Inspect / Stop"| Main["MainActivity.java (WebView Shell + App TTS)"]
    Wake -->|"ACTION_COMMAND / ACTION_VOICE_STATE"| Main
    Main -->|"EVNative / EVAdvanced JS Bridge"| Web
    Main -->|"shouldInterceptRequest (opt-in EV_USE_BUNDLED_FRONTEND)"| Bundled["assets/ev-frontend/* (dev build only)"]
    Main -->|"HTTPS default EV_START_URL"| ProdWeb["https://ev-pa-frontend.vercel.app/"]

    Main -->|"appTts / WakeWordService"| Voice["VoiceClarity.java (en-IN / te-IN / hi-IN / en-US)"]
    Main -->|"deviceHeartbeat / poll"| Client["DeviceControlClient.java (Encrypted Credential Store)"]
    Client -->|"HTTPS JSON + ACK retry"| Backend["backend/server.js (HTTP API + CORS + Auth)"]

    Web -->|"HTTPS /api/agent/* + SSE"| Backend
    Backend --> Http["backend/agent/http.mjs (Owner Auth + Routes)"]
    Http --> Engine["backend/agent/engine.mjs (Single AgentEngine)"]
    Engine --> Fast["backend/agent/fast-router.mjs"]
    Engine --> Policy["backend/agent/policy.mjs + RiskGate.java"]
    Engine --> Registry["backend/agent/registry.mjs (Single ToolRegistry)"]
    Engine --> Providers["providers.mjs + gemini.mjs (Server-side keys)"]
    Engine --> Memory["memory.mjs (Provenance / Expiry)"]
    Engine --> Store["store.mjs / postgres-store.mjs"]
    Backend --> Auto["backend/automation.js (Single Scheduler)"]

    Client --> Exec["AndroidCommandExecutor.java"]
    Exec --> A11y["EVAccessibilityService.java (Single AccessibilityService)"]
    A11y --> Screen["ScreenCaptureService.java (MediaProjection, opt-in)"]
    A11y --> Overlay
```

## Preserved Singletons & Boundaries

- **Single Agent Engine:** `backend/agent/engine.mjs` (`AgentEngine`).
- **Single Tool Registry:** `backend/agent/registry.mjs`.
- **Single Accessibility Service:** `android/app/src/main/java/com/evassistant/mobile/EVAccessibilityService.java`.
- **Single Floating Overlay:** `android/app/src/main/java/com/evassistant/mobile/EVOverlay.java`.
- **Single Voice Service:** `android/app/src/main/java/com/evassistant/mobile/WakeWordService.java` (with direct `appTts` fallback inside `MainActivity.java` when `WakeWordService` is not running).
- **Single Shared TTS Helper:** `android/app/src/main/java/com/evassistant/mobile/VoiceClarity.java`.
- **Single Scheduler:** `backend/automation.js`.
- **Exact 6 Android Permissions:** Preserved in `android/app/src/main/AndroidManifest.xml`.
- **Server-Side Secrets Only:** Provider API keys (`GEMINI_API_KEY`, `OPENAI_API_KEY`, `OPENROUTER_API_KEY`, `GROQ_API_KEY`, `DEEPSEEK_API_KEY`, `ANTHROPIC_API_KEY`) stay strictly server-side.
