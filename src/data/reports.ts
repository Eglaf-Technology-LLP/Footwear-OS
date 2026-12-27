import { NO_BRAND } from './brands';
import type { Paise } from '../domain/money';
import { compareSizes } from '../domain/sizes';
import { formatINR } from '../domain/money';
import { designFinder } from './gst';
import { dayOf, inPeriod, type Period } from './period';
import { MAIN_LOCATION, paymentTotals, stockByBatch } from './selectors';
import type { DataState } from './store';
import type { Bill, PaymentMode } from './types';

/*
 * Reports are added up from one list of facts: every pair sold, and every pair that came back as a
 * minus on the day it came back. So all groupings of one period give the same total.
 */

export interface SaleFact {
  kind: 'sale' | 'return';
  day: string;
  hour: number;
  at: string;
  /** The return, for a pair that came back. */
  returnId?: string;
  channel: NonNullable<Bill['channel']>;
  customerId?: string;
  customerMobile?: string;
  /** The offer that gave the bill discount. */
  offer?: string;
  /** Its place among the lines of the bill. */
  line: number;
  billId: string;
  billNo: string;
  locationId: string;
  staffId: string;
  batchId: string;
  designId: string;
  design: string;
  category: string;
  brand: string;
  size: string;
  colour: string;
  vendor: string;
  lotNo: number;
  /** Minus for a return. */
  qty: number;
  /** What the customer paid, GST included, before the bill is rounded to a rupee. */
  sales: Paise;
  taxable: Paise;
  tax: Paise;
  listValue: Paise;
  discount: Paise;
  /** The part of the discount that was given on the whole bill. */
  billShare: Paise;
  profit: Paise;
}

export type ReportData = Pick<DataState, 'bills' | 'salesReturns' | 'variants' | 'designs' | 'batches'>;

export function saleFacts(d: ReportData, p: Period, locationId = ''): SaleFact[] {
  const designOf = designFinder(d);
  const variants = new Map(d.variants.map((v) => [v.id, v]));
  const batches = new Map(d.batches.map((b) => [b.id, b]));
  const bills = new Map(d.bills.map((b) => [b.id, b]));
  const what = (variantId: string, batchId: string) => {
    const [design, variant, batch] = [designOf(variantId), variants.get(variantId), batches.get(batchId)];
    return {
      batchId, designId: design?.id ?? '', design: design ? `${design.designNo} ${design.name}` : 'Unknown', category: design?.category ?? 'unknown', brand: design?.brand?.trim() || NO_BRAND,
      size: variant?.size ?? '', colour: variant?.colour || 'No colour', vendor: batch?.vendor || 'Not known', lotNo: batch?.lotNo ?? 0,
    };
  };
  const who = (b: Bill | undefined) => ({
    channel: b?.channel ?? ('retail' as const), ...(b?.customerId ? { customerId: b.customerId } : {}), ...(b?.customerMobile ? { customerMobile: b.customerMobile } : {}),
    ...(b?.offerName ? { offer: b.offerName } : {}),
  });
  const facts: SaleFact[] = [];
  for (const b of d.bills) {
    if (b.status === 'cancelled' || !inPeriod(b.billedAt, p)) continue;
    const day = dayOf(b.billedAt);
    for (const [line, l] of b.lines.entries()) {
      facts.push({
        kind: 'sale', day, hour: new Date(b.billedAt).getHours(), at: b.billedAt, line, ...who(b), billId: b.id, billNo: b.billNo,
        locationId: b.locationId ?? MAIN_LOCATION, staffId: l.salespersonId, ...what(l.variantId, l.batchId),
        qty: l.qty, sales: l.gross, taxable: l.taxable, tax: l.tax, billShare: l.billDiscountShare, listValue: l.listPrice * l.qty,
        discount: Math.max(0, l.listPrice - l.unitPrice) * l.qty + l.billDiscountShare, profit: l.taxable - l.landedCost * l.qty,
      });
    }
  }
  for (const r of d.salesReturns) {
    if (!inPeriod(r.at, p)) continue;
    const bill = bills.get(r.billId);
    for (const l of r.lines) {
      const line = bill?.lines[l.billLine];
      facts.push({
        kind: 'return', day: dayOf(r.at), hour: new Date(r.at).getHours(), at: r.at, returnId: r.id, line: l.billLine, ...who(bill), billId: r.billId, billNo: r.billNo,
        locationId: r.locationId ?? MAIN_LOCATION, staffId: line?.salespersonId ?? r.createdBy, ...what(l.variantId, l.batchId),
        qty: -l.qty, sales: -l.gross, taxable: -l.taxable, tax: -l.tax, listValue: 0, discount: 0, billShare: 0,
        // A damaged pair cannot be sold again, so its cost is lost as well.
        profit: -l.taxable + (l.damaged ? 0 : l.landedCost * l.qty),
      });
    }
  }
  return locationId ? facts.filter((f) => f.locationId === locationId) : facts;
}

