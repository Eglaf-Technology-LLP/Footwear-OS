import { isGstin } from '../domain/gstin';
import type { Paise } from '../domain/money';
import { plainNo } from './expenseBills';
import type { Heads } from './gst';
import { allHeads, type InwardRow, type Registration } from './gstBooks';
import { daysBetween, shiftMonth } from './period';

/*
 * GSTR-2B: what the vendors reported, against what is in our books.
 *
 * The JSON is read as the GST portal gives it for GSTR-2B version 4 (the shape is known from open-source
 * tools that read it, checked 27 December 2026; no formal schema is published). Only registered vendors'
 * bills and notes are matched. Imports and credit from a distributor are counted and named, not matched.
 */

export interface TwoBLine extends Heads {
  /** Same for the same document, so that what the owner said about it survives a newer file. */
  key: string;
  gstin: string;
  name: string;
  doc: 'bill' | 'credit_note' | 'debit_note';
  no: string;
  day: string;
  taxable: Paise;
  value: Paise;
  reverseCharge: boolean;
  /** The portal says that this credit can be taken. */
  available: boolean;
  /** Number of the document this one corrects. */
  amends?: string;
}

export interface TwoBFile {
  id: string;
  gstin: string;
  month: string;
  file_name: string;
  made_on: string | null;
  warnings: string[];
  links: Record<string, string>;
  saved_at: string;
  lines: TwoBLine[];
}

type Json = Record<string, unknown>;
const list = (v: unknown): Json[] => (Array.isArray(v) ? v.filter((x): x is Json => typeof x === 'object' && x !== null) : []);
const obj = (v: unknown): Json => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Json) : {});
const text = (v: unknown): string => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '');

function paise(v: unknown, where: string): Paise {
  if (v === undefined || v === null || v === '') return 0;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`${where}: an amount in the file is not a number`);
  return Math.round(n * 100);
}
function dayFrom(v: unknown, where: string): string {
  const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(text(v));
  if (!m) throw new Error(`${where}: a date in the file cannot be read`);
  return `${m[3]}-${m[2]}-${m[1]}`;
}

/** Throws when the file is not a GSTR-2B of this GST number: half a file must never look like a whole one. */
export function parse2b(fileText: string, gstin: string): Omit<TwoBFile, 'id' | 'links' | 'saved_at' | 'file_name'> {
  let root: Json;
  try {
    root = obj(JSON.parse(fileText.replace(/^\uFEFF/, '')));
  } catch {
    throw new Error('This is not a JSON file. On the GST portal choose GSTR-2B, then "Generate JSON file to download". Unzip it first if it is a zip.');
  }
  const data = obj(root.data ?? root);
  const period = /^(\d{2})(\d{4})$/.exec(text(data.rtnprd));
  if (!data.docdata || !period || Number(period[1]) < 1 || Number(period[1]) > 12) throw new Error('This file is not a GSTR-2B of the GST portal');
  if (text(data.gstin) !== gstin) throw new Error(`This file is of GST number ${text(data.gstin) || 'unknown'}, not ${gstin}`);
  const docs = obj(data.docdata);
  const lines: TwoBLine[] = [];
  const read = (section: string, inner: 'inv' | 'nt', amended: boolean) => {
    for (const supplier of list(docs[section])) {
      const ctin = text(supplier.ctin);
      if (!Array.isArray(supplier[inner])) throw new Error('This file has a vendor without bills. It may be a newer format; ask for help.');
      for (const x of list(supplier[inner])) {
        const no = text(inner === 'inv' ? x.inum : x.ntnum);
        const where = `${ctin} ${no}`;
        if (!ctin || !no) throw new Error('This file has a bill without a number or GSTIN. It may be a newer format; ask for help.');
        const doc = inner === 'inv' ? 'bill' : text(x.typ).toUpperCase() === 'D' ? 'debit_note' : 'credit_note';
        const amends = amended ? text(inner === 'inv' ? x.oinum : x.ontnum) : '';
        const day = dayFrom(x.dt, where);
        lines.push({
          key: `${ctin}|${doc}|${no}|${day}`, gstin: ctin, name: text(supplier.trdnm) || ctin, doc, no, day,
          taxable: paise(x.txval, where), value: paise(x.val, where), igst: paise(x.igst, where), cgst: paise(x.cgst, where), sgst: paise(x.sgst, where),
          reverseCharge: text(x.rev).toUpperCase() === 'Y', available: text(x.itcavl).toUpperCase() !== 'N', ...(amends ? { amends } : {}),
        });
      }
    }
  };
  read('b2b', 'inv', false);
  read('b2ba', 'inv', true);
  read('cdnr', 'nt', false);
  read('cdnra', 'nt', true);

  const warnings: string[] = [];
  for (const [section, name] of [['isd', 'credit from a distributor'], ['isda', 'corrected credit from a distributor'], ['impg', 'imports'], ['impgsez', 'imports from an SEZ'], ['ecom', 'supplies through an e-commerce operator'], ['ecoma', 'corrected supplies through an e-commerce operator']] as const) {
    const n = list(docs[section]).length;
    if (n > 0) warnings.push(`The file also has ${n} of ${name}. They are not matched here.`);
  }
  if (Object.values(obj(root.docRejdata ?? data.docRejdata)).some((x) => list(x).length > 0)) warnings.push('The file also has documents that were rejected on the portal. They are not matched here.');
  // The file's own summary must agree with its lines, or something was not read.
  const summary = obj(obj(obj(data.itcsumm).itcavl).nonrevsup).b2b;
  if (summary !== undefined) {
    const mine = lines.filter((l) => l.doc === 'bill' && !l.amends && l.available && !l.reverseCharge);
    const [said, read2] = [paise(obj(summary).igst, 'Summary') + paise(obj(summary).cgst, 'Summary') + paise(obj(summary).sgst, 'Summary'), mine.reduce((a, l) => a + allHeads(l), 0)];
    if (Math.abs(said - read2) > 100) warnings.push('The bills in this file do not add up to its own summary. Compare it with the portal.');
  }
  return { gstin, month: `${period[2]}-${period[1]}`, made_on: text(data.gendt) || null, warnings, lines };
}

