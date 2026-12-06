'use strict';
const test = require('node:test');
const assert = require('node:assert');
const G = require('./docs/google.js');
const DOCS = require('./docs/docs.js');
const TOOLS = require('./docs/tools.js');

function fakeDrive({ schoolUploadFails = false } = {}) {
  const uploads = [];
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url);
    const ok = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => '' });
    if (u.pathname === '/drive/v3/files' && (!init.method || init.method === 'GET')) {
      const q = u.searchParams.get('q') || '';
      if (/02_Official_Letters/.test(q)) return ok({ files: [{ id: 'F_LET', name: '02_Official_Letters_&_CBSE_Compliance' }] });
      if (/Jenni Documents/.test(q)) return ok({ files: [{ id: 'F_APP', name: 'Jenni Documents' }] });
      return ok({ files: [] });
    }
    if (u.pathname === '/upload/drive/v3/files') {
      const body = String(init.body);
      uploads.push(body);
      if (schoolUploadFails && body.includes('F_LET')) return { ok: false, status: 403, json: async () => ({}) };
      return ok({ id: 'DOC1', webViewLink: 'https://docs.google.com/document/d/DOC1' });
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };
  return { fetchImpl, uploads };
}

test('createDoc uploads formatted HTML as a Google Doc into the school folder', async () => {
  const d = fakeDrive();
  const g = G.createGoogle({ getToken: async () => 'tok', fetchImpl: d.fetchImpl });
  const html = DOCS.toFormalHtml('Notice', 'Subject: PTM\n\nSabhi abhibhavak aamantrit hain.', { name: 'Test School', udise: '20140300204' });
  const r = await g.createDoc({ title: 'Notice', html, folder: 'letters' });
  assert.equal(r.link, 'https://docs.google.com/document/d/DOC1');
  assert.equal(r.folder, '02_Official_Letters_&_CBSE_Compliance');
  assert.ok(!r.fallback);
  assert.match(d.uploads[0], /application\/vnd\.google-apps\.document/);
  assert.match(d.uploads[0], /F_LET/);
  assert.match(d.uploads[0], /20140300204/);
});

test('createDoc falls back to "Jenni Documents" when the school folder refuses', async () => {
  const d = fakeDrive({ schoolUploadFails: true });
  const g = G.createGoogle({ getToken: async () => 'tok', fetchImpl: d.fetchImpl });
  const r = await g.createDoc({ title: 'Notice', html: '<p>x</p>', folder: 'letters' });
  assert.equal(r.folder, 'Jenni Documents');
  assert.ok(r.fallback);
});

test('toFormalHtml escapes input and has a letterhead and signature block', () => {
  const html = DOCS.toFormalHtml('<b>T</b>', 'Line <script>\n\nPrincipal', { name: 'S', udise: '20140300204' });
  assert.ok(!/<script>/.test(html));
  assert.match(html, /UDISE/);
});

test('review_document and save_to_drive are registered with the right risk', () => {
  const defs = TOOLS.DEFS || [];
  const rev = defs.find((d) => d.name === 'review_document');
  const save = defs.find((d) => d.name === 'save_to_drive');
  assert.ok(rev && rev.risk === 'read');
  assert.ok(save && save.risk === 'local' && save.needs.includes('google'));
});
