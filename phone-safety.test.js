'use strict';
/**
 * Phone control (हाथ) — the "never on its own" drill.
 *
 * Jenni can tap, type and open apps on the phone only when the owner presses
 * the bubble's ✋, speaks, and the voice matches the enrolled owner. These
 * checks read the Java sources and fail the build if anyone ever adds a
 * second way in: a timer, a boot hook, a screen-event reaction, a web-page
 * bridge method, or an action that skips the one-time proof.
 *
 * The behaviour itself (grammar, blocked apps, one-time proof, voice match)
 * is tested in Java by mobile/android/test/run.sh, which CI also runs.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const SRC = path.join(__dirname, 'mobile', 'android', 'java', 'in', 'jenni', 'agent');
const read = (f) => fs.readFileSync(path.join(SRC, f), 'utf8');
const javaFiles = fs.readdirSync(SRC).filter((f) => f.endsWith('.java'));
/** Source without comments, so a word in a Javadoc never fools a check. */
const code = (f) => read(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

const PHONE_FILES = ['JenniPhoneService.java', 'PhoneGate.java', 'PhoneGrammar.java', 'PhonePolicy.java',
  'PhoneCommand.java', 'PhoneStore.java', 'PhoneTranscriber.java', 'VoicePrint.java', 'VoiceCapture.java',
  'VoiceEnrollActivity.java'];

/** The body of `name(...) {` in `src`, by brace matching. */
function body(src, signature) {
  const at = src.indexOf(signature);
  assert.ok(at >= 0, 'missing ' + signature);
  let i = src.indexOf('{', at);
  let depth = 0;
  for (let j = i; j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}') { depth--; if (depth === 0) return src.slice(i + 1, j); }
  }
  throw new Error('unbalanced ' + signature);
}

test('safety: every phone-control file exists', () => {
  for (const f of PHONE_FILES) assert.ok(javaFiles.includes(f), f);
});

test('safety: the accessibility service ignores everything that happens on screen', () => {
  const src = code('JenniPhoneService.java');
  assert.equal(body(src, 'void onAccessibilityEvent(').trim(), '', 'onAccessibilityEvent must stay empty');
  assert.equal(body(src, 'void onInterrupt(').trim(), '', 'onInterrupt must stay empty');
});

