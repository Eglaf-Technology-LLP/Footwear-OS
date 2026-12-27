import { splitTax } from '../domain/gst';
import { gstinCheckOk, isGstin, STATES } from '../domain/gstin';
import type { Voucher } from '../domain/ledger';
import { allocate, formatINR, type Paise } from '../domain/money';
import { allVouchers } from './books';
import { dayOf, inPeriod, monthPeriod, shiftMonth, type Period } from './period';
import type { DataState } from './store';
import type { Bill, Design, Party, SalesReturn, Settings } from './types';

/*
 * GST for one month, read from the saved bills and returns. Amounts stay in paise until a file is
 * written.
 *
 * What the files follow (checked December 2026; GSTN publishes no formal JSON schema for GSTR-1):
 *  - GSTR-1 JSON: section and key names of the GST returns offline tool (b2b, b2cl, b2cs, cdnr,
 *    cdnur, hsn with hsn_b2b and hsn_b2c, doc_issue).
 *  - Table 12 split into B2B and B2C, Table 13 compulsory: GSTN advisory for May 2025 onwards.
 *  - Large B2C bills (Table 5) above ₹1 lakh: Notification 12/2024, from August 2024.
 *  - CSV headings: the sheets of the GSTR-1 offline tool's Excel template.
 */

export const B2CL_LIMIT: Paise = 1_00_000_00;

export type Supply = 'b2b' | 'b2cl' | 'b2cs';

export interface TaxRow {
  rate: number;
  taxable: Paise;
  cgst: Paise;
  sgst: Paise;
  igst: Paise;
}

export interface GstLine extends TaxRow {
  hsn: string;
  description: string;
  uqc: string;
  qty: number;
}

export interface GstDoc {
  id: string;
  no: string;
  day: string;
  supply: Supply;
  party?: Party;
  /** Place of supply, two-digit state code. */
  pos: string;
  interState: boolean;
  value: Paise;
  lines: GstLine[];
  rates: TaxRow[];
}

type GstData = Pick<DataState, 'bills' | 'salesReturns' | 'parties' | 'variants' | 'designs' | 'settings'>;

const two = (code: string | undefined) => (code ? code.padStart(2, '0') : undefined);

export const partyState = (p: Party | undefined): string | undefined => two(p?.stateCode) ?? (isGstin(p?.gstin) ? p.gstin.slice(0, 2) : undefined);

/** Pairs for footwear (chapter 64), pieces for polish, socks and bags. */
const uqcOf = (hsn: string) => (hsn.startsWith('64') ? 'PRS' : 'PCS');

export function supplyOf(bill: Bill, party: Party | undefined): Supply {
  if (isGstin(party?.gstin)) return 'b2b';
  return bill.interState && bill.total > B2CL_LIMIT ? 'b2cl' : 'b2cs';
}

/** Splits the tax of each rate over its lines so that lines, rates and the document agree to the paisa. */
function buildLines(items: { variantId: string; qty: number; rate: number; taxable: Paise; tax: Paise }[], interState: boolean, designOf: (variantId: string) => Design | undefined, given?: Bill['byRate']) {
  const lines: GstLine[] = [];
  const rates: TaxRow[] = [];
  for (const rate of [...new Set(items.map((i) => i.rate))].sort((a, b) => a - b)) {
    const mine = items.filter((i) => i.rate === rate);
    const taxable = mine.reduce((a, i) => a + i.taxable, 0);
    const tax = mine.reduce((a, i) => a + i.tax, 0);
    const split = given?.find((r) => r.rate === rate) ?? splitTax(tax, interState);
    const weights = mine.map((i) => i.tax);
    const cgst = allocate(split.cgst, weights);
    mine.forEach((i, n) => {
      const design = designOf(i.variantId);
      const hsn = design?.hsn ?? '';
      const c = cgst[n] ?? 0;
      lines.push({ hsn, description: design?.name ?? '', uqc: uqcOf(hsn), qty: i.qty, rate, taxable: i.taxable, cgst: c, sgst: interState ? 0 : i.tax - c, igst: interState ? i.tax : 0 });
    });
    rates.push({ rate, taxable, cgst: split.cgst, sgst: split.sgst, igst: split.igst });
  }
  return { lines, rates };
}

