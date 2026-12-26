'use strict';
/**
 * The Android app, used the way a person uses it — in a fake phone.
 *
 * The whole page (index.html + every script) boots in jsdom with a stand-in
 * for the native JenniNative plugin. Each test then does what a user does:
 * turn the bubble on, speak a sentence over another app and press
 * "Jenni से करवाओ", tap a widget, come back after an hour, and so on, and
 * checks what the page really did (what was sent, what landed in the box).
 *
 * It cannot press real Android buttons; mobile/android/*.java is checked by
 * the APK build. This covers the page half of every bubble/widget journey.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');

const DOCS = path.join(__dirname, 'docs');
const HTML = fs.readFileSync(path.join(DOCS, 'index.html'), 'utf8')
  .replace(/<script src="\.\/([\w.-]+)"><\/script>/g, (m, file) =>
    '<script>' + fs.readFileSync(path.join(DOCS, file), 'utf8').replace(/<\/script/gi, '<\\/script') + '</script>');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** What jsdom lacks but every phone WebView has. */
function phoneBasics(w) {
  w.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
  w.Element.prototype.scrollTo = function scrollTo() {};
  w.Element.prototype.scrollIntoView = function scrollIntoView() {};
}
const CFG = { provider: 'groq', apiKey: 'gsk_test_only', baseUrl: 'https://api.groq.com/openai/v1', model: 'test-model', transcribe: '' };

/** Boot Jenni in a fake phone. `storage` is localStorage before boot. */
async function phone({ storage = {}, status = {}, phoneCtl = null } = {}) {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => errors.push(String((e && e.message) || e)));
  const fetches = [];
  const dom = new JSDOM(HTML, {
    url: 'https://localhost/index.html',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    virtualConsole: vc,
    beforeParse(w) {
      Object.entries(storage).forEach(([k, v]) => w.localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v)));
      phoneBasics(w);
      w.fetch = (url, opts) => {
        fetches.push({ url: String(url), body: String((opts && opts.body) || '') });
        return Promise.reject(new Error('offline in tests'));
      };
      const calls = [];
      const listeners = {};
      const st = Object.assign({ available: true, overlay: true, running: false, mic: true, widgets: true, recognizer: true, lang: 'hi-IN' }, status);
      const queue = [];
      w.Capacitor = {
        isNativePlatform: () => true,
        getPlatform: () => 'android',
        Plugins: {
          JenniNative: {
            status: async () => { calls.push('status'); return Object.assign({}, st); },
            startBubble: async () => {
              calls.push('startBubble');
              if (!st.overlay) return { started: false, needs: 'overlay' };
              st.running = true;
              return { started: true };
            },
            stopBubble: async () => { calls.push('stopBubble'); st.running = false; return { stopped: true }; },
            openOverlaySettings: async () => ({}),
            setVoiceLang: async (a) => { calls.push('lang:' + a.lang); return {}; },
            pinWidget: async (a) => { calls.push('pin:' + a.which); return { asked: true }; },
            consume: async () => { calls.push('consume'); return { items: queue.splice(0) }; },
            ...(phoneCtl ? {
              phoneStatus: async () => { calls.push('phoneStatus'); return Object.assign({}, phoneCtl); },
              phoneSetup: async () => { calls.push('phoneSetup'); return { opened: true }; },
              phoneOff: async () => { calls.push('phoneOff'); Object.assign(phoneCtl, { consented: false, enrolled: false, ready: false }); return { off: true }; },
              openAccessibilitySettings: async () => { calls.push('openAccessibility'); return {}; },
              openAppInfo: async () => { calls.push('openAppInfo'); return {}; },
              phoneLog: async () => { calls.push('phoneLog'); return { items: [{ at: Date.now(), what: 'WhatsApp खोला', done: true }] }; },
              phoneClearLog: async () => { calls.push('phoneClearLog'); return {}; }
            } : {}),
            addListener: async (name, fn) => { listeners[name] = fn; return { remove() {} }; }
          }
        }
      };
      // the "native side": queue a handoff and ping the page, like Handoff.openApp()
      w.__native = {
        calls, st,
        hand(kind, text, at) {
          queue.push({ kind, text: text || '', at: at || Date.now() });
          if (listeners.handoff) listeners.handoff();
        }
      };
    }
  });
  await sleep(700);
  const w = dom.window;
  const d = w.document;
  return {
    w, d, errors, fetches,
    native: w.__native,
    $: (id) => d.getElementById(id),
    toast: () => (d.getElementById('toastHost') ? d.getElementById('toastHost').textContent : ''),
    chatText: () => (d.getElementById('messages') ? d.getElementById('messages').textContent : ''),
    sentToModel: (needle) => fetches.some((f) => f.body.includes(needle)),
    close: () => w.close()
  };
}