export interface GroupRow {
  key: string;
  label: string;
  bills: number;
  /** Pairs sold less pairs returned. */
  pairs: number;
  returned: number;
  sales: Paise;
  discount: Paise;
  listValue: Paise;
  taxable: Paise;
  tax: Paise;
  profit: Paise;
}

export type GroupBy = 'day' | 'store' | 'staff' | 'category' | 'brand' | 'design' | 'size' | 'colour' | 'vendor' | 'hour' | 'bill' | 'lot';

export interface Names {
  staff: (id: string) => string;
  location: (id: string) => string;
}

export function namesOf(d: Pick<DataState, 'staff' | 'locations'>): Names {
  return {
    staff: (id) => d.staff.find((s) => s.id === id)?.name ?? 'Unknown',
    location: (id) => d.locations.find((l) => l.id === id)?.name ?? 'Unknown store',
  };
}

const hourLabel = (h: number) => {
  const t = (n: number) => `${n % 12 || 12} ${n % 24 < 12 ? 'am' : 'pm'}`;
  return `${t(h)} to ${t(h + 1)}`;
};

export function groupFacts(facts: readonly SaleFact[], by: GroupBy, names: Names): GroupRow[] {
  const keyOf: Record<GroupBy, (f: SaleFact) => [string, string]> = {
    day: (f) => [f.day, f.day],
    store: (f) => [f.locationId, names.location(f.locationId)],
    staff: (f) => [f.staffId, names.staff(f.staffId)],
    category: (f) => [f.category, f.category],
    brand: (f) => [f.brand, f.brand],
    design: (f) => [f.designId, f.design],
    size: (f) => [f.size, f.size],
    colour: (f) => [f.colour, f.colour],
    vendor: (f) => [f.vendor, f.vendor],
    hour: (f) => [String(f.hour).padStart(2, '0'), hourLabel(f.hour)],
    bill: (f) => [f.billId, f.billNo],
    lot: (f) => [String(f.lotNo), `Lot ${f.lotNo}, ${f.vendor}`],
  };
  const rows = gatherFacts(facts, keyOf[by]);
  if (by === 'day' || by === 'hour') return rows.sort((a, b) => a.key.localeCompare(b.key));
  if (by === 'size') return rows.sort((a, b) => compareSizes(a.key, b.key));
  return rows.sort((a, b) => b.sales - a.sales);
}

/** Adds the facts up under any key. Every report of sales is one of these, so all of them give one total. */
export function gatherFacts(facts: readonly SaleFact[], keyOf: (f: SaleFact) => readonly [key: string, label: string]): GroupRow[] {
  const map = new Map<string, GroupRow & { ids: Set<string> }>();
  for (const f of facts) {
    const [key, label] = keyOf(f);
    const row = map.get(key) ?? { key, label, bills: 0, pairs: 0, returned: 0, sales: 0, discount: 0, listValue: 0, taxable: 0, tax: 0, profit: 0, ids: new Set<string>() };
    if (f.kind === 'sale') row.ids.add(f.billId);
    else row.returned -= f.qty;
    row.pairs += f.qty;
    row.sales += f.sales;
    row.discount += f.discount;
    row.listValue += f.listValue;
    row.taxable += f.taxable;
    row.tax += f.tax;
    row.profit += f.profit;
    map.set(key, row);
  }
  return [...map.values()].map(({ ids, ...r }) => ({ ...r, bills: ids.size }));
}

