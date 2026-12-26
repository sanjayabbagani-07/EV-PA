# EV-PA Source Research and Open-Source Mapping

> **Strict License Compliance:** Zero code was copied from **SpaceJump (AGPL-3.0)** or **Jarvis-android (All Rights Reserved / Proprietary)**. SpaceJump was studied purely for clean-room architectural patterns. MIT and Apache-2.0 references remain compatible with attribution (`THIRD_PARTY_LICENSES/Apache-2.0.txt`).

## Reference Repositories Inspected (Read-Only)

| Repository | Exact Commit SHA | License | Decision |
|---|---|---|---|
| `https://github.com/ManiraM-1/spacejump` | `3d4ee180813a750fd9b04d66146d8ba85b069984` | **AGPL-3.0** | **Clean-room concept study only — NO code copied** |
| `https://github.com/colonelpanic8/freefall` | `b563e18b30a199458174d64e7008b0f830de1536` | **MIT** | Compatible reference (voice/TTS/overlay concepts) |
| `https://github.com/imoonkey/closepaw` | `75dae2653f5a6b25d5df51ee7008b0f830de1536` | **Apache-2.0** | Compatible reference (permission/overlay policy concepts) |
| `https://github.com/Hello-RajatRJ/lucy_mobile` | `c917be80bcb603adccf4e526df2e50ecfc3f1af8` | **MIT** | Compatible reference (orb state visual concepts) |
| `https://github.com/krinry/Jarvis-android` | `351eef783f967cfd270d004a08ddefcf29a62554` | **All Rights Reserved** | **REJECTED** — proprietary license |

## Exact 9 SpaceJump Source Files Mapped to EV-PA

