import type { Paise } from '../domain/money';
import { compareSizes } from '../domain/sizes';
import { designFinder } from './gst';
import { dayOf, daysBetween, type Period } from './period';
import { gatherFacts, percent, type SaleFact } from './reports';
import { sum } from './reportCentre';
import { MAIN_LOCATION } from './selectors';
import type { DataState } from './store';

/* The report centre: what sells, what stands, and which vendor's pairs do well. */

/** One lot of one size in one store, since the start. The server answers the same with report_stock(). */
export interface LotState {
  locationId: string;
  batchId: string;
  /** Pairs on cancelled bills left out, returns not taken off. */
  sold: number;
  back: number;
  toVendor: number;
  left: number;
  /** Sales without GST, less returns. */
  taxable: Paise;
  /** What the sold pairs cost, less pairs that came back good. Only for the owner. */
  cost?: Paise;
  /** Days from coming in to being sold, added up over the pairs sold. */
  days: number;
  lastSold?: string;
}

type StockData = Pick<DataState, 'bills' | 'salesReturns' | 'movements' | 'batches' | 'designs' | 'variants' | 'purchases' | 'parties'>;

export function lotStates(d: Pick<StockData, 'bills' | 'salesReturns' | 'movements' | 'batches'>): LotState[] {
  const map = new Map<string, LotState & { cost: Paise }>();
  const at = (locationId = MAIN_LOCATION, batchId: string) => {
    const key = `${locationId}|${batchId}`;
    const row = map.get(key) ?? { locationId, batchId, sold: 0, back: 0, toVendor: 0, left: 0, taxable: 0, cost: 0, days: 0 };
    map.set(key, row);
    return row;
  };
  const cameIn = new Map(d.batches.map((b) => [b.id, Date.parse(b.receivedAt)]));
  for (const m of d.movements) {
    const row = at(m.locationId, m.batchId);
    row.left += m.qty;
    if (m.reason === 'purchase_return') row.toVendor -= m.qty;
  }
  for (const b of d.bills) {
    if (b.status === 'cancelled') continue;
    for (const l of b.lines) {
      const row = at(b.locationId, l.batchId);
      row.sold += l.qty;
      row.taxable += l.taxable;
      row.cost += l.landedCost * l.qty;
      row.days += l.qty * Math.max(0, Math.floor((Date.parse(b.billedAt) - (cameIn.get(l.batchId) ?? Date.parse(b.billedAt))) / 86_400_000));
      if (!row.lastSold || b.billedAt > row.lastSold) row.lastSold = b.billedAt;
    }
  }
  for (const r of d.salesReturns) {
    for (const l of r.lines) {
      const row = at(r.locationId, l.batchId);
      row.back += l.qty;
      row.taxable -= l.taxable;
      if (!l.damaged) row.cost -= l.landedCost * l.qty;
    }
  }
  return [...map.values()];
}

/** Of the pairs sold and the pairs still here, how many are sold. Pairs lost, or sent back to a vendor, are in neither. */
export const sellThrough = (sold: number, left: number): number | null => (sold + Math.max(0, left) > 0 ? percent(Math.max(0, sold), Math.max(0, sold) + Math.max(0, left)) : null);

export const SPEEDS = ['Fast', 'Normal', 'Slow', 'Not selling', 'New', 'Sold out'] as const;
export type SpeedName = (typeof SPEEDS)[number];

export interface ItemRow {
  id: string;
  item: string;
  category: string;
  /** In the period, less returns. */
  sold: number;
  sales: Paise;
  left: number;
  leftCost: Paise;
  leftValue: Paise;
  /** Since the start. */
  soldEver: number;
  through: number | null;
  /** How long the stock lasts when it sells as in the period; null without a sale. */
  lasts: number | null;
  lastSold: string | null;
  firstIn: string | null;
  speed: SpeedName | null;
}

/**
 * Every design with stock or a sale. The speed of a design that came in during the period is counted from
 * the day it came, but over at least a week, so that two pairs on its first day do not look like a rush.
 */
