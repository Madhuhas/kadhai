import zlib from 'node:zlib';

/**
 * A resume or a cover letter kept as Markdown, written as a Word file (.docx), with no model and no
 * dependency: the few Markdown marks the Job hunt kit uses, laid out the way resume.html shows them.
 *
 * Built for applicant tracking systems: one column, no tables, no text boxes, contact details as plain
 * text in the body (not a page header), real Word bullets, standard fonts. Dates sit on the right of an
 * entry through a tab stop, so the text still reads "Title, Company  Jan 2024 - Present" in order.
 *
 *   # Name                       -> large name
 *   the first paragraph after it -> the contact line
 *   ## Section                   -> section heading with a rule under it
 *   ### Title, Company | dates   -> bold entry, the part after the last " | " on the right
 *   - bullet                     -> bullet
 *   **bold**, *italic*, [text](https://...) inside any line
 */

const ACCENT = '3D5A80';
const NAME_COLOUR = '233D5C';
const PAGE = { width: 12240, height: 15840, margin: 720 }; // US Letter, half-inch margins, in twentieths of a point
const TEXT_WIDTH = PAGE.width - 2 * PAGE.margin;

const xml = (s) =>
  String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    // Characters XML 1.0 does not allow at all.
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '');

/** Markdown without its <!-- comments -->, removed until none is left (a nested one cannot re-form one). */
export function stripComments(text) {
  let s = String(text ?? '');
  for (let prev = ''; prev !== s; ) {
    prev = s;
    s = s.replace(/<!--[\s\S]*?-->/g, '');
  }
  return s.replace(/<!--[\s\S]*$/, ''); // an unclosed one hides the rest, as in HTML
}

/** A line's inline marks as runs: [{ text, bold, italic, link }]. */
function runsOf(line) {
  const runs = [];
  const re = /\*\*(.+?)\*\*|(?<![*\w])\*([^*]+)\*(?!\*)|\[([^\]]+)\]\(((?:https?:|mailto:)[^)\s]+)\)/g;
  let at = 0;
  for (const m of line.matchAll(re)) {
    if (m.index > at) runs.push({ text: line.slice(at, m.index) });
    if (m[1] !== undefined) runs.push({ text: m[1], bold: true });
    else if (m[2] !== undefined) runs.push({ text: m[2], italic: true });
    else runs.push({ text: m[3], link: m[4] });
    at = m.index + m[0].length;
  }
  if (at < line.length) runs.push({ text: line.slice(at) });
  return runs;
}

/**
 * Turns Markdown into the body of word/document.xml. `links` collects the hyperlink addresses, which
 * Word keeps as relationships of the document.
 */
