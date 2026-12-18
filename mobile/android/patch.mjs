#!/usr/bin/env node
/**
 * Turns the plain `npx cap add android` project into Jenni's app:
 *   • native code (floating bubble, widgets, quick tile, boot restore, handoffs,
 *     phone control "हाथ": an accessibility service locked to the owner's voice)
 *   • resources (layouts, drawables, strings, widget info, launcher icons)
 *   • AndroidManifest (permissions, components, Google sign-in return link)
 *   • dark theme + a calm splash (five blue bars on dark, no big blue disc)
 *   • versionCode from CI so a new APK installs over the old one
 *   • security: no backups of Jenni's storage; a non-debuggable release build
 *
 * Run from the repo root after `npx cap add android`:  node mobile/android/patch.mjs
 * Every step checks that it changed what it meant to change, and stops the
 * build loudly if the Capacitor template ever moves under it.
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const APP = path.join(ROOT, 'android', 'app');
const MAIN = path.join(APP, 'src', 'main');
const RES = path.join(MAIN, 'res');
const HERE = path.join(ROOT, 'mobile', 'android');

function fail(msg) {
  console.error('patch.mjs: ' + msg);
  process.exit(1);
}
function read(p) {
  if (!fs.existsSync(p)) fail('missing ' + path.relative(ROOT, p) + ' — run `npx cap add android` first');
  return fs.readFileSync(p, 'utf8');
}
function once(text, needle, replacement, label) {
  const n = text.split(needle).length - 1;
  if (n !== 1) fail(label + ': expected the template text once, found ' + n);
  return text.replace(needle, replacement);
}
function copyTree(from, to) {
  let n = 0;
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const a = path.join(from, entry.name);
    const b = path.join(to, entry.name);
    if (entry.isDirectory()) {
      fs.mkdirSync(b, { recursive: true });
      n += copyTree(a, b);
    } else {
      fs.copyFileSync(a, b);
      n += 1;
    }
  }
  return n;
}

/* 1. native code and resources */
const javaOut = path.join(MAIN, 'java');
const copiedJava = copyTree(path.join(HERE, 'java'), javaOut);
const copiedRes = copyTree(path.join(HERE, 'res'), RES);
const copiedIcons = copyTree(path.join(ROOT, 'mobile', 'res'), RES);
console.log('copied', copiedJava, 'java,', copiedRes, 'res,', copiedIcons, 'icon files');

/* 2. manifest */
const manifestPath = path.join(MAIN, 'AndroidManifest.xml');
let m = read(manifestPath);
if (m.includes('in.jenni.agent.BubbleService')) fail('manifest already patched — start from a fresh `npx cap add android`');

const perms = [
  'android.permission.RECORD_AUDIO',
  'android.permission.MODIFY_AUDIO_SETTINGS',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.WAKE_LOCK',
  'android.permission.SYSTEM_ALERT_WINDOW',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_MICROPHONE',
  'android.permission.FOREGROUND_SERVICE_SPECIAL_USE',
  'android.permission.RECEIVE_BOOT_COMPLETED',
  'android.permission.VIBRATE'
].map((p) => '    <uses-permission android:name="' + p + '" />').join('\n');
const queries = [
  '    <queries>',
  '        <intent>',
  '            <action android:name="android.speech.RecognitionService" />',
  '        </intent>',
  '        <intent>',
  '            <action android:name="android.intent.action.MAIN" />',
  '            <category android:name="android.intent.category.LAUNCHER" />',
  '        </intent>',
  '        <intent>',
  '            <action android:name="android.intent.action.TTS_SERVICE" />',
  '        </intent>',
  '    </queries>'
].join('\n');
m = once(m, '    <application', perms + '\n' + queries + '\n\n    <application', 'permissions');

// Keys, the PIN vault and the Google token live in the WebView's storage:
// keep them out of cloud backups and phone-to-phone copies.
m = once(m, 'android:allowBackup="true"', 'android:allowBackup="false"\n        android:fullBackupContent="false"\n        android:dataExtractionRules="@xml/jenni_no_backup"', 'no backups');

