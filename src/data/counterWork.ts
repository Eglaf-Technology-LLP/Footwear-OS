import { financialYear } from '../domain/billNumber';
import type { Paise } from '../domain/money';
import type { Offer } from '../domain/offers';
import type { LangId } from '../lang/say';
import { isValidMobile, nowIso, uid } from '../lib/util';
import { createModuleStore } from './moduleStore';
import { dayOf, type Period } from './period';
import { localDay } from './purchase';
import { useData } from './store';
import type { Bill, CreditNote, SalesReturn, Shift } from './types';

/*
 * Gift vouchers, home delivery, the language of a customer's bill, and what was taken off a bill before it was saved.
 * In the demo this store is the truth. Live, src/live/modules/counterWork.ts fills it from the server.
 */

export interface VoucherInput {
  amount: Paise;
  buyer?: string;
  mobile?: string;
  how: 'cash' | 'upi' | 'card';
  /** Of the UPI or card payment. */
  reference?: string;
}
/** A credit note of the same id and number does the paying. */
export interface GiftVoucher extends VoucherInput {
  id: string;
  no: string;
  at: string;
  expiresAt: string;
  by: string;
  locationId?: string;
  voided?: boolean;
  /** Live: what is left, as the server counted it. */
  balance?: Paise;
}

export interface DeliveryInput {
  name?: string;
  mobile?: string;
  address: string;
  note?: string;
  /** Taken at the door, apart from the bill. */
  charge: Paise;
  /** YYYY-MM-DD */
  dueOn: string;
}
export interface Delivery extends DeliveryInput {
  id: string;
  billId: string;
  billNo: string;
  total: Paise;
  /** On udhaar when the bill was made. */
  toPay: Paise;
  cancelled?: boolean;
  at: string;
  locationId?: string;
  by: string;
  carrier?: string;
  sentAt?: string;
  outcome?: 'delivered' | 'back';
  closedAt?: string;
}
export type DeliveryStep = { step: 'sent'; carrier: string } | { step: 'delivered' } | { step: 'back' };

export interface CounterEvent {
  id: string;
  at: string;
  kind: 'line_removed' | 'bill_cleared' | 'held_removed';
  staffId: string;
  pairs: number;
  value: Paise;
  what: string;
}

interface CounterWork {
  vouchers: GiftVoucher[];
  deliveries: Delivery[];
  /** By customer. */
  languages: Record<string, LangId>;
  /** Live: offer id → its coupon code. The demo keeps the code in the offer. */
  codes: Record<string, string>;
  /** Demo only: live, the server keeps them. */
  events: CounterEvent[];
  /** Live: the target of this month and what the server counted against it. */
  targets: { staffId: string; month: string; target: Paise; sales: Paise }[];
}
export const useCounterWork = createModuleStore<CounterWork>('counter-work', () => ({ vouchers: [], deliveries: [], languages: {}, codes: {}, events: [], targets: [] }));

/** Made on this device and not on the server yet, oldest first. error: refused, so a person must look. */
export const useUnsentWork = createModuleStore<{ deliveries: (Delivery & { error?: string })[]; events: (CounterEvent & { locationId: string })[] }>('counter-unsent', () => ({ deliveries: [], events: [] }), true);

/** How this device works. Other devices are not touched. */
export const useCounterLook = createModuleStore<{ touch: boolean; sound: boolean }>('counter-look', () => ({ touch: false, sound: true }), true);

/** Pairs taken out to show, on this device only. They stay in stock. */
export interface Trial { id: string; variantId: string; at: string; by: string }
export const useTrials = createModuleStore<{ items: Trial[] }>('trials', () => ({ items: [] }), true);

export function takeOut(variantId: string, staffId: string): void {
  useTrials.setState((s) => ({ items: [...s.items, { id: uid(), variantId, at: nowIso(), by: staffId }] }));
}
export function putBack(id: string): void {
  useTrials.setState((s) => ({ items: s.items.filter((t) => t.id !== id) }));
}
/** The pair is on the bill now, so it is no longer only out to show. */
export function billedTrial(variantId: string): void {
  const t = useTrials.getState().items.find((x) => x.variantId === variantId);
  if (t) putBack(t.id);
}

