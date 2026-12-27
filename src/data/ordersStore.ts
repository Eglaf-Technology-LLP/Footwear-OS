import { computeBill } from '../domain/bill';
import { formatINR, type Paise } from '../domain/money';
import { isValidMobile, nowIso, uid } from '../lib/util';
import { listPriceOf, pickBatchForVariant, taxRuleFor } from './cart';
import { isDay, type Job, type PairPrices } from './karigar';
import { giveJob, useKarigar } from './karigarStore';
import { books, checkPay, commitModule, payFields, payText, requireSenior, requireStaff, type Pay } from './moneyRules';
import { createModuleStore } from './moduleStore';
import {
  approvalFrom, approvalKey, checkOrderPrice, familySizes, isCovered, itemBatch, itemColour, keptFrom, keptPairs, itemSize, orderMoney, orderNo, orderStage, orderTotal, usualPrice,
  type KeptPair, type Order, type OrderItem, type OrderPriceCheck,
} from './orders';
import { freeByBatch } from './online';
import { useOnline } from './onlineStore';
import { findVariant, localDay } from './purchase';
import { findOpenShift, policyOf, setKeptSource, stockByBatch } from './selectors';
import { useApprovals, useData } from './store';
import type { ApprovalRequest, Bill, Party, Payment, SavedLine, Settings } from './types';

interface OrdersState {
  orders: Order[];
  /** Live: every pair kept for an order, as the server says. */
  kept?: KeptPair[];
}

export const useOrders = createModuleStore<OrdersState>('orders', () => ({ orders: [] }));

setKeptSource((locationId, options) => {
  const { orders, kept } = useOrders.getState();
  return kept ? keptFrom(kept, locationId, options) : keptPairs(orders, useData.getState(), locationId, options);
});

const data = () => useData.getState();
const hereStock = () => stockByBatch(data().movements, data().settings.locationId);
/** Live, a pair lying in another store of the shop is also made already. */
export const madeStock = (o: Order) => (o.live ? stockByBatch(data().movements) : hereStock());

export function getOrder(id: string): Order {
  const o = useOrders.getState().orders.find((x) => x.id === id);
  if (!o) throw new Error('Order not found');
  return o;
}

export function stageOf(o: Order) {
  return orderStage(o, data(), hereStock(), useKarigar.getState().jobs);
}

function put(o: Order, history?: { by: string; text: string }): Order {
  const saved = history ? { ...o, history: [{ at: nowIso(), ...history }, ...o.history] } : o;
  const all = useOrders.getState().orders;
  commitModule(useOrders, { orders: all.some((x) => x.id === o.id) ? all.map((x) => (x.id === o.id ? saved : x)) : [saved, ...all] });
  return saved;
}

const staffOf = (id: string) => {
  requireStaff(id);
  return data().staff.find((s) => s.id === id)!;
};

/** The price as booked, judged by the limit of the person who booked it. */
export function bookedPrice(o: Order): OrderPriceCheck {
  const booker = data().staff.find((s) => s.id === o.bookedBy);
  return checkOrderPrice(o.items, 0, booker ? policyOf(booker) : { role: 'salesperson', maxDiscountPercent: 0 });
}

export const priceSettled = (o: Order): boolean => isCovered(bookedPrice(o), o.approval);

function requireSettledPrice(o: Order): void {
  if (!priceSettled(o)) throw new Error('The price of this order still needs approval from the phone');
}

export interface BookItem {
  id?: string;
  person: string;
  size: string;
  footMm?: number;
  designId: string;
  colour: string;
  details: string;
  photo?: string;
  price: Paise;
}

export interface BookOrderInput {
  /** An order being changed; only before any pair is made. */
  orderId?: string;
  customer: { mobile: string; name: string };
  occasion: string;
  functionDate: string;
  readyBy: string;
  note: string;
  items: BookItem[];
  advance: Paise;
  pay: Pay;
  staffId: string;
}

