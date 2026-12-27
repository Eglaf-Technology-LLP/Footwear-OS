import type { Voucher } from '../domain/ledger';
import { allocate, formatINR, type Paise } from '../domain/money';
import { decidePrice, discountPercent, type ApprovalReason, type StaffPolicy } from '../domain/pricing';
import { normaliseSize } from '../domain/sizes';
import { formatDate } from '../lib/util';
import { dayDiff } from './karigar';
import { isMadeToOrder } from './selectors';
import { findVariant } from './purchase';
import type { ApprovalRequest, Batch, Bill, Party, Settings, Variant } from './types';

/*
 * Wedding and custom orders. No React and no storage here.
 *
 * Where an order stands is worked out, never stored: delivered when a bill exists for it, ready when
 * every pair is in stock, with the karigar while a job is open. So the board cannot disagree with
 * the stock or the bills.
 */

export const OCCASIONS = ['Wedding', 'Engagement', 'Festival', 'Party', 'Other'] as const;

export interface OrderItem {
  id: string;
  person: string;
  /** Shoe size; or only the foot length, in millimetres. */
  size?: string;
  footMm?: number;
  /** The design ordered, or the nearest one: it gives the usual price, the GST and the HSN. */
  designId: string;
  colour: string;
  /** Embroidery, a name, any change to the design. */
  details?: string;
  photo?: string;
  /** Live, photos come only when the order is opened. */
  hasPhoto?: boolean;
  /** Usual price of this design and size on the day of the order. */
  listPrice: Paise;
  /** Agreed with the customer. */
  price: Paise;
  floor: Paise;
  /** A pair taken from the shop's stock instead of being made. */
  batchId?: string;
  /** Where that pair is kept. */
  heldAt?: string;
}

export interface PriceApproval {
  requestId: string;
  by: string;
  /** Total discount allowed on the whole order. */
  off: Paise;
  /** The owner decided, so a price below the floor is allowed too. */
  owner: boolean;
}

export interface Order {
  id: string;
  no: number;
  at: string;
  bookedBy: string;
  customerId: string;
  occasion: string;
  /** Local days, YYYY-MM-DD. */
  functionDate: string;
  readyBy: string;
  items: OrderItem[];
  note?: string;
  approval?: PriceApproval;
  cancelled?: { at: string; by: string; reason: string; refunded: Paise; kept: Paise };
  /** Changes after booking, newest first. */
  history: { at: string; by: string; text: string }[];
  /** Live: what the server worked out. A counter does not hold the bills, jobs and entries behind it. */
  live?: {
    stage: OrderStage;
    taken: Paise;
    refunded: Paise;
    left: Paise;
    bill?: { id: string; billNo: string; total: Paise; at: string };
    job?: { id: string; no: number; karigarId: string; dueOn: string };
  };
}

/** Live: one lot kept for wedding orders. No place: a made pair, kept wherever it lies. */
export interface KeptPair {
  orderId: string;
  batchId: string;
  qty: number;
  locationId?: string;
  made: boolean;
}

export type OrderStage = 'booked' | 'karigar' | 'ready' | 'delivered' | 'cancelled';
export const STAGE_LABEL: Record<OrderStage, string> = { booked: 'Booked', karigar: 'With karigar', ready: 'Ready', delivered: 'Delivered', cancelled: 'Cancelled' };

export const orderNo = (o: Pick<Order, 'no'>): string => `O-${String(o.no).padStart(4, '0')}`;
export const orderTotal = (o: Pick<Order, 'items'>): Paise => o.items.reduce((a, i) => a + i.price, 0);
export const approvalKey = (orderId: string): string => `order:${orderId}`;

export function itemSize(i: Pick<OrderItem, 'size' | 'footMm'>): string {
  if (i.size?.trim()) return normaliseSize(i.size);
  return i.footMm ? `${i.footMm / 10} CM` : '';
}

/**
 * A made-to-order pair gets its own entry in the design, for example "Maroon (order 12-1)". Without
 * that, its special price would become the price of every ordinary pair of the same size.
 */
export function itemColour(o: Pick<Order, 'no' | 'items'>, item: OrderItem): string {
  return `${item.colour.trim()} (order ${o.no}-${o.items.findIndex((i) => i.id === item.id) + 1})`.trim();
}

export interface UsualPrice {
  list: Paise;
  floor: Paise;
}

/** Today's price of this size, or of the dearest size when this one was never stocked. */
export function usualPrice(designId: string, size: string, colour: string, data: { variants: readonly Variant[]; batches: readonly Batch[] }): UsualPrice | null {
  const own = data.variants.filter((v) => v.designId === designId && !isMadeToOrder(v));
  const exact = own.find((v) => v.size.toLowerCase() === size.toLowerCase() && v.colour.toLowerCase() === colour.trim().toLowerCase());
  const variant = exact ?? [...own].sort((a, b) => b.listPrice - a.listPrice)[0];
  if (!variant) return null;
  const newest = data.batches.filter((b) => b.variantId === variant.id).sort((a, b) => b.lotNo - a.lotNo)[0];
  return { list: variant.listPrice, floor: Math.min(variant.listPrice, newest?.floorPrice ?? variant.listPrice) };
}

