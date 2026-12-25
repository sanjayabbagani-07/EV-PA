const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const javaDir = path.join(root, 'android/app/src/main/java/com/evassistant/mobile');
const readJava = (name) => fs.readFileSync(path.join(javaDir, name), 'utf8');

test('DEF-01 & DEF-02: EVAccessibilityService unifies ref_id semanticRole/label matching and enables FLAG_REPORT_VIEW_IDS', () => {
  const a11y = readJava('EVAccessibilityService.java');
  const xml = fs.readFileSync(path.join(root, 'android/app/src/main/res/xml/accessibility_service_config.xml'), 'utf8');
  const xml31 = fs.readFileSync(path.join(root, 'android/app/src/main/res/xml-v31/accessibility_service_config.xml'), 'utf8');

  assert.match(a11y, /private static String resolveElementLabel\(AccessibilityNodeInfo node\)/);
  const findIdx = a11y.indexOf('private static ArrayList<AccessibilityNodeInfo> findNodesBySnapshot');
  assert.ok(findIdx > 0);
  const findBody = a11y.slice(findIdx, findIdx + 1200);
  assert.match(findBody, /resolveElementLabel\(node\)/);
  assert.match(findBody, /semanticRole\(cls, node\)/);
  assert.match(a11y, /FLAG_REPORT_VIEW_IDS/);
  assert.match(xml, /flagReportViewIds/);
  assert.match(xml31, /flagReportViewIds/);
  assert.match(a11y, /info\.eventTypes\s*=\s*0/);
});

test('DEF-03 & DEF-04: text entry refreshes nodes before verification and global_action does not hardcode verified=true', () => {
  const a11y = readJava('EVAccessibilityService.java');
  assert.ok((a11y.match(/field\.refresh\(\);/g) || []).length >= 2, 'typeText and searchInApp must refresh editable nodes before getText()');
  assert.doesNotMatch(
    a11y,
    /boolean changed = "home"\.equals\(actionName\)/,
    'performSystemGlobalAction must not fabricate verified=true without screen diff'
  );
});

test('DEF-05 & DEF-11: AndroidCommandExecutor verifies settings/media honestly and guards type_text targets', () => {
  const exec = readJava('AndroidCommandExecutor.java');
  assert.match(exec, /verifyForegroundPackages/);
  assert.match(exec, /wasActive = audio\.isMusicActive\(\)/);
  assert.match(exec, /isSensitiveTarget\(args\.optString\("target"\)\)/);
  assert.match(exec, /MAX_APPS = 150/);
});

test('DEF-06 & DEF-12: DeviceControlClient validates commandId before execute, deduplicates commands, retries ACK, and separates executors', () => {
  const client = readJava('DeviceControlClient.java');
  const cred = readJava('DeviceCredentialStore.java');
  const validatePos = client.indexOf('commandId.matches("[0-9a-fA-F-]{36}")');
  const execPos = client.indexOf('AndroidCommandExecutor.execute(context, command)');
  assert.ok(validatePos > 0 && execPos > 0 && validatePos < execPos, 'commandId must be validated before execution');
  assert.match(client, /completedCommands/);
  assert.match(client, /controlExecutor/);
  assert.match(client, /commandExecutor/);
  assert.match(client, /postResultWithRetry/);
  assert.match(cred, /CredentialCorruptedException/);
});

test('DEF-07, DEF-08 & DEF-09: WakeWordService checks RECORD_AUDIO before startForeground, tracks finalUtteranceId, and handles API 34+ & backoff', () => {
  const wake = readJava('WakeWordService.java');
  const permIdx = wake.indexOf('if (!hasRecordAudioPermission())');
  const fgIdx = wake.indexOf('startForeground(NOTIFICATION_ID');
  assert.ok(permIdx > 0 && fgIdx > 0 && permIdx < fgIdx, 'RECORD_AUDIO must be verified before startForeground()');
  assert.match(wake, /FOREGROUND_SERVICE_TYPE_MICROPHONE/);
  assert.match(wake, /finalUtteranceId/);
  assert.match(wake, /onUtteranceFinished/);
  assert.match(wake, /pendingStopAfterSpeech/);
  assert.match(wake, /MAX_RETRY_DELAY_MS/);
  assert.match(wake, /PARTIAL_WAKE_DEBOUNCE_MS/);
  assert.match(wake, /ERROR_INSUFFICIENT_PERMISSIONS/);
});

test('DEF-10 & DEF-13: EVOverlay exposes assistant states with guarded WindowManager updates, and RiskGate supports Indic risky verbs', () => {
  const overlay = readJava('EVOverlay.java');
  const risk = readJava('RiskGate.java');
  assert.match(overlay, /enum State \{ IDLE, LISTENING, THINKING, EXECUTING, STOPPED \}/);
  assert.match(overlay, /private void updateLayout\(/);
  assert.match(overlay, /boolean moveAsideFrom\(/);
  assert.match(overlay, /finally \{\s*confirming = false;/);
  assert.match(risk, /RISKY_INDIC/);
  assert.match(risk, /UnicodeScript\.TELUGU/);
});

test('DEF-19: MainActivity toggles loadRetry (not loadMessage) and ScreenCaptureService passes API 34 FGS type & scales cropped bitmap', () => {
  const main = readJava('MainActivity.java');
  const cap = readJava('ScreenCaptureService.java');
  assert.match(main, /private Button loadRetry;/);
  assert.doesNotMatch(main, /getChildAt\(2\)/);
  assert.match(main, /WakeWordService\.isRunning\(\)/);
  assert.match(cap, /FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION/);
  assert.match(cap, /createScaledBitmap\(cropped,/);
});
