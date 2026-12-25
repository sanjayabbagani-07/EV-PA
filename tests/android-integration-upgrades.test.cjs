const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

test('MainActivity exposes private contact picker with confirm dialog and ACTION_DIAL without broad contacts/call permissions', () => {
  const main = fs.readFileSync(path.join(ROOT, 'android/app/src/main/java/com/evassistant/mobile/MainActivity.java'), 'utf8');
  const manifest = fs.readFileSync(path.join(ROOT, 'android/app/src/main/AndroidManifest.xml'), 'utf8');

  assert.match(main, /chooseContactToCall\(\)/);
  assert.match(main, /Intent\.ACTION_PICK/);
  assert.match(main, /AlertDialog\.Builder/);
  assert.match(main, /Intent\.ACTION_DIAL/);
  assert.doesNotMatch(main, /Intent\.ACTION_CALL/);

  assert.doesNotMatch(manifest, /READ_CONTACTS/);
  assert.doesNotMatch(manifest, /CALL_PHONE/);
  assert.doesNotMatch(manifest, /SYSTEM_ALERT_WINDOW/);
});

test('GitHub Actions Android workflows avoid legacy tools package and run backend/desktop test job', () => {
  const androidCi = fs.readFileSync(path.join(ROOT, '.github/workflows/android.yml'), 'utf8');
  const androidRelease = fs.readFileSync(path.join(ROOT, '.github/workflows/android-release.yml'), 'utf8');

  for (const wf of [androidCi, androidRelease]) {
    assert.match(wf, /packages:\s*"platforms;android-35 build-tools;35\.0\.0"/);
  }
  assert.match(androidCi, /backend-and-desktop:/);
  assert.match(androidCi, /npm --prefix backend test/);
  assert.match(androidCi, /deektop-agent/);
});
