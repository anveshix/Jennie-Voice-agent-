'use strict';
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const { createGateway } = require('./gateway.js');

async function boot({ env = {}, config = {}, upstream, local = true } = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, init }); return upstream ? upstream(url, init) : new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }); };
  const gw = createGateway({
    env: Object.assign({ JENNI_ACCESS_TOKEN: 'secret' }, env),
    getConfig: () => Object.assign({ configured: true, baseUrl: 'https://p.test/v1', model: 'm1', apiKey: 'PROVIDER-KEY', transcriptionModel: 'w1' }, config),
    readBody: async (req) => { const c = []; for await (const x of req) c.push(x); return Buffer.concat(c); },
    requestIsLocal: () => local, fetchImpl, now: () => Date.parse('2026-12-05T00:00:00Z')
  });
  const server = http.createServer(async (req, res) => { if (!(await gw.handle(req, res, new URL(req.url, 'http://x').pathname))) { res.writeHead(404); res.end(); } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  return { base, calls, close: () => server.close() };
}
const post = (b, path, body, headers = {}) => fetch(b.base + path, { method: 'POST', headers: Object.assign({ 'content-type': 'application/json' }, headers), body: typeof body === 'string' || body instanceof FormData ? body : JSON.stringify(body) });

test('auth: remote needs the token (Bearer or x-jenni-token); no token configured = closed, never open', async () => {
  const b = await boot({ local: false });
  assert.equal((await post(b, '/gw/v1/chat/completions', { messages: [] })).status, 401);
  assert.equal((await post(b, '/gw/v1/chat/completions', { messages: [{ role: 'user', content: 'hi' }] }, { authorization: 'Bearer secret' })).status, 200);
  assert.equal((await post(b, '/gw/v1/chat/completions', { messages: [{ role: 'user', content: 'hi' }] }, { 'x-jenni-token': 'secret' })).status, 200);
  assert.equal((await post(b, '/gw/v1/chat/completions', { messages: [] }, { authorization: 'Bearer nope' })).status, 401);
  b.close();
  const open = await boot({ local: false, env: { JENNI_ACCESS_TOKEN: '' } });
  assert.equal((await post(open, '/gw/v1/chat/completions', { messages: [] })).status, 403);
  open.close();
});

test('chat: provider key added server-side, phone token never forwarded, model + max_tokens clamped', async () => {
  const b = await boot({ local: false });
  await post(b, '/gw/v1/chat/completions', { model: 'gpt-expensive', max_tokens: 999999, messages: [{ role: 'user', content: 'x' }] }, { authorization: 'Bearer secret' });
  const { url, init } = b.calls[0];
  assert.equal(url, 'https://p.test/v1/chat/completions');
  assert.equal(init.headers.Authorization, 'Bearer PROVIDER-KEY');
  const sent = JSON.parse(init.body);
  assert.equal(sent.model, 'm1');
  assert.equal(sent.max_tokens, 4096);
  b.close();
});

test('chat: streams SSE through; bad bodies are 400', async () => {
  const b = await boot({ upstream: () => new Response('data: a\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } }) });
  const r = await post(b, '/gw/v1/chat/completions', { stream: true, messages: [{ role: 'user', content: 'x' }] });
  assert.match(r.headers.get('content-type'), /event-stream/);
  assert.equal(await r.text(), 'data: a\n\ndata: [DONE]\n\n');
  assert.equal((await post(b, '/gw/v1/chat/completions', 'not json')).status, 400);
  assert.equal((await post(b, '/gw/v1/chat/completions', { nope: 1 })).status, 400);
  b.close();
});

test('transcribe: model forced server-side; non-audio refused', async () => {
  const b = await boot({ upstream: () => new Response('{"text":"नमस्ते"}', { headers: { 'content-type': 'application/json' } }) });
  const form = new FormData(); form.append('file', new Blob(['x'], { type: 'audio/webm' }), 'a.webm'); form.append('model', 'attacker-model');
  const r = await fetch(b.base + '/gw/v1/audio/transcriptions', { method: 'POST', body: form });
  assert.equal((await r.json()).text, 'नमस्ते');
  const sent = b.calls[0].init.body;
  assert.equal(sent.get('model'), 'w1');
  const bad = new FormData(); bad.append('file', new Blob(['x'], { type: 'text/plain' }), 'a.txt');
  assert.equal((await fetch(b.base + '/gw/v1/audio/transcriptions', { method: 'POST', body: bad })).status, 415);
  b.close();
});

test('live-token: mints a one-use token with the server-held Gemini key; key never returned', async () => {
  const b = await boot({ env: { GEMINI_API_KEY: 'G-KEY' }, upstream: () => new Response('{"name":"auth_tokens/abc"}', { headers: { 'content-type': 'application/json' } }) });
  const r = await post(b, '/gw/live-token', {});
  const j = await r.json();
  assert.equal(j.token, 'auth_tokens/abc');
  assert.ok(!JSON.stringify(j).includes('G-KEY'));
  assert.equal(b.calls[0].init.headers['x-goog-api-key'], 'G-KEY');
  const body = JSON.parse(b.calls[0].init.body);
  assert.equal(body.uses, 1);
  assert.equal(body.expireTime, '2026-12-05T00:30:00.000Z');
  b.close();
  const none = await boot({});
  assert.equal((await post(none, '/gw/live-token', {})).status, 503);
  none.close();
});

test('CORS: only listed origins; preflight for others is refused', async () => {
  const b = await boot({ env: { JENNI_ALLOWED_ORIGINS: 'https://me.github.io' } });
  const ok = await fetch(b.base + '/gw/v1/chat/completions', { method: 'OPTIONS', headers: { origin: 'https://me.github.io' } });
  assert.equal(ok.status, 204);
  assert.equal(ok.headers.get('access-control-allow-origin'), 'https://me.github.io');
  const no = await fetch(b.base + '/gw/v1/chat/completions', { method: 'OPTIONS', headers: { origin: 'https://evil.example' } });
  assert.equal(no.status, 403);
  b.close();
});
