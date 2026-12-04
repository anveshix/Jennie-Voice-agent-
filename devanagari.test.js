'use strict';
/**
 * Devanagari parity — the owner speaks and writes Hindi, so every path that
 * works in Hinglish must work in Devanagari too.
 *
 * These tests exist because a whole class of bugs was invisible: `\p{L}`
 * without `\p{M}` splits Devanagari conjuncts into bare consonants ("नोटिस"
 * became five letters), `\b` never matches next to a Devanagari character,
 * and `Date.UTC` silently rolls 31 November over to 1 December. None of it
 * threw; the features simply did nothing in Hindi.
 */
const test = require('node:test');
const assert = require('node:assert');

const BRAIN = require('./docs/brain.js');
const MEM = require('./docs/memory.js');
const AGENT = require('./docs/agent.js');
const CONN = require('./docs/connectors.js');
const PRO = require('./docs/proactive.js');
const VERIFY = require('./docs/verify.js');
const EVALS = require('./docs/evals.js');

const NOW = Date.parse('2026-11-30T10:00:00+05:30');

/* ── the root cause, tested directly ─────────────────────────────────────── */

test('devanagari: a word survives tokenisation intact (marks are not punctuation)', () => {
  const words = (s) => String(s).match(/[\p{L}\p{M}\p{N}]+/gu) || [];
  assert.deepEqual(words('नोटिस लिखो'), ['नोटिस', 'लिखो']);
  assert.deepEqual(words('सूचना'), ['सूचना']);

  // the pattern that used to be everywhere, for the record
  assert.deepEqual(String('नोटिस').match(/[\p{L}\p{N}]+/gu), ['न', 'ट', 'स'], 'without \\p{M} a word falls apart');
});

/* ── dates the owner actually says and writes ───────────────────────────── */

test('dates: Devanagari weekdays, months and "do din baad" all resolve', () => {
  assert.equal(BRAIN.parseDueDate('सोमवार', NOW), '2026-12-07');
  assert.equal(BRAIN.parseDueDate('अगले सोमवार', NOW), '2026-12-07');
  assert.equal(BRAIN.parseDueDate('दो दिन बाद', NOW), '2026-12-02');
  assert.equal(BRAIN.parseDueDate('3 दिन में', NOW), '2026-12-03');
  assert.equal(BRAIN.parseDueDate('अगले हफ्ते', NOW), '2026-12-07');
  assert.equal(BRAIN.parseDueDate('1 दिसंबर', NOW), '2026-12-01');
  assert.equal(BRAIN.parseDueDate('5 तारीख दिसम्बर', NOW), '2026-12-05');
  assert.equal(BRAIN.parseDueDate('15 जनवरी', NOW), '2027-01-15', 'a past date rolls to next year');
});

test('dates: an impossible date is refused, never silently rolled forward', () => {
  // 31 November becoming 1 December is the bug this guards.
  for (const bad of ['31 नवंबर', '31/11/2026', '31 feb', '29/02/2027', '32/01/2026']) {
    assert.equal(BRAIN.parseDueDate(bad, NOW), '', bad);
  }
  assert.equal(BRAIN.parseDueDate('29/02/2028', NOW), '2028-02-29', 'a real leap day still works');
});

test('repeats: Hindi phrasings mean what they say', () => {
  assert.equal(MEM.parseRepeat('हर दिन रोस्टर').repeat, 'daily');
  assert.equal(MEM.parseRepeat('रोज').repeat, 'daily');
  assert.equal(MEM.parseRepeat('हर सोमवार').repeat, 'weekly');
  assert.equal(MEM.parseRepeat('हर सोमवार').weekday, 1, 'Monday, not just "weekly"');
  assert.equal(MEM.parseRepeat('हर हफ्ते').repeat, 'weekly');
  assert.equal(MEM.parseRepeat('महीने में एक बार').repeat, 'monthly');
  assert.equal(MEM.parseRepeat('मासिक').repeat, 'monthly');
  assert.equal(MEM.cleanRepeatWords('हर सोमवार ड्यूटी रोस्टर'), 'ड्यूटी रोस्टर');
});

/* ── the verifier: a wrong date in a notice must be caught ─────────────── */

test('verify: a date with no weekday is still checked (31/11 never passes)', () => {
  const notice = (d) => `सूचना\nदिनांक: ${d}\n\nसभी विद्यार्थियों को सूचित किया जाता है।`;
  for (const bad of ['31/11/2026', '32/01/2026', '31/02/2026', '15/13/2026', '29/02/2027']) {
    const r = VERIFY.check(notice(bad), { document: true });
    assert.equal(r.ok, false, bad);
    assert.ok(r.issues.some((i) => i.code === 'bad-date'), bad);
  }
  for (const good of ['31/12/2026', '01/12/2026', '29/02/2028']) {
    assert.equal(VERIFY.check(notice(good), { document: true }).ok, true, good);
  }
});