m = once(m, 'android:name=".MainActivity"',
  'android:name=".MainActivity"\n            android:screenOrientation="portrait"\n            android:windowSoftInputMode="adjustResize"',
  'activity attributes');

const oauth = [
  '            <intent-filter>',
  '                <action android:name="android.intent.action.VIEW" />',
  '                <category android:name="android.intent.category.DEFAULT" />',
  '                <category android:name="android.intent.category.BROWSABLE" />',
  '                <data android:scheme="in.jenni.agent" android:host="oauth" />',
  '            </intent-filter>',
  '        </activity>'
].join('\n');
m = once(m, '        </activity>', oauth, 'oauth return link');

const components = `
        <!-- Floating bubble over other apps (see mobile/android/java/.../BubbleService.java) -->
        <service
            android:name="in.jenni.agent.BubbleService"
            android:exported="false"
            android:foregroundServiceType="microphone|specialUse">
            <property
                android:name="android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE"
                android:value="Floating voice shortcut the user turns on: a bubble over other apps that starts dictation for the assistant when tapped." />
        </service>

        <receiver android:name="in.jenni.agent.BootReceiver" android:exported="false">
            <intent-filter>
                <action android:name="android.intent.action.BOOT_COMPLETED" />
                <action android:name="android.intent.action.MY_PACKAGE_REPLACED" />
            </intent-filter>
        </receiver>

        <receiver
            android:name="in.jenni.agent.JenniWidget"
            android:exported="false"
            android:label="Jenni">
            <intent-filter>
                <action android:name="android.appwidget.action.APPWIDGET_UPDATE" />
            </intent-filter>
            <meta-data android:name="android.appwidget.provider" android:resource="@xml/jenni_widget_info" />
        </receiver>

        <receiver
            android:name="in.jenni.agent.JenniMicWidget"
            android:exported="false"
            android:label="Jenni mic">
            <intent-filter>
                <action android:name="android.appwidget.action.APPWIDGET_UPDATE" />
            </intent-filter>
            <meta-data android:name="android.appwidget.provider" android:resource="@xml/jenni_widget_mic_info" />
        </receiver>

        <service
            android:name="in.jenni.agent.JenniTile"
            android:exported="true"
            android:icon="@drawable/jenni_stat"
            android:label="@string/jenni_tile_label"
            android:permission="android.permission.BIND_QUICK_SETTINGS_TILE">
            <intent-filter>
                <action android:name="android.service.quicksettings.action.QS_TILE" />
            </intent-filter>
            <meta-data android:name="android.service.quicksettings.ACTIVE_TILE" android:value="false" />
        </service>

        <!-- Phone control "हाथ": acts only on the owner's live, voice-checked command after a tap on the bubble.
             Never on its own: no events handled, no timers (see JenniPhoneService.java and phone-safety.test.js). -->
        <service
            android:name="in.jenni.agent.JenniPhoneService"
            android:exported="false"
            android:label="@string/jenni_phone_label"
            android:permission="android.permission.BIND_ACCESSIBILITY_SERVICE">
            <intent-filter>
                <action android:name="android.accessibilityservice.AccessibilityService" />
            </intent-filter>
            <meta-data android:name="android.accessibilityservice" android:resource="@xml/jenni_phone_service" />
        </service>

        <activity
            android:name="in.jenni.agent.VoiceEnrollActivity"
            android:exported="false"
            android:excludeFromRecents="true"
            android:screenOrientation="portrait"
            android:theme="@android:style/Theme.DeviceDefault.NoActionBar" />
    </application>`;
m = once(m, '    </application>', components.replace(/^\n/, ''), 'components');
fs.writeFileSync(manifestPath, m);