export function designFinder(d: Pick<GstData, 'variants' | 'designs'>): (variantId: string) => Design | undefined {
  const designs = new Map(d.designs.map((x) => [x.id, x]));
  const map = new Map(d.variants.map((v) => [v.id, designs.get(v.designId)]));
  return (id) => map.get(id);
}

function toDoc(bill: Bill, note: SalesReturn | null, d: GstData, designOf: (id: string) => Design | undefined): GstDoc {
  const party = d.parties.find((p) => p.id === bill.customerId);
  const interState = bill.interState ?? false;
  const home = two(d.settings.stateCode)!;
  return {
    id: note?.id ?? bill.id,
    no: note?.returnNo ?? bill.billNo,
    day: dayOf(note?.at ?? bill.billedAt),
    supply: supplyOf(bill, party),
    ...(party ? { party } : {}),
    // Sold over the counter, the place of supply is the shop, wherever the buyer is from.
    pos: interState ? (partyState(party) ?? '') : home,
    interState,
    value: note?.total ?? bill.total,
    ...buildLines(note?.lines ?? bill.lines, interState, designOf, note ? undefined : bill.byRate),
  };
}

export interface HsnRow extends TaxRow {
  hsn: string;
  description: string;
  uqc: string;
  qty: number;
}

export interface B2csRow extends TaxRow {
  pos: string;
  interState: boolean;
}

export interface SeriesRow {
  nature: 'invoice' | 'credit_note';
  from: string;
  to: string;
  total: number;
  cancelled: string[];
}

export interface Heads {
  cgst: Paise;
  sgst: Paise;
  igst: Paise;
}

export interface GstMonth {
  month: string;
  bills: GstDoc[];
  notes: GstDoc[];
  b2b: GstDoc[];
  b2cl: GstDoc[];
  /** Small B2C bills less their returns, by state and rate. */
  b2cs: B2csRow[];
  cdnr: GstDoc[];
  cdnur: GstDoc[];
  hsnB2b: HsnRow[];
  hsnB2c: HsnRow[];
  series: SeriesRow[];
  rates: TaxRow[];
  output: Heads & { taxable: Paise };
  input: Heads;
  payable: SetOff;
  /** What a person must look at before filing. */
  checks: string[];
}

const addRow = <T extends TaxRow>(map: Map<string, T>, key: string, first: T, sign: 1 | -1) => {
  const row = map.get(key) ?? { ...first, taxable: 0, cgst: 0, sgst: 0, igst: 0 };
  row.taxable += sign * first.taxable;
  row.cgst += sign * first.cgst;
  row.sgst += sign * first.sgst;
  row.igst += sign * first.igst;
  map.set(key, row);
  return row;
};

export function hsnSummary(bills: readonly GstDoc[], notes: readonly GstDoc[]): HsnRow[] {
  const map = new Map<string, HsnRow>();
  const add = (docs: readonly GstDoc[], sign: 1 | -1) => {
    for (const l of docs.flatMap((x) => x.lines)) {
      const key = `${l.hsn}|${l.rate}|${l.uqc}`;
      const fresh = !map.has(key);
      const row = addRow(map, key, l, sign);
      row.qty = (fresh ? 0 : row.qty) + sign * l.qty;
    }
  };
  add(bills, 1);
  add(notes, -1);
  return [...map.values()].sort((a, b) => a.hsn.localeCompare(b.hsn) || a.rate - b.rate);
}

