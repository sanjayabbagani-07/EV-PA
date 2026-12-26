# EV-PA Build and Install Instructions

## Prerequisites

- **JDK 17** (or JDK 21 targeting `--release 17`)
- **Android SDK** (`compileSdk = 35`, `minSdk = 26`, `targetSdk = 35`)
- **Node.js 22+** and `npm`
- **Python 3.12+** (optional, for desktop-agent tests)

## 1. Extract the Complete Archive

```bash
unzip EV-PA-Complete-Rebuild.zip -d ev-pa
cd ev-pa
```

Verify archive checksum:

```bash
sha256sum -c EV-PA-Complete-Rebuild.zip.sha256
```

## 2. Backend Setup & Tests

```bash
cd backend
npm ci --no-audit --no-fund
cp .env.example .env   # fill in server-side keys locally; never commit .env
npm test
```

Optional PostgreSQL persistence tests:

```bash
TEST_DATABASE_URL="postgres://user:pass@localhost:5432/ev_test" npm test
```

## 3. Root Regression & Website Checks

```bash
cd ..
node --test tests/*.test.cjs
python3 -m unittest discover -s deektop-agent -p "test_*.py"
node website/check.mjs
```

## 4. Build Android Debug APK

### Option A — Local Bundled Frontend Dev APK (shows local `frontend/` edits inside the APK)

```bash
cd android
./gradlew :app:testDebugUnitTest :app:lintDebug :app:assembleDebug -PEV_USE_BUNDLED_FRONTEND=true
```

- Bundles `../frontend/` into `build/generated/evFrontendAssets/ev-frontend` (does not dirty `src/main/assets`).
- Serves bundled files strictly over the trusted HTTPS origin (`https://ev-pa-frontend.vercel.app/`) via `shouldInterceptRequest()` with `X-EV-Frontend-Source: bundled`.
- Keeps `setAllowFileAccess(false)`, `MIXED_CONTENT_NEVER_ALLOW`, CORS origin, and `EVNative`/`EVAdvanced` guards intact.

### Option B — Production Remote Frontend Build (default)

```bash
cd android
./gradlew :app:assembleDebug
```

Loads `EV_START_URL` (`https://ev-pa-frontend.vercel.app/`) and talks to `EV_BACKEND_URL` (`https://ev-pa-backend.onrender.com`). Override safely with HTTPS-only flags:

```bash
./gradlew :app:assembleDebug \
  -PEV_START_URL="https://your-frontend.example/" \
  -PEV_BACKEND_URL="https://your-backend.example"
```

## 5. Build Signed Release APK

Configure signing keys via environment variables or Gradle properties (never commit keystores):

- `EV_RELEASE_STORE_FILE`
- `EV_RELEASE_STORE_PASSWORD`
- `EV_RELEASE_KEY_ALIAS`
- `EV_RELEASE_KEY_PASSWORD`

```bash
cd android
./gradlew :app:assembleRelease
```

## 6. Install on Android Device via ADB

```bash
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
adb shell am start -n com.evassistant.mobile/.MainActivity
```

## 7. Verify On-Device Permissions

Open **Settings** inside EV (or Android App Info → Permissions) and enable as desired:
1. Microphone (for wake word / push-to-talk)
2. Notifications (foreground service visibility)
3. Accessibility service (for floating EV core & authorized phone control)
4. Optional Telugu TTS voice pack in Android **Text-to-speech output** settings for native `te-IN` speech.
