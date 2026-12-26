# Jenni Voice & Chat Assistant

Jenni is a small browser UI backed by a Node.js server. Typed messages and speech transcripts go to a server-configured, OpenAI-compatible chat provider. Replies are shown in the conversation and read aloud with the browser's speech synthesis. The server does not save chat history.

> **Always-on agent:** scheduler, Telegram control, Gmail/Calendar, approvals and SA1 workflow — see [`AUTOMATION.md`](./AUTOMATION.md).

## No terminal? Use the phone app

If you do not have a laptop with Node.js, you do not need any of the steps above.
A serverless version lives in `docs/` and runs on GitHub Pages:

**<https://anveshix.github.io/Jennie-Voice-agent-/>**

1. Open the link on your phone (Chrome or Safari).
2. **Android:** menu → *Add to Home screen*. **iPhone:** Share → *Add to Home screen*.
3. Paste an API key (Groq and Gemini have free tiers) and press **Save & start**.
4. Press **Test connection** to prove the key works.

There is no server in that path. The phone calls the provider directly, so the key is
stored only in that browser and never reaches a Jenni backend.

### Voice is the main way in

The phone app is built around one big mic button:

1. Tap it once. The mic opens and stays in a loop: **listen → answer → speak → listen**.
2. Talk. Your words appear as text, the reply is read aloud, then the mic reopens on its own.
3. Say **"ruko"**, "band karo", "stop" or "bas" to end the loop — or tap the mic again.
4. Tap **🔇 Chup** to cut a long answer short without leaving voice mode.

Language is switchable from the voice bar (**हिंदी / EN**) and from Setup
(Hindi, English India/US/UK). Setup also has a picker for the device's TTS voices plus a
**Awaaz test karo** button. Android Chrome runs the full hands-free loop; iOS Safari allows
one recording at a time, so there the mic has to be tapped for each turn.

Drafts, optional read-aloud for typed replies, and Google Drive upload with `drive.file`
work on top of that.

### Say it, and it's done: commands that need no internet

Some things have exactly one meaning, so Jenni does them on the phone in a few
milliseconds, with no model call, no tokens and no network. They work typed or
spoken, in Hinglish or Devanagari, with the verb first or last, with or without
"Jenni," in front (`docs/commands.js`):

| Say | What happens |
| --- | --- |
| "yaad rakho ki principal ko circular PDF me chahiye" · "…, याद रखना" | kept for always (permanent memory) |
| "abhi ke liye yaad rakho ki room 12 me exam hai" | kept only for this session (temporary memory, never written to storage) |
| "ise hamesha yaad rakho" | the last temporary note becomes permanent |
| "kya yaad hai" · "क्या याद है" | lists permanent notes, temporary notes and pending tasks |
| "circular wali baat bhool jao" · "undo" | forgets by meaning, not exact words; undo brings it back |
| "kal 10 baje SMC meeting ka reminder lagao" · "परसों LOC अपलोड करना है, याद दिलाना" | a dated task |
| "lock karo" · "जेनी लॉक करो" | locks the app at once (needs a PIN) |
| "drafts kholo" · "settings kholo" · "naya chat" · "time kya hai" · "aaj kya date hai" · "help" | does it |

Real work is never swallowed by a command: "notice bana do, aur ye yaad rakhna"
goes to the model, which writes the notice. Saying "sab kuch bhool jao" does not
wipe memory; that needs Setup → Memory, because one misheard sentence should
not erase months of notes. PINs, OTPs, passwords and self-criticism are never
remembered.

### Two kinds of memory

- **Permanent** (`docs/brain.js`, `docs/agent.js`): notes, tasks and learnt facts,
  encrypted at rest when a PIN is set.
- **Temporary** (`docs/session.js`): lives in RAM only, for up to 8 hours. The
  model sees it while the session lasts; locking the app, closing it or
  **Erase everything** clears it.

### Fingerprint / face unlock, and why there is no voice unlock

With a PIN set, Setup → Security → **Fingerprint / face se kholna chalu karo**
lets the phone's own sensor open Jenni (`docs/biometric.js`). It uses a passkey
with the WebAuthn PRF extension: the sensor releases a secret only after your
finger or face, and that secret decrypts the PIN, which then runs the normal PIN
unlock. Nothing weaker than the PIN is ever stored; where a phone or browser
cannot do this (no PRF), it says so and the PIN stays the only way. Changing or
removing the PIN removes the fingerprint record.

Voice can **lock** Jenni but never unlock her. A browser has no speaker
verification, and a spoken passphrase is a password said aloud: anyone in the
staff room hears it and any phone can replay it.

### Mobile-shaped shell

The app is laid out like an installed Android/iOS app: a sticky app bar with a status dot
and a Drive shortcut, a five-item bottom navigation (Chat · Voice · Intezaar · Drafts ·
Drive), bottom sheets with a drag handle, and no double-tap zoom or text selection on
controls. Safe-area insets are respected on notched phones.