/** Runs of numbers in each series. A missing number starts a new run, so the totals stay true. */
export function documentSeries(docs: readonly { no: string; cancelled: boolean }[], nature: SeriesRow['nature']): { rows: SeriesRow[]; missing: string[] } {
  const groups = new Map<string, { seq: number; no: string; cancelled: boolean }[]>();
  for (const d of docs) {
    const at = d.no.lastIndexOf('/');
    const key = d.no.slice(0, at + 1);
    groups.set(key, [...(groups.get(key) ?? []), { ...d, seq: Number(d.no.slice(at + 1)) }]);
  }
  const rows: SeriesRow[] = [];
  const missing: string[] = [];
  for (const [prefix, list] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
    list.sort((a, b) => a.seq - b.seq);
    let last: number | null = null;
    for (const d of list) {
      const row = rows.at(-1);
      if (last !== null && d.seq === last + 1 && row) {
        row.to = d.no;
        row.total += 1;
        if (d.cancelled) row.cancelled.push(d.no);
      } else {
        if (last !== null) missing.push(d.seq - last === 2 ? `${prefix}${last + 1}` : `${prefix}${last + 1} to ${d.seq - 1}`);
        rows.push({ nature, from: d.no, to: d.no, total: 1, cancelled: d.cancelled ? [d.no] : [] });
      }
      last = d.seq;
    }
  }
  return { rows, missing };
}

export interface SetOff {
  /** To be paid in money, after using the input tax. */
  cash: Heads;
  /** Input tax left for next month. */
  left: Heads;
}

/** used.igst.cgst: how much CGST was paid with IGST credit. */
export type CreditUse = Record<keyof Heads, Heads>;

/**
 * Input tax against output tax (CGST Act sections 49, 49A and rule 88A): IGST credit is used up first, on
 * IGST and then on either of the others; CGST and SGST credit never pay each other. After the IGST credit
 * is used up, CGST or SGST credit may pay IGST in any order (GSTN advisory of 19 February 2026).
 */
export function useCredit(output: Heads, input: Heads): SetOff & { used: CreditUse } {
  const owe = { igst: Math.max(0, output.igst), cgst: Math.max(0, output.cgst), sgst: Math.max(0, output.sgst) };
  const have = { igst: Math.max(0, input.igst), cgst: Math.max(0, input.cgst), sgst: Math.max(0, input.sgst) };
  const none = () => ({ cgst: 0, sgst: 0, igst: 0 });
  const used: CreditUse = { igst: none(), cgst: none(), sgst: none() };
  const use = (credit: keyof Heads, head: keyof Heads, most = Infinity) => {
    const n = Math.min(have[credit], owe[head], most);
    have[credit] -= n;
    owe[head] -= n;
    used[credit][head] += n;
  };
  use('igst', 'igst');
  // First where the shop's own CGST or SGST credit falls short, so the least money is paid.
  use('igst', 'cgst', Math.max(0, owe.cgst - have.cgst));
  use('igst', 'sgst', Math.max(0, owe.sgst - have.sgst));
  use('igst', 'cgst');
  use('igst', 'sgst');
  use('cgst', 'cgst');
  use('sgst', 'sgst');
  use('cgst', 'igst');
  use('sgst', 'igst');
  return { cash: owe, left: have, used };
}

export function setOff(output: Heads, input: Heads): SetOff {
  const { cash, left } = useCredit(output, input);
  return { cash, left };
}

/** GST on purchases less purchase returns, as posted in the books in this period. */
export function inputTax(vouchers: readonly Voucher[], d: Pick<DataState, 'parties' | 'settings' | 'purchases'>, p: Period): Heads & { noGstin: Paise } {
  const parties = new Map(d.parties.map((x) => [x.id, x]));
  const vendorOf = new Map(d.purchases.map((x) => [x.id, x.vendorId]));
  const home = two(d.settings.stateCode);
  const out = { cgst: 0, sgst: 0, igst: 0, noGstin: 0 };
  for (const v of vouchers) {
    const tax = v.lines.filter((l) => l.account === 'gst_input').reduce((a, l) => a + l.amount, 0);
    if (tax === 0 || !inPeriod(v.at, p)) continue;
    const party = parties.get(v.lines.find((l) => l.partyId)?.partyId ?? vendorOf.get(v.refId ?? '') ?? '');
    // Without the vendor's GSTIN it cannot be claimed, so it does not lower what is to be paid.
    if (!isGstin(party?.gstin)) {
      out.noGstin += tax;
      continue;
    }
    const state = partyState(party);
    const s = splitTax(tax, state !== undefined && state !== home);
    out.cgst += s.cgst;
    out.sgst += s.sgst;
    out.igst += s.igst;
  }
  return out;
}