export function totalFacts(facts: readonly SaleFact[]): Omit<GroupRow, 'key' | 'label'> {
  const ids = new Set(facts.filter((f) => f.kind === 'sale').map((f) => f.billId));
  const sum = (pick: (f: SaleFact) => number) => facts.reduce((a, f) => a + pick(f), 0);
  return {
    bills: ids.size, pairs: sum((f) => f.qty), returned: sum((f) => (f.kind === 'return' ? -f.qty : 0)), sales: sum((f) => f.sales),
    discount: sum((f) => f.discount), listValue: sum((f) => f.listValue), taxable: sum((f) => f.taxable), tax: sum((f) => f.tax), profit: sum((f) => f.profit),
  };
}

/** Null when there was nothing before to compare with. */
export function change(now: number, before: number): number | null {
  return before > 0 ? Math.round(((now - before) * 100) / before) : null;
}

export const percent = (part: number, whole: number): number => (whole > 0 ? Math.round((part * 1000) / whole) / 10 : 0);

export const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

export const MODE_NAMES: Record<PaymentMode, string> = {
  cash: 'Cash', upi: 'UPI', card: 'Card', credit: 'Udhaar', credit_note: 'Credit note', advance: 'Advance used', loyalty: 'Loyalty points',
};

export interface ModeRow {
  mode: PaymentMode;
  received: Paise;
  returned: Paise;
  net: Paise;
}

export function paymentModes(d: Pick<DataState, 'bills' | 'salesReturns'>, p: Period, locationId = ''): ModeRow[] {
  const here = (id: string | undefined) => !locationId || (id ?? MAIN_LOCATION) === locationId;
  const totals = paymentTotals(d.bills.filter((b) => inPeriod(b.billedAt, p) && here(b.locationId)));
  const back = new Map<PaymentMode, number>();
  for (const r of d.salesReturns) if (inPeriod(r.at, p) && here(r.locationId)) back.set(r.settle, (back.get(r.settle) ?? 0) + r.total);
  return (Object.keys(MODE_NAMES) as PaymentMode[])
    .map((mode) => ({ mode, received: totals[mode], returned: back.get(mode) ?? 0, net: totals[mode] - (back.get(mode) ?? 0) }))
    .filter((r) => r.received !== 0 || r.returned !== 0);
}

export interface StockAgeRow {
  label: string;
  pairs: number;
  cost: Paise;
  selling: Paise;
}

export const AGE_BANDS = [
  { label: 'Up to 60 days', to: 60 },
  { label: '61 to 120 days', to: 120 },
  { label: '121 to 180 days', to: 180 },
  { label: 'Over 180 days', to: Infinity },
] as const;

export interface StockRow extends StockAgeRow {
  key: string;
  days: number;
}

