import type { XCell, XKind, Sheet } from '../lib/xlsx';
import { ACCOUNTS, type Voucher } from '../domain/ledger';
import { STATES } from '../domain/gstin';
import type { Paise } from '../domain/money';
import { trialBalance } from './accounts';
import type { GstDoc, GstMonth, Heads } from './gst';
import {
  allHeads, creditChain, formRows, inwardOf, moneyToPay, monthFromTotals, NONE, payRows, plus, sumHeads, sumsOf,
  type GstPapers, type Gstr3b, type InwardRow, type Registration,
} from './gstBooks';
import { monthPeriod, shiftMonth } from './period';
import type { Party } from './types';

/* Lists of GST for the CA: registers, the year month by month, and one Excel file of a month. */

export interface SalesRow extends Heads { id: string; type: 'Bill' | 'Credit note'; no: string; day: string; name: string; gstin: string; place: string; taxable: Paise; value: Paise }

/** Bills and credit notes one by one; a credit note is below zero. */
export function salesRegister(g: GstMonth): SalesRow[] {
  const row = (x: GstDoc, sign: 1 | -1): SalesRow => ({
    id: x.id, type: sign === 1 ? 'Bill' : 'Credit note', no: x.no, day: x.day, name: x.party?.name ?? 'Walk-in', gstin: x.party?.gstin ?? '', place: x.pos ? `${x.pos}-${STATES[x.pos] ?? ''}` : 'Not known',
    taxable: sign * x.rates.reduce((a, r) => a + r.taxable, 0), value: sign * x.value, ...plus(NONE, sumHeads(x.rates), sign),
  });
  return [...g.bills.map((x) => row(x, 1)), ...g.notes.map((x) => row(x, -1))];
}

export const KIND_TEXT: Record<InwardRow['kind'], string> = { lot: 'Pairs bought', debit_note: 'Sent back', expense: 'Expense', other: 'Material' };
export const kindText = (x: InwardRow): string => (x.reverses ? 'Expense reversed' : KIND_TEXT[x.kind]);

export function creditText(x: InwardRow): string {
  if (x.tax === 0) return 'No GST';
  if (x.counts) return x.reverse_charge ? 'Yes, reverse charge' : 'Yes';
  return x.claim ? 'No GSTIN of the vendor' : 'Not claimed';
}

export interface YearRow {
  month: string;
  sales: Paise;
  nil: Paise;
  tax: Heads;
  reverse: Paise;
  credit: Heads;
  usedCredit: Paise;
  money: Paise;
  left: Paise;
  /** filed: as kept. changed: kept, but the sales in the books are not the same any more. */
  state: 'filed' | 'changed' | 'books';
}

/** first: April of the year. Months that have not started are left out. */
export function yearRows(p: GstPapers, r: Registration, parties: readonly Party[], first: string, thisMonth: string): YearRow[] {
  const rows = inwardOf(p.inward, r, parties);
  const chain = new Map(creditChain(p, r, parties, shiftMonth(first, 12)).months.map((m) => [m.r3.month, m]));
  return Array.from({ length: 12 }, (_, i) => shiftMonth(first, i)).filter((m) => m <= thisMonth).map((month): YearRow => {
    // Months before the typed credit are not in the chain; their sales still belong to the year.
    const { r3, kept } = chain.get(month) ?? { r3: monthFromTotals(p, r, rows, month, NONE), kept: false };
    const now = sumsOf(p, r, month);
    const same = (['taxable', 'igst', 'cgst', 'sgst'] as const).every((h) => now.outward[h] === r3.outward[h]) && now.nil === r3.nil;
    return {
      month, sales: r3.outward.taxable, nil: r3.nil, tax: r3.outward, reverse: allHeads(r3.reverse), credit: r3.credit.net,
      usedCredit: allHeads(r3.used.igst) + allHeads(r3.used.cgst) + allHeads(r3.used.sgst), money: moneyToPay(r3), left: allHeads(r3.left), state: kept ? (same ? 'filed' : 'changed') : 'books',
    };
  });
}

function sheet(name: string, about: string, columns: readonly [string, XKind, boolean?][], rows: readonly (readonly XCell[])[]): Sheet {
  const total = columns.some((c) => c[2]);
  return {
    name, head: 3, kinds: columns.map((c) => c[1]), total: total && rows.length > 0,
    rows: [
      [name], [about], columns.map((c) => c[0]), ...rows,
      ...(total && rows.length > 0 ? [columns.map((c, i): XCell => (c[2] ? rows.reduce((a, r) => a + (Number(r[i]) || 0), 0) : i === 0 ? 'Total' : ''))] : []),
    ],
  };
}