export const codeOf = (o: Offer, codes: Record<string, string>): string | undefined => o.code ?? codes[o.id];

function requireStaff(staffId: string): 'owner' | 'manager' | 'cashier' | 'salesperson' {
  const s = useData.getState().staff.find((x) => x.id === staffId && !x.inactive);
  if (!s) throw new Error('Enter your PIN first');
  return s.role;
}
function person(input: { name?: string | undefined; mobile?: string | undefined }): { name?: string; mobile?: string } {
  const [name, mobile] = [input.name?.trim(), input.mobile?.trim()];
  if (mobile && !isValidMobile(mobile)) throw new Error('Enter a 10-digit mobile number');
  return { ...(name ? { name } : {}), ...(mobile ? { mobile } : {}) };
}

// ------------------------------------------------------------------------------- gift vouchers

export function checkVoucher(input: VoucherInput): VoucherInput {
  if (!Number.isInteger(input.amount) || input.amount < 10_000 || input.amount > 10_000_000 || input.amount % 100 !== 0) throw new Error('A gift voucher is for ₹100 to ₹1,00,000, in whole rupees');
  const { name, mobile } = person({ name: input.buyer, mobile: input.mobile });
  const reference = input.how === 'cash' ? '' : input.reference?.trim();
  return { amount: input.amount, how: input.how, ...(name ? { buyer: name } : {}), ...(mobile ? { mobile } : {}), ...(reference ? { reference } : {}) };
}

export const voucherLeft = (v: GiftVoucher, notes: readonly CreditNote[]): Paise => {
  if (v.voided) return 0;
  const note = notes.find((n) => n.id === v.id);
  return note ? note.amount - note.used : v.balance ?? 0;
};
export type VoucherStatus = 'open' | 'part' | 'used' | 'expired' | 'voided';
export function voucherStatus(v: GiftVoucher, notes: readonly CreditNote[], now = nowIso()): VoucherStatus {
  const left = voucherLeft(v, notes);
  return v.voided ? 'voided' : left <= 0 ? 'used' : v.expiresAt <= now ? 'expired' : left < v.amount ? 'part' : 'open';
}

export function sellVoucher(input: VoucherInput, staffId: string): GiftVoucher {
  requireStaff(staffId);
  const v = checkVoucher(input);
  const at = nowIso();
  const fy = financialYear(new Date(at));
  const { vouchers } = useCounterWork.getState();
  const n = Math.max(0, ...vouchers.filter((x) => x.no.split('/')[1] === fy).map((x) => Number(x.no.split('/')[2]))) + 1;
  const no = `GV/${fy}/${String(n).padStart(8, '0')}`;
  useData.getState().recordMoney({ direction: 'in', mode: v.how, amount: v.amount, account: 'credit_notes', text: `Gift voucher ${no} sold`, staffId });
  const end = new Date(at);
  end.setFullYear(end.getFullYear() + 1);
  const saved: GiftVoucher = { ...v, id: uid(), no, at, expiresAt: end.toISOString(), by: staffId };
  useData.setState((s) => ({ creditNotes: [{ id: saved.id, no, amount: v.amount, used: 0, issuedAt: at, expiresAt: saved.expiresAt }, ...s.creditNotes] }));
  useCounterWork.setState({ vouchers: [saved, ...vouchers] });
  return saved;
}

export function voidVoucher(id: string, how: VoucherInput['how'], staffId: string): void {
  if (!['owner', 'manager'].includes(requireStaff(staffId))) throw new Error('Only the owner or a manager can take a gift voucher back');
  const v = useCounterWork.getState().vouchers.find((x) => x.id === id);
  if (!v || v.voided) throw new Error('This voucher was already taken back');
  const status = voucherStatus(v, useData.getState().creditNotes);
  if (status === 'expired') throw new Error('This voucher has expired');
  if (status !== 'open') throw new Error('Something was already bought with this voucher');
  useData.getState().recordMoney({ direction: 'out', mode: how, amount: v.amount, account: 'credit_notes', text: `Gift voucher ${v.no} taken back`, staffId });
  useData.setState((s) => ({ creditNotes: s.creditNotes.map((n) => (n.id === id ? { ...n, used: n.amount } : n)) }));
  useCounterWork.setState((s) => ({ vouchers: s.vouchers.map((x) => (x.id === id ? { ...x, voided: true } : x)) }));
}

