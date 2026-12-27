import type { Paise } from '../domain/money';
import { isValidMobile, nowIso, uid } from '../lib/util';
import { recordConsent } from './customersStore';
import { createModuleStore } from './moduleStore';
import {
  MAX_WAITING_ORDERS, buildOrderBill, checkCart, orderTotal, planLots, statusOf,
  type OnlineConfig, type OnlineOrder, type OrderStatus, type ShownStatus, type WebCartLine,
} from './online';
import { findOpenShift } from './selectors';
import { useData } from './store';
import type { Bill, Staff } from './types';

interface OnlineState {
  published: string[];
  config: OnlineConfig;
  orders: OnlineOrder[];
}

export const useOnline = createModuleStore<OnlineState>('online', () => ({
  // Nothing is shown and no delivery is promised until the shop says so.
  published: [],
  config: { takingOrders: true, delivery: false, deliveryNote: '', holdHours: 24 },
  orders: [],
}));

/** What the customer's own phone remembers. */
export const useWebCart = createModuleStore<{ cart: WebCartLine[]; last: { no: string; mobile: string } | null }>('webcart', () => ({ cart: [], last: null }), true);

function staffMember(staffId: string): Staff {
  const s = useData.getState().staff.find((x) => x.id === staffId && !x.inactive);
  if (!s) throw new Error('Enter your PIN first');
  return s;
}
function requireSenior(staffId: string): void {
  const role = staffMember(staffId).role;
  if (role !== 'owner' && role !== 'manager') throw new Error('Only the owner or a manager can change the catalog');
}

export function setPublished(designId: string, on: boolean, staffId: string): void {
  requireSenior(staffId);
  const design = useData.getState().designs.find((d) => d.id === designId);
  if (!design) throw new Error('This design no longer exists');
  useOnline.setState((s) => ({ published: on ? [...new Set([...s.published, designId])] : s.published.filter((x) => x !== designId) }));
  useData.getState().log('module', `${design.name} ${on ? 'shown in' : 'taken off'} the online catalog`, staffId);
}

export function publishAll(staffId: string): number {
  requireSenior(staffId);
  const { designs, variants, log } = useData.getState();
  const ids = designs.filter((d) => variants.some((v) => v.designId === d.id)).map((d) => d.id);
  if (ids.length === 0) throw new Error('No design has been received yet');
  useOnline.setState({ published: ids });
  log('module', `All ${ids.length} designs shown in the online catalog`, staffId);
  return ids.length;
}

export function saveOnlineConfig(config: OnlineConfig, staffId: string): void {
  requireSenior(staffId);
  if (!Number.isInteger(config.holdHours) || config.holdHours < 1 || config.holdHours > 168) throw new Error('Keep pairs aside for 1 to 168 hours');
  useOnline.setState({ config: { ...config, deliveryNote: config.deliveryNote.trim() } });
  useData.getState().log('module', 'Online catalog settings changed', staffId);
}

export interface PlaceInput {
  cart: readonly WebCartLine[];
  name: string;
  mobile: string;
  method: OnlineOrder['method'];
  address: string;
  note: string;
  consent: boolean;
}

/** Easy to read out on the phone: no 0/O or 1/I. */
function orderNumber(taken: readonly OnlineOrder[]): string {
  const letters = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  for (;;) {
    const no = `W${[...crypto.getRandomValues(new Uint8Array(6))].map((b) => letters[b % letters.length]).join('')}`;
    if (!taken.some((o) => o.no === no)) return no;
  }
}

/**
 * Called by the customer. Writes only the online store: a customer's browser never writes shop data.
 * When a price or the stock moved, nothing is ordered and the corrected bag comes back to check.
 */
export function placeOrder(input: PlaceInput, now = Date.now()): { order: OnlineOrder } | { cart: WebCartLine[]; problems: string[] } {
  const s = useOnline.getState();
  const d = useData.getState();
  if (!s.config.takingOrders) throw new Error('Online orders are closed right now. Please call the shop.');
  const name = input.name.trim().slice(0, 60);
  const address = input.address.trim().slice(0, 300);
  if (input.cart.length === 0) throw new Error('Your bag is empty');
  if (name.length < 2) throw new Error('Enter your name');
  if (!isValidMobile(input.mobile)) throw new Error('Enter your 10-digit mobile number');
  if (input.method === 'delivery' && !s.config.delivery) throw new Error('Delivery is not available. Choose pick up at the store.');
  if (input.method === 'delivery' && address.length < 10) throw new Error('Enter the full address for delivery');
  if (s.orders.filter((o) => o.mobile === input.mobile && o.status === 'new').length >= MAX_WAITING_ORDERS) {
    throw new Error('You already have orders waiting for the shop. Please wait for the reply.');
  }
  const check = checkCart(d, s.published, s.orders, input.cart, now);
  if (check.problems.length > 0) return { cart: check.cart, problems: check.problems };
  const at = new Date(now).toISOString();
  const note = input.note.trim().slice(0, 200);
  const order: OnlineOrder = {
    id: uid(), no: orderNumber(s.orders), at, name, mobile: input.mobile, method: input.method, consent: input.consent,
    lines: check.lines, total: orderTotal(d, check.lines), status: 'new', history: [{ at, status: 'new' }],
    ...(input.method === 'delivery' ? { address } : {}), ...(note ? { note } : {}),
  };
  useOnline.setState({ orders: [order, ...s.orders] });
  return { order };
}

