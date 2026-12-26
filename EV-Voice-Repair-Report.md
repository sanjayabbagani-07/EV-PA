# EV-PA Voice Repair Report

## Root Causes Found and Fixed in This Rebuild

1. **Spoken agent replies silently skipped when triggered by `WakeWordService` (`frontend/script.js`):**
   - `showMessage()` only auto-spoke when `ttsAutoRead?.checked || voiceConversationActive`, ignoring `pendingNativeVoiceCommand`.
   - **Fix:** `runMainAgentTask()` now captures `const speakTaskResult = Boolean(voiceConversationActive || pendingNativeVoiceCommand);`, speaks a brief cancellable acknowledgement (`"On it."` / `"చూస్తున్నాను."`) if still running after 450ms, and calls `speak(reply)` on completion (and error) when `showMessage()` did not already speak it. Memory branch now also clears `pendingNativeVoiceCommand` and `lastNativeVoiceAttribution` in `finally`.

2. **`setVoiceModeStatus()` clobbered native `window.evVoiceState` (`frontend/script.js`):**
   - Every `ev-native-voice-state` call invoked `setVoiceModeStatus()`, which replaced `window.evVoiceState` with `{ active: false, listening: false, processing: false, status: ... }` — wiping `speaking: true`, `listening: true`, and real `rmsDb`!
   - **Fix:** Added optional `updateState = true` parameter to `setVoiceModeStatus()`. `ev-native-voice-state` calls now pass `updateState = false` and pass `active = false` for error states (`permission_revoked`, `recognizer_unavailable`, `wake_error`, `tts_error`, `tts_lang_missing`).

3. **`MainActivity.appTts` lacked `UtteranceProgressListener`, audio focus, inter-sentence pauses, and error events (`MainActivity.java`):**
   - When `WakeWordService` was not running, direct speech fallback gave the 3D sphere and floating emblem no `speaking` / `idle` / `tts_error` feedback.
   - **Fix:** Added `UtteranceProgressListener`, `AudioManager` / `AudioFocusRequest` (`USAGE_ASSISTANT`, `CONTENT_TYPE_SPEECH`, `AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK`), `playSilentUtterance(140L)` sentence pauses, `emitAppVoiceState(...)` (`source: "app_tts"`), honest `tts_error` & `tts_lang_missing` events, and `abandonAppAudioFocus()` in `stopAppTts()` and `onDestroy()`.
   - In `frontend/script.js`, `source === "app_tts"` updates only `speaking`/`status`, preserving active `WakeWordService` `listening` and `rmsDb`.

4. **`WakeWordService` hung silently on TTS init failure or missing voice data (`WakeWordService.java`, `VoiceClarity.java`):**
   - **Fix:** Added `VoiceClarity.applyVoiceSettingsChecked()` and `VoiceClarity.getLastLanguageStatus()` (keeping `DEFAULT_RATE = 0.95f`, `DEFAULT_PITCH = 1.0f`, and `applyVoiceSettings(...)` backward-compatible).
   - `WakeWordService` now clears `pendingSpeech` and emits `tts_error` if `TextToSpeech` initialization fails, and emits `tts_lang_missing` when `LANG_MISSING_DATA` / `LANG_NOT_SUPPORTED` occurs (including `te-IN`).

## Preserved Voice Capabilities

- Foreground wake-word lifecycle (`"Hey EV"` / Telugu variants), push-to-talk, `stop ev` / Telugu stop phrases.
- Echo grace window (`350ms`) + suppression window (`320ms`) for barge-in without self-triggering.
- Silence vs error backoff (`ERROR_NO_MATCH` / `ERROR_SPEECH_TIMEOUT` reset error count).
- `permissionRevoked` flag preserved across `onDestroy()`.
- Original calm `en-IN` / `te-IN` / `hi-IN` / `en-US` voice selection (`DEFAULT_RATE = 0.95f`, `DEFAULT_PITCH = 1.0f`).
- Single `VoiceClarity` helper, single `WakeWordService`, no duplicate TTS engine.
