# What Jenni borrows from OpenJarvis — and what she deliberately leaves

OpenJarvis (github.com/open-jarvis/OpenJarvis, Apache-2.0) is Stanford Hazy
Research's *local-first personal AI* framework: a Python monorepo of ~181k
lines, 35 subsystems, a `jarvis` CLI, a Tauri desktop shell, and a large toolkit
of shell/file/browser/calendar tools. Jenni is the opposite shape — one static
PWA that runs from GitHub Pages on a phone, with no server of its own.

So this is not a port. It is a study of *patterns* that survive the move from a
Python desktop agent to a 4 MB serverless app. Below is the honest ledger: what
was worth taking, what does not fit, and why.

---

## 1. The four ideas that made it into Jenni

### a. Permission memory with trust tiers (from `tools/approval_store.py`)

OpenJarvis asks the owner once and then remembers the answer, keyed by
`"{action_type}:{fingerprint}"` (e.g. `email_delete:domain:noreply.github.com`),
with four tiers (`trivial`, `low`, `medium`, `high`) governing whether a
decision is remembered at all. It also keeps a *pending actions* queue so a
proactive agent can propose something and the owner can approve it later,
rather than being interrupted mid-flow.

Jenni already had a per-turn `window.confirm()` — safe, but it re-asks the same
question every single time, which for a school principal doing the same
half-dozen things every morning is friction with no safety benefit. She now has:

- **Scoped permission rules** (`docs/approvals.js`): a rule is keyed by
  action + a *scope* extracted from the concrete arguments — recipients by
  domain for mail, event titles for calendar, project names for delegation.
  A rule for `gmail_draft` to `@cbse.gov.in` never silently covers a draft to a
  parent.
- **Three tiers** that mirror OpenJarvis's model: `read` (never asks), `local`
  (asks until trusted, then rememberable), `external`/`destructive` (asks every
  time unless the owner explicitly chose "always", and *never* automatically in
  a tainted turn).
- **A dry-run preview** before the ask: the exact To/Subject/start time is shown
  so "always allow" is a decision made with the data in front of you.
- **Revocation in one place** — Setup → *Jenni ka agent mode* lists every
  remembered decision with a "bhool jao" button, plus the existing audit log.
- **The pending queue, resized for a phone** (`docs/pending.js`, the *Intezaar*
  tab). OpenJarvis's `pending_actions` is a SQLite table with its own worker.
  Jenni's is a pure-function list plus one tab: when a single reply proposes
  two or three things, they become one reviewable list instead of a row of
  dialogs. Two of OpenJarvis's rules are kept and two are tightened:
  - kept: an item is separate from permission memory, and a decision applies to
    that item only;
  - tightened: **a tainted turn is never queued** (the proposal was shaped by
    mail/calendar/GitHub content, so it must be confirmed in front of that
    content, not later from a list), and **only four tools are queueable**
    (`gmail_draft`, `make_document`, `remember`, `add_task`). Anything that
    touches the outside world in a way that depends on the conversation —
    `calendar_create_event`, `delegate_nevermind`, `forget`, `correct_memory`,
    `complete_task` — always asks in the foreground;
  - **24-hour TTL**: a draft proposed on Monday and approved on Friday is a
    draft about a stale world;
  - **"sab kar do" only for 2–3 items**: past three, a batch stops being a
    decision and becomes a sweep.

### b. Model-aware tool spec budgeting (from `tools/description_loader.py` +
`core/registry.py`)

OpenJarvis ships 40+ tools and keeps the prompt manageable with (i) a
`Registry` that loads tools lazily and (ii) a `descriptions.toml` override file
so a given model can be given tighter, model-specific descriptions (their
"M1" search literally optimises tool descriptions against evals).