export function itemRows(d: StockData, states: readonly LotState[], facts: readonly SaleFact[], p: Period, store: string, today: string): ItemRow[] {
  const designOf = designFinder(d);
  const batches = new Map(d.batches.map((b) => [b.id, b]));
  const variants = new Map(d.variants.map((v) => [v.id, v]));
  const last = p.to < today ? p.to : today;
  const rows = new Map<string, ItemRow>();
  const at = (id: string, item: string, category: string) => {
    const row = rows.get(id) ?? {
      id, item, category, sold: 0, sales: 0, left: 0, leftCost: 0, leftValue: 0, soldEver: 0, through: null, lasts: null, lastSold: null, firstIn: null, speed: null,
    };
    rows.set(id, row);
    return row;
  };
  for (const s of states) {
    if (store && s.locationId !== store) continue;
    const batch = batches.get(s.batchId);
    if (!batch) continue;
    const design = designOf(batch.variantId);
    const row = at(design?.id ?? '', design ? `${design.designNo} ${design.name}` : 'Unknown', design?.category ?? 'unknown');
    const day = dayOf(batch.receivedAt);
    const stock = Math.max(0, s.left); // below zero is an alert, not stock
    row.left += s.left;
    row.leftCost += stock * batch.landedCost;
    row.leftValue += stock * Math.min(variants.get(batch.variantId)?.listPrice ?? 0, batch.mrp);
    row.soldEver += s.sold - s.back;
    if (s.lastSold && (!row.lastSold || dayOf(s.lastSold) > row.lastSold)) row.lastSold = dayOf(s.lastSold);
    if (!row.firstIn || day < row.firstIn) row.firstIn = day;
  }
  for (const f of facts) {
    const row = at(f.designId, f.design, f.category);
    row.sold += f.qty;
    row.sales += f.sales;
  }
  const whole = daysBetween(p.from, last) + 1;
  for (const r of rows.values()) {
    r.through = sellThrough(r.soldEver, r.left);
    const here = r.firstIn && r.firstIn > p.from ? Math.max(Math.min(7, whole), daysBetween(r.firstIn, last) + 1) : whole;
    if (r.left > 0 && r.sold > 0) r.lasts = Math.round((r.left * here) / r.sold);
    if (r.left <= 0) r.speed = r.sold > 0 ? 'Sold out' : null;
    else if (r.lasts !== null) r.speed = r.lasts <= 30 ? 'Fast' : r.lasts <= 90 ? 'Normal' : 'Slow';
    else r.speed = r.firstIn && daysBetween(r.firstIn, today) < 30 ? 'New' : 'Not selling';
  }
  return [...rows.values()].filter((r) => r.left !== 0 || r.sold !== 0 || r.sales !== 0).sort((a, b) => b.sales - a.sales || b.left - a.left);
}

export interface AbcRow {
  id: string;
  item: string;
  category: string;
  pairs: number;
  sales: Paise;
  share: number;
  /** Share of this design and all above it. */
  upTo: number;
  grade: 'A' | 'B' | 'C';
}

/** Best design first. A: the designs that together make the first 80% of sales. B: up to 95%. C: the rest. */
export function abc(facts: readonly SaleFact[]): AbcRow[] {
  const category = new Map(facts.map((f) => [f.designId, f.category]));
  const rows = gatherFacts(facts, (f) => [f.designId, f.design]).sort((a, b) => b.sales - a.sales || a.label.localeCompare(b.label));
  // Designs with more returned than sold are minus. They must not make the whole look smaller.
  const all = sum(rows, (r) => Math.max(0, r.sales));
  let above = 0;
  return rows.map((r) => {
    const grade = r.sales <= 0 ? 'C' : above * 100 < all * 80 ? 'A' : above * 100 < all * 95 ? 'B' : 'C';
    above += Math.max(0, r.sales);
    return { id: r.key, item: r.label, category: category.get(r.key) ?? '', pairs: r.pairs, sales: r.sales, share: percent(r.sales, all), upTo: percent(above, all), grade };
  });
}

export interface SizeRow {
  key: string;
  category: string;
  size: string;
  sold: number;
  /** Of the pairs sold in this category. */
  soldShare: number;
  left: number;
  leftShare: number;
}

/** Which sizes sell and which are on the shelf. A size with a much larger share of sales than of stock is short. */
export function sizeCurve(d: Pick<StockData, 'batches' | 'designs' | 'variants'>, states: readonly LotState[], facts: readonly SaleFact[], store: string): SizeRow[] {
  const designOf = designFinder(d);
  const batches = new Map(d.batches.map((b) => [b.id, b]));
  const variants = new Map(d.variants.map((v) => [v.id, v]));
  const rows = new Map<string, SizeRow>();
  const at = (category: string, size: string) => {
    const key = `${category}|${size}`;
    const row = rows.get(key) ?? { key, category, size, sold: 0, soldShare: 0, left: 0, leftShare: 0 };
    rows.set(key, row);
    return row;
  };
  for (const f of facts) at(f.category, f.size).sold += f.qty;
  for (const s of states) {
    const variantId = batches.get(s.batchId)?.variantId;
    if (!variantId || (store && s.locationId !== store) || s.left <= 0) continue;
    at(designOf(variantId)?.category ?? 'unknown', variants.get(variantId)?.size ?? '').left += s.left;
  }
  const list = [...rows.values()].filter((r) => r.sold !== 0 || r.left !== 0);
  const all = new Map<string, { sold: number; left: number }>();
  for (const r of list) {
    const a = all.get(r.category) ?? { sold: 0, left: 0 };
    all.set(r.category, { sold: a.sold + Math.max(0, r.sold), left: a.left + r.left });
  }
  return list
    .map((r) => ({ ...r, soldShare: percent(Math.max(0, r.sold), all.get(r.category)!.sold), leftShare: percent(r.left, all.get(r.category)!.left) }))
    .sort((a, b) => a.category.localeCompare(b.category) || compareSizes(a.size, b.size));
}

