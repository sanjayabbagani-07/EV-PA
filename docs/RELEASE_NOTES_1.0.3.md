# EV-PA 1.0.3 Release Notes (Source Integration)

## Versioning

- **Source integration package:** `1.0.3`
- **Android application identity:** `com.evassistant.mobile` (app label `EV`)
- **Android release identifiers (unchanged from v0.6.0 baseline):** `versionCode = 8`, `versionName = "0.6.0"`
  - *Note: `versionCode`/`versionName` were intentionally left unchanged because no new signed release APK was built in this run (signing keystore secrets are not configured in this environment). Bump to `versionCode = 9` / `versionName = "0.6.1"` when building the next signed release APK via `android-release.yml`.*

## Summary of Changes Integrated Into `sanjayabbagani-07/EV-PA`

- Promoted the authoritative unpublished EV-PA unified agent architecture onto branch `release/ev-pa-unified-1.0.3` (11 Android Java classes, `EVOverlay` with `TYPE_ACCESSIBILITY_OVERLAY`, `OwnerVoiceProfile`, `ScreenCaptureService`, `RiskGate`, 9-state `taskState`, epistemic memory, EN/TE fast router, unified skills adapter, MCP client, SSRF-safe browser, YouTube workflow, SSE task streaming, DST-aware `backend/automation.js` scheduler).
- **Security hardening:** Enforced HTTPS-only (or loopback HTTP) and rejected embedded credentials/queries/fragments on custom provider base URLs in `backend/agent/providers.mjs`.
- **Merged useful GitHub branch capabilities without duplication:**
  - `MainActivity.java`: Private system contact picker → `AlertDialog` confirmation → `Intent.ACTION_DIAL` (exact 6 manifest permissions preserved; no `READ_CONTACTS` or `CALL_PHONE`).
  - `POST /api/agent/providers/test`: Owner-authenticated secret-free provider connectivity probe (5/min rate limit).
  - `POST /api/agent/vision`: Owner-authenticated explicit user-selected image analysis (JPEG/PNG/WebP ≤ 1 MB, magic-byte validation, 3/min rate limit, zero persistence, scoped 1.5 MB body limit in `backend/server.js`).
  - Skipped duplicate `routines.mjs`, colliding `003_routines.sql`, deferred `containment-hud.css`, and removed 10 obsolete `kalki-*` files replaced by `ev-*` assets.
- **Database cleanup:** Added `backend/agent/migrations/004_routine_kind.sql` so routines use `kind = 'routine'` instead of overloading `kind = 'audit'`.
- **Critical Android build fix:** Removed invalid `android:canRetrieveInteractiveWindows="true"` attribute from `accessibility_service_config.xml` and `xml-v31/accessibility_service_config.xml` (real `flagRetrieveInteractiveWindows` flag remains active in `android:accessibilityFlags`).
- **CI & config fixes:** Fixed `android-actions/setup-android@v3` in `.github/workflows/android.yml` and `android-release.yml` by setting `packages: "platforms;android-35 build-tools;35.0.0"`, added `backend-and-desktop` CI test job (Node 22 + Python 3.12), and synced `render.yaml` with `.env.example`.

## Known Outstanding Items

- **Pre-existing `build-artifacts/EV-release.apk`:** Remains the older `v0.6.0` baseline binary (built before the `MainActivity.java` contact picker and XML fix). Rebuild via GitHub Actions `android-release.yml` with signing secrets for production distribution.
- **Physical Motorola device testing:** Pending hardware (`docs/MOTOROLA_DEVICE_TEST_CHECKLIST.md`).
- **Pre-built effects bundle string:** `frontend/effects/assets/assistant-effects-3bf3ccb8.js` (inherited from v1.0.1) still contains a stale relative URL string `../1789578396977-559ec457.jpg`; active website source (`website/src/`) already uses `ev-icon.png`.
