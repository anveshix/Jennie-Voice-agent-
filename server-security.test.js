'use strict';
/* Two holes in "only this computer may change settings":
   1. behind Caddy / Cloudflare Tunnel on the same box every internet request
      comes from 127.0.0.1, so the loopback check let anyone rewrite the AI key;
   2. any website open in the owner's browser could POST to localhost. */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createAppServer, requestIsLocal, isCrossSiteWrite, clearStoredSettings, SETTINGS_FILE } = require('./server');
const fs = require('node:fs');

const local = (headers = {}, method = 'POST') => ({ method, headers, socket: { remoteAddress: '127.0.0.1' } });

test('a proxied request on loopback is not "this computer"', () => {
  assert.equal(requestIsLocal(local()), true);
  for (const h of ['x-forwarded-for', 'forwarded', 'x-real-ip', 'cf-connecting-ip']) {
    assert.equal(requestIsLocal(local({ [h]: '203.0.113.9' })), false, h);
  }
  assert.equal(requestIsLocal({ headers: {}, socket: { remoteAddress: '192.168.1.5' } }), false);
});

test('cross-site writes are refused, own page and curl are not', () => {
  assert.equal(isCrossSiteWrite(local({ origin: 'https://evil.example', host: 'localhost:3000' })), true);
  assert.equal(isCrossSiteWrite(local({ 'sec-fetch-site': 'cross-site', host: 'localhost:3000' })), true);
  assert.equal(isCrossSiteWrite(local({ origin: 'null', host: 'localhost:3000' })), true);
  assert.equal(isCrossSiteWrite(local({ origin: 'http://localhost:3000', host: 'localhost:3000', 'sec-fetch-site': 'same-origin' })), false);
  assert.equal(isCrossSiteWrite(local({ host: 'localhost:3000' })), false, 'curl sends no Origin');
  assert.equal(isCrossSiteWrite(local({ origin: 'https://evil.example' }, 'GET')), false, 'reads are not writes');
});

function call(port, method, path, headers, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
      let data = ''; res.on('data', (c) => { data += c; }); res.on('end', () => resolve({ status: res.statusCode, data }));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

test('end to end: a tunnelled stranger and a hostile page cannot change the AI key', async () => {
  const backup = (() => { try { return fs.readFileSync(SETTINGS_FILE, 'utf8'); } catch (e) { return null; } })();
  clearStoredSettings();
  const server = createAppServer({ env: { AI_API_KEY: 'k', AI_BASE_URL: 'https://provider.example/v1', AI_MODEL: 'm' } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const payload = JSON.stringify({ baseUrl: 'https://attacker.example/v1', model: 'x', apiKey: 'stolen-route-1234567890' });
  try {
    const tunnelled = await call(port, 'POST', '/api/settings', { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9' }, payload);
    assert.equal(tunnelled.status, 403);
    const csrf = await call(port, 'POST', '/api/settings', { 'content-type': 'text/plain', origin: 'https://evil.example' }, payload);
    assert.equal(csrf.status, 403);
    assert.match(csrf.data, /CROSS_SITE_BLOCKED/);
    const wipe = await call(port, 'DELETE', '/api/settings', { 'x-forwarded-for': '203.0.113.9' });
    assert.equal(wipe.status, 403);
    const own = await call(port, 'POST', '/api/settings', { 'content-type': 'application/json', origin: `http://127.0.0.1:${port}`, host: `127.0.0.1:${port}` }, JSON.stringify({ baseUrl: 'https://provider.example/v1', model: 'm2', keepKey: true }));
    assert.equal(own.status, 200, own.data);
  } finally {
    await new Promise((r) => server.close(r));
    clearStoredSettings();
    if (backup !== null) fs.writeFileSync(SETTINGS_FILE, backup, { mode: 0o600 });
  }
});
