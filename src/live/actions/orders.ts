import { pickBatchForVariant } from '../../data/cart';
import { freeByBatch } from '../../data/online';
import { useOnline } from '../../data/onlineStore';
import type { Pay } from '../../data/moneyRules';
import { checkOrderPrice, isCovered, itemSize, type Order } from '../../data/orders';
import { bookedPrice, getOrder, type BookOrderInput, type DeliverInput } from '../../data/ordersStore';
import { findVariant } from '../../data/purchase';
import { policyOf } from '../../data/selectors';
import { useApprovals, useData } from '../../data/store';
import { financialYear, formatBillNumber } from '../../domain/billNumber';
import { formatINR, type Paise } from '../../domain/money';
import { isValidMobile, uid } from '../../lib/util';
import { theEngine } from '../account';
import { ServerError } from '../api';
import { useOutbox } from '../outbox';
import { drawer, needSeries, payOf, post, second, sentBefore, shiftFor } from './orderWork';

/** Books a new order, or changes one before any pair is made. The advance is taken in the same step. */
export async function bookOrder(input: BookOrderInput): Promise<Pick<Order, 'id' | 'no'>> {
  if (!isValidMobile(input.customer.mobile)) throw new Error('Mobile must be 10 digits, starting 6 to 9');
  if (!input.functionDate) throw new Error('Enter the function date');
  if (!input.readyBy) throw new Error('Enter the date the pairs must be ready');
  if (input.items.length === 0) throw new Error('Add at least one pair');
  input.items.forEach((i, n) => {
    const who = i.person.trim() || `Pair ${n + 1}`;
    if (!i.person.trim()) throw new Error(`${who}: enter who will wear it`);
    if (!i.designId) throw new Error(`${who}: choose the design`);
    if (!i.size.trim() && !i.footMm) throw new Error(`${who}: enter the size or the foot length`);
    if (i.footMm !== undefined && (i.footMm < 80 || i.footMm > 350)) throw new Error(`${who}: the foot length must be 8 to 35 cm`);
    if (i.price <= 0) throw new Error(`${who}: enter the price`);
  });
  const { id, answer: no } = await post(input.orderId ? 'change order' : 'book order', input, (api, id, s) => api.call<number>('book_order', {
    p: {
      id: input.orderId ?? id, business_id: s.business.id, staff_id: input.staffId, customer: { mobile: input.customer.mobile.trim(), name: input.customer.name.trim() },
      occasion: input.occasion, function_on: input.functionDate, ready_by: input.readyBy, note: input.note,
      items: input.items.map((i) => ({
        id: i.id ?? uid(), person: i.person, size: i.size.trim() ? itemSize({ size: i.size }) : null, foot_mm: i.footMm ?? null, design_id: i.designId, colour: i.colour,
        details: i.details, photo: i.photo ?? null, price: i.price,
      })),
      advance: input.advance, advance_id: input.advance > 0 ? second(id) : null, pay: input.advance > 0 ? payOf(input.pay) : null, change: Boolean(input.orderId),
    },
  }));
  return { id: input.orderId ?? id, no };
}

/** Photos of one order. They are large, so they do not come with the list. */
export const orderPhotos = (orderId: string): Promise<Record<string, string>> => theEngine().query('order_photos', { p_order: orderId });

async function money(direction: 'in' | 'out', orderId: string, amount: Paise, pay: Pay, staffId: string): Promise<void> {
  if (amount <= 0) throw new Error('Enter an amount');
  await post(`money order ${direction}`, { orderId, amount, pay, staffId }, (api, id) =>
    api.call('order_advance', { p: { id, order_id: orderId, direction, amount, pay: payOf(pay), staff_id: staffId } }));
}
export const takeAdvance = (orderId: string, amount: Paise, pay: Pay, staffId: string) => money('in', orderId, amount, pay, staffId);
export const refundAdvance = (orderId: string, amount: Paise, pay: Pay, staffId: string) => money('out', orderId, amount, pay, staffId);

/** Sends the total discount of the order to the owner's or a manager's phone. */
export async function askPrice(orderId: string, extra: Paise, staffId: string): Promise<void> {
  const o = getOrder(orderId);
  const me = useData.getState().staff.find((s) => s.id === staffId)!;
  const check = extra > 0 ? checkOrderPrice(o.items, extra, policyOf(me)) : bookedPrice(o);
  if (check.status === 'ok' || isCovered(check, o.approval)) throw new Error('This price needs no approval');
  await post('ask price', { orderId, off: check.off, staffId }, async (api, id, s) => {
    if (useApprovals.getState().requests.some((r) => r.id === id)) return;
    try {
      await api.insert('approval_requests', {
        id, business_id: s.business.id, location_id: useData.getState().settings.locationId, requested_by: staffId, approver_role: check.approver, reason: 'order_price', qty: 1,
        custom_order_id: orderId, asked_price: check.off,
      });
    } catch (e) {
      if (!(e instanceof ServerError && e.code === '23505')) throw e;
    }
  });
  await theEngine().pollApprovals();
}

