import { ageing, type StatementRow } from '../domain/ageing';
import type { Voucher } from '../domain/ledger';
import type { Paise } from '../domain/money';
import { isErased } from './customers';
import { openBills } from './payables';
import { dayOf, daysBetween, inPeriod, type Period } from './period';
import { average, buyerFinder, sum } from './reportCentre';
import { gatherFacts, percent, type GroupRow, type SaleFact } from './reports';
import type { DataState } from './store';
import type { ApprovalRequest, Party, Purchase, Shift } from './types';

/* The report centre: staff, customers, and who owes whom. */

// ------------------------------------------------------------------------------- staff

export interface SellerRow extends GroupRow {
  averageBill: Paise | null;
  pairsPerBill: number | null;
  discountShare: number;
}

/** By the salesperson on the line, not by who pressed "Save bill". A return counts for the one who sold the pair. */
export function sellers(facts: readonly SaleFact[], name: (id: string) => string): SellerRow[] {
  return gatherFacts(facts, (f) => [f.staffId, name(f.staffId)])
    .map((r) => ({ ...r, averageBill: average(r.sales, r.bills), pairsPerBill: r.bills > 0 ? Math.round((r.pairs * 100) / r.bills) / 100 : null, discountShare: percent(r.discount, r.listValue) }))
    .sort((a, b) => b.sales - a.sales);
}

export interface Approval {
  id: string;
  at: string;
  locationId: string;
  askedBy: string;
  reason: ApprovalRequest['reason'] | 'return_without_bill' | 'order_price';
  batchId?: string;
  qty: number;
  list: Paise | null;
  asked: Paise | null;
  given: Paise | null;
  status: ApprovalRequest['status'];
  decidedBy?: string;
  decidedAt?: string;
  note?: string;
  billNo?: string;
  orderNo?: string;
}

export const APPROVAL_NAMES: Record<Approval['reason'], string> = {
  over_limit: 'Discount above the limit', below_floor: 'Below the lowest price', bill_discount: 'Discount on the bill', cancel_bill: 'Cancel a bill',
  return_without_bill: 'Return without a bill', order_price: 'Price of a wedding order',
};
export const STATUS_NAMES: Record<Approval['status'], string> = { pending: 'Waiting', approved: 'Yes', rejected: 'No', countered: 'Yes, another amount', expired: 'No answer' };

/** The discount that was asked or allowed: the difference to the price for each pair, or the amount off the bill. */
export function discountOf(a: Approval, which: 'asked' | 'given'): Paise | null {
  const amount = a[which];
  if (amount === null || a.reason === 'cancel_bill' || a.reason === 'return_without_bill') return null;
  if (which === 'given' && a.status !== 'approved' && a.status !== 'countered') return null;
  if (a.reason === 'bill_discount' || a.reason === 'order_price') return amount;
  return a.list === null ? null : Math.max(0, a.list - amount) * a.qty;
}

/** The demo keeps its last 200 requests in the browser. */
export function approvalsOf(requests: readonly ApprovalRequest[], bills: DataState['bills'], locationId: string, p: Period, now = new Date()): Approval[] {
  const used = new Map<string, string>();
  for (const b of bills) {
    if (b.billApprovalId) used.set(b.billApprovalId, b.billNo);
    for (const l of b.lines) if (l.approvalId) used.set(l.approvalId, b.billNo);
  }
  return requests.filter((r) => inPeriod(r.createdAt, p)).map((r) => {
    const billNo = r.billId ? bills.find((b) => b.id === r.billId)?.billNo : used.get(r.id);
    return {
      id: r.id, at: r.createdAt, locationId, askedBy: r.requestedBy, reason: r.reason, qty: r.qty, list: r.listPrice, asked: r.asked, given: r.decided ?? null,
      status: r.status === 'pending' && r.expiresAt < now.toISOString() ? 'expired' as const : r.status, ...(r.batchId ? { batchId: r.batchId } : {}), ...(r.decidedBy ? { decidedBy: r.decidedBy } : {}),
      ...(r.decidedAt ? { decidedAt: r.decidedAt } : {}), ...(r.note ? { note: r.note } : {}), ...(billNo ? { billNo } : {}),
    };
  });
}

export interface ClosedShift {
  id: string;
  locationId: string;
  counter: string;
  openedAt: string;
  closedAt: string;
  openedBy: string;
  closedBy: string;
  expected: Paise;
  counted: Paise;
  /** Counted less expected: a minus is short. */
  difference: Paise;
}

export const closedShifts = (shifts: readonly Shift[], locationId: string, p: Period): ClosedShift[] =>
  shifts.flatMap((s) => (s.closedAt && inPeriod(s.closedAt, p) ? [{
    id: s.id, locationId, counter: '', openedAt: s.openedAt, closedAt: s.closedAt, openedBy: s.openedBy, closedBy: s.closedBy ?? '', expected: s.expected ?? 0,
    counted: s.counted ?? 0, difference: s.difference ?? 0,
  }] : [])).sort((a, b) => b.closedAt.localeCompare(a.closedAt));

