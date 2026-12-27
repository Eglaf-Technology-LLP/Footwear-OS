import { splitTax } from '../domain/gst';
import { isGstin, STATES } from '../domain/gstin';
import type { AccountId } from '../domain/ledger';
import { formatINR, type Paise } from '../domain/money';
import { partyState, useCredit, type CreditUse, type GstMonth, type Heads } from './gst';
import type { Papers } from './papers';
import { shiftMonth } from './period';
import type { Party, Settings } from './types';

/*
 * GST of one GST number at a time: the papers with credit, GSTR-3B, and the credit carried from month to
 * month. No React and no storage here.
 *
 * GSTR-3B follows (checked 27 December 2026):
 *  - Circular 170/02/2022-GST: 4(A) has all credit, also what cannot be claimed; 4(B)(1) takes off what is
 *    blocked for good, 4(B)(2) what can come back later; credit taken back is in 4(A)(5) and shown in 4(D)(1).
 *  - GSTN advisory of 5 December 2025: table 3.2 comes from GSTR-1 and cannot be typed.
 *  - GST portal manual of GSTR-3B: tax under reverse charge, interest and late fee are paid in money only.
 */

/** One paper that brings or takes back GST credit, or a bill of a vendor without any. Amounts are signed. */
export interface Inward {
  id: string;
  kind: 'lot' | 'debit_note' | 'expense' | 'other';
  at: string;
  /** Null: the paper names no store, such as material for karigars. */
  firm_id: string | null;
  party_id: string | null;
  doc_no: string | null;
  /** For a lot, the day the goods came. */
  doc_day: string;
  text: string;
  taxable: Paise;
  tax: Paise;
  /** Null: not split on the paper, so it follows from the vendor's state. */
  cgst: Paise | null;
  sgst: Paise | null;
  igst: Paise | null;
  claim: boolean;
  reverse_charge: boolean;
  reverses: string | null;
  account: AccountId | null;
  rate: number | null;
  note: string | null;
}

/** Bills or returns of one month, firm and kind, added up. */
export interface Outward extends Heads {
  kind: 'sale' | 'return';
  month: string;
  firm_id: string;
  doc_type: 'tax_invoice' | 'bill_of_supply';
  papers: number;
  taxable: Paise;
  total: Paise;
  /** The part of taxable with 0% GST. */
  nil: Paise;
}

export interface LatePaper extends Heads {
  kind: 'bill' | 'cash';
  id: string;
  text: string;
  at: string;
  came_at: string;
  firm_id: string | null;
  taxable: Paise;
  total: Paise;
}

export interface Transfer { no: number | string; day: string; from: string; to: string; from_firm: string; to_firm: string; pairs: number; cost: Paise }

/** The answer of gst_papers(). The demo makes the same from what the browser has. */
export interface GstPapers {
  stamp: string;
  /** The last closed month. */
  closed: string | null;
  closings: { month: string; closed_at: string; closed_by: string; reopened_at: string | null; reason: string | null }[];
  openings: (Heads & { firm_id: string; month: string })[];
  returns: { firm_id: string; month: string; figures: Gstr3b; saved_at: string }[];
  bill_firms: Record<string, string>;
  output: Outward[];
  inward: Inward[];
  transfers: Transfer[];
  late: LatePaper[];
}

/** One GST number. Two firms with the same number file together. */
export interface Registration {
  key: string;
  name: string;
  gstin: string;
  state: string;
  composition: boolean;
  firmIds: string[];
  /** Papers that name no firm are counted here. */
  first: boolean;
}

export interface FirmFacts { id: string; legal_name: string; gstin: string | null; state_code: string; is_composition: boolean }

export function registrations(firms: readonly FirmFacts[]): Registration[] {
  const out: Registration[] = [];
  for (const f of firms) {
    const same = out.find((r) => f.gstin !== null && r.gstin === f.gstin);
    if (same) same.firmIds.push(f.id);
    else out.push({ key: f.gstin ?? f.id, name: f.legal_name, gstin: f.gstin ?? '', state: f.state_code.padStart(2, '0'), composition: f.is_composition, firmIds: [f.id], first: out.length === 0 });
  }
  return out;
}

export const settingsFor = (s: Settings, r: Registration): Settings => ({ ...s, gstin: r.gstin, stateCode: r.state, composition: r.composition, businessName: r.name });

