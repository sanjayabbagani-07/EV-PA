const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const gradle = fs.readFileSync(path.join(root, 'android/app/build.gradle.kts'), 'utf8');
const manifest = fs.readFileSync(path.join(root, 'android/app/src/main/AndroidManifest.xml'), 'utf8');
const activity = fs.readFileSync(path.join(root, 'android/app/src/main/java/com/evassistant/mobile/MainActivity.java'), 'utf8');
const wakeService = fs.readFileSync(path.join(root, 'android/app/src/main/java/com/evassistant/mobile/WakeWordService.java'), 'utf8');
const accessibility = fs.readFileSync(path.join(root, 'android/app/src/main/res/xml/accessibility_service_config.xml'), 'utf8');
const accessibilityApi31 = fs.readFileSync(path.join(root, 'android/app/src/main/res/xml-v31/accessibility_service_config.xml'), 'utf8');
const accessibilityService = fs.readFileSync(path.join(root, 'android/app/src/main/java/com/evassistant/mobile/EVAccessibilityService.java'), 'utf8');
const commandExecutor = fs.readFileSync(path.join(root, 'android/app/src/main/java/com/evassistant/mobile/AndroidCommandExecutor.java'), 'utf8');
const masterLogo = fs.readFileSync(path.join(root, 'frontend/ev-icon.png'));
const androidLogo = fs.readFileSync(path.join(root, 'android/app/src/main/res/drawable-nodpi/ev_logo.png'));
const legacyLauncherLogo = path.join(root, 'android/app/src/main/res/drawable/ev_logo.xml');
const adaptiveIcon = fs.readFileSync(path.join(root, 'android/app/src/main/res/mipmap-anydpi-v26/ev_launcher.xml'), 'utf8');
const splash = fs.readFileSync(path.join(root, 'android/app/src/main/res/drawable/ev_splash.xml'), 'utf8');
const theme = fs.readFileSync(path.join(root, 'android/app/src/main/res/values/themes.xml'), 'utf8');
const frontend = fs.readFileSync(path.join(root, 'frontend/index.html'), 'utf8');
const settings = fs.readFileSync(path.join(root, 'frontend/settings.html'), 'utf8');
const admin = fs.readFileSync(path.join(root, 'frontend/admin.html'), 'utf8');
const connectors = fs.readFileSync(path.join(root, 'frontend/connectors.html'), 'utf8');
const home = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

assert.match(gradle, /https:\/\/ev-pa-frontend\.vercel\.app\//);
assert.match(gradle, /https:\/\/ev-pa-backend\.onrender\.com/);
assert.doesNotMatch(gradle, /vamshi-vfx\.github\.io\/jarvis-mobile-edition\/frontend/);
assert.match(gradle, /contains\("jarvis-mobile-edition", ignoreCase = true\)/);
assert.match(gradle, /applicationId = "com\.evassistant\.mobile"/);
assert.match(gradle, /isDebuggable = false/);
assert.match(manifest, /android:label="EV"/);
assert.match(manifest, /android:host="ev-pa-frontend\.vercel\.app"/);
assert.match(manifest, /android:icon="@mipmap\/ev_launcher"/);
assert.doesNotMatch(manifest, /android:scheme="http"/);
assert.deepEqual(
    [...manifest.matchAll(/<uses-permission android:name="([^"]+)"\s*\/>/g)].map((match) => match[1]).sort(),
    [
        'android.permission.FOREGROUND_SERVICE',
        'android.permission.FOREGROUND_SERVICE_MEDIA_PROJECTION',
        'android.permission.FOREGROUND_SERVICE_MICROPHONE',
        'android.permission.INTERNET',
        'android.permission.POST_NOTIFICATIONS',
        'android.permission.RECORD_AUDIO'
    ].sort()
);
assert.match(activity, /MIXED_CONTENT_NEVER_ALLOW/);
assert.match(activity, /setSafeBrowsingEnabled\(true\)/);
assert.match(activity, /setAllowFileAccess\(false\)/);
assert.match(activity, /setAllowContentAccess\(false\)/);
assert.match(activity, /evStartupGuardInstalled/);
assert.match(activity, /ev_pa_chat_memory/);
assert.match(activity, /logo\.setImageResource\(R\.drawable\.ev_logo\)/);
assert.match(wakeService, /setLargeIcon\(BitmapFactory\.decodeResource\(getResources\(\), R\.drawable\.ev_logo\)\)/);
assert.match(adaptiveIcon, /<foreground android:drawable="@drawable\/ev_logo"/);
assert.match(adaptiveIcon, /<monochrome android:drawable="@drawable\/ev_notification"/);
assert.match(splash, /@drawable\/ev_logo/);
assert.match(theme, /android:windowBackground">@drawable\/ev_splash/);
assert.equal(crypto.createHash('sha256').update(masterLogo).digest('hex'),
    crypto.createHash('sha256').update(androidLogo).digest('hex'),
    'Android launcher and splash must use the exact tracked EV logo artwork');
assert.equal(fs.existsSync(legacyLauncherLogo), false, 'the replacement vector launcher logo must be removed');
assert.match(frontend, /<img src="ev-icon\.png" alt="EV">/);
assert.match(settings, /<img src="ev-icon\.png" alt="EV logo">/);
assert.match(admin, /src="ev-icon\.png"/);
assert.match(connectors, /src="ev-icon\.png"/);
assert.match(home, /href="\.\/frontend\/ev-icon\.png"/);
assert.doesNotMatch([frontend, settings, admin, connectors, home].join('\n'), /1789578396977-559ec457\.jpg/);
assert.match(accessibility, /android:canRetrieveWindowContent="true"/);
assert.doesNotMatch(accessibility, /accessibilityEventTypes|accessibilityFeedbackType/);
assert.match(accessibilityApi31, /android:isAccessibilityTool="false"/);
assert.match(accessibilityService, /info\.eventTypes = 0/);
assert.match(commandExecutor, /scheme\.equalsIgnoreCase\("https"\)/);
assert.doesNotMatch(commandExecutor, /scheme\.equalsIgnoreCase\("http"\)/);