/** credit: the input tax of one GST number, when the caller knows it. Otherwise it is read from the books in d. */
export function gstMonth(d: DataState, month: string, credit?: Heads & { noGstin: Paise }): GstMonth {
  const p = monthPeriod(month);
  const designOf = designFinder(d);
  const billById = new Map(d.bills.map((b) => [b.id, b]));
  const inMonth = d.bills.filter((b) => inPeriod(b.billedAt, p));
  const taxed = inMonth.filter((b) => b.status !== 'cancelled' && b.docType === 'tax_invoice');
  const byNo = (a: GstDoc, b: GstDoc) => a.no.localeCompare(b.no);
  const bills = taxed.map((b) => toDoc(b, null, d, designOf)).sort(byNo);
  const returns = d.salesReturns.filter((r) => inPeriod(r.at, p));
  const notes = returns
    .flatMap((r) => {
      const bill = billById.get(r.billId);
      return bill && bill.docType === 'tax_invoice' ? [toDoc(bill, r, d, designOf)] : [];
    })
    .sort(byNo);

  const of = (docs: GstDoc[], s: Supply) => docs.filter((x) => x.supply === s);
  const small = new Map<string, B2csRow>();
  const rates = new Map<string, TaxRow>();
  for (const [docs, sign] of [[bills, 1], [notes, -1]] as const) {
    for (const doc of docs) {
      for (const r of doc.rates) {
        addRow(rates, String(r.rate), r, sign);
        if (doc.supply === 'b2cs') addRow(small, `${doc.pos}|${r.rate}|${doc.interState}`, { ...r, pos: doc.pos, interState: doc.interState }, sign);
      }
    }
  }
  const rateRows = [...rates.values()].sort((a, b) => a.rate - b.rate);
  const total = (pick: (r: TaxRow) => number) => rateRows.reduce((a, r) => a + pick(r), 0);
  const output = { taxable: total((r) => r.taxable), cgst: total((r) => r.cgst), sgst: total((r) => r.sgst), igst: total((r) => r.igst) };
  const { noGstin, ...input } = credit ?? inputTax(allVouchers(d), d, p);

  const invoiceSeries = documentSeries(inMonth.map((b) => ({ no: b.billNo, cancelled: b.status === 'cancelled' })), 'invoice');
  const noteSeries = documentSeries(returns.map((r) => ({ no: r.returnNo, cancelled: false })), 'credit_note');
  const hsnB2b = hsnSummary(of(bills, 'b2b'), of(notes, 'b2b'));
  const hsnB2c = hsnSummary(bills.filter((x) => x.supply !== 'b2b'), notes.filter((x) => x.supply !== 'b2b'));

  const checks: string[] = [];
  if (!isGstin(d.settings.gstin)) checks.push('The shop GSTIN in Settings is not a valid number.');
  else if (!gstinCheckOk(d.settings.gstin)) checks.push('The shop GSTIN in Settings looks mistyped: its last letter does not match.');
  const seen = new Set<string>();
  for (const doc of [...bills, ...notes]) {
    if (doc.interState && !doc.pos) checks.push(`${doc.no}: sold to another state, but the customer has no state. Add it in Parties.`);
    const g = doc.party?.gstin;
    if (g && !seen.has(g)) {
      seen.add(g);
      if (!isGstin(g)) checks.push(`${doc.party!.name}: ${g} is not a valid GSTIN, so the bills count as B2C.`);
      else if (!gstinCheckOk(g)) checks.push(`${doc.party!.name}: GSTIN ${g} looks mistyped. Ask for the certificate.`);
    }
  }
  const badHsn = [...hsnB2b, ...hsnB2c].filter((r) => !/^(\d{4}|\d{6}|\d{8})$/.test(r.hsn));
  if (badHsn.length > 0) checks.push(`HSN must be 4, 6 or 8 digits: ${[...new Set(badHsn.map((r) => `${r.description} (${r.hsn || 'none'})`))].join(', ')}.`);
  for (const m of [...invoiceSeries.missing, ...noteSeries.missing]) checks.push(`Number ${m} is missing from the series. Every number must be explained.`);
  for (const b of inMonth) {
    if (b.cancelledAt && dayOf(b.cancelledAt) > p.to) checks.push(`Bill ${b.billNo} was cancelled after the month ended. If this month is already filed, correct it in the next return.`);
  }
  if (rateRows.some((r) => r.rate === 0)) checks.push('Some items have no GST (0%). Table 8 for nil-rated sales is not in the file; add it by hand.');
  if (inMonth.some((b) => b.docType === 'bill_of_supply')) checks.push('Some bills of this month are bills of supply (composition). They are only in the document series.');
  if (small.size > 0 && [...small.values()].some((r) => r.taxable < 0)) checks.push('Returns are more than sales for a rate this month, so a B2C amount is below zero. The CA must adjust it.');
  if (noGstin > 0) checks.push(`${formatINR(noGstin)} of GST paid is on purchases from vendors with no GSTIN here. It cannot be claimed without it, so it is left out of the credit above.`);

  return {
    month, bills, notes,
    b2b: of(bills, 'b2b'), b2cl: of(bills, 'b2cl'), b2cs: [...small.values()].sort((a, b) => a.pos.localeCompare(b.pos) || a.rate - b.rate),
    cdnr: of(notes, 'b2b'), cdnur: of(notes, 'b2cl'),
    hsnB2b, hsnB2c,
    series: [...invoiceSeries.rows, ...noteSeries.rows],
    rates: rateRows, output, input, payable: setOff(output, input), checks: [...new Set(checks)],
  };
}