/** Stock on the shelf by age, and the lots of each design with the oldest first. */
export function stockAge(d: Pick<DataState, 'movements' | 'batches' | 'variants' | 'designs'>, locationId = '', now = new Date()): { bands: StockAgeRow[]; lots: StockRow[] } {
  const stock = stockByBatch(d.movements, locationId || undefined);
  const designOf = designFinder(d);
  const variants = new Map(d.variants.map((v) => [v.id, v]));
  const bands = AGE_BANDS.map((b) => ({ label: b.label as string, pairs: 0, cost: 0, selling: 0 }));
  const lots = new Map<string, StockRow>();
  for (const b of d.batches) {
    const pairs = stock.get(b.id) ?? 0;
    if (pairs <= 0) continue; // below zero is an alert, not stock
    const days = Math.max(0, Math.floor((now.getTime() - Date.parse(b.receivedAt)) / 86_400_000));
    const design = designOf(b.variantId);
    const selling = pairs * Math.min(variants.get(b.variantId)?.listPrice ?? 0, b.mrp);
    const key = `${design?.id}|${b.lotNo}`;
    const lot = lots.get(key) ?? { key, label: `${design?.designNo ?? ''} ${design?.name ?? 'Unknown'}, lot ${b.lotNo}`, days, pairs: 0, cost: 0, selling: 0 };
    lots.set(key, lot);
    for (const row of [bands[AGE_BANDS.findIndex((x) => days <= x.to)]!, lot]) {
      row.pairs += pairs;
      row.cost += pairs * b.landedCost;
      row.selling += selling;
    }
  }
  return { bands, lots: [...lots.values()].sort((a, b) => b.days - a.days || b.pairs - a.pairs) };
}

/** By account, not by voucher kind: material bought and karigar advances are also saved as kind "expense". */
export const EXPENSE_ACCOUNTS: readonly string[] = ['rent', 'electricity', 'transport', 'other_expense', 'salary', 'commission'];

/** Message for the owner at closing time. No profit in it: a phone gets shown around. */
export function dailySummary(d: DataState, day: string): string {
  const p = { from: day, to: day };
  const names = namesOf(d);
  const facts = saleFacts(d, p);
  const t = totalFacts(facts);
  const money = (n: number) => formatINR(n, true);
  const bills = d.bills.filter((b) => inPeriod(b.billedAt, p));
  const cancelled = d.bills.filter((b) => b.cancelledAt && inPeriod(b.cancelledAt, p));
  const returns = d.salesReturns.filter((r) => inPeriod(r.at, p));
  const spent = d.vouchers.filter((v) => inPeriod(v.at, p))
    .flatMap((v) => v.lines).filter((l) => EXPENSE_ACCOUNTS.includes(l.account)).reduce((a, l) => a + l.amount, 0);
  const shifts = d.shifts.filter((s) => s.closedAt && inPeriod(s.closedAt, p));
  const short = shifts.reduce((a, s) => a + (s.difference ?? 0), 0);
  const live = bills.filter((b) => b.status !== 'cancelled');
  const out = [
    `*${d.settings.businessName}* closing, ${day.split('-').reverse().join('-')}`,
    `Sale: ${money(t.sales)} (${count(live.length, 'bill')}, ${count(t.pairs, 'pair')})`,
    ...paymentModes(d, p).map((m) => `${MODE_NAMES[m.mode]}: ${money(m.net)}`),
    `Discount: ${money(t.discount)}`,
  ];
  if (returns.length) out.push(`Returns: ${returns.length}, ${money(returns.reduce((a, r) => a + r.total, 0))}`);
  if (cancelled.length) out.push(`Cancelled bills: ${cancelled.length}, ${money(cancelled.reduce((a, b) => a + b.total, 0))}`);
  if (spent) out.push(`Expenses: ${money(spent)}`);
  if (shifts.length) out.push(short === 0 ? 'Cash: matches' : `Cash: ${short < 0 ? 'SHORT' : 'extra'} ${money(Math.abs(short))}`);
  if (d.shifts.some((s) => !s.closedAt)) out.push('Shift is still open');
  const staff = groupFacts(facts, 'staff', names);
  if (staff.length) out.push('', ...staff.map((s) => `${s.label}: ${money(s.sales)}, ${count(s.pairs, 'pair')}`));
  return out.join('\n');
}

export function belowCost(bills: readonly Bill[], p: Period): { bill: Bill; loss: Paise }[] {
  return bills
    .filter((b) => b.status !== 'cancelled' && inPeriod(b.billedAt, p))
    .map((bill) => ({ bill, loss: bill.lines.reduce((a, l) => a + Math.max(0, l.landedCost * l.qty - l.taxable), 0) }))
    .filter((x) => x.loss > 0);
}