export interface CashPerson {
  id: string;
  shifts: number;
  shortTimes: number;
  short: Paise;
  overTimes: number;
  over: Paise;
  net: Paise;
}

/** By who counted and closed the drawer. */
export function cashByPerson(shifts: readonly ClosedShift[]): CashPerson[] {
  const map = new Map<string, CashPerson>();
  for (const s of shifts) {
    const row = map.get(s.closedBy) ?? { id: s.closedBy, shifts: 0, shortTimes: 0, short: 0, overTimes: 0, over: 0, net: 0 };
    row.shifts += 1;
    row.net += s.difference;
    if (s.difference < 0) {
      row.shortTimes += 1;
      row.short += s.difference;
    } else if (s.difference > 0) {
      row.overTimes += 1;
      row.over += s.difference;
    }
    map.set(s.closedBy, row);
  }
  return [...map.values()].sort((a, b) => a.net - b.net);
}

// ------------------------------------------------------------------------------- customers

/** What one buyer did since the start. The server answers the same with report_buyers(). */
export interface BuyerHistory {
  /** As buyerFinder() makes it. */
  key: string;
  first: string;
  /** Last bill or return. */
  seen: string;
  bills: number;
  /** Bills less returns, with GST. */
  spent: Paise;
}

/** unlinked: bills of people who were deleted on request. They belong to nobody. */
export function buyerHistory(d: Pick<DataState, 'bills' | 'salesReturns' | 'parties'>, unlinked: ReadonlySet<string> = new Set()): BuyerHistory[] {
  const buyers = buyerFinder(d.parties);
  const erased = new Set(d.parties.filter(isErased).map((p) => p.id));
  const map = new Map<string, BuyerHistory>();
  const keyOfBill = new Map<string, string>();
  for (const b of d.bills) {
    const key = buyers.keyOf(b);
    if (b.status === 'cancelled' || !key || erased.has(key) || unlinked.has(b.id)) continue;
    keyOfBill.set(b.id, key);
    const row = map.get(key) ?? { key, first: b.billedAt, seen: b.billedAt, bills: 0, spent: 0 };
    row.bills += 1;
    row.spent += b.total;
    if (b.billedAt < row.first) row.first = b.billedAt;
    if (b.billedAt > row.seen) row.seen = b.billedAt;
    map.set(key, row);
  }
  for (const r of d.salesReturns) {
    const row = map.get(keyOfBill.get(r.billId) ?? '');
    if (!row) continue;
    row.spent -= r.total;
    if (r.at > row.seen) row.seen = r.at;
  }
  return [...map.values()];
}

/** An older bill than their first one belongs to someone who was deleted and had the same number. */
const isTheirs = (f: SaleFact, h: BuyerHistory): boolean => f.kind === 'return' || f.at >= h.first;

export interface TopBuyer extends GroupRow {
  mobile: string;
  kind: 'Customer' | 'Retailer' | '';
  averageBill: Paise | null;
  first: string | null;
  seen: string | null;
}

const NOBODY = 'No name or number';

/** Sales of the period by buyer. Bills without a name or number are one row, so the total is that of the Sales tab. */
export function topBuyers(facts: readonly SaleFact[], history: readonly BuyerHistory[], parties: readonly Party[]): TopBuyer[] {
  const buyers = buyerFinder(parties);
  const known = new Map(history.map((h) => [h.key, h]));
  const key = (f: SaleFact) => {
    const h = known.get(buyers.keyOf(f));
    return h && isTheirs(f, h) ? h.key : '';
  };
  return gatherFacts(facts, (f) => [key(f), '']).map((r) => {
    const b = buyers.get(r.key);
    const h = known.get(r.key);
    return {
      ...r, label: r.key ? b.name || b.mobile || 'Not saved' : NOBODY, mobile: b.mobile, kind: !r.key ? '' as const : b.party?.kind === 'retailer' ? 'Retailer' as const : 'Customer' as const,
      averageBill: average(r.sales, r.bills), first: h ? dayOf(h.first) : null, seen: h ? dayOf(h.seen) : null,
    };
  }).sort((a, b) => b.sales - a.sales);
}

export interface AwayRow {
  key: string;
  name: string;
  mobile: string;
  kind: 'Customer' | 'Retailer';
  seen: string;
  days: number;
  bills: number;
  spent: Paise;
  offers: boolean;
}

export function notSeen(history: readonly BuyerHistory[], parties: readonly Party[], days: number, today: string): AwayRow[] {
  const buyers = buyerFinder(parties);
  return history.flatMap((h) => {
    const seen = dayOf(h.seen);
    const away = daysBetween(seen, today);
    if (away < days) return [];
    const b = buyers.get(h.key);
    return [{ key: h.key, name: b.name, mobile: b.mobile, kind: b.party?.kind === 'retailer' ? 'Retailer' as const : 'Customer' as const, seen, days: away, bills: h.bills, spent: h.spent, offers: b.party?.marketingConsent ?? false }];
  }).sort((a, b) => b.spent - a.spent);
}