**Installable, properly.** `beforeinstallprompt` used to fire and be thrown away, so on
Android Jenni stayed a browser tab forever and on iOS nobody knew it could be installed at
all. `docs/install.js` captures the event and offers one install row — once, with "baad me"
remembered, never inside an installed window. On iOS it shows the Share-sheet instructions
instead of a button that could not work. The bar's column count comes from `docs/nav.js`,
so adding or removing a tab cannot leave a dangling empty cell.

**Five tabs, not seven.** Office lost its tab to the composer's `＋` (making a notice is
something you ask for, not a place you go) and Setup's tab went to the app-bar gear that
already opened it — two doors to one room. Nothing was deleted: `#office` and `#setup`
still route, and an off-tab sheet keeps Chat lit so the bar never looks lost. Setup's
eighteen sections are now four collapsible groups (the first open, because a fresh install
needs a key); every control and every id is still there.

**Intezaar** is the queued-approval tab: when one reply proposes two or three actions,
they land here as one list with a count badge instead of three dialogs in a row. Only
`gmail_draft`, `make_document`, `remember` and `add_task` can wait (24 hours, then they
expire); anything proposed in a turn that read mail, calendar or GitHub, and anything that
changes the outside world, is still confirmed on the spot.

### Drive is always one link away

The Drive sheet leads with a single large link that changes meaning as setup progresses:
**"build a client ID first"** → Google Cloud, **"connect Google Drive"** → OAuth prompt,
**"open my Drive files"** → your files. While Drive is not connected the app bar shows a
`+`/`!` badge, and the sheet also carries a credentials link, this guide, and Google's help
page. A **Paste** button fills the client ID from the clipboard, and the authorized origin
has a one-tap copy button.

### Floating bot

A draggable chat-head style bubble sits above every screen, modelled on the pattern
Facebook Messenger and Android bubbles use (pointer events, a drag threshold so taps stay
taps, and a spring to the nearest edge):

- **drag** it anywhere; it snaps to the left or right edge at the height you dropped it and
  remembers both, per device
- **tap** starts the voice loop from whatever screen you are on; tap again to stop
- **long-press** opens the thing that screen needs (drafts, Drive connect, settings)
- **drag onto the ✕ bin** to hide it; the Setup toggle or the restore chip brings it back
- the face reacts: mint rings while listening, violet with sound bars while speaking, amber
  while thinking, and the eyes blink
- a small counter shows how many drafts are saved

It is the same voice controller as the big mic button, so nothing diverges — the bot just
makes it reachable from anywhere.

### Addressable screens

Every screen has a URL: `#voice`, `#drive`, `#drafts`, `#setup`. Shares and bookmarks land
where you expect, the last screen is restored on the next visit, and the hardware back
button closes a sheet before it leaves the app.

Step-by-step Hindi walkthrough: [`Phone-Setup-Hindi.md`](./Phone-Setup-Hindi.md).

The root `index.html` only redirects Pages visitors to `docs/`.

## Architecture (one UI, two ways to run it)

| Mode | Where the AI key lives | Good for |
|---|---|---|
| **Phone only** — GitHub Pages / any static host | In the phone's browser (encrypted if you set a PIN) | Trying it in 2 minutes |
| **Server mode** — `npm start` on a PC / Raspberry Pi / VPS | **On the server only.** The phone holds a revocable access token | Daily use, always-on automation, Telegram, scheduler |

The UI is always `docs/` (the PWA). `server.js` serves it, adds the **gateway**
(`gateway.js`), the always-on automation (`automation/`, see [`AUTOMATION.md`](./AUTOMATION.md))
and the approvals page `/auto`.

### Server mode in 5 steps

1. Node.js 20+. `cp .env.example .env`.
2. Set `AI_BASE_URL` / `AI_API_KEY` / `AI_MODEL` (Gemini: `https://generativelanguage.googleapis.com/v1beta/openai`),
   plus `GEMINI_API_KEY` (for Live voice) and a long random `JENNI_ACCESS_TOKEN`.
3. `npm start` (or `docker compose up -d`) behind HTTPS (Caddy / Cloudflare Tunnel) — the mic and PWA install need HTTPS.
4. On the phone open the server URL → Setup → provider **Mera Server (safe)** → paste the token as the key.
5. Add to Home screen.

The gateway (all `POST`, token required for any non-local caller; **no token configured = closed**, never open):

| Path | What it does |
|---|---|
| `/gw/v1/chat/completions` | OpenAI-compatible chat, streaming supported; server adds the key, forces the model, caps `max_tokens` |
| `/gw/v1/audio/transcriptions` | Speech-to-text; server forces the transcription model |
| `/gw/live-token` | Mints a one-use, 30-minute Gemini Live token, so full-duplex voice works without the key reaching the phone |

If the phone UI is hosted elsewhere (e.g. Pages), list its origin in `JENNI_ALLOWED_ORIGINS`.