const TAX: [string, XKind, boolean][] = [['Taxable', 'money', true], ['CGST', 'money', true], ['SGST', 'money', true], ['IGST', 'money', true]];
const taxes = (x: Heads & { taxable: Paise }) => [x.taxable, x.cgst, x.sgst, x.igst];

/** One Excel file of a month for the CA. Trial balance is of the whole business: the books are not split by GST number. */
export function caPack(input: { g: GstMonth; r3: Gstr3b; rows: readonly InwardRow[]; books: readonly Voucher[]; r: Registration; business: string; monthName: string }): Sheet[] {
  const { g, r3, r } = input;
  const about = `${input.business}, GSTIN ${r.gstin}, ${input.monthName}`;
  const sales = salesRegister(g);
  const inward = input.rows.filter((x) => x.month === g.month);
  const salesCols: [string, XKind, boolean?][] = [['Number', 'text'], ['Date', 'date'], ['Customer', 'text'], ['GSTIN', 'text'], ['Place of supply', 'text'], ...TAX, ['Value', 'money', true]];
  const saleRow = (x: SalesRow) => [x.no, x.day, x.name, x.gstin, x.place, ...taxes(x), x.value];
  const buyCols: [string, XKind, boolean?][] = [['In the books', 'date'], ['What', 'text'], ['Vendor', 'text'], ['GSTIN', 'text'], ['Bill number', 'text'], ['Bill or receipt date', 'date'], ...TAX, ['Credit', 'text']];
  const buyRow = (x: InwardRow) => [x.day, kindText(x), x.party?.name ?? '', x.party?.gstin ?? '', x.doc_no, x.doc_day, ...taxes(x), creditText(x)];
  const p = monthPeriod(g.month);
  return [
    sheet('Sales', about, salesCols, sales.filter((x) => x.type === 'Bill').map(saleRow)),
    sheet('Credit notes', about, salesCols, sales.filter((x) => x.type === 'Credit note').map(saleRow)),
    sheet('Purchases', about, buyCols, inward.filter((x) => x.kind !== 'expense').map(buyRow)),
    sheet('Expenses', `${about}. Only bills entered with a vendor; other expenses are in the trial balance`, [...buyCols, ['Account', 'text'], ['Reverse charge', 'text'], ['Note', 'text']],
      inward.filter((x) => x.kind === 'expense').map((x) => [...buyRow(x), x.account ? ACCOUNTS[x.account].name : '', x.reverse_charge ? 'Yes' : 'No', x.note])),
    sheet('HSN', about, [['Sold to', 'text'], ['HSN', 'text'], ['What', 'text'], ['Unit', 'text'], ['Quantity', 'number'], ['Rate', 'percent'], ...TAX],
      ([['With GSTIN', g.hsnB2b], ['Others', g.hsnB2c]] as const).flatMap(([who, list]) => list.map((x) => [who, x.hsn, x.description, x.uqc, x.qty, x.rate, ...taxes(x)]))),
    sheet('GSTR-3B', about, [['Table', 'text'], ['What', 'text'], ['Taxable', 'money'], ['IGST', 'money'], ['CGST', 'money'], ['SGST', 'money']], formRows(r3).map((x) => [x.part, x.what, x.taxable, x.igst, x.cgst, x.sgst])),
    sheet('Tax payment', about, [['Tax', 'text'], ['To pay', 'money', true], ['By IGST credit', 'money', true], ['By CGST credit', 'money', true], ['By SGST credit', 'money', true], ['In money', 'money', true], ['Interest', 'money', true], ['Late fee', 'money', true]],
      payRows(r3).map((x) => [x.head, x.due, x.byIgst, x.byCgst, x.bySgst, x.cash, x.interest, x.lateFee])),
    sheet('Trial balance', `${input.business}, whole business, ${input.monthName}. Debit is above zero, credit below`, [['Account', 'text'], ['At the start', 'money', true], ['Debit', 'money', true], ['Credit', 'money', true], ['At the end', 'money', true]],
      trialBalance(input.books, p).map((x) => [ACCOUNTS[x.account].name, x.opening, x.debit, x.credit, x.closing])),
  ];
}