export type OrderPriceCheck =
  | { status: 'ok'; off: Paise; percent: number }
  | { status: 'needs_approval'; off: Paise; percent: number; approver: 'manager' | 'owner'; reason: ApprovalReason };

/**
 * The counter's price rules (src/domain/pricing.ts) on a whole order: every pair, after its share of
 * any extra discount, against its usual price and its floor.
 */
export function checkOrderPrice(items: readonly Pick<OrderItem, 'listPrice' | 'price' | 'floor'>[], extra: Paise, policy: StaffPolicy): OrderPriceCheck {
  const total = items.reduce((a, i) => a + i.price, 0);
  if (!Number.isSafeInteger(extra) || extra < 0) throw new Error('The discount is not a valid amount');
  if (extra > total) throw new Error('The discount is larger than the order');
  const shares = allocate(extra, items.map((i) => i.price));
  const list = items.reduce((a, i) => a + Math.max(i.listPrice, i.price), 0);
  const off = list - total + extra;
  const percent = discountPercent(list, list - off);
  let worst: Extract<OrderPriceCheck, { status: 'needs_approval' }> | null = null;
  items.forEach((i, n) => {
    const listPrice = Math.max(i.listPrice, i.price);
    const d = decidePrice({ listPrice, mrp: listPrice, floorPrice: i.floor, finalPrice: i.price - (shares[n] ?? 0) }, policy);
    if (d.status === 'blocked') throw new Error('Enter a valid price');
    if (d.status === 'needs_approval' && (!worst || d.approver === 'owner')) {
      worst = { status: 'needs_approval', off, percent, approver: d.approver, reason: worst?.reason === 'below_floor' ? 'below_floor' : d.reason };
    }
  });
  return worst ?? { status: 'ok', off, percent };
}

/** Has the owner or a manager already allowed this much, and may that person allow it? */
export function isCovered(check: OrderPriceCheck, approval: PriceApproval | undefined): boolean {
  if (check.status === 'ok') return true;
  if (!approval || approval.off < check.off) return false;
  return check.reason !== 'below_floor' || approval.owner;
}

/** Turns a decision from the phone into an approval on the order. */
export function approvalFrom(r: ApprovalRequest, isOwner: (staffId: string) => boolean): PriceApproval | null {
  if ((r.status !== 'approved' && r.status !== 'countered') || r.decided === undefined || !r.decidedBy) return null;
  return { requestId: r.id, by: r.decidedBy, off: r.decided, owner: isOwner(r.decidedBy) };
}

export interface OrderMoney {
  total: Paise;
  taken: Paise;
  refunded: Paise;
  /** Advance not yet used on a bill, given back or kept. */
  left: Paise;
  balance: Paise;
}

/** Read from the books: receipts and refunds that name this order, less what its bill used. */
export function orderMoney(o: Order, vouchers: readonly Voucher[], bills: readonly Bill[]): OrderMoney {
  if (o.live) {
    const { taken, refunded, left } = o.live;
    return { total: orderTotal(o), taken, refunded, left, balance: Math.max(0, orderTotal(o) - left) };
  }
  let taken = 0;
  let out = 0;
  for (const v of vouchers) {
    if (v.refId !== o.id) continue;
    for (const l of v.lines) {
      if (l.account !== 'customer_advance') continue;
      if (l.amount < 0) taken -= l.amount;
      else out += l.amount;
    }
  }
  const used = bills
    .filter((b) => b.orderId === o.id && b.status !== 'cancelled')
    .reduce((a, b) => a + b.payments.filter((p) => p.mode === 'advance').reduce((x, p) => x + p.amount, 0), 0);
  const total = orderTotal(o);
  const left = taken - out - used;
  return { total, taken, refunded: out, left, balance: Math.max(0, total - left) };
}

/** The pair in stock for this item, if it has come. */
export function itemBatch(o: Order, item: OrderItem, data: { variants: readonly Variant[]; batches: readonly Batch[] }, stock: ReadonlyMap<string, number>): Batch | undefined {
  if (item.batchId) return data.batches.find((b) => b.id === item.batchId && (stock.get(b.id) ?? 0) > 0);
  const v = findVariant(data.variants, item.designId, itemSize(item), itemColour(o, item));
  return v && data.batches.find((b) => b.variantId === v.id && (stock.get(b.id) ?? 0) > 0);
}