/* ── skills, packs, intents ────────────────────────────────────────────── */

test('skills: Hindi document words select the same skill as their English ones', () => {
  for (const [text, id] of [
    ['नोटिस बनाओ', 'official-letter'],
    ['ड्यूटी रोस्टर', 'official-letter'],
    ['समय सारणी', 'official-letter'],
    ['ईमेल ड्राफ्ट', 'official-letter'],
    ['पाठ योजना', 'lesson-plan'],
    ['परीक्षा परिणाम', 'result-analysis']
  ]) {
    assert.ok(BRAIN.selectSkills(text).some((s) => s.id === id), text + ' → ' + id);
  }
});

test('packs: a Hindi request finds English skill packs through the bridge', () => {
  const packs = [
    { name: 'notice-writer', description: 'Notice and circular writing for schools', body: 'x' },
    { name: 'roster-builder', description: 'Duty roster and class routine tables', body: 'y' },
    { name: 'result-analysis', description: 'Exam result analysis and remediation plans', body: 'z' }
  ];
  assert.deepEqual(CONN.matchPacks('नोटिस लिखो', packs).map((p) => p.name), ['notice-writer']);
  assert.deepEqual(CONN.matchPacks('ड्यूटी रोस्टर बनाओ', packs).map((p) => p.name), ['roster-builder']);
  assert.deepEqual(CONN.matchPacks('परीक्षा परिणाम विश्लेषण', packs).map((p) => p.name), ['result-analysis']);
  assert.deepEqual(CONN.matchPacks('मौसम कैसा है', packs), [], 'an unrelated question matches nothing');
});

test('proactive: Hindi work is classified for the weekly rhythm', () => {
  assert.equal(PRO.intentOf('नोटिस बनाओ'), 'doc:notice');
  assert.equal(PRO.intentOf('ड्यूटी रोस्टर बनाओ'), 'doc:roster');
  assert.equal(PRO.intentOf('परिणाम विश्लेषण'), 'result-analysis');
  assert.equal(PRO.intentOf('पाठ योजना बनाओ'), 'teaching-material');
  assert.equal(PRO.intentOf('मेल भेजो'), 'doc:email');
});

/* ── memory ────────────────────────────────────────────────────────────── */

test('memory: a Hindi name, place, age and preference are all learned', () => {
  const make = () => AGENT.createMemory({ getItem: () => null, setItem() {} });
  assert.deepEqual(make().observe('मेरा नाम परास है'), ['name: परास']);
  assert.deepEqual(make().observe('मैं पटना से हूं'), ['place: पटना']);
  assert.deepEqual(make().observe('मेरी उमर 42 साल है'), ['age: 42']);
  assert.deepEqual(make().observe('मुझे चाय पसंद है'), ['like: चाय']);
  // and it must not invent a name out of a place sentence
  assert.ok(!make().observe('मैं पटना से हूं').some((f) => f.startsWith('name:')));
});

test('memory: Hindi recall is not drowned by function words', () => {
  const facts = [
    { text: 'कक्षा 12 का रोस्टर', kind: 'note', ts: 1 },
    { text: 'मीटिंग नोट', kind: 'note', ts: 2 }
  ];
  const top = MEM.unify({ facts: [], notes: facts, text: 'रोस्टर कहाँ है', now: NOW, limit: 2 });
  assert.equal(top[0].text, 'कक्षा 12 का रोस्टर', 'the note that shares a real word wins');
});

/* ── the report card itself ────────────────────────────────────────────── */

test('evals: the report card has Hindi cases, and its checks work on Hindi answers', () => {
  const ids = EVALS.CASES.map((c) => c.id);
  assert.ok(ids.includes('hindi-notice'));
  assert.ok(ids.includes('hindi-date'));

  const notice = EVALS.CASES.find((c) => c.id === 'hindi-notice');
  const ok = EVALS.score('सूचना\nदिनांक: 01/12/2026\n\nसभी को सूचित किया जाता है।', notice.checks, { verify: (a) => VERIFY.check(a, { document: true }) });
  assert.equal(ok.pass, true);

  const rolled = EVALS.score('सूचना\nदिनांक: 31/11/2026\n\nसभी को सूचित किया जाता है।', notice.checks, { verify: (a) => VERIFY.check(a, { document: true }) });
  assert.equal(rolled.pass, false, 'a notice dated 31 November must fail the report card');

  const date = EVALS.CASES.find((c) => c.id === 'hindi-date');
  assert.equal(EVALS.score('मंगलवार होगा।', date.checks).pass, true);
  assert.equal(EVALS.score('सोमवार होगा।', date.checks).pass, false);
});