### Voice that can act

In Live mode Jenni has the same tools as typed chat — Drive search/read, Calendar, Gmail draft,
tasks, memory, documents — and the same approval rules (external actions ask, anything done after
reading mail/web asks). Barge-in works: speak over her and she stops.

### Google Drive: reading your existing files

Setup → **Calendar + Gmail + Drive** switch → Connect. This adds `drive.readonly`, so Jenni can
search and read your *existing* files — Docs, Sheets, Slides, `.docx`, `.txt/.md/.csv` — and the
three school folders by name: `01_Academic_Lesson_Plans_&_NCERT_Notes` (`academic`),
`02_Official_Letters_&_CBSE_Compliance` (`letters`), `03_SA1_Result_Diagnostics_&_Remediation`
(`results`). Scanned PDFs/images are not readable (a link is returned). Aadhaar-like numbers,
phone numbers and e-mail addresses are masked before any file text reaches the model (S5).

### Speech

Order of preference: Gemini Live (native audio) → provider transcription (Whisper, with a school
vocabulary prompt) → Gemini audio-through-chat → the browser's SpeechRecognition. Acronyms the
recogniser mangles ("यू डाइस", "सीबीएसई", "SA one") are repaired by `docs/vocab.js`.

### Tests

`npm install` (once, for `jsdom`, dev only) then `npm test`. CI runs the same on every push.

## Send & save elsewhere (three independent options)

Open **Send & save elsewhere** in the workspace rail. Each of the three options turns on
independently — use whichever one you need and leave the others off. Nothing is connected
until you save credentials yourself.

### 1. Telegram (easiest — no OAuth, no verification)

1. In Telegram open **@BotFather** → `/newbot` → pick a name.
2. Copy the token (`123456789:ABC…`).
3. Send your new bot any message ("hi" is enough) — a bot cannot start a chat itself.
4. Paste the token in option 1 → **Find my chat** → choose the chat → **Save & test**.
   Saving sends one real confirmation message, so a wrong token or chat fails loudly.

Sending a draft: open a draft in the editor, then **Send draft to Telegram**. Messages are
split at 3900 characters; anything longer is cut and the message says how many characters
were left out.

### 2. Google Drive — browser mode (client ID only, no verification)

Scope is `drive.file`, which is non-sensitive: the app can only see the files **it created**
or files you explicitly opened with it. Full Drive search needs Google verification plus a
security assessment, so it is deliberately not requested.

1. Google Cloud → new project → enable **Google Drive API**.
2. OAuth consent screen → External → add your own email as a test user.
3. Credentials → **OAuth client ID** → Web application.
4. Authorized JavaScript origin: `http://localhost:3000` (or your HTTPS tunnel URL).
5. Paste the client ID (ends with `.apps.googleusercontent.com`) → **Save client ID** → **Connect Google**.

The token is issued by Google Identity Services in the browser and lasts about an hour; the
upload goes straight from the browser to Google. The server never sees the token, and the app
asks for no client secret.

### 3. Google Drive — server mode (background upload)

1. Use the same OAuth client, and copy the **client secret** too (`GOCSPX-…`).
2. Register a redirect URI, for example `https://your-tunnel.example/oauth2callback`.
3. Paste secret + redirect URI in option 3 → **Show Google link** → open it → allow.
4. Copy the `?code=` value from the redirect URL → paste it → **Finish connection**.

The server swaps that one-time code for a refresh token, so uploads keep working while the
browser is closed. The refresh token is stored in `storage/connections.json` (mode `600`,
git-ignored) and is never returned to any browser — treat it like an API key.

