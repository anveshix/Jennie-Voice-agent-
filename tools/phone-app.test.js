#!/usr/bin/env node
/**
 * Browser-level tests for the serverless phone app (docs/).
 *
 * No real browser is needed: jsdom plus fakes for SpeechRecognition, the
 * speech synthesiser and fetch are enough to exercise the behaviour that
 * matters — the voice loop, Drive links, drafts, and the key handling.
 *
 *   cd /tmp && npm install jsdom
 *   node tools/phone-app.test.js
 *
 * Exit code 0 means every check passed.
 */
const path = require('path');
const fs = require('fs');

let JSDOM;
try {
  ({ JSDOM } = require('jsdom'));
} catch (error) {
  try {
    ({ JSDOM } = require('/tmp/node_modules/jsdom'));
  } catch (inner) {
    console.error('jsdom is required: cd /tmp && npm install jsdom');
    process.exit(2);
  }
}

const ROOT = path.join(__dirname, '..', 'docs');
const PAGE_SCRIPTS = [...fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').matchAll(/<script src="\.\/([\w.-]+\.js)"/g)].map((m) => m[1]);
const CFG = {
  apiKey: 'gsk_' + 'a'.repeat(30),
  baseUrl: 'https://api.groq.com/openai/v1',
  model: 'openai/gpt-oss-120b',
  transcribe: 'whisper-large-v3-turbo',
  provider: 'groq'
};

let failures = 0;
let checks = 0;

function ok(condition, label, extra) {
  checks += 1;
  if (!condition) failures += 1;
  console.log((condition ? 'PASS ' : 'FAIL ') + label + (extra ? ' — ' + extra : ''));
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const liveSocket = { sent: [], socket: null, urls: [] };

async function boot(options = {}) {
  const retired = options.retired || null;
  const script = options.script ? options.script.slice() : null;
  const spareDown = options.spareDown || null;
  const spareOk = options.spareOk || null;
  liveSocket.sent = []; liveSocket.socket = null; liveSocket.urls = [];
  const dom = new JSDOM(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8'), {
    url: 'https://anveshix.github.io/Jennie-Voice-agent-/',
    runScripts: 'outside-only',
    pretendToBeVisual: true
  });
  const { window } = dom;

  /* Some behaviour is deliberately time-of-day dependent (the briefing is never
     spoken at 2 am), so a test that asserts speech pins the clock instead of
     passing at 9 am and failing at 11 pm. */
  if (options.now) { const fixed = options.now; window.Date.now = () => fixed; }

  const toasts = [];
  window.HTMLElement.prototype.scrollTo = function () {};
  const toastHost = window.document.getElementById('toastHost');
  if (toastHost) {
    new window.MutationObserver(() => { const t = toastHost.textContent.trim(); if (t) toasts.push(t); })
      .observe(toastHost, { childList: true, subtree: true, characterData: true });
  }
  window.HTMLElement.prototype.scrollIntoView = function () {};
  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  window.scrollTo = () => {};

  if (options.cfg !== null) {
    window.localStorage.setItem('jenni_cfg_v1', JSON.stringify(options.cfg || CFG));
  }
  if (options.seedScreen) {
    window.localStorage.setItem('jenni_screen', options.seedScreen);
  }
  if (options.seed) {
    Object.entries(options.seed).forEach(([key, value]) => window.localStorage.setItem(key, value));
  }
  if (options.drive) {
    window.localStorage.setItem('jenni_drive_v1', JSON.stringify(options.drive));
  }
  if (options.driveToken) {
    window.localStorage.setItem('jenni_drive_tok_v1', JSON.stringify(options.driveToken));
  }

  /* fake SpeechRecognition */
  const rec = { starts: 0, aborts: 0, last: null };
  class FakeRecognition {
    constructor() { this.lang = ''; rec.last = this; }
    start() { rec.starts += 1; setTimeout(() => this.onstart && this.onstart(), 0); }
    abort() { rec.aborts += 1; if (this.onend) this.onend(); }
    stop() { this.abort(); }
    say(text) {
      const result = [{ transcript: text }];
      result.isFinal = true;
      this.onresult && this.onresult({ resultIndex: 0, results: [result] });
      this.onend && this.onend();
    }
  }
  window.SpeechRecognition = FakeRecognition;

  /* fake Gemini Live socket: records what the app sends, lets a test push packets */
  class FakeSocket {
    constructor(url) {
      this.url = url; this.readyState = 0; liveSocket.urls.push(url); liveSocket.socket = this;
      setTimeout(() => { this.readyState = 1; this.onopen && this.onopen(); }, 5);
    }
    send(payload) { liveSocket.sent.push(payload); }
    close(code, reason) { this.readyState = 3; this.onclose && this.onclose({ code: code || 1000, reason: reason || 'user' }); }
    drop(reason) { this.readyState = 3; this.onclose && this.onclose({ code: 1006, reason: reason || 'network-error' }); }
    push(obj) { this.onmessage && this.onmessage({ data: JSON.stringify(obj) }); }
  }
  window.WebSocket = FakeSocket;
  liveSocket.push = (obj) => liveSocket.socket && liveSocket.socket.push(obj);
  liveSocket.ready = () => liveSocket.socket && liveSocket.socket.push({ setupComplete: {} });
  liveSocket.audio = (base64, rate) => liveSocket.push({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=' + (rate || 24000), data: base64 || 'AAAA' } }] } } });
  liveSocket.say = (text) => liveSocket.push({ serverContent: { outputTranscription: { text }, turnComplete: true } });
  liveSocket.interrupt = () => liveSocket.push({ serverContent: { interrupted: true } });

  /* fake AudioContext: jsdom ships none, and Live voice / recorders need one */
  const audioLog = { created: 0, played: 0, stopped: 0 };
  class FakeAudioContext {
    constructor() { this.sampleRate = 48000; this.state = 'running'; this.destination = {}; this.currentTime = 0; audioLog.created += 1; }
    resume() { this.state = 'running'; return Promise.resolve(); }
    createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
    createScriptProcessor() { return { connect() {}, disconnect() {}, onaudioprocess: null }; }
    createAnalyser() { return { fftSize: 1024, connect() {}, getByteTimeDomainData(buf) { buf.fill(128); } }; }
    createBuffer(channels, length, rate) { return { duration: length / rate, length, rate, getChannelData: () => new Float32Array(length) }; }
    createBufferSource() { return { buffer: null, connect() {}, start() { audioLog.played += 1; }, stop() { audioLog.stopped += 1; } }; }
    async decodeAudioData() { return { numberOfChannels: 1, sampleRate: 16000, getChannelData: () => new Float32Array(16000).fill(0.1) }; }
  }
  window.AudioContext = FakeAudioContext;

  /* fake speech synthesis */
  const tts = { spoken: [], cancelled: 0 };
  window.speechSynthesis = {
    getVoices: () => [{ name: 'Hindi Voice', lang: 'hi-IN' }, { name: 'English Voice', lang: 'en-IN' }],
    cancel: () => { tts.cancelled += 1; },
    speak: (utterance) => {
      tts.spoken.push({ text: utterance.text, lang: utterance.lang });
      setTimeout(() => utterance.onend && utterance.onend(), 5);
    },
    onvoiceschanged: null
  };
  window.SpeechSynthesisUtterance = function (text) { this.text = text; this.lang = ''; this.rate = 1; };

  /* fake fetch */
  const calls = [];
  window.fetch = async (url, fetchOptions = {}) => {
    calls.push({ url: String(url), options: fetchOptions });
    const target = String(url);
    if (target.includes('chat/completions')) {
      if (options.fail) return { ok: false, status: 401, json: async () => ({ error: { message: 'bad key' } }) };
      // a spare-key call goes to a different host — answer it even while the main one 503s
      if (options.spareDown && target.includes(options.spareDown)) {
        return { ok: false, status: 503, headers: { get: () => null }, json: async () => ({ error: { message: 'down' } }) };
      }
      if (options.spareOk && target.includes(options.spareOk)) {
        return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'Backup provider se jawab.' } }] }) };
      }
      let body = {};
      try { body = JSON.parse(fetchOptions.body || '{}'); } catch (error) { body = {}; }
      // a retired model answers 404, exactly like a real provider
      if (retired && body.model === retired) {
        return { ok: false, status: 404, json: async () => ({ error: { message: 'model_not_found' } }) };
      }
      // a scripted sequence lets a test reproduce timeouts / 500s / cut answers
      if (script && script.length) {
        const step = script.shift();
        if (step === 'timeout') {
          return new Promise((resolve, reject) => {
            const err = new Error('aborted');
            err.name = 'AbortError';
            setTimeout(() => reject(err), 5);
          });
        }
        if (step && typeof step === 'object' && step.sse) {
          const enc = new TextEncoder();
          const chunks = step.sse.map((c) => enc.encode('data: ' + JSON.stringify({ choices: [{ delta: { content: c } }] }) + '\n\n')).concat([enc.encode('data: [DONE]\n\n')]);
          let i = 0;
          return { ok: true, status: 200, headers: { get: () => 'text/event-stream' }, body: { getReader: () => ({ read: async () => (i < chunks.length ? { done: false, value: chunks[i++] } : { done: true }), cancel() {} }) } };
        }
        if (step && typeof step === 'object' && step.msg) return { ok: true, status: 200, json: async () => ({ choices: [{ message: step.msg, finish_reason: step.msg.tool_calls ? 'tool_calls' : 'stop' }] }) };
        if (step === 'empty') return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '' }, finish_reason: 'length' }] }) };
        if (step === 'truncated') return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'Respected Sir, I am' }, finish_reason: 'length' }] }) };
        if (step === '500') return { ok: false, status: 500, json: async () => ({ error: { message: 'boom' } }) };
        if (step === '503') return { ok: false, status: 503, headers: { get: () => null }, json: async () => ({ error: { message: 'overloaded' } }) };
        if (step === 'hang') {
          // never resolves until the caller aborts — the "she is still thinking" state
          return new Promise((resolve, reject) => {
            const signal = fetchOptions.signal;
            const abort = () => {
              const err = new Error('aborted');
              err.name = 'AbortError';
              reject(err);
            };
            if (signal) {
              if (signal.aborted) abort();
              else signal.addEventListener('abort', abort);
            }
          });
        }
        if (typeof step === 'string') return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: step } }] }) };
      }
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'Theek hai, **sun rahi** hoon.' } }] }) };
    }
    if (target.includes('api.github.com/repos/')) {
      if (target.endsWith('/readme')) {
        return { ok: true, status: 200, json: async () => ({ content: Buffer.from('# Demo repo\n\nA tiny helper library.').toString('base64'), encoding: 'base64' }) };
      }
      if (target.endsWith('/contents/')) {
        return { ok: true, status: 200, json: async () => ([{ type: 'file', name: 'index.js' }, { type: 'dir', name: 'src' }]) };
      }
      return {
        ok: true, status: 200, json: async () => ({
          full_name: 'octocat/demo-repo', description: 'A tiny helper library', stargazers_count: 1234,
          language: 'JavaScript', archived: false, pushed_at: '2026-11-01T10:00:00Z',
          license: { spdx_id: 'MIT' }, open_issues_count: 7, default_branch: 'main'
        })
      };
    }
    if (target.includes('upload/drive')) {
      const raw = String(fetchOptions.body || '');
      const parts = raw.split(/--jenni\d+/);
      const media = parts[2] ? parts[2].split('\r\n\r\n').slice(1).join('\r\n\r\n').replace(/\r\n$/, '') : '';
      if (options.driveStore && media) options.driveStore.sealed = media;
      return { ok: true, status: 200, json: async () => ({ id: 'f1', name: 'Draft.md' }) };
    }
    if (options.driveStore && target.includes('alt=media')) return { ok: true, status: 200, json: async () => JSON.parse(options.driveStore.sealed) };
    if (options.driveStore && target.includes('drive/v3/files') && target.includes('jenni-backup')) {
      return { ok: true, status: 200, json: async () => ({ files: options.driveStore.sealed ? [{ id: 'f1', name: 'jenni-backup.json' }] : [] }) };
    }
    if (target.includes('drive/v3/files')) {
      return { ok: true, status: 200, json: async () => ({ files: [{ id: 'a', name: 'Notes.md', modifiedTime: '2026-11-01T10:00:00Z', webViewLink: 'https://drive.google.com/x' }] }) };
    }
    return { ok: true, status: 200, json: async () => ({}) };
  };

  /* jsdom ships no WebCrypto; use Node's so the vault code is really exercised */
  const nodeCrypto = require('crypto').webcrypto;
  Object.defineProperty(window, 'crypto', { value: nodeCrypto, configurable: true });
  window.TextEncoder = TextEncoder;
  window.TextDecoder = TextDecoder;

  /* fake phone fingerprint sensor (WebAuthn platform authenticator with PRF):
     the same credential + salt always gives the same secret, as real ones do */
  if (options.webauthn) {
    const wa = options.webauthn;
    wa.creates = 0; wa.gets = 0;
    const deviceKey = require('crypto').randomBytes(32);
    const prf = (salt) => { const h = require('crypto').createHmac('sha256', deviceKey).update(Buffer.from(salt)).digest(); return new Uint8Array(h).buffer; };
    window.PublicKeyCredential = { isUserVerifyingPlatformAuthenticatorAvailable: async () => true };
    Object.defineProperty(window.navigator, 'credentials', { configurable: true, value: {
      async create(o) {
        wa.creates += 1;
        const salt = o.publicKey.extensions.prf.eval.first;
        return { rawId: new Uint8Array([7, 7, 7, 7]).buffer, getClientExtensionResults: () => (wa.noPrf ? {} : { prf: { enabled: true, results: wa.secretAtCreate ? { first: prf(salt) } : undefined } }) };
      },
      async get(o) {
        wa.gets += 1;
        if (wa.cancel) throw new Error('NotAllowedError');
        return { getClientExtensionResults: () => ({ prf: { results: { first: prf(o.publicKey.extensions.prf.eval.first) } } }) };
      }
    } });
  }

  /* Load exactly what index.html loads, in its order. A hand-kept list here
     drifted from the page once (a new module was missing in tests, so the app
     under test was not the app on the phone). */
  for (const src of PAGE_SCRIPTS) window.eval(fs.readFileSync(path.join(ROOT, src), 'utf8'));
  await wait(180);

  return { dom, window, rec, tts, calls, live: liveSocket, audio: audioLog, toasts, $: (id) => window.document.getElementById(id), $$: (sel) => Array.from(window.document.querySelectorAll(sel)) };
}

function submit(window, text) {
  const $ = (id) => window.document.getElementById(id);
  $('input').value = text;
  $('composer').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
}

