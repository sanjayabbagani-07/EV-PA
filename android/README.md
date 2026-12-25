# EV Android shell

Thin, secure Android WebView wrapper around the deployed EV frontend. The verified frontend URL is `https://ev-pa-frontend.vercel.app/`; it is the repository's configured homepage and serves the EV assistant. Package ID is `com.evassistant.mobile`; no backend credentials, API keys, or bundled secrets are embedded.

## Android pairing and app control (Phases 1–3)
- The existing Android app pairs from **Settings → Android companion** in the EV frontend. The owner signs in with `EV_OWNER_PASSPHRASE`, creates a one-time code, then pastes it into the pairing field and selects **Pair this phone**.
- Pairing codes expire after five minutes and are single-use. The Android app exchanges the code with the existing `/api/agent` backend over HTTPS, stores the returned random device credential encrypted with Android Keystore AES-GCM, and sends an authenticated status heartbeat while the app is in the foreground.
- **Disconnect this phone** revokes the backend credential before clearing local storage. If the backend cannot be reached, EV reports the failure and retains the credential so it does not claim revocation succeeded. The owner can also revoke active devices in the same settings panel.
- The frontend and Android build must use the same backend origin. The frontend currently configures `EV_BACKEND_BASE` in `frontend/script.js`; `EV_BACKEND_URL` configures the native companion.
- EV tools can list launchable apps, initiate app launches, open HTTPS links, navigate back, tap accessible controls, enter ordinary text, scroll, search accessible controls, and read a limited visible-state summary. UI interaction is available only when the user explicitly enables the AccessibilityService in Android Settings. Sensitive fields and values are excluded or refused; consequential taps require approval. Launch and link results confirm Android accepted an intent, not that the destination finished loading.
- Commands travel through the paired device's authenticated HTTPS polling channel. The phone must be online. The AccessibilityService can keep that channel active while another app is foregrounded when the user has enabled it.
- The AccessibilityService subscribes to no accessibility events and does not capture/upload screen contents continuously. Visible labels are read only for an explicit request; editable values are excluded. It cannot bypass logins, CAPTCHAs, biometrics, or application security. Turn it off any time in Android Accessibility Settings.
- Device metadata, capability status, and pending commands are currently held by the backend's in-memory store. A backend restart invalidates pairings and credentials; pair again after restart. This is not a durable production device registry.
- There is no YouTube-specific adapter, search/result-selection implementation, or playback verification. YouTube-specific integration is a separate future stage; generic tools must not report playback as successful without observed evidence.

## Final EV wake experience
- Wake is OFF by default and is never started at boot. The user explicitly enables it from the frontend and grants microphone/notification permissions.
- `WakeWordService.java` is an Android foreground microphone service with a visible ongoing notification and a **Stop EV** action. It uses `START_STICKY` only after explicit enablement so Android can reconnect the user-enabled service after process pressure; it does not create a boot receiver and an explicit Stop destroys it.
- Android 12+ requests the platform on-device `SpeechRecognizer` when the device exposes one and also sets `EXTRA_PREFER_OFFLINE`; otherwise it uses the platform recognizer. This is the strongest no-secret, low-latency implementation available without shipping a third-party model. It is **not** a deterministic always-on hotword engine: recognition availability, Telugu/English language packs, OEM policy, and network fallback remain device-dependent.
- **“Hey EV”** is accepted. On a bare wake phrase the service speaks the exact Telugu acknowledgement **“చెప్పండి Boss”**, then listens for one command. A wake phrase with an inline command is also supported.
- **“Stop EV”** stops the foreground listener. The enabled wake service continues independently of Activity destruction and stops when the user turns wake off or Android stops it. External actions remain explicit; no incoming-message auto-replies or automatic messaging are implemented.
- Telugu TTS uses `te-IN` when the device has the voice data and safely falls back to `en-IN` only if Telugu TTS data is unavailable. The acknowledgement text is not changed.

## Honest platform limitations
A home-screen/locked-screen demonstration is **not claimed until physical OnePlus testing**. Android may restrict microphone recognition after force-stop, OEM battery management, denied permissions, missing language data, or user/system microphone privacy controls. Force-stopping EV from Android Settings is a deliberate hard stop that a foreground service cannot bypass; the user must reopen the app and enable wake again. Disable battery optimization only if the user chooses to do so in Android settings.

No bundled Porcupine/Vosk/wake-word model was added: shipping one would require selecting and complying with its license/model terms, increasing APK size, and validating Telugu-accent accuracy. The platform on-device recognizer is therefore used where available rather than pretending a legal offline keyword model exists.

## Build and test
The project pins Android Gradle Plugin 8.7.3, which requires Gradle 8.9 and JDK 17; Android SDK 35 must also be installed. The Android project includes a Gradle 8.11.1 wrapper. Use the wrapper so local and CI builds use the same Gradle version. The GitHub Actions workflow at `.github/workflows/android.yml` installs these tools, runs Android lint, and builds the debug APK without signing credentials or API keys.

```bash
./gradlew --no-daemon :app:assembleDebug
# optional URL overrides; the frontend URL must be an HTTPS directory URL
./gradlew --no-daemon :app:assembleDebug -PEV_START_URL=https://your-verified-ev-frontend.example/
./gradlew --no-daemon :app:assembleDebug -PEV_BACKEND_URL=https://your-ev-backend.example
```

`EV_START_URL` and `EV_BACKEND_URL` can also be supplied as environment variables. Both build-time values are validated as HTTPS; the backend must be a URL origin. The build embeds the verified EV frontend URL by default and rejects the known legacy deployment hosts.

### Signed release builds

The `release` build type is non-debuggable and requires a dedicated release keystore. Provide all four values below as environment variables or Gradle properties with the same names. Environment variables take precedence. Do not put credentials in the tracked `android/gradle.properties` or commit a keystore.

- `EV_RELEASE_STORE_FILE` — keystore path (relative paths are resolved from the `android/` project directory)
- `EV_RELEASE_STORE_PASSWORD`
- `EV_RELEASE_KEY_ALIAS`
- `EV_RELEASE_KEY_PASSWORD`

For local builds, store properties in the user-level `~/.gradle/gradle.properties` or supply them through a secure environment/CI secret store. Keep the keystore outside the repository. The build rejects release APK/AAB packaging when any signing value is missing; Gradle also validates the keystore and key when signing.

After securely configuring signing, create a release artifact with:

```bash
./gradlew --no-daemon :app:assembleRelease
# Or create an Android App Bundle:
./gradlew --no-daemon :app:bundleRelease
```

The optional AccessibilityService is declared in the manifest, remains disabled until the user enables it in Android Settings, and uses explicit action safeguards. Physical-device testing remains required before making runtime claims.

The launcher, adaptive icon, splash screen, and notification large icon use the exact tracked `frontend/ev-icon.png` master artwork. Android's notification small-icon slot is monochrome, so its alpha mask is derived from the same red spider silhouette. The AccessibilityService retrieves window content only for explicit user-requested actions and subscribes to no events. Wake listening is opt-in and foreground-visible. These controls reduce unnecessary collection but cannot guarantee a Play Protect verdict: the release has not been installed or scanned by Play Protect, and sideload reputation or Google's developer verification may still affect installation.


See [Android screen intelligence](../ANDROID_SCREEN_INTELLIGENCE.md) for explicit-request multi-window observation and stronger element re-identification.
