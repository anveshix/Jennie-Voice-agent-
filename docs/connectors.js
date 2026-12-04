/**
 * Jenni connectors — NeverMind agent OS bridge + installable SKILL.md packs.
 *
 *  - NeverMind: REST bridge (/api/command → poll /api/tasks/:id). The user's
 *    own NeverMind server does the work (9 agents, 21 verified skills); Jenni
 *    delegates deliverables to it and reads back the summary + artifact links.
 *  - Skill packs: SKILL.md files (the skills.sh / PpSkills- format) read from
 *    public GitHub repos and kept locally; matched to a message by keywords.
 *
 * Pure + fetch-injectable so it is unit-testable. No secrets are logged.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.JENNI_CONNECT = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const BUSY = ['CREATED', 'DECIDED', 'PLANNED', 'DELIBERATING', 'EXECUTING', 'VERIFYING', 'DELIVERING'];
  const DELEGATE_RE = /\b(question paper|worksheet|quiz|lesson plan|active recall|story|storytelling|visual|notice|circular|marking scheme|answer key|blueprint|unit test|revision|flashcards?)\b|प्रश्न\s*पत्र|वर्कशीट|क्विज़?/i;

  /* NeverMind has no login, so Jenni talks to it ONLY on this same computer.
     A remote or LAN address is refused — nothing here may expose that API. */
  const isSafeBase = (url) => {
    try {
      const u = new URL(url);
      return (u.protocol === 'http:' || u.protocol === 'https:') && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname) && !u.username && !u.password;
    } catch (e) { return false; }
  };
  const cleanBase = (url) => String(url || '').trim().replace(/\/+$/, '');

  function createNeverMind(cfg, fetchImpl) {
    const f = fetchImpl || (typeof fetch !== 'undefined' ? fetch.bind(globalThis) : null);
    const base = cleanBase(cfg && cfg.url);
    const headers = (json) => (json ? { 'Content-Type': 'application/json' } : {});

    async function call(path, body) {
      if (!f) throw new Error('fetch nahi hai');
      if (!isSafeBase(base)) throw new Error('NeverMind sirf isi computer par (http://localhost:8317) jud sakta hai.');
      const res = await f(base + path, body
        ? { method: 'POST', headers: headers(true), body: JSON.stringify(body) }
        : { headers: headers(false) });
      if (res.status === 403) throw new Error('NeverMind ne is page ko allow nahi kiya — Jenni aur NeverMind ek hi computer par chalne chahiye.');
      if (!res.ok) throw new Error('NeverMind HTTP ' + res.status);
      return res.json();
    }

    return {
      enabled: Boolean(base),
      health: () => call('/api/health'),
      roster: async () => ((await call('/api/bootstrap')).agents || []).map((a) => ({ id: a.id, name: a.name, role: a.role })),
      skills: async () => (await call('/api/skills')).skills || [],
      memories: async () => ((await call('/api/memory')).memories || [])
        .filter((m) => m.status === 'active' && (m.layer === 'semantic' || m.layer === 'procedural'))
        .map((m) => String(m.content || '').slice(0, 200)),
      async delegate(text, { timeoutMs = 90000, intervalMs = 2500, onStatus, sleep } = {}) {
        const wait = sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
        const { task_id: id } = await call('/api/command', { text });
        const t0 = Date.now();
        while (Date.now() - t0 < timeoutMs) {
          const { task } = await call('/api/tasks/' + encodeURIComponent(id));
          if (onStatus) onStatus(task.status);
          if (!BUSY.includes(task.status)) {
            return {
              id, status: task.status, summary: String(task.summary || '').slice(0, 2500),
              files: (task.artifacts || []).map((a) => ({ name: a.name, status: a.status, url: base + a.path }))
            };
          }
          await wait(intervalMs);
        }
        return { id, status: 'RUNNING', summary: 'Abhi chal raha hai; NeverMind app me task ' + id + ' dekho.', files: [] };
      }
    };
  }

  // A deliverable noun alone ("notice kya hota hai?") stays normal chat; it needs an action word.
  const ACTION_RE = /\b(bana|banao|bana do|banado|banana|create|generate|make|draft|prepare|build|tayyar|chahiye|likh|likho|de do|do)\b|बना|तैयार|चाहिए|लिख/i;
  function wantsDelegation(text) {
    const s = String(text || '');
    if (/^\s*(nevermind|agents?)\s*[:,-]/i.test(s)) return true;
    return !/\?\s*$/.test(s) && DELEGATE_RE.test(s) && ACTION_RE.test(s);
  }
  const stripPrefix = (text) => String(text).replace(/^\s*(nevermind|agents?)\s*[:,-]\s*/i, '');

  /* ── SKILL.md frontmatter: strict pass, then tolerant pass ──────────────
     Ported from OpenJarvis `skills/parser.py`. Their reasoning, which holds
     exactly on a phone: packs are written for many runtimes (Hermes, Claude
     Code, OpenClaw, plain skills.sh), so most frontmatter is *nearly* right.
     Refusing the lot throws away a usable skill; accepting anything silently
     lets a typo become a security decision. So:

       1. Strict pass — the two fields that make a pack usable at all
          (`name`, `description`) must exist, be strings, and be sane. A
          pack whose name is `../app.js` is not a naming quibble.
       2. Tolerant pass — every other recognised field is *mapped* to where
          Jenni keeps it, and unknown fields are preserved verbatim instead
          of being dropped, so a round-trip never loses the author's data.

     The mapping is a table, not code paths: supporting another vendor means
     adding a row, exactly as OpenJarvis's FIELD_MAPPING does.
  ──────────────────────────────────────────────────────────────────────── */
  const SPEC_FIELDS = Object.freeze(['name', 'description', 'license', 'compatibility', 'metadata', 'allowed-tools', 'allowed_tools', 'allowedTools']);
  const MAX_NAME = 64;
  const MAX_DESCRIPTION = 1024;
  const MAX_BODY = 4000;

  /* non-spec frontmatter field → where Jenni keeps it. `meta` entries live
     under `manifest.meta.*`; `field` entries become real top-level keys. */
  const FIELD_MAPPING = {
    version: { to: 'field' },
    author: { to: 'field' },
    tags: { to: 'field' },
    depends: { to: 'requires' },
    required_capabilities: { to: 'requires' },
    license: { to: 'field' },
    compatibility: { to: 'field' },
    platforms: { to: 'meta' },
    prerequisites: { to: 'meta' },
    // Vendor spellings seen in the wild. Each row is a pack that would
    // otherwise install with an empty description and never be matched.
    title: { to: 'description' },
    summary: { to: 'description' },
    'when-to-use': { to: 'description' },
    when_to_use: { to: 'description' },
    displayname: { to: 'description' },
    name_only_in_body: { to: 'meta' },
    homepage: { to: 'meta' },
    repository: { to: 'meta' },
    model: { to: 'meta' }
  };

  /* Names are normalised only where normalising is harmless: case, spaces and
     underscores ("Notice Writer" → "notice-writer"). A name containing a path
     separator, a dot or `..` is *rejected*, never cleaned — "…/app.js" quietly
     becoming "appjs" would let a hostile pack impersonate a different skill,
     which is the one thing a name is for. OpenJarvis rejects these too. */
  const NAME_HARMFUL = /[\\/]|\.\.|\./;

  /** Read a flat `key: value` frontmatter block (no YAML library on a phone). */
  function readFrontmatter(block) {
    const out = {};
    const unknown = {};
    String(block || '').split(/\r?\n/).forEach((line) => {
      const m = line.match(/^([A-Za-z0-9_.-]+)\s*:\s*(.*)$/);
      if (!m) return;                        // nested blocks, comments, blanks
      const key = m[1];
      let value = m[2].trim();
      if (value === '' || value === '>' || value === '|') return;   // block scalars: body carries it
      value = value.replace(/\s+#.*$/, '');  // trailing comment
      const quoted = value.match(/^["']([\s\S]*)["']$/);
      if (quoted) value = quoted[1];
      else if (/^\[.*\]$/.test(value)) value = value.slice(1, -1).split(',').map((v) => v.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
      out[key] = value;
      if (!SPEC_FIELDS.includes(key) && !FIELD_MAPPING[key]) unknown[key] = value;
    });
    return { fields: out, unknown };
  }

  const NAME_OK = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

  /**
   * Parse a SKILL.md into a pack, or null when it cannot be used at all.
   * Never throws: a bad pack in a repo must not break the install.
   */
  function parseSkillMd(text) {
    const m = String(text || '').match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
    if (!m) return null;
    const body = m[2].trim();
    const { fields, unknown } = readFrontmatter(m[1]);

    /* ── strict pass ──
       description may be borrowed from a vendor field below; name may not. */
    const rawName = fields.name === undefined ? '' : String(fields.name).trim();
    if (!rawName) return null;

    if (NAME_HARMFUL.test(rawName)) return null;         // reject, never clean
    const name = rawName.trim().toLowerCase().replace(/[\s_]+/g, '-').replace(/-{2,}/g, '-').replace(/^-|-$/g, '');
    if (!name || name.length > MAX_NAME || !NAME_OK.test(name)) return null;

    let description = fields.description === undefined ? '' : String(fields.description).trim();
    if (!description && fields.title) description = String(fields.title).trim();
    if (!description && fields.summary) description = String(fields.summary).trim();
    if (!description) {
      // Last resort: the pack's first real sentence. A pack with no
      // description can never be matched to a request, so keeping it with an
      // empty one is the same as not installing it — but its body may still
      // be worth showing, so take the opening line.
      const first = body.split(/\r?\n/).map((l) => l.replace(/^#+\s*/, '').trim()).find((l) => l && !/^[-*|]/.test(l));
      description = (first || '').slice(0, 160);
    }
    if (!description || description.length > MAX_DESCRIPTION) return null;

    /* ── tolerant pass ──
       Known-but-non-spec fields move to where Jenni reads them; unknown ones
       are preserved verbatim, so a re-install never loses the author's data
       and a future version can start using them without a migration. */
    const asList = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x) : (typeof v === 'string' ? v.split(/[,\s]+/).filter(Boolean) : []));
    const meta = {};
    const out = {
      name,
      description: description.slice(0, MAX_DESCRIPTION),
      body: body.slice(0, MAX_BODY),
      version: typeof fields.version === 'string' ? fields.version.slice(0, 32) : '',
      author: typeof fields.author === 'string' ? fields.author.slice(0, 80) : '',
      tags: asList(fields.tags).slice(0, 12),
      requires: [],
      license: typeof fields.license === 'string' ? fields.license.slice(0, 80) : '',
      compatibility: typeof fields.compatibility === 'string' ? fields.compatibility.slice(0, 500) : '',
      meta
    };
    Object.keys(fields).forEach((k) => {
      const rule = FIELD_MAPPING[k];
      if (!rule) return;
      const value = fields[k];
      if (rule.to === 'field') {
        // A field that is already a list (tags) must stay a list.
        out[k] = Array.isArray(out[k]) ? asList(value).slice(0, 12) : String(value).slice(0, 80);
      }
      else if (rule.to === 'requires') out.requires = out.requires.concat(asList(value));
      else if (rule.to === 'description' && !out.description && value) out.description = String(value).slice(0, MAX_DESCRIPTION);
      else if (rule.to === 'meta') meta[k] = value;
    });
    out.requires = [...new Set(out.requires)].slice(0, 12);
    Object.keys(unknown).forEach((k) => { if (!(k in meta)) meta[k] = unknown[k]; });
    return out;
  }

  const STOP = new Set('the a an and or to of in for with use when this that you your is are be it on as by from if can how do user skill skills'.split(' ')
    .concat(['के', 'का', 'की', 'को', 'में', 'से', 'और', 'है', 'हैं', 'पर', 'यह', 'वह', 'जो', 'कि', 'भी', 'लिए', 'साथ', 'एक', 'कर', 'करने', 'करना']));
  // A Hindi word is often two characters ("मेल", "अंक"), so the floor is 2 —
  // with a Devanagari-aware length rule: ASCII still needs 3.
  const words = (s) => (String(s || '').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) || []).filter((w) => (/[\u0900-\u097f]/.test(w) ? w.length >= 2 : w.length >= 3));

  /* The owner asks in Hindi, packs are written in English. Without a bridge the
     two vocabularies never meet and an installed pack looks "broken". */
  const HI_EN = {
    'नोटिस': 'notice', 'सूचना': 'notice circular', 'परिपत्र': 'circular notice',
    'आवेदन': 'application letter', 'पत्र': 'letter', 'छुट्टी': 'leave', 'अवकाश': 'leave',
    'रोस्टर': 'roster', 'ड्यूटी': 'duty roster', 'रूटीन': 'routine timetable',
    'समय': 'timetable time', 'सारणी': 'timetable', 'मेल': 'mail email', 'ईमेल': 'email mail',
    'पाठ': 'lesson', 'योजना': 'plan lesson', 'परिणाम': 'result marks', 'अंक': 'marks result',
    'विश्लेषण': 'analysis', 'प्रश्न': 'question paper', 'पत्रक': 'worksheet',
    'परीक्षा': 'exam test', 'गृहकार्य': 'homework', 'कार्य': 'work task',
    'अनुपालन': 'compliance', 'शुल्क': 'fee', 'उपस्थिति': 'attendance',
    'सूची': 'list register', 'रिपोर्ट': 'report', 'बैठक': 'meeting'
  };
  const bridge = (text) => String(text || '').replace(/[\u0900-\u097f]+/g, (w) => (HI_EN[w] ? ' ' + HI_EN[w] + ' ' : ' ' + w + ' '));

  function matchPacks(text, packs, max = 2) {
    const q = new Set(words(bridge(text)).filter((w) => !STOP.has(w)));
    return (packs || []).map((p) => {
      // `tags` are the author's own keywords and are often better than the
      // description ("timetable", "roster"); they are matched, never shown.
      const hay = new Set(words(p.name + ' ' + p.description + ' ' + (p.tags || []).join(' ')).filter((w) => !STOP.has(w)));
      let score = 0; hay.forEach((w) => { if (q.has(w)) score += 1; });
      // "direct" has to be judged after the bridge: the query is Hindi, the
      // pack is English, so comparing raw Hindi words against English hay
      // would never call a match direct.
      return { p, score, direct: words(bridge(text)).some((w) => hay.has(w)) };
    })
      // One strong hit is enough: the name itself ("notice" in "notice-writer",
      // or a Hindi word bridged to it) says more than three stray description
      // words. Score 2 still wins outright.
      .filter((x) => x.score >= 2 || (x.score >= 1 && x.direct))
      .sort((a, b) => b.score - a.score).slice(0, max).map((x) => x.p);
  }

  /** Read every SKILL.md of a public repo (root or skills/<name>/). */
  async function fetchPacks(slug, github, fetchImpl) {
    const f = fetchImpl || fetch.bind(globalThis);
    const parsed = github.parseRepo(slug);
    if (!parsed) throw new Error('Repo "owner/repo" jaisa do.');
    const base = `${github.API}/repos/${parsed.owner}/${parsed.repo}/contents`;
    const get = async (path) => {
      const r = await f(base + path, { headers: { Accept: 'application/vnd.github+json' } });
      if (r.status === 403 || r.status === 429) throw new Error('GitHub limit lag gayi, thodi der baad try karo.');
      if (!r.ok) return null;
      return r.json();
    };
    const dirs = await get('/skills');
    const targets = Array.isArray(dirs) ? dirs.filter((d) => d.type === 'dir').slice(0, 12).map((d) => `/skills/${d.name}/SKILL.md`) : [];
    targets.push('/SKILL.md');
    const out = [];
    const skipped = [];
    for (const t of targets) {
      const file = await get(t);
      if (!file || !file.content) continue;
      const md = parseSkillMd(github.decodeBase64(file.content));
      // A pack that fails the strict pass is reported, not silently dropped:
      // installing "8 skills" when 3 were refused is a lie the owner acts on.
      if (md) out.push(Object.assign(md, { source: `${parsed.owner}/${parsed.repo}` }));
      else skipped.push(t.split('/').slice(-2, -1)[0] || t);
    }
    if (!out.length) {
      throw new Error(skipped.length
        ? 'SKILL.md mila par naam/description theek nahi tha (' + skipped.slice(0, 3).join(', ') + ').'
        : 'Is repo me SKILL.md nahi mila.');
    }
    if (skipped.length) out.skipped = skipped;
    return out;
  }

  async function searchSkillsSh(query, fetchImpl) {
    const f = fetchImpl || fetch.bind(globalThis);
    const r = await f('https://skills.sh/api/search?q=' + encodeURIComponent(query) + '&limit=6');
    if (!r.ok) throw new Error('skills.sh HTTP ' + r.status);
    const j = await r.json();
    return (j.skills || []).slice(0, 6).map((s) => ({ name: s.name, source: s.source || s.topSource || '', installs: s.installs }));
  }

  return { createNeverMind, wantsDelegation, stripPrefix, parseSkillMd, matchPacks, fetchPacks, searchSkillsSh, isSafeBase, BUSY };
});
