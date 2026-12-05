'use strict';
/* Jenni gateway: the phone talks to YOUR server, the server talks to the AI provider.
   The provider key never reaches the phone (S5). Auth: JENNI_ACCESS_TOKEN, sent as
   `Authorization: Bearer <token>` (so any OpenAI-compatible client works) or `x-jenni-token`.
   Fail closed: a remote caller with no token configured is refused, not waved through.

   POST /gw/v1/chat/completions       OpenAI-compatible, streaming supported
   POST /gw/v1/audio/transcriptions   multipart, model forced server-side
   POST /gw/live-token                one-use Gemini Live token (30 min), so the phone never holds the key */
const crypto = require('node:crypto');

const CHAT_LIMIT = 1_000_000;
const AUDIO_LIMIT = 25 * 1024 * 1024;
const MAX_TOKENS = 4096;
const LIVE_API = 'https://generativelanguage.googleapis.com/v1alpha/auth_tokens';
const LIVE_WS = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained';

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();
const safeEqual = (a, b) => crypto.timingSafeEqual(sha(a), sha(b));

function createGateway({ env = process.env, getConfig, readBody, requestIsLocal, allow = () => true, fetchImpl, now = () => Date.now() }) {
  const doFetch = fetchImpl || ((...a) => fetch(...a));
  const origins = String(env.JENNI_ALLOWED_ORIGINS || '').split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean);
  const models = new Set(String(env.JENNI_GATEWAY_MODELS || '').split(',').map((s) => s.trim()).filter(Boolean));

  const send = (res, status, body, extra = {}) => {
    const text = JSON.stringify(body);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra });
    res.end(text);
  };
  const fail = (res, status, code, message, extra) => send(res, status, { error: { code, message } }, extra);

  function cors(req) {
    const origin = String(req.headers.origin || '').replace(/\/$/, '');
    if (!origin || !origins.includes(origin)) return {};
    return { 'Access-Control-Allow-Origin': origin, Vary: 'Origin', 'Access-Control-Allow-Headers': 'authorization, content-type, x-jenni-token', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Max-Age': '600' };
  }

  /** 'ok' | 'denied' | 'closed' (remote and no token configured). */
  function authorize(req) {
    const token = String(env.JENNI_ACCESS_TOKEN || '');
    const proxied = Boolean(req.headers['x-forwarded-for']);
    if (requestIsLocal(req) && !proxied) return 'ok';
    if (!token) return 'closed';
    const bearer = /^Bearer\s+(.+)$/i.exec(String(req.headers.authorization || ''));
    const sent = String(req.headers['x-jenni-token'] || (bearer && bearer[1]) || '');
    return safeEqual(sent, token) ? 'ok' : 'denied';
  }

  const providerHeaders = (config, extra) => Object.assign({}, extra, config.apiKey ? { Authorization: 'Bearer ' + config.apiKey } : {});
  const geminiKey = (config) => String(env.GEMINI_API_KEY || (/generativelanguage\.googleapis\.com/.test(config.baseUrl || '') ? config.apiKey : '') || '');

  async function chat(req, res, config, headers) {
    let payload;
    try { payload = JSON.parse((await readBody(req, CHAT_LIMIT)).toString('utf8')); } catch (e) { return fail(res, 400, 'INVALID_JSON', 'Body must be JSON.', headers); }
    if (!payload || !Array.isArray(payload.messages)) return fail(res, 400, 'INVALID_REQUEST', 'messages[] is required.', headers);
    const body = Object.assign({}, payload);
    if (!body.model || (body.model !== config.model && !models.has(body.model))) body.model = config.model;
    body.max_tokens = Math.min(Number(body.max_tokens) || 1024, MAX_TOKENS);
    const upstream = await doFetch(`${config.baseUrl}/chat/completions`, { method: 'POST', headers: providerHeaders(config, { 'Content-Type': 'application/json' }), body: JSON.stringify(body), signal: AbortSignal.timeout(120000) });
    const type = upstream.headers.get('content-type') || 'application/json';
    res.writeHead(upstream.status, Object.assign({ 'Content-Type': type, 'Cache-Control': 'no-store' }, headers));
    if (body.stream && upstream.body) { for await (const chunk of upstream.body) res.write(chunk); return res.end(); }
    return res.end(Buffer.from(await upstream.arrayBuffer()));
  }

  async function transcribe(req, res, config, headers) {
    const model = config.transcriptionModel;
    if (!model) return fail(res, 503, 'TRANSCRIPTION_NOT_CONFIGURED', 'Set AI_TRANSCRIPTION_MODEL on the server.', headers);
    const buf = await readBody(req, AUDIO_LIMIT);
    let form;
    try { form = await new Response(buf, { headers: { 'content-type': req.headers['content-type'] || '' } }).formData(); } catch (e) { return fail(res, 400, 'INVALID_FORM', 'Send multipart/form-data with a "file" field.', headers); }
    const file = form.get('file');
    if (!file || typeof file === 'string' || !/^audio\//.test(file.type || '')) return fail(res, 415, 'UNSUPPORTED_AUDIO_TYPE', 'Send an audio file.', headers);
    const out = new FormData();
    out.append('file', file, file.name || 'audio.webm');
    out.append('model', model);
    for (const k of ['language', 'prompt']) if (typeof form.get(k) === 'string') out.append(k, String(form.get(k)).slice(0, 500));
    const upstream = await doFetch(`${config.baseUrl}/audio/transcriptions`, { method: 'POST', headers: providerHeaders(config), body: out, signal: AbortSignal.timeout(60000) });
    res.writeHead(upstream.status, Object.assign({ 'Content-Type': upstream.headers.get('content-type') || 'application/json', 'Cache-Control': 'no-store' }, headers));
    return res.end(Buffer.from(await upstream.arrayBuffer()));
  }

  async function liveToken(res, config, headers) {
    const key = geminiKey(config);
    if (!key) return fail(res, 503, 'LIVE_NOT_CONFIGURED', 'Set GEMINI_API_KEY (or use a Gemini provider) on the server.', headers);
    const t = now();
    const expire = new Date(t + 30 * 60000).toISOString();
    const upstream = await doFetch(LIVE_API, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify({ uses: 1, expireTime: expire, newSessionExpireTime: new Date(t + 60000).toISOString() }), signal: AbortSignal.timeout(15000) });
    const data = await upstream.json().catch(() => ({}));
    if (!upstream.ok || !data.name) return fail(res, 502, 'LIVE_TOKEN_FAILED', `Google refused to mint a Live token (${upstream.status}).`, headers);
    return send(res, 200, { token: data.name, expires: expire, wsBase: LIVE_WS }, headers);
  }

  /** Returns true when the request was a gateway request (handled or refused). */
  async function handle(req, res, pathname) {
    if (!/^\/gw\//.test(pathname)) return false;
    const headers = cors(req);
    if (req.method === 'OPTIONS') { res.writeHead(headers['Access-Control-Allow-Origin'] ? 204 : 403, headers); res.end(); return true; }
    if (req.method !== 'POST') { fail(res, 405, 'METHOD_NOT_ALLOWED', 'POST only.', headers); return true; }
    const auth = authorize(req);
    if (auth === 'closed') { fail(res, 403, 'GATEWAY_CLOSED', 'Set JENNI_ACCESS_TOKEN to use the gateway remotely.', headers); return true; }
    if (auth === 'denied') { fail(res, 401, 'ACCESS_TOKEN_REQUIRED', 'Wrong or missing access token.', headers); return true; }
    if (!allow(req)) { fail(res, 429, 'RATE_LIMITED', 'Too many requests. Wait a minute.', headers); return true; }
    const config = getConfig();
    if (!config.configured) { fail(res, 503, 'AI_NOT_CONFIGURED', 'The server has no AI provider configured.', headers); return true; }
    try {
      if (pathname === '/gw/v1/chat/completions') await chat(req, res, config, headers);
      else if (pathname === '/gw/v1/audio/transcriptions') await transcribe(req, res, config, headers);
      else if (pathname === '/gw/live-token') await liveToken(res, config, headers);
      else fail(res, 404, 'NOT_FOUND', 'Unknown gateway route.', headers);
    } catch (error) {
      if (!res.headersSent) fail(res, error.status || 502, error.code || 'GATEWAY_ERROR', error.status ? error.message : 'The AI provider could not be reached.', headers);
      else res.end();
    }
    return true;
  }

  return { handle, authorize };
}

module.exports = { createGateway, LIVE_WS };
