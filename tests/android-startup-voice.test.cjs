const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const javaDir = path.join(root, 'android/app/src/main/java/com/evassistant/mobile');

test('Android manifest declares TTS_SERVICE and RecognitionService queries plus configChanges without adding permissions', () => {
  const manifest = fs.readFileSync(path.join(root, 'android/app/src/main/AndroidManifest.xml'), 'utf8');
  assert.match(manifest, /android\.intent\.action\.TTS_SERVICE/);
  assert.match(manifest, /android\.speech\.RecognitionService/);
  assert.match(manifest, /android:configChanges="orientation\|screenSize\|keyboardHidden"/);
  assert.equal((manifest.match(/<uses-permission /g) || []).length, 6);
});

test('MainActivity hardens startup, records local crashes, and speaks directly via VoiceClarity without requiring mic permission', () => {
  const main = fs.readFileSync(path.join(javaDir, 'MainActivity.java'), 'utf8');
  const voice = fs.readFileSync(path.join(javaDir, 'VoiceClarity.java'), 'utf8');
  const wake = fs.readFileSync(path.join(javaDir, 'WakeWordService.java'), 'utf8');
  const script = fs.readFileSync(path.join(root, 'frontend/script.js'), 'utf8');
  const gradle = fs.readFileSync(path.join(root, 'android/app/build.gradle.kts'), 'utf8');

  assert.match(main, /installCrashRecorder\(\)/);
  assert.match(main, /showCrashNotice\(/);
  assert.match(main, /safeStartForegroundService\(/);
  assert.match(main, /speakWithAppTts\(/);
  assert.match(main, /getAvailableVoices\(\)/);
  assert.match(main, /setTtsVoice\(String voiceName\)/);
  assert.match(main, /setTtsRate\(float rate\)/);
  assert.match(main, /setTtsPitch\(float pitch\)/);
  assert.match(main, /catch\(Throwable error\)/);
  assert.match(main, /ev-android-0\.6\.2/);

  assert.match(voice, /cleanForSpeech\(/);
  assert.match(voice, /selectBestVoice\(/);
  assert.match(voice, /applyVoiceSettings\(/);
  assert.match(voice, /DEFAULT_RATE = 0\.95f/);
  assert.match(voice, /DEFAULT_PITCH = 1\.0f/);

  assert.match(wake, /VoiceClarity\.getLanguage\(this\)/);
  assert.match(wake, /VoiceClarity\.applyVoiceSettings\(/);
  assert.match(script, /function cleanTextForSpeech\(/);
  assert.match(script, /function scoreSpeechVoice\(/);
  assert.match(gradle, /versionCode = 10/);
  assert.match(gradle, /versionName = "0\.6\.2"/);
  assert.match(gradle, /enableV1Signing = true/);
  assert.match(gradle, /enableV2Signing = true/);
  assert.match(gradle, /enableV3Signing = true/);
});