function body(md, links) {
  const run = (r, base = {}) => {
    const bold = r.bold || base.bold;
    const italic = r.italic || base.italic;
    const props = [
      bold ? '<w:b/>' : '',
      italic ? '<w:i/>' : '',
      base.color || r.link ? `<w:color w:val="${base.color ?? '1F4E79'}"/>` : '',
      base.size ? `<w:sz w:val="${base.size}"/><w:szCs w:val="${base.size}"/>` : '',
      base.caps ? '<w:caps/>' : '',
      base.spacing ? `<w:spacing w:val="${base.spacing}"/>` : '',
      r.link ? '<w:u w:val="single"/>' : '',
    ].join('');
    // Tabs inside a run are real tab characters in Word.
    const parts = r.text.split('\t').map((t) => `<w:t xml:space="preserve">${xml(t)}</w:t>`).join('<w:tab/>');
    const text = `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}${parts}</w:r>`;
    if (!r.link) return text;
    links.push(r.link);
    return `<w:hyperlink r:id="rLink${links.length}" w:history="1">${text}</w:hyperlink>`;
  };
  const para = (runs, { style = {}, pPr = '' } = {}) => `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ''}${runs.map((r) => run(r, style)).join('')}</w:p>`;
  const out = [];
  let afterName = false;
  for (const raw of stripComments(md).split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (!line.trim()) continue;
    const head = /^(#{1,3})\s+(.*)$/.exec(line);
    const bullet = /^\s*[-*]\s+(.*)$/.exec(line);
    if (head && head[1] === '#') {
      out.push(para(runsOf(head[2]), { style: { bold: true, size: 40, color: NAME_COLOUR }, pPr: '<w:spacing w:before="0" w:after="40"/>' }));
      afterName = true;
      continue;
    }
    if (afterName && !head && !bullet) {
      // The contact line: plain text in the body, where every tracking system reads it.
      out.push(para(runsOf(line), { style: { color: '444444' }, pPr: '<w:spacing w:after="120"/>' }));
      afterName = false;
      continue;
    }
    afterName = false;
    if (head && head[1] === '##') {
      out.push(para(runsOf(head[2]), {
        style: { bold: true, size: 23, color: ACCENT, caps: true, spacing: 20 },
        pPr: `<w:keepNext/><w:pBdr><w:bottom w:val="single" w:sz="8" w:space="1" w:color="${ACCENT}"/></w:pBdr><w:spacing w:before="200" w:after="60"/>`,
      }));
    } else if (head) {
      // "### Title, Company | Jan 2024 - Present": the dates go to the right margin.
      const at = head[2].lastIndexOf(' | ');
      const left = at < 0 ? head[2] : head[2].slice(0, at);
      const right = at < 0 ? '' : head[2].slice(at + 3);
      const runs = [...runsOf(left).map((r) => ({ ...r, bold: true })), ...(right ? [{ text: '\t' }, ...runsOf(right).map((r) => ({ ...r, color: true }))] : [])];
      out.push(`<w:p><w:pPr><w:keepNext/><w:tabs><w:tab w:val="right" w:pos="${TEXT_WIDTH}"/></w:tabs><w:spacing w:before="120" w:after="20"/></w:pPr>${runs.map((r) => (r.color ? run(r, { color: '555555' }) : run(r))).join('')}</w:p>`);
    } else if (bullet) {
      out.push(para(runsOf(bullet[1]), { pPr: '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr><w:spacing w:after="20"/>' }));
    } else {
      out.push(para(runsOf(line), { pPr: '<w:spacing w:after="60"/>' }));
    }
  }
  return out.join('');
}

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

/** The Word file for this Markdown, as bytes. `title` goes into the file's properties. */
export function markdownToDocx(md, { title = '' } = {}) {
  const links = [];
  const content = body(md, links);
  const files = {
    '[Content_Types].xml':
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>',
    '_rels/.rels':
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>',
    'docProps/core.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${xml(title)}</dc:title><dc:creator>${xml(title.split(' - ')[0])}</dc:creator></cp:coreProperties>`,
    'word/_rels/document.xml.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rNumbering" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>${links.map((l, i) => `<Relationship Id="rLink${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${xml(l)}" TargetMode="External"/>`).join('')}</Relationships>`,
    'word/styles.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="21"/><w:szCs w:val="21"/><w:color w:val="1D1D1D"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="252" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>`,
    'word/numbering.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering ${NS}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="360" w:hanging="220"/></w:pPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`,
    'word/document.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${NS}><w:body>${content || '<w:p/>'}<w:sectPr><w:pgSz w:w="${PAGE.width}" w:h="${PAGE.height}"/><w:pgMar w:top="${PAGE.margin}" w:right="${PAGE.margin}" w:bottom="${PAGE.margin}" w:left="${PAGE.margin}" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr></w:body></w:document>`,
  };
  return zip(Object.entries(files).map(([name, text]) => [name, Buffer.from(text, 'utf8')]));
}

// ---------------------------------------------------------------- a small zip writer (deflate, no extras)

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (bytes) => {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

/** [[name, bytes]] -> one zip file. Fixed time stamps, so the same input gives the same bytes. */
export function zip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  const DOS_TIME = 0;
  const DOS_DATE = (2026 - 1980) << 9 | 1 << 5 | 1; // 2026-01-01
  for (const [name, data] of entries) {
    const nameBytes = Buffer.from(name, 'utf8');
    const packed = zlib.deflateRawSync(data);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // names are UTF-8
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4); // made by
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, packed);
    centrals.push(central, nameBytes);
    offset += 30 + nameBytes.length + packed.length;
  }
  const centralSize = centrals.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, end]);
}