/** The papers of one GST number. A return belongs to the number that made the bill. */
export function papersFor(d: Papers, r: Registration, firmOfPlace: ReadonlyMap<string, string>, billFirms: GstPapers['bill_firms']): Papers {
  const mine = new Set(r.firmIds);
  const home = firmOfPlace.get(d.settings.locationId);
  const bills = d.bills.filter((b) => {
    const firm = billFirms[b.id] ?? firmOfPlace.get(b.locationId ?? '') ?? home;
    return firm === undefined ? r.first : mine.has(firm);
  });
  const ids = new Set(bills.map((b) => b.id));
  return { ...d, settings: settingsFor(d.settings, r), bills, salesReturns: d.salesReturns.filter((x) => ids.has(x.billId)) };
}

const isMine = (r: Registration, firm: string | null) => (firm === null ? r.first : r.firmIds.includes(firm));

export interface InwardRow extends Inward, Heads {
  cgst: Paise;
  sgst: Paise;
  igst: Paise;
  party?: Party;
  /** Month of the books, which is the month of the credit. */
  month: string;
  day: string;
  /** Counted as credit in 4(C). */
  counts: boolean;
}

/** The day in India, whatever the device's own clock says. */
export const indiaDay = (at: string): string => new Date(Date.parse(at) + 330 * 60_000).toISOString().slice(0, 10);

export function inwardOf(rows: readonly Inward[], r: Registration, parties: readonly Party[]): InwardRow[] {
  const byId = new Map(parties.map((p) => [p.id, p]));
  return rows.filter((x) => isMine(r, x.firm_id)).map((x) => {
    const party = byId.get(x.party_id ?? '');
    const state = partyState(party);
    const split = splitTax(x.tax, state !== undefined && state !== r.state);
    const heads = x.cgst === null ? split : { cgst: x.cgst, sgst: x.sgst ?? 0, igst: x.igst ?? 0 };
    const day = indiaDay(x.at);
    return {
      ...x, ...heads, day, month: day.slice(0, 7), ...(party ? { party } : {}),
      counts: x.claim && !r.composition && (x.kind === 'expense' || isGstin(party?.gstin)),
    };
  });
}

export const NONE: Heads = { cgst: 0, sgst: 0, igst: 0 };
export const plus = (a: Heads, b: Heads, sign = 1): Heads => ({ cgst: a.cgst + sign * b.cgst, sgst: a.sgst + sign * b.sgst, igst: a.igst + sign * b.igst });
export const sumHeads = (rows: readonly Heads[]): Heads => rows.reduce<Heads>((a, r) => plus(a, r), NONE);
export const allHeads = (h: Heads): Paise => h.cgst + h.sgst + h.igst;

/** The credit of a month as gstMonth() wants it. Its total with noGstin is what gst_input moved in the books. */
export function creditOf(rows: readonly InwardRow[], month: string): Heads & { noGstin: Paise } {
  const mine = rows.filter((x) => x.month === month && x.claim);
  return { ...sumHeads(mine.filter((x) => x.counts)), noGstin: mine.filter((x) => !x.counts).reduce((a, x) => a + x.tax, 0) };
}

/** What only a person knows. All of it is typed on the page. */
export interface Typed {
  /** Credit held back earlier and taken again: 4(A)(5) and 4(D)(1). */
  reclaim: Heads;
  /** More that is blocked for good: 4(B)(1). */
  blocked: Heads;
  /** Held back for now, for example a bill that is not in GSTR-2B: 4(B)(2). */
  hold: Heads;
  interest: Heads;
  /** There is no late fee on IGST. */
  lateFee: Pick<Heads, 'cgst' | 'sgst'>;
}
export const NOTHING_TYPED: Typed = { reclaim: NONE, blocked: NONE, hold: NONE, interest: NONE, lateFee: { cgst: 0, sgst: 0 } };

export interface Gstr3b {
  month: string;
  /** 3.1(a): taxed sales less returns. */
  outward: Heads & { taxable: Paise };
  /** 3.1(c) */
  nil: Paise;
  /** 3.1(d) */
  reverse: Heads & { taxable: Paise };
  /** 3.2: sales to another state, to people without a GSTIN. */
  otherStates: { pos: string; taxable: Paise; igst: Paise }[];
  credit: { reverse: Heads; other: Heads; blocked: Heads; hold: Heads; net: Heads; reclaim: Heads; lost: Heads };
  /** 5: bills of vendors with a GSTIN and no GST on them. */
  nilInward: { inter: Paise; intra: Paise };
  typed: Typed;
  /** Credit from the month before. */
  opening: Heads;
  used: CreditUse;
  /** Tax in money, without reverse charge, interest and late fee. */
  cash: Heads;
  left: Heads;
}

