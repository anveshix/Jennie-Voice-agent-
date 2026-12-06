/**
 * Google Calendar + Gmail over REST with the owner's own OAuth token (the same
 * Google sign-in used for Drive). Read access to calendar and mail metadata;
 * mail can only be saved as a DRAFT — Jenni has no send scope.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.JENNI_GOOGLE = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SCOPES = {
    drive: 'https://www.googleapis.com/auth/drive.file',
    driveRead: 'https://www.googleapis.com/auth/drive.readonly',
    calendar: 'https://www.googleapis.com/auth/calendar.events',
    gmailRead: 'https://www.googleapis.com/auth/gmail.readonly',
    gmailCompose: 'https://www.googleapis.com/auth/gmail.compose'
  };
  const scopeString = (extended) => (extended ? Object.values(SCOPES) : [SCOPES.drive]).join(' ');

  /* The three folders Jenni is allowed to treat as "my school files" (AGENTS.md). */
  const SCHOOL_FOLDERS = [
    { key: 'academic', name: '01_Academic_Lesson_Plans_&_NCERT_Notes', hint: /lesson|plan|ncert|notes|पाठ|नोट्स/i },
    { key: 'letters', name: '02_Official_Letters_&_CBSE_Compliance', hint: /letter|circular|cbse|notice|compliance|परिपत्र|पत्र|सूचना/i },
    { key: 'results', name: '03_SA1_Result_Diagnostics_&_Remediation', hint: /sa1|result|marks|remed|diagnos|रिज़ल्ट|परिणाम|अंक/i }
  ];
  const DOC_MIME = 'application/vnd.google-apps.document';
  const SHEET_MIME = 'application/vnd.google-apps.spreadsheet';
  const SLIDE_MIME = 'application/vnd.google-apps.presentation';
  const FOLDER_MIME = 'application/vnd.google-apps.folder';
  const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  /** Drive query strings are single-quoted; escape the two characters that break out. */
  const q = (v) => String(v).replace(/\\/g, '\\\\').replace(/'/g, "\\'");

  /**
   * Text out of a .docx without a library: a docx is a zip whose word/document.xml
   * holds the body. Walk the central directory, inflate that one entry, drop tags.
   */
  async function docxText(buffer) {
    const b = new Uint8Array(buffer);
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    let eocd = -1;
    for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i -= 1) { if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; } }
    if (eocd < 0) throw new Error('Ye .docx file padhi nahi ja saki.');
    let p = dv.getUint32(eocd + 16, true);
    const count = dv.getUint16(eocd + 10, true);
    for (let n = 0; n < count && dv.getUint32(p, true) === 0x02014b50; n += 1) {
      const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
      const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
      const off = dv.getUint32(p + 42, true);
      const name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nlen));
      p += 46 + nlen + xlen + clen;
      if (name !== 'word/document.xml') continue;
      const start = off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true);
      const raw = b.subarray(start, start + csize);
      let bytes = raw;
      if (method === 8) bytes = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
      else if (method !== 0) throw new Error('Is .docx ka compression support nahi hai.');
      const xml = new TextDecoder().decode(bytes);
      return xml.replace(/<\/w:p>/g, '\n').replace(/<w:tab\/>/g, '\t').replace(/<w:br\/>/g, '\n').replace(/<[^>]+>/g, '')
        .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
        .replace(/\n{3,}/g, '\n\n').trim();
    }
    throw new Error('Ye .docx file padhi nahi ja saki.');
  }

  /** S5 (zero-trust privacy): identifiers that must never leave for a model provider. */
  function maskPii(text) {
    return String(text)
      .replace(/\b\d{4}[ -]?\d{4}[ -]?\d{4}\b/g, '[aadhaar hidden]')
      .replace(/(?<!\d)(?:\+?91[ -]?)?[6-9]\d{4}[ -]?\d{5}(?!\d)/g, '[phone hidden]')
      .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email hidden]');
  }

  const istOffset = '+05:30';
  const toIso = (s) => (/[zZ]|[+-]\d{2}:\d{2}$/.test(s) ? s : s + (s.length === 16 ? ':00' : '') + istOffset);

  function createGoogle({ getToken, fetchImpl }) {
    const f = fetchImpl || (typeof fetch !== 'undefined' ? fetch.bind(globalThis) : null);
    async function call(url, init) {
      const token = await getToken();
      const res = await f(url, Object.assign({}, init, { headers: Object.assign({ Authorization: 'Bearer ' + token }, (init && init.headers) || {}) }));
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        if (res.status === 401) { const e = new Error('Google token expire ho gaya — Drive tab me phir Connect karo.'); e.code = 'AUTH'; throw e; }
        if (res.status === 403) throw new Error('Google ne permission nahi di (Calendar/Gmail access on karo: Drive tab → Calendar & Gmail).');
        throw new Error((body && body.error && (body.error.message || body.error)) || `Google HTTP ${res.status}`);
      }
      return body;
    }

    async function raw(url) {
      const token = await getToken();
      const res = await f(url, { headers: { Authorization: 'Bearer ' + token } });
      if (!res.ok) {
        if (res.status === 401) { const e = new Error('Google token expire ho gaya — Drive tab me phir Connect karo.'); e.code = 'AUTH'; throw e; }
        if (res.status === 403) throw new Error('Drive padhne ki permission nahi hai (Drive tab → Calendar & Gmail on karo, phir Connect).');
        if (res.status === 404) throw new Error('Ye file Drive me nahi mili.');
        throw new Error('Drive HTTP ' + res.status);
      }
      return res;
    }
    const FIELDS = 'files(id,name,mimeType,modifiedTime,webViewLink,parents)';
    const brief = (x) => ({ id: x.id, name: x.name, type: x.mimeType, modified: (x.modifiedTime || '').slice(0, 10), link: x.webViewLink || '' });
    const folderIds = {};
    async function schoolFolderId(entry) {
      if (folderIds[entry.key]) return folderIds[entry.key];
      const list = await call('https://www.googleapis.com/drive/v3/files?' + new URLSearchParams({ q: `name='${q(entry.name)}' and mimeType='${FOLDER_MIME}' and trashed=false`, fields: 'files(id,name)', pageSize: '1' }));
      const hit = (list.files || [])[0];
      if (hit) folderIds[entry.key] = hit.id;
      return hit ? hit.id : '';
    }

    async function upload(meta, html) {
      const token = await getToken();
      const boundary = 'jenni' + Math.random().toString(36).slice(2);
      const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\nContent-Type: text/html; charset=UTF-8\r\n\r\n${html}\r\n--${boundary}--`;
      const res = await f('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink,parents', {
        method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'multipart/related; boundary=' + boundary }, body
      });
      const out = await res.json().catch(() => null);
      return { ok: res.ok, status: res.status, out };
    }
    async function appFolder() {
      if (folderIds.app) return folderIds.app;
      const found = await call('https://www.googleapis.com/drive/v3/files?' + new URLSearchParams({ q: `name='Jenni Documents' and mimeType='${FOLDER_MIME}' and trashed=false`, fields: 'files(id)', pageSize: '1' }));
      if (found.files && found.files[0]) return (folderIds.app = found.files[0].id);
      const made = await call('https://www.googleapis.com/drive/v3/files?fields=id', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Jenni Documents', mimeType: FOLDER_MIME }) });
      return (folderIds.app = made.id);
    }

    return {
      /**
       * Save formatted HTML as a native Google Doc. Tries the named school folder first;
       * if Drive refuses (folder missing, or not writable with this sign-in), it goes to
       * "Jenni Documents" instead and says so.
       */
      async createDoc({ title, html, folder }) {
        const name = String(title || 'Jenni document').slice(0, 120);
        const entry = SCHOOL_FOLDERS.find((x) => x.key === folder);
        let parent = '', where = '';
        if (entry) { try { parent = await schoolFolderId(entry); where = entry.name; } catch (e) { parent = ''; } }
        if (parent) {
          const r = await upload({ name, mimeType: DOC_MIME, parents: [parent] }, html);
          if (r.ok) return { id: r.out.id, link: r.out.webViewLink || '', folder: where };
          if (r.status === 401) { const e = new Error('Google token expire ho gaya — Drive tab me phir Connect karo.'); e.code = 'AUTH'; throw e; }
        }
        const r = await upload({ name, mimeType: DOC_MIME, parents: [await appFolder()] }, html);
        if (!r.ok) {
          if (r.status === 401) { const e = new Error('Google token expire ho gaya — Drive tab me phir Connect karo.'); e.code = 'AUTH'; throw e; }
          throw new Error('Drive ne document save nahi kiya (' + r.status + ').');
        }
        return { id: r.out.id, link: r.out.webViewLink || '', folder: 'Jenni Documents', fallback: Boolean(entry) };
      },
      /** Search the owner's Drive; `folder` is a school-folder key (academic|letters|results) or empty for everywhere. */
      async searchFiles(query, folder, max = 8) {
        const terms = String(query || '').trim().slice(0, 120);
        const parts = ['trashed=false', `mimeType!='${FOLDER_MIME}'`];
        if (terms) parts.push(`(name contains '${q(terms)}' or fullText contains '${q(terms)}')`);
        const entry = SCHOOL_FOLDERS.find((x) => x.key === folder);
        if (entry) {
          const id = await schoolFolderId(entry);
          if (!id) throw new Error(`Drive me "${entry.name}" folder nahi mila.`);
          parts.push(`'${id}' in parents`);
        }
        const data = await call('https://www.googleapis.com/drive/v3/files?' + new URLSearchParams({ q: parts.join(' and '), fields: FIELDS, orderBy: 'modifiedTime desc', pageSize: String(Math.min(Math.max(max, 1), 15)) }));
        return (data.files || []).map(brief);
      },
      /** Plain text of one file: Docs/Slides export, Sheets as CSV, text files and .docx directly. */
      async readFile(id, offset = 0, limit = 5000) {
        const meta = await call(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?fields=id,name,mimeType,size,webViewLink`);
        let text;
        const base = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}`;
        if (meta.mimeType === DOC_MIME || meta.mimeType === SLIDE_MIME) text = await (await raw(`${base}/export?mimeType=text/plain`)).text();
        else if (meta.mimeType === SHEET_MIME) text = await (await raw(`${base}/export?mimeType=text/csv`)).text();
        else if (meta.mimeType === DOCX_MIME) text = await docxText(await (await raw(`${base}?alt=media`)).arrayBuffer());
        else if (/^text\//.test(meta.mimeType) || /\.(md|csv|txt|json)$/i.test(meta.name || '')) text = await (await raw(`${base}?alt=media`)).text();
        else return { name: meta.name, link: meta.webViewLink || '', readable: false, note: 'Is format (PDF/image) ka text yahan nahi padh sakti — link kholo.' };
        const total = text.length, start = Math.max(0, offset | 0);
        return { name: meta.name, link: meta.webViewLink || '', readable: true, total, offset: start, text: maskPii(text.slice(start, start + limit)), more: start + limit < total };
      },
      async events(days = 1, nowMs = Date.now()) {
        const min = new Date(nowMs).toISOString();
        const max = new Date(nowMs + Math.min(Math.max(days, 1), 14) * 86400000).toISOString();
        const q = new URLSearchParams({ timeMin: min, timeMax: max, singleEvents: 'true', orderBy: 'startTime', maxResults: '25' });
        const data = await call('https://www.googleapis.com/calendar/v3/calendars/primary/events?' + q);
        return (data.items || []).map((e) => ({
          title: e.summary || '(no title)',
          start: (e.start && (e.start.dateTime || e.start.date)) || '',
          end: (e.end && (e.end.dateTime || e.end.date)) || '',
          where: e.location || '',
          allDay: Boolean(e.start && e.start.date)
        }));
      },
      async createEvent({ title, start, end, description }) {
        const s = toIso(start);
        const e = end ? toIso(end) : new Date(Date.parse(s) + 3600000).toISOString();
        const body = { summary: title, description: description || '', start: { dateTime: s, timeZone: 'Asia/Kolkata' }, end: { dateTime: e, timeZone: 'Asia/Kolkata' } };
        const out = await call('https://www.googleapis.com/calendar/v3/calendars/primary/events', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        return { id: out.id, link: out.htmlLink };
      },
      async searchMail(query, max = 5) {
        const q = new URLSearchParams({ q: query, maxResults: String(Math.min(Math.max(max, 1), 10)) });
        const list = await call('https://gmail.googleapis.com/gmail/v1/users/me/messages?' + q);
        const ids = (list.messages || []).slice(0, 10);
        const out = [];
        for (const m of ids) {
          const msg = await call(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${m.id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`);
          const h = Object.fromEntries(((msg.payload && msg.payload.headers) || []).map((x) => [x.name.toLowerCase(), x.value]));
          out.push({ from: h.from || '', subject: h.subject || '', date: h.date || '', snippet: String(msg.snippet || '').slice(0, 200) });
        }
        return out;
      },
      async createDraft({ to, subject, body }) {
        const safe = (s) => String(s).replace(/[\r\n]+/g, ' ');
        const mime = [`To: ${safe(to)}`, `Subject: =?UTF-8?B?${toBase64(safe(subject))}?=`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', toBase64(String(body))].join('\r\n');
        const raw = toBase64(mime).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
        const out = await call('https://gmail.googleapis.com/gmail/v1/users/me/drafts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: { raw } }) });
        return { id: out.id };
      }
    };
  }

  function toBase64(s) {
    if (typeof Buffer !== 'undefined') return Buffer.from(String(s), 'utf8').toString('base64');
    const bytes = new TextEncoder().encode(String(s));
    let bin = ''; bytes.forEach((b) => { bin += String.fromCharCode(b); });
    return btoa(bin);
  }

  return { SCOPES, SCHOOL_FOLDERS, scopeString, createGoogle, docxText, maskPii };
});