// ------------------------------------------------------------------------------- home delivery

export function checkDelivery(input: DeliveryInput, today = localDay()): DeliveryInput {
  const [address, note] = [input.address.trim(), input.note?.trim()];
  if (address.length < 5) throw new Error('Enter the address');
  if (!input.dueOn || input.dueOn < today) throw new Error('Choose the day of the delivery, today or later');
  if (!Number.isInteger(input.charge) || input.charge < 0 || input.charge > 1_000_000) throw new Error('Enter the charge in rupees, or leave it empty');
  return { ...person(input), address, charge: input.charge, dueOn: input.dueOn, ...(note ? { note } : {}) };
}

export function newDelivery(input: DeliveryInput, bill: Bill, staffId: string): Delivery {
  requireStaff(staffId);
  return {
    ...input, id: uid(), billId: bill.id, billNo: bill.billNo, total: bill.total, toPay: bill.payments.filter((p) => p.mode === 'credit').reduce((a, p) => a + p.amount, 0), at: bill.billedAt, by: staffId,
    ...(bill.locationId ? { locationId: bill.locationId } : {}),
  };
}

export function stepDelivery(id: string, s: DeliveryStep, staffId: string): void {
  requireStaff(staffId);
  const d = useCounterWork.getState().deliveries.find((x) => x.id === id);
  if (!d || d.closedAt) throw new Error('This delivery is already closed');
  if (s.step === 'sent' && !s.carrier.trim()) throw new Error('Say who takes it');
  const at = nowIso();
  const next: Delivery = s.step === 'sent' ? { ...d, carrier: s.carrier.trim(), sentAt: at } : { ...d, outcome: s.step, closedAt: at, sentAt: d.sentAt ?? at };
  useCounterWork.setState((x) => ({ deliveries: x.deliveries.map((y) => (y.id === id ? next : y)) }));
}

export type DeliveryStatus = 'waiting' | 'sent' | 'delivered' | 'back' | 'cancelled';
export const deliveryStatus = (d: Delivery): DeliveryStatus => d.outcome ?? (d.cancelled ? 'cancelled' : d.sentAt ? 'sent' : 'waiting');
export const DELIVERY_STATUS: Record<DeliveryStatus, string> = { waiting: 'To be sent', sent: 'On the way', delivered: 'Delivered', back: 'Came back', cancelled: 'Bill cancelled' };
export const isLateDelivery = (d: Delivery, today = localDay()): boolean => !d.closedAt && !d.cancelled && d.dueOn < today;

// ------------------------------------------------------------------------------- what the owner should look at

/** One person in a period. Money in paise. */
export interface WatchRow {
  staffId: string;
  /** Pairs taken off a bill before it was saved. */
  removed: number;
  removedValue: Paise;
  bills: number;
  listTotal: Paise;
  /** Discount given by hand, offers left out. */
  off: Paise;
  cancelled: number;
  cancelledValue: Paise;
  returns: number;
  returnedValue: Paise;
  /** Cash missing when this person closed a shift. */
  short: Paise;
}
export interface WatchEvent {
  at: string;
  kind: CounterEvent['kind'] | 'bill_cancelled';
  staffId: string;
  pairs: number;
  value: Paise;
  what: string;
}
export interface Watch { people: WatchRow[]; events: WatchEvent[] }

export const offPercent = (r: WatchRow): number => (r.listTotal > 0 ? Math.round((r.off * 1000) / r.listTotal) / 10 : 0);