interface MonthSums { outward: Gstr3b['outward']; nil: Paise; otherStates: Gstr3b['otherStates'] }

function build(month: string, sums: MonthSums, rows: readonly InwardRow[], r: Registration, opening: Heads, typed: Typed): Gstr3b {
  const mine = rows.filter((x) => x.month === month);
  const reverse = mine.filter((x) => x.reverse_charge);
  // Tax on a bill of a vendor with no GSTIN is no credit at all, not even blocked credit.
  const forward = mine.filter((x) => !x.reverse_charge && isGstin(x.party?.gstin));
  // CGST and SGST of another state, for example a hotel there, are only named in 4(D)(2).
  const elsewhere = (x: InwardRow) => !x.counts && x.cgst !== 0 && (partyState(x.party) ?? r.state) !== r.state;
  const lost = forward.filter(elsewhere);
  const ours = forward.filter((x) => !elsewhere(x));
  const blockedRows = [...reverse, ...ours].filter((x) => !x.counts);
  const credit = {
    reverse: sumHeads(reverse),
    other: plus(sumHeads(ours), typed.reclaim),
    blocked: plus(sumHeads(blockedRows), typed.blocked),
    hold: typed.hold,
    reclaim: typed.reclaim,
    lost: sumHeads(lost),
  };
  const net = plus(plus(plus(credit.reverse, credit.other), credit.blocked, -1), credit.hold, -1);
  const nil = forward.filter((x) => x.tax === 0);
  const inter = nil.filter((x) => (partyState(x.party) ?? r.state) !== r.state);
  const value = (list: readonly InwardRow[]) => list.reduce((a, x) => a + x.taxable, 0);
  const { cash, left, used } = useCredit(sums.outward, plus(opening, net));
  return {
    month, ...sums, reverse: { ...sumHeads(reverse), taxable: value(reverse) }, credit: { ...credit, net },
    nilInward: { inter: value(inter), intra: value(nil) - value(inter) }, typed, opening, used, cash, left,
  };
}

/** GSTR-3B of a month from its complete papers. g must be of the same GST number. */
export function gstr3b(g: GstMonth, rows: readonly InwardRow[], r: Registration, opening: Heads, typed: Typed = NOTHING_TYPED): Gstr3b {
  const taxed = g.rates.filter((x) => x.rate > 0);
  const byState = new Map<string, { pos: string; taxable: Paise; igst: Paise }>();
  const add = (pos: string, taxable: Paise, igst: Paise) => {
    const was = byState.get(pos) ?? { pos, taxable: 0, igst: 0 };
    byState.set(pos, { pos, taxable: was.taxable + taxable, igst: was.igst + igst });
  };
  for (const x of g.b2cs) if (x.interState && x.rate > 0) add(x.pos, x.taxable, x.igst);
  for (const [docs, sign] of [[g.b2cl, 1], [g.cdnur, -1]] as const) {
    for (const doc of docs) for (const x of doc.rates) if (x.rate > 0) add(doc.pos, sign * x.taxable, sign * x.igst);
  }
  return build(g.month, {
    outward: { ...sumHeads(taxed), taxable: taxed.reduce((a, x) => a + x.taxable, 0) },
    nil: g.rates.filter((x) => x.rate === 0).reduce((a, x) => a + x.taxable, 0),
    otherStates: [...byState.values()].sort((a, b) => a.pos.localeCompare(b.pos)),
  }, rows, r, opening, typed);
}

/** The same month from the totals of the server, without 3.2. For the carried credit and the year. */
export const monthFromTotals = (p: GstPapers, r: Registration, rows: readonly InwardRow[], month: string, opening: Heads): Gstr3b =>
  build(month, sumsOf(p, r, month), rows, r, opening, NOTHING_TYPED);

export function sumsOf(p: GstPapers, r: Registration, month: string): MonthSums {
  const mine = p.output.filter((x) => x.month === month && x.doc_type === 'tax_invoice' && isMine(r, x.firm_id));
  const add = (pick: (x: Outward) => number) => mine.reduce((a, x) => a + (x.kind === 'sale' ? 1 : -1) * pick(x), 0);
  return {
    outward: { taxable: add((x) => x.taxable - x.nil), cgst: add((x) => x.cgst), sgst: add((x) => x.sgst), igst: add((x) => x.igst) },
    nil: add((x) => x.nil), otherStates: [],
  };
}

