const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const service = fs.readFileSync(path.join(root, 'android/app/src/main/java/com/evassistant/mobile/EVAccessibilityService.java'), 'utf8');
const configs = ['xml', 'xml-v31'].map((dir) => fs.readFileSync(path.join(root, `android/app/src/main/res/${dir}/accessibility_service_config.xml`), 'utf8'));
const manifest = fs.readFileSync(path.join(root, 'android/app/src/main/AndroidManifest.xml'), 'utf8');
const prompt = fs.readFileSync(path.join(root, 'backend/agent/prompt.mjs'), 'utf8');

test('EV keeps one accessibility service and does not subscribe to UI events', () => {
  assert.equal((manifest.match(/android\.accessibilityservice\.AccessibilityService"/g) || []).length, 1);
  assert.match(service, /info\.eventTypes\s*=\s*0/);
  assert.match(service, /FLAG_RETRIEVE_INTERACTIVE_WINDOWS/);
  for (const config of configs) {
    assert.match(config, /flagRetrieveInteractiveWindows/);
    assert.doesNotMatch(config, /canRetrieveInteractiveWindows=/);
  }
});

test('explicit screen reads include bounded multi-window summaries without editable values', () => {
  assert.match(service, /summarizeWindows\(root\)/);
  assert.match(service, /data\.put\("windowSummaries"/);
  assert.match(service, /data\.put\("splitScreenDetected"/);
  assert.match(service, /included\s*>=\s*8/);
  assert.match(service, /editableValuesIncluded",\s*false/);
});

test('element references are re-identified using role, resource id, label and geometry', () => {
  assert.match(service, /final String resourceId/);
  assert.match(service, /innerControlText\(node\)/);
  assert.match(service, /semanticRole\(cls, node\)/);
  assert.match(service, /roleMatches/);
  assert.match(service, /resourceMatches/);
  assert.match(service, /snap\.label\.equals\(label\)/);
  assert.match(service, /tolerance\s*=\s*Math\.max/);
});

test('screen changes invalidate previously issued snapshots', () => {
  assert.match(service, /boolean screenChanged\s*=\s*!lastSnapshotFingerprint/);
  assert.match(service, /"screen_changed"/);
  assert.match(service, /if \(!preserveElementRefs\) lastElements\.clear\(\)/);
  assert.match(prompt, /resource id when available/);
});
