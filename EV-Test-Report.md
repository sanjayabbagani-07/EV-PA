# EV-PA Test Report

- **Date:** 2026-12-26
- **Working Copy:** `/home/antigravity/EV-PA-WORKING`
- **Original Baseline Preserved:** `/home/antigravity/EV-PA-ORIGINAL-BASELINE` (`95bec16`)
- **Android Package:** `com.evassistant.mobile` (`versionName = "0.6.2"`, `versionCode = 10`, exact 6 manifest permissions)

## Automated Test & Build Results

| Command / Verification | Result | Pass | Fail | Skip | Notes |
| --- | --- | ---: | ---: | ---: | --- |
| `npm --prefix backend test` (includes `../tests/*.test.cjs`, `agent/test/*.test.mjs`, and 13-scenario suite) | **PASSED** | 178 | 0 | 4 | 4 PostgreSQL tests skipped (`TEST_DATABASE_URL` unset in VM). |
| `python3 -m unittest discover -s deektop-agent -p "test_*.py"` | **PASSED** | 26 | 0 | 0 | Both desktop companion suites passed. |
| `node website/check.mjs` | **PASSED** | 1 | 0 | 0 | Relative URLs, reduced-motion, no extra mic permission verified. |
| `node --check frontend/ev-theme.js frontend/script.js backend/agent/engine.mjs backend/server.js` | **PASSED** | 4/4 | 0 | 0 | Zero syntax errors. |
| `javac --release 17 -cp /opt/android-sdk/platforms/android-35/android.jar` on all 12 Android Java files | **PASSED** | 12/12 | 0 | 0 | Compiled cleanly with scratch stubs for `BuildConfig`, `R`, and `ContextCompat`. Deprecation note emitted. |
| Headless Chromium (`playwright` + Chromium 1255) UI, CSS `:root`, 3D sphere pixel & 10-state transition test | **PASSED** | All | 0 | 0 | Verified `--ev-red: #ff3b46`, `--ev-blue: #4f86ff`, `Orbitron`, `mainPadTop: 4px`, zero JS runtime errors, `125,745` non-zero sphere pixels (`17,085` red, `81,813` blue), and all 10 interactive sphere states (`LISTENING`, `SPEAKING`, `PROCESSING`, `EXECUTING`, `AWAITING APPROVAL`, `COMPLETE`, `FAILED`, `BLOCKED`, `UNVERIFIED`, `CANCELLED`). |
| Headless Chromium Mobile (`390x844`) & Desktop (`1280x800`) layout overlap check | **PASSED** | 2/2 | 0 | 0 | Verified zero header clipping & zero composer overlap (`mobile: header.b=64 orb.t=72 sugg.b=515 comp.t=628.5`; `desktop: header.b=72 orb.t=82 sugg.b=559.5 comp.t=578`). Visually inspected both rendered screenshots. |
| `./gradlew :app:testDebugUnitTest :app:lintDebug :app:assembleDebug` | **BLOCKED (env)** | — | — | — | Upstream `repo.maven.apache.org` returned `HTTP 429 Too Many Requests` during transitive AGP 8.7.3 Maven artifact downloads; retry with `--max-workers=2` stalled >120s on the same rate limit. Not re-run in this phase since upstream Maven rate limit is external. |

## Issues Found & Fixed During Test-Fix-Retest Cycles
1. **CSS `:root` invalidation (`frontend/ev-theme.css:1`):** Stray `7` before opening comment broke all CSS variables. Fixed and verified in Chromium (`getComputedStyle`).
2. **Sphere overlapping welcome text (`frontend/overrides.css:64` vs `ev-theme.css`):** Caught by inspecting actual Chromium screenshots; fixed with `position: relative !important` on `#ev-reactor-dock`.
3. **Top of sphere clipped by fixed `.app-header`:** Caught by inspecting updated screenshots; fixed with `margin-top: calc(var(--header-h, 72px) + 6px) !important` (`68px` mobile).
4. **Desktop suggestion buttons clipped below composer at `1280x800`:** Caught by automated Playwright bounding-box assertion (`621.9px > 578px`); fixed by sizing desktop orb to `156px` and tightening `.welcome` rhythm (`559.5px <= 578px`).
5. **13-scenario test mock typo (`ev_remember` vs `save_memory`):** Fixed in Turn 1; `13/13` passing.

## Skipped Tests (4)
- `backend/agent/test/postgres-store.test.mjs` (3 tests) — `TEST_DATABASE_URL` not configured in VM.
- `backend/agent/test/server-integration.test.mjs` (1 live PG restart test) — `TEST_DATABASE_URL` not configured in VM.

## Physical-Device & External Service Status
- **Physical Android device testing:** **NOT RUN** (no USB device or emulator attached in this remote VM).
- **Live AI provider API calls:** **NOT RUN** (no provider API keys configured locally).
- **Production release APK signing:** **NOT RUN** (no `EV_RELEASE_*` keystore present).
- **Exact Android manifest permissions:** Verified unchanged (`6` permissions: `INTERNET`, `RECORD_AUDIO`, `POST_NOTIFICATIONS`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_MICROPHONE`, `FOREGROUND_SERVICE_MEDIA_PROJECTION`).