function checkItems(items: readonly BookItem[]): OrderItem[] {
  if (items.length === 0) throw new Error('Add at least one pair');
  return items.map((i, n) => {
    const who = i.person.trim() || `Pair ${n + 1}`;
    if (!i.person.trim()) throw new Error(`${who}: enter who will wear it`);
    if (!data().designs.some((d) => d.id === i.designId)) throw new Error(`${who}: choose the design`);
    if (!i.size.trim() && !i.footMm) throw new Error(`${who}: enter the size or the foot length`);
    if (i.footMm !== undefined && (!Number.isSafeInteger(i.footMm) || i.footMm < 80 || i.footMm > 350)) throw new Error(`${who}: the foot length must be 8 to 35 cm`);
    if (!Number.isSafeInteger(i.price) || i.price <= 0) throw new Error(`${who}: enter the price`);
    const size = i.size.trim() ? itemSize({ size: i.size }) : undefined;
    const usual = usualPrice(i.designId, size ?? '', i.colour, data());
    if (!usual) throw new Error(`${who}: this design has no price yet. Receive it once in Stock in, or choose the nearest design.`);
    return {
      id: i.id ?? uid(), person: who, designId: i.designId, colour: i.colour.trim(), price: i.price, listPrice: usual.list, floor: usual.floor,
      ...(size ? { size } : {}), ...(i.footMm ? { footMm: i.footMm } : {}), ...(i.details.trim() ? { details: i.details.trim() } : {}), ...(i.photo ? { photo: i.photo } : {}),
    };
  });
}

/** An approved discount belongs to these pairs: on cheaper ones the same rupees would be a bigger cut. */
const sameValue = (a: readonly OrderItem[], b: readonly OrderItem[]): boolean =>
  a.length === b.length && a.every((x, n) => x.designId === b[n]!.designId && x.listPrice === b[n]!.listPrice && x.floor === b[n]!.floor);

/** Books a new order, or changes one before any pair is made. The advance is taken in the same step. */
export function bookOrder(input: BookOrderInput): Order {
  const me = staffOf(input.staffId);
  const s = data();
  const old = input.orderId ? getOrder(input.orderId) : undefined;
  if (old) {
    if (stageOf(old) !== 'booked') throw new Error('This order has moved on and cannot be changed');
    if (old.items.some((i) => itemBatch(old, i, s, hereStock()))) throw new Error('Some pairs are already in stock, so the order cannot be changed');
  }
  const mobile = input.customer.mobile.trim();
  if (!isValidMobile(mobile)) throw new Error('Mobile must be 10 digits, starting 6 to 9');
  if (!isDay(input.functionDate)) throw new Error('Enter the function date');
  if (!isDay(input.readyBy)) throw new Error('Enter the date the pairs must be ready');
  if (input.functionDate < localDay() && input.functionDate !== old?.functionDate) throw new Error('The function date is already over');
  if (input.readyBy > input.functionDate) throw new Error('The pairs must be ready before the function');
  const items = checkItems(input.items);
  const known = s.parties.find((p) => p.kind === 'customer' && p.mobile === mobile);
  if (old && known?.id !== old.customerId) throw new Error('The customer of an order cannot be changed. Cancel it and book again.');
  if (!known && !input.customer.name.trim()) throw new Error('Enter the customer name');
  const check = checkOrderPrice(items, 0, policyOf(me));
  const no = old?.no ?? Math.max(0, ...useOrders.getState().orders.map((o) => o.no)) + 1;
  const draft: Order = {
    id: old?.id ?? uid(), no, at: old?.at ?? nowIso(), bookedBy: me.id, customerId: known?.id ?? uid(), occasion: input.occasion,
    functionDate: input.functionDate, readyBy: input.readyBy, items, history: old?.history ?? [],
    ...(input.note.trim() ? { note: input.note.trim() } : {}), ...(old?.approval && sameValue(old.items, items) ? { approval: old.approval } : {}),
  };
  if (old && orderTotal(draft) < orderMoney(old, books(), s.bills).left) throw new Error('The new total is less than the advance already taken');
  if (input.advance !== 0) {
    if (!isCovered(check, draft.approval)) throw new Error('This price needs approval first. Book without the advance and take it after the approval.');
    checkAdvance(draft, input.advance, input.pay);
  }

  const sizes = familySizes(items);
  if (!known) {
    s.saveParty({ id: draft.customerId, kind: 'customer', name: input.customer.name, mobile, ...(Object.keys(sizes).length ? { sizes } : {}) }, me.id);
  } else if (Object.entries(sizes).some(([k, v]) => known.sizes?.[k] !== v)) {
    s.saveParty({ ...known, sizes: { ...known.sizes, ...sizes } }, me.id);
  }
  const changed = old ? { by: me.id, text: `Order changed: total ${formatINR(orderTotal(old))} → ${formatINR(orderTotal(draft))}, ${old.items.length} → ${items.length} pairs, function ${old.functionDate} → ${draft.functionDate}` } : undefined;
  const saved = put(draft, changed);
  data().log('module', `Order ${orderNo(saved)} ${old ? 'changed' : 'booked'}: ${items.length} pairs`, me.id, orderTotal(saved));
  if (input.advance > 0) postAdvance(saved, input.advance, input.pay, me.id);
  return saved;
}

