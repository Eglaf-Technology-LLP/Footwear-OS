import type { Voucher } from '../domain/ledger';
import type { Paise } from '../domain/money';
import { addDays, dayOf, daysBetween, inPeriod, previousPeriod, type Period } from './period';
import { MODE_NAMES, gatherFacts, percent, type GroupRow, type SaleFact } from './reports';
import { MAIN_LOCATION } from './selectors';
import type { DataState } from './store';
import type { Bill, Party, PaymentMode, SalesReturn } from './types';

/*
 * The report centre: sales, money and profit. Everything about pairs is added up from saleFacts() in
 * reports.ts, so a report and the Sales tab of the same days cannot differ. Pages only show these rows.
 */

export const CHANNEL_NAMES: Record<NonNullable<Bill['channel']>, string> = { retail: 'Shop counter', wholesale: 'Wholesale', order: 'Wedding order', online: 'Online' };
const CHANNELS = Object.keys(CHANNEL_NAMES) as NonNullable<Bill['channel']>[];

/** sum(rows, r => r.x), the only way figures are added here. */
export const sum = <T>(rows: readonly T[], pick: (r: T) => number): number => rows.reduce((a, r) => a + pick(r), 0);

/** Whole-number average; null when there is nothing to divide by. */
export const average = (total: number, by: number): number | null => (by > 0 ? Math.round(total / by) : null);

// ------------------------------------------------------------------------------- who bought

export interface Buyer {
  name: string;
  mobile: string;
  gstin: string;
  party?: Party;
}

/** key: the party, or the mobile number when the bill has only that and no customer is saved under it. */
export function buyerFinder(parties: readonly Party[]): { keyOf: (x: { customerId?: string; customerMobile?: string }) => string; get: (key: string) => Buyer } {
  const byId = new Map(parties.map((p) => [p.id, p]));
  const byMobile = new Map(parties.filter((p) => p.kind === 'customer' && p.mobile).map((p) => [p.mobile!, p.id]));
  return {
    keyOf: (x) => x.customerId ?? (x.customerMobile ? (byMobile.get(x.customerMobile) ?? x.customerMobile) : ''),
    get: (key) => {
      const p = byId.get(key);
      return p ? { name: p.name, mobile: p.mobile ?? '', gstin: p.gstin ?? '', party: p } : { name: '', mobile: /^\d{10}$/.test(key) ? key : '', gstin: '' };
    },
  };
}

// ------------------------------------------------------------------------------- registers

type BillData = Pick<DataState, 'bills' | 'salesReturns' | 'staff' | 'parties'>;
const here = (x: { locationId?: string }, store: string) => !store || (x.locationId ?? MAIN_LOCATION) === store;
const nameIn = (d: Pick<DataState, 'staff'>) => {
  const names = new Map(d.staff.map((s) => [s.id, s.name]));
  return (id: string | undefined) => (id ? (names.get(id) ?? 'Unknown') : '');
};
const waysOf = (b: Bill): string => [...new Set(b.payments.filter((p) => p.amount !== 0).map((p) => MODE_NAMES[p.mode]))].join(' + ');
export const udhaarOf = (b: Bill): Paise => sum(b.payments.filter((p) => p.mode === 'credit'), (p) => p.amount);

export interface RegisterRow {
  id: string;
  billNo: string;
  day: string;
  customer: string;
  mobile: string;
  gstin: string;
  channel: string;
  /** null on a cancelled bill: it stays in the list with its number, and counts nothing. */
  pairs: number | null;
  taxable: Paise | null;
  tax: Paise | null;
  roundOff: Paise | null;
  total: Paise | null;
  udhaar: Paise | null;
  way: string;
  people: string;
  status: 'Paid' | 'Udhaar' | 'Part udhaar' | 'Cancelled';
}