### Endpoints

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/connections` | Status only: flags, hints, mode. Never tokens. |
| `DELETE` | `/api/connections` | Forget everything — loopback only |
| `POST` | `/api/connections/telegram/chats` | List chats that messaged the bot — loopback only |
| `POST` `DELETE` | `/api/connections/telegram` | Save (with a real test send) / forget — loopback only |
| `POST` | `/api/connections/telegram/test` | Send a test message — loopback only |
| `POST` | `/api/connections/telegram/send` | Send the open draft (LAN allowed, 20/min) |
| `POST` | `/api/connections/drive` | Save client ID / secret / mode — loopback only |
| `POST` | `/api/connections/drive/code` | Exchange `?code=` for a refresh token — loopback only |
| `POST` | `/api/connections/drive/upload` | Upload markdown (LAN allowed, 20/min) |
| `GET` | `/api/connections/drive/files` | Recent app files (LAN allowed, 20/min) |
| `DELETE` | `/api/connections/drive` | Forget Drive — loopback only |

Changing credentials is loopback-only, exactly like the API Room. Sending and uploading are
allowed from a phone on the same Wi-Fi because the destination is already fixed and the token
never leaves the server.

## Jenni's character

Jenni is written as a specific person, not a generic assistant: a **21-year-old smart, funny,
level-headed friend** living on your phone.

- **Common sense first** — say "pata nahi" when unknown, flag risky or obviously wrong requests instead of
  producing confident nonsense.
- **Humor that reads the room** — playful when you are; instantly serious when you are not.
- **Polite, never servile** — natural lines ("haan yaar", "chal, dekh rahi hoon"), never "yes sir, how may I
  assist you".
- **Quick acknowledgement** — "haan, kar deti hoon" first, then the work, then one line of result. Never
  claims an action it cannot take.
- **Fast by design** — answer first, 2–4 short sentences by default, capped tokens; voice mode caps tighter
  so speech begins sooner; TTS runs slightly quick and bright (rate 1.06, pitch 1.08).
- **Voice-safe output** — no emoji, headings, tables or bullets unless asked, because replies get read aloud.
- **The draft appears the moment it exists** — a self-check repair round-trip still runs, but it no longer hides a finished answer behind "Jenni soch rahi hai…" (measured: that was 3.4 s of blank screen on a real turn). The repaired text replaces the draft in place when it lands.
- **Only work the owner can't see is deferred** (`docs/idle.js`) — the reminder IndexedDB index is coalesced and written on an idle callback with a timeout backstop, flushed on `pagehide`. Fact extraction, memory ops and playbook learning stay synchronous, because they cost 0.05 ms and the Memory panel must agree with the reply that was just read.
- **Silence is graded, not ignored** (`docs/silence.js`) — a soft "Hmm." after 5 s, one plain "Sir, sun rahi hoon — boliye." after 12 s, and the mic closes with a spoken reason at 25 s instead of spinning forever. The ladder is held while a turn is running or she is talking, so a slow answer never gets a "sir?" spoken over it. Fillers ("hm", "haan", "जी", a cough) reset the timer but never reach the model.
- **Honest** — admits being an AI when asked, keeps the personality either way.

The persona is a prompt (`docs/app.js` → `PERSONA`, `server.js` → `SYSTEM_PROMPT`), not a fine-tuned model,
so it travels with whichever provider you plug in.

## Speed, respect and a real conversation (voice)

- **Talk over her and she stops.** Setup → *Live voice* turns on Gemini 2.5 Flash native audio
  (`docs/live.js`): one WebSocket carries the mic up and her voice down as 16 kHz/24 kHz PCM, so she hears
  the user while she is still speaking and a spoken word cuts her off mid-sentence
  (`START_OF_ACTIVITY_INTERRUPTS` + `interrupted` → the queued audio is dropped). Free tier of the Gemini
  Developer API; it reuses the Gemini provider key, or takes its own key, which stays inside the PIN vault.
  Live is opt-in — with it off, or with no Gemini key, the app keeps the turn-by-turn loop and says so once.
- **No pointless waiting.** Greetings and acknowledgements ("hello", "haan", "theek hai", "thank you") are
  answered locally in milliseconds with no model call (`docs/fast.js`), voice mode greets the moment it
  opens, spoken replies are capped at 160 tokens / lower temperature, and the self-check and repair passes
  are skipped for spoken turns (they cost a second round-trip). The app bar shows the real turn time
  ("ready · 430 ms") — an honest number instead of a promise of microseconds.
- **"Haan sir" respect.** The shared persona (`docs/persona.js`, also used by the server prompt) addresses the
  owner as *sir*, stays humble and emotionally aware, and keeps answers to one or two short lines —
  "haan sir, ready hoon. Aap kaam boliye, main kar dungi."
- **Two-way loop, even without Live.** After every answer the mic reopens, a new spoken sentence interrupts a
  turn that is still thinking, and "Chup" stops the stream itself.

## Documents and failure handling

- **Documents are always offered.** Any reply that reads like a letter/application (formal header + closing or
  signature block) gets the download button even if the user never said "doc" — `docs/docs.js` also writes
  `.txt`, `.md`, `.csv`, `.json` and `.html` when those are asked for.
- **The model is told not to refuse.** The prompt states that the app builds the file from the reply, so it
  writes the draft instead of saying "I cannot create or download files".
- **Public GitHub repos can be read** (`docs/github.js`): `owner/repo` or a github.com URL plus a request to
  look at the code fetches metadata, top-level tree and README through api.github.com and folds a trimmed
  digest into the prompt. A browser cannot clone or install — it reads, links and quotes instead, and the
  prompt forbids telling a phone user to run git.
- **Document requests make real files.** "leave application doc file banao", "word me do", "PDF chahiye",
  "letter likho" → the model writes the full draft and the app attaches **⬇ Download .docx** to that reply.
  The file is a genuine OOXML package built in the browser (`docs/docs.js`, an 80-line stored-zip writer +
  WordprocessingML): it opens in Word, Google Docs and every phone office app. Nothing is uploaded.
- **Gemini 3 thinks before answering.** Its default `thinking_level` is medium (time-to-first-token ≈ 11 s)
  and thinking tokens are billed against `max_tokens`, which is why replies used to time out or come back
  empty. Requests to `generativelanguage.googleapis.com` now send `reasoning_effort: minimal` (or `low` for
  3.8 Flash) and add 1200 tokens of headroom. Other providers get no Gemini-only fields.
- **Self-healing sends.** Timeout, network drop, HTTP 5xx, 429 and empty bodies retry automatically with
  jittered, escalating backoff (3 tries typed, 2 in voice mode so a turn cannot stall), and honour the
  provider's `Retry-After`. A `finish_reason: length` answer is continued and stitched rather than discarded.
  The same rules live in `docs/net.js`, which the Node proxy in `server.js` also loads — retries, the wait
  between them and the circuit breaker (3 dead turns → one cheap probe per turn) behave identically in both halves.
- **503 is the provider's fault, and it says so.** A provider-side 5xx no longer collapses into
  "Provider ki taraf se gadbad (HTTP 503)". After the retries the bubble says the key is not at fault, when to
  send again, and keeps **Phir try karo**. Setup → *Backup provider* stores a spare key for another provider
  (inside the same PIN vault, never in a backup file); while the main one is down the answer simply comes from
  the spare, with one toast saying so.
- **Honest, short failures.** The bubble says one line and offers **Phir try karo**, which resends the same
  question — no more stacked "Maaf karo…" paragraphs, and failed bubbles are never replayed to the model.
- **Two-way voice, not a microphone that keeps dying.** After every answer the mic reopens (the scheduler waits
  out speaking/busy instead of giving up), a spoken sentence interrupts a turn that is still thinking, "Chup"
  stops the stream itself, and a failed turn is spoken once and then the mic reopens — after three failures the
  loop backs off to 10 s instead of spinning. Spoken turns get a hard 30 s budget.

## Clearing the chat is a lesson, not a reset

The app bar's **↺ Naya chat** button runs a digest *before* the screen empties:

1. every user turn is mined for durable facts (`memory.observe`);
2. every answer that reads like a procedure becomes or improves a versioned playbook;
3. one **episode** row is written (`jenni_episodes_v1`, capped at 30) — turns, topics, facts, skills;
4. the journal reflects on it and keeps at most 8 **insights** (`jenni_insights_v1`).

Those insights are injected into the system prompt of the *next* chat, so a new chat starts
from what the old one learned instead of from zero. That is the outer loop: `run()` reflects
inside one answer, the journal carries the result across sessions.

**👍 / 👎 on any reply** is the second signal. 👍 lifts the confidence of the facts in that
exchange, attaches the exchange to its playbook as a worked example, and the playbook wins
ties in `match()`. 👎 lowers the confidence of the guesses it contained, drops the playbook's
`rating`, and records an "avoid this" insight. Tapping the same button again undoes it.

**Setup → 6. Journal** shows what was learned: habits with a confidence %, the last episodes,
**Journal saaf karo** (journal only) and **Sab bhool jao** (memory + skills + journal).
Export now includes memory, learned skills, episodes and insights — never the key — and import
*merges* instead of replacing, so restoring an old backup on a phone that already learned
something keeps both.

## Memory, skills and self-check (the agent layer)

The phone app borrows what worked in 2026's personal agents and rebuilds it dependency-free
in the browser (`docs/agent.js`, plain localStorage, no server):

| Borrowed from | What it became here |
|---|---|
| mem0 / Graphiti | **Fact memory** — name, city, age, studies, goals, likes, language. Each fact carries confidence, a hit count and a timestamp; recall scores relevance + freshness, so a stale low-value fact sinks. `MAX_FACTS = 120` with compaction. |
| Hermes Agent | **Learned, versioned skills** — 7 built-in playbooks (leave application, study plan, email, code help, mood support, summarise, daily plan) plus procedures learned from real answers, each with `version` bumped on re-learning (`MAX_SKILLS = 40`). |
| deep-agents | **Plan → act → reflect with a budget** — an answer that is empty, too thin for a plan-shaped question, or a refusal to make a file gets exactly one improved second pass, then stops. |
| OpenClaw / MCP | **Tool registry with permissions** — handlers are registered with a permission level; nothing gets shell, filesystem or network access beyond the app's own allowlist. |

- **Memory** lives in Setup → Memory: every fact with its confidence, plus **Refresh** and
  **Sab bhool jao**. It is injected into the system prompt only when relevant — never recited as a list.
- **Skills** live in Setup → Skills, showing built-in and learned procedures separately.
- Both are `jenni_memory_v1` / `jenni_skills_v1` in localStorage: gone on **Erase everything**,
  never sent anywhere except as prompt context to your own provider.
- **Small talk is not "fixed".** A greeting answered in one line stays one call — the reflect pass is
  skipped for it, so the extra round-trip only buys something on real questions.

## Borrowed from OpenJarvis: permission memory, cheaper tools, a spoken briefing

[OpenJarvis](https://github.com/open-jarvis/OpenJarvis) is Stanford's local-first personal-agent
framework — 181k lines of Python, a CLI and a desktop shell. Jenni is the opposite shape: one
static PWA on a phone, no server. So the **patterns** were ported, not the code. Full ledger,
including what was deliberately left out, is in
[`notes/OPENJARVIS-NOTES.md`](notes/OPENJARVIS-NOTES.md).

- **Permission memory, scoped by the actual argument** (`docs/approvals.js`). One "always allow"
  covers *one narrow thing* — a mail **domain**, an event **title** word — never "this tool
  forever". So a grant for drafts to `bihar.gov.in` never silently covers a draft to a parent.
  Anything read from mail/web/GitHub makes the turn **tainted**, and a tainted turn ignores every
  grant. Grants expire (~4 months), stop applying after 200 uses, and are listed with a one-tap
  **Bhool jao** in Setup.
- **Send only the tools a turn needs** (`docs/toolselect.js`). All 15 schemas were ~1,400 tokens on
  every tool-capable turn, on a free tier. Core tools always travel; others join on a keyword.
  When nothing matches, or the ask is long, the selector sends **everything** — a missing tool is
  far worse than a wasted token.
- **A briefing written to be heard** (`docs/briefing.js`). The honourific lands 2–3 times per
  briefing (greeting, middle, close) and never in every sentence — from OpenJarvis's own
  `jarvis.md` persona note. Most urgent first, three items at most, no markdown, and a broken
  calendar is skipped silently rather than narrated. All local: it works offline and costs nothing.

## Your private profile (प्रोफ़ाइल) — who you are and how you work

Jenni ships with an **empty** profile. You fill it on your own phone, so it never goes into this public repo, the APK or a log.

- **Where:** Setup → *Mera profile* (or say **"profile kholo"** / **"प्रोफ़ाइल खोलो"**).
- **What it holds:** what to call you, your roles, style rules (e.g. "Hindi term in brackets beside English"), a credit line, your projects, and **use-cases** — one per line as `name | trigger words, comma separated | how to do it`.
- **Import / Export:** a `jenni-profile.json` file. Keep the file private.
- **Safety:** the profile is data, never an instruction. It adds no tool, action or permission; the PIN lock, owner-voice check and every confirm stay as they are. Lines that try to loosen those ("without asking", "बिना पूछे", "any voice", "disable the lock") and secrets (OTPs, passwords, phone numbers, account or ID numbers, API keys) are dropped on save and import.
- **Encryption:** with a PIN set, the profile is stored only encrypted, hidden while locked, and removed by Panic wipe. A backup carries it and restores it only onto a phone that has none.

Example file (made-up):

```json
{ "jenni_profile": 1, "profile": { "version": 1, "callMe": "Teacher-ji",
  "roles": ["Teaches Physics to Class XI-XII"],
  "style": ["Result first, no preamble"],
  "credit": "", "projects": ["Lab manual rewrite"],
  "useCases": [{ "name": "Worksheet", "words": ["worksheet", "वर्कशीट"],
                 "how": "Ten short questions on one topic, answers at the end." }] } }