function checkAdvance(o: Order, amount: Paise, pay: Pay): void {
  checkPay(pay, 'in', amount);
  const left = orderTotal(o) - orderMoney(o, books(), data().bills).left;
  if (amount > left) throw new Error(`Only ${formatINR(Math.max(0, left))} is left to pay on this order`);
}

function postAdvance(o: Order, amount: Paise, pay: Pay, staffId: string): void {
  data().recordMoney({ direction: 'in', ...payFields(pay), amount, account: 'customer_advance', partyId: o.customerId, refId: o.id, staffId, text: `Advance for order ${orderNo(o)} (${payText(pay)})` });
}

export function takeAdvance(orderId: string, amount: Paise, pay: Pay, staffId: string): void {
  requireStaff(staffId);
  const o = getOrder(orderId);
  const stage = stageOf(o);
  if (stage === 'delivered' || stage === 'cancelled') throw new Error('This order is finished');
  requireSettledPrice(o);
  checkAdvance(o, amount, pay);
  postAdvance(o, amount, pay, staffId);
}

/** Sends the total discount of the order to the owner's or a manager's phone. */
export function askPrice(orderId: string, extra: Paise, staffId: string, minutes = 60): void {
  const me = staffOf(staffId);
  const o = getOrder(orderId);
  const check = extra > 0 ? checkOrderPrice(o.items, extra, policyOf(me)) : bookedPrice(o);
  if (check.status === 'ok' || isCovered(check, o.approval)) throw new Error('This price needs no approval');
  if (useApprovals.getState().requests.some((r) => r.lineKey === approvalKey(o.id) && r.status === 'pending' && r.expiresAt > nowIso())) throw new Error('Already waiting for an answer from the phone');
  const s = data();
  const now = new Date();
  const request: ApprovalRequest = {
    id: uid(), createdAt: now.toISOString(), expiresAt: new Date(now.getTime() + minutes * 60_000).toISOString(), status: 'pending',
    requestedBy: me.id, approverRole: check.approver, reason: 'bill_discount', qty: 1, lineKey: approvalKey(o.id),
    listPrice: o.items.reduce((a, i) => a + Math.max(i.listPrice, i.price), 0), floorPrice: o.items.reduce((a, i) => a + i.floor, 0),
    landedCost: o.items.reduce((a, i) => a + (itemBatch(o, i, s, hereStock())?.landedCost ?? 0), 0),
    asked: check.off, discountPercent: check.percent, note: `Order ${orderNo(o)}`,
  };
  useApprovals.getState().add(request);
}

/** Copies decisions from the phone onto their orders, where they stay after the request list is cut. */
export function applyDecisions(): void {
  const isOwner = (id: string) => data().staff.find((s) => s.id === id)?.role === 'owner';
  for (const r of useApprovals.getState().requests) {
    if (!r.lineKey?.startsWith('order:')) continue;
    const approval = approvalFrom(r, isOwner);
    const o = useOrders.getState().orders.find((x) => approvalKey(x.id) === r.lineKey);
    if (!approval || !o || o.live || o.approval?.requestId === r.id) continue;
    if (o.history.some((h) => h.text.includes(r.id.slice(0, 8)))) continue;
    const who = data().staff.find((s) => s.id === approval.by)?.name ?? 'Owner';
    put({ ...o, approval }, { by: approval.by, text: `${who} allowed ${formatINR(approval.off)} off (approval ${r.id.slice(0, 8)})` });
  }
}