/* 3. colours, theme, splash */
const bgPath = path.join(RES, 'values', 'ic_launcher_background.xml');
let bg = read(bgPath);
bg = bg.replace(/<color name="ic_launcher_background">[^<]*<\/color>/, '<color name="ic_launcher_background">#0B0F17</color>');
if (!bg.includes('#0B0F17')) fail('launcher background colour not found');
fs.writeFileSync(bgPath, bg);

const stylesPath = path.join(RES, 'values', 'styles.xml');
let st = read(stylesPath);
const dark = [
  '<item name="android:background">@color/ic_launcher_background</item>',
  '        <item name="android:windowBackground">@color/ic_launcher_background</item>',
  '        <item name="android:statusBarColor">@color/ic_launcher_background</item>',
  '        <item name="android:navigationBarColor">@color/ic_launcher_background</item>',
  '        <item name="android:windowLightStatusBar">false</item>'
].join('\n');
st = once(st, '<item name="android:background">@null</item>', dark, 'dark app theme');
const splash = [
  '<item name="android:background">@color/ic_launcher_background</item>',
  '        <item name="android:windowBackground">@color/ic_launcher_background</item>',
  '        <item name="windowSplashScreenBackground">@color/ic_launcher_background</item>',
  '        <item name="windowSplashScreenAnimatedIcon">@drawable/jenni_splash</item>',
  '        <item name="postSplashScreenTheme">@style/AppTheme.NoActionBar</item>'
].join('\n');
st = once(st, '<item name="android:background">@drawable/splash</item>', splash, 'splash theme');
fs.writeFileSync(stylesPath, st);

/* 4. version: every CI run is a higher versionCode, so updates install over the old app */
const gradlePath = path.join(APP, 'build.gradle');
let g = read(gradlePath);
const code = Math.max(1, parseInt(process.env.JENNI_VERSION_CODE || '1', 10) || 1);
const name = String(process.env.JENNI_VERSION_NAME || ('1.' + code)).replace(/[^\w.\-]/g, '');
g = once(g, /versionCode \d+/.exec(g) ? /versionCode \d+/.exec(g)[0] : 'versionCode 1', 'versionCode ' + code, 'versionCode');
g = once(g, /versionName "[^"]*"/.exec(g) ? /versionName "[^"]*"/.exec(g)[0] : 'versionName "1.0"', 'versionName "' + name + '"', 'versionName');
// A release build (not debuggable: no `adb run-as` into Jenni's storage),
// signed with the same key the debug build used, so updates still install.
g = once(g, 'minifyEnabled false', 'minifyEnabled false\n            signingConfig signingConfigs.debug', 'release signing');
fs.writeFileSync(gradlePath, g);

/* 5. sanity: what the build will rely on */
const must = [
  [manifestPath, 'SYSTEM_ALERT_WINDOW'], [manifestPath, 'android:scheme="in.jenni.agent"'],
  [manifestPath, 'PROPERTY_SPECIAL_USE_FGS_SUBTYPE'], [manifestPath, 'jenni_widget_mic_info'],
  [manifestPath, 'android:allowBackup="false"'], [gradlePath, 'signingConfig signingConfigs.debug'],
  [manifestPath, 'BIND_ACCESSIBILITY_SERVICE'], [manifestPath, '@xml/jenni_phone_service'],
  [manifestPath, 'in.jenni.agent.VoiceEnrollActivity'], [manifestPath, 'android.intent.category.LAUNCHER'],
  [path.join(RES, 'xml', 'jenni_phone_service.xml'), 'canRetrieveWindowContent'],
  [stylesPath, 'windowSplashScreenAnimatedIcon'], [stylesPath, 'statusBarColor'],
  [path.join(javaOut, 'in', 'jenni', 'agent', 'MainActivity.java'), 'registerPlugin(JenniNativePlugin.class)']
];
for (const [file, text] of must) if (!fs.readFileSync(file, 'utf8').includes(text)) fail(path.basename(file) + ' lacks ' + text);
console.log('patched: manifest, theme, splash, version', code, '(' + name + ')');