// ------------------------------------------------------------------------------- matching

/** Two rupees: vendors round each line in their own way. */
export const TOLERANCE: Paise = 200;

/** Papers of ours with one number of one vendor. A bill received as two lots is one bill. */
export interface OurDoc extends Heads { id: string; gstin: string; name: string; note: boolean; no: string; day: string; month: string; taxable: Paise; counts: boolean; ids: string[] }

export function ourDocs(rows: readonly InwardRow[]): OurDoc[] {
  const reversed = new Set(rows.flatMap((x) => (x.reverses ? [x.reverses] : [])));
  const map = new Map<string, OurDoc>();
  for (const x of rows) {
    if (x.tax === 0 || !isGstin(x.party?.gstin) || x.reverses || reversed.has(x.id)) continue;
    const note = x.kind === 'debit_note';
    // Our own number of a debit note is not the vendor's, so notes stay one by one.
    const key = note || !plainNo(x.doc_no) ? x.id : `${x.party.gstin}|${plainNo(x.doc_no)}`;
    const was = map.get(key);
    if (was) {
      map.set(key, { ...was, taxable: was.taxable + x.taxable, cgst: was.cgst + x.cgst, sgst: was.sgst + x.sgst, igst: was.igst + x.igst, counts: was.counts || x.counts, ids: [...was.ids, x.id] });
    } else {
      map.set(key, { id: x.id, gstin: x.party.gstin, name: x.party.name, note, no: x.doc_no ?? '', day: x.doc_day, month: x.month, taxable: x.taxable, cgst: x.cgst, sgst: x.sgst, igst: x.igst, counts: x.counts, ids: [x.id] });
    }
  }
  return [...map.values()];
}

export type MatchState = 'matched' | 'differs' | 'only_2b' | 'only_books';
export interface MatchRow {
  key: string;
  state: MatchState;
  line?: TwoBLine;
  /** The file the line is in. */
  file?: TwoBFile;
  ours?: OurDoc;
  linked: boolean;
  /** GST that is in one place and not in the other. */
  atStake: Paise;
  why: string;
}

const signed = (l: TwoBLine) => (l.doc === 'credit_note' ? -1 : 1);

/**
 * All files against all our papers, because a vendor may report a bill a month late. What is only in our
 * books counts from the month of the first file.
 */
