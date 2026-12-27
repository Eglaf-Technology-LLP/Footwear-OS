import type { Paise } from '../domain/money';
import { useOnline } from './onlineStore';
import { nowIso, uid } from '../lib/util';
import { freeStock, takeLots, variantLabel, type LotQty } from './lots';
import { createModuleStore } from './moduleStore';
import { findOpenShift, stockByBatch } from './selectors';
import { useCounter, useData } from './store';
import { canActFor } from './transfersStore';
import type { Bill, Payment } from './types';
import {
  checkRate, commissionDue, costOf, EMPTY_PACKING, isInterState, packedCount, pendingByVariant, planInvoice, sentByVariant,
  type Dispatch, type ListId, type Packing, type PriceLists, type SalesOrder, type Transport,
} from './wholesale';

export interface OrderInput {
  partyId: string;
  dueOn: string;
  note: string;
  brokerId: string;
  brokerBps: number;
  lines: { variantId: string; qty: number; rate: Paise }[];
}

export interface DispatchInput {
  orderId: string;
  /** The store or godown the pairs leave from. */
  place: string;
  cash: Paise;
  upi: Paise;
  upiRef: string;
  transport: Transport;
}

/** The order being typed, kept so that a phone call or a page change does not lose it. */
export interface DraftGroup {
  /** Design and colour, see designColours(). */
  key: string;
  /** Missing until typed: the price list rate is used. */
  rate?: string;
  set: string;
  sets: string;
  qty: Record<string, number>;
}
export interface OrderDraft {
  partyId: string;
  dueOn: string;
  note: string;
  brokerId: string;
  bps: string;
  groups: DraftGroup[];
}
export const EMPTY_ORDER: OrderDraft = { partyId: '', dueOn: '', note: '', brokerId: '', bps: '', groups: [] };

interface WholesaleState {
  draft: OrderDraft;
  setDraft: (patch: Partial<OrderDraft>) => void;
  lists: PriceLists;
  orders: SalesOrder[];
  dispatches: Dispatch[];
  packing: Record<string, Packing>;
  /** Live: invoices older than the bills this device holds. */
  oldBills: Bill[];
  /** Live: the dispatch sent for an order whose answer has not arrived yet. */
  sending: Record<string, string>;
  /** The set last used for a design and the commission last agreed with a broker. */
  lastSet: Record<string, string>;
  lastBps: Record<string, number>;
  setPacking: (orderId: string, packing: Packing) => void;
  rememberSet: (key: string, text: string) => void;
  /** null takes the design off this list. */
  setRate: (designId: string, list: ListId, rate: Paise | null, staffId: string) => void;
  createOrder: (input: OrderInput, staffId: string) => SalesOrder;
  /** Cancels an order, or closes one that was part sent. Invoices already made stay. */
  closeOrder: (orderId: string, reason: string, staffId: string) => void;
  dispatch: (input: DispatchInput, staffId: string) => Bill;
  setTransport: (dispatchId: string, patch: Pick<Transport, 'lrNo' | 'vehicleNo' | 'ewayNo'>, staffId: string) => void;
  /** Posts or corrects commission so it matches the invoices, after a cancellation or a return too. */
  syncCommission: (staffId: string) => void;
}

function senior(staffId: string) {
  const person = useData.getState().staff.find((s) => s.id === staffId && !s.inactive);
  if (!person || (person.role !== 'owner' && person.role !== 'manager')) throw new Error('Only the owner or a manager can do wholesale');
  return person;
}

function checkEway(no: string | undefined): void {
  if (no && !/^\d{12}$/.test(no)) throw new Error('An e-way bill number has 12 digits');
}

