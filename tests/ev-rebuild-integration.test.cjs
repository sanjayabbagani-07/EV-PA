const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const javaDir = path.join(root, 'android/app/src/main/java/com/evassistant/mobile');

test('Bundled frontend dev mode stays opt-in, path-traversal safe, and preserves HTTPS WebView security', () => {
  const gradle = fs.readFileSync(path.join(root, 'android/app/build.gradle.kts'), 'utf8');
  const main = fs.readFileSync(path.join(javaDir, 'MainActivity.java'), 'utf8');

  assert.match(gradle, /EV_USE_BUNDLED_FRONTEND/);
  assert.match(gradle, /\.orElse\("false"\)/);
  assert.match(gradle, /syncEvBundledFrontend/);
  assert.match(gradle, /from\(rootProject\.file\("\.\.\/frontend"\)\)/);
  assert.match(gradle, /https:\/\/ev-pa-frontend\.vercel\.app\//);

  assert.match(main, /shouldInterceptRequest\(/);
  assert.match(main, /BuildConfig\.EV_USE_BUNDLED_FRONTEND/);
  assert.match(main, /serveBundledAsset\(/);
  assert.match(main, /rel\.contains\("\.\."\)/);
  assert.match(main, /X-EV-Frontend-Source/);
  assert.match(main, /setAllowFileAccess\(false\)/);
  assert.match(main, /setAllowContentAccess\(false\)/);
  assert.match(main, /MIXED_CONTENT_NEVER_ALLOW/);
});

test('Voice & TTS lifecycle emits real speaking/idle/error/missing-pack events from both MainActivity and WakeWordService', () => {
  const main = fs.readFileSync(path.join(javaDir, 'MainActivity.java'), 'utf8');
  const wake = fs.readFileSync(path.join(javaDir, 'WakeWordService.java'), 'utf8');
  const voice = fs.readFileSync(path.join(javaDir, 'VoiceClarity.java'), 'utf8');
  const script = fs.readFileSync(path.join(root, 'frontend/script.js'), 'utf8');

  assert.match(voice, /applyVoiceSettingsChecked\(/);
  assert.match(main, /setOnUtteranceProgressListener\(/);
  assert.match(main, /emitAppVoiceState\("tts_error"/);
  assert.match(main, /emitAppVoiceState\("tts_lang_missing"/);
  assert.match(main, /requestAppAudioFocus\(\)/);
  assert.match(main, /abandonAppAudioFocus\(\)/);
  assert.match(main, /playSilentUtterance\(140L/);

  assert.match(wake, /emitVoiceState\("tts_error"\)/);
  assert.match(wake, /emitVoiceState\("tts_lang_missing"\)/);

  assert.match(script, /const speakTaskResult = Boolean\(voiceConversationActive \|\| pendingNativeVoiceCommand\);/);
  assert.match(script, /if \(speakTaskResult && !ttsAutoRead\?\.checked && !voiceConversationActive\)/);
  assert.match(script, /stateObj\.source === "app_tts"/);
  assert.match(script, /stateObj\.state === "tts_error"/);
  assert.match(script, /stateObj\.state === "tts_lang_missing"/);
  assert.match(script, /function setVoiceModeStatus\(message, active = voiceConversationActive, updateState = true\)/);
});

test('EV core states include understanding and planning across frontend, theme, and floating overlay', () => {
  const script = fs.readFileSync(path.join(root, 'frontend/script.js'), 'utf8');
  const themeJs = fs.readFileSync(path.join(root, 'frontend/ev-theme.js'), 'utf8');
  const themeCss = fs.readFileSync(path.join(root, 'frontend/ev-theme.css'), 'utf8');
  const overlay = fs.readFileSync(path.join(javaDir, 'EVOverlay.java'), 'utf8');

  assert.match(script, /window\.evAssistantState = "planning"/);
  assert.match(script, /window\.evAssistantState = "understanding"/);
  assert.match(themeJs, /understanding:\s*"UNDERSTANDING"/);
  assert.match(themeJs, /planning:\s*"PLANNING"/);
  assert.match(themeCss, /body\[data-state="understanding"\]/);
  assert.match(themeCss, /body\[data-state="planning"\]/);
  assert.match(themeCss, /#ev-reactor-dock\s*\{[\s\S]*?position:\s*fixed\s*!important;/);
  assert.match(overlay, /stateBadge = "PLANNING"/);
  assert.match(overlay, /"understanding"\.equals\(s\) \? "UNDERSTANDING"/);
  assert.match(overlay, /stateBadge = "COMPLETE"/);
  assert.match(overlay, /stateBadge = "CANCELLED"/);
  assert.match(overlay, /stateBadge = "FAILED"/);
});
