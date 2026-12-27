/*
 * Small Excel files, written and read without a library: text, numbers, dates and money. No formulas are
 * written, so nothing in a customer's name can run in Excel.
 */

export type XCell = string | number | null | undefined;
export type XKind = 'text' | 'money' | 'number' | 'percent' | 'date';
export interface Sheet {
  name: string;
  /** The first `head` rows are bold and stay in view. */
  head?: number;
  kinds: readonly XKind[];
  rows: readonly (readonly XCell[])[];
  /** The last row is a total. */
  total?: boolean;
}

const enc = new TextEncoder();
const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (const x of b) c = CRC[(c ^ x) & 255]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function zip(files: readonly [string, string][]): Uint8Array<ArrayBuffer> {
  const parts: Uint8Array[] = [];
  const index: Uint8Array[] = [];
  let at = 0;
  const block = (size: number, fields: readonly [number, number, 2 | 4][]) => {
    const v = new DataView(new ArrayBuffer(size));
    for (const [o, n, w] of fields) w === 2 ? v.setUint16(o, n, true) : v.setUint32(o, n, true);
    return new Uint8Array(v.buffer);
  };
  for (const [name, text] of files) {
    const [n, data] = [enc.encode(name), enc.encode(text)];
    const crc = crc32(data);
    const local = block(30, [[0, 0x04034b50, 4], [4, 20, 2], [6, 0x800, 2], [12, 0x21, 2], [14, crc, 4], [18, data.length, 4], [22, data.length, 4], [26, n.length, 2]]);
    index.push(block(46, [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0x800, 2], [14, 0x21, 2], [16, crc, 4], [20, data.length, 4], [24, data.length, 4], [28, n.length, 2], [42, at, 4]]), n);
    parts.push(local, n, data);
    at += local.length + n.length + data.length;
  }
  const size = index.reduce((a, b) => a + b.length, 0);
  const all = [...parts, ...index, block(22, [[0, 0x06054b50, 4], [8, files.length, 2], [10, files.length, 2], [12, size, 4], [16, at, 4]])];
  const out = new Uint8Array(all.reduce((a, b) => a + b.length, 0));
  let o = 0;
  for (const b of all) {
    out.set(b, o);
    o += b.length;
  }
  return out;
}

const esc = (s: string) => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
function colName(i: number): string {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
/** Excel counts days from 30 Dec 1899. */
const serial = (day: string) => Math.round(Date.parse(`${day.slice(0, 10)}T00:00:00Z`) / 86_400_000) + 25569;
const STYLE: Record<XKind, number> = { text: 0, money: 1, number: 2, percent: 3, date: 4 };

/** Money is given in paise and written in rupees; percent as 12.5; date as YYYY-MM-DD. */
export function toXlsx(sheets: readonly Sheet[]): Uint8Array<ArrayBuffer> {
  const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const used = new Set<string>();
  const names = sheets.map((s) => {
    const base = s.name.replace(/[\\/?*[\]:]/g, ' ').trim().slice(0, 28) || 'Sheet';
    let name = base;
    for (let i = 2; used.has(name.toLowerCase()); i++) name = `${base} ${i}`;
    used.add(name.toLowerCase());
    return name;
  });
  const sheetXml = (s: Sheet) => {
    const head = s.head ?? 1;
    const cell = (v: XCell, r: number, c: number) => {
      if (v === null || v === undefined || v === '') return '';
      const ref = `${colName(c)}${r + 1}`;
      const bold = r < head || (s.total === true && r === s.rows.length - 1) ? 5 : 0;
      const kind = r < head ? 'text' : (s.kinds[c] ?? 'text');
      if (kind === 'date' && typeof v === 'string' && /^\d{4}-\d\d-\d\d/.test(v)) return `<c r="${ref}" s="${STYLE.date + bold}"><v>${serial(v)}</v></c>`;
      if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}" s="${STYLE[kind] + bold}"><v>${kind === 'money' ? v / 100 : v}</v></c>`;
      return `<c r="${ref}" s="${bold}" t="inlineStr"><is><t xml:space="preserve">${esc(String(v))}</t></is></c>`;
    };
    const width = s.kinds.map((_, c) => Math.min(45, Math.max(9, ...s.rows.slice(0, 200).map((r) => String(r[c] ?? '').length + 2))));
    return `${xml}<worksheet xmlns="${main}"><sheetViews><sheetView workbookViewId="0">${head > 0 ? `<pane ySplit="${head}" topLeftCell="A${head + 1}" activePane="bottomLeft" state="frozen"/>` : ''}</sheetView></sheetViews>`
      + (width.length ? `<cols>${width.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : '')
      + `<sheetData>${s.rows.map((r, i) => `<row r="${i + 1}">${r.map((v, c) => cell(v, i, c)).join('')}</row>`).join('')}</sheetData></worksheet>`;
  };
  const xfs = [false, true].flatMap((bold) => [0, 164, 165, 166, 167].map((f) => `<xf numFmtId="${f}" fontId="${bold ? 1 : 0}" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>`));
  return zip([
    ['[Content_Types].xml', `${xml}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels', `${xml}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${xml}<workbook xmlns="${main}" xmlns:r="${rel}"><sheets>${names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${xml}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${rel}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${rel}/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', `${xml}<styleSheet xmlns="${main}"><numFmts count="4"><numFmt numFmtId="164" formatCode="#,##0.00"/><numFmt numFmtId="165" formatCode="#,##0.##"/><numFmt numFmtId="166" formatCode="0.0&quot;%&quot;"/><numFmt numFmtId="167" formatCode="dd-mmm-yyyy"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs></styleSheet>`],
    ...sheets.map((s, i): [string, string] => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s)]),
  ]);
}