/** Every bill made in the period, newest first. Returns are not taken off: they are in their own register. */
export function salesRegister(d: BillData, p: Period, store = ''): RegisterRow[] {
  const buyers = buyerFinder(d.parties);
  const name = nameIn(d);
  return d.bills.filter((b) => inPeriod(b.billedAt, p) && here(b, store)).sort((a, b) => b.billedAt.localeCompare(a.billedAt)).map((b) => {
    const buyer = buyers.get(buyers.keyOf(b));
    const gone = b.status === 'cancelled';
    const udhaar = udhaarOf(b);
    return {
      id: b.id, billNo: b.billNo, day: dayOf(b.billedAt), customer: buyer.name, mobile: b.customerMobile ?? buyer.mobile, gstin: buyer.gstin,
      channel: CHANNEL_NAMES[b.channel ?? 'retail'], pairs: gone ? null : sum(b.lines, (l) => l.qty), taxable: gone ? null : b.taxable, tax: gone ? null : b.tax,
      roundOff: gone ? null : b.roundOff, total: gone ? null : b.total, udhaar: gone ? null : udhaar, way: gone ? '' : waysOf(b),
      people: [...new Set(b.lines.map((l) => name(l.salespersonId)))].join(', '),
      status: gone ? 'Cancelled' : udhaar <= 0 ? 'Paid' : udhaar >= b.total ? 'Udhaar' : 'Part udhaar',
    };
  });
}

export interface CancelledRow {
  id: string;
  billNo: string;
  day: string;
  billedOn: string;
  customer: string;
  pairs: number;
  total: Paise;
  madeBy: string;
  cancelledBy: string;
  reason: string;
}

/** By the day of cancelling, as in the closing message. */
export function cancelledBills(d: BillData, p: Period, store = ''): CancelledRow[] {
  const buyers = buyerFinder(d.parties);
  const name = nameIn(d);
  return d.bills.filter((b) => b.status === 'cancelled' && b.cancelledAt && inPeriod(b.cancelledAt, p) && here(b, store))
    .sort((a, b) => b.cancelledAt!.localeCompare(a.cancelledAt!))
    .map((b) => ({
      id: b.id, billNo: b.billNo, day: dayOf(b.cancelledAt!), billedOn: dayOf(b.billedAt), customer: buyers.get(buyers.keyOf(b)).name || (b.customerMobile ?? ''),
      pairs: sum(b.lines, (l) => l.qty), total: b.total, madeBy: name(b.createdBy), cancelledBy: name(b.cancelledBy), reason: b.cancelReason ?? '',
    }));
}

const SETTLED: Record<SalesReturn['settle'], string> = { cash: 'Cash', upi: 'UPI', credit_note: 'Credit note', credit: 'Off the udhaar' };

export interface ReturnRow {
  id: string;
  billId: string;
  returnNo: string;
  day: string;
  billNo: string;
  billedOn: string;
  customer: string;
  gstin: string;
  pairs: number;
  damaged: number;
  taxable: Paise;
  tax: Paise;
  roundOff: Paise;
  total: Paise;
  settle: string;
  takenBy: string;
  reason: string;
}

export function returnsRegister(d: BillData, p: Period, store = ''): ReturnRow[] {
  const buyers = buyerFinder(d.parties);
  const name = nameIn(d);
  const bills = new Map(d.bills.map((b) => [b.id, b]));
  return d.salesReturns.filter((r) => inPeriod(r.at, p) && here(r, store)).sort((a, b) => b.at.localeCompare(a.at)).map((r) => {
    const buyer = buyers.get(buyers.keyOf(r));
    const bill = bills.get(r.billId);
    return {
      id: r.id, billId: r.billId, returnNo: r.returnNo, day: dayOf(r.at), billNo: r.billNo, billedOn: bill ? dayOf(bill.billedAt) : '', customer: buyer.name || (r.customerMobile ?? ''),
      gstin: buyer.gstin, pairs: sum(r.lines, (l) => l.qty), damaged: sum(r.lines, (l) => (l.damaged ? l.qty : 0)), taxable: r.taxable, tax: r.tax,
      roundOff: r.total - r.taxable - r.tax, total: r.total, settle: SETTLED[r.settle], takenBy: name(r.createdBy), reason: r.reason,
    };
  });
}

// ------------------------------------------------------------------------------- days and months

/** Sales of one day in one store. The server adds these up with the same rules, see report_days(). */
export interface DayRow {
  day: string;
  locationId: string;
  bills: number;
  pairs: number;
  returned: number;
  sales: Paise;
  taxable: Paise;
  tax: Paise;
  discount: Paise;
}