/** Why this person is worth a question. It is a hint, not a proof: a busy festival day looks the same. */
export function reasons(r: WatchRow): string[] {
  return [
    ...(r.removed >= 5 && r.removed * 4 >= r.bills ? [`${r.removed} pairs taken off before saving`] : []),
    ...(r.cancelled >= 3 ? [`${r.cancelled} bills cancelled`] : []),
    ...(r.bills >= 3 && offPercent(r) >= 10 ? [`${offPercent(r)}% discount on all bills`] : []),
    ...(r.returns >= 3 && r.returns * 10 >= r.bills ? [`${r.returns} returns taken`] : []),
    ...(r.short >= 20_000 ? [`Cash was short by ₹${Math.round(r.short / 100).toLocaleString('en-IN')}`] : []),
  ];
}

export function watchFrom(d: { bills: readonly Bill[]; salesReturns: readonly SalesReturn[]; shifts: readonly Shift[] }, events: readonly CounterEvent[], period: Period): Watch {
  const inside = (at: string | undefined) => at !== undefined && dayOf(at) >= period.from && dayOf(at) <= period.to;
  const rows = new Map<string, WatchRow>();
  const add = (staffId: string | undefined, patch: Partial<Omit<WatchRow, 'staffId'>>) => {
    if (!staffId) return;
    const r = rows.get(staffId) ?? { staffId, removed: 0, removedValue: 0, bills: 0, listTotal: 0, off: 0, cancelled: 0, cancelledValue: 0, returns: 0, returnedValue: 0, short: 0 };
    for (const [k, n] of Object.entries(patch) as [keyof Omit<WatchRow, 'staffId'>, number][]) r[k] += n;
    rows.set(staffId, r);
  };
  const mine = events.filter((e) => inside(e.at));
  for (const e of mine) add(e.staffId, { removed: e.pairs, removedValue: e.value });
  const cancelled = d.bills.filter((b) => b.status === 'cancelled' && inside(b.cancelledAt));
  for (const b of cancelled) add(b.cancelledBy, { cancelled: 1, cancelledValue: b.total });
  for (const b of d.bills) {
    if (b.status !== 'cancelled' && (b.channel ?? 'retail') === 'retail' && inside(b.billedAt)) add(b.createdBy, { bills: 1, listTotal: b.listTotal, off: b.lineDiscount + (b.offerName ? 0 : b.billDiscount) });
  }
  for (const r of d.salesReturns) if (inside(r.at)) add(r.createdBy, { returns: 1, returnedValue: r.total });
  for (const s of d.shifts) if (inside(s.closedAt) && (s.difference ?? 0) < 0) add(s.closedBy, { short: -s.difference! });
  return {
    people: [...rows.values()],
    events: [
      ...mine.map(({ id: _i, ...e }): WatchEvent => e),
      ...cancelled.map((b): WatchEvent => ({
        at: b.cancelledAt!, kind: 'bill_cancelled', staffId: b.cancelledBy ?? '', pairs: b.lines.reduce((a, l) => a + l.qty, 0), value: b.total, what: `${b.billNo}: ${b.cancelReason ?? ''}`,
      })),
    ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 500),
  };
}

// ------------------------------------------------------------------------------- a customer deleted on request

const theirs = (d: Delivery, customerId: string, mobile: string | undefined): boolean =>
  Boolean((mobile && d.mobile === mobile) || useData.getState().bills.some((b) => b.id === d.billId && b.customerId === customerId));
export const hasOpenDelivery = (customerId: string, mobile: string | undefined): boolean => useCounterWork.getState().deliveries.some((d) => !d.closedAt && theirs(d, customerId, mobile));

export function eraseFromCounter(customerId: string, mobile: string | undefined): void {
  useCounterWork.setState((s) => ({
    deliveries: s.deliveries.map((d) => {
      if (!theirs(d, customerId, mobile)) return d;
      const { name: _n, mobile: _m, note: _t, ...rest } = d;
      return { ...rest, address: '' };
    }),
    vouchers: s.vouchers.map((v) => {
      if (!mobile || v.mobile !== mobile) return v;
      const { buyer: _b, mobile: _m, ...rest } = v;
      return rest;
    }),
    languages: Object.fromEntries(Object.entries(s.languages).filter(([id]) => id !== customerId)),
  }));
}
