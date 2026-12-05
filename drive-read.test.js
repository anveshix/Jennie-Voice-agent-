'use strict';
const test = require('node:test');
const assert = require('node:assert');
const zlib = require('node:zlib');
const G = require('./docs/google.js');

/** A real (minimal) .docx: a zip with one deflated word/document.xml entry. */
function makeDocx(xml) {
  const name = Buffer.from('word/document.xml');
  const data = zlib.deflateRawSync(Buffer.from(xml));
  const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(xml.length, 22); local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(8, 10); central.writeUInt32LE(data.length, 20); central.writeUInt16LE(name.length, 28); central.writeUInt32LE(0, 42);
  const cdOffset = local.length + name.length + data.length;
  const eocd = Buffer.alloc(22); eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(1, 10); eocd.writeUInt32LE(central.length + name.length, 12); eocd.writeUInt32LE(cdOffset, 16);
  const buf = Buffer.concat([local, name, data, central, name, eocd]);
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);
}

function fakeDrive(files) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push(url);
    const u = new URL(url);
    const ok = (body, text) => ({ ok: true, status: 200, json: async () => body, text: async () => text, arrayBuffer: async () => text });
    if (u.pathname === '/drive/v3/files') {
      const query = u.searchParams.get('q');
      if (/mimeType='application\/vnd.google-apps.folder'/.test(query)) return ok({ files: [{ id: 'F_LET', name: '02_Official_Letters_&_CBSE_Compliance' }] });
      return ok({ files: files.filter(() => true) });
    }
    const m = u.pathname.match(/^\/drive\/v3\/files\/([^/]+)(\/export)?$/);
    if (m) {
      const f = files.find((x) => x.id === m[1]);
      if (m[2]) return ok(null, f.text);
      if (u.searchParams.get('alt') === 'media') return ok(null, f.bytes || f.text);
      return ok(f);
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };
  return { fetchImpl, calls };
}

test('search: scoped to a school folder, quotes escaped, mime filter excludes folders', async () => {
  const d = fakeDrive([{ id: 'a1', name: 'Circular', mimeType: 'application/vnd.google-apps.document', modifiedTime: '2026-11-20T10:00:00Z' }]);
  const g = G.createGoogle({ getToken: async () => 't', fetchImpl: d.fetchImpl });
  const r = await g.searchFiles("fee's notice", 'letters');
  assert.deepEqual(r.map((x) => x.id), ['a1']);
  const q = new URL(d.calls.at(-1)).searchParams.get('q');
  assert.match(q, /'F_LET' in parents/);
  assert.match(q, /fee\\'s notice/);
  assert.match(q, /mimeType!='application\/vnd.google-apps.folder'/);
});

test('read: Google Docs export, docx extraction, unreadable PDF explained, paging, PII masked', async () => {
  const xml = '<w:document><w:body><w:p><w:r><w:t>परिपत्र &amp; सूचना</w:t></w:r></w:p><w:p><w:r><w:t>Call 9876543210</w:t></w:r></w:p></w:body></w:document>';
  const d = fakeDrive([
    { id: 'doc', name: 'D', mimeType: 'application/vnd.google-apps.document', text: 'Aadhaar 1234 5678 9012 mail a@b.in ' + 'x'.repeat(100) },
    { id: 'dx', name: 'L.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', bytes: makeDocx(xml) },
    { id: 'pdf', name: 'P.pdf', mimeType: 'application/pdf' }
  ]);
  const g = G.createGoogle({ getToken: async () => 't', fetchImpl: d.fetchImpl });
  const doc = await g.readFile('doc', 0, 60);
  assert.ok(doc.more && doc.total > 60);
  assert.match(doc.text, /\[aadhaar hidden\]/);
  assert.match(doc.text, /\[email hidden\]/);
  const dx = await g.readFile('dx');
  assert.match(dx.text, /परिपत्र & सूचना/);
  assert.match(dx.text, /\[phone hidden\]/);
  const pdf = await g.readFile('pdf');
  assert.equal(pdf.readable, false);
});

test('scopes: drive.readonly only with the extended switch', () => {
  assert.doesNotMatch(G.scopeString(false), /readonly/);
  assert.match(G.scopeString(true), /drive\.readonly/);
});