export function dayRows(facts: readonly SaleFact[]): DayRow[] {
  return gatherFacts(facts, (f) => [`${f.day}|${f.locationId}`, '']).map((r) => {
    const [day = '', locationId = ''] = r.key.split('|');
    return { day, locationId, bills: r.bills, pairs: r.pairs, returned: r.returned, sales: r.sales, taxable: r.taxable, tax: r.tax, discount: r.discount };
  });
}

export type Against = 'before' | 'year';

/** The same date a year earlier. 29 February has none, so the last day of that month is used as an end. */
export function yearBefore(day: string): string {
  const d = `${Number(day.slice(0, 4)) - 1}${day.slice(4)}`;
  return d.endsWith('-02-29') ? `${d.slice(0, 8)}28` : d;
}
export const against = (p: Period, how: Against): Period => (how === 'before' ? previousPeriod(p) : { from: yearBefore(p.from), to: yearBefore(p.to) });

export interface VersusRow {
  key: string;
  /** Missing when only the earlier period has this day. */
  now: string | null;
  then: string | null;
  bills: number;
  pairs: number;
  returned: number;
  sales: Paise;
  taxable: Paise;
  tax: Paise;
  discount: Paise;
  wasBills: number;
  wasPairs: number;
  wasSales: Paise;
}

function versus(rows: readonly DayRow[], p: Period, before: Period, store: string, keys: { now: (day: string) => [key: string, label: string]; then: (day: string) => [key: string, label: string] }): VersusRow[] {
  const map = new Map<string, VersusRow>();
  const at = (key: string) => {
    const row = map.get(key) ?? { key, now: null, then: null, bills: 0, pairs: 0, returned: 0, sales: 0, taxable: 0, tax: 0, discount: 0, wasBills: 0, wasPairs: 0, wasSales: 0 };
    map.set(key, row);
    return row;
  };
  const inside = (day: string, x: Period) => day >= x.from && day <= x.to;
  for (const r of rows) {
    if (store && r.locationId !== store) continue;
    if (inside(r.day, p)) {
      const [key, label] = keys.now(r.day);
      const row = at(key);
      row.now = label;
      for (const f of ['bills', 'pairs', 'returned', 'sales', 'taxable', 'tax', 'discount'] as const) row[f] += r[f];
    }
    // Not "else": a period longer than a year overlaps the one it is compared with.
    if (inside(r.day, before)) {
      const [key, label] = keys.then(r.day);
      const row = at(key);
      row.then = label;
      row.wasBills += r.bills;
      row.wasPairs += r.pairs;
      row.wasSales += r.sales;
    }
  }
  return [...map.values()].sort((a, b) => a.key.localeCompare(b.key));
}

/** Each day beside the same date of last year, or beside the day at the same place in the period before. */
export function daysAgainst(rows: readonly DayRow[], p: Period, how: Against, store = ''): VersusRow[] {
  const before = against(p, how);
  const shift = daysBetween(before.from, p.from);
  return versus(rows, p, before, store, {
    now: (d) => [d, d],
    then: (d) => {
      if (how === 'before') return [addDays(d, shift), d];
      const next = `${Number(d.slice(0, 4)) + 1}${d.slice(4)}`;
      // 29 February has no partner. It gets a row of its own after the 28th.
      return [next, d];
    },
  });
}

/** Months of the period beside the same months a year earlier. Only the days of the period count, in both years. */
export function monthsAgainst(rows: readonly DayRow[], p: Period, store = ''): VersusRow[] {
  return versus(rows, p, against(p, 'year'), store, {
    now: (d) => [d.slice(0, 7), d.slice(0, 7)],
    then: (d) => [`${Number(d.slice(0, 4)) + 1}${d.slice(4, 7)}`, d.slice(0, 7)],
  });
}

// ------------------------------------------------------------------------------- when, where, what

export type Metric = 'sales' | 'bills' | 'pairs';
export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
export interface HourRow {
  hour: number;
  label: string;
  days: number[];
  total: number;
}

const clock = (h: number) => `${h % 12 || 12} ${h % 24 < 12 ? 'am' : 'pm'}`;