Jenni sends all 15 tool schemas on every tool-capable turn — **5,652 characters
(~1,400 tokens) before the owner has said anything**, on a free tier. The new
`docs/toolselect.js` picks a relevant subset (always-on core + keyword-matched
optional tools, with a floor and a cap) so a "remind me" turn no longer pays for
`read_github_repo`. It is deterministic, testable, and falls back to the full
set whenever it is unsure — a missing tool is much worse than a wasted token.

### c. A spoken briefing, not a spoken status report (from
`configs/openjarvis/prompts/personas/jarvis.md` + `agents/morning_digest`)

The `jarvis.md` persona is the best-written artifact in the repo, and one line
in it is the whole trick: *"Use the honorific 2–3 times per briefing: once in
greeting, once mid-briefing, once in closing. Never every sentence — that would
be a parody, not Jarvis."* It also bans markdown, emoji and bullet points
because the output is *heard*, and tells the model to skip disconnected sources
silently rather than narrate failures.

Jenni's `BRAIN.briefing()` was already local and free, but it was a chat bubble
— never spoken, and phrased as a list ("Pehle ka pending: …; Aaj: …"). The new
`docs/briefing.js` turns local data into something worth *hearing*: greeting
with "sir", the single most urgent thing first, at most three items, a calm
closing question. Wire-up: the daily brief is spoken when voice is on, and
"briefing sunao" / "aaj ka plan" in the voice sheet reads it on demand.

### d. Model fallback as a *policy*, not a try/catch (from
`speech/_tts_discovery.py`)

OpenJarvis's TTS selection tries the preferred backend, then walks a priority
list (`kokoro → openai → cartesia → elevenlabs`), tracking `attempted` so a
backend that already failed is not retried in the same session — local first,
cloud only as fallback, and *voice IDs are never carried across backends*
because they are not portable.

Jenni's voice engine already degrades from ElevenLabs/compat to the browser
voice, but it retried the failed engine on every sentence and it had no notion
of "local first". `docs/voices.js` now exports `chooseTts` / `chooseStt`
implementing the same walk-and-remember policy, and `app.js` passes a session
`attempted` set so one bad key costs one failed request, not one per sentence.

### e. A two-pass skill parser, because most packs are *nearly* right (from
`skills/parser.py`)

OpenJarvis's reasoning is the useful part: SKILL.md frontmatter arrives from
Hermes, Claude Code, OpenClaw and hand-written repos, so refusing anything that
is not exactly on spec throws away usable skills — while accepting anything lets
a typo become a security decision. Their answer is a strict pass (required
fields, length limits, naming rules) followed by a tolerant pass that *maps*
non-spec fields to canonical places via a `FIELD_MAPPING` table, which is data,
not code.

Jenni's old `parseSkillMd` read exactly two fields and silently dropped the
rest, so an imported pack's `version`, `author`, `tags` and
`required_capabilities` existed and did nothing. `docs/connectors.js` now runs
the same two passes, with three deliberate changes:

- **Stricter on names.** OpenJarvis rejects path separators in a name; Jenni
  does too, and goes one step further by refusing to *clean* them. Stripping
  `../app.js` down to `appjs` would produce a valid-looking name for a different
  skill — the one thing a name exists to prevent. Case/space/underscore
  sloppiness (`Notice Writer`) is still normalised, because that is harmless.
- **Unknown fields are preserved** under `meta`, so a re-install never loses the
  author's data and a later version can start reading it without a migration.
- **Refusals are reported.** If a repo ships 8 packs and 2 fail the strict pass,
  the install says "6 install hui, 2 chhodi gayi". Silently installing fewer
  than the owner asked for is a lie they will act on.

`tags` also feed `matchPacks`, so a pack whose description is thin but whose
author tagged it `routine` still answers "रूटीन बनाओ".

### f. Background work — and the measurement that said "don't" (from
`core/extraction.py`)

OpenJarvis extracts facts on a background thread so the owner never waits. The
obvious port is `requestIdleCallback`. Before writing it I measured the work:

    memory.observe()      0.05 ms
    memory.compact()      0.002 ms
    AGENT.skillFrom()     0.025 ms
    VERIFY.check()        0.05 ms

