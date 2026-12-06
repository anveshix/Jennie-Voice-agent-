/**
 * Document writer for the phone app.
 *
 * The chat runs in a browser with no server, so a Word file is built here as a
 * real .docx: an OOXML package (zip) with document.xml + styles + core props.
 * No library, no network — a Blob handed straight to the download prompt.
 *
 * Two entry points:
 *   looksLikeDocRequest(text)  → "doc file banao", "word me do", "PDF chahiye"
 *   buildDocx(title, bodyText) → Blob
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.JENNI_DOCS = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

  const escapeXml = (value) => String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');

  /** Very small Markdown subset: #/## headings, - / * bullets, 1. lists, **bold**. */
  const isPipeRow = (line) => /^\s*\|.*\|\s*$/.test(line);
  const isPipeRule = (line) => /^\s*\|[\s:|-]+\|\s*$/.test(line) && /-/.test(line);

  function parseLines(text) {
    const raws = String(text || '').replace(/\r\n?/g, '\n').split('\n');
    const out = [];
    for (let i = 0; i < raws.length; i += 1) {
      if (isPipeRow(raws[i])) {                       // markdown table → one block
        const rows = [];
        while (i < raws.length && isPipeRow(raws[i])) {
          if (!isPipeRule(raws[i])) rows.push(raws[i].trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim()));
          i += 1;
        }
        i -= 1;
        out.push({ kind: 'table', rows });
      } else {
        out.push(parseLine(raws[i]));
      }
    }
    return out;
  }

  function parseLine(raw) {
    return [raw].map((raw) => {
        const line = raw.replace(/\s+$/, '');
        if (!line.trim()) return { kind: 'gap' };
        if (/^#{1,6}\s+/.test(line)) return { kind: 'heading', text: line.replace(/^#{1,6}\s+/, '') };
        if (/^\s*[-*•]\s+/.test(line)) return { kind: 'bullet', text: line.replace(/^\s*[-*•]\s+/, '') };
        if (/^\s*\d+[.)]\s+/.test(line)) return { kind: 'number', text: line.replace(/^\s*\d+[.)]\s+/, '') };
        return { kind: 'plain', text: line };
      })[0];
  }

  function run(text, bold) {
    const rpr = '<w:rPr>' + (bold ? '<w:b/>' : '') + '<w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr>';
    // split **bold** runs so emphasis survives without a full Markdown parser
    const parts = String(text).split(/(\*\*[^*]+\*\*)/g).filter(Boolean);
    return parts.map((part) => {
      const isBold = bold || /^\*\*[^*]+\*\*$/.test(part);
      const clean = isBold ? part.replace(/^\*\*|\*\*$/g, '') : part;
      return `<w:r>${rpr.replace(bold ? '' : '<w:b/>', '')}<w:t xml:space="preserve">${escapeXml(clean)}</w:t></w:r>`;
    }).join('');
  }

  function table(rows) {
    const cols = Math.max(...rows.map((r) => r.length));
    const border = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((b) => `<w:${b} w:val="single" w:sz="4" w:space="0" w:color="808080"/>`).join('');
    const cell = (text, head) => `<w:tc><w:tcPr><w:tcW w:w="${Math.floor(9000 / cols)}" w:type="dxa"/></w:tcPr><w:p>${run(text, head)}</w:p></w:tc>`;
    const trs = rows.map((r, i) => '<w:tr>' + Array.from({ length: cols }, (_, c) => cell(r[c] || '', i === 0)).join('') + '</w:tr>').join('');
    return `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders>${border}</w:tblBorders></w:tblPr>${trs}</w:tbl><w:p/>`;
  }

  function para(entry) {
    if (entry.kind === 'table') return table(entry.rows);
    if (entry.kind === 'gap') return '<w:p/>';
    if (entry.kind === 'heading') {
      return '<w:p><w:pPr><w:spacing w:before="240" w:after="120"/></w:pPr>' + run(entry.text, true) + '</w:p>';
    }
    if (entry.kind === 'bullet' || entry.kind === 'number') {
      const mark = entry.kind === 'bullet' ? '•' : '1.';
      return '<w:p><w:pPr><w:ind w:left="360" w:hanging="220"/></w:pPr>'
        + run(mark + ' ' + entry.text) + '</w:p>';
    }
    return '<w:p>' + run(entry.text) + '</w:p>';
  }

  function buildDocument(title, text) {
    const entries = parseLines(text);
    const body = (title ? [{ kind: 'heading', text: title }, { kind: 'gap' }] : [])
      .concat(entries)
      .map(para)
      .join('');
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="${W_NS}">
  <w:body>
    ${body}
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/>
    </w:sectPr>
  </w:body>
</w:document>`;
  }

  const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
</Types>`;

  const ROOT_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
</Relationships>`;

  const DOC_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="${W_NS}">
  <w:docDefaults>
    <w:rPrDefault><w:rPr>
      <w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Nirmala UI" w:eastAsia="Calibri"/>
      <w:sz w:val="24"/><w:szCs w:val="24"/>
    </w:rPr></w:rPrDefault>
    <w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
</w:styles>`;

  /* ── a tiny zip writer (deflate is not allowed on this path: stored only) ── */

  function crc32(bytes) {
    let table = crc32.table;
    if (!table) {
      table = crc32.table = new Uint32Array(256);
      for (let i = 0; i < 256; i += 1) {
        let c = i;
        for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        table[i] = c >>> 0;
      }
    }
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i += 1) crc = table[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  }

  function zip(files) {
    const encoder = new TextEncoder();
    const chunks = [];
    const central = [];
    let offset = 0;

    files.forEach((file) => {
      const nameBytes = encoder.encode(file.name);
      const data = typeof file.data === 'string' ? encoder.encode(file.data) : file.data;
      const crc = crc32(data);

      const local = new Uint8Array(30 + nameBytes.length);
      const lv = new DataView(local.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);          // version needed
      lv.setUint16(6, 0x0800, true);      // UTF-8 flag
      lv.setUint16(8, 0, true);           // stored
      lv.setUint32(14, crc, true);
      lv.setUint32(18, data.length, true);
      lv.setUint32(22, data.length, true);
      lv.setUint16(26, nameBytes.length, true);
      local.set(nameBytes, 30);

      chunks.push(local, data);

      const dir = new Uint8Array(46 + nameBytes.length);
      const dv = new DataView(dir.buffer);
      dv.setUint32(0, 0x02014b50, true);
      dv.setUint16(4, 20, true);
      dv.setUint16(6, 20, true);
      dv.setUint16(8, 0x0800, true);
      dv.setUint16(10, 0, true);
      dv.setUint32(16, crc, true);
      dv.setUint32(20, data.length, true);
      dv.setUint32(24, data.length, true);
      dv.setUint16(28, nameBytes.length, true);
      dv.setUint32(42, offset, true);
      dir.set(nameBytes, 46);
      central.push(dir);

      offset += local.length + data.length;
    });

    const centralSize = central.reduce((sum, part) => sum + part.length, 0);
    const end = new Uint8Array(22);
    const ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);

    return new Blob(chunks.concat(central, [end]), {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    });
  }

  /** Build a .docx Blob from plain text (Markdown-lite: #, -, 1., **bold**). */
  function buildDocx(title, text) {
    const core = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties"
  xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/"
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <dc:title>${escapeXml(title || 'Document')}</dc:title>
  <dc:creator>Jenni</dc:creator>
  <cp:lastModifiedBy>Jenni</cp:lastModifiedBy>
  <dcterms:created xsi:type="dcterms:W3CDTF">${new Date().toISOString()}</dcterms:created>
</cp:coreProperties>`;

    return zip([
      { name: '[Content_Types].xml', data: CONTENT_TYPES },
      { name: '_rels/.rels', data: ROOT_RELS },
      { name: 'word/document.xml', data: buildDocument(title, text) },
      { name: 'word/_rels/document.xml.rels', data: DOC_RELS },
      { name: 'word/styles.xml', data: STYLES },
      { name: 'docProps/core.xml', data: core }
    ]);
  }

  const DOC_WORDS = /\b(docx?|word file|word me|word mein|ms word|pdf|txt|text file|markdown|md file|csv|json file|html file|file banao|file bana do|file chahiye|download karna|document banao|document chahiye|application likho|letter likho|resume banao)\b/i;

  /**
   * Is the reply itself a document? Header + formal body + signature lines is a
   * letter/application regardless of what the user typed, so the download
   * button can appear even when no trigger word was used.
   */
  function looksLikeDocumentText(text) {
    const value = String(text || '');
    if (value.length < 140) return false;
    const formalHeader = /(respected (sir|madam)|dear (sir|madam)|to\s*\n\s*the principal|subject\s*:)/i.test(value);
    const closing = /(yours (obediently|sincerely|faithfully)|thanking you|sincerely,|regards,)/i.test(value);
    const signature = /\[\s*(your )?name\s*\]|\[your full name\]/i.test(value);
    return (formalHeader && (closing || signature)) || (formalHeader && value.split('\n').length > 8);
  }

  /**
   * Does this message ask for a downloadable document?
   * Deliberately conservative: "write an email" stays in chat; "doc file banao"
   * or "word me do" produces a file.
   */
  function looksLikeDocRequest(text) {
    const value = String(text || '');
    if (!value || value.length > 900) return false;
    if (!DOC_WORDS.test(value)) return false;
    // a question about documents is not a request to make one
    if (/^(what|why|how|kya|kyun|kaise|kaun)\b/i.test(value.trim())) return false;
    return true;
  }

  /** Which file does the request ask for? docx unless they named a type. */
  function docFormatFor(request) {
    const value = String(request || '').toLowerCase();
    if (/\bcsv\b/.test(value)) return 'csv';
    if (/\bjson\b/.test(value)) return 'json';
    if (/\bhtml\b/.test(value)) return 'html';
    if (/\b(md|markdown)\b/.test(value)) return 'md';
    if (/\b(txt|text file|plain text)\b/.test(value)) return 'txt';
    return 'docx';
  }

  /** Plain-text files need no packaging at all. */
  function buildTextFile(title, text, format) {
    const body = format === 'csv' ? toCsv(text)
      : format === 'json' ? toJson(title, text)
        : format === 'html' ? toHtml(title, text)
          : String(text || '');
    const types = {
      txt: 'text/plain;charset=utf-8',
      md: 'text/markdown;charset=utf-8',
      csv: 'text/csv;charset=utf-8',
      json: 'application/json',
      html: 'text/html;charset=utf-8'
    };
    return new Blob([body], { type: types[format] || 'text/plain;charset=utf-8' });
  }

  function toCsv(text) {
    return String(text || '')
      .split('\n')
      .filter((line) => line.trim() && !/^\s*[#-]/.test(line))
      .map((line) => line.split(/\s*\|\s*|\t|,(?![^(]*\))/).map((cell) => {
        const clean = cell.replace(/^\s+|\s+$/g, '').replace(/\*\*/g, '');
        return /[",\n]/.test(clean) ? '"' + clean.replace(/"/g, '""') + '"' : clean;
      }).join(','))
      .join('\n');
  }

  function toJson(title, text) {
    return JSON.stringify({ title: title || 'Jenni document', generatedAt: new Date().toISOString(), text: String(text || '') }, null, 2);
  }

  function toHtml(title, text) {
    const safe = escapeXml(title || 'Jenni document');
    const body = String(text || '')
      .split(/\n{2,}/)
      .map((block) => {
        const heading = (block.match(/^#{1,6}\s+(.+)$/m) || [])[1];
        if (heading) return '<h2>' + escapeXml(heading.replace(/^#+\s*/, '')) + '</h2>';
        return '<p>' + escapeXml(block).replace(/\n/g, '<br>') + '</p>';
      })
      .join('\n');
    return '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n'
      + '<meta name="viewport" content="width=device-width,initial-scale=1">\n'
      + '<title>' + safe + '</title>\n'
      + '<style>body{font:16px/1.6 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;'
      + 'max-width:46rem;margin:2rem auto;padding:0 1rem;color:#111}h2{margin-top:1.6em}</style>\n'
      + '</head>\n<body>\n' + body + '\n</body>\n</html>\n';
  }

  /**
   * A formal office document as HTML, for conversion into a Google Doc: letterhead
   * (school name, address, UDISE / affiliation), a rule, a centred bold title, justified
   * body in a Devanagari-capable font, numbered points kept, signature block right-aligned.
   * Google Docs honours these inline styles on import.
   */
  function toFormalHtml(title, text, school) {
    const sc = school || {};
    const esc = escapeXml;
    const FONT = "'Noto Sans Devanagari','Nirmala UI','Mangal',Arial,sans-serif";
    const head = [];
    if (sc.name) head.push(`<p style="text-align:center;margin:0;font-family:${FONT};font-size:18pt;font-weight:bold;color:#1f2a44">${esc(sc.name)}</p>`);
    if (sc.address) head.push(`<p style="text-align:center;margin:0;font-family:${FONT};font-size:10.5pt;color:#444">${esc(sc.address)}</p>`);
    const ids = [sc.udise ? 'UDISE: ' + sc.udise : '', sc.affiliation ? 'CBSE Affiliation No.: ' + sc.affiliation : ''].filter(Boolean).join('  |  ');
    if (ids) head.push(`<p style="text-align:center;margin:0 0 4pt;font-family:${FONT};font-size:9.5pt;color:#555">${esc(ids)}</p>`);
    if (head.length) head.push('<hr style="border:0;border-top:1.5pt solid #1f2a44;margin:6pt 0 12pt">');
    const lines = String(text || '').replace(/\r/g, '').split('\n');
    const body = [];
    let list = null;
    const flush = () => { if (list) { body.push(`<${list.tag} style="font-family:${FONT};font-size:12pt;margin:0 0 8pt 18pt">${list.items.join('')}</${list.tag}>`); list = null; } };
    const inline = (t) => esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
    for (const raw of lines) {
      const line = raw.trimEnd();
      if (!line.trim()) { flush(); continue; }
      const h = /^#{1,6}\s+(.+)$/.exec(line);
      const num = /^\s*\d+[.)]\s+(.+)$/.exec(line);
      const bul = /^\s*[-*•]\s+(.+)$/.exec(line);
      if (num || bul) {
        const tag = num ? 'ol' : 'ul';
        if (!list || list.tag !== tag) { flush(); list = { tag, items: [] }; }
        list.items.push(`<li style="margin:0 0 4pt">${inline((num || bul)[1])}</li>`);
        continue;
      }
      flush();
      if (h) { body.push(`<p style="font-family:${FONT};font-size:13pt;font-weight:bold;margin:10pt 0 4pt">${inline(h[1])}</p>`); continue; }
      if (/^(विषय|subject|sub)\s*[:：-]/i.test(line)) { body.push(`<p style="font-family:${FONT};font-size:12pt;font-weight:bold;margin:8pt 0">${inline(line)}</p>`); continue; }
      if (/^(भवदीय|आपका|yours|sincerely|हस्ताक्षर|signature|principal|प्राचार्य)/i.test(line.trim())) { body.push(`<p style="font-family:${FONT};font-size:12pt;text-align:right;margin:0">${inline(line)}</p>`); continue; }
      body.push(`<p style="font-family:${FONT};font-size:12pt;text-align:justify;line-height:1.5;margin:0 0 6pt">${inline(line)}</p>`);
    }
    flush();
    const heading = title ? `<p style="text-align:center;font-family:${FONT};font-size:15pt;font-weight:bold;text-decoration:underline;margin:6pt 0 12pt">${esc(title)}</p>` : '';
    return '<!doctype html><html><head><meta charset="utf-8"><title>' + esc(title || 'Document') + '</title></head><body>' + head.join('') + heading + body.join('') + '</body></html>';
  }

  /** A safe, human filename: "Leave application 23 Nov 2026.docx" */
  function docFileName(title, format) {
    const ext = format || 'docx';
    const base = String(title || 'Jenni document')
      .replace(/[\\/:*?"<>|]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60) || 'Jenni document';
    return base + '.' + ext;
  }

  /** One call the app can use: right blob + right name for this request. */
  function buildFile(title, text, request) {
    const format = docFormatFor(request);
    const blob = format === 'docx' ? buildDocx(title, text) : buildTextFile(title, text, format);
    return { blob, format, name: docFileName(title, format) };
  }

  return {
    toFormalHtml,
    buildDocx, buildFile, buildTextFile, docFormatFor, docFileName,
    looksLikeDocRequest, looksLikeDocumentText, parseLines, crc32, escapeXml
  };
});