export function match2b(files: readonly TwoBFile[], rows: readonly InwardRow[], r: Registration): MatchRow[] {
  const mine = files.filter((f) => f.gstin === r.gstin).sort((a, b) => a.month.localeCompare(b.month));
  if (mine.length === 0) return [];
  const all = mine.flatMap((file) => file.lines.map((line) => ({ file, line })));
  // A correction takes the place of what it corrects.
  const corrected = new Set(all.flatMap(({ line }) => (line.amends ? [`${line.gstin}|${plainNo(line.amends)}`] : [])));
  const entries = all.filter(({ line }) => line.amends || !corrected.has(`${line.gstin}|${plainNo(line.no)}`));
  const free = new Map(ourDocs(rows).map((o) => [o.id, o]));
  const pairs = new Map<string, { ours: OurDoc; linked: boolean }>();
  const near = (a: number, b: number) => Math.abs(a - b) <= TOLERANCE;
  const same = (l: TwoBLine, o: OurDoc) => near(signed(l) * l.taxable, o.taxable) && (['igst', 'cgst', 'sgst'] as const).every((h) => near(signed(l) * l[h], o[h]));
  const take = (key: string, ours: OurDoc, linked = false) => {
    pairs.set(key, { ours, linked });
    free.delete(ours.id);
  };
  const open = () => entries.filter((e) => !pairs.has(e.line.key));
  const fits = (l: TwoBLine, o: OurDoc) => o.gstin === l.gstin && o.note === (l.doc === 'credit_note');

  for (const { file, line } of entries) {
    const said = file.links[line.key];
    const ours = said ? [...free.values()].find((o) => o.ids.includes(said)) : undefined;
    if (ours) take(line.key, ours, true);
  }
  for (const { line } of open()) {
    if (line.doc === 'credit_note') continue;
    const ours = [...free.values()].find((o) => fits(line, o) && plainNo(o.no) !== '' && plainNo(o.no) === plainNo(line.no) && Math.abs(daysBetween(o.day, line.day)) < 366);
    if (ours) take(line.key, ours);
  }
  // The number was typed in another way: the same vendor and amounts, near in time, and only one of each.
  const close = (l: TwoBLine, o: OurDoc) => fits(l, o) && same(l, o) && Math.abs(daysBetween(o.day, l.day)) <= 45;
  for (const { line } of open()) {
    const found = [...free.values()].filter((o) => close(line, o));
    if (found.length === 1 && open().filter((e) => close(e.line, found[0]!)).length === 1) take(line.key, found[0]!);
  }

  const out = entries.map(({ file, line }): MatchRow => {
    const pair = pairs.get(line.key);
    const theirs = signed(line) * allHeads(line);
    if (!pair) return { key: line.key, state: 'only_2b', line, file, linked: false, atStake: theirs, why: line.available ? 'Not in our books' : 'Not in our books. The portal says this credit cannot be taken' };
    const { ours, linked } = pair;
    const why = [
      ...(near(signed(line) * line.taxable, ours.taxable) ? [] : ['taxable amount']),
      ...((['igst', 'cgst', 'sgst'] as const).every((h) => near(signed(line) * line[h], ours[h])) ? [] : ['GST']),
      ...(line.doc === 'credit_note' || linked || plainNo(line.no) === plainNo(ours.no) ? [] : ['number']),
    ];
    const lost = !line.available && ours.counts;
    return {
      key: line.key, line, file, ours, linked, state: why.length || lost ? 'differs' : 'matched', atStake: lost ? theirs : theirs - allHeads(ours) || 0,
      why: [why.length ? `Different ${why.join(' and ')}` : '', lost ? 'We count this credit, but the portal says it cannot be taken' : ''].filter(Boolean).join('. '),
    };
  });
  const [from, to] = [mine[0]!.month, mine.at(-1)!.month];
  for (const o of free.values()) {
    if (o.month < from || o.month > to) continue;
    out.push({ key: `books|${o.id}`, state: 'only_books', ours: o, linked: false, atStake: o.counts ? allHeads(o) : 0, why: 'The vendor has not reported it, or under another GSTIN or number' });
  }
  return out;
}

/** What to look at for one month: its own file, and our bills up to it that no file has. */
export const matchOfMonth = (rows: readonly MatchRow[], month: string): MatchRow[] =>
  rows.filter((x) => (x.file ? x.file.month === month : x.ours!.month <= month && x.ours!.month >= shiftMonth(month, -11)));
