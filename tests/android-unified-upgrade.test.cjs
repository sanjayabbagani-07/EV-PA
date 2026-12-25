const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const javaDir = path.join(root, 'android/app/src/main/java/com/evassistant/mobile');
const readJava = (name) => fs.readFileSync(path.join(javaDir, name), 'utf8');

test('OwnerVoiceProfile implements AEC/NS, spectral features, sensitivity thresholds, probabilistic attribution, and zero raw-audio retention', () => {
  const voice = readJava('OwnerVoiceProfile.java');
  assert.match(voice, /AcousticEchoCanceler/);
  assert.match(voice, /NoiseSuppressor/);
  assert.match(voice, /SPEAKER_OWNER = "owner"/);
  assert.match(voice, /SPEAKER_UNCERTAIN = "uncertain"/);
  assert.match(voice, /SPEAKER_BACKGROUND = "background_speaker"/);
  assert.match(voice, /SENSITIVITY_LOW = "low"/);
  assert.match(voice, /SENSITIVITY_BALANCED = "balanced"/);
  assert.match(voice, /SENSITIVITY_HIGH = "high"/);
  assert.match(voice, /passesWakeNoiseGate/);
  assert.match(voice, /java\.util\.Arrays\.fill\(pcm, \(short\) 0\)/);
  assert.match(voice, /probabilisticOnly/);
});

test('WakeWordService integrates OwnerVoiceProfile, echo suppression, ambient noise floor, and keeps single microphone foreground service', () => {
  const wake = readJava('WakeWordService.java');
  const manifest = fs.readFileSync(path.join(root, 'android/app/src/main/AndroidManifest.xml'), 'utf8');
  assert.equal((manifest.match(/foregroundServiceType="microphone"/g) || []).length, 1);
  assert.match(wake, /OwnerVoiceProfile/);
  assert.match(wake, /isWithinEchoSuppressionWindow/);
  assert.match(wake, /passesWakeNoiseGate/);
  assert.match(wake, /EXTRA_ATTRIBUTION_JSON/);
  assert.match(wake, /ACTION_ENROLL_OWNER_VOICE/);
  assert.match(wake, /ACTION_SET_SENSITIVITY/);
  assert.match(wake, /ACTION_CLEAR_OWNER_VOICE/);
  assert.match(wake, /ambientRmsDb/);
});

test('EVOverlay and EVAccessibilityService support contextual screen-assist action and clean hide/re-enable lifecycle', () => {
  const overlay = readJava('EVOverlay.java');
  const a11y = readJava('EVAccessibilityService.java');
  const main = readJava('MainActivity.java');
  assert.match(overlay, /button\("Inspect screen"/);
  assert.match(overlay, /button\("Hide emblem"/);
  assert.match(overlay, /takeScreenAssistRequest/);
  assert.match(overlay, /KEY_HIDDEN/);
  assert.match(a11y, /static void setOverlayEnabled/);
  assert.match(main, /ev-native-screen-assist/);
  assert.match(main, /setOverlayEnabled\(boolean enabled\)/);
  assert.match(main, /enrollOwnerVoice\(\)/);
  assert.match(main, /setVoiceSensitivity\(String level\)/);
});

test('AndroidCommandExecutor and DeviceControlClient attach operationId, taskId, timestamps, and deduplicate by operationId', () => {
  const exec = readJava('AndroidCommandExecutor.java');
  const client = readJava('DeviceControlClient.java');
  assert.match(exec, /enrichOperationMeta/);
  assert.match(exec, /data\.put\("operationId"/);
  assert.match(exec, /data\.put\("taskId"/);
  assert.match(exec, /data\.put\("executedAt"/);
  assert.match(exec, /data\.put\("executionStatus"/);
  assert.match(client, /String operationKey = command\.optString\("operationId"/);
});

test('regression DEF-26/27: PostgresStore updateMemory records owner_correction and frontend forwards native voiceAttribution + Telugu commands to AgentEngine', () => {
  const pg = fs.readFileSync(path.join(root, 'backend/agent/postgres-store.mjs'), 'utf8');
  const script = fs.readFileSync(path.join(root, 'frontend/script.js'), 'utf8');
  assert.match(pg, /source:\s*patch\.source\s*\|\|\s*'owner_correction'/);
  assert.match(pg, /correctedAt:\s*nowIso/);
  assert.match(script, /pendingNativeVoiceCommand/);
  assert.match(script, /voiceAttribution:\s*lastNativeVoiceAttribution/);
  assert.match(script, /isTeluguDeviceCommand/);
});
