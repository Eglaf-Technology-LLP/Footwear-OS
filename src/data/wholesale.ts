import { computeBill, type BillResult } from '../domain/bill';
import { pickRate, taxForLine } from '../domain/gst';
import { discountPercent } from '../domain/pricing';
import type { Paise } from '../domain/money';
import { normaliseSize } from '../domain/sizes';
import { taxRuleFor } from './cart';
import type { LotQty, Picked } from './lots';
import type { Batch, Bill, Design, Party, SalesReturn, SavedLine, Settings, Staff, Variant } from './types';

/* Wholesale rules: rates, size sets, cartons, invoices and commission. No React and no storage here. */

export type ListId = 'A' | 'B' | 'C';
export const LISTS: readonly ListId[] = ['A', 'B', 'C'];

export interface ListRate {
  /** Per pair, without GST. */
  rate: Paise;
  at: string;
  by: string;
  /** Set by the owner, so a manager may use it even when it is below cost. */
  byOwner: boolean;
}
export type PriceLists = Record<string, Partial<Record<ListId, ListRate>>>;

export interface OrderLine {
  variantId: string;
  qty: number;
  rate: Paise;
  listRate?: Paise;
  /** The owner agreed to this rate, so it may be below cost. */
  ownerRate: boolean;
}

export interface SalesOrder {
  id: string;
  no: string;
  partyId: string;
  at: string;
  by: string;
  /** YYYY-MM-DD */
  dueOn?: string;
  note?: string;
  brokerId?: string;
  /** Commission in hundredths of a percent: 2% is 200. */
  brokerBps: number;
  lines: OrderLine[];
  closed?: { at: string; by: string; reason: string };
}

export interface Transport {
  transporterId?: string;
  lrNo?: string;
  vehicleNo?: string;
  ewayNo?: string;
  freight: Paise;
  /** party: the retailer pays the transporter. us: we owe the transporter. */
  freightBy: 'party' | 'us';
}

export type Carton = Record<string, number>;

export interface Dispatch {
  id: string;
  orderId: string;
  billId: string;
  at: string;
  by: string;
  place: string;
  cartons: Carton[];
  transport: Transport;
  /** Live, from the server: pairs on its invoice by size (none when cancelled) and the commission in the books. */
  sent?: Record<string, number>;
  commission?: Paise;
}

export const EWAY_LIMIT: Paise = 5_000_000;

/** The dearest pair of these sizes in stock; with none in stock, the newest lot. */
export function costOf(variantIds: readonly string[], batches: readonly Batch[], stock: ReadonlyMap<string, number>): Paise {
  const own = batches.filter((b) => variantIds.includes(b.variantId));
  const here = own.filter((b) => (stock.get(b.id) ?? 0) > 0);
  if (here.length > 0) return Math.max(...here.map((b) => b.landedCost));
  return [...own].sort((a, b) => b.lotNo - a.lotNo)[0]?.landedCost ?? 0;
}

export function rateWithGst(rate: Paise, design: Design | undefined, settings: Settings): Paise {
  if (settings.composition) return rate;
  return taxForLine(rate, pickRate(taxRuleFor(design, settings), rate, 1, 'exclusive'), 'exclusive').gross;
}

/** Throws when this person may not sell at this rate. Never says what the cost is. */
export function checkRate(
  x: { label: string; rate: Paise; mrp: Paise; cost: Paise; list?: ListRate },
  person: Pick<Staff, 'role' | 'maxDiscountPercent'>,
  design: Design | undefined,
  settings: Settings,
): void {
  if (!Number.isSafeInteger(x.rate) || x.rate <= 0) throw new Error(`${x.label}: enter the rate per pair`);
  if (rateWithGst(x.rate, design, settings) > x.mrp) throw new Error(`${x.label}: the rate with GST is above the MRP`);
  if (person.role === 'owner') return;
  if (person.role !== 'manager') throw new Error('Only the owner or a manager can set wholesale rates');
  if (x.rate < x.cost && !(x.list?.byOwner && x.rate >= x.list.rate)) throw new Error(`${x.label}: this rate is below cost. Only the owner can allow it.`);
  if (x.list && discountPercent(x.list.rate, x.rate) > person.maxDiscountPercent) {
    throw new Error(`${x.label}: more than ${person.maxDiscountPercent}% below the price list. Only the owner can allow it.`);
  }
}

/** "6,7,8,8,9" is one set of five pairs with two of size 8. */
export function parseSet(text: string, sizes: readonly string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const raw of text.split(/[\s,]+/).filter(Boolean)) {
    const size = normaliseSize(raw);
    if (!sizes.includes(size)) throw new Error(`Size ${size} is not made in this design`);
    out[size] = (out[size] ?? 0) + 1;
  }
  if (Object.keys(out).length === 0) throw new Error('Type the sizes of one set, like 6,7,8,9');
  return out;
}

/** "2.5" → 250. Null when it is not a percent below 100. */
export function parseBps(text: string): number | null {
  const t = text.trim();
  if (t === '') return 0;
  return /^\d{1,2}(\.\d{1,2})?$/.test(t) ? Math.round(Number(t) * 100) : null;
}

export function isInterState(party: Party, settings: Settings): boolean {
  const state = party.stateCode || party.gstin?.slice(0, 2);
  if (!state) throw new Error(`Add the state or GSTIN of ${party.name} first (Parties): the GST depends on it`);
  return state !== settings.stateCode;
}