/** The lots that would be sent for what is packed. Throws when it is more than ordered or in stock. */
export function lotsForPacking(order: SalesOrder, packing: Packing, dispatches: readonly Dispatch[], place: string): LotQty[] {
  const d = useData.getState();
  const free = freeStock(d.movements, place, useCounter.getState().lines, d.settings.locationId, useOnline.getState().orders);
  const pending = pendingByVariant(order, sentByVariant(order.id, dispatches, d.bills));
  const { count, scans } = packedCount(packing);
  return Object.entries(count).flatMap(([variantId, qty]) => {
    const label = variantLabel(variantId, d.designs, d.variants);
    const left = pending.get(variantId) ?? 0;
    if (qty > left) throw new Error(`${label}: only ${left} left to send on this order, ${qty} packed`);
    return takeLots(d.batches, free, variantId, qty, scans, label);
  });
}

export const useWholesale = createModuleStore<WholesaleState>('wholesale', (set, get) => ({
  draft: EMPTY_ORDER,
  setDraft: (patch) => set((s) => ({ draft: { ...s.draft, ...patch } })),
  lists: {},
  orders: [],
  dispatches: [],
  packing: {},
  oldBills: [],
  sending: {},
  lastSet: {},
  lastBps: {},
  setPacking: (id, packing) => set((s) => ({ packing: { ...s.packing, [id]: packing } })),
  rememberSet: (key, text) => set((s) => ({ lastSet: { ...s.lastSet, [key]: text } })),

  setRate: (designId, list, rate, staffId) => {
    const person = senior(staffId);
    const d = useData.getState();
    const design = d.designs.find((x) => x.id === designId);
    const own = d.variants.filter((v) => v.designId === designId);
    if (!design || own.length === 0) throw new Error('Receive this design first');
    const old = get().lists[designId]?.[list];
    if (rate !== null) {
      checkRate(
        { label: `${design.designNo} list ${list}`, rate, mrp: Math.min(...own.map((v) => v.mrp)), cost: costOf(own.map((v) => v.id), d.batches, stockByBatch(d.movements)) },
        person, design, d.settings,
      );
    }
    if (rate === (old?.rate ?? null)) return;
    const row = { ...get().lists[designId] };
    if (rate === null) delete row[list];
    else row[list] = { rate, at: nowIso(), by: staffId, byOwner: person.role === 'owner' };
    set((s) => ({ lists: { ...s.lists, [designId]: row } }));
    const say = (p: Paise | null | undefined) => (p ? `₹${p / 100}` : 'none');
    d.log('module', `List ${list}, ${design.designNo}: rate ${say(old?.rate)} → ${say(rate)}`, staffId);
  },

  createOrder: (input, staffId) => {
    const person = senior(staffId);
    const d = useData.getState();
    const party = d.parties.find((p) => p.id === input.partyId && p.kind === 'retailer');
    if (!party) throw new Error('Choose the retailer');
    isInterState(party, d.settings);
    if (input.brokerId && !d.parties.some((p) => p.id === input.brokerId && p.kind === 'broker')) throw new Error('Choose the broker again');
    if (!Number.isInteger(input.brokerBps) || input.brokerBps < 0 || input.brokerBps >= 10_000) throw new Error('Enter the commission percent, like 2 or 2.5');
    const wanted = input.lines.filter((l) => l.qty !== 0);
    if (wanted.length === 0) throw new Error('Add at least one size to the order');
    if (new Set(wanted.map((l) => l.variantId)).size !== wanted.length) throw new Error('A size is on the order twice');
    const stock = stockByBatch(d.movements);
    const list = party.priceList && party.priceList !== 'retail' ? party.priceList : undefined;
    const lines = wanted.map((l) => {
      const variant = d.variants.find((v) => v.id === l.variantId);
      const label = variantLabel(l.variantId, d.designs, d.variants);
      if (!variant || !Number.isInteger(l.qty) || l.qty < 0) throw new Error(`${label}: pairs must be a whole number`);
      const listed = list ? get().lists[variant.designId]?.[list] : undefined;
      checkRate(
        { label, rate: l.rate, mrp: variant.mrp, cost: costOf([variant.id], d.batches, stock), ...(listed ? { list: listed } : {}) },
        person, d.designs.find((x) => x.id === variant.designId), d.settings,
      );
      const ownerRate = person.role === 'owner' || Boolean(listed?.byOwner && l.rate >= listed.rate);
      return { variantId: l.variantId, qty: l.qty, rate: l.rate, ownerRate, ...(listed ? { listRate: listed.rate } : {}) };
    });
    const order: SalesOrder = {
      id: uid(), no: `SO-${get().orders.length + 1}`, partyId: party.id, at: nowIso(), by: staffId, lines,
      brokerBps: input.brokerId ? input.brokerBps : 0,
      ...(input.brokerId ? { brokerId: input.brokerId } : {}),
      ...(input.dueOn ? { dueOn: input.dueOn } : {}),
      ...(input.note.trim() ? { note: input.note.trim() } : {}),
    };
    set((s) => ({
      orders: [order, ...s.orders],
      ...(input.brokerId ? { lastBps: { ...s.lastBps, [input.brokerId]: input.brokerBps } } : {}),
    }));
    d.log('module', `Order ${order.no} from ${party.name}: ${lines.reduce((a, l) => a + l.qty, 0)} pairs`, staffId);
    return order;
  },

  closeOrder: (orderId, reason, staffId) => {
    senior(staffId);
    const order = get().orders.find((o) => o.id === orderId);
    if (!order) throw new Error('Order not found');
    if (order.closed) throw new Error('This order is already closed');
    if (pendingByVariant(order, sentByVariant(orderId, get().dispatches, useData.getState().bills)).size === 0) throw new Error('Everything on this order was sent');
    if (reason.trim().length < 3) throw new Error('Give a reason');
    set((s) => {
      const packing = { ...s.packing };
      delete packing[orderId];
      return { packing, orders: s.orders.map((o) => (o.id === orderId ? { ...o, closed: { at: nowIso(), by: staffId, reason: reason.trim() } } : o)) };
    });
    useData.getState().log('module', `Order ${order.no} closed: ${reason.trim()}`, staffId);
  },

  dispatch: (input, staffId) => {
    const person = senior(staffId);
    const d = useData.getState();
    const order = get().orders.find((o) => o.id === input.orderId);
    if (!order || order.closed) throw new Error('This order is closed');
    const party = d.parties.find((p) => p.id === order.partyId);
    if (!party) throw new Error('The retailer of this order is missing');
    if (!d.locations.some((l) => l.id === input.place)) throw new Error('Choose where the pairs leave from');
    if (!canActFor(input.place, person.role, d.settings.locationId)) throw new Error('This device can send only from its own place. The owner can send from any.');
    const packing = get().packing[order.id] ?? EMPTY_PACKING;
    const lots = lotsForPacking(order, packing, get().dispatches, input.place);
    if (lots.length === 0) throw new Error('Pack at least one pair');

    const interState = isInterState(party, d.settings);
    const { result: r, lines, belowCost } = planInvoice(order, lots, d, interState, staffId);
    if (belowCost && person.role !== 'owner') throw new Error('Some of these pairs cost more than the agreed rate. Only the owner can send them.');
    for (const n of [input.cash, input.upi, input.transport.freight]) if (!Number.isSafeInteger(n) || n < 0) throw new Error('Enter valid amounts');
    const credit = r.total - input.cash - input.upi;
    if (credit < 0) throw new Error('The money received is more than the invoice');
    const t = input.transport;
    if (t.freight > 0 && t.freightBy === 'us' && !t.transporterId) throw new Error('Choose the transporter: we owe them this freight');
    if (t.transporterId && !d.parties.some((p) => p.id === t.transporterId && p.kind === 'transporter')) throw new Error('Choose the transporter again');
    checkEway(t.ewayNo);
    const shift = findOpenShift(d.shifts);
    if (input.cash > 0 && !shift) throw new Error('Open the shift first: this cash goes into the counter drawer');

    const payments: Payment[] = [
      { mode: 'cash' as const, amount: input.cash },
      { mode: 'upi' as const, amount: input.upi, ...(input.upiRef.trim() ? { reference: input.upiRef.trim() } : {}) },
      { mode: 'credit' as const, amount: credit },
    ].filter((p) => p.amount > 0);
    // Checks the udhaar limit before it writes anything.
    const bill = d.saveBill({
      shiftId: input.cash > 0 && shift ? shift.id : '', createdBy: staffId, customerId: party.id, channel: 'wholesale', orderId: order.id,
      ...(party.mobile ? { customerMobile: party.mobile } : {}),
      interState, locationId: input.place, priceMode: 'exclusive', docType: r.docType, lines,
      listTotal: r.listTotal, lineDiscount: r.lineDiscount, billDiscount: 0, taxable: r.taxable, tax: r.tax, cgst: r.cgst, sgst: r.sgst,
      igst: r.igst, byRate: r.byRate, roundOff: r.roundOff, total: r.total, profit: r.profit, payments,
    });
    const row: Dispatch = {
      id: uid(), orderId: order.id, billId: bill.id, at: bill.billedAt, by: staffId, place: input.place,
      cartons: packing.cartons.filter((c) => Object.keys(c).length > 0), transport: t,
    };
    set((s) => {
      const rest = { ...s.packing };
      delete rest[order.id];
      return { dispatches: [row, ...s.dispatches], packing: rest };
    });
    if (t.freight > 0 && t.freightBy === 'us' && t.transporterId) {
      d.postVoucher({
        kind: 'journal', text: `Freight on ${bill.billNo}`, refId: row.id, staffId,
        lines: [{ account: 'transport', amount: t.freight }, { account: 'creditors', amount: -t.freight, partyId: t.transporterId }],
      });
    }
    get().syncCommission(staffId);
    return bill;
  },

  setTransport: (dispatchId, patch, staffId) => {
    senior(staffId);
    const row = get().dispatches.find((x) => x.id === dispatchId);
    if (!row) throw new Error('Dispatch not found');
    checkEway(patch.ewayNo);
    const names = { lrNo: 'LR', vehicleNo: 'vehicle', ewayNo: 'e-way bill' } as const;
    const changes = (Object.keys(names) as (keyof typeof names)[])
      .filter((k) => (patch[k] ?? '') !== (row.transport[k] ?? ''))
      .map((k) => `${names[k]} ${row.transport[k] || 'none'} → ${patch[k] || 'none'}`);
    if (changes.length === 0) return;
    set((s) => ({ dispatches: s.dispatches.map((x) => (x.id === dispatchId ? { ...x, transport: { ...x.transport, ...patch } } : x)) }));
    const billNo = useData.getState().bills.find((b) => b.id === row.billId)?.billNo ?? '';
    useData.getState().log('module', `Transport of ${billNo}: ${changes.join(', ')}`, staffId);
  },

  syncCommission: (staffId) => {
    senior(staffId);
    for (const row of get().dispatches) {
      const d = useData.getState();
      const order = get().orders.find((o) => o.id === row.orderId);
      const bill = d.bills.find((b) => b.id === row.billId);
      if (!order?.brokerId || !bill) continue;
      const posted = d.vouchers
        .filter((v) => v.refId === row.id)
        .flatMap((v) => v.lines)
        .reduce((a, l) => a + (l.account === 'commission' ? l.amount : 0), 0);
      const diff = commissionDue(order.brokerBps, bill, d.salesReturns) - posted;
      if (diff === 0) continue;
      d.postVoucher({
        kind: 'journal', refId: row.id, staffId,
        text: posted === 0 ? `Commission on ${bill.billNo}` : `Commission on ${bill.billNo} corrected after a ${bill.status === 'cancelled' ? 'cancellation' : 'return'}`,
        lines: [{ account: 'commission', amount: diff }, { account: 'creditors', amount: -diff, partyId: order.brokerId }],
      });
    }
  },
}));