/** Takes a pair of the shop's own stock for someone in the family. */
export function takeFromStock(orderId: string, itemId: string, staffId: string): void {
  requireStaff(staffId);
  const o = getOrder(orderId);
  const item = o.items.find((i) => i.id === itemId);
  if (!item) throw new Error('This pair is not on the order');
  const stage = stageOf(o);
  if (stage !== 'booked' && !(stage === 'ready' && item.batchId)) throw new Error('This order has moved on and cannot be changed');
  if (item.batchId) {
    const { batchId: _, heldAt: _place, ...rest } = item;
    put({ ...o, items: o.items.map((i) => (i.id === itemId ? rest : i)) }, { by: staffId, text: `${item.person}: to be made, not from stock` });
    return;
  }
  const s = data();
  const variant = findVariant(s.variants, item.designId, itemSize(item), item.colour);
  // A pair already promised to someone else, here or online, is not free.
  const free = freeByBatch(s.movements, useOnline.getState().orders, s.settings.locationId, Date.now());
  const batch = variant && pickBatchForVariant(variant.id, s.batches, free);
  if (!variant || !batch) throw new Error(`No free pair of size ${itemSize(item)}${item.colour ? ` ${item.colour}` : ''} in this store`);
  if (item.price > batch.mrp) throw new Error(`The agreed price is above the MRP ${formatINR(batch.mrp)} printed on that pair`);
  put(
    { ...o, items: o.items.map((i) => (i.id === itemId ? { ...i, batchId: batch.id, heldAt: s.settings.locationId, listPrice: listPriceOf(variant, batch), floor: batch.floorPrice } : i)) },
    { by: staffId, text: `${item.person}: pair taken from lot ${batch.lotNo}` },
  );
}

const pricesOf = (i: OrderItem): PairPrices => {
  const list = Math.max(i.listPrice, i.price);
  return { list, mrp: list, floor: Math.min(list, i.floor) };
};

/** Pairs that still have to be made or bought. */
export function missingItems(o: Order): OrderItem[] {
  const stock = madeStock(o);
  return o.items.filter((i) => !itemBatch(o, i, data(), stock));
}

export function sendToKarigar(input: { orderId: string; karigarId: string; dueOn: string; rates: Record<string, Paise>; advance: Paise; pay: Pay; staffId: string }): Job {
  requireSenior(input.staffId, 'give work to a karigar');
  const o = getOrder(input.orderId);
  if (stageOf(o) !== 'booked') throw new Error('This order is not waiting for a karigar');
  requireSettledPrice(o);
  if (input.dueOn > o.functionDate) throw new Error('The karigar would finish after the function');
  const items = missingItems(o).filter((i) => !i.batchId);
  if (items.length === 0) throw new Error('No pair of this order has to be made');
  const job = giveJob({
    karigarId: input.karigarId, dueOn: input.dueOn, orderId: o.id, orderNo: orderNo(o), material: [], advance: input.advance, pay: input.pay, staffId: input.staffId,
    note: items.map((i) => [i.person, i.footMm ? `foot ${i.footMm / 10} cm` : '', i.details ?? ''].filter(Boolean).join(', ')).join('; '),
    lines: items.map((i) => ({ designId: i.designId, colour: itemColour(o, i), size: itemSize(i), qty: 1, rate: input.rates[i.id] ?? 0, prices: pricesOf(i) })),
  });
  return job;
}

/** Pairs that came without a karigar job: bought ready, or made at an all-in price. */
export function receiveOrderPairs(input: { orderId: string; vendorId: string; costs: Record<string, Paise>; gst: Paise; staffId: string }): number {
  requireSenior(input.staffId, 'put pairs in stock');
  const o = getOrder(input.orderId);
  const stage = stageOf(o);
  if (stage === 'karigar') throw new Error('These pairs are with a karigar. Receive them on the Karigar page, so that wages and material are right.');
  if (stage !== 'booked') throw new Error('This order is not waiting for pairs');
  requireSettledPrice(o);
  const s = data();
  if (!s.parties.some((p) => p.id === input.vendorId && (p.kind === 'vendor' || p.kind === 'karigar'))) throw new Error('Choose who made the pairs');
  if (!Number.isSafeInteger(input.gst) || input.gst < 0) throw new Error('GST is not a valid amount');
  const items = missingItems(o).filter((i) => !i.batchId && input.costs[i.id]);
  if (items.length === 0) throw new Error('Enter the cost of the pairs that came');
  for (const i of items) if (!Number.isSafeInteger(input.costs[i.id]) || input.costs[i.id]! <= 0) throw new Error(`${i.person}: enter the cost`);
  const purchase = s.receivePurchase(
    {
      kind: 'purchase', vendorId: input.vendorId, vendorBillNo: `Order ${orderNo(o)}`, receivedOn: localDay(), freight: 0, packing: 0, otherCharges: 0,
      ...(input.gst && !s.settings.composition ? { gst: input.gst } : {}),
      lines: items.map((i) => {
        const p = pricesOf(i);
        return { designId: i.designId, size: itemSize(i), colour: itemColour(o, i), qty: 1, unitCost: input.costs[i.id]!, listPrice: p.list, mrp: p.mrp, floorPrice: p.floor };
      }),
    },
    input.staffId,
  );
  put(o, { by: input.staffId, text: `${items.length} pairs received as lot ${purchase.lotNo}` });
  return purchase.lotNo;
}

