import { expectedCash } from '../domain/shift';
import type { AccountId } from '../domain/ledger';
import { formatINR, type Paise } from '../domain/money';
import { formatDate, formatTime } from '../lib/util';
import { deskSales, waysOf, type DeskSales, type Ways } from './desk';
import { inPeriod } from './period';
import { EXPENSE_ACCOUNTS, MODE_NAMES } from './reports';
import { MAIN_LOCATION, shiftFigures } from './selectors';
import type { DataState } from './store';
import type { PaymentMode } from './types';

/* One page for one day of one store. Live, day_end() on the server gives the same figures. */

export interface DrawerMove {
  at: string;
  kind: 'in' | 'out';
  amount: Paise;
  reason: string;
  counter: string;
  /** Missing: the money is not sorted into an account yet. */
  account?: AccountId;
}
export interface DayShift {
  id: string;
  counter: string;
  openedAt: string;
  openedBy: string;
  closedAt?: string;
  closedBy?: string;
  opening: Paise;
  sales: Paise;
  returns: Paise;
  cashIn: Paise;
  cashOut: Paise;
  expected: Paise;
  counted?: Paise;
  difference?: Paise;
}
export interface DayEnd {
  sales: Omit<DeskSales, 'profit'>;
  ways: Ways;
  bills: { total: Paise; roundOff: Paise; cancelled: number };
  returns: { count: number; total: Paise };
  cash: DrawerMove[];
  /** Udhaar paid back: through a drawer, to the bank, or in cash that did not go through a counter. */
  collected: { drawer: Paise; bank: Paise; outside: Paise };
  /** Whole shifts that were open on this day, also when they began earlier. */
  shifts: DayShift[];
}

const add = <T,>(list: readonly T[], pick: (x: T) => number) => list.reduce((a, x) => a + pick(x), 0);

export function dayEndFrom(d: DataState, day: string, locationId = ''): DayEnd {
  const p = { from: day, to: day };
  const here = (id: string | undefined) => !locationId || (id ?? MAIN_LOCATION) === locationId;
  const bills = d.bills.filter((b) => inPeriod(b.billedAt, p) && here(b.locationId));
  const good = bills.filter((b) => b.status !== 'cancelled');
  const returns = d.salesReturns.filter((r) => inPeriod(r.at, p) && here(r.locationId));
  const name = (id: string | undefined) => d.staff.find((s) => s.id === id)?.name ?? '';
  // The demo has one counter, in the main store.
  const counter = here(undefined);
  const vouchers = new Map(d.vouchers.map((v) => [v.id, v]));
  const collected = { drawer: 0, bank: 0, outside: 0 };
  for (const v of d.vouchers) {
    if (!inPeriod(v.at, p)) continue;
    const amount = -add(v.lines.filter((l) => l.account === 'debtors'), (l) => l.amount);
    if (!amount) continue;
    const drawer = d.cashMovements.some((c) => c.voucherId === v.id);
    if (drawer) collected.drawer += counter ? amount : 0;
    else collected[v.lines.some((l) => l.account === 'bank') ? 'bank' : 'outside'] += amount;
  }
  const { profit: _, ...sales } = deskSales(d, p, false, locationId);
  return {
    sales, ways: waysOf(d, p, locationId),
    bills: { total: add(good, (b) => b.total), roundOff: add(good, (b) => b.roundOff), cancelled: bills.length - good.length },
    returns: { count: returns.length, total: add(returns, (r) => r.total) },
    cash: !counter ? [] : d.cashMovements.filter((c) => inPeriod(c.at, p)).sort((a, b) => a.at.localeCompare(b.at)).map((c) => {
      const paid = vouchers.get(c.voucherId ?? '');
      // Money for an expense bill is the expense, not a payment to a vendor.
      const bill = vouchers.get(paid?.refId ?? '')?.lines.find((l) => EXPENSE_ACCOUNTS.includes(l.account));
      const account = bill?.account ?? paid?.lines.filter((l) => l.account !== 'cash').sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))[0]?.account;
      return { at: c.at, kind: c.kind, amount: c.amount, reason: c.reason, counter: d.settings.seriesPrefix, ...(account ? { account } : {}) };
    }),
    collected,
    shifts: !counter ? [] : d.shifts.filter((s) => inPeriodOf(s.openedAt, s.closedAt, day)).sort((a, b) => a.openedAt.localeCompare(b.openedAt)).map((s) => {
      const f = shiftFigures(s, d.bills, d.cashMovements, d.salesReturns);
      return {
        id: s.id, counter: d.settings.seriesPrefix, openedAt: s.openedAt, openedBy: name(s.openedBy), opening: f.openingFloat, sales: f.cashSales, returns: f.cashRefunds ?? 0,
        cashIn: f.cashIn, cashOut: f.cashOut, expected: s.expected ?? expectedCash(f),
        ...(s.closedAt ? { closedAt: s.closedAt, closedBy: name(s.closedBy) } : {}),
        ...(s.counted !== undefined ? { counted: s.counted } : {}), ...(s.difference !== undefined ? { difference: s.difference } : {}),
      };
    }),
  };
}

