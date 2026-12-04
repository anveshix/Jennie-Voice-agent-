'use strict';
/**
 * Installing the app. The interesting cases are the platforms where this
 * *cannot* work, because those are where an app looks broken:
 * iOS has no programmatic install, and a standalone window has nothing to offer.
 */
const test = require('node:test');
const assert = require('node:assert');

const I = require('./docs/install.js');

const fakeWin = (opts = {}) => {
  const store = new Map();
  return {
    matchMedia: (q) => ({ matches: Boolean(opts.standalone) && /standalone/.test(q) }),
    navigator: { userAgent: opts.ua || 'Mozilla/5.0 (Linux; Android 14) Chrome/120', maxTouchPoints: opts.touch || 0, standalone: opts.navStandalone },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k)
    }
  };
};

const fakePrompt = (outcome = 'accepted') => {
  const ev = {
    prevented: false,
    outcome,
    preventDefault() { ev.prevented = true; },
    prompt() { ev.prompted = true; return Promise.resolve(); },
    // A real event resolves userChoice *once the prompt is answered*, so the
    // promise must read the outcome at resolve time, not at creation time.
    get userChoice() { return Promise.resolve({ outcome: ev.outcome }); }
  };
  return ev;
};

/* ── the state ──────────────────────────────────────────────────────────── */

test('install: a captured prompt means "install karo" is offered', () => {
  const info = I.status({ prompt: fakePrompt() });
  assert.equal(info.state, 'ready');
  assert.equal(info.canAsk, true);
  assert.match(info.action, /Install/);
});

test('install: inside the installed app there is nothing to offer', () => {
  const info = I.status({ prompt: fakePrompt(), standalone: true });
  assert.equal(info.state, 'installed');
  assert.equal(info.canAsk, false, 'never offer to install the app you are inside');
  assert.match(info.title, /App ki tarah/);
});

test('install: iOS gets instructions, never a fake button', () => {
  const info = I.status({ ios: true });
  assert.equal(info.state, 'ios');
  assert.equal(info.canAsk, false, 'iOS cannot install programmatically — do not pretend');
  assert.match(info.body, /Add to Home Screen|Share/);
});

test('install: iPadOS reports itself as a Mac and is still recognised as iOS', () => {
  assert.equal(I.isIos({ navigator: { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 5 } }), true);
  assert.equal(I.isIos({ navigator: { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 0 } }), false);
});

test('install: an unsupported browser says which one works, instead of doing nothing', () => {
  const info = I.status({});
  assert.equal(info.state, 'unavailable');
  assert.match(info.body, /Chrome|Edge/);
});

test('install: iOS standalone (navigator.standalone) counts as installed', () => {
  assert.equal(I.isStandalone({ matchMedia: () => ({ matches: false }), navigator: { standalone: true } }), true);
});

/* ── when to show a banner ──────────────────────────────────────────────── */

test('install: the banner is offered only when it can actually do something', () => {
  const ready = I.status({ prompt: fakePrompt() });
  assert.equal(I.shouldOffer(ready, {}), true);
  assert.equal(I.shouldOffer(ready, { dismissed: true }), false, '"not now" is respected');
  assert.equal(I.shouldOffer(ready, { standalone: true }), false);
  assert.equal(I.shouldOffer(I.status({ ios: true }), {}), false, 'no banner for instructions we cannot take');
});

/* ── the controller ─────────────────────────────────────────────────────── */

test('install: capturing stops Chrome drawing its own bar, and install() calls prompt once', async () => {
  const w = fakeWin();
  const seen = [];
  const c = I.createController(w, (info) => seen.push(info.state));
  const ev = fakePrompt();
  c.capture(ev);
  assert.equal(ev.prevented, true, 'the default mini-infobar is suppressed');
  assert.equal(c.status().state, 'ready');
  const r = await c.install();
  assert.equal(ev.prompted, true);
  assert.equal(r.outcome, 'accepted');
  assert.equal(seen[seen.length - 1], 'unavailable', 'the event is spent after one use');
});

test('install: a dismissed install is remembered and not offered again', async () => {
  const w = fakeWin();
  const c = I.createController(w);
  const ev = fakePrompt('dismissed');
  c.capture(ev);
  const r = await c.install();
  assert.equal(r.outcome, 'dismissed');
  assert.equal(I.wasDismissed(w), true);
  assert.equal(c.status().canAsk, false);
  assert.equal(I.shouldOffer(c.status(), { dismissed: I.wasDismissed(w) }), false);
});

test('install: a second install() does nothing instead of throwing', async () => {
  const w = fakeWin();
  const c = I.createController(w);
  const ev = fakePrompt();
  c.capture(ev);
  await c.install();
  const before = c.status().state;
  const again = await c.install();
  assert.equal(again.outcome, 'unavailable');
  assert.equal(c.status().state, before);
});

test('install: install() with no captured event resolves, never rejects', async () => {
  const c = I.createController(fakeWin());
  const r = await c.install();
  assert.equal(r.outcome, 'unavailable');
});

test('install: dismiss() remembers the owner said not now', () => {
  const w = fakeWin();
  const c = I.createController(w);
  c.capture(fakePrompt());
  c.dismiss();
  assert.equal(I.wasDismissed(w), true);
  assert.equal(c.status().canAsk, false);
});

test('install: a prompt event with no prompt() resolves instead of throwing', async () => {
  // Some embedded WebViews fire beforeinstallprompt without a working prompt().
  // Throwing here happens inside a click handler, which on a phone looks like
  // a dead button rather than a bug.
  const w = fakeWin();
  const c = I.createController(w);
  const ev = { preventDefault() {}, userChoice: Promise.resolve({ outcome: 'accepted' }) };
  c.capture(ev);
  const r = await c.install();          // must not reject
  assert.equal(r.outcome, 'unavailable');
});