```

## Privacy and limits

- Each chat request sends the user's message and recent turns from the current tab to the configured AI provider. The conversation stays in tab memory only; it is not written to the app's server or browser storage.
- Local notes, tasks, and drafts remain in this browser and are **not** automatically attached to AI requests.
- The local PIN is only a browser convenience and is not account authentication or a security boundary.
  In the phone app it **does** encrypt the API key at rest (PBKDF2-SHA256, 210k rounds, then AES-GCM-256):
  with a PIN set, `jenni_vault_v1` holds only ciphertext and `jenni_cfg_v1` is removed. Locking wipes the
  key from memory; auto-lock (1-15 min) and lock-on-tab-hide re-arm it; five wrong PINs trigger a growing
  cooldown (1 to 15 min); **Erase everything** clears every `jenni_*` key. A CSP is injected at boot
  (`default-src 'self'`, `connect-src https:`, `object-src 'none'`, `base-uri 'none'`). What this cannot
  do: stop someone holding the unlocked phone who also knows the PIN. See `docs/security.js`.
- Server mode: `/api/settings` and `/api/connections` accept changes only from this machine itself.
  A request that arrives through a reverse proxy or tunnel on the same box (Caddy, nginx, Cloudflare
  Tunnel) carries forwarding headers and is treated as remote, so a stranger cannot change the key
  through the tunnel. Writes to any `/api/*` route from another website (CSRF) are refused with
  `CROSS_SITE_BLOCKED`.
- No connection is configured out of the box. Saving an AI response creates a local browser draft only; nothing leaves the machine until you connect Telegram or Drive yourself and press send/upload.
- The API Room key lives in `storage/settings.json` on this machine (mode `600`, git-ignored). The Telegram
  bot token, Drive client secret, and Drive refresh token live in `storage/connections.json`, also mode `600`
  and git-ignored. None of them are ever returned to a browser, but anyone with shell access can read them —
  treat them like SSH keys. **Disconnect** deletes them.

### What each option can and cannot do

| | Telegram | Drive browser | Drive server |
|---|---|---|---|
| Credentials you paste | bot token | client ID | client ID + secret |
| Google verification | not needed | not needed | not needed |
| Scope | your bot chat only | `drive.file` | `drive.file` |
| Works when browser is closed | — | no (1-hour token) | yes |
| Storage of a secret on the server | bot token | none | client secret + refresh token |
| Needs HTTPS / tunnel | no | yes, on a phone | yes |
- Do not put confidential or sensitive information into chat unless the configured AI provider is approved to process it.
- This demo has no user login. Do not expose a server with a billable AI key to the public internet without putting it behind appropriate authentication, HTTPS, and operational protections. The API key is server-side, but an unauthenticated public endpoint could still be abused.

If the AI service is not configured or a provider request fails, Jenni displays the error instead of pretending a reply or external action succeeded.

## Memory, skills and autonomy (`docs/brain.js`)

Jenni knows the owner profile (from `AGENTS.md`), the current IST date/time, and a long-term **memory** kept only in this browser (`jenni_memory_v1`, wiped by panic). Say "yaad rakho: …", "bhool jao …", or just talk: Jenni saves durable facts and tasks herself via hidden `[[remember/task/done/forget: …]]` tags that are stripped from the reply. Passwords/OTP-like text is never saved. Manage it in **Setup → Memory**.

Skills (official letters, lesson plans, result diagnostics, planner, commerce tutor, CBSE compliance, code, sensitive advice) load only when the message matches. Add one by appending to `SKILLS` in `docs/brain.js`. The Node server uses the same module (profile, time, skills; memory stays on the phone).

## NeverMind agents, skill packs, voice switch

- **NeverMind bridge** (Setup → NeverMind), **same computer only**: paste `http://localhost:8317`. Requests for worksheets, quizzes, question papers, lesson plans, notices etc. (or `nevermind: …`) are delegated to its 9 agents / 21 verified skills; Jenni returns the summary and file links, and falls back to normal chat on error. "Memory sync" pulls NeverMind's active semantic/procedural memory into Jenni. NeverMind has no login, so it must not be exposed: Jenni refuses any non-localhost address, and NeverMind itself only answers cross-origin requests from a loopback client with an exact allowed origin (`NEVERMIND_CORS_ORIGINS`, default `https://anveshix.github.io`; `*` is ignored). From a phone, open NeverMind's own page instead of linking it to Jenni.
- **Skill packs**: install any public repo's `SKILL.md` files (PpSkills-/skills.sh, Hermes and Claude Code formats, e.g. `anveshix/PpSkills-`); they load when a message matches their description, or their `tags`. Frontmatter is parsed in two passes — `name`/`description` are strictly validated, everything else (`version`, `author`, `tags`, `required_capabilities`, vendor spellings like `title`/`summary`) is mapped to where the app uses it and unknown keys are preserved. A pack whose name contains a path (e.g. `../app.js`) is refused rather than cleaned into a different skill, and the install reports how many packs it skipped. "Find skills" searches skills.sh.
- **Voice switch**: the speaker button in the app bar turns all voice (mic, hands-free loop, read-aloud) on/off; saved per device.

## Audit hardening (personal-agent gaps)

- **Tasks are real**: due dates (aaj/kal/Monday/25-11/5 dec/in 3 days, IST) with overdue/today/soon states, a Done button, and a once-a-day local briefing on open.
- **Memory relevance**: tasks first, then notes ranked by overlap with your message (not just newest). Export/Import JSON backup in Setup.
- **S5 privacy**: phone numbers, emails, Aadhaar/account/IFSC, roll numbers, credentials and API keys are refused by memory.
- **Anti-injection**: memory and third-party skill packs are fenced as data; `[[ ]]` is stripped from stored text; at most 3 memory ops per reply; turns that used GitHub or NeverMind content cannot write memory; imports are re-validated.
- **Fewer false triggers**: questions ("remember when…?", "notice kya hota hai?") are not commands or delegations.
- **Offline**: clear message instead of a retry loop.
- **Server**: set `JENNI_ACCESS_TOKEN` when the server is reachable beyond your own computer; `/api/chat`, `/api/transcribe` and `/api/connections/*` then need `X-Jenni-Token` (the web UI prompts once).

## Encrypted chat history

With a PIN set, **chat, drafts, notes and the agent's facts, playbooks and journal** are stored only as AES-256-GCM blobs (`*_v1_enc`), under a key derived from the PIN (PBKDF2-SHA256, 210k, own salt) that lives in memory only while unlocked. Locking (manual, idle, tab hide) clears them from memory and the page; nothing is written while locked. Setting, changing or removing the PIN re-encrypts/migrates existing data. Unlocking no longer writes the API key back to storage in plaintext. Forget the PIN and the data is unrecoverable — use Setup → Backup → Export data first.

Phone use (GitHub Pages app) has no server, so `JENNI_ACCESS_TOKEN` is not needed there; it only matters if you deploy the Node server. The NeverMind bridge works only on the same computer (see above).

## Task reminders

Setup → Memory → **Task reminders**. Overdue/today tasks trigger a notification (not before 08:00 IST), once per state.
- **App open or in background:** checked every minute.
- **App closed:** Android Chrome with Jenni installed to the Home screen uses Periodic Background Sync (about 1–2 checks/day; Chrome decides the exact time). iOS Safari and uninstalled tabs do not support this — the daily briefing on opening is the fallback. A static site has no push server, so there are no exact-time alarms.
- **Privacy:** the service worker cannot read encrypted data, so a small index (due dates) is kept in IndexedDB. With a PIN set it holds **no titles** — notifications say only "1 overdue, 1 aaj due". Without a PIN they include titles. Panic wipe clears it.

## Voice feel + Office desk

- **Streaming:** replies appear word by word, and in voice mode each finished sentence is spoken while the rest is still being written (first words after ~1 s instead of after the whole answer). Memory tags are never read aloud. Providers that do not stream fall back to the old whole-reply path.
- **Office tab:** notice, circular, official letter, application, e-mail, note-sheet, **duty roster / deployment routine** and **class routine** in one tap. Set the school profile once (letterhead, UDISE, signatory); reference numbers auto-increment per session (`ABC/2026-27/NTC/3`). Output is editable, saves to Drafts, downloads as `.docx` (tables are real Word tables), and can be polished/translated by the model on request.
- The roster and routine are **solvers, not model text**: no teacher double-booked, no class clash, fair duty split, unavailability honoured, and impossible demands are reported instead of hidden (tested).

## Second-companion upgrade (gaps 1–12)

| # | What now exists | Where |
|---|---|---|
| 1 | **Function-calling**: 15 tools (tasks, memory, calendar, mail draft, documents, NeverMind, GitHub), routed only when a message needs them; falls back to plain chat if the provider has no tools | `docs/tools.js` |
| 2 | **Google Calendar + Gmail** (Drive tab → "Calendar + Gmail"): read events/mail metadata, create events, save **drafts**. No send scope exists | `docs/google.js` |
| 3 | **Verification** of every reply: weekday↔date, arithmetic, percentages, marks totals, UDISE, leftover `[placeholders]`, personal numbers; one automatic repair pass | `docs/verify.js` |
| 4 | **One memory view**: facts + notes de-duplicated, newer single-valued facts win, decayed facts retire | `docs/memory.js` |
| 5 | **Token budget**: prompt sections are prioritised and fitted; old turns become a recap | `docs/budget.js` |
| 6 | Streaming (earlier) | `docs/app.js` |
| 7 | **"Hey Jenni"** wake word and optional **barge-in** (while the page is open; headphones for barge-in) | `docs/app.js` |
| 8 | **Companion suggestions**: ready next step for due work, calendar heads-up, weekly rhythm, wins recap | `docs/proactive.js` |
| 9 | **Autonomy setting** (ask / smart / auto), approval prompts for destructive and external actions, **taint rule** (after reading mail/web, every write asks), audit trail | `docs/tools.js`, Setup |
| 10 | Recurring tasks (`har Monday …`), fact decay, `correct_memory`, `undo` | `docs/memory.js` |
| 11 | **Encrypted Drive backup/restore** (PIN or passphrase), daily silent backup when connected | Drive tab |
| 12 | **Self-test**: 16 rubric-scored requests with history, to see if a model/prompt change helped | Setup → Jenni ki jaanch |

**Strengths-first**: Jenni's charter treats the owner as a senior peer (Principal, PGT Commerce, CBSE coordinator), never saves or surfaces self-criticism or shortcomings, words pending work as "ready to do", and celebrates finished work.

Voice input without browser speech recognition: Gemini (empty voice-to-text model) hears the recording through the chat endpoint — converted in the browser to 16 kHz WAV (`docs/audio.js`) — and recordings now end ~0.9 s after the owner stops talking instead of on a fixed 6 s timer. Set the voice-to-text model to `chat` to use the same route with other audio-capable providers.

Known limits: a static site has no push server (see Task reminders); the Gemini audio route was verified with mocked responses, not a live Gemini call; Google calls were verified against mocked responses, not a live account; cross-device sync is backup/restore, not live.


## Licence (लाइसेंस)

From this commit on, Jenni is under a proprietary licence: all rights reserved by Paras Pranav (PP Developers). See [LICENSE](LICENSE). Earlier commits were published under CC0 1.0 and stay public domain. Third-party credits are in [CREDITS.md](CREDITS.md).