export interface Chain {
  /** Every month up to the one asked. kept: these are the figures saved as filed. */
  months: { r3: Gstr3b; kept: boolean }[];
  /** Credit at the start of the month asked. */
  opening: Heads;
  /** The month the count starts from. Null: nothing before the month asked. */
  since: string | null;
  typedOpening: boolean;
}

const keptOf = (p: GstPapers, r: Registration, month: string) => p.returns.find((x) => x.month === month && r.firmIds.includes(x.firm_id));

/**
 * Credit from month to month. It starts at the opening credit the owner typed, or else at nothing in the
 * first month with papers. A return that was kept as filed is taken as it is; other months are worked out
 * from the books.
 */
export function creditChain(p: GstPapers, r: Registration, parties: readonly Party[], month: string): Chain {
  const rows = inwardOf(p.inward, r, parties);
  const start = p.openings.find((x) => r.firmIds.includes(x.firm_id));
  const first = [...p.output.filter((x) => isMine(r, x.firm_id)).map((x) => x.month), ...rows.map((x) => x.month), ...p.returns.filter((x) => r.firmIds.includes(x.firm_id)).map((x) => x.month)].sort()[0] ?? null;
  const since = start?.month ?? first;
  let opening: Heads = start ? { cgst: start.cgst, sgst: start.sgst, igst: start.igst } : NONE;
  const months: Chain['months'] = [];
  for (let m = since; m !== null && m < month; m = shiftMonth(m, 1)) {
    const kept = keptOf(p, r, m);
    const r3 = kept?.figures ?? monthFromTotals(p, r, rows, m, opening);
    months.push({ r3, kept: kept !== undefined });
    opening = { cgst: r3.left.cgst, sgst: r3.left.sgst, igst: r3.left.igst };
  }
  // Before the month of the typed credit nothing is known.
  return { months, opening: since !== null && since > month ? NONE : opening, since: since !== null && since < month ? since : null, typedOpening: start !== undefined && start.month <= month };
}

export const keptReturn = keptOf;

// ------------------------------------------------------------------------------- as rows

export interface FormRow { part: string; what: string; taxable: Paise | null; igst: Paise | null; cgst: Paise | null; sgst: Paise | null }

/** Tables 3.1, 3.2, 4 and 5 of the form, in its order. */
export function formRows(x: Gstr3b): FormRow[] {
  const row = (part: string, what: string, h: Heads | null, taxable: Paise | null = null): FormRow =>
    ({ part, what, taxable, igst: h?.igst ?? null, cgst: h?.cgst ?? null, sgst: h?.sgst ?? null });
  return [
    row('3.1 (a)', 'Sales with GST, less returns', x.outward, x.outward.taxable),
    row('3.1 (b)', 'Exports and other zero-rated sales', NONE, 0),
    row('3.1 (c)', 'Sales at 0% and exempt', null, x.nil),
    row('3.1 (d)', 'Bills on which you pay the GST (reverse charge)', x.reverse, x.reverse.taxable),
    row('3.1 (e)', 'Sales outside GST', null, 0),
    ...x.otherStates.map((s): FormRow => ({ part: '3.2', what: `To people without a GSTIN in ${STATES[s.pos] ?? 'an unknown state'} (${s.pos || '?'})`, taxable: s.taxable, igst: s.igst, cgst: null, sgst: null })),
    row('4 (A)(1)', 'Import of goods', NONE),
    row('4 (A)(2)', 'Import of services', NONE),
    row('4 (A)(3)', 'Credit on reverse charge', x.credit.reverse),
    row('4 (A)(4)', 'Credit from an input service distributor', NONE),
    row('4 (A)(5)', 'All other credit', x.credit.other),
    row('4 (B)(1)', 'Taken off for good: blocked credit', x.credit.blocked),
    row('4 (B)(2)', 'Taken off for now', x.credit.hold),
    row('4 (C)', 'Net credit (A less B)', x.credit.net),
    row('4 (D)(1)', 'Taken again after 4 (B)(2) of an earlier month', x.credit.reclaim),
    row('4 (D)(2)', 'Credit lost, because the tax is of another state', x.credit.lost),
    row('5', 'Purchases without GST, from other states', null, x.nilInward.inter),
    row('5', 'Purchases without GST, in the state', null, x.nilInward.intra),
  ];
}

