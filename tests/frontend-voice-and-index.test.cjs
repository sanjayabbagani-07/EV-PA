const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'frontend', 'index.html'), 'utf8');
const script = fs.readFileSync(path.join(root, 'frontend', 'script.js'), 'utf8');
const themeJs = fs.readFileSync(path.join(root, 'frontend', 'ev-theme.js'), 'utf8');
const engine = fs.readFileSync(path.join(root, 'backend', 'agent', 'engine.mjs'), 'utf8');
const rootIndex = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const siteMain = fs.readFileSync(path.join(root, 'website', 'src', 'main.jsx'), 'utf8');

// Voice clarity, contact dialer, provider diagnostics, vision, onboarding, floating task, HUD nav, and native device controls
for (const id of [
  'tts-voice-select',
  'voice-input-language',
  'tts-rate-slider',
  'tts-rate-value',
  'tts-pitch-slider',
  'tts-pitch-value',
  'tts-test-button',
  'tts-stop-button',
  'ev-contact-call',
  'ev-contact-call-status',
  'ev-provider-refresh',
  'ev-provider-status',
  'ev-provider-list',
  'ev-vision-file',
  'ev-vision-prompt',
  'ev-vision-analyze',
  'ev-vision-status',
  'ev-vision-result',
  'ev-onboarding',
  'ev-onboarding-dismiss',
  'ev-onboarding-settings',
  'ev-onboarding-done',
  'ev-floating-task',
  'ev-floating-task-status',
  'ev-floating-task-text',
  'ev-floating-task-progress',
  'ev-floating-task-review',
  'ev-floating-task-cancel',
  'ev-overlay-toggle',
  'ev-perm-refresh',
  'ev-perm-status',
  'ev-open-notif-settings',
  'ev-open-battery-settings',
  'ev-open-app-settings',
  'ev-owner-voice-sensitivity',
  'ev-owner-voice-enroll',
  'ev-owner-voice-clear',
  'ev-owner-voice-status',
]) {
  assert.match(html, new RegExp(`id="${id}"`), `missing #${id} in frontend/index.html`);
}

assert.match(html, /value="hi-IN"/, 'missing Hindi language option');
assert.match(html, /value="en-US"/, 'missing US English language option');
assert.match(html, /data-state="standby"/, 'body should declare initial HUD state');
assert.match(html, /class="ev-hud-nav"/, 'missing 6-tab bottom HUD nav');
assert.match(html, /script\.js\?v=ev-unified-1/, 'script.js cache-buster must be bumped');
assert.match(html, /professional-ui\.css\?v=android-control-3/, 'professional-ui.css cache-buster must be bumped');
assert.match(html, /ev-theme\.js\?v=3/, 'ev-theme.js cache-buster must be bumped');
assert.doesNotMatch(html, /settings-toggle['"]?\)\?\.click\(/, 'HUD nav must explicitly open Settings rather than toggling it closed');

// Website build outputs relative URLs for GitHub Pages subpath compatibility
assert.match(rootIndex, /href="\.\/frontend\/ev-icon\.png"/);
assert.match(rootIndex, /src="\.\/assets\/ev-site\//);
assert.match(rootIndex, /href="\.\/assets\/ev-site\//);
assert.match(siteMain, /href="\.\/about\.html"/);
assert.match(siteMain, /href="\.\/security\.html"/);

// Ensure all native & agent handlers stay inside DOMContentLoaded
const domReadyStart = script.indexOf('document.addEventListener("DOMContentLoaded", () => {');
const domReadyEnd = script.lastIndexOf('\n});');
assert.ok(domReadyStart >= 0 && domReadyEnd > domReadyStart, 'DOMContentLoaded wrapper missing');

for (const needle of [
  'chooseContactToCall',
  'ev-contact-call-status',
  '/models',
  '/providers/test',
  '/vision',
  'setTtsRate',
  'setTtsPitch',
  'setTtsVoice',
  'getAvailableVoices',
  'preferredTtsRate',
  'preferredTtsPitch',
  'setOverlayEnabled',
  'permissionStatus',
  'enrollOwnerVoice',
  'clearOwnerVoiceProfile',
  'setVoiceSensitivity',
  'ownerVoiceStatus',
  'openNotificationSettings',
  'openBatterySettings',
  'openAppSettings',
  'syncFloatingTask',
  'ev.onboardingDone',
]) {
  const pos = script.indexOf(needle);
  assert.ok(pos > domReadyStart && pos < domReadyEnd, `${needle} must be wired inside DOMContentLoaded`);
}

assert.match(script, /utterance\.rate\s*=\s*preferredTtsRate;/, 'speak() must apply preferredTtsRate');
assert.match(script, /utterance\.pitch\s*=\s*preferredTtsPitch;/, 'speak() must apply preferredTtsPitch');
assert.doesNotMatch(script, /sideSheet\?\.classList|sheetBackdrop\?\.classList/, 'must use document.body.classList.add("menu-open")');

const providerSection = script.slice(
  script.indexOf('async function loadOwnerProviders()'),
  script.indexOf('appNoteSaveButton?.addEventListener')
);
assert.ok(providerSection.length > 100, 'provider/contact/vision/native handlers block missing');
assert.doesNotMatch(providerSection, /innerHTML/, 'new UI handlers must not use innerHTML');
assert.match(providerSection, /createElement/, 'provider list must build DOM safely');
assert.match(providerSection, /textContent/, 'new UI handlers must render text safely');

// Theme reactor states & XSS-safe clock
assert.match(themeJs, /approval:\s*"AWAITING APPROVAL"/);
assert.match(themeJs, /executing:\s*"EXECUTING"/);
assert.match(themeJs, /document\.body\.dataset\.state\s*=\s*st/);
assert.doesNotMatch(themeJs, /c\.innerHTML\s*=/);

// Single AgentEngine includes task-level side-effect fingerprint guard
assert.match(engine, /import crypto from 'node:crypto';/);
assert.match(engine, /actionFingerprints/);
assert.match(engine, /DUPLICATE_ACTION_BLOCKED/);