// ------------------------------------------------------------------------------- files

const inRupees = (p: Paise) => p / 100;
/** 2026-12-27 → 27-12-2026, or with / for the e-invoice. */
export const govDate = (day: string, sep: '-' | '/' = '-') => day.split('-').reverse().join(sep);

/** Integrated tax on a sale to another state, central and state tax inside the state. */
const taxKeys = (r: TaxRow, interState: boolean) =>
  interState ? { iamt: inRupees(r.igst), csamt: 0 } : { camt: inRupees(r.cgst), samt: inRupees(r.sgst), csamt: 0 };

const items = (doc: GstDoc) =>
  doc.rates.map((r) => ({ num: r.rate * 100 + 1, itm_det: { txval: inRupees(r.taxable), rt: r.rate, ...taxKeys(r, doc.interState) } }));

function byBuyer<T>(docs: readonly GstDoc[], build: (doc: GstDoc) => T): { ctin: string; list: T[] }[] {
  const map = new Map<string, T[]>();
  for (const doc of docs) map.set(doc.party!.gstin!, [...(map.get(doc.party!.gstin!) ?? []), build(doc)]);
  return [...map].map(([ctin, list]) => ({ ctin, list }));
}

export function gstr1Json(g: GstMonth, settings: Settings): Record<string, unknown> {
  const inv = (doc: GstDoc) => ({ inum: doc.no, idt: govDate(doc.day), val: inRupees(doc.value), pos: doc.pos, rchrg: 'N', inv_typ: 'R', itms: items(doc) });
  const large = new Map<string, GstDoc[]>();
  for (const doc of g.b2cl) large.set(doc.pos, [...(large.get(doc.pos) ?? []), doc]);
  const hsn = (rows: readonly HsnRow[]) =>
    rows.map((r, i) => ({
      num: i + 1, hsn_sc: r.hsn, desc: r.description.slice(0, 30), uqc: r.uqc, qty: r.qty, rt: r.rate, txval: inRupees(r.taxable),
      iamt: inRupees(r.igst), camt: inRupees(r.cgst), samt: inRupees(r.sgst), csamt: 0,
    }));
  // Table 13: 1 = invoices for outward supply, 5 = credit notes.
  const documents = ([['invoice', 1], ['credit_note', 5]] as const).flatMap(([nature, doc_num]) => {
    const rows = g.series.filter((r) => r.nature === nature);
    return rows.length === 0 ? [] : [{
      doc_num,
      docs: rows.map((r, i) => ({ num: i + 1, from: r.from, to: r.to, totnum: r.total, cancel: r.cancelled.length, net_issue: r.total - r.cancelled.length })),
    }];
  });
  const [year, month] = g.month.split('-');
  const file: Record<string, unknown> = { gstin: settings.gstin, fp: `${month}${year}` };
  if (g.b2b.length) file.b2b = byBuyer(g.b2b, inv).map(({ ctin, list }) => ({ ctin, inv: list }));
  if (large.size) file.b2cl = [...large].map(([pos, docs]) => ({ pos, inv: docs.map((x) => ({ inum: x.no, idt: govDate(x.day), val: inRupees(x.value), itms: items(x) })) }));
  if (g.b2cs.length) file.b2cs = g.b2cs.map((r) => ({ sply_ty: r.interState ? 'INTER' : 'INTRA', typ: 'OE', pos: r.pos, rt: r.rate, txval: inRupees(r.taxable), ...taxKeys(r, r.interState) }));
  if (g.cdnr.length) {
    file.cdnr = byBuyer(g.cdnr, (x) => ({ ntty: 'C', nt_num: x.no, nt_dt: govDate(x.day), val: inRupees(x.value), pos: x.pos, rchrg: 'N', inv_typ: 'R', itms: items(x) }))
      .map(({ ctin, list }) => ({ ctin, nt: list }));
  }
  if (g.cdnur.length) file.cdnur = g.cdnur.map((x) => ({ typ: 'B2CL', ntty: 'C', nt_num: x.no, nt_dt: govDate(x.day), val: inRupees(x.value), pos: x.pos, itms: items(x) }));
  file.hsn = { hsn_b2b: hsn(g.hsnB2b), hsn_b2c: hsn(g.hsnB2c) };
  file.doc_issue = { doc_det: documents };
  return file;
}

