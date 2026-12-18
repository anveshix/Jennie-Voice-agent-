'use strict';
/**
 * The Android bridge (docs/native.js) and the start screen (docs/home.js).
 * Two promises are checked here: a handoff from the bubble never runs while
 * Jenni is locked, and nothing the owner said is lost when no key is set.
 */
const test = require('node:test');
const assert = require('node:assert');

const N = require('./docs/native.js');
const H = require('./docs/home.js');

test('native: unknown kinds and empty text are dropped, text is cleaned and capped', () => {
  assert.equal(N.normalize({ kind: 'shell', text: 'rm -rf' }), null);
  assert.equal(N.normalize({ kind: 'text', text: '   ' }), null);
  assert.equal(N.normalize(null), null);
  assert.deepEqual(N.normalize({ kind: 'TEXT', text: '  kal   10 baje\n yaad dilana ' }), { kind: 'text', text: 'kal 10 baje yaad dilana', at: 0 });
  assert.equal(N.normalize({ kind: 'text', text: 'x'.repeat(9000) }).text.length, N.MAX_TEXT);
});

test('native: a locked app waits, whatever the kind', () => {
  for (const kind of N.KINDS) {
    assert.equal(N.plan({ kind, text: 'hi' }, { locked: true, hasKey: true }).do, 'wait', kind);
  }
});

test('native: unlocked handoffs map to one clear step', () => {
  const ctx = { locked: false, hasKey: true };
  assert.deepEqual(N.plan({ kind: 'text', text: 'notice banao' }, ctx), { do: 'send', text: 'notice banao' });
  assert.equal(N.plan({ kind: 'voice' }, ctx).do, 'voice');
  assert.deepEqual(N.plan({ kind: 'edit', text: 'draft' }, ctx), { do: 'edit', text: 'draft' });
  assert.equal(N.plan({ kind: 'type' }, ctx).do, 'type');
  assert.equal(N.plan({ kind: 'bubble' }, ctx).do, 'bubble');
  assert.equal(N.plan({ kind: 'home' }, ctx).do, 'home');
  assert.equal(N.plan({ kind: 'nope' }, ctx).do, 'none');
});

test('native: without a key the sentence lands in Setup, never lost', () => {
  assert.deepEqual(N.plan({ kind: 'text', text: 'letter likho' }, { locked: false, hasKey: false }), { do: 'setup', text: 'letter likho' });
  assert.equal(N.plan({ kind: 'voice' }, { locked: false, hasKey: false }).do, 'setup');
});

test('native: in a browser the bridge is off and every call resolves', async () => {
  const b = N.createBridge({});
  assert.equal(b.available, false);
  const s = await b.status();
  assert.deepEqual(s, { available: false, overlay: false, running: false, mic: false, widgets: false });
  assert.deepEqual(await b.consume(), []);
  assert.deepEqual(await b.startBubble(), { started: false });
  b.onHandoff(() => { throw new Error('must not be called'); });
});

test('native: in the APK the bridge passes calls through and survives a failing plugin', async () => {
  const calls = [];
  const listeners = {};
  const plugin = {
    status: async () => ({ overlay: true, running: true, widgets: true }),
    startBubble: async () => { calls.push('start'); return { started: true }; },
    stopBubble: async () => { throw new Error('boom'); },
    setVoiceLang: async (a) => { calls.push(a.lang); return {}; },
    pinWidget: async (a) => { calls.push('pin:' + a.which); return { asked: true }; },
    consume: async () => ({ items: [{ kind: 'voice', text: '' }] }),
    addListener: (name, fn) => { listeners[name] = fn; return Promise.resolve({ remove() {} }); }
  };
  const b = N.createBridge({ Capacitor: { Plugins: { JenniNative: plugin } } });
  assert.equal(b.available, true);
  assert.deepEqual(await b.status(), { available: true, overlay: true, running: true, mic: false, widgets: true });
  assert.deepEqual(await b.startBubble(), { started: true });
  assert.deepEqual(await b.stopBubble(), { stopped: false });       // error becomes the fallback
  await b.setVoiceLang('en-IN');
  assert.deepEqual(await b.pinWidget('anything'), { asked: true });
  assert.deepEqual(await b.consume(), [{ kind: 'voice', text: '' }]);
  assert.deepEqual(calls, ['start', 'en-IN', 'pin:main']);
  let woke = 0;
  b.onHandoff(() => { woke += 1; });
  listeners.handoff();
  assert.equal(woke, 1);
});

test('home: greeting follows the hour, date is in Hindi', () => {
  assert.equal(H.greeting(8).hi, 'सुप्रभात');
  assert.equal(H.greeting(14).en, 'Good afternoon');
  assert.equal(H.greeting(19).hi, 'शुभ संध्या');
  assert.equal(H.greeting(2).en, 'Hello');
  assert.equal(H.dateLine(new Date(2026, 11, 17)), 'गुरुवार, 17 दिसंबर');
});