export interface DeliveryBill {
  lines: SavedLine[];
  bill: ReturnType<typeof computeBill>;
  check: OrderPriceCheck;
  allowed: boolean;
}

/** The final bill of an order, before it is paid. */
export function planDelivery(o: Order, extra: Paise, staffId: string, settings: Settings = data().settings): DeliveryBill {
  const me = staffOf(staffId);
  const s = { ...data(), settings };
  const stock = stockByBatch(s.movements, settings.locationId);
  const anywhere = madeStock(o);
  const taken = new Map<string, number>();
  const rows = o.items.map((i) => {
    const batch = itemBatch(o, i, s, stock);
    const variant = s.variants.find((v) => v.id === batch?.variantId);
    if (!batch && itemBatch(o, i, s, anywhere)) throw new Error(`${i.person}'s pair is in another store. Bring it here first.`);
    if (!batch || !variant) throw new Error(`${i.person}'s pair is not in stock yet`);
    taken.set(batch.id, (taken.get(batch.id) ?? 0) + 1);
    if (taken.get(batch.id)! > (stock.get(batch.id) ?? 0)) throw new Error(`${i.person}'s pair is not in stock: another one of this order uses it`);
    const listPrice = Math.max(listPriceOf(variant, batch), Math.min(i.price, batch.mrp));
    if (i.price > batch.mrp) throw new Error(`${i.person}: the price is above the MRP ${formatINR(batch.mrp)}`);
    return { item: i, batch, variant, listPrice };
  });
  // The price agreed at booking stays agreed. Only a further discount is judged again, by the
  // limit of the person giving it now.
  const judged = rows.map((r) => ({ listPrice: r.item.listPrice, price: r.item.price, floor: r.item.floor }));
  const check = extra > 0 ? checkOrderPrice(judged, extra, policyOf(me)) : bookedPrice(o);
  const allowed = isCovered(check, o.approval);
  const bill = computeBill(
    rows.map((r) => ({ key: r.item.id, qty: 1, listPrice: r.listPrice, unitPrice: r.item.price, floorPrice: r.batch.floorPrice, landedCost: r.batch.landedCost, taxRule: taxRuleFor(s.designs.find((d) => d.id === r.item.designId), s.settings) })),
    { billDiscount: extra, mode: s.settings.priceMode, interState: false, composition: s.settings.composition },
  );
  const lines = rows.map((r, n): SavedLine => {
    const b = bill.lines[n]!;
    return {
      variantId: r.variant.id, batchId: r.batch.id, qty: 1, listPrice: r.listPrice, unitPrice: r.item.price, mrp: r.batch.mrp, landedCost: r.batch.landedCost, floorPrice: r.batch.floorPrice,
      billDiscountShare: b.billDiscountShare, rate: b.rate, taxable: b.taxable, tax: b.tax, gross: b.gross, salespersonId: o.bookedBy,
      ...(o.approval ? { approvalId: o.approval.requestId, approvedBy: o.approval.by } : {}),
    };
  });
  return { lines, bill, check, allowed };
}

export interface DeliverInput {
  orderId: string;
  extra: Paise;
  /** What is paid now, besides the advance. Must add up to the balance. */
  payments: { mode: 'cash' | 'upi' | 'card' | 'credit'; amount: Paise; reference?: string }[];
  staffId: string;
}

export function deliverOrder(input: DeliverInput): Bill {
  const me = staffOf(input.staffId);
  const o = getOrder(input.orderId);
  if (stageOf(o) !== 'ready') throw new Error('All pairs must be ready before delivery');
  const s = data();
  const shift = findOpenShift(s.shifts);
  if (!shift) throw new Error('Open the shift first');
  requireSettledPrice(o);
  const { lines, bill, allowed } = planDelivery(o, input.extra, me.id);
  if (!allowed) throw new Error('This discount needs approval from the phone first');
  const advance = Math.min(orderMoney(o, books(), s.bills).left, bill.total);
  const now = input.payments.filter((p) => p.amount !== 0);
  if (now.some((p) => !Number.isSafeInteger(p.amount) || p.amount < 0)) throw new Error('Enter valid amounts');
  const sum = now.reduce((a, p) => a + p.amount, 0);
  if (sum !== bill.total - advance) throw new Error(`The balance is ${formatINR(bill.total - advance)}, but ${formatINR(sum)} is entered`);
  const payments: Payment[] = [...(advance > 0 ? [{ mode: 'advance' as const, amount: advance, reference: orderNo(o) }] : []), ...now];
  const customer = s.parties.find((p) => p.id === o.customerId);
  return s.saveBill({
    shiftId: shift.id, createdBy: me.id, customerId: o.customerId, channel: 'order', orderId: o.id, locationId: s.settings.locationId,
    ...(customer?.mobile ? { customerMobile: customer.mobile } : {}), ...(o.approval && bill.billDiscount > 0 ? { billApprovalId: o.approval.requestId } : {}),
    priceMode: s.settings.priceMode, docType: bill.docType, lines, listTotal: bill.listTotal, lineDiscount: bill.lineDiscount, billDiscount: bill.billDiscount,
    taxable: bill.taxable, tax: bill.tax, cgst: bill.cgst, sgst: bill.sgst, igst: bill.igst, byRate: bill.byRate, roundOff: bill.roundOff, total: bill.total, profit: bill.profit, payments,
  });
}