/** Pairs sent on invoices that still stand. A cancelled invoice gives its pairs back to the order. */
export function sentByVariant(orderId: string, dispatches: readonly Dispatch[], bills: readonly Bill[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const d of dispatches) {
    if (d.orderId !== orderId) continue;
    if (d.sent) {
      for (const [v, n] of Object.entries(d.sent)) map.set(v, (map.get(v) ?? 0) + n);
      continue;
    }
    const bill = bills.find((b) => b.id === d.billId);
    if (!bill || bill.status === 'cancelled') continue;
    for (const l of bill.lines) map.set(l.variantId, (map.get(l.variantId) ?? 0) + l.qty);
  }
  return map;
}

export function pendingByVariant(order: SalesOrder, sent: ReadonlyMap<string, number>): Map<string, number> {
  if (order.closed) return new Map();
  return new Map(order.lines.map((l): [string, number] => [l.variantId, Math.max(0, l.qty - (sent.get(l.variantId) ?? 0))]).filter(([, n]) => n > 0));
}

export type OrderStatus = 'open' | 'part' | 'sent' | 'closed' | 'cancelled';
export const ORDER_LABEL: Record<OrderStatus, string> = {
  open: 'To pack', part: 'Part sent', sent: 'All sent', closed: 'Closed, rest not sent', cancelled: 'Cancelled',
};
export function orderStatus(order: SalesOrder, sent: ReadonlyMap<string, number>): OrderStatus {
  const any = [...sent.values()].some((n) => n > 0);
  if (order.closed) return any ? 'closed' : 'cancelled';
  if (pendingByVariant(order, sent).size === 0) return 'sent';
  return any ? 'part' : 'open';
}

/** Pairs still to send on all open orders, for the reorder list. */
export function openOrderPairs(orders: readonly SalesOrder[], dispatches: readonly Dispatch[], bills: readonly Bill[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const o of orders) for (const [v, n] of pendingByVariant(o, sentByVariant(o.id, dispatches, bills))) map.set(v, (map.get(v) ?? 0) + n);
  return map;
}

// ---- Packing -------------------------------------------------------------------------------

export interface Packing {
  cartons: Carton[];
  scans: Record<string, number>;
}
export const EMPTY_PACKING: Packing = { cartons: [{}], scans: {} };

export function packedCount(p: Packing): Picked {
  const count: Record<string, number> = {};
  for (const c of p.cartons) for (const [v, n] of Object.entries(c)) count[v] = (count[v] ?? 0) + n;
  return { count, scans: p.scans };
}

/** Typing a number in a carton forgets the scans of that size: the lots are then picked oldest first. */
export function packTyped(p: Packing, carton: number, variantId: string, qty: number, batches: readonly Batch[]): Packing {
  const cartons = p.cartons.map((c, i) => {
    if (i !== carton) return c;
    const next = { ...c, [variantId]: qty };
    if (qty === 0) delete next[variantId];
    return next;
  });
  const own = new Set(batches.filter((b) => b.variantId === variantId).map((b) => b.id));
  return { cartons, scans: Object.fromEntries(Object.entries(p.scans).filter(([id]) => !own.has(id))) };
}

export function packScan(p: Packing, carton: number, batch: Batch): Packing {
  return {
    cartons: p.cartons.map((c, i) => (i === carton ? { ...c, [batch.variantId]: (c[batch.variantId] ?? 0) + 1 } : c)),
    scans: { ...p.scans, [batch.id]: (p.scans[batch.id] ?? 0) + 1 },
  };
}

// ---- Invoice --------------------------------------------------------------------------------

/** The invoice for these lots at the order's rates. Shown before saving and saved unchanged. */
export function planInvoice(
  order: SalesOrder,
  lots: readonly LotQty[],
  data: { designs: readonly Design[]; variants: readonly Variant[]; batches: readonly Batch[]; settings: Settings },
  interState: boolean,
  staffId: string,
): { result: BillResult; lines: SavedLine[]; belowCost: boolean } {
  let belowCost = false;
  const items = lots.map((lot, i) => {
    const batch = data.batches.find((b) => b.id === lot.batchId);
    const line = order.lines.find((l) => l.variantId === batch?.variantId);
    const variant = data.variants.find((v) => v.id === batch?.variantId);
    if (!batch || !line || !variant) throw new Error('A packed pair is not on this order');
    if (line.rate < batch.landedCost && !line.ownerRate) belowCost = true;
    return {
      key: String(i), qty: lot.qty, listPrice: Math.max(line.rate, line.listRate ?? line.rate), unitPrice: line.rate,
      floorPrice: batch.floorPrice, landedCost: batch.landedCost,
      taxRule: taxRuleFor(data.designs.find((d) => d.id === variant.designId), data.settings),
      batch,
    };
  });
  const result = computeBill(items, { billDiscount: 0, mode: 'exclusive', interState, composition: data.settings.composition });
  const lines = result.lines.map((r, i): SavedLine => {
    const { batch } = items[i]!;
    return {
      variantId: batch.variantId, batchId: batch.id, qty: r.qty, listPrice: r.listPrice, unitPrice: r.unitPrice, mrp: batch.mrp,
      landedCost: r.landedCost, floorPrice: r.floorPrice, billDiscountShare: 0, rate: r.rate, taxable: r.taxable, tax: r.tax, gross: r.gross,
      salespersonId: staffId,
    };
  });
  return { result, lines, belowCost };
}

/** Commission on goods value without GST, less pairs that came back. Nothing on a cancelled invoice. */
export function commissionDue(bps: number, bill: Pick<Bill, 'id' | 'status' | 'taxable'>, returns: readonly SalesReturn[]): Paise {
  if (bill.status === 'cancelled') return 0;
  const back = returns.filter((r) => r.billId === bill.id).reduce((a, r) => a + r.taxable, 0);
  return Math.round(((bill.taxable - back) * bps) / 10_000);
}
