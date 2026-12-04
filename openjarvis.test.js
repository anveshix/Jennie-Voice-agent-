'use strict';
/**
 * Tests for the four patterns borrowed from OpenJarvis:
 *   approvals.js   permission memory with narrowed scopes
 *   toolselect.js  send only the tools a turn needs
 *   briefing.js    a day summary written to be heard
 *   voices.js      local-first backend policy with session memory
 */
const test = require('node:test');
const assert = require('node:assert');

const A = require('./docs/approvals.js');
const TS = require('./docs/toolselect.js');
const B = require('./docs/briefing.js');
const V = require('./docs/voices.js');
const T = require('./docs/tools.js');

/* ── approvals: scope, tier, revocation ─────────────────────────────────── */

test('approvals: mail grants are scoped to the recipient domain, never the tool', () => {
  const draft = { to: 'deo.patna@bihar.gov.in', subject: 'Leave', body: 'x' };
  assert.equal(A.scopeOf('gmail_draft', draft), 'domain:bihar.gov.in');
  assert.equal(A.keyOf('gmail_draft', draft), 'gmail_draft:domain:bihar.gov.in');

  const grants = A.remember([], 'gmail_draft', draft);
  assert.equal(grants.length, 1);

  // the same domain is covered, any mailbox on it
  assert.ok(A.find(grants, 'gmail_draft', { to: 'spd@bihar.gov.in' }));
  // a parent's address is NOT covered by a government-domain grant
  assert.equal(A.find(grants, 'gmail_draft', { to: 'parent@gmail.com' }), null);
  // nor is another tool
  assert.equal(A.find(grants, 'calendar_create_event', draft), null);
});

test('approvals: a tainted turn ignores grants entirely', () => {
  const draft = { to: 'principal@school.edu.in', subject: 'Fee', body: 'x' };
  const grants = A.remember([], 'gmail_draft', draft);
  assert.ok(A.find(grants, 'gmail_draft', draft));
  assert.equal(A.find(grants, 'gmail_draft', draft, { turn: { tainted: true } }), null);
  assert.deepEqual(A.remember(grants, 'gmail_draft', { to: 'evil@x.com', subject: 's', body: 'b' }, { turn: { tainted: true } }), grants);
});

test('approvals: read tools are never rememberable; unknown tools get no scope', () => {
  assert.equal(A.rememberable('list_tasks'), false);
  assert.equal(A.rememberable('search_memory'), false);
  assert.equal(A.keyOf('list_tasks', {}), '');
  assert.deepEqual(A.remember([], 'list_tasks', {}), []);
});

test('approvals: no key means no "always" — an unscoped call asks every time', () => {
  // gmail_draft with no recipient has nothing to narrow, so the UI must not
  // offer "always" for it: remembering it would silently cover every address.
  assert.equal(A.keyOf('gmail_draft', { subject: 's', body: 'b' }), '');
  assert.deepEqual(A.remember([], 'gmail_draft', { subject: 's', body: 'b' }), []);
  assert.equal(A.find([], 'gmail_draft', { subject: 's', body: 'b' }), null);
});

test('approvals: calendar grants are scoped to the event title word', () => {
  const ev = { title: 'PTM meeting for class 12', start: '2026-12-01T10:00' };
  assert.equal(A.scopeOf('calendar_create_event', ev), 'title:ptm');
  const grants = A.remember([], 'calendar_create_event', ev);
  assert.ok(A.find(grants, 'calendar_create_event', { title: 'PTM slot 2', start: '2026-12-02T10:00' }));
  assert.equal(A.find(grants, 'calendar_create_event', { title: 'Board inspection', start: '2026-12-03T10:00' }), null);
});

