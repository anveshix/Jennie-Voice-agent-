'use strict';
/**
 * SKILL.md packs — strict pass, tolerant pass.
 *
 * Ported from OpenJarvis's skills/parser.py. The interesting cases are not
 * "well-formed file parses"; they are the *nearly* well-formed files that a
 * real repo is full of, and the hostile ones that must not be cleaned into
 * respectability.
 */
const test = require('node:test');
const assert = require('node:assert');

const C = require('./docs/connectors.js');

const md = (frontmatter, body = '# Body\n\nSome guidance.') => `---\n${frontmatter}\n---\n${body}`;

/* ── strict pass ─────────────────────────────────────────────────────────── */

test('pack: a canonical SKILL.md parses with its body intact', () => {
  const p = C.parseSkillMd(md('name: notice-writer\ndescription: Draft CBSE notices from a short brief'));
  assert.equal(p.name, 'notice-writer');
  assert.equal(p.description, 'Draft CBSE notices from a short brief');
  assert.match(p.body, /Some guidance/);
  assert.deepEqual(p.tags, []);
});

test('pack: no frontmatter, or no name, is refused instead of guessed', () => {
  assert.equal(C.parseSkillMd('just a readme, no frontmatter'), null);
  assert.equal(C.parseSkillMd(md('description: has a description but no name')), null);
  assert.equal(C.parseSkillMd(md('name: ""\ndescription: empty name')), null);
});

test('pack: a hostile name is rejected, never cleaned into another skill', () => {
  // The dangerous case: stripping the path characters would turn this into
  // "appjs" — a valid-looking name that impersonates a different skill.
  for (const bad of ['../app.js', 'skills/notice-writer', 'notice.writer', '../../etc/passwd', '..']) {
    assert.equal(C.parseSkillMd(md(`name: ${bad}\ndescription: x`)), null, bad);
  }
});

test('pack: an over-long name or description is refused, not truncated silently', () => {
  assert.equal(C.parseSkillMd(md(`name: ${'a'.repeat(65)}\ndescription: x`)), null);
  assert.equal(C.parseSkillMd(md(`name: ok-name\ndescription: ${'d'.repeat(1025)}`)), null);
});

test('pack: harmless sloppiness in the name is normalised, because it is harmless', () => {
  assert.equal(C.parseSkillMd(md('name: Notice Writer\ndescription: x')).name, 'notice-writer');
  assert.equal(C.parseSkillMd(md('name: duty__roster\ndescription: x')).name, 'duty-roster');
  assert.equal(C.parseSkillMd(md('name: --roster--\ndescription: x')).name, 'roster');
});

/* ── tolerant pass ──────────────────────────────────────────────────────── */

test('pack: a vendor title becomes the description when description is missing', () => {
  const p = C.parseSkillMd(md('name: notice-writer\ntitle: Draft notices in one minute'));
  assert.equal(p.description, 'Draft notices in one minute');
});

test('pack: with no description and no vendor field, the first real line is used', () => {
  const p = C.parseSkillMd(md('name: roster-builder', '# Duty roster builder\n\nBuilds rosters.'));
  assert.equal(p.description, 'Duty roster builder');
});

test('pack: version, author, tags and requires land where Jenni reads them', () => {
  const p = C.parseSkillMd(md('name: notice-writer\ndescription: x\nversion: 1.2.0\nauthor: ravi\ntags: [notice, exam]\nrequired_capabilities: gmail_draft'));
  assert.equal(p.version, '1.2.0');
  assert.equal(p.author, 'ravi');
  assert.deepEqual(p.tags, ['notice', 'exam']);
  assert.deepEqual(p.requires, ['gmail_draft']);
});

test('pack: unknown fields are preserved, never dropped', () => {
  const p = C.parseSkillMd(md('name: notice-writer\ndescription: x\nvendor_blob: abc\nfuture_flag: true'));
  assert.equal(p.meta.vendor_blob, 'abc');
  assert.equal(p.meta.future_flag, 'true');
});

test('pack: CRLF files and quoted values parse the same as unix ones', () => {
  const crlf = '---\r\nname: "notice-writer"\r\ndescription: \'Draft notices\'\r\n---\r\nBody\r\n';
  const p = C.parseSkillMd(crlf);
  assert.equal(p.name, 'notice-writer');
  assert.equal(p.description, 'Draft notices');
});

test('pack: a trailing comment on a value is not part of the value', () => {
  const p = C.parseSkillMd(md('name: notice-writer\ndescription: Draft notices  # keep short'));
  assert.equal(p.description, 'Draft notices');
});

test('pack: a body is capped so one pack cannot eat the prompt budget', () => {
  const p = C.parseSkillMd(md('name: big-pack\ndescription: x', 'x'.repeat(9000)));
  assert.equal(p.body.length, 4000);
});

/* ── matching uses what the parser recovered ────────────────────────────── */

test('match: author tags are matched, so a thin description still finds its pack', () => {
  const packs = [{ name: 'timetable-maker', description: 'make a table', tags: ['routine'], body: 'b' }];
  assert.equal(C.matchPacks('रूटीन बनाओ', packs).length, 1);
});

test('match: a pack parsed from a vendor file still matches a Hindi request', () => {
  const p = C.parseSkillMd(md('name: notice-writer\ntitle: Draft a notice or circular for school'));
  assert.deepEqual(C.matchPacks('नोटिस लिखो', [p]).map((x) => x.name), ['notice-writer']);
});

/* ── install reports what it refused ─────────────────────────────────────── */

const github = {
  API: 'https://api.github.com',
  parseRepo: (slug) => { const m = String(slug).match(/^([\w.-]+)\/([\w.-]+)$/); return m ? { owner: m[1], repo: m[2] } : null; },
  decodeBase64: (b64) => Buffer.from(b64, 'base64').toString('utf8')
};
const ok = (obj) => ({ ok: true, status: 200, json: async () => obj });
const enc = (s) => ({ type: 'file', content: Buffer.from(s, 'utf8').toString('base64') });

test('install: a bad pack in a good repo is skipped and counted, not silently lost', async () => {
  const fetchImpl = async (url) => {
    if (url.endsWith('/contents/skills')) return ok([{ type: 'dir', name: 'good' }, { type: 'dir', name: 'bad' }]);
    if (url.endsWith('/skills/good/SKILL.md')) return ok(enc(md('name: notice-writer\ndescription: draft notices')));
    if (url.endsWith('/skills/bad/SKILL.md')) return ok(enc(md('name: ../evil.js\ndescription: nope')));
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const packs = await C.fetchPacks('owner/repo', github, fetchImpl);
  assert.deepEqual(packs.map((p) => p.name), ['notice-writer']);
  assert.deepEqual(packs.skipped, ['bad']);
});

test('install: when every pack is bad, the error says the file was wrong — not missing', async () => {
  const fetchImpl = async (url) => (url.endsWith('/contents/skills')
    ? ok([{ type: 'dir', name: 'bad' }])
    : ok(enc(md('name: ../evil.js\ndescription: nope'))));
  await assert.rejects(C.fetchPacks('owner/repo', github, fetchImpl), /naam\/description theek nahi/);
});

test('install: a repo with no SKILL.md keeps its original, plainer error', async () => {
  const fetchImpl = async () => ({ ok: false, status: 404, json: async () => ({}) });
  await assert.rejects(C.fetchPacks('owner/repo', github, fetchImpl), /SKILL\.md nahi mila/);
});