/** Pairs promised to people whose order is still open, by lot. */
export function keptPairs(
  orders: readonly Order[],
  data: { variants: readonly Variant[]; batches: readonly Batch[]; bills: readonly Bill[] },
  locationId: string,
  options: { exceptOrder?: string; shelfOnly?: boolean },
): Map<string, number> {
  const map = new Map<string, number>();
  const keep = (id: string) => map.set(id, (map.get(id) ?? 0) + 1);
  for (const o of orders) {
    if (o.cancelled || o.id === options.exceptOrder || data.bills.some((b) => b.orderId === o.id && b.status !== 'cancelled')) continue;
    for (const i of o.items) {
      if (i.batchId) {
        if (!i.heldAt || i.heldAt === locationId) keep(i.batchId);
      } else if (!options.shelfOnly) {
        const v = findVariant(data.variants, i.designId, itemSize(i), itemColour(o, i));
        for (const b of v ? data.batches.filter((x) => x.variantId === v.id) : []) keep(b.id);
      }
    }
  }
  return map;
}

/** The same from the list of the server, which also has orders this device never opened. */
export function keptFrom(rows: readonly KeptPair[], locationId: string, options: { exceptOrder?: string; shelfOnly?: boolean }): Map<string, number> {
  const map = new Map<string, number>();
  for (const k of rows) {
    if (k.orderId === options.exceptOrder || (k.made ? options.shelfOnly : k.locationId !== locationId)) continue;
    map.set(k.batchId, (map.get(k.batchId) ?? 0) + k.qty);
  }
  return map;
}

export function orderStage(
  o: Order,
  data: { variants: readonly Variant[]; batches: readonly Batch[]; bills: readonly Bill[] },
  stock: ReadonlyMap<string, number>,
  jobs: readonly { orderId?: string; closedAt?: string }[],
): OrderStage {
  if (o.live) return o.live.stage;
  if (o.cancelled) return 'cancelled';
  if (data.bills.some((b) => b.orderId === o.id && b.status !== 'cancelled')) return 'delivered';
  if (o.items.every((i) => itemBatch(o, i, data, stock))) return 'ready';
  return jobs.some((j) => j.orderId === o.id && !j.closedAt) ? 'karigar' : 'booked';
}

export interface OrderAlert {
  level: 'late' | 'soon';
  text: string;
}

/** Warnings against the function date: the only date the family cares about. */
export function orderAlert(o: Order, stage: OrderStage, today: string): OrderAlert | null {
  if (stage === 'delivered' || stage === 'cancelled') return null;
  const toFunction = dayDiff(today, o.functionDate);
  const toReady = dayDiff(today, o.readyBy);
  const days = (n: number) => (n === 1 ? '1 day' : `${n} days`);
  if (toFunction < 0) return { level: 'late', text: `The function was ${days(-toFunction)} ago` };
  if (stage === 'ready') return toFunction <= 3 ? { level: 'soon', text: toFunction === 0 ? 'Function is today: hand it over' : `Function in ${days(toFunction)}: call the customer` } : null;
  if (toReady < 0) return { level: 'late', text: `Late by ${days(-toReady)}, function in ${days(toFunction)}` };
  if (toReady <= 3) return { level: 'soon', text: toReady === 0 ? 'Must be ready today' : `Must be ready in ${days(toReady)}` };
  return null;
}

export function describeItem(i: OrderItem, designName: string): string {
  return [`${i.person}: ${designName}`, i.colour, i.size ? `size ${i.size}` : '', i.footMm ? `foot ${i.footMm / 10} cm` : '', i.details ?? ''].filter(Boolean).join(', ');
}

/** Family sizes to remember on the customer: { Riya: '4' }. */
export function familySizes(items: readonly OrderItem[]): Record<string, string> {
  return Object.fromEntries(items.filter((i) => i.size && i.person.trim()).map((i) => [i.person.trim(), normaliseSize(i.size!)]));
}

export function orderMessage(o: Order, stage: OrderStage, money: OrderMoney, customer: Pick<Party, 'name'>, settings: Settings): string {
  const head = `Namaste ${customer.name}, ${settings.businessName} here. Order ${orderNo(o)}, ${o.items.length} pair(s) for ${formatDate(`${o.functionDate}T12:00:00`)}.`;
  const due = money.balance > 0 ? `Balance to pay: ${formatINR(money.balance, true)}.` : 'Nothing is left to pay.';
  switch (stage) {
    case 'booked':
      return `${head}\nYour order is booked. Total ${formatINR(money.total, true)}, advance received ${formatINR(money.left, true)}. ${due}\nReady by ${formatDate(`${o.readyBy}T12:00:00`)}.`;
    case 'karigar':
      return `${head}\nYour pairs are being made by our karigar. We expect them by ${formatDate(`${o.readyBy}T12:00:00`)}.`;
    case 'ready':
      return `${head}\nYour pairs are ready. Please come and try them. ${due}\n${settings.storeName}, ${settings.address}. Ph ${settings.phone}`;
    case 'delivered':
      return `${head}\nThank you for shopping with us. We wish your family a happy ${o.occasion === 'Wedding' ? 'wedding' : 'function'}! If any pair is tight or loose, tell us within 7 days.`;
    case 'cancelled':
      return `${head}\nThis order is cancelled.${o.cancelled!.refunded > 0 ? ` ${formatINR(o.cancelled!.refunded, true)} of the advance was given back.` : ''}`;
  }
}