type Rows = (string | number)[][];
const place = (pos: string) => `${pos}-${STATES[pos] ?? ''}`;
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const sheetDate = (day: string) => `${day.slice(8)}-${MONTH_NAMES[Number(day.slice(5, 7)) - 1]}-${day.slice(0, 4)}`;

export function gstCsv(g: GstMonth): Record<'b2b' | 'b2cl' | 'b2cs' | 'cdnr' | 'cdnur' | 'hsn_b2b' | 'hsn_b2c' | 'docs', Rows> {
  const each = (docs: readonly GstDoc[], build: (x: GstDoc, r: TaxRow) => (string | number)[]) => docs.flatMap((x) => x.rates.map((r) => build(x, r)));
  const hsnHead = ['HSN', 'Description', 'UQC', 'Total Quantity', 'Total Value', 'Rate', 'Taxable Value', 'Integrated Tax Amount', 'Central Tax Amount', 'State/UT Tax Amount', 'Cess Amount'];
  const hsn = (rows: readonly HsnRow[]): Rows => [
    hsnHead,
    ...rows.map((r) => [r.hsn, r.description, r.uqc, r.qty, inRupees(r.taxable + r.igst + r.cgst + r.sgst), r.rate, inRupees(r.taxable), inRupees(r.igst), inRupees(r.cgst), inRupees(r.sgst), 0]),
  ];
  return {
    b2b: [
      ['GSTIN/UIN of Recipient', 'Receiver Name', 'Invoice Number', 'Invoice date', 'Invoice Value', 'Place Of Supply', 'Reverse Charge', 'Applicable % of Tax Rate', 'Invoice Type', 'E-Commerce GSTIN', 'Rate', 'Taxable Value', 'Cess Amount'],
      ...each(g.b2b, (x, r) => [x.party!.gstin!, x.party!.name, x.no, sheetDate(x.day), inRupees(x.value), place(x.pos), 'N', '', 'Regular B2B', '', r.rate, inRupees(r.taxable), 0]),
    ],
    b2cl: [
      ['Invoice Number', 'Invoice date', 'Invoice Value', 'Place Of Supply', 'Applicable % of Tax Rate', 'Rate', 'Taxable Value', 'Cess Amount', 'E-Commerce GSTIN'],
      ...each(g.b2cl, (x, r) => [x.no, sheetDate(x.day), inRupees(x.value), place(x.pos), '', r.rate, inRupees(r.taxable), 0, '']),
    ],
    b2cs: [
      ['Type', 'Place Of Supply', 'Applicable % of Tax Rate', 'Rate', 'Taxable Value', 'Cess Amount', 'E-Commerce GSTIN'],
      ...g.b2cs.map((r) => ['OE', place(r.pos), '', r.rate, inRupees(r.taxable), 0, '']),
    ],
    cdnr: [
      ['GSTIN/UIN of Recipient', 'Receiver Name', 'Note Number', 'Note Date', 'Note Type', 'Place Of Supply', 'Reverse Charge', 'Note Supply Type', 'Note Value', 'Applicable % of Tax Rate', 'Rate', 'Taxable Value', 'Cess Amount'],
      ...each(g.cdnr, (x, r) => [x.party!.gstin!, x.party!.name, x.no, sheetDate(x.day), 'C', place(x.pos), 'N', 'Regular B2B', inRupees(x.value), '', r.rate, inRupees(r.taxable), 0]),
    ],
    cdnur: [
      ['UR Type', 'Note Number', 'Note Date', 'Note Type', 'Place Of Supply', 'Note Value', 'Applicable % of Tax Rate', 'Rate', 'Taxable Value', 'Cess Amount'],
      ...each(g.cdnur, (x, r) => ['B2CL', x.no, sheetDate(x.day), 'C', place(x.pos), inRupees(x.value), '', r.rate, inRupees(r.taxable), 0]),
    ],
    hsn_b2b: hsn(g.hsnB2b),
    hsn_b2c: hsn(g.hsnB2c),
    docs: [
      ['Nature of Document', 'Sr. No. From', 'Sr. No. To', 'Total Number', 'Cancelled'],
      ...g.series.map((r) => [r.nature === 'invoice' ? 'Invoices for outward supply' : 'Credit Note', r.from, r.to, r.total, r.cancelled.length]),
    ],
  };
}