export function hoursByWeekday(facts: readonly SaleFact[], metric: Metric): HourRow[] {
  const weekday = new Map<string, number>();
  const dayNo = (day: string) => {
    const n = weekday.get(day) ?? (new Date(`${day}T12:00:00`).getDay() + 6) % 7;
    weekday.set(day, n);
    return n;
  };
  const rows = new Map<number, HourRow>();
  for (const r of gatherFacts(facts, (f) => [`${f.hour}|${dayNo(f.day)}`, ''])) {
    const [hour = 0, day = 0] = r.key.split('|').map(Number);
    const row = rows.get(hour) ?? { hour, label: `${clock(hour)} to ${clock(hour + 1)}`, days: [0, 0, 0, 0, 0, 0, 0], total: 0 };
    row.days[day] = r[metric];
    row.total += r[metric];
    rows.set(hour, row);
  }
  return [...rows.values()].sort((a, b) => a.hour - b.hour);
}

/** Upper ends in paise, GST and discount counted in. */
const BAND_ENDS = [30_000, 50_000, 100_000, 150_000, 250_000, 500_000];
const rs = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN')}`;
/** By what the customer paid for one pair. A pair that comes back is in the band it was sold in. */
export function priceBand(f: Pick<SaleFact, 'sales' | 'qty'>): [key: string, label: string] {
  const price = f.sales / f.qty;
  const i = BAND_ENDS.findIndex((end) => price <= end);
  if (i === 0) return ['0', `Up to ${rs(BAND_ENDS[0]!)}`];
  if (i < 0) return ['9', `Over ${rs(BAND_ENDS.at(-1)!)}`];
  return [String(i), `Over ${rs(BAND_ENDS[i - 1]!)}, up to ${rs(BAND_ENDS[i]!)}`];
}

export const byChannel = (facts: readonly SaleFact[]): GroupRow[] =>
  gatherFacts(facts, (f) => [f.channel, CHANNEL_NAMES[f.channel]]).sort((a, b) => CHANNELS.indexOf(a.key as never) - CHANNELS.indexOf(b.key as never));

export const byMonth = (facts: readonly SaleFact[]): GroupRow[] =>
  gatherFacts(facts, (f) => [f.day.slice(0, 7), f.day.slice(0, 7)]).sort((a, b) => a.key.localeCompare(b.key));

/** Bills with an offer. Pairs that came back later are not taken off, because the offer was given. */
export const offersUsed = (facts: readonly SaleFact[]): (GroupRow & { given: Paise })[] => {
  const used = facts.filter((f) => f.kind === 'sale' && f.offer);
  const given = new Map<string, number>();
  for (const f of used) given.set(f.offer!, (given.get(f.offer!) ?? 0) + f.billShare);
  return gatherFacts(used, (f) => [f.offer!, f.offer!]).map((r) => ({ ...r, given: given.get(r.key) ?? 0 })).sort((a, b) => b.given - a.given);
};

// ------------------------------------------------------------------------------- money

export const MODES = Object.keys(MODE_NAMES) as PaymentMode[];
export type ModeDay = { day: string; total: Paise } & Record<PaymentMode, Paise>;

/** How the bills of each day were paid, less what was given back that day the same way. Adds up to paymentModes(). */
export function modeDays(d: Pick<DataState, 'bills' | 'salesReturns'>, p: Period, store = ''): ModeDay[] {
  const map = new Map<string, ModeDay>();
  const add = (iso: string, mode: PaymentMode, amount: number) => {
    const day = dayOf(iso);
    const row = map.get(day) ?? { day, total: 0, cash: 0, upi: 0, card: 0, credit: 0, credit_note: 0, advance: 0, loyalty: 0 };
    row[mode] += amount;
    row.total += amount;
    map.set(day, row);
  };
  for (const b of d.bills) if (b.status !== 'cancelled' && inPeriod(b.billedAt, p) && here(b, store)) for (const x of b.payments) add(b.billedAt, x.mode, x.amount);
  for (const r of d.salesReturns) if (inPeriod(r.at, p) && here(r, store)) add(r.at, r.settle, -r.total);
  return [...map.values()].sort((a, b) => a.day.localeCompare(b.day));
}