Moving 0.05 ms off the critical path buys nothing, and deferring it is actively
worse: the fact is missing from the next render of the Memory panel, the
playbook is not there when the owner asks "ab kya sikha?". I wrote the queue,
wired it to those three jobs, and **two existing tests failed** — which was the
measurement telling me the same thing in a language I could not argue with.
All three went back to synchronous.

The 3.4 seconds the roadmap was actually pointing at were somewhere else:
`verifyReply`'s repair round-trip ran while the finished draft stayed hidden
behind "Jenni soch rahi hai…" (measured: draft ready at 200 ms, visible at
3.4 s). The fix is one line of ordering — paint the draft, then repair.

`docs/idle.js` still exists, because one job genuinely qualifies: the IndexedDB
reminder index, written on every note save and invisible until the next app
close. It is now coalesced, deferred, and flushed on `pagehide`. The queue
enforces the two rules that did matter — never during a turn or while she is
speaking, and never from a tainted turn — and `browserSchedule` keeps a timeout
backstop because Chrome may postpone an idle callback for seconds and Safari
has none at all.

The lesson is worth keeping in the file: **a roadmap item is a hypothesis, not
an instruction.** This one named the wrong bottleneck, and porting it faithfully
would have cost correctness for no gain.

---

## 2. What was deliberately NOT taken

| OpenJarvis feature | Why it does not fit Jenni |
| --- | --- |
| 181k-line Python core, Ollama, `uv` install | Jenni must open from a phone browser with zero install; a serverless PWA cannot host a local model. |
| `jarvis gui` (Tauri desktop) | Jenni *is* the GUI; the phone is the target device. |
| 40+ shell/file/browser tools | Each is an attack surface and a token cost; Jenni's 15 tools map to a principal's real work. |
| MCP / A2A protocol adapters | Real value at fleet scale, no value for one owner on one phone. |
| Hermes/OpenClaw skill import (~13,700 skills) | Jenni reads the same `SKILL.md` format (`connectors.js`), and now parses it with the same two passes; what she does not do is *mass* import. 99% of those skills are unrelated to running a school, and unreviewed prompt text is attack surface — install is one repo at a time, by hand. |
| Ed25519 skill signing | Correct for a marketplace; overkill for packs the owner installs by hand from a repo they chose. Trust is handled with prompt-level quarantine instead. |
| Trace store + learning loop | Jenni already has `evals.js`, `journal`, `skills` learned from chats — a second trace system would duplicate it. |
| `approvals.db` SQLite + background queue | No server, no background process; `localStorage` + foreground confirmation is the honest equivalent. Pending *queued* actions are out of scope until Jenni has a background worker. |

## 3. The one idea worth revisiting later

OpenJarvis's `FactExtractor` runs memory extraction **off the request path** on a
background thread, with a strict JSON contract and a defensive degrade to "no
facts". Jenni extracts memory inline today. On a phone there is no background
thread, but a `requestIdleCallback` pass that distils the *last* exchange when
the app is idle would achieve the same "never make the owner wait for
bookkeeping" property. Worth doing when the memory extractor next changes — not
worth a refactor on its own.

---

## 4. Cost/benefit of this change

| Change | Lines | Tokens saved / turn | Failure modes removed |
| --- | --- | --- | --- |
| Permission memory | ~120 + UI | 0 | repeated-ask fatigue, which trains owners to click "Allow" blindly |
| Tool selection | ~90 | ~700–1,100 on non-code turns | free-tier rate limits on tool turns |
| Spoken briefing | ~110 | 0 (purely local) | briefings that were never heard |
| Backend policy | ~60 | 0 | one failed request per sentence on a bad key |

Total added weight: ~5 KB minified-equivalent, no new dependency, no network
call, and every piece is a pure UMD module that runs under `node --test`.
