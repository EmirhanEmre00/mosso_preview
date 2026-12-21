import { deflateRawSync, inflateRawSync, crc32 } from 'node:zlib';
import { check } from './kit.mjs';

/* Reads and writes simple tables as CSV and as Excel workbooks with one sheet. */
const escapeXml = (value) =>
  String(value)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
const unescapeXml = (value) =>
  value
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');

/* A spreadsheet runs text that starts like a formula, so such text is quoted in CSV files. */
export function toCsv(rows) {
  const cell = (value) => {
    if (value === null || value === undefined) return '';
    if (typeof value === 'number') return String(value).replace('.', ',');
    let out = String(value);
    if (/^[=+\-@\t\r]/.test(out)) out = "'" + out;
    return /[;"\n\r]/.test(out) ? `"${out.replace(/"/g, '""')}"` : out;
  };
  return '\ufeff' + rows.map((row) => row.map(cell).join(';')).join('\r\n');
}

export function fromCsv(input) {
  const body = input.replace(/^\ufeff/, '');
  const first = body.split('\n', 1)[0];
  const mark = [';', '\t', ','].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const rows = [];
  let row = [],
    cell = '',
    quoted = false;
  const endRow = () => {
    row.push(cell);
    if (row.some((value) => value.trim())) rows.push(row);
    row = [];
    cell = '';
  };
  for (let i = 0; i < body.length; i++) {
    const char = body[i];
    if (quoted) {
      if (char !== '"') cell += char;
      else if (body[i + 1] === '"') cell += body[++i];
      else quoted = false;
    } else if (char === '"' && cell === '') quoted = true;
    else if (char === mark) {
      row.push(cell);
      cell = '';
    } else if (char === '\n') endRow();
    else if (char !== '\r') cell += char;
  }
  endRow();
  return rows.map((line) => line.map((value) => value.trim().replace(/^'(?=[=+\-@])/, '')));
}

function zip(files) {
  const parts = [],
    directory = [];
  let offset = 0;
  for (const [name, content] of files) {
    const label = Buffer.from(name),
      raw = Buffer.from(content),
      data = deflateRawSync(raw);
    const head = Buffer.alloc(26);
    head.writeUInt16LE(20, 0);
    head.writeUInt16LE(0x0800, 2);
    head.writeUInt16LE(8, 4);
    head.writeUInt16LE(0x21, 8);
    head.writeUInt32LE(crc32(raw), 10);
    head.writeUInt32LE(data.length, 14);
    head.writeUInt32LE(raw.length, 18);
    head.writeUInt16LE(label.length, 22);
    const local = Buffer.concat([Buffer.from('PK\x03\x04'), head, label, data]);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(offset, 10);
    directory.push(Buffer.concat([Buffer.from('PK\x01\x02\x14\x00'), head, tail, label]));
    parts.push(local);
    offset += local.length;
  }
  const index = Buffer.concat(directory),
    end = Buffer.alloc(18);
  end.writeUInt16LE(files.length, 4);
  end.writeUInt16LE(files.length, 6);
  end.writeUInt32LE(index.length, 8);
  end.writeUInt32LE(offset, 12);
  return Buffer.concat([...parts, index, Buffer.from('PK\x05\x06'), end]);
}

function unzip(buffer, wanted) {
  let end = buffer.length - 22;
  while (end >= 0 && buffer.readUInt32LE(end) !== 0x06054b50) end--;
  check(end >= 0, 'Excel dosyası okunamadı.');
  const files = new Map();
  let at = buffer.readUInt32LE(end + 16);
  for (let i = 0; i < buffer.readUInt16LE(end + 10); i++) {
    check(buffer.readUInt32LE(at) === 0x02014b50, 'Excel dosyası okunamadı.');
    const method = buffer.readUInt16LE(at + 10),
      packed = buffer.readUInt32LE(at + 20),
      labelSize = buffer.readUInt16LE(at + 28),
      local = buffer.readUInt32LE(at + 42),
      name = buffer.toString('utf8', at + 46, at + 46 + labelSize);
    if (wanted.test(name)) {
      const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
      const data = buffer.subarray(start, start + packed);
      // The limit stops a small file from unpacking into gigabytes.
      files.set(
        name,
        (method === 8 ? inflateRawSync(data, { maxOutputLength: 40_000_000 }) : data).toString(),
      );
    }
    at += 46 + labelSize + buffer.readUInt16LE(at + 30) + buffer.readUInt16LE(at + 32);
  }
  return files;
}

const letters = (n) =>
  (n >= 26 ? letters(Math.floor(n / 26) - 1) : '') + String.fromCharCode(65 + (n % 26));
const columnOf = (ref) =>
  [...ref.replace(/\d+/g, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

export function toXlsx(rows, title = 'Sayfa1') {
  const widths = (rows[0] || []).map((_, i) =>
    Math.min(48, Math.max(...rows.slice(0, 200).map((row) => String(row[i] ?? '').length)) + 2),
  );
  const sheet = rows
    .map(
      (row, y) =>
        `<row r="${y + 1}">${row
          .map((value, x) => {
            const ref = letters(x) + (y + 1),
              style = y ? '' : ' s="1"';
            if (value === null || value === undefined || value === '') return '';
            return typeof value === 'number' && Number.isFinite(value)
              ? `<c r="${ref}"${style}><v>${value}</v></c>`
              : `<c r="${ref}" t="inlineStr"${style}><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
          })
          .join('')}</row>`,
    )
    .join('');
  const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main',
    office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
    pack = 'http://schemas.openxmlformats.org/package/2006',
    type = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
  return zip([
    [
      '[Content_Types].xml',
      `${xml}<Types xmlns="${pack}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${type}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${type}.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="${type}.styles+xml"/></Types>`,
    ],
    [
      '_rels/.rels',
      `${xml}<Relationships xmlns="${pack}/relationships"><Relationship Id="rId1" Type="${office}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    ],
    [
      'xl/workbook.xml',
      `${xml}<workbook xmlns="${main}" xmlns:r="${office}"><sheets><sheet name="${escapeXml(title.replace(/[[\]*?/\\:]/g, ' ').slice(0, 31))}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    ],
    [
      'xl/_rels/workbook.xml.rels',
      `${xml}<Relationships xmlns="${pack}/relationships"><Relationship Id="rId1" Type="${office}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${office}/styles" Target="styles.xml"/></Relationships>`,
    ],
    [
      'xl/styles.xml',
      `${xml}<styleSheet xmlns="${main}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf fontId="0"/><xf fontId="1" applyFont="1"/></cellXfs></styleSheet>`,
    ],
    [
      'xl/worksheets/sheet1.xml',
      `${xml}<worksheet xmlns="${main}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${sheet}</sheetData></worksheet>`,
    ],
  ]);
}

const texts = (xml) =>
  [...xml.matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)]
    .map((m) => unescapeXml(m[1]))
    .join('');
export function fromXlsx(buffer) {
  let files;
  try {
    files = unzip(buffer, /^xl\/(sharedStrings|worksheets\/sheet\d+)\.xml$/);
  } catch {
    check(false, 'Excel dosyası okunamadı.');
  }
  const shared = [
    ...(files.get('xl/sharedStrings.xml') || '').matchAll(
      /<(?:\w+:)?si>([\s\S]*?)<\/(?:\w+:)?si>/g,
    ),
  ].map((m) => texts(m[1]));
  const name = [...files.keys()].filter((key) => key.includes('worksheets')).sort()[0];
  check(name, 'Excel dosyasında sayfa bulunamadı.');
  const rows = [];
  for (const [, body] of files
    .get(name)
    .matchAll(/<(?:\w+:)?row[^>]*>([\s\S]*?)<\/(?:\w+:)?row>/g)) {
    const row = [];
    for (const [, attributes, inner = ''] of body.matchAll(
      /<(?:\w+:)?c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g,
    )) {
      const ref = /r="([A-Z]+)\d+"/.exec(attributes)?.[1];
      const kind = /t="(\w+)"/.exec(attributes)?.[1];
      const raw = /<(?:\w+:)?v>([\s\S]*?)<\/(?:\w+:)?v>/.exec(inner)?.[1] ?? '';
      const value =
        kind === 's'
          ? (shared[Number(raw)] ?? '')
          : kind === 'inlineStr'
            ? texts(inner)
            : kind === 'str'
              ? unescapeXml(raw)
              : raw === ''
                ? ''
                : Number(raw);
      const column = ref ? columnOf(ref) : row.length;
      if (column < 200) row[column] = typeof value === 'string' ? value.trim() : value;
    }
    const full = Array.from(row, (value) => value ?? '');
    if (full.some((value) => value !== '')) rows.push(full);
  }
  return rows;
}

/* body: { name, data } where data is the file in base64. */
export function readTable({ name = '', data = '' } = {}) {
  const buffer = Buffer.from(String(data), 'base64');
  check(buffer.length, 'Dosya boş.');
  check(buffer.length <= 5_000_000, 'Dosya 5 MB sınırını aşıyor.');
  const rows = /\.xlsx$/i.test(name) ? fromXlsx(buffer) : fromCsv(buffer.toString('utf8'));
  check(rows.length > 1, 'Dosyada satır bulunamadı.');
  check(rows.length <= 10_001, 'Tek seferde en fazla 10.000 satır yüklenebilir.');
  return rows;
}

export function makeFile(format, name, rows) {
  return format === 'xlsx'
    ? {
        file: name + '.xlsx',
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        data: toXlsx(rows, name).toString('base64'),
      }
    : {
        file: name + '.csv',
        type: 'text/csv;charset=utf-8',
        data: Buffer.from(toCsv(rows)).toString('base64'),
      };
}