function findOrder(id: string, allowed: readonly ShownStatus[], now: number): OnlineOrder {
  const o = useOnline.getState().orders.find((x) => x.id === id);
  if (!o) throw new Error('Order not found');
  if (!allowed.includes(statusOf(o, now))) throw new Error('This order has moved on. Look at it again.');
  return o;
}

function move(o: OnlineOrder, status: OrderStatus, patch: Partial<OnlineOrder>, staffId?: string, text?: string): void {
  const step = { at: nowIso(), status, ...(staffId ? { staffId } : {}), ...(text ? { text } : {}) };
  useOnline.setState((s) => ({ orders: s.orders.map((x) => (x.id === o.id ? { ...x, ...patch, status, history: [...x.history, step] } : x)) }));
  if (staffId) useData.getState().log('module', `Online order ${o.no}: ${status}${text ? `, ${text}` : ''}`, staffId, o.total);
}

/** Keeps the pairs aside at this device's store. An order whose time ran out can be accepted again. */
export function acceptOrder(id: string, staffId: string, now = Date.now()): void {
  staffMember(staffId);
  const o = findOrder(id, ['new', 'expired'], now);
  const s = useOnline.getState();
  const d = useData.getState();
  const lots = planLots(d, s.orders, o, now).map((l) => ({ batchId: l.batch.id, qty: l.qty }));
  move(o, 'accepted', { hold: { locationId: d.settings.locationId, until: new Date(now + s.config.holdHours * 3_600_000).toISOString(), lots } }, staffId);
}

export function sendOut(id: string, staffId: string, now = Date.now()): void {
  staffMember(staffId);
  const o = findOrder(id, ['accepted'], now);
  if (o.method !== 'delivery') throw new Error('This customer will come to the store');
  move(o, 'out', {}, staffId);
}

export function rejectOrder(id: string, reason: string, staffId: string, now = Date.now()): void {
  staffMember(staffId);
  const o = findOrder(id, ['new', 'accepted', 'expired', 'out'], now);
  if (reason.trim().length < 3) throw new Error('Give a reason: the customer will see it');
  move(o, 'rejected', { hold: undefined }, staffId, reason.trim());
}

/** By the customer, who must know both the number and the mobile. */
export function cancelOwnOrder(no: string, mobile: string, now = Date.now()): void {
  const o = useOnline.getState().orders.find((x) => x.no === no && x.mobile !== '' && x.mobile === mobile);
  if (!o) throw new Error('Order not found');
  findOrder(o.id, ['new', 'accepted', 'expired'], now);
  move(o, 'cancelled', { hold: undefined });
}

export interface BillOrderInput {
  id: string;
  mode: 'cash' | 'upi' | 'card';
  reference?: string;
  staffId: string;
  /** The amount shown to the staff member. If it moved since, nothing is billed. */
  expected?: Paise;
}

export function billOrder(input: BillOrderInput, now = Date.now()): Bill {
  staffMember(input.staffId);
  const o = findOrder(input.id, ['accepted', 'out'], now);
  const d = useData.getState();
  const { result, lines } = buildOrderBill(d, useOnline.getState().orders, o, input.staffId, now);
  if (input.expected !== undefined && input.expected !== result.total) throw new Error('The amount has changed. Check it and try again.');
  const shift = findOpenShift(d.shifts);
  if (input.mode === 'cash' && !shift) throw new Error('Open the shift first: cash goes into the counter drawer');

  const known = d.parties.find((p) => p.kind === 'customer' && p.mobile === o.mobile);
  const customer = known ?? d.saveParty({ kind: 'customer', name: o.name, mobile: o.mobile }, input.staffId);
  const reference = input.reference?.trim();
  const bill = useData.getState().saveBill({
    shiftId: shift?.id ?? '', createdBy: input.staffId, customerId: customer.id, customerMobile: o.mobile, channel: 'online', orderId: o.id,
    locationId: d.settings.locationId, priceMode: d.settings.priceMode, docType: result.docType, lines,
    listTotal: result.listTotal, lineDiscount: result.lineDiscount, billDiscount: 0, taxable: result.taxable, tax: result.tax,
    cgst: result.cgst, sgst: result.sgst, igst: result.igst, byRate: result.byRate, roundOff: result.roundOff, total: result.total,
    profit: result.profit, payments: [{ mode: input.mode, amount: result.total, ...(reference ? { reference } : {}) }],
  });
  move(o, 'billed', { hold: undefined, billId: bill.id, billNo: bill.billNo }, input.staffId);
  // A no given after the order was placed wins over the tick on the order.
  if (o.consent && !customer.marketingConsent && (known?.consentAt ?? '') < o.at) recordConsent(customer.id, true, input.staffId);
  return bill;
}

export const isOpenOrder = (o: OnlineOrder): boolean => o.status === 'new' || o.status === 'accepted' || o.status === 'out';

/** Clears name, mobile and address from finished orders when a customer asks to be deleted. */
export function eraseFromOrders(mobile: string): void {
  useOnline.setState((s) => ({
    orders: s.orders.map((o) => {
      if (o.mobile !== mobile || isOpenOrder(o)) return o;
      const { address: _a, note: _n, ...rest } = o;
      return { ...rest, name: 'Deleted customer', mobile: '' };
    }),
  }));
}