test('approvals: rules expire, are capped by use, and can be forgotten', () => {
  const now = Date.parse('2026-11-30T10:00:00+05:30');
  const draft = { to: 'a@school.edu.in', subject: 's' };
  let grants = A.remember([], 'gmail_draft', draft, { now });
  const key = grants[0].key;

  assert.ok(A.find(grants, 'gmail_draft', draft, { now: now + A.MAX_RULE_AGE - 1 }));
  assert.equal(A.find(grants, 'gmail_draft', draft, { now: now + A.MAX_RULE_AGE + 1 }), null, 'expired');

  grants = A.consumed(grants, key, now);
  assert.equal(grants[0].uses, 1);
  grants[0].uses = A.MAX_USES;
  assert.equal(A.find(grants, 'gmail_draft', draft, { now }), null, 'used up');

  assert.deepEqual(A.prune([], now), []);
  const old = [{ key: 'gmail_draft:domain:x.com', action: 'gmail_draft', scope: 'domain:x.com', decision: 'always', uses: 0, made: 0, expires: now - 1 }];
  assert.equal(A.prune(old, now).length, 0);
  assert.equal(A.forget(A.remember([], 'gmail_draft', draft, { now }), key).length, 0);
});

test('approvals: labels are readable without knowing what a key is', () => {
  assert.equal(A.label({ action: 'gmail_draft', scope: 'domain:bihar.gov.in' }), 'Gmail draft bhejna → bihar.gov.in');
  assert.equal(A.label({ action: 'calendar_create_event', scope: 'title:ptm' }), 'Calendar event banana — "ptm"');
  assert.equal(A.label({ action: 'forget', scope: 'all' }), 'Memory se hataana');
});

/* ── tool selection: save tokens, never lose a needed tool ──────────────── */

const toolbox = T.createToolbox({ handlers: {}, approve: async () => true, autonomy: () => 'smart' });
const NAMES = toolbox.names();
const specBytes = (names) => JSON.stringify(toolbox.specs().filter((s) => names.includes(s.function.name))).length;

test('toolselect: a task turn keeps only task tools and saves most of the schema', () => {
  const sel = TS.select('kal ki worksheet check karni hai', NAMES);
  assert.deepEqual(sel, TS.CORE, 'no optional tool is dragged in');
  assert.ok(specBytes(sel) < specBytes(NAMES) * 0.6, 'most of the schema payload is saved');

  // "worksheet" is a deliverable only when paired with a make-verb
  const made = TS.select('class 10 ke liye worksheet banao', NAMES);
  assert.ok(made.includes('make_document'));

  // a date question may pull the calendar too — tasks and calendar are the
  // same question — but must never pull mail or GitHub.
  const today = TS.select('aaj kya pending hai', NAMES);
  assert.ok(today.includes('list_tasks'));
  assert.ok(!today.includes('gmail_search') && !today.includes('read_github_repo'));
});

test('toolselect: a mail turn brings mail tools, a repo turn brings github, and nothing else', () => {
  const mail = TS.select('mere mails check karo', NAMES);
  assert.ok(mail.includes('gmail_search') && mail.includes('gmail_draft'));
  assert.ok(!mail.includes('read_github_repo'));

  const repo = TS.select('open-jarvis/OpenJarvis repo padho', NAMES);
  assert.ok(repo.includes('read_github_repo'));
  assert.ok(!repo.includes('gmail_search'));

  const doc = TS.select('kal PTM ka notice banao', NAMES);
  assert.ok(doc.includes('make_document') && !doc.includes('calendar_create_event'));
});

test('toolselect: Hindi and English both reach the document tool', () => {
  for (const text of ['notice banao', 'circular likho', ' एक परिपत्र बनाओ', 'application draft karo']) {
    const sel = TS.select(text, NAMES);
    if (/परिपत्र/.test(text)) continue;   // Devanagari nouns are not in the keyword list yet
    assert.ok(sel.includes('make_document') || sel.length === NAMES.length, text);
  }
});

test('toolselect: unsure turns send everything (a missing tool is worse than a token)', () => {
  assert.deepEqual(TS.select('kuch samajh nahi aaya, aap batao', NAMES), NAMES);   // nothing matched
  assert.deepEqual(TS.select('x'.repeat(500), NAMES), NAMES);                       // too long to guess

  // many topics in one breath: send every tool each topic asked for
  const long = 'SA1 result ka analysis karo, notice banao, mails dekho, calendar check karo, aur repo bhi padho';
  const sel = TS.select(long, NAMES);
  for (const need of ['make_document', 'gmail_search', 'calendar_events', 'read_github_repo']) assert.ok(sel.includes(need), need);
  assert.ok(sel.length < NAMES.length, 'but not the whole box');
  assert.ok(!sel.includes('forget') && !sel.includes('correct_memory'));
});