/** Keeps a pair of the shop's own stock for someone in the family, or lets it go again. */
export async function takeFromStock(orderId: string, itemId: string, staffId: string): Promise<void> {
  const asked = getOrder(orderId).items.find((i) => i.id === itemId);
  if (!asked) throw new Error('This pair is not on the order');
  const letGo = asked.batchId !== undefined;
  await post('hold pair', { itemId, letGo, staffId }, async (api, id) => {
    const item = getOrder(orderId).items.find((i) => i.id === itemId);
    if (!item) throw new ServerError('This pair is not on the order', '', true);
    if (sentBefore(id) && (item.batchId !== undefined) !== letGo) return;
    const s = useData.getState();
    const place = s.settings.locationId;
    let batchId: string | null = null;
    if (!letGo) {
      const variant = findVariant(s.variants, item.designId, itemSize(item), item.colour);
      batchId = (variant && pickBatchForVariant(variant.id, s.batches, freeByBatch(s.movements, useOnline.getState().orders, place, Date.now()))?.id) ?? null;
      if (!batchId) throw new ServerError(`No free pair of size ${itemSize(item)}${item.colour ? ` ${item.colour}` : ''} in this store`, '', true);
    }
    await api.call('hold_order_pair', { p_item: itemId, p_batch: batchId, p_location: letGo ? null : place, p_staff: staffId });
  });
}

/** Gives the job number. */
export async function sendToKarigar(input: { orderId: string; karigarId: string; dueOn: string; rates: Record<string, Paise>; note: string; advance: Paise; pay: Pay }): Promise<number> {
  if (!input.karigarId) throw new Error('Choose the karigar');
  if (Object.keys(input.rates).length === 0) throw new Error('No pair of this order has to be made');
  if (Object.values(input.rates).some((r) => r <= 0)) throw new Error('Enter the wage for each pair');
  const { answer } = await post('order job', input, (api, id, s) => api.call<number>('give_job', {
    p: {
      id, business_id: s.business.id, karigar_id: input.karigarId, due_on: input.dueOn || null, note: input.note, material: [], order_id: input.orderId, rates: input.rates,
      advance: input.advance, pay: input.advance > 0 ? payOf(input.pay) : null,
    },
  }));
  return answer;
}

/** Gives the lot number. */
export async function receiveOrderPairs(input: { orderId: string; vendorId: string; costs: Record<string, Paise>; gst: Paise }): Promise<number> {
  const costs = Object.fromEntries(Object.entries(input.costs).filter(([, c]) => c > 0));
  if (!input.vendorId) throw new Error('Choose who made the pairs');
  if (Object.keys(costs).length === 0) throw new Error('Enter the cost of the pairs that came');
  const { answer } = await post('order pairs', { ...input, costs }, (api, id) => api.call<number>('receive_order_pairs', {
    p: { id, order_id: input.orderId, location_id: useData.getState().settings.locationId, vendor_id: input.vendorId, gst: input.gst, costs },
  }));
  return answer;
}

const numbers = new Map<string, { fy: string; seq: number }>();

/**
 * The next number of this counter's own series. It is written on the device before it is sent: a bill
 * made without internet after a lost answer must not get the same one.
 */
function takeNumber(id: string): { fy: string; seq: number } {
  const known = numbers.get(id);
  if (known) return known;
  const fy = financialYear(new Date());
  const { seq } = useOutbox.getState();
  const n = { fy, seq: Math.max(useData.getState().billSeq[fy] ?? 0, seq[fy] ?? 0) + 1 };
  useOutbox.setState({ seq: { ...seq, [fy]: n.seq } });
  theEngine().show();
  numbers.set(id, n);
  return n;
}
/** The server refused, so the number is free again, unless a later one is already used. */
function giveNumberBack(id: string): void {
  const n = numbers.get(id);
  numbers.delete(id);
  const { seq } = useOutbox.getState();
  if (!n || seq[n.fy] !== n.seq) return;
  useOutbox.setState({ seq: { ...seq, [n.fy]: n.seq - 1 } });
  theEngine().show();
}

/** The final bill. Gives its number. deviceId: on an office login, the counter that hands over and takes the cash. */
export async function deliverOrder(input: DeliverInput & { deviceId?: string }): Promise<string> {
  const counter = drawer(input.deviceId);
  const shift = shiftFor(input.deviceId);
  const place = counter?.location_id;
  const series = place ? needSeries(place) : undefined;
  const now = input.payments.filter((p) => p.amount !== 0);
  if (now.some((p) => p.amount < 0)) throw new Error('Enter valid amounts');
  const { answer } = await post('deliver order', input, async (api, id, s) => {
    const n = s.device ? takeNumber(id) : undefined;
    try {
      return await api.call<string>('deliver_order', {
        p: {
          id, order_id: input.orderId, staff_id: input.staffId, extra: input.extra, shift_id: shift,
          payments: now.filter((p) => p.mode !== 'credit').map((p) => ({ mode: p.mode, amount: p.amount, reference: p.reference ?? null })),
          credit: now.reduce((a, p) => a + (p.mode === 'credit' ? p.amount : 0), 0),
          ...(n && s.device ? { bill_no: formatBillNumber(s.device.series_prefix, n.fy, n.seq) } : { device_id: series, location_id: place }),
        },
      });
    } catch (e) {
      if (n && e instanceof ServerError && e.refused) giveNumberBack(id);
      throw e;
    }
  });
  return answer;
}

export async function cancelOrder(input: { orderId: string; reason: string; refund: Paise; pay: Pay }): Promise<void> {
  const reason = input.reason.trim();
  if (reason.length < 3) throw new Error('Give a reason for cancelling');
  const left = getOrder(input.orderId).live?.left ?? 0;
  if (input.refund > left) throw new Error(`The refund must be between ₹0 and ${formatINR(left)}`);
  await post('cancel order', { ...input, reason }, async (api, id) => {
    if (sentBefore(id) && getOrder(input.orderId).cancelled) return;
    await api.call('cancel_order', { p: { order_id: input.orderId, reason, refund: input.refund, pay: input.refund > 0 ? payOf(input.pay) : null } });
  });
}
