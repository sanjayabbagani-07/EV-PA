const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const gradle = fs.readFileSync(path.join(root, 'android/app/build.gradle.kts'), 'utf8');
const manifest = fs.readFileSync(path.join(root, 'android/app/src/main/AndroidManifest.xml'), 'utf8');
const activity = fs.readFileSync(path.join(root, 'android/app/src/main/java/com/evassistant/mobile/MainActivity.java'), 'utf8');

assert.match(gradle, /https:\/\/ev-pa-frontend\.vercel\.app\//);
assert.match(gradle, /https:\/\/ev-pa-backend\.onrender\.com/);
assert.doesNotMatch(gradle, /vamshi-vfx\.github\.io\/jarvis-mobile-edition\/frontend/);
assert.match(gradle, /contains\("jarvis-mobile-edition", ignoreCase = true\)/);
assert.match(gradle, /applicationId = "com\.evassistant\.mobile"/);
assert.match(gradle, /isDebuggable = false/);
assert.match(manifest, /android:label="EV"/);
assert.match(manifest, /android:host="ev-pa-frontend\.vercel\.app"/);
assert.match(activity, /MIXED_CONTENT_NEVER_ALLOW/);
assert.match(activity, /setSafeBrowsingEnabled\(true\)/);
assert.match(activity, /setAllowFileAccess\(false\)/);
assert.match(activity, /setAllowContentAccess\(false\)/);
assert.match(activity, /evStartupGuardInstalled/);
assert.match(activity, /ev_pa_chat_memory/);