// ------------------------------------------------------------------------------- reading

const MAX_UNPACKED = 60_000_000;

async function unzip(file: Uint8Array): Promise<(name: string) => Promise<string | null>> {
  const v = new DataView(file.buffer, file.byteOffset, file.byteLength);
  let end = file.length - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end -= 1;
  if (end < 0) throw new Error('This is not an Excel (.xlsx) file');
  const entries = new Map<string, { at: number; size: number; packed: boolean }>();
  let p = v.getUint32(end + 16, true);
  for (let i = v.getUint16(end + 10, true); i > 0; i--) {
    const [n, x, c] = [v.getUint16(p + 28, true), v.getUint16(p + 30, true), v.getUint16(p + 32, true)];
    const name = new TextDecoder().decode(file.subarray(p + 46, p + 46 + n));
    entries.set(name, { at: v.getUint32(p + 42, true), size: v.getUint32(p + 20, true), packed: v.getUint16(p + 10, true) !== 0 });
    p += 46 + n + x + c;
  }
  return async (name) => {
    const e = entries.get(name);
    if (!e) return null;
    const from = e.at + 30 + v.getUint16(e.at + 26, true) + v.getUint16(e.at + 28, true);
    const raw = file.slice(from, from + e.size);
    if (!e.packed) return new TextDecoder().decode(raw);
    const reader = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    const text = new TextDecoder();
    let [out, size] = ['', 0];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return out + text.decode();
      size += value.length;
      if (size > MAX_UNPACKED) throw new Error('This Excel file is too large');
      out += text.decode(value, { stream: true });
    }
  };
}

const plain = (s: string) => s.replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(Number.parseInt(h, 16))).replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const textOf = (xml: string) => [...xml.replace(/<rPh[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => plain(m[1]!)).join('');

/** The first sheet as rows of text, the way parseCsv() gives them. A date comes as Excel's day number. */
export async function readXlsx(file: ArrayBuffer | Uint8Array): Promise<string[][]> {
  const get = await unzip(file instanceof Uint8Array ? file : new Uint8Array(file));
  const book = await get('xl/workbook.xml');
  const id = /<sheet\b[^>]*\br:id="([^"]+)"/.exec(book ?? '')?.[1];
  const link = [...((await get('xl/_rels/workbook.xml.rels')) ?? '').matchAll(/<Relationship\b[^>]*>/g)].map((m) => m[0]).find((r) => r.includes(`Id="${id}"`));
  const target = /Target="([^"]+)"/.exec(link ?? '')?.[1] ?? 'worksheets/sheet1.xml';
  const sheet = await get(target.startsWith('/') ? target.slice(1) : `xl/${target}`);
  if (sheet === null) throw new Error('This Excel file has no sheet that can be read');
  const shared = [...((await get('xl/sharedStrings.xml')) ?? '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]!));
  const rows: string[][] = [];
  for (const r of sheet.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const row: string[] = [];
    for (const c of (r[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const letters = /\br="([A-Z]+)\d+"/.exec(c[1]!)?.[1];
      const i = letters ? [...letters].reduce((a, x) => a * 26 + x.charCodeAt(0) - 64, 0) - 1 : row.length;
      if (i > 500) continue;
      const kind = /\bt="(\w+)"/.exec(c[1]!)?.[1];
      const value = plain(/<v>([\s\S]*?)<\/v>/.exec(c[2] ?? '')?.[1] ?? '');
      while (row.length < i) row.push('');
      row[i] = kind === 's' ? (shared[Number(value)] ?? '') : kind === 'inlineStr' ? textOf(c[2] ?? '') : value;
    }
    const n = Number(/\br="(\d+)"/.exec(r[1]!)?.[1] ?? rows.length + 1) - 1;
    while (rows.length < Math.min(n, 100_000)) rows.push([]);
    rows.push(row);
  }
  return rows;
}

/** A day typed as text (12/03/2026, 12-3-26, 2026-03-12) or as Excel's day number. Null when it is none. */
export function readDay(text: string): string | null {
  const t = text.trim();
  if (/^\d{5}(\.\d+)?$/.test(t)) return new Date((Math.floor(Number(t)) - 25569) * 86_400_000).toISOString().slice(0, 10);
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  const d = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})$/.exec(t);
  const [y, mo, da] = m ? [m[1]!, m[2]!, m[3]!] : d ? [d[3]!.length === 2 ? `20${d[3]}` : d[3]!, d[2]!, d[1]!] : ['', '', ''];
  const day = `${y}-${mo.padStart(2, '0')}-${da.padStart(2, '0')}`;
  const date = new Date(`${day}T00:00:00Z`);
  return y && !Number.isNaN(date.getTime()) && date.toISOString().startsWith(day) ? day : null;
}