test('home: pills show what needs attention, quiet ones stay out', () => {
  const fresh = H.buildModel({ now: new Date(2026, 11, 17, 9), hasKey: false, pinOn: false, memoryCount: 0 });
  assert.deepEqual(fresh.pills.map((p) => p.id), ['setup', 'security', 'memory']);
  assert.ok(fresh.pills.slice(0, 2).every((p) => p.tone === 'warn'));
  assert.equal(fresh.voiceReady, false);
  assert.equal(fresh.bubble, null, 'no bubble card in a browser');

  const busy = H.buildModel({ now: new Date(2026, 11, 17, 9), hasKey: true, provider: 'Groq', pinOn: true, memoryCount: 12, pending: 2, drafts: 1 });
  assert.deepEqual(busy.pills.map((p) => p.id), ['setup', 'security', 'memory', 'waiting', 'drafts']);
  assert.equal(busy.pills[0].text, 'Groq जुड़ा');
  assert.equal(busy.pills[2].text, '12 यादें');
});

test('home: the bubble card asks for permission first, then offers on and off', () => {
  const base = { now: new Date(2026, 11, 17, 9), hasKey: true };
  const ask = H.buildModel(Object.assign({}, base, { native: { available: true, overlay: false, running: false, widgets: true } }));
  assert.match(ask.bubble.button, /Allow/);
  assert.equal(ask.bubble.widget, true);
  const off = H.buildModel(Object.assign({}, base, { native: { available: true, overlay: true, running: false } }));
  assert.match(off.bubble.button, /Turn on/);
  const on = H.buildModel(Object.assign({}, base, { native: { available: true, overlay: true, running: true } }));
  assert.match(on.bubble.button, /Turn off/);
});

test('home: starters only prefill, and every label is bilingual', () => {
  assert.equal(H.ACTIONS.length, 6);
  for (const a of H.ACTIONS) {
    assert.ok(a.hi && a.en && a.fill, a.id);
    assert.ok(!/\n/.test(a.fill), 'a starter never ends a line (it would send on Enter)');
    assert.equal(H.actionById(a.id), a);
  }
  assert.equal(H.actionById('nope'), null);
});

test('home: html escapes what it shows and marks every tap target', () => {
  const m = H.buildModel({ now: new Date(2026, 11, 17, 9), hasKey: true, provider: '<img onerror=x>', pinOn: true, native: { available: true, overlay: true, widgets: true } });
  const out = H.html(m);
  assert.ok(!out.includes('<img'));
  assert.ok(out.includes('&lt;img'));
  for (const kind of ['voice', 'pill', 'action', 'bubble', 'widget']) assert.ok(out.includes('data-home="' + kind + '"'), kind);
});

test('home: render reports taps through one listener, however often it repaints', () => {
  let JSDOM;
  try { ({ JSDOM } = require('jsdom')); } catch (error) { return; }
  const dom = new JSDOM('<div id="home"></div>');
  const el = dom.window.document.getElementById('home');
  const seen = [];
  const m = H.buildModel({ now: new Date(2026, 11, 17, 9), hasKey: true });
  H.render(el, m, (k, id) => seen.push(k + ':' + id));
  H.render(el, m, (k, id) => seen.push('2-' + k + ':' + id));
  el.querySelector('[data-home="action"][data-id="lesson"]').click();
  el.querySelector('.home__core').click();
  assert.deepEqual(seen, ['2-action:lesson', '2-voice:']);
});

test('native: a request that waited over 10 minutes is never sent by itself', () => {
  const t0 = 1_700_000_000_000;
  const old = { kind: 'text', text: 'sabko bhejo', at: t0 };
  const later = t0 + N.STALE_MS + 1;
  assert.deepEqual(N.plan(old, { hasKey: true, now: t0 + 1000 }), { do: 'send', text: 'sabko bhejo' });
  assert.deepEqual(N.plan(old, { hasKey: true, now: later }), { do: 'edit', text: 'sabko bhejo', stale: true });
  assert.deepEqual(N.plan({ kind: 'voice', at: t0 }, { hasKey: true, now: later }), { do: 'home', text: '', stale: true }, 'an old "listen" does not open the mic');
  assert.equal(N.plan(old, { hasKey: true, locked: true, now: later }).do, 'wait', 'still waits while locked');
  assert.equal(N.plan({ kind: 'text', text: 'x' }, { hasKey: true, now: later }).do, 'send', 'no time stamp: no stale check');
  assert.equal(N.isStale({ at: 'junk' }, later), false);
});
