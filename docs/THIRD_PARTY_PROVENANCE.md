# Third-Party Source Audit & Provenance

Review date: 2026-12-13  
Reviewer: EV Engineering Agent  
Policy: Every external repository was verified at its exact pinned commit SHA before extracting architecture patterns or adapting code. No code was copied from GPL-3.0, LGPL-3.0, AGPL-3.0, or unverified repositories.

## 1. Audited Upstream Repositories

| Repository | Pinned Commit SHA | Verified Licence at SHA | Copyright / Notice | EV Reuse Status |
| --- | --- | --- | --- | --- |
| `tokenarc/open-jarvis` | `04873998933830ce582018fe4664ebce5ec64d2f` | MIT | `Copyright (c) 2024 TokenArc` | Pattern adaptation only (ProviderFallbackChain, SelfHealingExecutor, SkillEngine/MCPManager, YouTube search skill) — clean-room JS/Java implementation for EV. |
| `joungminsung/OpenPhoneUse` | `474af3dc172fb3580f23f5e2a819eb62d79c866d` | MIT | `Copyright (c) 2026 joungminsung` | Pattern adaptation only (`ActionFact`, `StepObservations`, `ConfirmPolicyGate`, `MemoryRanker`, `ScreenToolSpecs`) — clean-room JS/Java implementation for EV. |
| `n1dlee/friday-mobile` | `292b5e56161666571881aa4917fc45c53d87a955` | MIT (speaker model CC BY 4.0) | `Copyright (c) 2026 n1dlee` | Pattern adaptation only (two-tier fast command router, voice lifecycle/barge-in concepts). Bundled speaker weights were NOT imported. |
| `AnaaySampat/jarvis` | `c67d35e84d29437ae826e26475fd736fbfe307e0` | MIT | `Copyright (c) 2026 JARVIS contributors` | Pattern adaptation only (`task-states.json` canonical state mapping, workflow checkpoints, schedule contracts). |
| `zai-org/Open-AutoGLM` | `86f55382982fb054e8fc98ca80609dff8a2cdc3c` | Apache-2.0 | `zai-org` | Architecture study only (multimodal phone action loop). No code or model weights imported. |
| `X-PLUG/MobileAgent` | `c4cd0a8f9ddedad24dd8a3daf3a56ca69343849f` | MIT | `Copyright (c) 2022 mPLUG` | Architecture study only (visual grounding/controller). No code or model weights imported. |
| `droidrun/mobilerun` | `4b9a333891656b9b23c36953ae10c890ed53e710` | MIT | `Copyright (c) 2025 Niels Schmidt` | Architecture study only (screen snapshot filters & macro replay concepts). |
| `tbckdev/PersonalJarvis` | `bfc177ad3c8f3a79b4433671cf5f8c0ec12e7406` | Apache-2.0 | `tbckdev` | Architecture study only (skill manifest structure). |
| `codeWithNitish01/OpenUltron` | `9012aef2c76dca707d1dc0cb2ef7dbfc441c50cb` | Apache-2.0 | `codeWithNitish01` (built on `open-jarvis/OpenJarvis`) | Investigated & verified. Desktop Python voice assistant built on Stanford's `open-jarvis/OpenJarvis` (`MIT`/`Apache-2.0`). Informed EV's fast deterministic local command path and voice barge-in design; no Python desktop runtime copied. |
| `judejulius/jarvis` | `7c06c99156a6bffe18a5e35f6b3e06a912b4e885` | GPL-3.0 | — | **Excluded from code reuse** (GPL-3.0). Studied architecture concepts only. |
| `AAswordman/Operit` | `a3613c86176c555dce34e0274c997e3ffdc4ad3e` | LGPL-3.0 | — | **Excluded from code reuse** (LGPL-3.0). Studied architecture concepts only. |
| `VadymYem/Jarvis` | `fec821ee5789fd62e8e64625645b442df8e5c396` | AGPL-3.0 | — | **Excluded from code reuse** (AGPL-3.0). Studied architecture concepts only. |
| `stanford-open-jarvis/OpenJarvis`, `SaurabhArt111/JARVIS-Android`, `Suyogpawate-lab/JARVIS`, `Krinry/Jarvis-android` | Unverified / 404 | Unverified | — | **Excluded** (identity/licence unverified at spec URLs; note Stanford OpenJarvis is hosted at `open-jarvis/OpenJarvis`). |