test('safety: only the bubble runs a phone command, and only from a finger tap', () => {
  const callers = javaFiles.filter((f) => f !== 'JenniPhoneService.java' && /JenniPhoneService\.run\s*\(/.test(code(f)));
  assert.deepEqual(callers, ['BubbleService.java']);
  const bubble = code('BubbleService.java');
  // run() is reached only from runPhoneCommand (after tap+voice+words) and onYesTap
  const runs = bubble.split(/JenniPhoneService\.run\s*\(/).length - 1;
  assert.equal(runs, 2);
  assert.match(body(bubble, 'void runPhoneCommand('), /JenniPhoneService\.run\s*\(/);
  assert.match(body(bubble, 'void onYesTap('), /JenniPhoneService\.run\s*\(/);
  // and those two start only from the ✋ and हाँ buttons' click listeners
  assert.match(bubble, /phone\.setOnClickListener\(\s*v\s*->\s*onPhoneTap\(\)\s*\)/);
  assert.match(bubble, /yes\.setOnClickListener\(\s*v\s*->\s*onYesTap\(\)\s*\)/);
  assert.equal(bubble.split(/onPhoneTap\s*\(\s*\)/).length - 1, 2, 'onPhoneTap: one definition, one click listener');
  assert.equal(bubble.split(/onYesTap\s*\(\s*\)/).length - 1, 2, 'onYesTap: one definition, one click listener');
  // a fresh tap token is made only inside those two tap handlers
  assert.equal(bubble.split(/gate\.tap\s*\(/).length - 1, 2);
  assert.match(body(bubble, 'void onPhoneTap('), /gate\.tap\s*\(/);
  assert.match(body(bubble, 'void onYesTap('), /gate\.tap\s*\(/);
});

test('safety: a proof needs a passed voice check — a failed or silent check burns the tap', () => {
  const bubble = code('BubbleService.java');
  const issues = bubble.match(/gate\.issue\s*\(\s*tap\s*,\s*(true|false)/g) || [];
  assert.ok(issues.length >= 2);
  // the only `true` (voice passed) is in runPhoneCommand, reached via the voice check
  const passed = issues.filter((s) => /true$/.test(s));
  assert.equal(passed.length, 1);
  assert.match(body(bubble, 'void runPhoneCommand('), /gate\.issue\s*\(\s*tap\s*,\s*true/);
  assert.match(bubble, /VoicePrint\.verify\s*\(/);
});

test('safety: an action happens only inside act(), and act() only after the one-time proof', () => {
  const svc = code('JenniPhoneService.java');
  const actBody = body(svc, 'private Result act(');
  const outside = svc.replace(actBody, '');
  assert.doesNotMatch(outside, /performGlobalAction\s*\(/, 'performGlobalAction outside act()');
  assert.doesNotMatch(outside, /\.performAction\s*\(/, 'performAction outside act()');
  assert.doesNotMatch(outside, /dispatchGesture\s*\(/);
  assert.doesNotMatch(svc, /dispatchGesture\s*\(/);
  // act() is called exactly once, right after gate.consume said yes
  const calls = outside.match(/\bact\s*\(\s*cmd/g) || [];
  assert.equal(calls.length, 1);
  const plan = body(svc, 'private Result plan(');
  assert.ok(plan.indexOf('gate.consume(') >= 0 && plan.indexOf('gate.consume(') < plan.indexOf('act(cmd'), 'consume before act');
  // no other file performs accessibility actions
  for (const f of javaFiles.filter((x) => x !== 'JenniPhoneService.java')) {
    assert.doesNotMatch(code(f), /performGlobalAction\s*\(|\.performAction\s*\(\s*AccessibilityNodeInfo/, f);
  }
});

test('safety: no timer, scheduler, boot hook or background job can start phone work', () => {
  for (const f of PHONE_FILES) {
    const src = code(f);
    assert.doesNotMatch(src, /AlarmManager|JobScheduler|WorkManager|JobService|java\.util\.Timer|ScheduledExecutor|BOOT_COMPLETED/, f);
  }
  // PhoneTranscriber's only delayed post is its own timeout, which can only finish (never act)
  assert.match(code('PhoneTranscriber.java'), /postDelayed\(\(\)\s*->\s*finish\(/);
  for (const f of ['JenniPhoneService.java', 'PhoneGate.java', 'VoicePrint.java', 'PhoneGrammar.java', 'PhonePolicy.java']) {
    assert.doesNotMatch(code(f), /postDelayed|new Thread|Executor/, f);
  }
  // the bubble's delayed jobs never touch phone control (the confirm timer only cancels)
  const bubble = code('BubbleService.java');
  assert.match(bubble, /dropConfirm\s*=\s*this::cancelConfirm|dropConfirm\s*=\s*\(\)\s*->\s*cancelConfirm\(\)/);
  assert.doesNotMatch(body(bubble, 'void cancelConfirm('), /JenniPhoneService\.run|gate\.(confirm|issue|tap)/);
  // the boot receiver never touches phone control
  assert.doesNotMatch(code('BootReceiver.java'), /JenniPhone|PhoneGate|PhoneStore/);
});

test('safety: the web page and its AI model can never drive the phone', () => {
  const plugin = code('JenniNativePlugin.java');
  assert.doesNotMatch(plugin, /JenniPhoneService\.run|PhoneGate|PhoneGrammar|performAction|performGlobalAction/);
  const methods = [...plugin.matchAll(/@PluginMethod\s+public\s+void\s+(\w+)/g)].map((m) => m[1]);
  const phone = methods.filter((m) => /phone|accessib|appinfo/i.test(m)).sort();
  assert.deepEqual(phone, ['openAccessibilitySettings', 'openAppInfo', 'phoneClearLog', 'phoneLog', 'phoneOff', 'phoneSetup', 'phoneStatus'].sort());
  const nativeJs = fs.readFileSync(path.join(__dirname, 'docs', 'native.js'), 'utf8');
  assert.doesNotMatch(nativeJs, /phoneRun|phoneTap|phoneType|phoneOpen|runPhone|performAction/);
  // and nothing in the page's tools can reach phone control
  for (const f of fs.readdirSync(path.join(__dirname, 'docs')).filter((x) => x.endsWith('.js'))) {
    const src = fs.readFileSync(path.join(__dirname, 'docs', f), 'utf8');
    assert.doesNotMatch(src, /JenniNative\.(phoneRun|run|tap|type)\b/, f);
  }
});

test('safety: the service cannot draw gestures and is not exported to other apps', () => {
  const xml = fs.readFileSync(path.join(__dirname, 'mobile', 'android', 'res', 'xml', 'jenni_phone_service.xml'), 'utf8');
  assert.match(xml, /android:canPerformGestures="false"/);
  assert.match(xml, /android:isAccessibilityTool="false"/);
  const patch = fs.readFileSync(path.join(__dirname, 'mobile', 'android', 'patch.mjs'), 'utf8');
  assert.match(patch, /android\.permission\.BIND_ACCESSIBILITY_SERVICE/);
  assert.match(patch, /VoiceEnrollActivity[\s\S]{0,200}android:exported="false"/);
});

test('safety: phone control needs Android 13+, consent, a screen lock and an enrolled voice', () => {
  const store = code('PhoneStore.java');
  const ready = body(store, 'static boolean ready(');
  for (const need of ['voiceLockSupported()', 'consented(', 'enrolled(', 'deviceSecure(', '!recognizerNeedsOwnMic(', 'serviceOn(', 'connected()']) {
    assert.ok(ready.includes(need), need);
  }
  assert.match(body(store, 'static boolean voiceLockSupported('), /SDK_INT\s*>=\s*33/);
  // the words always come from the same audio the voice check heard; a recognizer
  // that opens its own mic is caught and the words are thrown away
  const tr = code('PhoneTranscriber.java');
  assert.match(tr, /EXTRA_AUDIO_SOURCE/);
  assert.match(tr, /registerAudioRecordingCallback/);
  assert.match(tr, /OWN_MIC/);
});

test('safety: the Java drill runs in CI', () => {
  const ci = fs.readFileSync(path.join(__dirname, '.github', 'workflows', 'ci.yml'), 'utf8');
  assert.match(ci, /mobile\/android\/test\/run\.sh/);
});

/* ── the page half: the Home card only opens setup screens ─────────────── */

const N = require('./docs/native.js');
const H = require('./docs/home.js');

test('phone card: one clear step for every state', () => {
  const base = { supported: true, consented: true, enrolled: true, secure: true, service: true, connected: true, ready: true };
  assert.equal(N.phoneStep(base), 'ready');
  assert.equal(N.phoneStep(Object.assign({}, base, { supported: false })), 'unsupported');
  assert.equal(N.phoneStep(Object.assign({}, base, { ownMic: true })), 'ownMic');
  assert.equal(N.phoneStep(Object.assign({}, base, { enrolled: false })), 'setup');
  assert.equal(N.phoneStep(Object.assign({}, base, { consented: false })), 'setup');
  assert.equal(N.phoneStep(Object.assign({}, base, { secure: false })), 'lock');
  assert.equal(N.phoneStep(Object.assign({}, base, { service: false })), 'service');
  assert.equal(N.phoneStep(Object.assign({}, base, { connected: false })), 'starting');
  assert.equal(N.phoneStep(null), 'unsupported');
});

test('phone card: shows only in the app, buttons only open setup, history or switch off', () => {
  const now = new Date(2026, 11, 18, 9);
  assert.equal(H.buildModel({ now, native: { available: false, phone: { step: 'ready' } } }).phone, null);
  assert.equal(H.buildModel({ now, native: { available: true } }).phone, null, 'old APK: no card');
  const allowed = new Set(['setup', 'access', 'info', 'log', 'clear', 'off']);
  for (const step of Object.keys(H.PHONE)) {
    const m = H.buildModel({ now, native: { available: true, phone: { step } } });
    assert.ok(m.phone, step);
    for (const b of m.phone.buttons) assert.ok(allowed.has(b.id), step + ':' + b.id);
    const html = H.html(m);
    assert.match(html, /aria-label="Phone control"/);
  }
});

test('phone card: history is masked text, newest first, and never markup', () => {
  const now = new Date(2026, 11, 18, 9);
  const log = [
    { at: 1, what: 'WhatsApp खोला', done: true },
    { at: 2, what: '<img src=x onerror=alert(1)>', done: false }
  ];
  const m = H.buildModel({ now, native: { available: true, phone: { step: 'ready' }, phoneLog: log } });
  assert.equal(m.phone.log[0].what, '<img src=x onerror=alert(1)>');
  const html = H.html(m);
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /&lt;img/);
  assert.ok(m.phone.buttons.some((b) => b.id === 'clear'));
});
