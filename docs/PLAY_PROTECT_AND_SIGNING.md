# EV: Signed Release APK, Play Protect & Connecting Frontend/Backend

## What this can and cannot promise

No one can guarantee a Play Protect verdict in advance, and this repo does not claim one. Play Protect decides per app and per device, and EV requests a combination that draws extra scrutiny for sideloaded apps: an AccessibilityService, screen capture (MediaProjection) and a microphone foreground service.

What this setup does is remove the avoidable causes of warnings:

- The APK is **release-signed with your own stable keystore** (never the debug key).
- It is **non-debuggable** (the workflow refuses to publish a debuggable build).
- `targetSdk` is 35, the package ID is fixed, and cleartext traffic is off.
- Every sensitive capability is opt-in, user-visible and revocable.

Expect to see "unknown developer" or "app not scanned" style prompts on first install. Tapping **More details → Install anyway** (or **Scan app**) is normal for a sideloaded app. Reputation improves over time when the same signing key is reused. Google has also been rolling out developer-verification rules for sideloaded apps on certified devices, so check the current requirements for your region.

## 1. Create a release keystore (once)

```sh
keytool -genkeypair -v -keystore ev-release.jks -alias ev \
  -keyalg RSA -keysize 2048 -validity 10000
```

**Back this file up and never commit it.** If you lose it you cannot update an installed EV in place, and you will have to uninstall and reinstall.

Convert it to base64 for GitHub:

- Linux: `base64 -w0 ev-release.jks`
- macOS: `base64 -i ev-release.jks`
- Windows PowerShell: `[Convert]::ToBase64String([IO.File]::ReadAllBytes("ev-release.jks"))`

## 2. Add GitHub secrets and variables

Repo → Settings → Secrets and variables → Actions.

**Secrets**

| Name | Value |
| --- | --- |
| `EV_RELEASE_KEYSTORE_BASE64` | the base64 text from step 1 |
| `EV_RELEASE_STORE_PASSWORD` | keystore password |
| `EV_RELEASE_KEY_ALIAS` | `ev` (or the alias you chose) |
| `EV_RELEASE_KEY_PASSWORD` | key password |

**Variables** (optional; you can also type them when running the workflow)

| Name | Value |
| --- | --- |
| `EV_START_URL` | your deployed frontend, e.g. `https://your-frontend.example/` (HTTPS, ends with `/`) |
| `EV_BACKEND_URL` | your deployed backend origin, e.g. `https://your-backend.example` (HTTPS, no path) |

## 3. Build

Actions → **Android signed release** → Run workflow (or push a tag such as `v0.6.0`).
Download the `ev-android-release` artifact: `EV-release.apk` and its `.sha256`. The workflow verifies the signature, package ID (`com.evassistant.mobile`) and non-debuggable flag before uploading.

Install: `adb install -r EV-release.apk`, or copy the file to the phone and open it.

## 4. Connect frontend and backend (all four must agree)

1. **Backend (Render or elsewhere):** set `EV_OWNER_PASSPHRASE`, `EV_SESSION_SECRET`, `EV_API_TOKEN`, `GEMINI_API_KEY` (and `DATABASE_URL` for durable storage). See `.env.example`.
2. **CORS:** set `ALLOWED_ORIGIN` on the backend to your frontend URL (comma-separate several).
3. **Frontend:** change `EV_BACKEND_BASE` in `frontend/script.js` (line ~104) to your backend origin, then redeploy the frontend.
4. **APK:** build with the same two URLs (`EV_START_URL`, `EV_BACKEND_URL`).
5. **If your frontend domain is not `ev-pa-frontend.vercel.app`**, also update the host in the `android:autoVerify` intent filter in `android/app/src/main/AndroidManifest.xml` (line ~40). Otherwise links to your domain will not open in the app.

Then open the app → Settings → Android companion → sign in with `EV_OWNER_PASSPHRASE` → create a one-time code → paste it in the app → **Pair this phone**.

## 5. Notes

- `build-artifacts/EV-release.apk` in the repo predates this workflow. Its signing and exact source were not verified; prefer a fresh build from the workflow.
- A backend restart clears phone pairings (per `android/README.md` the device registry is held in memory, even with `DATABASE_URL` set); pair again.
- Real-device testing (see `docs/EV_RELEASE_GUIDE.md`, section 4) is still pending.