## 2. Per-File Adaptation Ledger

All implementations in EV are clean-room JavaScript/ESM and Java adaptations tailored to EV's existing `backend/agent/*`, `backend/automation.js`, `frontend/*`, and `android/app/src/main/java/com/evassistant/mobile/*` architecture. No verbatim upstream source files were copied.

| Component / Pattern | Upstream Reference & SHA | Licence | EV Destination | Tests Added | Review Date |
| --- | --- | --- | --- | --- | --- |
| Canonical task states & receipt schema (`TaskReceipt`, `operationId`, `unverified` restart recovery) | `AnaaySampat/jarvis` (`c67d35e8`) `contracts/ecosystem-v1/task-states.json`; `OpenPhoneUse` (`474af3dc`) `ActionFact.kt` | MIT | `backend/agent/engine.mjs`, `backend/agent/store.mjs`, `backend/agent/postgres-store.mjs`, `backend/agent/http.mjs` | `backend/agent/test/milestones-1-3.test.mjs` | 2026-12-13 |
| Snapshot ID, bounds & post-action screen observation | `OpenPhoneUse` (`474af3dc`) `StepObservations.kt`, `ScreenToolSpecs.kt`; `open-jarvis` (`04873998`) `SelfHealingExecutor.kt` | MIT | `android/.../EVAccessibilityService.java`, `android/.../AndroidCommandExecutor.java`, `backend/agent/tools/android.mjs` | `backend/agent/test/android-tools.test.mjs` | 2026-12-13 |
| Provider-neutral fallback chain & two-tier fast command router | `open-jarvis` (`04873998`) `ProviderFallbackChain.kt`; `friday-mobile` (`292b5e56`) `FridayAgent.kt`; `OpenUltron` (`9012aef2`) | MIT / Apache-2.0 | `backend/agent/providers.mjs`, `backend/agent/fast-router.mjs`, `backend/agent/engine.mjs` | `backend/agent/test/milestones-1-3.test.mjs` | 2026-12-13 |
| Memory metadata, expiry, recency+relevance ranking | `OpenPhoneUse` (`474af3dc`) `MemoryRanker.kt`; `open-jarvis` (`04873998`) `TaskWorkingMemory.kt` | MIT | `backend/agent/memory.mjs`, `backend/agent/store.mjs`, `backend/agent/postgres-store.mjs` | `backend/agent/test/milestones-4-6.test.mjs` | 2026-12-13 |
| Skill manifest normalization, MCP typed provider & safe read-only browser | `open-jarvis` (`04873998`) `SkillEngine.kt`, `MCPManager.kt`, `skills/open-youtube-search.json` | MIT | `backend/agent/skills-adapter.mjs`, `backend/agent/mcp-client.mjs`, `backend/agent/tools/browser.mjs` | `backend/agent/test/milestones-4-6.test.mjs` | 2026-12-13 |
| Durable schedule persistence, timezone/DST & idempotency | `AnaaySampat/jarvis` (`c67d35e8`) `core/src/schedule.rs`; `OpenPhoneUse` (`474af3dc`) `RoutineModule.kt` | MIT | `backend/automation.js`, `backend/agent/store.mjs`, `backend/agent/postgres-store.mjs`, `backend/agent/http.mjs` | `backend/agent/test/milestones-7-9.test.mjs` | 2026-12-13 |
| Canonical immutable approval digest binding | `OpenPhoneUse` (`474af3dc`) `ConfirmPolicyGate.kt` | MIT | `backend/agent/policy.mjs`, `backend/agent/engine.mjs`, `backend/agent/store.mjs`, `backend/agent/postgres-store.mjs` | `backend/agent/test/milestones-7-9.test.mjs` | 2026-12-13 |
