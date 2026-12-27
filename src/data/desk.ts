import type { Voucher } from '../domain/ledger';
import type { Paise } from '../domain/money';
import { debtRow, debtsOf, type CollectionNote } from './collect';
import { DEFAULT_CREDIT_DAYS, billDue, openBills } from './payables';
import { addDays, dayOf, previousPeriod, type Period } from './period';
import { AGE_BANDS, paymentModes, saleFacts, stockAge, totalFacts } from './reports';
import { shiftFigures, stockByBatch } from './selectors';
import type { DataState } from './store';
import type { PaymentMode } from './types';
import { expectedCash } from '../domain/shift';

/* The owner's first screen. Live, owner_desk() on the server gives the same figures; no storage here. */

export interface DeskSales {
  bills: number;
  /** Less the pairs that came back. */
  pairs: number;
  returned: number;
  sales: Paise;
  discount: Paise;
  /** Only the owner gets it. */
  profit?: Paise;
}
export interface Ways {
  received: Partial<Record<PaymentMode, Paise>>;
  returned: Partial<Record<PaymentMode, Paise>>;
}
export interface DueOrders { open: number; soon: number; late: number }

export interface Desk {
  day: string;
  today: DeskSales;
  yesterday: DeskSales;
  month: DeskSales;
  /** The same days of the month before. */
  monthBefore: DeskSales;
  ways: Ways;
  /** Open shifts. old: opened on an earlier day and never closed. */
  shifts: { name: string; cash: Paise; openedAt: string; old: boolean }[];
  udhaar: { owed: Paise; people: number; overdue: Paise; latePeople: number };
  /** People who promised to pay by today and still owe. */
  promised: number;
  vendors: { owed: Paise; overdue: Paise; week: Paise };
  stock: { low: number; minimums: number; old: number };
  wedding: DueOrders;
  online: { fresh: number; open: number };
  wholesale: DueOrders;
  approvals: number;
}

/** From this many days on, pairs count as old: the last group of the report on stock age. */
export const OLD_DAYS = AGE_BANDS[AGE_BANDS.length - 2]!.to;

export function dueOrders(days: readonly (string | undefined)[], today: string): DueOrders {
  const until = addDays(today, 7);
  return { open: days.length, soon: days.filter((d) => d !== undefined && d >= today && d <= until).length, late: days.filter((d) => d !== undefined && d < today).length };
}

export function deskSales(d: Parameters<typeof saleFacts>[0], p: Period, profit: boolean, locationId = ''): DeskSales {
  const t = totalFacts(saleFacts(d, p, locationId));
  return { bills: t.bills, pairs: t.pairs, returned: t.returned, sales: t.sales, discount: t.discount, ...(profit ? { profit: t.profit } : {}) };
}

export function waysOf(d: Parameters<typeof paymentModes>[0], p: Period, locationId = ''): Ways {
  const out: Ways = { received: {}, returned: {} };
  for (const m of paymentModes(d, p, locationId)) {
    if (m.received) out.received[m.mode] = m.received;
    if (m.returned) out.returned[m.mode] = m.returned;
  }
  return out;
}

export interface DeskInput {
  data: DataState;
  /** Every entry, and the same with a karigar's own material taken out (see useVendorBooks). */
  books: readonly Voucher[];
  vendorBooks: readonly Voucher[];
  notes: readonly CollectionNote[];
  minimums: Record<string, number>;
  weddingReady: readonly string[];
  online: readonly string[];
  wholesaleDue: readonly (string | undefined)[];
  approvals: number;
  owner: boolean;
  today: string;
}

/** The demo has everything in the browser. */
export function deskFrom({ data, books, vendorBooks, notes, minimums, weddingReady, online, wholesaleDue, approvals, owner, today }: DeskInput): Desk {
  const yesterday = addDays(today, -1);
  const month = { from: `${today.slice(0, 7)}-01`, to: today };
  const sales = (p: Period) => deskSales(data, p, owner);
  const debts = debtsOf(books, data.parties, notes).map((d) => debtRow(d, today));
  const received = new Map(data.purchases.map((p) => [p.id, p.receivedOn]));
  const bills = data.parties.flatMap((p) =>
    openBills(vendorBooks, 'creditors', p.id).bills.filter((b) => b.left > 0)
      .map((b) => ({ left: b.left, days: billDue(received.get(b.key) ?? dayOf(b.at), p.creditDays ?? DEFAULT_CREDIT_DAYS, undefined, today).daysLeft })));
  const sum = <T,>(list: readonly T[], pick: (x: T) => number) => list.reduce((a, x) => a + pick(x), 0);
  const stock = stockByBatch(data.movements);
  const byVariant = new Map<string, number>();
  for (const b of data.batches) byVariant.set(b.variantId, (byVariant.get(b.variantId) ?? 0) + (stock.get(b.id) ?? 0));
  const wanted = Object.entries(minimums).filter(([, n]) => n > 0);
  return {
    day: today, today: sales({ from: today, to: today }), yesterday: sales({ from: yesterday, to: yesterday }), month: sales(month), monthBefore: sales(previousPeriod(month)),
    ways: waysOf(data, { from: today, to: today }),
    shifts: data.shifts.filter((s) => !s.closedAt).map((s) => ({
      name: data.settings.seriesPrefix || 'Counter', cash: expectedCash(shiftFigures(s, data.bills, data.cashMovements, data.salesReturns)), openedAt: s.openedAt, old: dayOf(s.openedAt) < today,
    })),
    udhaar: { owed: sum(debts, (d) => d.owed), people: debts.length, overdue: sum(debts, (d) => d.overdue), latePeople: debts.filter((d) => d.overdue > 0).length },
    promised: debts.filter((d) => d.promise?.promisedOn !== undefined && d.promise.promisedOn <= today).length,
    vendors: { owed: sum(bills, (b) => b.left), overdue: sum(bills.filter((b) => b.days < 0), (b) => b.left), week: sum(bills.filter((b) => b.days >= 0 && b.days <= 7), (b) => b.left) },
    stock: { low: wanted.filter(([id, n]) => (byVariant.get(id) ?? 0) < n).length, minimums: wanted.length, old: stockAge(data).bands.at(-1)!.pairs },
    wedding: dueOrders(weddingReady, today),
    online: { fresh: online.filter((s) => s === 'new').length, open: online.length },
    wholesale: dueOrders(wholesaleDue, today),
    approvals,
  };
}