test('user: first open with a key — clean start screen, bubble card, no errors', async () => {
  const p = await phone({ storage: { jenni_cfg_v1: CFG } });
  try {
    assert.deepEqual(p.errors, []);
    assert.equal(p.$('app').hidden, false, 'the app is on screen');
    const home = p.$('home');
    assert.ok(home && home.querySelector('[data-home="voice"]'), 'the big tap-to-speak orb is there');
    assert.ok(home.querySelector('[data-home="bubble"]'), 'the floating-bubble card is there in the APK');
    assert.ok(home.querySelector('[data-home="widget"]'), 'and "Add widget"');
    assert.ok(p.native.calls.includes('consume'), 'it checked for waiting bubble work on start');
    assert.ok(!p.$('nativeWidgetRow').hidden, 'Setup shows the widget buttons on a phone that can pin them');
  } finally { p.close(); }
});

test('user: turns the bubble on without the overlay permission, grants it, comes back — bubble is on', async () => {
  const p = await phone({ storage: { jenni_cfg_v1: CFG }, status: { overlay: false } });
  try {
    p.$('home').querySelector('[data-home="bubble"]').click();
    await sleep(80);
    assert.match(p.toast(), /Display over other apps/, 'told where to allow it');
    assert.equal(p.native.st.running, false);
    p.native.st.overlay = true;                       // user flips the switch in Android settings
    p.d.dispatchEvent(new p.w.Event('resume'));       // and comes back to Jenni
    await sleep(120);
    assert.equal(p.native.st.running, true, 'it finished turning on by itself');
    assert.equal(p.$('botToggle').checked, true, 'the Setup switch agrees');
    assert.match(p.toast(), /Bubble chalu/);
  } finally { p.close(); }
});

test('user: turns the bubble off from the Setup switch', async () => {
  const p = await phone({ storage: { jenni_cfg_v1: CFG }, status: { running: true } });
  try {
    const sw = p.$('botToggle');
    sw.checked = false;
    sw.dispatchEvent(new p.w.Event('change'));
    await sleep(80);
    assert.ok(p.native.calls.includes('stopBubble'));
    assert.equal(p.native.st.running, false);
  } finally { p.close(); }
});

test('user: speaks over WhatsApp, presses "Jenni से करवाओ" — the sentence goes to Jenni', async () => {
  const p = await phone({ storage: { jenni_cfg_v1: CFG } });
  try {
    p.native.hand('text', 'कल की छुट्टी का नोटिस बनाओ');
    await sleep(200);
    assert.ok(p.chatText().includes('कल की छुट्टी का नोटिस बनाओ'), 'it shows as my message');
    assert.ok(p.sentToModel('कल की छुट्टी का नोटिस बनाओ'), 'and it was sent to the model');
  } finally { p.close(); }
});

test('user: presses "✎ बदलो" — the words wait in the box, nothing is sent', async () => {
  const p = await phone({ storage: { jenni_cfg_v1: CFG } });
  try {
    p.native.hand('edit', 'principal ko mail likho');
    await sleep(200);
    assert.equal(p.$('input').value, 'principal ko mail likho');
    assert.equal(p.fetches.length, 0, 'not sent');
  } finally { p.close(); }
});

test('user: an old request (phone stayed locked for an hour) is not sent by itself', async () => {
  const p = await phone({ storage: { jenni_cfg_v1: CFG } });
  try {
    p.native.hand('text', 'sabko reminder bhejo', Date.now() - 60 * 60 * 1000);
    await sleep(200);
    assert.equal(p.$('input').value, 'sabko reminder bhejo', 'the words are in the box to check');
    assert.equal(p.sentToModel('sabko reminder bhejo'), false, 'but nothing went out');
    assert.match(p.toast(), /purani/i, 'and the user is told why');
  } finally { p.close(); }
});

test('user: spoken text with HTML in it shows as text, never as markup', async () => {
  const p = await phone({ storage: { jenni_cfg_v1: CFG } });
  try {
    p.native.hand('text', '<img src=x onerror="window.__pwned=1"> hello');
    await sleep(200);
    assert.equal(p.$('messages').querySelector('img'), null, 'no image element was made');
    assert.equal(p.w.__pwned, undefined);
  } finally { p.close(); }
});

test('user: junk from the native side (unknown kind, empty text) does nothing', async () => {
  const p = await phone({ storage: { jenni_cfg_v1: CFG } });
  try {
    const before = p.chatText();
    p.native.hand('sms', 'pay 500 to x');
    p.native.hand('text', '   ');
    await sleep(200);
    assert.equal(p.fetches.length, 0);
    assert.equal(p.chatText(), before);
    assert.equal(p.$('input').value, '');
  } finally { p.close(); }
});

