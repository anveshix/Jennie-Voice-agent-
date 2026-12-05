'use strict';
/**
 * The bottom bar. These tests exist to make one promise checkable:
 * **removing a tab must not remove a feature.** Everything that lost its tab
 * has to stay routable, or the declutter is just deletion with better manners.
 */
const test = require('node:test');
const assert = require('node:assert');

const N = require('./docs/nav.js');

test('nav: five tabs is what a phone bar can carry', () => {
  assert.equal(N.TABS.length, 5);
  assert.deepEqual(N.ids(), ['chat', 'voice', 'waiting', 'drafts', 'drive']);
});

test('nav: chat stays first — it is what the app is for', () => {
  assert.equal(N.TABS[0].id, 'chat');
});

test('nav: Office lost its tab but did not lose its way in', () => {
  assert.equal(N.isTab('office'), false, 'not in the bar any more');
  assert.ok(N.routes().includes('office'), 'but #office still opens it');
  const off = N.OFF_TABS.find((t) => t.id === 'office');
  assert.equal(off.openedBy, 'composer-plus', 'and the composer row opens it');
});

test('nav: Setup lost its tab to the gear that already did the same thing', () => {
  assert.equal(N.isTab('setup'), false);
  assert.equal(N.route('#setup'), 'setup', 'old bookmarks and the gear both still work');
});

test('nav: an off-tab sheet keeps Chat lit, because it was opened from the chat', () => {
  assert.equal(N.activeTab('office'), 'chat');
  assert.equal(N.activeTab('setup'), 'chat');
  assert.equal(N.activeTab(''), 'chat');
  assert.equal(N.activeTab('drive'), 'drive');
  assert.equal(N.activeTab('waiting'), 'waiting');
});

test('nav: every tab that opens a sheet points at a real sheet id', () => {
  N.TABS.filter((t) => t.sheet).forEach((t) => assert.match(t.sheet, /^[a-z]+$/, t.id));
});

test('nav: unknown routes resolve to "" so the app shows chat, not a blank screen', () => {
  for (const bad of ['#nonsense', 'office/setup', '', '   ', '#', 'constructor']) {
    assert.equal(N.route(bad), '', JSON.stringify(bad));
  }
});

test('nav: friendly aliases work — "settings" has always meant Setup', () => {
  assert.equal(N.route('#settings'), 'setup');
  assert.equal(N.route('#queue'), 'waiting');
  assert.equal(N.route('#home'), 'chat');
  assert.equal(N.route('Drive'), 'drive', 'case and the hash are both optional');
});

test('nav: nothing is routable that is not a known sheet', () => {
  const known = new Set(['chat', 'voice', 'waiting', 'drafts', 'drive', 'office', 'setup']);
  N.routes().forEach((r) => assert.ok(known.has(r), r));
});

test('nav: every tab and off-tab id is unique — one door per room', () => {
  const all = N.routes();
  assert.equal(new Set(all).size, all.length);
});

/* ── resuming: a tool is not a destination ──────────────────────────────── */

test('resume: only tabs are resumed — a sheet opened from chat is not a place you were', () => {
  // Real bug: opening Office from the composer, switching apps and coming back
  // landed straight on the Office sheet, as if the app had forgotten it is a chat.
  assert.equal(N.resumable('office'), false);
  assert.equal(N.resumable('setup'), false);
  assert.equal(N.resumable('chat'), false, 'chat is the default, not a memory');
  for (const t of ['waiting', 'drafts', 'drive']) assert.equal(N.resumable(t), true, t);
});

test('resume: junk in storage resumes to chat instead of a mystery screen', () => {
  for (const bad of ['', null, undefined, 'nonsense', 42, {}]) assert.equal(N.resumable(bad), false, String(bad));
});