export interface PayRow { head: string; due: Paise; byIgst: Paise; byCgst: Paise; bySgst: Paise; cash: Paise; interest: Paise; lateFee: Paise }

/** Table 6.1. */
export function payRows(x: Gstr3b): PayRow[] {
  const heads = [['igst', 'IGST'], ['cgst', 'CGST'], ['sgst', 'SGST']] as const;
  return [
    ...heads.map(([h, name]): PayRow => ({
      head: name, due: Math.max(0, x.outward[h]), byIgst: x.used.igst[h], byCgst: x.used.cgst[h], bySgst: x.used.sgst[h], cash: x.cash[h],
      interest: x.typed.interest[h], lateFee: h === 'igst' ? 0 : x.typed.lateFee[h],
    })),
    ...heads.map(([h, name]): PayRow => ({ head: `${name}, reverse charge`, due: Math.max(0, x.reverse[h]), byIgst: 0, byCgst: 0, bySgst: 0, cash: Math.max(0, x.reverse[h]), interest: 0, lateFee: 0 })),
  ];
}

export const moneyToPay = (x: Gstr3b): Paise => payRows(x).reduce((a, r) => a + r.cash + r.interest + r.lateFee, 0);

/** Lines of the form that are not the same in both. */
export function changedRows(a: Gstr3b, b: Gstr3b): string[] {
  const of = (x: Gstr3b) => [...formRows(x).map((r) => [`${r.part} ${r.what}`, r.taxable, r.igst, r.cgst, r.sgst]), ...payRows(x).map((r) => [`6.1 ${r.head}`, r.due, r.byIgst, r.byCgst, r.bySgst, r.cash])]
    .map((r) => [String(r[0]), JSON.stringify(r.slice(1))] as const);
  const [one, two] = [new Map(of(a)), new Map(of(b))];
  return [...new Set([...one.keys(), ...two.keys()])].filter((k) => one.get(k) !== two.get(k));
}

/** What a person must look at before filing the 3B. */
export function checks3b(x: Gstr3b, p: GstPapers, r: Registration, rows: readonly InwardRow[], many: boolean): string[] {
  const out: string[] = [];
  const mine = rows.filter((i) => i.month === x.month);
  const names = { igst: 'IGST', cgst: 'CGST', sgst: 'SGST' } as const;
  for (const h of ['igst', 'cgst', 'sgst'] as const) {
    if (x.outward[h] < 0) out.push(`${names[h]} on returns is ${formatINR(-x.outward[h])} more than on sales. It is not carried to the next month here; your CA must take it there.`);
    if (x.opening[h] + x.credit.net[h] < 0) out.push(`${names[h]} credit is ${formatINR(-(x.opening[h] + x.credit.net[h]))} below zero, because purchase returns or credit taken off are more than the credit. Your CA must add it to the tax to pay.`);
    if (x.reverse[h] < 0) out.push(`${names[h]} under reverse charge is below zero, because a bill of an earlier month was reversed. Your CA must correct it.`);
  }
  if (x.otherStates.some((s) => !s.pos)) out.push('A sale to another state has no state of the customer. Table 3.2 needs it.');
  if (mine.some((i) => i.firm_id === null && i.tax !== 0) && many) out.push('Material bought for karigars names no store, so its credit is counted under your first GST number.');
  if (mine.some((i) => i.kind === 'other' && i.party && isGstin(i.party.gstin))) out.push('Material bought for karigars is in this credit. Check that the bill is in GSTR-2B.');
  const late = p.late.filter((l) => l.kind === 'bill' && isMine(r, l.firm_id) && indiaDay(l.came_at).slice(0, 7) === x.month);
  if (late.length > 0) {
    out.push(`${late.map((l) => `${l.text} of ${l.at.slice(0, 10)} (GST ${formatINR(allHeads(l))})`).join(', ')}: came from a counter after that month was closed. It is not in the figures of this month. If that return is filed, your CA must add this tax here with interest.`);
  }
  for (const t of p.transfers) {
    if (t.day.slice(0, 7) === x.month && r.firmIds.includes(t.from_firm)) out.push(`Transfer ${t.no} on ${t.day}: ${t.pairs} pairs went from ${t.from} to ${t.to}, which has another GST number. That is a sale for GST and needs a tax invoice. It is not counted here. The pairs cost ${formatINR(t.cost)}.`);
  }
  return out;
}
