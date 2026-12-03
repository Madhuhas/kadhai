import { zip } from './docx.js';

/**
 * A Markdown table as an Excel workbook (.xlsx), with no model and no dependency: the application
 * tracker (applications.md) opens in Excel, Numbers, LibreOffice or Google Sheets with a bold, frozen
 * header row, a filter on every column and widths that fit. A [text](https://...) cell becomes a link.
 *
 * Only the first table of the text is used. Numbers stay text: a date like 2026-12-02 or a phone number
 * must reach the sheet exactly as written.
 */

const xml = (s) =>
  String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '');

const MAX_ROWS = 5000;
const MAX_COLS = 26;

/**
 * One table line's cells. A bar splits cells unless escaped (\|), and \\ is one backslash, so
 * escapeCell(text) always reads back as text. Any other backslash is kept as written (C:\path).
 */
function cellsOf(line) {
  const parts = [''];
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '\\' && (line[i + 1] === '|' || line[i + 1] === '\\')) parts[parts.length - 1] += line[++i];
    else if (c === '|') parts.push('');
    else parts[parts.length - 1] += c;
  }
  // "| a | b |": the empty text before the first bar and after the last one is not a cell.
  const cells = parts.slice(1).map((p) => p.trim());
  if (cells.length > 1 && cells.at(-1) === '') cells.pop();
  return cells;
}

/** Text made safe to put in one table cell: bars and backslashes escaped, read back by tableRows. */
export const escapeCell = (text) => String(text).replace(/[\\|]/g, '\\$&');

/** The first Markdown table's rows, as arrays of cell text (the separator row left out). */
export function tableRows(md) {
  const rows = [];
  let started = false;
  for (const raw of String(md).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line.startsWith('|')) {
      if (started) break;
      continue;
    }
    started = true;
    if (/^\|[\s:|-]+\|?$/.test(line)) continue; // |---|---|
    rows.push(cellsOf(line).slice(0, MAX_COLS));
    if (rows.length >= MAX_ROWS) break;
  }
  return rows;
}

const column = (i) => String.fromCharCode(65 + i); // A..Z: MAX_COLS keeps it to one letter
const plain = (s) => s.replace(/\*\*(.+?)\*\*/g, '$1').replace(/(?<![*\w])\*([^*]+)\*/g, '$1').replace(/`([^`]*)`/g, '$1');

/** One sheet named `sheet` holding the first table in `md`, as .xlsx bytes. */
export function tableToXlsx(md, { sheet = 'Sheet1' } = {}) {
  const rows = tableRows(md);
  const width = Math.max(1, ...rows.map((r) => r.length));
  const widths = Array.from({ length: width }, () => 8);
  const cells = rows.map((row, r) =>
    Array.from({ length: width }, (_, c) => {
      const raw = row[c] ?? '';
      // [text](https://...), or a bare web address (agents often write the link that way).
      const link = /^\[([^\]]*)\]\(((?:https?:|mailto:)[^)\s]+)\)$/.exec(raw) ?? (/^https?:\/\/\S+$/i.test(raw) ? [raw, 'link', raw] : null);
      const text = plain(link ? link[1] || link[2] : raw);
      widths[c] = Math.min(60, Math.max(widths[c], text.length + 2));
      const ref = `${column(c)}${r + 1}`;
      const style = r === 0 ? ' s="1"' : link ? ' s="2"' : '';
      if (link) {
        // A formula keeps the link working in Excel, LibreOffice and Sheets, with no relationship part.
        const url = link[2].replace(/"/g, '""');
        const label = text.replace(/"/g, '""');
        return `<c r="${ref}" t="str"${style}><f>${xml(`HYPERLINK("${url}","${label}")`)}</f><v>${xml(text)}</v></c>`;
      }
      return text ? `<c r="${ref}" t="inlineStr"${style}><is><t xml:space="preserve">${xml(text)}</t></is></c>` : '';
    }).join(''),
  );
  const last = `${column(width - 1)}${Math.max(1, rows.length)}`;
  const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0">${rows.length > 1 ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' : ''}</sheetView></sheetViews><cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${cells.map((c, r) => `<row r="${r + 1}">${c}</row>`).join('')}</sheetData>${rows.length > 1 ? `<autoFilter ref="A1:${last}"/>` : ''}</worksheet>`;
  const name = xml(String(sheet).replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Sheet1');
  const files = {
    '[Content_Types].xml':
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>',
    '_rels/.rels':
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    'xl/workbook.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${name}" sheetId="1" r:id="rId1"/></sheets>${rows.length > 1 ? `<definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">'${name.replace(/'/g, "''")}'!$A$1:$${column(width - 1)}$${rows.length}</definedName></definedNames>` : ''}</workbook>`,
    'xl/_rels/workbook.xml.rels':
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': sheetXml,
    // Styles: 0 plain, 1 the header (bold, white on blue), 2 a link (blue, underlined).
    'xl/styles.xml':
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><u/><sz val="11"/><color rgb="FF1F4E79"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF3D5A80"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>',
  };
  return zip(Object.entries(files).map(([n, text]) => [n, Buffer.from(text, 'utf8')]));
}
