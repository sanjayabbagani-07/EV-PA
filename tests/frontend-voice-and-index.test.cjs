const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'frontend', 'index.html'), 'utf8');
const script = fs.readFileSync(path.join(root, 'frontend', 'script.js'), 'utf8');

// Voice clarity controls and languages in frontend/index.html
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
]) {
  assert.match(html, new RegExp(`id="${id}"`), `missing #${id} in frontend/index.html`);
}

assert.match(html, /value="hi-IN"/, 'missing Hindi language option');
assert.match(html, /value="en-US"/, 'missing US English language option');
assert.match(html, /script\.js\?v=ev-voice-clarity-1/, 'script.js cache-buster must be bumped');

// Ensure no legacy un-busted script.js or innerHTML in newly added sections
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
]) {
  const pos = script.indexOf(needle);
  assert.ok(pos > domReadyStart && pos < domReadyEnd, `${needle} must be wired inside DOMContentLoaded`);
}

assert.match(script, /utterance\.rate\s*=\s*preferredTtsRate;/, 'speak() must apply preferredTtsRate');
assert.match(script, /utterance\.pitch\s*=\s*preferredTtsPitch;/, 'speak() must apply preferredTtsPitch');

const providerSection = script.slice(
  script.indexOf('async function loadOwnerProviders()'),
  script.indexOf('appNoteSaveButton?.addEventListener')
);
assert.ok(providerSection.length > 100, 'provider/contact/vision handlers block missing');
assert.doesNotMatch(providerSection, /innerHTML/, 'provider/contact/vision UI must not use innerHTML');
assert.match(providerSection, /createElement/, 'provider list must build DOM safely');
assert.match(providerSection, /textContent/, 'provider/contact/vision UI must render text safely');
