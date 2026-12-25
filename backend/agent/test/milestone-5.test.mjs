import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '../../..');

test('milestone-5: WakeWordService preserves single microphone service with AudioFocus, barge-in, PTT, and English/Telugu', () => {
  const wake = fs.readFileSync(path.join(root, 'android/app/src/main/java/com/evassistant/mobile/WakeWordService.java'), 'utf8');
  const activity = fs.readFileSync(path.join(root, 'android/app/src/main/java/com/evassistant/mobile/MainActivity.java'), 'utf8');
  const manifest = fs.readFileSync(path.join(root, 'android/app/src/main/AndroidManifest.xml'), 'utf8');
  const script = fs.readFileSync(path.join(root, 'frontend/script.js'), 'utf8');

  assert.doesNotMatch(wake, /jarvis_wake_word/i, 'legacy channel id must be removed');
  assert.match(wake, /CHANNEL = "ev_wake_word"/);
  assert.match(wake, /AudioFocusRequest/);
  assert.match(wake, /abandonAudioFocus/);
  assert.match(wake, /ACTION_PUSH_TO_TALK/);
  assert.match(wake, /ACTION_CANCEL_SPEECH/);
  assert.match(wake, /ACTION_SET_LANGUAGE/);
  assert.match(wake, /if \(speaking\) cancelSpeech\(\)/);
  assert.match(wake, /permission_revoked/);
  assert.match(wake, /te-IN/);
  assert.match(wake, /en-IN/);
  assert.match(wake, /lastWakeToCommandMs/);

  assert.match(activity, /startPushToTalk/);
  assert.match(activity, /cancelSpeech/);
  assert.match(activity, /setVoiceLanguage/);
  assert.match(activity, /ev-native-voice-state/);

  assert.equal((manifest.match(/foregroundServiceType="microphone"/g) || []).length, 1, 'must keep only one microphone foreground service');
  assert.match(script, /ev-native-voice-state/);
  assert.match(script, /EVNative\?\.cancelSpeech/);
});