// ------------------------------------------------------------------------- composition

export interface Cmp08 {
  quarter: Period;
  months: { month: string; sales: Paise; returns: Paise; turnover: Paise }[];
  turnover: Paise;
}

/** CMP-08 is filed for a quarter, on turnover: bills of supply less returns. */
export function compositionQuarter(d: Pick<DataState, 'bills' | 'salesReturns'>, month: string): Cmp08 {
  const first = shiftMonth(month, -((Number(month.slice(5)) - 1) % 3));
  const months = [0, 1, 2].map((n) => {
    const m = shiftMonth(first, n);
    const p = monthPeriod(m);
    const supply = d.bills.filter((b) => b.docType === 'bill_of_supply' && b.status !== 'cancelled');
    const ids = new Set(supply.map((b) => b.id));
    const sales = supply.filter((b) => inPeriod(b.billedAt, p)).reduce((a, b) => a + b.total, 0);
    const returns = d.salesReturns.filter((r) => ids.has(r.billId) && inPeriod(r.at, p)).reduce((a, r) => a + r.total, 0);
    return { month: m, sales, returns, turnover: sales - returns };
  });
  return {
    quarter: { from: monthPeriod(first).from, to: monthPeriod(shiftMonth(first, 2)).to },
    months,
    turnover: months.reduce((a, m) => a + m.turnover, 0),
  };
}