// ------------------------------------------------------------------------------- lots and vendors

export interface LotRow {
  lotNo: number;
  day: string;
  vendorId: string;
  vendor: string;
  billNo: string;
  kind: 'Purchase' | 'Old stock';
  designs: number;
  bought: number;
  /** At landed cost: the vendor's price with freight and packing, without GST. */
  value: Paise;
  toVendor: number;
  /** Less returns. */
  sold: number;
  left: number;
  /** Damaged, not found in a count, or on the way between stores. */
  other: number;
  through: number | null;
  taxable: Paise;
  profit: Paise;
  /** For the average days to sell. */
  soldEver: number;
  days: number;
}

/** Lots that came in during the period, and what became of their pairs until today, in all stores. */
export function lotRows(d: StockData, states: readonly LotState[], p: Period): LotRow[] {
  const designOf = designFinder(d);
  const purchases = new Map(d.purchases.map((x) => [x.lotNo, x]));
  const names = new Map(d.parties.map((x) => [x.id, x.name]));
  const byBatch = new Map<string, LotState[]>();
  for (const s of states) byBatch.set(s.batchId, [...(byBatch.get(s.batchId) ?? []), s]);
  const rows = new Map<number, LotRow & { ids: Set<string> }>();
  for (const b of d.batches) {
    const lot = purchases.get(b.lotNo);
    const day = lot?.receivedOn ?? dayOf(b.receivedAt);
    if (day < p.from || day > p.to) continue;
    const row = rows.get(b.lotNo) ?? {
      lotNo: b.lotNo, day, vendorId: lot?.vendorId ?? '', vendor: (lot?.vendorId && names.get(lot.vendorId)) || b.vendor || 'Not known', billNo: lot?.vendorBillNo ?? '',
      kind: lot?.kind === 'opening' ? 'Old stock' as const : 'Purchase' as const, designs: 0, bought: 0, value: 0, toVendor: 0, sold: 0, left: 0, other: 0, through: null,
      taxable: 0, profit: 0, soldEver: 0, days: 0, ids: new Set<string>(),
    };
    rows.set(b.lotNo, row);
    row.ids.add(designOf(b.variantId)?.id ?? '');
    row.bought += b.qtyReceived;
    row.value += b.landedCost * b.qtyReceived;
    for (const s of byBatch.get(b.id) ?? []) {
      row.toVendor += s.toVendor;
      row.sold += s.sold - s.back;
      row.left += s.left;
      row.taxable += s.taxable;
      row.profit += s.taxable - (s.cost ?? 0);
      row.soldEver += s.sold;
      row.days += s.days;
    }
  }
  return [...rows.values()].map(({ ids, ...r }) => ({ ...r, designs: ids.size, other: r.bought - r.toVendor - r.sold - r.left, through: sellThrough(r.sold, r.left) })).sort((a, b) => b.lotNo - a.lotNo);
}

export interface VendorRow extends Omit<LotRow, 'lotNo' | 'day' | 'billNo' | 'kind' | 'designs'> {
  lots: number;
  /** Average days from coming in to being sold. */
  toSell: number | null;
}

export function vendorRows(lots: readonly LotRow[]): VendorRow[] {
  const map = new Map<string, VendorRow>();
  for (const l of lots) {
    const key = l.vendorId || l.vendor;
    const row = map.get(key) ?? { vendorId: l.vendorId, vendor: l.vendor, lots: 0, bought: 0, value: 0, toVendor: 0, sold: 0, left: 0, other: 0, through: null, taxable: 0, profit: 0, soldEver: 0, days: 0, toSell: null };
    row.lots += 1;
    for (const f of ['bought', 'value', 'toVendor', 'sold', 'left', 'other', 'taxable', 'profit', 'soldEver', 'days'] as const) row[f] += l[f];
    map.set(key, row);
  }
  return [...map.values()].map((r) => ({ ...r, through: sellThrough(r.sold, r.left), toSell: r.soldEver > 0 ? Math.round(r.days / r.soldEver) : null })).sort((a, b) => b.bought - a.bought);
}