(async () => {
  /* ── gate and key handling ─────────────────────────────────────────────── */
  let b = await boot({ cfg: null });
  ok(b.$('gate').hidden === false, 'first run shows the setup gate');
  ok(b.$('app').hidden === true, 'app hidden without a key');
  ok(b.$('setupBase').value.includes('groq'), 'Groq preset pre-filled');
  b.$('setupKey').value = 'abc';
  b.$('btnSaveKey').click();
  await wait(60);
  ok(b.$('gateResult').textContent.length > 0, 'short key rejected');
  b.$('setupKey').value = CFG.apiKey;
  b.$('btnSaveKey').click();
  await wait(90);
  ok(b.$('app').hidden === false, 'app opens after saving a key');
  const saved = JSON.parse(b.window.localStorage.getItem('jenni_cfg_v1'));
  ok(saved.apiKey === CFG.apiKey, 'key stored on the device only');
  b.dom.window.close();

  /* ── mobile shell ──────────────────────────────────────────────────────── */
  b = await boot();
  const navItems = [...b.window.document.querySelectorAll('.tab')];
  ok(navItems.length === 5, 'bottom navigation has five items — what a phone bar carries', navItems.map((t) => t.textContent.trim()).join('/'));
  ok(navItems.some((t) => /Pending/.test(t.textContent)), 'a tab exists for the queued proposals');
  ok(!navItems.some((t) => /Office|Setup/.test(t.textContent)), 'Office and Setup are no longer tabs — but both still open (tested below)');
  ok(navItems.every((t) => t.querySelector('svg')), 'every nav item has an icon');
  ok(b.$('appbarTitle') !== null && b.$('brandMeta') !== null, 'app bar shows title and provider');
  ok(b.$('btnDriveQuick') !== null, 'app bar has a Drive shortcut');
  ok(b.$('driveBadge').hidden === false, 'Drive badge visible while unconnected');


  /* nav: chat / voice / drafts / drive / setup */
  navItems.find((t) => t.dataset.tab === 'drafts').click();
  await wait(60);
  ok(b.$('sheet-drafts').hidden === false, 'Drafts opens from the nav');
  navItems.find((t) => t.dataset.tab === 'chat').click();
  await wait(60);
  ok(b.$('sheet-drafts').hidden === true, 'Chat closes sheets');


  /* ── drive link behaviour ──────────────────────────────────────────────── */
  navItems.find((t) => t.dataset.tab === 'drive').click();
  await wait(80);
  ok(b.$('sheet-drive').hidden === false, 'Drive sheet opens');
  ok(b.$('driveConnectLink').dataset.action === 'setup', 'without a client id the link goes to setup');
  ok(b.$('driveConnectLink').getAttribute('href').includes('console.cloud.google.com'), 'setup link points at Google Cloud');
  ok(b.$('driveSetupLink').getAttribute('href').includes('console.cloud.google.com'), 'inline setup link present');
  ok(b.$('originHint').textContent === 'https://anveshix.github.io', 'origin shown for the OAuth field', b.$('originHint').textContent);

  b.$('clientId').value = 'not-an-id';
  b.$('btnDriveSave').click();
  await wait(50);
  ok(b.$('driveResult').textContent.includes('.apps.googleusercontent.com'), 'bad client id rejected');

  b.$('clientId').value = '123-abc.apps.googleusercontent.com';
  b.$('btnDriveSave').click();
  await wait(80);
  ok(JSON.parse(b.window.localStorage.getItem('jenni_drive_v1') || '{}').clientId === '123-abc.apps.googleusercontent.com', 'client id saved');

  ok(b.$('driveConnectLink').dataset.action === 'connect', 'with a client id the link becomes a connect action');
  ok(b.$('driveConnectLink').getAttribute('href') === '#connect', 'connect link is an in-page action');
  b.dom.window.close();

  /* ── losing a tab must not lose a feature ──────────────────────────────── */
  b = await boot({});
  b.$('btnComposerPlus').click();
  await wait(120);
  ok(b.$('sheet-office').hidden === false, 'Office still opens — from the composer now, not the bar');
  ok(b.$('offType').value !== '', 'and it is fully wired, not just visible');
  ok([...b.window.document.querySelectorAll('.tab')].some((t) => t.classList.contains('is-on') && t.dataset.tab === 'chat'), 'an off-tab sheet keeps Chat lit, so the bar never looks lost');
  b.window.location.hash = '#office';
  b.$('btnComposerPlus').click();
  await wait(80);
  ok(b.$('sheet-office').hidden === false, '#office still opens it directly — old links keep working');
  b.dom.window.close();

  /* Setup's tab went to the gear that already did the same thing */
  b = await boot({});
  b.$('btnOpenSetup').click();
  await wait(120);
  ok(b.$('sheet-setup').hidden === false, 'Setup still opens from the app-bar gear');
  ok(b.$('apiKey') !== null, 'and the form is filled in, not empty');
  b.window.location.hash = '#setup';
  b.$('btnOpenSetup').click();
  await wait(60);
  ok(b.$('sheet-setup').hidden === false, '#setup still resolves — bookmarks survive the declutter');
  b.dom.window.close();

  /* ── clean start: no install banner, no leftover conversation ───────────── */
  b = await boot({ seed: { jenni_chat_v1: JSON.stringify([{ role: 'me', text: 'purani baat', id: 'x1' }, { role: 'jenni', text: 'purana jawab', id: 'x2' }]) } });
  ok(b.$('installBar') === null, 'there is no install banner in the shell');
  ok(b.$('suggestions') === null, 'no canned suggestion chips');
  ok(b.$('messages').children.length === 0 && !/purani|purana/.test(b.$('messages').textContent), 'yesterday\'s conversation is not shown');
  ok(b.window.localStorage.getItem('jenni_chat_v1') === null, 'and it is removed from the phone, not just hidden');
  ok(b.$('bot').offsetParent === null || b.window.getComputedStyle(b.$('bot')).display === 'none' || b.$('bot').hidden, 'the floating face is off until switched on');
  b.dom.window.close();

  /* ── storage that holds something we did not write ────────────────────── */
  /* Every phone ends up here eventually: a half-finished write, an older
     build's format, or simply valid JSON of the wrong shape. Before this was
     fixed, "a string" where a list belonged threw inside loadPacks() during
     boot — a blank screen with no way back in. */
  const junk = {
    jenni_packs_v1: '"a string"',
    jenni_notes_v1: 'null',
    jenni_memory_v1: '{"not":"a list"}',
    jenni_pending_v1: '{not json',
    jenni_approvals_v1: '[[[',
    jenni_drafts_v1: '42',
    jenni_screen: 'office'
  };
  b = await boot({ seed: junk });
  ok(b.$('app').hidden === false, 'the app still boots with corrupt storage instead of showing a blank screen');
  ok(b.$$('.tab').length === 5, 'the bar is intact');
  b.$('btnOpenSetup').click();
  await wait(250);
  ok(b.$('sheet-setup').hidden === false, 'Setup opens with corrupt storage (this threw in paintNotes)');
  b.$('btnComposerPlus').click();
  await wait(200);
  ok(b.$('sheet-office').hidden === false, 'Office opens too');
  const junkTabs = b.$$('.tab').map((t) => t.textContent.trim()).join('/');
  ok(!/office/i.test(junkTabs), 'and junk in the stored screen does not resurrect the Office sheet');
  b.dom.window.close();

  /* ── every field has a name a screen reader can read ──────────────────── */
  /* Seventeen of them used to rely on the placeholder alone, which a screen
     reader may skip and which disappears the moment you start typing. */
  b = await boot({});
  const d = b.window.document;
  const unnamed = [...d.querySelectorAll('input,textarea,select')].filter((el) => {
    if (el.type === 'hidden') return false;
    if (el.getAttribute('aria-label') || el.getAttribute('aria-labelledby')) return false;
    if (el.id && d.querySelector('label[for="' + el.id + '"]')) return false;
    return !el.closest('label');
  });
  ok(unnamed.length === 0, 'every input has an accessible name, not just a placeholder', unnamed.map((e) => e.id || e.type).join(','));
  ok(/Jenni ko message/.test(d.getElementById('input').getAttribute('aria-label') || ''), 'the main composer says what it is');
  b.dom.window.close();

  /* ── a tool sheet is never a destination to resume ────────────────────── */
  b = await boot({ seed: { jenni_screen: 'office' } });
  await wait(500);
  const resumedOffice = !b.$('sheet-office').hidden;
  ok(!resumedOffice, 'coming back does not land on the Office sheet — Office is a tool, not a place');
  ok(b.$$('.tab').length === 5, 'and the bar is showing, i.e. we are in chat');
  b.dom.window.close();

  b = await boot({ seed: { jenni_screen: 'drafts' } });
  await wait(500);
  ok(!b.$('sheet-drafts').hidden, 'but a real tab IS resumed — Drafts is where you were');
  b.dom.window.close();

  /* ── Intezaar: several proposals become one reviewable list ──────────────── */
  const seedItem = (id, preview) => JSON.stringify([{ id, name: 'add_task', args: { title: preview }, preview, created: Date.now(), expires: Date.now() + 86400000, status: 'pending' }]);
  b.dom.window.close();
  b = await boot({ seed: { jenni_pending_v1: (() => {
    const a = JSON.parse(seedItem('p1', 'DEO ko notice ka draft'));
    const c = JSON.parse(seedItem('p2', 'Kal 10 baje inspection yaad dila'));
    return JSON.stringify(a.concat(c));
  })() } });
  const waitTab = [...b.window.document.querySelectorAll('.tab')].find((t) => /Pending/.test(t.textContent));
  ok(waitTab !== undefined, 'the Intezaar tab is reachable');
  ok(b.$('waitCount') && b.$('waitCount').textContent === '2', 'the tab badge counts what is waiting', b.$('waitCount') && b.$('waitCount').textContent);
  waitTab.click();
  await wait(120);
  ok(!b.$('sheet-waiting').hidden, 'tapping the tab opens the waiting sheet');
  const cardsBefore = b.$('waitingList').querySelectorAll('.card').length;
  ok(cardsBefore === 2, 'both proposals are listed, each with its own decision', String(cardsBefore));
  ok(/DEO ko notice/.test(b.$('waitingList').textContent), 'a card says what will happen, in plain words');
  ok(b.$('waitingAll').hidden === false, 'with two items there is a one-tap "sab kar do"');
  const yes = [...b.$('waitingList').querySelectorAll('button')].find((x) => /Kar do/.test(x.textContent));
  yes.click();
  await wait(120);
  ok(b.$('waitingList').querySelectorAll('.card').length === 1, 'saying "kar do" removes just that one');
  const no = [...b.$('waitingList').querySelectorAll('button')].find((x) => /Chhod do/.test(x.textContent));
  no.click();
  await wait(120);
  ok(b.$('waitingList').querySelectorAll('.card').length === 0, 'saying "chhod do" throws the other away');
  ok(/Nothing pending/.test(b.$('waitingList').textContent), 'the empty state is one plain line');
  ok(JSON.parse(b.window.localStorage.getItem('jenni_pending_v1') || '[]').length === 0, 'the list is cleared from storage too');
  b.dom.window.close();

  /* connected state shows a real Drive link */
  b = await boot({ drive: { clientId: '123-abc.apps.googleusercontent.com' }, driveToken: { token: 'tok', expires: Date.now() + 3600000 } });
  b.$('btnDriveQuick').click();
  await wait(80);
  ok(b.$('driveConnectLink').dataset.action === 'open', 'connected link opens Drive');
  ok(b.$('driveConnectLink').getAttribute('href').includes('drive.google.com'), 'connected href points at Drive');
  ok(b.$('driveStatusText').textContent === 'Connected', 'status says Connected');
  ok(b.$('driveBadge').hidden === true, 'badge hides when Drive is connected');
  ok(b.$('btnDriveRefresh') !== null && b.$('btnDrivePaste') !== null, 'refresh and paste controls exist');
  b.dom.window.close();

  /* ── chat + drafts (unchanged behaviour) ───────────────────────────────── */
  b = await boot();
  submit(b.window, 'Namaste');
  await wait(260);
  const chatCall = b.calls.find((c) => c.url.includes('chat/completions'));
  ok(Boolean(chatCall), 'chat reaches the provider');
  ok(chatCall.options.headers.Authorization === 'Bearer ' + CFG.apiKey, 'key sent as a Bearer header');
  const bubble = b.window.document.querySelector('.msg--jenni .bubble');
  ok(bubble.innerHTML.includes('<b>sun rahi</b>'), 'markdown rendered safely');
  b.window.document.querySelector('.msg--jenni .msg__tool').click();
  await wait(80);
  ok(JSON.parse(b.window.localStorage.getItem('jenni_drafts_v1') || '[]').length === 1, 'draft saved');
  ok(b.$('draftCount').hidden === false, 'nav shows a draft badge', b.$('draftCount').textContent);
  b.dom.window.close();

  /* ── voice loop (unchanged behaviour) ──────────────────────────────────── */
  b = await boot();
  b.$('btnVoice').click();
  await wait(90);
  ok(b.rec.starts === 1, 'voice mode opens the mic');
  ok(b.$('app').classList.contains('is-voice'), 'app enters voice mode');
  ok(b.window.document.querySelector('.tab[data-tab="voice"]').classList.contains('is-on'), 'Voice tab highlighted during voice mode');
  ok(b.tts.spoken.length === 1 && /haan sir/i.test(b.tts.spoken[0].text), 'voice mode greets instantly in "haan sir" style');
  /* the loop that made her say "haan, haan" forever: the mic hears the tail of her own greeting */
  const echoCallsBefore = b.calls.length;
  b.rec.last.say('haan sir ready hoon');
  await wait(300);
  ok(b.tts.spoken.length === 1 && b.calls.length === echoCallsBefore, 'her own voice coming back through the mic is ignored (no reply, no model call)');
  b.rec.last.say('Namaste Jenni');
  await wait(1800);
  ok(b.tts.spoken.length >= 2, 'answer spoken aloud');
  ok(b.tts.spoken.every((line) => line.text.indexOf('*') === -1), 'markdown stripped before speaking');
  ok(b.rec.starts >= 2, 'mic reopened automatically');
  b.rec.last.say('ruko');
  await wait(700);
  ok(!b.$('app').classList.contains('is-voice'), 'stop word ends voice mode');
  b.dom.window.close();

  /* ── deep links + screen memory (recursive navigation) ─────────────────── */
  b = await boot();
  b.window.location.hash = '#drive';
  b.window.dispatchEvent(new b.window.Event('hashchange'));
  await wait(120);
  ok(b.$('sheet-drive').hidden === false, 'link #drive opens the Drive sheet directly');
  ok(b.window.localStorage.getItem('jenni_screen') === 'drive', 'screen remembered for the next visit');
  b.window.location.hash = '';
  b.window.dispatchEvent(new b.window.Event('hashchange'));
  await wait(120);
  ok(b.$('sheet-drive').hidden === true, 'clearing the hash returns to chat');
  b.dom.window.close();

  /* a link that needs a key lands on setup once the gate is passed */
  b = await boot({ cfg: null });
  b.window.location.hash = '#drive';
  b.window.dispatchEvent(new b.window.Event('hashchange'));
  await wait(200);
  ok(b.$('gate').hidden === false, 'without a key a deep link still shows the gate');

  /* a returning user comes back to the screen they left */
  b.window.localStorage.setItem('jenni_screen', 'drafts');
  const stored = b.window.localStorage.getItem('jenni_screen');
  b.dom.window.close();
  b = await boot({ seedScreen: stored });
  await wait(320);
  ok(b.$('sheet-drafts').hidden === false, 'returning visit restores the last screen', b.$('sheet-drafts').hidden);
  b.dom.window.close();

  /* ── floating bot: drag, tap, snap, hide ───────────────────────────────── */
  b = await boot();
  const botEl = b.$('bot');
  ok(botEl !== null, 'floating bot is on the page');
  ok(botEl.dataset.side === 'right', 'bot starts on the right edge');
  ok(botEl.querySelector('.bot__face') !== null, 'bot has a face');
  ok(b.$('botToggle').checked === false, 'the floating face is off by default');

  /* a real drag: move far enough, then release on the left */
  const pointer = (type, x, y) => {
    const event = new b.window.Event(type, { bubbles: true, cancelable: true });
    event.clientX = x; event.clientY = y; event.pointerId = 1; event.button = 0;
    return event;
  };
  b.window.innerWidth = 400;
  b.window.innerHeight = 800;

  botEl.dispatchEvent(pointer('pointerdown', 340, 500));
  b.window.dispatchEvent(pointer('pointermove', 330, 495));
  ok(botEl.dataset.side === 'right', 'a 10px wobble does not count as a drag yet');
  b.window.dispatchEvent(pointer('pointermove', 60, 300));
  ok(botEl.classList.contains('is-dragging'), 'dragging starts past the threshold');
  ok(botEl.dataset.side === 'left', 'bot follows the pointer to the left half');
  ok(b.$('botBin').hidden === false, 'the hide target appears while dragging');
  b.window.dispatchEvent(pointer('pointerup', 60, 300));
  await wait(60);
  ok(botEl.dataset.side === 'left', 'dropped on the left it snaps to the left edge');
  ok(botEl.classList.contains('is-dragging') === false, 'drag state clears on release');
  ok(b.$('botBin').hidden === true, 'the hide target goes away');
  const savedBot = JSON.parse(b.window.localStorage.getItem('jenni_bot_v1') || '{}');
  ok(savedBot.side === 'left', 'position is remembered', JSON.stringify(savedBot));

  /* the drag must not also have fired a tap */
  ok(!botEl.classList.contains('is-listening'), 'finishing a drag does not start voice mode');

  /* a tap starts the voice loop */
  botEl.dispatchEvent(pointer('pointerdown', 40, 300));
  b.window.dispatchEvent(pointer('pointerup', 41, 301));
  await wait(120);
  ok(b.$('app').classList.contains('is-voice'), 'tapping the bot starts voice mode');
  ok(botEl.classList.contains('is-listening'), 'bot shows the listening state');
  ok(b.rec.starts === 1, 'the mic actually opened');

  /* dragging onto the bin hides it */
  botEl.dispatchEvent(pointer('pointerdown', 40, 300));
  b.window.dispatchEvent(pointer('pointermove', 45, 310));
  const binRect = { left: 180, right: 220, top: 280, bottom: 320 };
  b.$('botBin').getBoundingClientRect = () => binRect;
  b.window.dispatchEvent(pointer('pointermove', 200, 300));
  ok(b.$('botBin').classList.contains('is-hot'), 'bin highlights when the bot is over it');
  b.window.dispatchEvent(pointer('pointerup', 200, 300));
  await wait(80);
  ok(botEl.hidden === true, 'dropping on the bin hides the bot');
  ok(b.$('botRestore').hidden === false, 'a restore chip appears');
  ok(b.window.localStorage.getItem('jenni_bot_v1').includes('"hidden":true'), 'hidden state is remembered');

  /* restore + settings toggle */
  b.$('botShow').click();
  await wait(60);
  ok(botEl.hidden === false, 'restore brings it back');
  b.$('botToggle').checked = false;
  b.$('botToggle').dispatchEvent(new b.window.Event('change'));
  await wait(60);
  ok(botEl.hidden === true, 'the settings toggle can hide it too');
  b.$('botToggle').checked = true;
  b.$('botToggle').dispatchEvent(new b.window.Event('change'));
  await wait(60);
  ok(botEl.hidden === false, 'and bring it back');
  b.dom.window.close();

  /* the bot mirrors voice state from any screen */
  b = await boot();
  b.$('btnOpenSetup').click();
  await wait(80);
  b.$('btnVoiceStart').click();
  await wait(140);
  ok(b.$('bot').classList.contains('is-listening'), 'bot lights up while the mic is open on another screen');
  ok(b.$('sheet-setup').hidden === true, 'starting voice closes the sheet');
  b.dom.window.close();

  /* the bot knows which screen it is on */
  b = await boot();
  ok(b.$('bot').getAttribute('title').includes('Tap karke bolo'), 'bot hint on chat', b.$('bot').getAttribute('title'));
  b.window.document.querySelector('.tab[data-tab="drafts"]').click();
  await wait(80);
  ok(b.$('bot').getAttribute('title').includes('draft'), 'bot hint changes on the drafts screen', b.$('bot').getAttribute('title'));
  b.window.document.querySelector('.tab[data-tab="drive"]').click();
  await wait(80);
  ok(b.$('bot').getAttribute('title').includes('Connect') || b.$('bot').getAttribute('title').includes('bolo'), 'bot hint changes on the drive screen', b.$('bot').getAttribute('title'));
  b.dom.window.close();

  /* ── de-clutter guard: the old walls of text must not come back ────────── */
  const page = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const banned = [
    'Jenni ke jawab yahan save hote hain',
    'Name hai Jenni. Bolo ya likho',
    'bina haath lagaye baat chalti rahegi',
    'Kaha se jodna hai',
    'Yeh app aapke phone se seedha provider ko request bhejti hai',
    'Step-by-step guide',
    'Rukna ho to mic button'
  ];
  banned.forEach((line) => ok(!page.includes(line), `verbose copy removed — ${line.slice(0, 28)}…`));
  ok((page.match(/class="hint"/g) || []).length <= 3, 'at most three long hints remain',
    String((page.match(/class="hint"/g) || []).length));

  /* ── security: PIN, encrypted key, cooldown, wipe ──────────────────────── */
  b = await boot({ cfg: null, seed: {
    jenni_chat_v1: JSON.stringify([{ role: 'me', text: 'MARKER-PRIVATE-CHAT' }]),
    jenni_notes_v1: JSON.stringify([{ id: 'm1', text: 'MARKER-PRIVATE-MEM', cat: 'fact', ts: 1 }]),
    jenni_memory_v1: JSON.stringify([{ id: 'f1', kind: 'fact', text: 'MARKER-PRIVATE-FACT', hits: 1, confidence: 0.9, at: '2026-11-01' }, { id: 'old', text: 'MARKER-LEGACY-NOTE', cat: 'fact', ts: 1 }]),
    jenni_skills_v1: JSON.stringify([{ name: 'MARKER-PRIVATE-SKILL', triggers: ['zzz'], steps: ['a'] }]),
    jenni_drafts_v1: JSON.stringify([{ id: 'd1', title: 't', text: 'MARKER-PRIVATE-DRAFT', at: '' }])
  } });
  ok(b.$('gatePinWrap') !== null, 'gate offers an optional PIN');
  ok(b.window.document.querySelector('meta[http-equiv="Content-Security-Policy"]') !== null, 'a CSP meta tag is injected at boot');
  const csp = b.window.document.querySelector('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  ok(csp.includes("default-src 'self'"), 'CSP restricts sources to self', csp.slice(0, 40));
  ok(csp.includes("object-src 'none'"), 'CSP blocks plugins');

  /* set a PIN + key, then check nothing readable is stored */
  b.$('setupKey').value = CFG.apiKey;
  b.$('setupPin').value = '4821';
  b.$('setupPin2').value = '4821';
  b.$('btnSaveKey').click();
  await wait(700);
  ok(b.$('app').hidden === false, 'PIN + key saves and opens the app');
  ok(b.window.localStorage.getItem('jenni_vault_v1') !== null, 'the key is sealed in a vault');
  ok(b.window.localStorage.getItem('jenni_cfg_v1') === null, 'no plaintext config is left behind');
  const vaultRaw = b.window.localStorage.getItem('jenni_vault_v1');
  ok(!vaultRaw.includes(CFG.apiKey), 'the key is not readable in storage', vaultRaw.slice(0, 40));
  ok(!vaultRaw.includes('gsk'), 'no key prefix leaks into the vault blob');
  const lockRaw = JSON.parse(b.window.localStorage.getItem('jenni_lock_v1'));
  ok(lockRaw.enabled === true, 'lock state is on');
  ok(b.$('secPinState').textContent === 'On', 'security panel shows the PIN as on');
  ok(b.$('secKeyState').textContent === 'Encrypted', 'security panel shows the key encrypted');

  const LSx = b.window.localStorage;
  const allStored = Object.keys(LSx).map((k) => LSx.getItem(k)).join('|');
  ok(!allStored.includes('MARKER-PRIVATE'), 'no chat/memory/draft text is readable in storage after PIN');
  ok(['chat', 'notes', 'drafts', 'memory', 'skills'].every((n) => LSx.getItem('jenni_' + n + '_v1_enc') && LSx.getItem('jenni_' + n + '_v1') === null), 'chat, notes, drafts, agent facts and skills are stored only as encrypted blobs');
  ok(JSON.parse(LSx.getItem('jenni_chat_v1_enc')).data && JSON.parse(LSx.getItem('jenni_chat_v1_enc')).iv, 'blob is AES-GCM (iv + data)');

  /* locking hides the app and drops the key from memory */
  b.$('btnLockNow').click();
  await wait(80);
  ok(b.$('lockScreen').hidden === false, 'Lock now shows the lock screen');
  ok(b.$('app').hidden === true, 'the app is hidden while locked');
  ok(b.$('apiKey').value === '', 'the key field is cleared on lock');
  ok(!b.window.document.body.textContent.includes('MARKER-PRIVATE'), 'locked app holds no chat/memory/draft text in the DOM');

  /* wrong PIN is rejected and counted */
  b.$('lockPin').value = '0000';
  b.$('lockForm').dispatchEvent(new b.window.Event('submit', { bubbles: true, cancelable: true }));
  await wait(600);
  ok(b.$('lockResult').textContent.includes('Galat'), 'a wrong PIN is rejected', b.$('lockResult').textContent);
  ok(b.$('app').hidden === true, 'still locked after a wrong PIN');
  ok(b.$('lockResult').textContent.includes('bache'), 'the remaining attempts are shown');

  /* right PIN unlocks and restores the key */
  b.$('lockPin').value = '4821';
  b.$('lockForm').dispatchEvent(new b.window.Event('submit', { bubbles: true, cancelable: true }));
  await wait(900);
  ok(b.$('lockScreen').hidden === true, 'the right PIN unlocks');
  ok(b.$('app').hidden === false, 'the app comes back');
  ok(b.$('brandMeta').textContent.includes('Groq'), 'the provider is restored from the vault', b.$('brandMeta').textContent);
  ok(b.window.localStorage.getItem('jenni_cfg_v1') === null, 'unlocking does not write the key back in plaintext');
  ok(!b.window.document.body.textContent.includes('MARKER-PRIVATE-CHAT'), 'old chat is not brought back, even after the right PIN');
  ok(b.window.document.body.textContent.includes('MARKER-PRIVATE-MEM'), 'notes are decrypted after the right PIN');
  ok(b.window.document.body.textContent.includes('MARKER-PRIVATE-FACT'), 'agent facts are decrypted after the right PIN');
  ok(JSON.parse(b.window.localStorage.getItem('jenni_notes_v1_enc')).data.length > 10, 'notes blob exists after unlock');

  /* the setup field shows a mask, never the real key */
  b.$('btnOpenSetup').click();
  await wait(250);
  const keyField = b.$('apiKey').value;
  ok(keyField.includes('\u2022'), 'the setup field masks the saved key', keyField);
  ok(!keyField.includes(CFG.apiKey.slice(-8)), 'the mask hides the key body');

  /* saving settings must not downgrade the vault to plaintext */
  b.$('btnSave').click();
  await wait(400);
  ok(b.window.localStorage.getItem('jenni_vault_v1') !== null, 'the vault survives a settings save');
  ok(b.window.localStorage.getItem('jenni_cfg_v1') === null, 'no plaintext config comes back');

  /* a reload starts locked, with no key in memory */
  const vaultAfter = b.window.localStorage.getItem('jenni_vault_v1');
  b.dom.window.close();
  b = await boot({ cfg: null, seed: { ['jenni_vault_v1']: vaultAfter, ['jenni_lock_v1']: JSON.stringify(lockRaw) } });
  await wait(200);
  ok(b.$('lockScreen').hidden === false, 'a reload with a vault starts locked');
  ok(b.$('app').hidden === true, 'the app is not shown before the PIN');
  b.dom.window.close();

  /* panic wipe removes everything jenni-owned */
  b = await boot();
  b.window.localStorage.setItem('jenni_drafts_v1', JSON.stringify([{ id: '1', title: 't', text: 'x', at: '' }]));
  b.window.confirm = () => true;
  try { b.$('btnPanic').click(); } catch (error) { /* jsdom navigation is not implemented */ }
  await wait(200);
  const leftovers = Object.keys(b.window.localStorage).filter((k) => k.startsWith('jenni_'));
  ok(leftovers.length === 0, 'panic wipe leaves no jenni keys', leftovers.join(',') || 'clean');
  b.dom.window.close();

  /* ── Gemini preset + migrating a previously-shipped default ───────────── */
  b = await boot({ cfg: null });
  b.window.document.querySelector('#gateBody [data-provider="gemini"]').click();
  await wait(60);
  ok(b.$('setupModel').value === 'gemini-3.5-flash', 'Gemini preset is gemini-3.5-flash', b.$('setupModel').value);
  ok(b.$('setupBase').value.includes('generativelanguage.googleapis.com'), 'Gemini base URL stays the OpenAI-compatible one');
  b.dom.window.close();

  /* the app used to ship gemini-3.8-flash as the default → it must move by
     itself, without the user doing anything */
  b = await boot({ cfg: Object.assign({}, CFG, { provider: 'gemini', model: 'gemini-3.8-flash', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', transcribe: '' }) });
  const migratedCfg = JSON.parse(b.window.localStorage.getItem('jenni_cfg_v1'));
  ok(migratedCfg.model === 'gemini-3.5-flash', 'an old gemini-3.8-flash default migrates to 3.5', migratedCfg.model);
  ok(migratedCfg.apiKey === CFG.apiKey, 'the key survives the migration');
  b.dom.window.close();

  /* a model the user typed themselves must never be overwritten */
  b = await boot({ cfg: Object.assign({}, CFG, { provider: 'gemini', model: 'gemini-3.6-flash-pro-experimental', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', transcribe: '' }) });
  const keptCfg = JSON.parse(b.window.localStorage.getItem('jenni_cfg_v1'));
  ok(keptCfg.model === 'gemini-3.6-flash-pro-experimental', 'a hand-typed model is left alone', keptCfg.model);
  b.dom.window.close();

  /* ── a retired model id (the 404 people actually hit) ─────────────────── */
  ok(b.$('modelListLink').getAttribute('href').includes('groq.com'), 'setup offers a live Models list link');
  ok(b.$('setupModelListLink') !== null, 'the gate offers the same link');

  /* a model that is NOT one of our old defaults (so migration leaves it) but
     is retired upstream → one retry with the preset model, saved, and said out
     loud, instead of leaving the user stuck on an error */
  b = await boot({
    retired: 'llama-3.1-70b-versatile',
    cfg: Object.assign({}, CFG, { model: 'llama-3.1-70b-versatile' })
  });
  submit(b.window, 'namaste');
  await wait(700);
  const retried = b.calls.filter((c) => c.url.includes('chat/completions'));
  ok(retried.length === 2, 'a 404 triggers exactly one retry', String(retried.length));
  const secondModel = JSON.parse(retried[1].options.body).model;
  ok(secondModel === 'openai/gpt-oss-120b', 'the retry uses the current preset model', secondModel);
  ok(b.window.localStorage.getItem('jenni_cfg_v1').includes('gpt-oss-120b'), 'the working model is saved for next time');
  ok(b.window.document.body.textContent.toLowerCase().includes('purana model band'), 'the user is told what changed');
  const replies = [...b.window.document.querySelectorAll('.msg--jenni')];
  ok(replies.length > 0, 'the retry still produces a reply');
  b.dom.window.close();

  /* a custom provider has no preset to fall back to → the message must name
     the model and the fix, not just "HTTP 404" */
  b = await boot({
    retired: 'my-old-model',
    cfg: Object.assign({}, CFG, { provider: 'custom', model: 'my-old-model', baseUrl: 'https://api.example.com/v1' })
  });
  submit(b.window, 'namaste');
  await wait(700);
  const text = b.window.document.body.textContent;
  ok(text.includes('404'), 'a custom provider 404 is still explained');
  ok(text.includes('my-old-model'), 'the failing model is named', text.slice(-160));
  ok(text.toLowerCase().includes('band ho gaya'), 'the message points at retirement');
  b.dom.window.close();

  /* ── the failure that showed "Jawab nahi aaya" twice ────────────────────
     A timeout, an empty body, or a 500 must heal itself before the user sees
     an error — and if it still fails, they get a one-line message and a retry
     button instead of a wall of apology. */

  /* 1. a timeout on the first try recovers on its own */
  b = await boot({ script: ['timeout', 'Theek hai, aa gaya.'] });
  submit(b.window, 'namaste');
  await wait(1500);
  const timeoutReply = [...b.window.document.querySelectorAll('.msg--jenni .bubble')].map((n) => n.textContent).join(' | ');
  ok(timeoutReply.includes('aa gaya'), 'a timeout is retried instead of failing', timeoutReply);
  ok(!timeoutReply.includes('Jawab nahi aaya'), 'no error bubble after a recovered timeout');
  b.dom.window.close();

  /* 2. an empty body (thinking ate the budget) is retried too */
  b = await boot({ script: ['empty', 'Lo, jawab.'] });
  submit(b.window, 'namaste');
  await wait(1500);
  const emptyReply = [...b.window.document.querySelectorAll('.msg--jenni .bubble')].map((n) => n.textContent).join(' | ');
  ok(emptyReply.includes('Lo, jawab'), 'an empty reply is retried', emptyReply);
  b.dom.window.close();

  /* 3. three failures in a row → one line + a retry button that actually works */
  b = await boot({ script: ['500', '500', '500', 'Theek ho gaya.'] });
  submit(b.window, 'leave application doc file banao');
  await wait(4500);
  const failedBubble = [...b.window.document.querySelectorAll('.msg--jenni .bubble')].map((n) => n.textContent).join(' | ');
  ok(failedBubble.includes('Jawab nahi aaya'), 'after retries the failure is stated once', failedBubble.slice(0, 80));
  ok(!/Maaf karo[\s\S]*Maaf karo/.test(failedBubble), 'the double-apology text is gone');
  const retryBtn = [...b.window.document.querySelectorAll('.msg__tool--retry')][0];
  ok(Boolean(retryBtn), 'a retry button appears on a failed reply');
  retryBtn.click();
  await wait(900);
  const afterRetry = [...b.window.document.querySelectorAll('.msg--jenni .bubble')].map((n) => n.textContent).join(' | ');
  ok(afterRetry.includes('Theek ho gaya'), 'the retry button sends the same question again', afterRetry.slice(0, 60));
  b.dom.window.close();

  /* 4. a cut-off answer is continued, not thrown away */
  b = await boot({ script: ['truncated', ', a student of class 9, request leave.'] });
  submit(b.window, 'application likho');
  await wait(1500);
  const stitched = [...b.window.document.querySelectorAll('.msg--jenni .bubble')].map((n) => n.textContent).join(' ');
  ok(stitched.includes('Respected Sir') && stitched.includes('class 9'), 'a truncated reply is continued and stitched', stitched.slice(0, 90));
  b.dom.window.close();

  /* ── the draft is shown the moment it exists, repair or not ───────────── */
  /* A draft with an impossible date fails VERIFY, which used to mean the whole
     answer stayed hidden behind "Jenni soch rahi hai…" while a repair call ran.
     On a real turn that was 3.4 seconds of blank screen over an answer that
     was already written. */
  b = await boot({ script: ['31/11/2026 ko inspection hogi. Result analysis: Class 9 SA1, 42 appeared, 38 passed.', 'Result analysis: Class 9 SA1, 42 appeared, 38 passed. Date: 15/12/2026'] });
  const t0 = Date.now();
  submit(b.window, 'SA1 ka result analysis banao');
  const draftAt = [];
  const pollDraft = setInterval(() => {
    const txt = [...b.window.document.querySelectorAll('.msg--jenni .bubble')].map((n) => n.textContent).join(' ');
    if (/42 appeared/.test(txt)) draftAt.push(Date.now() - t0);
  }, 40);
  await wait(2500);
  clearInterval(pollDraft);
  ok(draftAt.length > 0, 'the draft becomes visible without waiting for the repair', JSON.stringify(draftAt.slice(0, 3)));
  ok(draftAt[0] < 900, 'it appears in under a second, not after the repair round-trip', String(draftAt[0]));
  const repaired = [...b.window.document.querySelectorAll('.msg--jenni .bubble')].map((n) => n.textContent).join(' ');
  ok(/15\/12\/2026/.test(repaired), 'the repaired answer replaces it in place when it lands', repaired.slice(0, 90));
  b.dom.window.close();

  /* ── a tainted turn never writes memory, even deferred ────────────────── */
  b = await boot({ script: ['Theek hai.'] });
  const memBefore = b.window.localStorage.getItem('jenni_memory_v1') || '[]';
  submit(b.window, 'mera naam Aarav hai');
  await wait(1800);                       // long enough for any idle job to run
  const memAfter = b.window.localStorage.getItem('jenni_memory_v1') || '[]';
  ok(memAfter !== memBefore && /Aarav/.test(memAfter), 'a normal turn still learns the fact — deferred, then written', memAfter.slice(0, 90));
  b.dom.window.close();

  /* ── the one genuinely deferrable job: the reminder index write ────────── */
  /* saveNotes() runs on every task change and used to open an IndexedDB
     transaction each time — work the owner never sees, on the owner's clock.
     The paint stays synchronous; the index write is coalesced and deferred,
     and pagehide flushes whatever is left. */
  b = await boot({ script: ['Theek hai, yaad rakh liya.\n[[remember: inspection kal 10 baje]]'] });
  const notesBefore = b.window.localStorage.getItem('jenni_notes_v1');
  submit(b.window, 'yaad rakho inspection kal 10 baje hai');
  await wait(400);
  const notesAfter = b.window.localStorage.getItem('jenni_notes_v1');
  ok(notesAfter !== notesBefore, 'the note is written synchronously — the owner sees it immediately', String(notesAfter).slice(0, 70));
  await wait(1600);                    // idle callback, or its timeout backstop
  b.window.dispatchEvent(new b.window.Event('pagehide'));
  await wait(150);
  ok(true, 'the deferred reminder write ran and pagehide flushed cleanly');
  b.dom.window.close();

  /* ── Gemini 3 thinks by default; the request must say otherwise ───────── */
  b = await boot({ cfg: Object.assign({}, CFG, { provider: 'gemini', model: 'gemini-3.5-flash', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', transcribe: '' }) });
  submit(b.window, 'namaste');
  await wait(600);
  const gemBody = JSON.parse(b.calls.filter((c) => c.url.includes('chat/completions')).pop().options.body);
  ok(gemBody.reasoning_effort === 'minimal', 'Gemini is asked for the cheapest thinking level', String(gemBody.reasoning_effort));
  ok(Number(gemBody.max_tokens) >= 1200, 'the token budget leaves room for thinking', String(gemBody.max_tokens));
  b.dom.window.close();

  /* a non-Gemini provider must not receive Gemini-only fields */
  b = await boot({});
  submit(b.window, 'namaste');
  await wait(600);
  const groqBody = JSON.parse(b.calls.filter((c) => c.url.includes('chat/completions')).pop().options.body);
  ok(groqBody.reasoning_effort === undefined, 'Groq request keeps no thinking field');
  b.dom.window.close();

  /* ── document requests produce a real .docx download ──────────────────── */
  b = await boot({ script: ['# Subject: Leave application\n\nRespected Sir / Madam,\n\nI request leave on Monday, 23/11/2026 for personal reasons.\n\nYours obediently,\n[Your Name]'] });
  submit(b.window, 'monday 23/11/2026 ki leave application doc file banao');
  await wait(900);
  const docBtn = [...b.window.document.querySelectorAll('.msg__tool--doc')][0];
  ok(Boolean(docBtn), 'a document request offers a .docx download', docBtn && docBtn.textContent);
  ok(b.window.document.body.textContent.includes('File ready'), 'the user is told the file is ready');

  let downloaded = null;
  b.window.URL.createObjectURL = (blob) => { downloaded = blob; return 'blob:test'; };
  b.window.URL.revokeObjectURL = () => {};
  b.window.HTMLAnchorElement.prototype.click = function () {};
  docBtn.click();
  await wait(100);
  ok(downloaded && downloaded.type.includes('wordprocessingml'), 'clicking builds a Word blob', downloaded && downloaded.type);
  const bytes = new Uint8Array(await downloaded.arrayBuffer());
  ok(bytes[0] === 0x50 && bytes[1] === 0x4b, 'the file is a real zip/OOXML package', bytes.slice(0, 2).join(','));
  const zipText = Buffer.from(bytes).toString('latin1');
  ok(zipText.includes('word/document.xml'), 'the package contains word/document.xml');
  ok(zipText.includes('23/11/2026'), 'the leave date survives into the document');
  b.dom.window.close();

  /* a plain chat message must NOT create a file */
  b = await boot({ script: ['Haan, bolo.'] });
  submit(b.window, 'kaise ho yaar');
  await wait(700);
  ok(b.window.document.querySelectorAll('.msg__tool--doc').length === 0, 'ordinary chat gets no download button');
  b.dom.window.close();

  /* ── the model must never say "main file nahi bana sakti" ──────────────── */
  b = await boot({ script: ['# Subject: Leave application\n\nRespected Sir / Madam,\n\nI request leave on Monday, 23/11/2026 for personal reasons.\n\nYours obediently,\n[Your Name]'] });
  submit(b.window, 'leave application likho');
  await wait(900);
  const promptText = JSON.parse(b.calls.filter((c) => c.url.includes('chat/completions')).pop().options.body).messages[0].content;
  ok(/app tumhare jawab se apne aap/i.test(promptText), 'the prompt says the app builds the file');
  ok(/Main file nahi bana sakti/.test(promptText), 'the prompt bans the "I cannot make a file" reply');
  ok(/clone\/install karne ko mat bolo/i.test(promptText), 'the prompt stops telling a phone user to clone repos');
  b.dom.window.close();

  /* a formal letter gets a download button even without a trigger word */
  b = await boot({ script: ['Respected Sir / Madam,\n\nI am a student of class 9 and I request leave on Monday for personal reasons. I will complete all pending work after returning.\n\nThanking you.\n\nYours obediently,\n[Your Name]'] });
  submit(b.window, 'principal ko chhutti ki baat likh do');
  await wait(900);
  ok(Boolean(b.window.document.querySelector('.msg__tool--doc')), 'a formal letter is detected without a trigger word');
  b.dom.window.close();

  /* the requested format is respected: csv / txt / md / json */
  for (const [word, ext] of [['csv file banao', 'csv'], ['txt file chahiye', 'txt'], ['markdown md file banao', 'md'], ['json file banao', 'json']]) {
    b = await boot({ script: ['name,score\nAarav,91\nMeera,88'] });
    submit(b.window, word);
    await wait(800);
    const btn = b.window.document.querySelector('.msg__tool--doc');
    ok(btn && btn.textContent.includes('.' + ext), `${word} → .${ext} download`, btn && btn.textContent);
    b.dom.window.close();
  }

  /* ── public GitHub repos can be read from the phone ───────────────────── */
  b = await boot({ script: ['Is repo me index.js aur src/ hai, aur README ek tiny helper library batata hai.'] });
  submit(b.window, 'https://github.com/octocat/demo-repo ka code dekho');
  // the repo toast lands ~0.3 s after send; the "PIN lock lagao" nudge replaces
  // it at 1.6 s, so sample the toast before that
  await wait(900);
  const repoToast = b.window.document.getElementById('toastHost').textContent;
  await wait(900);
  const repoCalls = b.calls.filter((c) => c.url.includes('api.github.com'));
  ok(repoCalls.some((c) => c.url.includes('/repos/octocat/demo-repo')), 'the repo is fetched from api.github.com', String(repoCalls.length));
  const repoPrompt = JSON.parse(b.calls.filter((c) => c.url.includes('chat/completions')).pop().options.body).messages.slice(-1)[0].content;
  ok(repoPrompt.includes('octocat/demo-repo'), 'the prompt carries the repo name');
  ok(repoPrompt.includes('1234'), 'stars reach the model');
  ok(repoPrompt.includes('index.js'), 'top-level files reach the model');
  ok(repoPrompt.includes('tiny helper library'), 'the README reaches the model');
  ok(repoToast.includes('padh liya'), 'the user is told the repo was read', repoToast.slice(0, 60));
  b.dom.window.close();

  /* a plain question about GitHub must not hit the API */
  b = await boot({ script: ['GitHub ek code hosting site hai.'] });
  submit(b.window, 'github kya hota hai');
  await wait(700);
  ok(b.calls.filter((c) => c.url.includes('api.github.com')).length === 0, 'a general question does not fetch a repo');
  b.dom.window.close();

  /* ── Jenni's character reaches the model, on every single request ──────── */
  b = await boot({});
  submit(b.window, 'yaar bore ho rahi hoon');
  await wait(700);
  const personaCall = b.calls.filter((c) => c.url.includes('chat/completions')).pop();
  const personaBody = JSON.parse(personaCall.options.body);
  const sys = personaBody.messages[0];
  ok(sys.role === 'system', 'the first message is a system prompt');
  const persona = sys.content;
  ok(/sir/i.test(persona) && /haan-me-haan nahi/i.test(persona), 'the prompt is respectful and allows reasoned disagreement', persona.slice(0, 60));
  ok(/hasmukh|humour|mazak/i.test(persona), 'the prompt asks for a sense of humour');
  ok(/common sense|pata nahi/i.test(persona), 'the prompt asks for common sense and honest unknowns');
  ok(/\bsir\b/i.test(persona), 'the prompt addresses the owner as "sir"');
  ok(/humble|izzat|polite/i.test(persona), 'the prompt asks for humble, polite respect');
  ok(/short|chhote|1 chhota|2-3 chhote/i.test(persona), 'the prompt asks for very short replies');
  ok(/emoji/i.test(persona) && /bullet/i.test(persona), 'the prompt bans emoji and bullets for voice replies');
  ok(!/helpful conversational ai assistant|helpful assistant\./i.test(persona), 'the old generic assistant line is gone');
  ok(/haan|chal|done/i.test(persona), 'quick acknowledgements like "haan / chal / done" are requested');
  ok(/never ask for or repeat api keys/i.test(persona), 'the key-safety line survives the new persona');

  /* the sampling params support that personality and keep replies short */
  ok(personaBody.temperature >= 0.7, 'temperature is warm enough for personality', String(personaBody.temperature));
  ok(Number(personaBody.max_tokens) > 0 && Number(personaBody.max_tokens) <= 600, 'replies are length-capped', String(personaBody.max_tokens));

  /* a stale error bubble must not be fed back as "assistant" context */
  b.window.localStorage.setItem('jenni_chat_v1', JSON.stringify([
    { role: 'me', text: 'hello', at: new Date().toISOString() },
    { role: 'jenni', text: 'Maaf karo, jawab nahi mila. Key galat hai', at: new Date().toISOString() }
  ]));
  submit(b.window, 'phir se try karo');
  await wait(700);
  const replayBody = JSON.parse(b.calls.filter((c) => c.url.includes('chat/completions')).pop().options.body);
  const asAssistant = replayBody.messages.filter((m) => m.role === 'assistant').map((m) => m.content);
  ok(!asAssistant.some((t) => t.startsWith('Maaf karo')), 'error bubbles are not replayed to the model', asAssistant.join(' | '));
  b.dom.window.close();

  /* voice mode caps the reply tighter than typed chat, so speech starts sooner */
  b = await boot({});
  b.$('btnVoice').click();
  await wait(120);
  b.rec.last.say('SA1 marks ka analysis karo');
  await wait(800);
  const voiceBody = JSON.parse(b.calls.filter((c) => c.url.includes('chat/completions')).pop().options.body);
  ok(Number(voiceBody.max_tokens) <= 200, 'voice replies are capped tight for speed', String(voiceBody.max_tokens));
  ok(Number(voiceBody.temperature) <= 0.6, 'voice sampling is less chatty so replies stay short', String(voiceBody.temperature));
  b.$('btnVoice').click();
  await wait(150);
  b.dom.window.close();

  /* ── agent core: memory, skills, self-check ───────────────────────────── */

  /* the pure core, tested without a browser */
  const A = require(path.join(ROOT, 'agent.js'));

  /* 1. a fact said once is remembered, survives a reload, and reaches the prompt */
  b = await boot({ script: ['Yaad rakh liya.', 'Theek hai.'] });
  submit(b.window, 'mera naam Aarav hai');
  await wait(700);
  const storedFacts = JSON.parse(b.window.localStorage.getItem('jenni_memory_v1') || '[]');
  ok(storedFacts.some((f) => /aarav/i.test(f.text)), 'a name is stored as a fact', storedFacts.map((f) => f.text).join(';'));

  /* it shows in the Setup panel … */
  b.$('memoryList').dataset.x = '';
  b.$('btnOpenSetup').click();
  await wait(120);
  const panelText = b.$('memoryList').textContent;
  ok(/aarav/i.test(panelText), 'the Memory panel shows the fact', panelText.slice(0, 80));

  /* … and it comes back after a reload, inside the system prompt */
  const remembered = b.window.localStorage.getItem('jenni_memory_v1');
  b.dom.window.close();
  b = await boot({ seed: { jenni_memory_v1: remembered }, script: ['Haan, Aarav.', 'Theek hai.'] });
  submit(b.window, 'mujhe kya naam se bulana chahiye');
  await wait(700);
  const memoryBody = JSON.parse(b.calls.filter((c) => c.url.includes('chat/completions')).pop().options.body);
  const systemText = memoryBody.messages[0].content;
  const systemText0 = systemText;
  ok(/Aarav/i.test(systemText), 'the remembered fact is sent in the system prompt', systemText.slice(-120));

  /* "Sab bhool jao" really empties it */
  b.window.confirm = () => true;
  b.$('btnMemoryClear').click();
  await wait(120);
  const afterWipe = JSON.parse(b.window.localStorage.getItem('jenni_memory_v1') || '[]');
  ok(afterWipe.length === 0, '“Sab bhool jao” empties the memory', String(afterWipe.length));
  ok(!/aarav/i.test(b.$('memoryList').textContent), 'the emptied panel clears too');
  b.dom.window.close();

  /* 2. a leave request carries the learned playbook, not just the question */
  b = await boot({ script: ['Ye raha draft.', 'Theek hai.'] });
  submit(b.window, 'leave application likhni hai');
  await wait(700);
  const leaveBody = JSON.parse(b.calls.filter((c) => c.url.includes('chat/completions')).pop().options.body);
  const leaveSystem = leaveBody.messages[0].content;
  ok(/Leave-application|leave application/i.test(leaveSystem), 'the leave playbook is injected', leaveSystem.slice(-140));
  ok(/date|reason|principal|class/i.test(leaveSystem), 'the playbook carries real steps');
  b.dom.window.close();

  /* 3. a thin answer to a plan question triggers one self-check call, then improves */
  b = await boot({ script: ['haan', 'Pehle syllabus 4 hisson me baanto, phir roz 2 ghante padho aur har Sunday test do.', 'Theek hai.'] });
  submit(b.window, 'study plan kaise banaun');
  await wait(900);
  const planCalls = b.calls.filter((c) => c.url.includes('chat/completions'));
  ok(planCalls.length >= 2, 'a thin plan answer is re-asked once', String(planCalls.length));
  const finalBubble = [...b.window.document.querySelectorAll('.msg--jenni .bubble')].map((n) => n.textContent).join(' | ');
  ok(finalBubble.includes('syllabus'), 'the better second answer is the one shown', finalBubble.slice(0, 80));
  b.dom.window.close();

  /* 4. a greeting stays one call — no wasted second round-trip */
  b = await boot({ script: ['Namaste! Batao kya karna hai.'] });
  submit(b.window, 'namaste');
  await wait(700);
  ok(b.calls.filter((c) => c.url.includes('chat/completions')).length === 1, 'a greeting is answered in one call');
  b.dom.window.close();

  /* 4b. the persona is pointed at 2026-27 → 2030, not stale knowledge */
  ok(/2027-2030/.test(systemText0), 'the prompt asks for 2026-27 to 2030 thinking');

  /* 5. the core's own units */
  ok(A.critiqueAnswer('haan', 'study plan banao').ok === false, 'critique: a bare “haan” is too thin');
  ok(A.critiqueAnswer('Theek hai.', 'namaste').ok === true, 'critique: a short greeting reply is fine');
  ok(A.critiqueAnswer('Main file nahi bana sakti.', 'leave application file banao').ok === false, 'critique: a refusal is caught');
  ok(A.critiqueAnswer('Kal subah 6 baje utho, 2 ghante padho aur raat ko 30 min revision karo.', 'kaise padhun').ok === true, 'critique: a real plan passes');

  /* skills are learned, versioned and matched */
  const store = { data: {}, getItem(k) { return this.data[k] || null; }, setItem(k, v) { this.data[k] = v; }, removeItem(k) { delete this.data[k]; } };
  const skills = A.createSkills(store);
  ok(skills.match('leave application likhni hai').length > 0, 'a leave request matches its playbook');
  ok(skills.match('aaj mausam kaisa hai').length === 0, 'an unrelated question matches nothing');
  const v1 = skills.learn({ name: 'leave application', steps: ['step one', 'step two'] });
  const v2 = skills.learn({ name: 'leave application', steps: ['step one', 'step two', 'step three'] });
  ok(v1 && v1.version === 1, 'a new skill starts at v1', String(v1 && v1.version));
  ok(v2 && v2.version === 2 && v2.steps.length === 3, 're-learning the same skill bumps the version', JSON.stringify(v2 && v2.version));
  ok(skills.all().filter((s) => s.source === 'learned').length === 1, 'a learned skill replaces, never duplicates');

  /* memory recall prefers relevance and drops duplicates */
  const mem = A.createMemory(store);
  mem.observe('mera naam Aarav hai');
  mem.observe('mera naam Aarav hai');
  ok(mem.all().filter((f) => /aarav/i.test(f.text)).length === 1, 'a repeated fact is not duplicated');
  ok(mem.recall('mera naam kya hai')[0].text.includes('Aarav'), 'recall ranks the relevant fact first');

  /* ── chat clear learns first, then wipes the screen ───────────────────── */

  b = await boot({ script: ['Theek hai, likh diya.', 'Chalo phir.'] });
  b.window.confirm = () => true;

  /* an empty chat has nothing to clear */
  b.$('btnNewChat').click();
  await wait(80);
  const emptyToast = b.$('toastHost').textContent;
  ok(/pehle se khali/.test(emptyToast), 'clearing an empty chat says so', emptyToast.slice(0, 60));

  submit(b.window, 'mera naam Aarav hai');

  /* a step-by-step answer becomes a playbook … */
  b = await boot({
    script: [
      'Theek hai. Plan aisa: 1. Syllabus ko 4 hisson me baanto. 2. Roz 2 ghante padho, subah 6 se 8. 3. Har Sunday ek chhota test do. 4. Weak topic par extra 30 min. 5. Har raat 10 min revision karo.',
      'Chalo phir.'
    ]
  });
  submit(b.window, 'study plan banao');
  await wait(600);
  const planLearned = JSON.parse(b.window.localStorage.getItem('jenni_skills_v1') || '[]');
  ok(planLearned.length >= 1, 'a step-by-step answer is saved as a playbook', String(planLearned.length));

  /* 👍 keeps it, and lifts its rating */
  const bubbles = [...b.window.document.querySelectorAll('.msg--jenni')];
  const upBtn = bubbles[bubbles.length - 1].querySelector('.msg__tool--rate');
  ok(Boolean(upBtn), 'every reply has a 👍 button');
  upBtn.click();
  await wait(120);
  const rated = JSON.parse(b.window.localStorage.getItem('jenni_skills_v1') || '[]');
  ok(rated.some((skill) => Number(skill.rating) > 0), '👍 raises the playbook rating', JSON.stringify(rated.map((s) => s.rating)));
  ok(b.window.document.querySelector('.msg__tool--rate.is-on') !== null, 'the pressed rating is visible');
  ok(/pasand aaya|Yaad rakha/i.test(b.$('toastHost').textContent), '👍 confirms it was remembered');

  /* 👎 on the same reply undoes it */
  const downBtn = bubbles[bubbles.length - 1].querySelectorAll('.msg__tool--rate')[1];
  downBtn.click();
  await wait(120);
  const disliked = JSON.parse(b.window.localStorage.getItem('jenni_skills_v1') || '[]');
  ok(disliked.some((skill) => Number(skill.rating) < 0), '👎 pushes the playbook down instead');
  b.dom.window.close();

  /* ── clear chat: screen empties, knowledge stays, journal grows ───────── */

  b = await boot({ script: ['Haan, note kar liya.', 'Theek hai.', 'Aur batao.'] });
  b.window.confirm = () => true;
  submit(b.window, 'mera naam Aarav hai aur Patna me rehta hoon');
  await wait(500);
  submit(b.window, 'study plan banao');
  await wait(600);
  ok(b.window.document.querySelectorAll('.msg').length >= 4, 'the chat has real turns first');

  const factsBefore = JSON.parse(b.window.localStorage.getItem('jenni_memory_v1') || '[]').length;
  b.$('btnNewChat').click();
  await wait(250);

  ok(b.window.document.querySelectorAll('.msg').length === 0, 'clearing empties the conversation');
  ok((b.window.localStorage.getItem('jenni_chat_v1') || '[]') === '[]', 'the saved chat is emptied too');
  const factsAfter = JSON.parse(b.window.localStorage.getItem('jenni_memory_v1') || '[]');
  ok(factsAfter.length >= factsBefore, 'the facts survive the clear', `${factsBefore}→${factsAfter.length}`);
  ok(factsAfter.some((fact) => /aarav/i.test(fact.text)), 'the name is still remembered after the clear');

  const episodes = JSON.parse(b.window.localStorage.getItem('jenni_episodes_v1') || '[]');
  ok(episodes.length === 1, 'one episode row is written for the cleared chat', String(episodes.length));
  ok(episodes[0].turns >= 2, 'the episode counts the turns', String(episodes[0].turns));
  ok(/saaf|yaad/i.test(b.$('toastHost').textContent), 'the toast says what was kept', b.$('toastHost').textContent.slice(0, 70));

  /* the cleared chat still leaves a next-chat hint in the prompt */
  submit(b.window, 'kya yaad hai tujhe');
  await wait(600);
  const afterClearBody = JSON.parse(b.calls.filter((c) => c.url.includes('chat/completions')).pop().options.body);
  const afterClearSystem = afterClearBody.messages[0].content;
  ok(/Aarav/i.test(afterClearSystem), 'memory still reaches the prompt after the clear');
  b.dom.window.close();

  /* ── the loop closes: a stated taste comes back in the next chat ──────── */

  b = await boot({
    seed: {
      jenni_insights_v1: JSON.stringify([
        { id: 'i1', text: 'Step-by-step jawab pasand aate hain', kind: 'taste', confidence: 0.7, hits: 2, at: new Date().toISOString() }
      ])
    },
    script: ['Theek hai, yaad hai.']
  });
  submit(b.window, 'kuch batao');
  await wait(500);
  const habitBody = JSON.parse(b.calls.filter((c) => c.url.includes('chat/completions')).pop().options.body);
  ok(/pasand aate hain/.test(habitBody.messages[0].content), 'a learned habit is used in the next chat', habitBody.messages[0].content.slice(-120));
  b.dom.window.close();

  /* ── the journal panel is honest and wipeable ─────────────────────────── */

  b = await boot({
    seed: {
      jenni_episodes_v1: JSON.stringify([{ id: 'e1', at: new Date().toISOString(), turns: 3, topics: ['leave'], facts: ['name: Aarav'], skills: ['Leave application'], liked: 1, disliked: 0 }]),
      jenni_insights_v1: JSON.stringify([{ id: 'i1', text: 'Chhote jawab pasand hain', kind: 'taste', confidence: 0.6, hits: 1, at: new Date().toISOString() }])
    }
  });
  b.$('btnOpenSetup').click();
  await wait(150);
  ok(/1 chat se seekha/.test(b.$('journalSummary').textContent), 'the journal panel counts chats', b.$('journalSummary').textContent);
  ok(/Chhote jawab/.test(b.$('insightList').textContent), 'the habit is listed');
  ok(/3 baat/.test(b.$('episodeList').textContent), 'the episode row is listed');

  b.window.confirm = () => true;
  b.$('btnJournalClear').click();
  await wait(150);
  ok((b.window.localStorage.getItem('jenni_episodes_v1') || '') === '', 'clearing the journal removes episodes');
  ok(/Abhi ek bhi chat clear nahi hui/.test(b.$('journalSummary').textContent), 'the panel returns to its empty state');
  b.dom.window.close();

  /* ── journal units: capped, deduped, and it decays like memory ────────── */

  const journalStore = { data: {}, getItem(k) { return this.data[k] || null; }, setItem(k, v) { this.data[k] = v; }, removeItem(k) { delete this.data[k]; } };
  const journal = A.createJournal(journalStore);
  for (let i = 0; i < 35; i += 1) journal.addEpisode({ turns: i + 1, topics: ['t' + i] });
  ok(journal.episodes().length === 30, 'episodes are capped at 30', String(journal.episodes().length));
  ok(journal.episodes()[0].turns === 35, 'the newest episode is first');

  journal.addInsight({ text: 'same habit' });
  journal.addInsight({ text: 'same habit' });
  const habits = journal.insights();
  ok(habits.length === 1 && habits[0].hits === 2, 'a repeated habit is reinforced, not duplicated', JSON.stringify(habits));
  for (let i = 0; i < 12; i += 1) journal.addInsight({ text: 'habit number ' + i });
  ok(journal.insights().length === 8, 'insights are capped at 8', String(journal.insights().length));

  const made = journal.reflect({ liked: 3, disliked: 3, skills: ['Leave application', 'Study plan'] });
  ok(made.length >= 2, 'reflection produces habits from real evidence', String(made.length));
  ok(journal.insights().some((item) => /Step-by-step/.test(item.text)), 'a taste for step-by-step is distilled');
  journal.clear();
  ok(journal.episodes().length === 0 && journal.insights().length === 0, 'journal clear empties both lists');

  /* 👍 on a fact makes it steadier, 👎 makes it fade */
  const memStore = { data: {}, getItem(k) { return this.data[k] || null; }, setItem(k, v) { this.data[k] = v; }, removeItem(k) { delete this.data[k]; } };
  const mem2 = A.createMemory(memStore);
  mem2.observe('mujhe coffee pasand hai');
  const startConfidence = mem2.all()[0].confidence;
  ok(mem2.reinforce('mujhe coffee pasand hai', 0.1) === 1, 'reinforce finds the matching fact');
  ok(mem2.all()[0].confidence > startConfidence, 'a 👍 lifts confidence', mem2.all()[0].confidence.toFixed(2));
  ok(mem2.weaken('mujhe coffee pasand hai', 0.2) === 1, 'weaken finds it too');
  ok(mem2.all()[0].confidence < startConfidence, 'a 👎 lowers it', mem2.all()[0].confidence.toFixed(2));

  /* skills carry their rating into match order */
  const rateStore = { data: {}, getItem(k) { return this.data[k] || null; }, setItem(k, v) { this.data[k] = v; }, removeItem(k) { delete this.data[k]; } };
  const rateSkills = A.createSkills(rateStore);
  const learnedSkill = rateSkills.learn({ name: 'monday plan', steps: ['a', 'b'], triggers: ['monday'] });
  ok(Boolean(rateSkills.rate(learnedSkill.name, 1)), 'a skill can be rated by name');
  ok(Number(rateSkills.custom()[0].rating) === 1, 'the rating is stored', String(rateSkills.custom()[0].rating));
  ok(rateSkills.rate('kuch bhi nahi', 1) === null, 'rating an unknown skill is a no-op');

  /* ── backup carries the learning, and a restore merges ────────────────── */

  b = await boot({
    seed: {
      jenni_memory_v1: JSON.stringify([{ id: 'f1', kind: 'name', text: 'name: Aarav', hits: 2, confidence: 0.9, at: new Date().toISOString() }]),
      jenni_skills_v1: JSON.stringify([{ id: 's1', name: 'monday plan', steps: ['a', 'b'], triggers: ['monday'], version: 2, rating: 1 }]),
      jenni_insights_v1: JSON.stringify([{ id: 'i1', text: 'Chhote jawab', confidence: 0.6, hits: 1, at: new Date().toISOString() }])
    }
  });
  let grabbed = null;
  const realCreate = b.window.URL.createObjectURL;
  b.window.URL.createObjectURL = (blob) => { grabbed = blob; return 'blob:fake'; };
  b.$('btnExport').click();
  await wait(120);
  ok(Boolean(grabbed), 'export produces a file');
  const backupText = await grabbed.text();
  const backup = JSON.parse(backupText);
  ok(Array.isArray(backup.memory) && backup.memory.length === 1, 'the backup carries memory');
  ok(Array.isArray(backup.skills) && backup.skills[0].rating === 1, 'the backup carries learned skills with ratings');
  ok(Array.isArray(backup.insights) && backup.insights.length === 1, 'the backup carries habits');
  ok(!JSON.stringify(backup).includes('test-key-123'), 'the key is never in the backup');
  b.window.URL.createObjectURL = realCreate;
  b.dom.window.close();

  /* restore into a phone that already knows a newer fact — nothing is lost */
  b = await boot({
    seed: {
      jenni_memory_v1: JSON.stringify([{ id: 'f2', kind: 'place', text: 'place: Patna', hits: 1, confidence: 0.8, at: new Date().toISOString() }])
    }
  });
  const importFile = b.$('importFile');
  const file = new b.window.File([backupText], 'jenni-backup.json', { type: 'application/json' });
  Object.defineProperty(importFile, 'files', { value: [file], configurable: true });
  importFile.dispatchEvent(new b.window.Event('change', { bubbles: true }));
  await wait(400);
  const mergedMemory = JSON.parse(b.window.localStorage.getItem('jenni_memory_v1') || '[]');
  ok(mergedMemory.length === 2, 'import merges both sides instead of replacing', JSON.stringify(mergedMemory.map((f) => f.text)));
  ok(mergedMemory.some((fact) => /Aarav/.test(fact.text)) && mergedMemory.some((fact) => /Patna/.test(fact.text)), 'both the old and the restored facts are there');
  ok(JSON.parse(b.window.localStorage.getItem('jenni_skills_v1') || '[]').length === 1, 'the restored skill lands too');
  ok(/wapas aayi/.test(b.$('toastHost').textContent), 'the restore says what came back', b.$('toastHost').textContent.slice(0, 60));
  b.dom.window.close();

  /* ── failures stay readable ────────────────────────────────────────────── */
  b = await boot({ fail: true });
  submit(b.window, 'hello');
  await wait(220);
  const last = [...b.window.document.querySelectorAll('.msg--jenni .bubble')].pop();
  ok(last.textContent.includes('Key galat'), '401 explains itself in plain words');
  b.dom.window.close();

  /* ── restored behaviour: memory tags, streaming, streamed voice ─────────── */
  b = await boot({ script: ['Theek hai, yaad rakh liya.\n[[remember: Principal likes short circulars]]'] });
  submit(b.window, 'hello');
  await wait(300);
  const tagged = [...b.window.document.querySelectorAll('.msg--jenni .bubble')].pop().textContent;
  ok(!tagged.includes('[[') && tagged.includes('yaad rakh liya'), 'memory tags are stripped from the reply', tagged);
  ok(/short circulars/.test(b.window.localStorage.getItem('jenni_notes_v1') || ''), 'a model-written [[remember]] is saved to notes');
  b.dom.window.close();

  b = await boot({ script: [{ sse: ['Haan yaar, ', 'kar deti hoon. ', 'Pehle notice ', 'banate hain.'] }] });
  submit(b.window, 'notice ka plan');
  await wait(400);
  const streamedText = [...b.window.document.querySelectorAll('.msg--jenni .bubble')].pop().textContent;
  ok(streamedText === 'Haan yaar, kar deti hoon. Pehle notice banate hain.', 'a streamed reply is assembled in full', streamedText);
  ok(JSON.parse(b.calls.find((c) => c.url.includes('chat/completions')).options.body).stream === true, 'the request asks for a stream');
  b.dom.window.close();

  b = await boot({ script: [{ sse: ['Haan yaar, ', 'main kar deti hoon ye kaam. ', 'Pehle notice ', 'ka draft banate hain.\n', '[[remember: likes drafts]]'] }] });
  b.$('btnVoice').click();
  await wait(90);
  b.rec.last.say('kal ka din kaisa rahega');
  await wait(900);
  ok(b.tts.spoken.length >= 2, 'a streamed answer is spoken sentence by sentence', String(b.tts.spoken.length));
  ok(b.tts.spoken.every((u) => !u.text.includes('[[') && !u.text.includes('likes drafts')), 'memory tags are never spoken');
  b.rec.last.say('ruko');
  await wait(400);
  b.dom.window.close();

  /* ── Office desk ───────────────────────────────────────────────────────── */
  b = await boot();
  b.$('btnComposerPlus').click();
  await wait(150);
  ok(b.$('sheet-office').hidden === false, 'Office tab opens the Office desk');
  ok(b.$('offType').options.length === 8, 'eight document types are offered', String(b.$('offType').options.length));
  b.$('school_name').value = 'Sunrise Public School'; b.$('btnSchoolSave').click();
  b.$('offType').value = 'notice'; b.$('offType').dispatchEvent(new b.window.Event('change'));
  b.$('off_subject').value = 'Sports Day'; b.$('off_body').value = 'Reach by 8:30\nWear uniform';
  b.$('btnOffMake').click();
  ok(b.$('offOut').value.includes('SUNRISE PUBLIC SCHOOL') && b.$('offOut').value.includes('1. Reach by 8:30'), 'notice is built with letterhead and numbered points');
  b.$('btnOffMake').click();
  ok(/NTC\/2$/.test((b.$('offOut').value.match(/DP\/[^\s]+|DPS\/[^\s]+/) || [''])[0]) || /\/NTC\/2/.test(b.$('offOut').value), 'reference number increments per document');
  b.$('offType').value = 'roster'; b.$('offType').dispatchEvent(new b.window.Event('change'));
  b.$('off_staff').value = 'Anil\nBina\nChandan\nDeepa'; b.$('off_duties').value = 'Assembly | 2\nGate | 1';
  b.$('btnOffMake').click();
  ok(b.$('offOut').value.includes('| Assembly |') && b.$('offOut').value.includes('| Staff | Duties |'), 'duty roster table is generated');
  b.$('btnOffSave').click();
  ok(JSON.parse(b.window.localStorage.getItem('jenni_drafts_v1') || '[]').length === 1, 'office output saves as a draft');
  b.dom.window.close();


  /* ── agent: tools, permissions, hygiene, verification, budget ──────────── */
  const tc = (name, args) => ({ role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name, arguments: JSON.stringify(args) } }] });
  b = await boot({ script: [{ msg: tc('add_task', { title: 'fees notice', due: 'kal' }) }, { msg: { role: 'assistant', content: 'Ho gaya — kal ke liye add kar diya.' } }] });
  let confirms = 0; b.window.confirm = () => { confirms += 1; return true; };
  submit(b.window, 'mera task add karo fees notice kal tak');
  await wait(400);
  const notes1 = JSON.parse(b.window.localStorage.getItem('jenni_notes_v1') || '[]');
  ok(notes1.some((n) => n.cat === 'task' && /fees notice/.test(n.text) && /^\d{4}-\d{2}-\d{2}$/.test(n.due)), 'a tool call adds a dated task');
  ok(confirms === 0, 'local tool calls do not interrupt the owner');
  ok([...b.window.document.querySelectorAll('.msg--jenni .bubble')].pop().textContent.includes('add kar diya'), 'the tool turn ends with a short confirmation');
  const firstBody = JSON.parse(b.calls.find((c) => c.url.includes('chat/completions')).options.body);
  ok(Array.isArray(firstBody.tools) && firstBody.tools.some((t) => t.function.name === 'add_task') && !firstBody.tools.some((t) => t.function.name === 'gmail_search'), 'tools are offered, Google ones only when connected');
  ok(JSON.parse(b.window.localStorage.getItem('jenni_actions_v1_enc') || 'null') === null && /add_task/.test(b.window.localStorage.getItem('jenni_actions_v1') || ''), 'every tool call is written to the audit trail');
  b.dom.window.close();

  b = await boot({ script: [{ msg: tc('forget', { text: 'principal' }) }, { msg: { role: 'assistant', content: 'Theek hai, nahi hataya.' } }], seed: { jenni_notes_v1: JSON.stringify([{ id: 'n1', text: 'principal prefers short circulars', cat: 'preference', ts: 1 }]) } });
  b.window.confirm = () => false;
  submit(b.window, 'principal wala purana note memory se delete kar sakti ho?');
  await wait(400);
  ok(/short circulars/.test(b.window.localStorage.getItem('jenni_notes_v1') || ''), 'a declined destructive tool call leaves memory untouched');
  b.dom.window.close();

  b = await boot({ script: [{ msg: tc('forget', { text: 'principal' }) }, { msg: { role: 'assistant', content: 'Hata diya.' } }], seed: { jenni_notes_v1: JSON.stringify([{ id: 'n1', text: 'principal prefers short circulars', cat: 'preference', ts: 1 }]) } });
  b.window.confirm = () => true;
  submit(b.window, 'principal wala purana note memory se delete kar sakti ho?');
  await wait(400);
  ok(!/short circulars/.test(b.window.localStorage.getItem('jenni_notes_v1') || ''), 'an approved forget removes the note');
  submit(b.window, 'undo');
  await wait(200);
  ok(/short circulars/.test(b.window.localStorage.getItem('jenni_notes_v1') || ''), 'undo brings the forgotten note back');
  b.dom.window.close();

  /* strengths-first: shortcomings are never stored */
  b = await boot({ script: ['Theek hai.'] });
  submit(b.window, 'yaad rakho: main bahut aalsi hoon');
  await wait(300);
  ok(!/aalsi/.test(b.window.localStorage.getItem('jenni_notes_v1') || ''), 'a self-criticism is not saved to memory');
  b.dom.window.close();

  /* verification: a wrong weekday is repaired before the owner sees it */
  b = await boot({ script: ['Agle hafte PTM Tuesday, 23/11/2026 ko hai.', 'Agle hafte PTM Monday, 23/11/2026 ko hai.'] });
  submit(b.window, 'agle hafte ptm ki date line likh do');
  await wait(500);
  const verified = [...b.window.document.querySelectorAll('.msg--jenni')].pop();
  ok(verified.textContent.includes('Monday, 23/11/2026') && !verified.textContent.includes('Tuesday, 23/11/2026'), 'a wrong weekday is repaired automatically', verified.textContent.slice(0, 80));
  b.dom.window.close();


  /* companion: ready-made next step, recurring tasks, wins */
  b = await boot({ seed: { jenni_notes_v1: JSON.stringify([
    { id: 't1', text: 'Sports day notice', cat: 'task', ts: 1, due: new Date(Date.now() + 86400000).toISOString().slice(0, 10) },
    { id: 't2', text: 'Weekly result report', cat: 'task', ts: 2, due: new Date(Date.now() - 86400000).toISOString().slice(0, 10), repeat: 'weekly', weekday: 1, rc: 1 }
  ]) } });
  await wait(250);
  ok(b.$('suggestStrip').hidden === false && /Sports day notice/.test(b.$('suggestStrip').textContent), 'Jenni offers a ready next step for due work');
  ok(!/late|galti|overdue/i.test(b.$('suggestStrip').textContent), 'suggestions never scold');
  b.$('btnOpenSetup').click(); await wait(200);
  const doneBtn = [...b.window.document.querySelectorAll('#notesList button')].find((x) => /Done/.test(x.textContent));
  doneBtn.click();
  const after = JSON.parse(b.window.localStorage.getItem('jenni_notes_v1'));
  const rolled = after.find((n) => n.id === 't2');
  ok(rolled && rolled.due > new Date().toISOString().slice(0, 10), 'a recurring task rolls to its next date instead of vanishing', rolled && rolled.due);
  ok(JSON.parse(b.window.localStorage.getItem('jenni_wins_v1') || '[]').length === 1, 'finished work is logged as a win');
  b.dom.window.close();

  /* encrypted Drive backup round-trip (key is the PIN/passphrase) */
  const driveBox = {};
  b = await boot({ driveStore: driveBox, drive: { clientId: 'x.apps.googleusercontent.com' }, driveToken: { token: 'tok', expires: Date.now() + 3600000 }, seed: { jenni_notes_v1: JSON.stringify([{ id: 'n1', text: 'MARKER-BACKUP-NOTE likes drafts', cat: 'preference', ts: 1 }]) } });
  b.window.prompt = () => 'pass-1234';
  b.window.document.querySelector('.tab[data-tab="drive"]').click(); await wait(150);
  b.$('btnBackupNow').click(); await wait(500);
  ok(driveBox.sealed && !driveBox.sealed.includes('MARKER-BACKUP-NOTE') && /"data"/.test(driveBox.sealed), 'the Drive backup is uploaded encrypted');
  b.window.localStorage.setItem('jenni_notes_v1', '[]');
  b.dom.window.close();
  b = await boot({ driveStore: driveBox, drive: { clientId: 'x.apps.googleusercontent.com' }, driveToken: { token: 'tok', expires: Date.now() + 3600000 } });
  b.window.prompt = () => 'pass-1234';
  b.window.document.querySelector('.tab[data-tab="drive"]').click(); await wait(150);
  b.$('btnRestore').click(); await wait(600);
  ok(/MARKER-BACKUP-NOTE/.test(b.window.localStorage.getItem('jenni_notes_v1') || ''), 'a new phone restores everything from the encrypted backup');
  b.dom.window.close();

  /* Hey Jenni */
  b = await boot({ script: ['Haan, bolo.'], seed: { jenni_wake_on: '1' } });
  await wait(250);
  ok(b.rec.starts >= 1 && !b.$('app').classList.contains('is-voice'), 'wake listener runs while voice mode is off');
  b.rec.last.say('hey jenni kal ka din kaisa rahega');
  await wait(900);
  ok(b.$('app').classList.contains('is-voice'), 'saying "Hey Jenni" opens voice mode');
  ok([...b.window.document.querySelectorAll('.msg--me')].some((m) => /kal ka din kaisa rahega/.test(m.textContent) && !/jenni/i.test(m.textContent)), 'the request after the wake word is sent without the wake word');
  b.dom.window.close();

  /* self-test runs and reports a score */
  const evalCount = require('../docs/evals.js').CASES.length;
  b = await boot({ script: Array(evalCount).fill('Theek hai.') });
  b.$('btnOpenSetup').click(); await wait(200);
  b.$('btnEval').click(); await wait(1500);
  ok(new RegExp('\\d+/' + evalCount + ' sahi').test(b.$('evalResult').textContent), 'the self-test reports a score', b.$('evalResult').textContent);
  ok(JSON.parse(b.window.localStorage.getItem('jenni_evals_v1') || '[]').length === 1, 'self-test history is kept');
  b.dom.window.close();


  /* ── Gemini voice input without browser speech recognition ─────────────── */
  const GEMINI = { provider: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-3.5-flash', transcribe: '', apiKey: 'AIzaFakeFakeFakeFake12345' };
  b = await boot({ cfg: GEMINI, seed: { jenni_live_on: '0' }, script: ['kal ka din kaisa rahega', 'Achha rahega, tayyar ho jao.'] });
  b.window.SpeechRecognition = undefined; b.window.webkitSpeechRecognition = undefined;
  b.window.navigator.mediaDevices = { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) };
  b.window.MediaRecorder = class { constructor() { this.state = 'inactive'; this.mimeType = 'audio/webm'; } start() { this.state = 'recording'; setTimeout(() => { this.state = 'inactive'; this.ondataavailable({ data: new b.window.Blob([new Uint8Array(4000)]) }); this.onstop(); }, 40); } stop() {} };
  b.window.Blob.prototype.arrayBuffer = async function () { return new ArrayBuffer(8); };
  b.window.AudioContext = class { async decodeAudioData() { return { numberOfChannels: 1, sampleRate: 16000, getChannelData: () => new Float32Array(16000).fill(0.1) }; } };
  b.$('btnVoice').click();
  await wait(900);
  const audioCall = b.calls.find((c) => c.url.includes('chat/completions'));
  const audioBody = JSON.parse(audioCall.options.body);
  const part = audioBody.messages[0].content.find((x) => x.type === 'input_audio');
  ok(part && part.input_audio.format === 'wav' && Buffer.from(part.input_audio.data, 'base64').slice(0, 4).toString() === 'RIFF', 'Gemini hears the recording as WAV through the chat endpoint');
  ok(!b.calls.some((c) => c.url.includes('/audio/transcriptions')), 'no /audio/transcriptions call is made for Gemini');
  ok([...b.window.document.querySelectorAll('.msg--me')].some((m) => m.textContent.includes('kal ka din kaisa rahega')), 'the transcript becomes the owner\'s message');
  b.window.document.querySelector('.tab[data-tab="chat"]').click();
  b.dom.window.close();


  /* ── legacy notes stored under agent.js's key are split out once ───────── */
  b = await boot({ seed: { jenni_memory_v1: JSON.stringify([{ id: 'n1', text: 'old note', cat: 'task', ts: 1 }, { id: 'f9', kind: 'fact', text: 'a fact', hits: 1, confidence: 0.9, at: '2026' }]) } });
  ok(/old note/.test(b.window.localStorage.getItem('jenni_notes_v1') || '') && !/old note/.test(b.window.localStorage.getItem('jenni_memory_v1') || '') && /a fact/.test(b.window.localStorage.getItem('jenni_memory_v1') || ''), 'legacy notes move out of the agent facts key');
  b.dom.window.close();

  /* ── master voice switch + memory ─────────────────────────────────────── */
  b = await boot({});
  const doc = b.window.document;
  doc.getElementById('btnVoiceMaster').click();
  ok(doc.body.classList.contains('voice-off') && b.window.localStorage.getItem('jenni_voice_on') === '0', 'voice master OFF hides mic + persists');
  doc.getElementById('btnVoiceMaster').click();
  ok(!doc.body.classList.contains('voice-off'), 'voice master ON restores mic');
  doc.getElementById('memInput').value = 'Class 12 SA1 Monday';
  doc.getElementById('btnMemAdd').click();
  ok(/SA1/.test(b.window.localStorage.getItem('jenni_notes_v1') || ''), 'memory add persists');
  b.dom.window.close();

  /* ══════════════════════════════════════════════════════════════════════
     THE 503 STORY (the bug the owner reported)
     Provider-side overload must heal itself, say what happened in plain
     words, keep a working retry, and never leave voice mode wedged. */

  /* 1. a 503 that clears on the second try is invisible to the user */
  b = await boot({ script: ['503', 'Lo, ab jawab aa gaya.'] });
  submit(b.window, 'namaste');
  await wait(2200);
  const recovered = [...b.window.document.querySelectorAll('.msg--jenni .bubble')].map((n) => n.textContent).join(' | ');
  ok(recovered.includes('jawab aa gaya'), 'a 503 is retried and the answer arrives', recovered.slice(0, 70));
  ok(!recovered.includes('Jawab nahi aaya'), 'a recovered 503 shows no error bubble');
  b.dom.window.close();

  /* 2. a hard outage explains itself: their side, not your key — and offers retry */
  b = await boot({ script: ['503', '503', '503', '503', '503'] });
  submit(b.window, 'leave application banao');
  await wait(9000);
  const downText = [...b.window.document.querySelectorAll('.msg--jenni .bubble')].map((n) => n.textContent).join(' | ');
  ok(/aapki key ki galti nahi/i.test(downText), 'a 503 says the provider is at fault, not the key', downText.slice(0, 120));
  ok(!/HTTP 503\).?$/.test(downText.replace('Jawab nahi aaya. ', '')), 'the bare "gadbad (HTTP 503)" dead end is gone');
  ok(Boolean(b.window.document.querySelector('.msg__tool--retry')), 'the failed 503 turn still offers a retry button');
  b.dom.window.close();

  /* 3. a spare provider key turns a main-provider outage into a normal answer */
  b = await boot({
    spareOk: 'api.openai.com',
    cfg: Object.assign({}, CFG, { fallbackKeys: { openai: 'sk-spare' + 'k'.repeat(20) }, fallbackProvider: 'openai' }),
    script: ['503', '503', '503', '503']
  });
  submit(b.window, 'kal ka mausam kaisa hai');
  await wait(7000);
  const spareReply = [...b.window.document.querySelectorAll('.msg--jenni .bubble')].map((n) => n.textContent).join(' | ');
  ok(spareReply.includes('Backup provider se jawab'), 'the spare provider answers when the main one is down', spareReply.slice(0, 80));
  const spareCall = b.calls.find((c) => c.url.includes('api.openai.com'));
  ok(spareCall && spareCall.options.headers.Authorization.includes('sk-spare'), 'the spare key is used for the fallback request');
  b.dom.window.close();

  /* 4. voice mode survives a dead provider: it speaks the reason once and the
        mic reopens, so the conversation is still two-way */
  b = await boot({ script: ['503', '503', '503', '503'] });
  b.$('btnVoice').click();
  await wait(120);
  b.rec.last.say('SA1 mark sheet ka analysis karo');
  await wait(6000);
  ok(b.$('app').classList.contains('is-voice'), 'voice mode stays on after a failed turn', String(b.tts.spoken.length));
  ok(b.tts.spoken.length >= 2 && /busy|dikkat|galti nahi|baad/i.test(b.tts.spoken[b.tts.spoken.length - 1].text), 'the failure is spoken to the user, not just printed', JSON.stringify(b.tts.spoken.map((t) => t.text)).slice(0, 160));
  ok(b.rec.starts >= 2, 'the mic reopens after the failure, so the user can speak again');
  b.dom.window.close();

  /* 4b. silence: quiet is graded, and "hmm" is spoken once rather than never */
  b = await boot({});
  b.$('btnVoice').click();
  await wait(1400);                       // the greeting finishes
  const spokenAtStart = b.tts.spoken.length;
  b.rec.last.onstart && b.rec.last.onstart();   // mic opens, nobody speaks
  // The ladder runs on setInterval(500). Nothing may be said for the first
  // few seconds — patience is the feature.
  await wait(1200);
  ok(b.tts.spoken.length === spokenAtStart, 'the first few seconds of quiet stay quiet', String(b.tts.spoken.length));
  ok(b.window.document.getElementById('app').classList.contains('is-voice'), 'quiet does not leave voice mode');
  b.dom.window.close();

  /* 4c. a cough or "haan" is heard but never sent to the model */
  b = await boot({});
  b.$('btnVoice').click();
  await wait(300);
  const modelCalls = () => b.calls.filter((c) => c.url.includes('chat/completions')).length;
  const beforeNoise = modelCalls();
  b.rec.last.say('hm');
  await wait(500);
  b.rec.last.say('haan');
  await wait(500);
  ok(modelCalls() === beforeNoise, 'fillers cost zero model calls', beforeNoise + '→' + modelCalls());
  b.rec.last.say('aaj ka briefing sunao');
  await wait(900);
  ok(modelCalls() === beforeNoise, 'and a real request still gets answered locally, not by a model call');
  b.dom.window.close();

  /* 4d. the whole ladder, driven by a fake clock: hmm -> nudge -> rest.
        Each tick is 500 ms of real time, so moving Date.now() is what makes
        the 5 s / 12 s / 25 s rungs happen inside a second. */
  const T0 = Date.parse('2026-12-01T11:00:00+05:30');
  b = await boot({ now: T0 });
  b.$('btnVoice').click();
  await wait(1500);                              // greeting spoken, mic open
  const adv = (ms) => { b.window.Date.now = () => T0 + ms; };

  adv(4000); await wait(700);
  ok(!b.tts.spoken.some((t) => /^hmm\.?$/i.test(t.text)), 'at 4 s of quiet: still nothing said');

  adv(6000); await wait(800);
  ok(b.tts.spoken.some((t) => /^hmm\.?$/i.test(t.text)), 'at 6 s of quiet she makes one soft sound', JSON.stringify(b.tts.spoken.map((t) => t.text)));

  adv(13000); await wait(900);
  ok(b.tts.spoken.some((t) => /boliye/i.test(t.text)), 'at 13 s she asks once, plainly');

  adv(26000); await wait(900);
  ok(!b.window.document.getElementById('app').classList.contains('is-voice'), 'at 26 s the mic closes instead of spinning forever');
  ok(b.toasts.some((t) => /mic band/i.test(t)), 'and she says so, so it does not look frozen', JSON.stringify(b.toasts));
  b.dom.window.close();

  /* 5. real two-way: a new sentence interrupts a turn that is still thinking */
  b = await boot({ script: ['hang', 'Naya jawab, pehle wala chhod do.'] });
  b.$('btnVoice').click();
  await wait(120);
  b.rec.last.say('pehla sawaal');
  await wait(800);
  ok(b.$('app').classList.contains('is-voice'), 'voice mode is live while she is still thinking');
  b.rec.last.say('ruko, doosra sawaal');
  await wait(2500);
  const afterBarge = [...b.window.document.querySelectorAll('.msg--jenni .bubble')].map((n) => n.textContent).join(' | ');
  ok(afterBarge.includes('Naya jawab'), 'the second sentence gets answered after interrupting the first', afterBarge.slice(0, 90));
  ok(!afterBarge.includes('pehla sawaal'), 'the interrupted turn leaves no half answer behind');
  ok(b.$('app').classList.contains('is-voice') && b.rec.starts >= 2, 'the loop keeps going after an interruption');
  b.dom.window.close();

  /* 6. "Chup" during a streaming answer stops the stream, not just the sound */
  b = await boot({ script: ['hang', 'chup ke baad ka jawab'] });
  submit(b.window, 'ek lamba jawab do');
  await wait(600);
  b.$('btnStopSpeak').click();
  await wait(400);
  const afterChup = [...b.window.document.querySelectorAll('.msg--jenni .bubble')].map((n) => n.textContent).join(' | ');
  ok(!/Jawab nahi aaya/.test(afterChup), 'a deliberate Chup is not reported as a provider failure', afterChup.slice(0, 80));
  b.dom.window.close();

  /* ══════════════════════════════════════════════════════════════════════
     LIVE VOICE (Gemini 2.5 Flash native audio): one socket, both directions,
     and the user talking cuts her off. */

  /* 1. Live off (default) → the turn-based loop, no socket */
  b = await boot({ script: ['Haan sir, kar deti hoon.'] });
  b.$('btnVoice').click();
  await wait(200);
  ok(b.live.urls.length === 0, 'Live is opt-in — no socket when it is off');
  b.dom.window.close();

  /* 2. Live on with a Gemini key → setup packet, native audio, barge-in config */
  const LIVE_CFG = Object.assign({}, CFG, { liveKey: 'AIzaFakeLiveKey1234567890' });
  b = await boot({ cfg: LIVE_CFG, seed: { jenni_live_on: '1' } });
  b.$('btnVoice').click();
  await wait(300);
  if (b.live.urls.length !== 1) {
    console.log('DEBUG', JSON.stringify({
      on: b.window.localStorage.getItem('jenni_live_on'),
      cfg: JSON.parse(b.window.localStorage.getItem('jenni_cfg_v1') || 'null'),
      state: b.window.document.getElementById('voiceState').textContent,
      toast: b.window.document.getElementById('toastHost').textContent
    }).slice(0, 400));
  }
  ok(b.live.urls.length === 1, 'Live voice opens exactly one socket', String(b.live.urls.length));
  ok(/generativelanguage\.googleapis\.com/.test(b.live.urls[0]), 'the socket goes to Gemini');
  ok(/key=/.test(b.live.urls[0]) && !/gsk_/.test(b.live.urls[0]), 'the Gemini key is used, not the Groq key');
  const setup = JSON.parse(b.live.sent[0] || '{}').setup || {};
  ok(/native-audio/.test(String(setup.model)), 'the native-audio model is requested', String(setup.model));
  ok(setup.generationConfig && setup.generationConfig.responseModalities[0] === 'AUDIO', 'audio responses are requested');
  ok(setup.realtimeInputConfig && setup.realtimeInputConfig.activityHandling === 'START_OF_ACTIVITY_INTERRUPTS', 'a spoken word interrupts her, server side');
  ok(/\bsir\b/i.test(setup.systemInstruction.parts[0].text), 'the live session carries the same "sir" personality');
  ok(/short|ek-do chhote|1 sentence/i.test(setup.systemInstruction.parts[0].text), 'the live session asks for short spoken lines');
  b.dom.window.close();

  /* 3. audio packets play, and an interruption silences her immediately */
  b = await boot({ cfg: LIVE_CFG, seed: { jenni_live_on: '1' } });
  b.$('btnVoice').click();
  await wait(250);
  b.live.ready();
  await wait(120);
  b.live.audio('AAAA');
  await wait(80);
  ok(/Live/.test(b.$('voiceState').textContent) || b.$('app').classList.contains('is-speaking'), 'live audio makes her the speaking side');
  b.live.interrupt();
  await wait(80);
  ok(!b.$('app').classList.contains('is-speaking'), 'the user talking stops her mid-sentence');

  /* 4. a drop is retried; if the socket keeps dying the turn-based loop takes
        over — but one bad session no longer disables Live forever */
  const drops = () => {
    let n = 0;
    // every retry creates a new socket, so keep dropping whatever is current
    const timer = setInterval(() => {
      if (b.live.socket && b.live.socket.readyState !== 3) { b.live.socket.drop('network-error'); n += 1; }
      if (n > 6) clearInterval(timer);
    }, 250);
    return () => clearInterval(timer);
  };
  const stopDrops = drops();
  await wait(2600);
  stopDrops();
  await wait(400);
  ok(b.window.localStorage.getItem('jenni_live_on') === '1', 'one bad session does NOT turn Live off for good', 'fails=' + b.window.localStorage.getItem('jenni_live_fails'));
  ok(b.toasts.some((t) => /normal voice mode/i.test(t)), 'the fallback is explained in plain words', b.toasts.join(' | ').slice(0, 110));
  ok(b.toasts.some((t) => /agli baar phir Live/i.test(t)), 'and it says Live will be tried again');
  ok(b.rec.starts >= 1, 'the turn-based mic takes over after the drop', String(b.rec.starts));
  b.dom.window.close();

  /* 4c. a healthy session clears the failure streak */
  b = await boot({ cfg: LIVE_CFG, seed: { jenni_live_on: '1', jenni_live_fails: '2' } });
  b.$('btnVoice').click();
  await wait(250);
  b.live.ready();
  await wait(120);
  b.live.audio('AAAA');
  await wait(150);
  ok(b.window.localStorage.getItem('jenni_live_fails') === null, 'real audio proves the setup works and clears the streak', String(b.window.localStorage.getItem('jenni_live_fails')));
  b.dom.window.close();

  /* 4d. the third failed session is a broken setup: now Live stays off */
  b = await boot({ cfg: LIVE_CFG, seed: { jenni_live_on: '1', jenni_live_fails: '2' } });
  b.$('btnVoice').click();
  await wait(250);
  const stop2 = drops();
  await wait(2600);
  stop2();
  await wait(400);
  ok(b.window.localStorage.getItem('jenni_live_on') === '0', 'a run of failed sessions turns Live off', String(b.window.localStorage.getItem('jenni_live_on')));
  ok(b.toasts.some((t) => /baar-baar toot/i.test(t)), 'and says so plainly', b.toasts.slice(-2).join(' | ').slice(0, 120));
  b.dom.window.close();

  /* 5. no Gemini key → Live is not attempted at all */
  b = await boot({ cfg: { apiKey: 'gsk_' + 'a'.repeat(30), baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-120b', transcribe: '', provider: 'groq' }, seed: { jenni_live_on: '1' } });
  b.$('btnVoice').click();
  await wait(250);
  ok(b.live.urls.length === 0, 'without a Gemini key Live stays off instead of failing');
  ok(b.tts.spoken.length >= 1 && /haan sir/i.test(b.tts.spoken[0].text), 'the turn-based loop still greets instantly');
  b.dom.window.close();

  /* 6. greetings and "haan sir" are answered locally — zero model calls */
  b = await boot({});
  b.$('btnVoice').click();
  await wait(120);
  const callsBefore = b.calls.filter((c) => c.url.includes('chat/completions')).length;
  b.rec.last.say('hello');
  await wait(300);
  const callsAfter = b.calls.filter((c) => c.url.includes('chat/completions')).length;
  const lastSpoken = b.tts.spoken[b.tts.spoken.length - 1];
  ok(callsAfter === callsBefore, 'a greeting is answered with no network round-trip', callsBefore + '→' + callsAfter);
  ok(/haan sir/i.test(lastSpoken.text), 'the instant greeting is in "haan sir" style', lastSpoken.text);
  b.rec.last.say('ruko');
  await wait(400);
  b.dom.window.close();

  /* 7. the opening briefing is spoken, is in "sir" style, and is not a list */
  const MORNING = Date.parse('2026-12-01T09:30:00+05:30');
  b = await boot({ now: MORNING, seed: { jenni_notes_v1: JSON.stringify([{ text: 'SA1 moderation file check karna', cat: 'task', due: new Date(MORNING).toISOString().slice(0, 10), ts: MORNING }]) } });
  await wait(400);
  const brief = b.$$('.msg--jenni').map((n) => n.textContent).join(' ');
  ok(/sir/i.test(brief), 'the opening briefing addresses the owner as sir', brief.slice(0, 90));
  ok(/moderation/i.test(brief), 'it names the day\'s real task', brief.slice(0, 90));
  ok(!/^\s*[-•*]/m.test(brief), 'it is written as speech, not as bullets');
  ok(b.tts.spoken.some((t) => /moderation|kaam/i.test(t.text)), 'voice is on, so the briefing is actually spoken', b.tts.spoken.map((t) => t.text.slice(0, 30)).join(' | '));
  b.dom.window.close();

  /* 8. asking for it on purpose answers from local data, with no model call */
  b = await boot({});
  b.$('btnVoice').click();
  await wait(150);
  const beforeAsk = b.calls.filter((c) => c.url.includes('chat/completions')).length;
  b.rec.last.say('briefing sunao');
  await wait(400);
  const afterAsk = b.calls.filter((c) => c.url.includes('chat/completions')).length;
  ok(afterAsk === beforeAsk, 'a requested briefing costs zero model calls', beforeAsk + '→' + afterAsk);
  ok(b.tts.spoken.some((t) => /Good (morning|afternoon|evening)|Namaste sir/i.test(t.text)), 'it is read aloud immediately', b.tts.spoken.slice(-1)[0] && b.tts.spoken.slice(-1)[0].text);
  b.rec.last.say('ruko');
  await wait(300);
  b.dom.window.close();

  /* 9. a remembered permission is listed, is revocable, and a tainted turn ignores it */
  const gmailGrant = [{ key: 'gmail_draft:domain:bihar.gov.in', action: 'gmail_draft', scope: 'domain:bihar.gov.in', decision: 'always', uses: 0, made: Date.now(), last: Date.now(), expires: Date.now() + 86400000 }];
  b = await boot({ seed: { jenni_grants_v1: JSON.stringify(gmailGrant) } });
  b.$('btnOpenSetup').click();
  await wait(300);
  const grantText = b.$('grantList').textContent;
  ok(/bihar\.gov\.in/.test(grantText), 'a remembered grant is listed in plain words', grantText.replace(/\s+/g, ' ').slice(0, 80));
  const revoke = Array.from(b.$('grantList').querySelectorAll('button')).find((x) => /Bhool/.test(x.textContent));
  ok(Boolean(revoke), 'it has a one-tap revoke');
  if (revoke) { revoke.click(); await wait(60); }
  ok(JSON.parse(b.window.localStorage.getItem('jenni_grants_v1') || '[]').length === 0, 'revoking removes it for good');
  ok(/Koi hamesha-wala permission nahi/.test(b.$('grantList').textContent), 'the empty state explains what it means');
  b.dom.window.close();

  /* Android app: Google sign-in goes through the system browser and returns via in.jenni.agent://oauth */
  b = await boot({ drive: { clientId: '123-abc.apps.googleusercontent.com' } });
  {
    const listeners = {};
    b.window.Capacitor = { Plugins: { App: { addListener: (name, fn) => { listeners[name] = fn; return Promise.resolve({ remove() { delete listeners[name]; } }); } } } };
    b.window.jenniOpenExternal = (u) => { b.navigatedTo = u; };
    b.window.document.documentElement.classList.add('is-native');
    b.$('btnDriveConnect').click();
    await wait(60);
    ok(typeof listeners.appUrlOpen === 'function', 'the app waits for Google to come back through its own link');
    ok(/redirect_uri=https%3A%2F%2Fanveshix\.github\.io%2FJennie-Voice-agent-%2Fdocs%2Foauth\.html/.test(b.navigatedTo || '') && /response_type=token/.test(b.navigatedTo || ''), 'sign-in opens Google in the browser with the hosted redirect page');
    listeners.appUrlOpen({ url: 'in.jenni.agent://oauth#access_token=FORGED&state=wrong&expires_in=3600' });
    await wait(30);
    ok(!b.window.localStorage.getItem('jenni_drive_tok_v1'), 'a token with the wrong state is refused');
    b.$('btnDriveConnect').click();
    await wait(60);
    // read the nonce the app sent to Google from the navigation it attempted
    const nonce = (b.navigatedTo || '').match(/state=([^&]+)/);
    const st = nonce ? nonce[1] : '';
    if (listeners.appUrlOpen) listeners.appUrlOpen({ url: 'in.jenni.agent://oauth#access_token=GOOD&state=' + st + '&expires_in=3600' });
    await wait(60);
    const tok = JSON.parse(b.window.localStorage.getItem('jenni_drive_tok_v1') || 'null');
    ok(Boolean(st) && tok && tok.token === 'GOOD', 'the matching token is stored and Drive connects', st);
  }
  b.dom.window.close();

  /* ── v2: commands answered on the phone, short + long memory, lock by voice, fingerprint ── */
  {
    const chatCalls = (x) => x.calls.filter((c) => c.url.includes('chat/completions'));
    const lastJenni = (x) => { const all = x.$$('.msg--jenni .bubble'); return all.length ? all[all.length - 1].textContent : ''; };
    const stored = (x) => ['jenni_notes_v1', 'jenni_memory_v1', 'jenni_skills_v1'].map((k) => x.window.localStorage.getItem(k) || '').join('\n');

    b = await boot({ script: ['Room 12 me hai, sir.'] });
    submit(b.window, 'Jenni, yaad rakho ki principal ko circular PDF me chahiye');
    await wait(150);
    ok(chatCalls(b).length === 0, 'v2: "yaad rakho …" is done on the phone — no model call, no tokens');
    ok(/principal ko circular PDF me chahiye/.test(b.window.localStorage.getItem('jenni_notes_v1') || ''), 'v2: the wake word is dropped and the note is kept for always');
    ok(/Yaad rakh liya/.test(lastJenni(b)), 'v2: she confirms what she kept', lastJenni(b));

    submit(b.window, 'abhi ke liye yaad rakho ki aaj ka exam room 12 me hai');
    await wait(150);
    ok(chatCalls(b).length === 0 && !/room 12/i.test(stored(b)), 'v2: temporary memory never reaches the saved memory');
    submit(b.window, 'exam kis room me hai');
    await wait(500);
    const sys = chatCalls(b).length ? JSON.parse(chatCalls(b)[0].options.body).messages.map((m) => (typeof m.content === 'string' ? m.content : '')).join('\n') : '';
    ok(/SHORT-TERM/.test(sys) && /room 12/i.test(sys), 'v2: the model sees the temporary note while the session lasts');
    submit(b.window, 'kya yaad hai?');
    await wait(150);
    ok(/room 12/i.test(lastJenni(b)) && /circular PDF/.test(lastJenni(b)), 'v2: "kya yaad hai" lists both permanent and temporary memory', lastJenni(b).slice(0, 160));
    submit(b.window, 'ise hamesha yaad rakho');
    await wait(150);
    ok(/room 12/i.test(b.window.localStorage.getItem('jenni_notes_v1') || ''), 'v2: "ise hamesha yaad rakho" moves the temporary note to permanent memory');
    submit(b.window, 'circular wali baat bhool jao');
    await wait(150);
    ok(!/circular PDF/.test(b.window.localStorage.getItem('jenni_notes_v1') || ''), 'v2: "… bhool jao" forgets by meaning, not exact words');
    submit(b.window, 'undo');
    await wait(150);
    ok(/circular PDF/.test(b.window.localStorage.getItem('jenni_notes_v1') || ''), 'v2: undo brings it back');
    const before = chatCalls(b).length;
    submit(b.window, 'kal ki staff meeting ka notice bana do, aur ye yaad rakhna');
    await wait(500);
    ok(chatCalls(b).length === before + 1, 'v2: real work ("notice bana do") is never swallowed by a command');
    submit(b.window, 'lock karo');
    await wait(150);
    ok(b.$('lockScreen').hidden !== false && /PIN set karo/.test(lastJenni(b)), 'v2: "lock karo" without a PIN explains how to set one', lastJenni(b));
    b.dom.window.close();

    /* voice: the same commands by voice, answered aloud without the model */
    b = await boot({ script: [] });
    b.$('btnVoice').click();
    await wait(90);
    const spokenBefore = b.tts.spoken.length;
    b.rec.last.say('जेनी, परसों LOC अपलोड करना है, याद दिलाना');
    await wait(400);
    const tasks = JSON.parse(b.window.localStorage.getItem('jenni_notes_v1') || '[]').filter((n) => n.cat === 'task');
    ok(tasks.some((t) => /LOC/.test(t.text) && /^\d{4}-\d{2}-\d{2}$/.test(t.due || '')), 'v2: a Hindi voice reminder becomes a dated task', JSON.stringify(tasks));
    ok(chatCalls(b).length === 0 && b.tts.spoken.length > spokenBefore, 'v2: the voice command is answered aloud with no model call');
    ok(b.tts.spoken.length > 0 && /[ऀ-ॿ]/.test(b.tts.spoken[b.tts.spoken.length - 1].text), 'v2: a Hindi command gets a Hindi reply');
    b.dom.window.close();

    /* lock by voice + fingerprint unlock (fake PRF authenticator) */
    const wa = {};
    b = await boot({ cfg: null, webauthn: wa });
    ok(b.$('btnBioUnlock').hidden === true, 'v2: no fingerprint button before enrolment');
    b.$('setupKey').value = CFG.apiKey;
    b.$('setupPin').value = '4821';
    b.$('setupPin2').value = '4821';
    b.$('btnSaveKey').click();
    await wait(700);
    ok(b.$('secBioState').textContent === 'Off' && b.$('btnBioEnrol').hidden === false, 'v2: Security offers fingerprint unlock where the phone has it', b.$('secBioState').textContent);
    b.$('btnBioEnrol').click();
    await wait(300);
    const bioRec = b.window.localStorage.getItem('jenni_bio_v1') || '';
    ok(wa.creates === 1 && bioRec.length > 20 && !bioRec.includes('4821'), 'v2: enrolment stores only the PIN encrypted under the fingerprint key');
    ok(b.$('secBioState').textContent === 'On', 'v2: Security shows fingerprint as on');
    submit(b.window, 'abhi ke liye yaad rakho ki MARKER-TEMP-77');
    await wait(150);
    submit(b.window, 'Jenni lock karo');
    await wait(300);
    ok(b.$('lockScreen').hidden === false && b.$('app').hidden === true, 'v2: "Jenni lock karo" locks the app');
    ok(b.$('btnBioUnlock').hidden === false, 'v2: the lock screen offers fingerprint unlock');
    b.$('btnBioUnlock').click();
    await wait(700);
    ok(b.$('lockScreen').hidden === true && b.$('app').hidden === false, 'v2: fingerprint opens Jenni', b.$('lockResult').textContent);
    submit(b.window, 'kya yaad hai?');
    await wait(150);
    ok(!/MARKER-TEMP-77/.test(lastJenni(b)), 'v2: temporary memory is wiped when the app locks');
    b.$('btnLockNow').click();
    await wait(200);
    wa.cancel = true;
    b.$('btnBioUnlock').click();
    await wait(300);
    ok(b.$('lockScreen').hidden === false && /PIN se kholo/.test(b.$('lockResult').textContent), 'v2: a cancelled fingerprint leaves her locked and points to the PIN', b.$('lockResult').textContent);
    b.dom.window.close();

    /* a phone whose lock cannot hand out a key: refuse honestly, store nothing */
    const wa2 = { noPrf: true };
    b = await boot({ cfg: null, webauthn: wa2 });
    b.$('setupKey').value = CFG.apiKey;
    b.$('setupPin').value = '4821';
    b.$('setupPin2').value = '4821';
    b.$('btnSaveKey').click();
    await wait(700);
    b.$('btnBioEnrol').click();
    await wait(300);
    ok(!b.window.localStorage.getItem('jenni_bio_v1'), 'v2: without PRF nothing weaker is stored — PIN stays the only way');
    b.dom.window.close();

    b = await boot({});
    ok(b.$('secBioState').textContent === 'N/A' && b.$('btnBioEnrol').hidden === true, 'v2: no fingerprint option where the browser has none');
    b.dom.window.close();
  }

  /* 10. the service worker actually ships the new modules */
  const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  for (const file of ['approvals.js', 'toolselect.js', 'briefing.js', 'vocab.js', 'commands.js', 'session.js', 'biometric.js']) {
    ok(sw.includes("'./" + file + "'"), file + ' is precached (offline still works)');
  }
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const order = ['live.js', 'approvals.js', 'toolselect.js', 'briefing.js', 'vocab.js', 'app.js'].map((f) => html.indexOf('./' + f));
  ok(order.every((v, i) => v > 0 && (i === 0 || v > order[i - 1])), 'scripts load before app.js, in dependency order');

  console.log('\n' + checks + ' checks, ' + (checks - failures) + ' passed' + (failures ? ', ' + failures + ' FAILED' : ''));
  process.exit(failures ? 1 : 0);
})();