export function cancelOrder(input: { orderId: string; reason: string; refund: Paise; pay: Pay; staffId: string }): void {
  requireSenior(input.staffId, 'cancel an order');
  const o = getOrder(input.orderId);
  const stage = stageOf(o);
  if (stage === 'delivered') throw new Error('This order is delivered. Take the pairs back with Exchange and return.');
  if (stage === 'cancelled') throw new Error('This order is already cancelled');
  if (stage === 'karigar') throw new Error('The karigar is still working on it. Close the job on the Karigar page first.');
  const reason = input.reason.trim();
  if (reason.length < 3) throw new Error('Give a reason for cancelling');
  const left = orderMoney(o, books(), data().bills).left;
  if (!Number.isSafeInteger(input.refund) || input.refund < 0 || input.refund > left) throw new Error(`The refund must be between ₹0 and ${formatINR(left)}`);
  if (input.refund > 0) checkPay(input.pay, 'out', input.refund);
  const kept = left - input.refund;
  put({ ...o, cancelled: { at: nowIso(), by: input.staffId, reason, refunded: input.refund, kept } }, { by: input.staffId, text: `Cancelled: ${reason}` });
  giveBack(o, input.refund, input.pay, input.staffId, `order ${orderNo(o)} cancelled`);
  if (kept > 0) {
    data().postVoucher({
      kind: 'journal', refId: o.id, staffId: input.staffId, text: `Advance kept, order ${orderNo(o)} cancelled: ${reason}`,
      lines: [{ account: 'customer_advance', amount: kept, partyId: o.customerId }, { account: 'other_income', amount: -kept }],
    });
  }
  data().log('module', `Order ${orderNo(o)} cancelled: ${reason}`, input.staffId, -input.refund);
}

function giveBack(o: Order, amount: Paise, pay: Pay, staffId: string, why: string): void {
  if (amount <= 0) return;
  data().recordMoney({ direction: 'out', ...payFields(pay), amount, account: 'customer_advance', partyId: o.customerId, refId: o.id, staffId, text: `Advance given back, ${why} (${payText(pay)})` });
}

/** Advance above the final bill, or left after the bill was cancelled. */
export function refundAdvance(orderId: string, amount: Paise, pay: Pay, staffId: string): void {
  requireSenior(staffId, 'give an advance back');
  const o = getOrder(orderId);
  const left = orderMoney(o, books(), data().bills).left;
  if (amount > left) throw new Error(`Only ${formatINR(left)} of advance is left`);
  checkPay(pay, 'out', amount);
  giveBack(o, amount, pay, staffId, `order ${orderNo(o)}`);
}

/** For a customer who asks to be deleted: an open order stops it, finished ones lose names and photos. */
export function hasOpenOrder(customerId: string): boolean {
  return useOrders.getState().orders.some((o) => o.customerId === customerId && !['delivered', 'cancelled'].includes(stageOf(o)));
}
export function eraseFromBookings(customerId: string): void {
  commitModule(useOrders, {
    orders: useOrders.getState().orders.map((o) => {
      if (o.customerId !== customerId) return o;
      const { note: _n, ...rest } = o;
      return {
        ...rest,
        items: o.items.map(({ photo: _p, details: _d, ...i }, n) => ({ ...i, person: `Pair ${n + 1}` })),
        history: o.history.map((h) => ({ ...h, text: 'Removed on request' })),
      };
    }),
  });
}

export const customerOf = (o: Order, parties: readonly Party[]): Party | undefined => parties.find((p) => p.id === o.customerId);