| Reference File | Lines | Class / Function | Capability | Existing EV Destination | Decision & Adaptation |
|---|---:|---|---|---|---|
| `app/src/main/java/com/spacejump/app/agent/Pilot.kt` | 1082 | `Pilot`, `onHeard`, `hushNow`, `awaitGate`, `begin`, `start`, `say` | Round-based mission loop, barge-in gating while speaking, `speaksTelugu` fallback notice, repeat-speech quiet window, status questions | `backend/agent/engine.mjs` + `WakeWordService.java` + `frontend/script.js` | **B (Clean-room concept):** EV keeps its server-authoritative `AgentEngine` + receipt ledger; added honest `tts_lang_missing` notice (including `te-IN`) and voice-task acknowledgement/final speech playback without copying Kotlin code. |
| `app/src/main/java/com/spacejump/app/agent/AgentStatus.kt` | 17 | `enum class Phase`, `AgentStatus`, `Halt` | Explicit phase enum (`IDLE`, `LISTENING`, `THINKING`, `ACTING`, `CONFIRMING`, `DONE`, `ERROR`) | `frontend/ev-theme.js`, `frontend/script.js`, `EVOverlay.java` | **B (Clean-room concept):** EV preserves `EVOverlay.State` (`IDLE`, `LISTENING`, `THINKING`, `EXECUTING`, `STOPPED`) and adds truthful `understanding`, `planning`, `completed`, `failed`, `cancelled`, `tts_error`, `tts_lang_missing` badges. |
| `app/src/main/java/com/spacejump/app/model/Planner.kt` | — | `OpenRouterPlanner` | SSE streaming planner, retry pre-output `Retryable` errors only, connection warm-up | `backend/agent/providers.mjs` + `backend/agent/gemini.mjs` | **C (Retain EV):** EV already supports Gemini, OpenAI, OpenRouter, Groq, DeepSeek, and Anthropic server-side with malformed tool-call detection and retryable `MODEL_EMPTY`. |
| `app/src/main/java/com/spacejump/app/model/Move.kt` | 47 | `sealed interface Move`, `markedSensitive`, `label` | Typed action hierarchy with explicit sensitivity flag and user-facing label | `backend/agent/schema.mjs` + `backend/agent/policy.mjs` + `AndroidCommandExecutor.java` | **C (Retain EV):** EV already validates typed tool schemas, risk policy, owner approval digests, and `RiskGate.java` (including Indic risky verbs). |
| `app/src/main/java/com/spacejump/app/model/MoveStream.kt` | — | Brace-depth JSON extractor | Incremental parsing of streamed model actions | `backend/agent/engine.mjs` + `frontend/script.js` SSE consumer | **C (Retain EV):** EV streams task state over SSE (`/api/agent/tasks/:id/stream`) with polling fallback. |
| `app/src/main/java/com/spacejump/app/phone/PhoneControl.kt` | — | `PhoneControl` interface | Clean phone abstraction (`capture`, `perform`, `fingerprint`, `waitQuiet`, `installedApps`) | `backend/agent/tools/android.mjs` + `AndroidCommandExecutor.java` | **C (Retain EV):** EV already isolates device control behind `DeviceControlClient` + `AndroidCommandExecutor` + `EVAccessibilityService`. |
| `app/src/main/java/com/spacejump/app/phone/AccessibilityPhone.kt` | 560 | `AccessibilityPhone`, `checkWindows`, `checkPackage`, `checkNode`, `capture`, `perform`, `type` | Fail-closed protected-app guard, password field refusal, `SET_TEXT` replacement, gesture completion verification | `EVAccessibilityService.java` + `AndroidCommandExecutor.java` + `RiskGate.java` | **C (Retain EV):** EV already enforces `FLAG_REPORT_VIEW_IDS`, `resolveElementLabel`, `findNodesBySnapshot`, `field.refresh()`, password/sensitive-target refusal, and screen-diff verification without copying AGPL code. |
| `app/src/main/java/com/spacejump/app/phone/ScreenReader.kt` | — | `ScreenReader` | Compact bounded element extraction, largest-scroller tracking, resource-id refs | `EVAccessibilityService.java` | **C (Retain EV):** EV already performs bounded node tree snapshots with `eventTypes = 0` (on-demand only, no passive surveillance). |
| `app/src/main/java/com/spacejump/app/service/SpaceJumpService.kt` | — | `SpaceJumpService` | Single `AccessibilityService` owning session scope, overlay, speech | `EVAccessibilityService.java` + `EVOverlay.java` + `WakeWordService.java` | **C (Retain EV):** EV intentionally preserves separate user-visible `WakeWordService` (microphone FGS) and `EVAccessibilityService` (accessibility overlay) to respect Android permission boundaries. |

## Additional Compatible References

| Reference | File Inspected | Capability | EV Destination | Decision |
|---|---|---|---|---|
| `colonelpanic8/freefall` (MIT) | `FreefallTts.kt`, `MicrophoneLevel.kt`, `FreefallHudOverlay.kt` | Audio-level reactivity, clean TTS lifecycle, floating HUD state | `VoiceClarity.java`, `WakeWordService.java`, `MainActivity.java`, `frontend/ev-theme.js` | **B (Adapted concept):** Real `rmsDb` wave on 3D orb, 140ms inter-sentence pauses, audio focus management. |
| `imoonkey/closepaw` (Apache-2.0) | `OverlayLocationPolicy.kt`, `VoicePermissionGate.kt` | Edge-snapping overlay bounds, explicit mic permission gate | `EVOverlay.java`, `WakeWordService.java`, `MainActivity.java` | **B (Adapted concept):** `180ms ValueAnimator` snap, `permissionRevoked` flag preserved across `onDestroy()`. |
| `Hello-RajatRJ/lucy_mobile` (MIT) | `src/components/VoiceOrb.tsx` | Multi-state reactive assistant sphere | `frontend/ev-theme.js`, `frontend/ev-theme.css` | **B (Adapted concept):** Original 3D Canvas holographic EV sphere with red/blue lighting and official EV emblem. |
| `krinry/Jarvis-android` (All Rights Reserved) | `LICENSE` only | N/A | N/A | **D (Rejected):** Proprietary license; zero source adapted. |