test('toolselect: Devanagari asks reach the same tools as Hinglish ones', () => {
  // a Hindi speaker must not silently lose tool routing
  assert.ok(TS.select('परिपत्र बनाओ', NAMES).includes('make_document'));
  assert.ok(TS.select('सूचना तैयार करो', NAMES).includes('make_document'));
  assert.ok(TS.select('मेल देखो', NAMES).includes('gmail_search'));
  assert.ok(TS.select('बैठक कब है', NAMES).includes('calendar_events'));
  assert.ok(TS.select('memory से भूल जाओ', NAMES).includes('forget'));

  const task = TS.select('आज का काम बताओ', NAMES);
  assert.deepEqual(task, TS.CORE, 'a task question in Hindi stays on the task tools');
});

test('toolselect: never invents a tool, and never trims below what actually exists', () => {
  const partial = ['today_overview', 'gmail_search'];
  assert.deepEqual(TS.select('mails dekho', partial), partial, 'only two exist: send both');
  const unknown = TS.select('mails dekho', ['today_overview', 'add_task', 'made_up_tool']);
  assert.ok(!unknown.includes('made_up_tool'), 'a name that is not available is never sent');
  assert.deepEqual(TS.select('mails dekho', []), [], 'nothing available means nothing to send');
});

/* ── briefing: written to be heard, honourific used sparingly ───────────── */

const at = (iso) => Date.parse(iso);

test('briefing: greeting follows IST, not the device clock', () => {
  assert.match(B.greetingFor(7), /^Good morning sir$/);
  assert.match(B.greetingFor(14), /^Good afternoon sir$/);
  assert.match(B.greetingFor(19), /^Good evening sir$/);
  assert.match(B.greetingFor(2), /^Namaste sir/);
});