export interface NewOldRow extends GroupRow {
  people: number;
}

/** New: the very first bill of this buyer, in any store, is in the period. */
export function newAgainstReturning(facts: readonly SaleFact[], history: readonly BuyerHistory[], parties: readonly Party[], p: Period): NewOldRow[] {
  const buyers = buyerFinder(parties);
  const known = new Map(history.map((h) => [h.key, h]));
  const people = new Map<string, Set<string>>();
  const keyOf = (f: SaleFact): [string, string] => {
    const key = buyers.keyOf(f);
    const h = known.get(key);
    const group = !h || !isTheirs(f, h) ? '3' : dayOf(h.first) >= p.from ? '1' : '2';
    if (group !== '3') people.set(group, (people.get(group) ?? new Set()).add(key));
    return [group, { 1: 'New customers', 2: 'Came again', 3: NOBODY }[group]!];
  };
  return gatherFacts(facts, keyOf).map((r) => ({ ...r, people: people.get(r.key)?.size ?? 0 })).sort((a, b) => a.key.localeCompare(b.key));
}

/** Wholesale bills by retailer, less returns. */
export const retailers = (facts: readonly SaleFact[], parties: readonly Party[]): GroupRow[] => {
  const names = new Map(parties.map((p) => [p.id, p.name]));
  return gatherFacts(facts.filter((f) => f.channel === 'wholesale'), (f) => [f.customerId ?? '', names.get(f.customerId ?? '') ?? NOBODY]).sort((a, b) => b.sales - a.sales);
};

// ------------------------------------------------------------------------------- who owes whom

export interface DueRow {
  partyId: string;
  owed: Paise;
  d30: Paise;
  d60: Paise;
  d90: Paise;
  older: Paise;
  days: number;
  /** Money we hold for orders. Not taken off owed. */
  advance: Paise;
}

/** One account of each party as a statement: the "customers owe us" account of the books, person by person. */
export function dueRows(books: readonly Voucher[], now = new Date()): DueRow[] {
  const map = new Map<string, StatementRow[]>();
  const advance = new Map<string, number>();
  for (const v of [...books].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) {
    const net = new Map<string, number>();
    for (const l of v.lines) {
      if (l.account === 'debtors') net.set(l.partyId ?? '', (net.get(l.partyId ?? '') ?? 0) + l.amount);
      if (l.account === 'customer_advance') advance.set(l.partyId ?? '', (advance.get(l.partyId ?? '') ?? 0) - l.amount);
    }
    for (const [id, n] of net) if (n !== 0) map.set(id, [...(map.get(id) ?? []), { id: v.id, at: v.at, text: v.text, debit: Math.max(0, n), credit: Math.max(0, -n), balance: 0 }]);
  }
  return [...map].map(([partyId, rows]) => {
    const { oldestDays, ...age } = ageing(rows, now);
    return { partyId, owed: sum(rows, (r) => r.debit - r.credit), ...age, days: oldestDays, advance: advance.get(partyId) ?? 0 };
  }).filter((r) => r.owed !== 0);
}

export interface VendorDue {
  partyId: string;
  owed: Paise;
  d30: Paise;
  d60: Paise;
  d90: Paise;
  older: Paise;
  /** Paid ahead, or for pairs sent back: they owe us. */
  credit: Paise;
  days: number;
  bills: number;
}

/** Open bills as "Vendor payments" has them, by the age of the lot. All rows are "We owe vendors" of the books. */
export function vendorDues(joined: readonly Voucher[], purchases: readonly Purchase[], today: string): VendorDue[] {
  const ids = new Set(joined.flatMap((v) => v.lines.filter((l) => l.account === 'creditors').map((l) => l.partyId)));
  const cameIn = new Map(purchases.map((p) => [p.id, p.receivedOn]));
  return [...ids].map((id) => {
    const { bills, credit } = openBills(joined, 'creditors', id);
    const row: VendorDue = { partyId: id ?? '', owed: -credit, d30: 0, d60: 0, d90: 0, older: 0, credit, days: 0, bills: 0 };
    for (const b of bills) {
      if (b.left <= 0) continue;
      const days = Math.max(0, daysBetween(cameIn.get(b.key) ?? dayOf(b.at), today));
      row[days <= 30 ? 'd30' : days <= 60 ? 'd60' : days <= 90 ? 'd90' : 'older'] += b.left;
      row.owed += b.left;
      row.bills += 1;
      row.days = Math.max(row.days, days);
    }
    return row;
  }).filter((r) => r.owed !== 0 || r.credit !== 0).sort((a, b) => b.owed - a.owed);
}