const inPeriodOf = (opened: string, closed: string | undefined, day: string) => {
  const before = { from: '0000-01-01', to: day };
  const after = { from: day, to: '9999-12-31' };
  return inPeriod(opened, before) && (!closed || inPeriod(closed, after));
};

/** What the page adds up from the parts. */
export function dayTotals(d: DayEnd) {
  const moved = (kind: 'in' | 'out', ok: (m: DrawerMove) => boolean = () => true) => add(d.cash.filter((m) => m.kind === kind && ok(m)), (m) => m.amount);
  return {
    net: d.bills.total - d.returns.total,
    udhaarGiven: d.ways.received.credit ?? 0,
    udhaarBack: d.collected.drawer + d.collected.bank + d.collected.outside,
    cashIn: moved('in'), cashOut: moved('out'),
    expenses: moved('out', (m) => m.account !== undefined && EXPENSE_ACCOUNTS.includes(m.account)),
    unsorted: moved('out', (m) => m.account === undefined),
    difference: add(d.shifts, (s) => s.difference ?? 0),
    open: d.shifts.filter((s) => !s.closedAt).length,
  };
}

/** Changes made after a shift was closed (a cancelled bill), so that every column of the page adds up. */
export const laterChange = (s: DayShift): Paise => s.expected - (s.opening + s.sales - s.returns + s.cashIn - s.cashOut);

export function wayRows(w: Ways): { mode: PaymentMode; name: string; received: Paise; returned: Paise }[] {
  return (Object.keys(MODE_NAMES) as PaymentMode[]).flatMap((mode) => {
    const [received, returned] = [w.received[mode] ?? 0, w.returned[mode] ?? 0];
    return received || returned ? [{ mode, name: mode === 'credit' ? 'Udhaar (not paid)' : MODE_NAMES[mode], received, returned }] : [];
  });
}

/** No profit and no cost in it: a phone gets shown around. */
export function dayEndText(d: DayEnd, day: string, shop: string, store: string): string {
  const t = dayTotals(d);
  const money = (n: number) => formatINR(n, n % 100 === 0);
  return [
    `${shop}, ${store}`, `Day end ${formatDate(`${day}T12:00:00`)}`, '',
    `Bills: ${d.sales.bills}, ${money(d.bills.total)}`,
    d.returns.count ? `Returns: ${d.returns.count}, ${money(d.returns.total)}` : '',
    `Sale after returns: ${money(t.net)}`, `Pairs: ${d.sales.pairs}`,
    ...wayRows(d.ways).map((w) => `${w.name}: ${money(w.received - w.returned)}`),
    t.udhaarBack ? `Udhaar received: ${money(t.udhaarBack)}` : '',
    t.cashIn ? `Cash put into the drawer: ${money(t.cashIn)}` : '', t.cashOut ? `Cash taken out: ${money(t.cashOut)}` : '',
    ...d.shifts.map((s) => `Shift ${s.counter} ${formatTime(s.openedAt)}: ${
      s.closedAt === undefined ? `still open, should have ${money(s.expected)}` : s.difference === 0 ? `counted ${money(s.counted ?? 0)}, matches` : `counted ${money(s.counted ?? 0)}, ${(s.difference ?? 0) < 0 ? 'short' : 'extra'} ${money(Math.abs(s.difference ?? 0))}`}`),
    d.bills.cancelled ? `Cancelled bills: ${d.bills.cancelled}` : '',
  ].filter((x, i) => x !== '' || i === 2).join('\n');
}