/** Cash and bank money of one day from customers. Minus is money given back. */
export interface MoneyRow {
  day: string;
  what: 'sale' | 'return' | 'udhaar' | 'advance';
  cash: Paise;
  bank: Paise;
}

/** The same rule as report_money(): bills, returns, and entries on a customer's udhaar or advance. */
export function moneyRows(books: readonly Voucher[], p: Period): MoneyRow[] {
  const map = new Map<string, MoneyRow>();
  for (const v of books) {
    if (!inPeriod(v.at, p)) continue;
    const of = (account: string) => sum(v.lines.filter((l) => l.account === account), (l) => l.amount);
    const [cash, bank] = [of('cash'), of('bank')];
    if (cash === 0 && bank === 0) continue;
    const has = (account: string) => v.lines.some((l) => l.account === account);
    const what = v.kind === 'sale' || v.kind === 'return' ? v.kind : has('debtors') ? 'udhaar' : has('customer_advance') ? 'advance' : null;
    if (!what) continue;
    const day = dayOf(v.at);
    const row = map.get(`${day}|${what}`) ?? { day, what, cash: 0, bank: 0 };
    row.cash += cash;
    row.bank += bank;
    map.set(`${day}|${what}`, row);
  }
  return [...map.values()];
}

export interface MoneyDay {
  day: string;
  billCash: Paise;
  billBank: Paise;
  udhaarCash: Paise;
  udhaarBank: Paise;
  advanceCash: Paise;
  advanceBank: Paise;
  /** Zero or minus. */
  returnCash: Paise;
  returnBank: Paise;
  cash: Paise;
  bank: Paise;
}

export function moneyDays(rows: readonly MoneyRow[]): MoneyDay[] {
  const map = new Map<string, MoneyDay>();
  for (const r of rows) {
    const row = map.get(r.day) ?? { day: r.day, billCash: 0, billBank: 0, udhaarCash: 0, udhaarBank: 0, advanceCash: 0, advanceBank: 0, returnCash: 0, returnBank: 0, cash: 0, bank: 0 };
    const name = r.what === 'sale' ? 'bill' : r.what;
    row[`${name}Cash`] += r.cash;
    row[`${name}Bank`] += r.bank;
    row.cash += r.cash;
    row.bank += r.bank;
    map.set(r.day, row);
  }
  return [...map.values()].sort((a, b) => a.day.localeCompare(b.day));
}

// ------------------------------------------------------------------------------- profit, for the owner

/** Pairs sold for less than they cost, GST taken out. Adds up to belowCost(). */
export const linesBelowCost = (facts: readonly SaleFact[]): SaleFact[] => facts.filter((f) => f.kind === 'sale' && f.profit < 0).sort((a, b) => a.profit - b.profit);

export interface DiscountRow {
  key: string;
  label: string;
  bills: number;
  discount: Paise;
  /** Of these bills, so one bill can be in two rows. */
  profit: Paise;
}

/** Where the discount of the period went. All rows together are the discount of the Sales tab. */
export function discountKinds(facts: readonly SaleFact[]): DiscountRow[] {
  const profitOf = new Map<string, number>();
  const rows = new Map<string, DiscountRow & { ids: Set<string> }>();
  for (const f of facts) {
    if (f.kind !== 'sale') continue;
    profitOf.set(f.billId, (profitOf.get(f.billId) ?? 0) + f.profit);
    const add = (key: string, label: string, amount: number) => {
      if (amount === 0) return;
      const row = rows.get(key) ?? { key, label, bills: 0, discount: 0, profit: 0, ids: new Set<string>() };
      row.discount += amount;
      row.ids.add(f.billId);
      rows.set(key, row);
    };
    add('pair', 'Price of a pair made lower', f.discount - f.billShare);
    if (f.offer) add(`offer ${f.offer}`, `Offer: ${f.offer}`, f.billShare);
    else add('bill', 'Discount on the whole bill', f.billShare);
  }
  return [...rows.values()].map(({ ids, ...r }) => ({ ...r, bills: ids.size, profit: sum([...ids], (id) => profitOf.get(id) ?? 0) })).sort((a, b) => b.discount - a.discount);
}

export const marginOf = (r: { profit: Paise; taxable: Paise }): number | null => (r.taxable > 0 ? percent(r.profit, r.taxable) : null);