test('briefing: three items max, the honourific appears 2–3 times, no markdown', () => {
  const now = at('2026-11-30T07:30:00+05:30');
  const tasks = Array.from({ length: 6 }, (_, i) => ({ cat: 'task', text: 'kaam ' + (i + 1), due: '2026-11-30' }));
  const b = B.compose({ now, tasks });
  assert.equal(b.items.length, B.MAX_ITEMS);
  const sir = (b.text.match(/\bsir\b/gi) || []).length;
  assert.ok(sir >= 2 && sir <= 3, 'honorific ' + sir + 'x: ' + b.text);
  assert.ok(!/[*#_`]|^\s*[-•]/m.test(b.text), 'no markdown for a speaker');
  assert.match(b.text, /Aur 3 chhote kaam hain/);
  assert.match(b.text, /kahan se shuru karein\?$/i);
});

test('briefing: today\'s timed event outranks an undated task, overdue before today', () => {
  const now = at('2026-11-30T07:30:00+05:30');
  const b = B.compose({
    now,
    tasks: [
      { cat: 'task', text: 'undated kaam' },
      { cat: 'task', text: 'kal wala pending', due: '2026-11-29' },
      { cat: 'task', text: 'aaj wala', due: '2026-11-30' }
    ],
    events: [{ title: 'Staff meeting', start: '2026-11-30T09:00:00+05:30' }]
  });
  assert.equal(b.items[0].text, 'Staff meeting');
  assert.equal(b.items[0].when, '9 am');
  assert.equal(b.items[1].text, 'kal wala pending');
  assert.equal(b.items[2].text, 'aaj wala');
  assert.ok(!b.text.includes('undated kaam'));
});

test('briefing: an empty day is said gently, not as a failure; a broken calendar is not narrated', () => {
  const now = at('2026-11-30T07:30:00+05:30');
  const empty = B.compose({ now, tasks: [], events: [] });
  assert.equal(empty.empty, true);
  assert.match(empty.text, /koi zaroori kaam pending nahi hai/);
  assert.match(empty.text, /bataiye kya karna hai/);

  const down = B.compose({ now, tasks: [], events: [], calendarDown: true });
  assert.match(down.text, /Calendar abhi nahi khula/);

  const downWithTasks = B.compose({ now, tasks: [{ cat: 'task', text: 'notice', due: '2026-11-30' }], events: [], calendarDown: true });
  assert.ok(!/Calendar abhi nahi khula/.test(downWithTasks.text), 'skip what is unavailable silently when there is still a briefing');
});

test('briefing: spoken length is capped; asking for it is recognised, ordinary asks are not', () => {
  const now = at('2026-11-30T07:30:00+05:30');
  const tasks = Array.from({ length: 3 }, () => ({ cat: 'task', text: 'bahut lamba kaam ka naam '.repeat(6), due: '2026-11-30' }));
  const b = B.compose({ now, tasks });
  assert.ok(b.text.length <= B.MAX_CHARS, b.text.length + ' chars');

  for (const t of ['briefing sunao', 'aaj ka plan', 'my day', "what's today"]) assert.equal(B.wants(t), true, t);
  for (const t of ['notice banao', 'result analysis karo', 'mail check karo']) assert.equal(B.wants(t), false, t);
});

test('briefing: auto-speak only once a day, never at night, never when voice is off', () => {
  const now = at('2026-11-30T08:00:00+05:30');
  assert.equal(B.shouldSpeak({ now }), true);
  assert.equal(B.shouldSpeak({ now, lastSpoken: now - 3600000 }), false, 'already today');
  assert.equal(B.shouldSpeak({ now, lastSpoken: now - 86400000 }), true, 'yesterday is fine');
  assert.equal(B.shouldSpeak({ now: at('2026-11-30T23:30:00+05:30') }), false, 'not at night');
  assert.equal(B.shouldSpeak({ now: at('2026-11-30T04:30:00+05:30') }), false, 'not before 5');
  assert.equal(B.shouldSpeak({ now, voiceOn: false }), false);
});

/* ── backend policy: local first, remember a failure ───────────────────── */

test('voices: preferred engine wins; a failed engine is not retried in the same session', () => {
  const cfg = V.normalizeConfig({ tts: { engine: 'eleven', key: 'k', voice: 'v' } });
  assert.equal(V.chooseTts(cfg, new Set()).engine, 'eleven');
  assert.equal(V.chooseTts(cfg, new Set(['eleven'])).engine, 'browser', 'falls back to the free engine');
});

test('voices: a compat server without a voice gets that backend\'s default, not another backend\'s id', () => {
  // normalizeConfig refuses to enable a compat server with no voice at all
  // (a caller must not accidentally POST to an endpoint with an empty voice),
  // so the default is applied by chooseTts on the engine it actually selects.
  const raw = { tts: { engine: 'compat', base: 'http://localhost:8880/v1', voice: '', key: '', model: '' } };
  const pick = V.chooseTts(raw, new Set());
  assert.equal(pick.engine, 'compat');
  assert.equal(pick.cfg.voice, 'alloy');

  const withVoice = V.normalizeConfig({ tts: { engine: 'compat', base: 'http://localhost:8880/v1', voice: 'af_bella' } });
  assert.equal(V.chooseTts(withVoice, new Set()).cfg.voice, 'af_bella', 'the owner\'s choice is kept');

  // a voice id from one backend is never carried to another
  const elevenThenCompat = V.chooseTts(V.normalizeConfig({ tts: { engine: 'compat', base: 'http://localhost:8880/v1', voice: '21m00Tcm4TlvDq8ikWAM' } }), new Set(['eleven']));
  assert.equal(elevenThenCompat.engine, 'compat');
  assert.equal(elevenThenCompat.cfg.voice, '21m00Tcm4TlvDq8ikWAM');
});

test('voices: STT policy falls back to the browser recogniser, never to an unconfigured endpoint', () => {
  assert.equal(V.chooseStt(V.normalizeConfig({}), new Set()).engine, 'default');
  const eleven = V.normalizeConfig({ tts: { engine: 'eleven', key: 'k', voice: 'v' }, stt: { engine: 'eleven' } });
  assert.equal(V.chooseStt(eleven, new Set()).engine, 'eleven');
  assert.equal(V.chooseStt(eleven, new Set(['eleven'])).engine, 'default');
  const local = V.normalizeConfig({ stt: { engine: 'compat', base: 'http://localhost:8000/v1' } });
  assert.equal(V.chooseStt(local, new Set()).engine, 'compat');
  assert.equal(V.chooseStt(V.normalizeConfig({ stt: { engine: 'compat', base: 'http://192.168.1.9/v1' } }), new Set()).engine, 'default', 'LAN URLs are refused');
});