test('user: brand-new phone, no key yet — a widget sentence waits for setup, nothing is sent', async () => {
  const p = await phone({ storage: {} });
  try {
    assert.equal(p.$('gate').hidden, false, 'the first-time setup screen shows');
    p.native.hand('text', 'aaj ka homework');
    await sleep(200);
    assert.equal(p.fetches.length, 0, 'nothing goes anywhere before a key exists');
    assert.equal(p.chatText().includes('aaj ka homework'), false);
    assert.match(p.$('gateResult').textContent, /Pehle key Save karo/, 'and the setup screen says the request runs after a key is saved');
  } finally { p.close(); }
});

test('user: PIN is on and Jenni is locked — the bubble request waits, nothing is sent', async () => {
  const p = await phone({ storage: { jenni_lock_v1: { enabled: true, idleMs: 300000, lockOnHide: true }, jenni_vault_v1: { v: 1, salt: 'x', iv: 'x', ct: 'x' } } });
  try {
    assert.equal(p.$('lockScreen').hidden, false, 'the PIN screen shows');
    p.native.hand('text', 'mera result bhejo');
    await sleep(200);
    assert.equal(p.fetches.length, 0, 'locked means nothing goes out');
    assert.match(p.$('lockResult').textContent, /PIN daalo/, 'and the user is told it will run after the PIN');
  } finally { p.close(); }
});

test('user: taps a start-screen idea — it is typed for them to finish', async () => {
  const p = await phone({ storage: { jenni_cfg_v1: CFG } });
  try {
    const card = p.$('home').querySelector('[data-home="action"]');
    card.click();
    await sleep(50);
    assert.ok(p.$('input').value.length > 0, 'the composer has the starter text');
    assert.equal(p.fetches.length, 0, 'and nothing was sent yet');
  } finally { p.close(); }
});

test('user: switches voice to English — the bubble listens in English too', async () => {
  const p = await phone({ storage: { jenni_cfg_v1: CFG } });
  try {
    p.$('btnVoiceLang').click();
    await sleep(50);
    assert.ok(p.native.calls.includes('lang:en-IN'));
  } finally { p.close(); }
});

test('user: taps "Add widget" — Android is asked to pin it', async () => {
  const p = await phone({ storage: { jenni_cfg_v1: CFG } });
  try {
    p.$('home').querySelector('[data-home="widget"]').click();
    await sleep(50);
    assert.ok(p.native.calls.includes('pin:main'));
    assert.match(p.toast(), /Add/);
  } finally { p.close(); }
});

const PHONE_READY = { supported: true, consented: true, enrolled: true, secure: true, service: true, connected: true, ownMic: false, ready: true };

test('user: phone control not set up — the Home card opens setup, and the page never drives the phone', async () => {
  const p = await phone({ storage: { jenni_cfg_v1: CFG }, phoneCtl: Object.assign({}, PHONE_READY, { consented: false, enrolled: false, ready: false }) });
  try {
    assert.deepEqual(p.errors, []);
    const card = p.$('home').querySelector('[aria-label="Phone control"]');
    assert.ok(card, 'phone-control card is there');
    card.querySelector('[data-home="phone"][data-id="setup"]').click();
    await sleep(50);
    assert.ok(p.native.calls.includes('phoneSetup'));
    const acting = p.native.calls.filter((c) => !/^(status|phoneStatus|consume|phoneSetup|lang:)/.test(c));
    assert.deepEqual(acting, [], 'nothing else was asked of the phone');
  } finally { p.close(); }
});

test('user: phone control on — sees today\'s history, then turns it off', async () => {
  const p = await phone({ storage: { jenni_cfg_v1: CFG }, phoneCtl: Object.assign({}, PHONE_READY) });
  try {
    const btn = (id) => p.$('home').querySelector('[data-home="phone"][data-id="' + id + '"]');
    assert.ok(btn('off'));
    btn('log').click();
    await sleep(60);
    assert.match(p.$('home').textContent, /WhatsApp खोला/);
    btn('off').click();
    await sleep(120);
    assert.ok(p.native.calls.includes('phoneOff'));
    assert.match(p.toast(), /Phone control band/);
    assert.ok(btn('setup'), 'back to set-up');
  } finally { p.close(); }
});

test('user: an older APK without phone control shows no phone card', async () => {
  const p = await phone({ storage: { jenni_cfg_v1: CFG } });
  try {
    assert.equal(p.$('home').querySelector('[aria-label="Phone control"]'), null);
  } finally { p.close(); }
});

test('user: in a normal browser (no APK) none of the native parts show', async () => {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => errors.push(String((e && e.message) || e)));
  const dom = new JSDOM(HTML, {
    url: 'https://localhost/index.html', runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.localStorage.setItem('jenni_cfg_v1', JSON.stringify(CFG));
      phoneBasics(w);
    }
  });
  await sleep(500);
  try {
    assert.deepEqual(errors, []);
    const d = dom.window.document;
    assert.equal(d.getElementById('home').querySelector('[data-home="bubble"]'), null, 'no bubble card');
    assert.equal(d.getElementById('nativeWidgetRow').hidden, true, 'no widget buttons');
  } finally { dom.window.close(); }
});
