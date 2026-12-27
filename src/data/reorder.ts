import type { Paise } from '../domain/money';
import { isMadeToOrder } from './selectors';
import { designColours, sumByVariant, type DesignColour } from './lots';
import { daysSince } from '../lib/util';
import type { Batch, Bill, Design, Purchase, SalesReturn, Variant } from './types';

/* What to buy, what is broken and what does not sell. No React and no storage here. */

export interface ReorderRules {
  /** The stock should last this many days. */
  coverDays: number;
  /** Count wholesale invoices in the sales speed. One large order can make a size look fast. */
  countWholesale: boolean;
}
export const DEFAULT_RULES: ReorderRules = { coverDays: 30, countWholesale: false };

/** An order already given to a vendor, so the same pairs are not bought twice. */
export interface PlacedOrder {
  id: string;
  at: string;
  by: string;
  vendor: string;
  lines: { variantId: string; qty: number }[];
  closed?: { at: string; by: string };
  no?: number;
  vendorId?: string;
  /** The day the pairs are expected, YYYY-MM-DD. */
  dueOn?: string;
  note?: string;
}

export interface Speed {
  sold30: number;
  sold90: number;
  lastSold?: string;
}

/** Sales of the whole shop as the server adds them up: pairs of the last 30 and 90 days. */
export interface ServerSales {
  sold: { variantId: string; lastSold: string; retail: [number, number]; all: [number, number] }[];
  /** Pairs still to send on wholesale orders, per size. */
  promised: Record<string, number>;
}
export const serverSpeed = (s: ServerSales, countWholesale: boolean): Map<string, Speed> =>
  new Map(s.sold.map((x) => {
    const [sold30, sold90] = countWholesale ? x.all : x.retail;
    return [x.variantId, { sold30, sold90, lastSold: x.lastSold }];
  }));

/** Pairs sold per size, less pairs that came back. Cancelled bills do not count. */
export function salesSpeed(bills: readonly Bill[], returns: readonly SalesReturn[], countWholesale: boolean, now = new Date()): Map<string, Speed> {
  const map = new Map<string, Speed>();
  const add = (variantId: string, qty: number, age: number, soldAt?: string) => {
    const s = map.get(variantId) ?? { sold30: 0, sold90: 0 };
    if (age < 30) s.sold30 += qty;
    if (age < 90) s.sold90 += qty;
    if (soldAt && (!s.lastSold || soldAt > s.lastSold)) s.lastSold = soldAt;
    map.set(variantId, s);
  };
  const used = new Map(bills.filter((b) => b.status !== 'cancelled').map((b) => [b.id, b]));
  const counts = (b: Bill) => countWholesale || b.channel !== 'wholesale';
  for (const b of used.values()) {
    for (const l of b.lines) add(l.variantId, counts(b) ? l.qty : 0, daysSince(b.billedAt, now), b.billedAt);
  }
  for (const r of returns) {
    const bill = used.get(r.billId);
    // Taken off on the day of the sale, so a late return does not make a month look negative.
    if (bill && counts(bill)) for (const l of r.lines) add(l.variantId, -l.qty, daysSince(bill.billedAt, now));
  }
  return map;
}

export interface OrderState {
  order: PlacedOrder;
  /** qty: ordered. got: came since then. due: still expected, 0 when the order is closed. */
  lines: { variantId: string; qty: number; got: number; due: number }[];
  due: number;
}

/**
 * What came of every order, newest order first. A delivery of the same vendor, entered after the order, uses
 * up the oldest order first. A closed order keeps what came before it was closed. Old stock is no delivery.
 */
export function orderStates(placed: readonly PlacedOrder[], batches: readonly Batch[], purchases: readonly Purchase[] = []): OrderState[] {
  const lots = new Map(purchases.map((p) => [p.lotNo, p]));
  const receipts = new Map<string, { at: string; vendorId?: string; vendor: string; left: number }[]>();
  for (const b of batches) {
    const p = lots.get(b.lotNo);
    if (p?.kind === 'opening') continue;
    const r = { at: p?.createdAt ?? b.receivedAt, vendor: b.vendor, left: b.qtyReceived, ...(p?.vendorId ? { vendorId: p.vendorId } : {}) };
    receipts.set(b.variantId, [...(receipts.get(b.variantId) ?? []), r]);
  }
  for (const list of receipts.values()) list.sort((a, b) => a.at.localeCompare(b.at));
  const oldFirst = [...placed].sort((a, b) => a.at.localeCompare(b.at) || (a.no ?? 0) - (b.no ?? 0));
  return oldFirst.map((o): OrderState => {
    const lines = o.lines.map((l) => {
      let got = 0;
      for (const r of receipts.get(l.variantId) ?? []) {
        const same = o.vendorId && r.vendorId ? o.vendorId === r.vendorId : o.vendor === r.vendor;
        if (!same || r.at <= o.at || (o.closed && r.at > o.closed.at)) continue;
        const take = Math.min(l.qty - got, r.left);
        r.left -= take;
        got += take;
      }
      return { ...l, got, due: o.closed ? 0 : l.qty - got };
    });
    return { order: o, lines, due: lines.reduce((a, l) => a + l.due, 0) };
  }).reverse();
}

/** Pairs ordered from vendors and not yet received, by size. */
export function onOrder(placed: readonly PlacedOrder[], batches: readonly Batch[], purchases: readonly Purchase[] = []): Map<string, number> {
  const map = new Map<string, number>();
  for (const o of orderStates(placed, batches, purchases)) for (const l of o.lines) if (l.due > 0) map.set(l.variantId, (map.get(l.variantId) ?? 0) + l.due);
  return map;
}

export type OrderStatus = 'waiting' | 'part' | 'late' | 'done' | 'closed';
export const ORDER_STATUS: Record<OrderStatus, string> = { waiting: 'Waiting', part: 'Part received', late: 'Late', done: 'Received', closed: 'Closed' };
export function orderStatus(s: OrderState, today: string): OrderStatus {
  if (s.order.closed) return 'closed';
  if (s.due === 0) return 'done';
  if (s.order.dueOn && s.order.dueOn < today) return 'late';
  return s.lines.some((l) => l.got > 0) ? 'part' : 'waiting';
}

/** Pairs of one size asked for when there was none, in the last 30 and 90 days. */
export interface Asked {
  days30: number;
  days90: number;
}

export interface Suggestion {
  variantId: string;
  sold30: number;
  sold90: number;
  /** Asked for in the last 30 days when there was no pair. */
  asked30: number;
  min: number;
  inStock: number;
  onWay: number;
  ordered: number;
  promised: number;
  suggested: number;
  /** The whole calculation in words. */
  how: string;
}

/**
 * Pairs to buy = the larger of the minimum and what sells in the cover days, plus pairs promised to
 * retailers, less pairs in stock, between our places, and already ordered. The faster of the 30-day
 * and 90-day speeds is used. A new size is divided by the days it has been here, but at least 7.
 * A pair that was asked for and not here would have been sold, so it counts like a sale.
 */
export function suggest(
  x: { variantId: string; speed?: Speed; min: number; inStock: number; onWay: number; ordered: number; promised: number; daysHere: number; asked?: Asked },
  rules: ReorderRules,
): Suggestion {
  const sold30 = Math.max(0, x.speed?.sold30 ?? 0);
  const sold90 = Math.max(0, x.speed?.sold90 ?? 0);
  const [asked30, asked90] = [x.asked?.days30 ?? 0, x.asked?.days90 ?? 0];
  const here = Math.max(7, x.daysHere);
  const d30 = Math.min(30, here);
  const d90 = Math.min(90, here);
  // Whole-number comparison and rounding up, so 3 a month for 30 days is exactly 3.
  const fast30 = (sold30 + asked30) * d90 >= (sold90 + asked90) * d30;
  const [sold, asked, days] = fast30 ? [sold30, asked30, d30] : [sold90, asked90, d90];
  const need = Math.ceil(((sold + asked) * rules.coverDays) / days);
  const keep = Math.max(x.min, need);
  const have = Math.max(0, x.inStock) + x.onWay + x.ordered;
  const suggested = Math.max(0, keep + x.promised - have);
  const how = [
    sold + asked > 0 ? `Sold ${sold}${asked ? ` and ${asked} more asked for when there was none,` : ''} in ${days} days, so ${rules.coverDays} days need ${need}.` : 'No sale in 90 days.',
    `Minimum ${x.min}. Keep ${keep}.`,
    x.promised ? `Promised to retailers ${x.promised}.` : '',
    `In stock ${x.inStock}${x.onWay ? `, between our places ${x.onWay}` : ''}${x.ordered ? `, already ordered ${x.ordered}` : ''}.`,
    suggested > 0 ? `Buy ${keep}${x.promised ? ` + ${x.promised}` : ''} − ${have} = ${suggested}.` : 'Enough, buy nothing.',
  ].filter(Boolean).join(' ');
  return { variantId: x.variantId, sold30, sold90, asked30, min: x.min, inStock: x.inStock, onWay: x.onWay, ordered: x.ordered, promised: x.promised, suggested, how };
}

export function suggestAll(
  data: { variants: readonly Variant[]; batches: readonly Batch[]; bills: readonly Bill[]; salesReturns: readonly SalesReturn[]; speed?: ReadonlyMap<string, Speed> },
  maps: { stock: ReadonlyMap<string, number>; onWay: ReadonlyMap<string, number>; ordered: ReadonlyMap<string, number>; promised: ReadonlyMap<string, number>; min: Record<string, number>; asked?: ReadonlyMap<string, Asked> },
  rules: ReorderRules,
  now = new Date(),
): Map<string, Suggestion> {
  const speed = data.speed ?? salesSpeed(data.bills, data.salesReturns, rules.countWholesale, now);
  const stock = sumByVariant(data.batches, maps.stock);
  const onWay = sumByVariant(data.batches, maps.onWay);
  const first = new Map<string, string>();
  for (const b of data.batches) if (b.receivedAt < (first.get(b.variantId) ?? '~')) first.set(b.variantId, b.receivedAt);
  return new Map(
    data.variants.filter((v) => !isMadeToOrder(v)).map((v) => {
      const s = speed.get(v.id);
      const since = first.get(v.id);
      return [
        v.id,
        suggest(
          {
            variantId: v.id, min: maps.min[v.id] ?? 0, inStock: stock.get(v.id) ?? 0, onWay: onWay.get(v.id) ?? 0,
            ordered: maps.ordered.get(v.id) ?? 0, promised: maps.promised.get(v.id) ?? 0, daysHere: since ? daysSince(since, now) : 90,
            ...(s ? { speed: s } : {}), ...(maps.asked?.has(v.id) ? { asked: maps.asked.get(v.id)! } : {}),
          },
          rules,
        ),
      ];
    }),
  );
}

export interface BrokenRow extends DesignColour {
  missing: Variant[];
  left: number;
}

/** Designs that still have pairs at a place, but not in every size. */
export function brokenSizes(designs: readonly Design[], variants: readonly Variant[], stock: ReadonlyMap<string, number>): BrokenRow[] {
  return designColours(designs, variants)
    .map((g) => ({
      ...g,
      missing: g.variants.filter((v) => (stock.get(v.id) ?? 0) <= 0),
      left: g.variants.reduce((a, v) => a + Math.max(0, stock.get(v.id) ?? 0), 0),
    }))
    .filter((g) => g.left > 0 && g.missing.length > 0)
    .sort((a, b) => b.missing.length - a.missing.length || a.left - b.left);
}

export interface OldStockRow {
  key: string;
  design: Design;
  colour: string;
  sizes: { size: string; qty: number }[];
  pairs: number;
  /** Age of the oldest pair, in days. */
  days: number;
  lastSold?: string;
  money: Paise;
}

/** Pairs that came in at least `from` and less than `to` days ago and are still here. */
export function oldStock(
  data: { designs: readonly Design[]; variants: readonly Variant[]; batches: readonly Batch[]; bills: readonly Bill[]; speed?: ReadonlyMap<string, Speed> },
  stock: ReadonlyMap<string, number>,
  from: number,
  to = Infinity,
  now = new Date(),
): OldStockRow[] {
  const speed = data.speed ?? salesSpeed(data.bills, [], true, now);
  return designColours(data.designs, data.variants)
    .flatMap((g): OldStockRow[] => {
      const lots = data.batches.filter((b) => {
        const age = daysSince(b.receivedAt, now);
        return (stock.get(b.id) ?? 0) > 0 && age >= from && age < to && g.variants.some((v) => v.id === b.variantId);
      });
      if (lots.length === 0) return [];
      const byVariant = sumByVariant(lots, stock);
      const lastSold = g.variants.map((v) => speed.get(v.id)?.lastSold ?? '').sort().at(-1);
      return [{
        key: g.key, design: g.design, colour: g.colour,
        sizes: g.variants.flatMap((v) => (byVariant.get(v.id) ? [{ size: v.size, qty: byVariant.get(v.id)! }] : [])),
        pairs: [...byVariant.values()].reduce((a, n) => a + n, 0),
        days: Math.max(...lots.map((b) => daysSince(b.receivedAt, now))),
        money: lots.reduce((a, b) => a + (stock.get(b.id) ?? 0) * b.landedCost, 0),
        ...(lastSold ? { lastSold } : {}),
      }];
    })
    .sort((a, b) => b.days - a.days || b.pairs - a.pairs);
}

export interface BuyLine {
  variantId: string;
  qty: number;
  vendor: string;
}

/** The typed quantity where there is one, else the suggestion, with the vendor of the newest lot. */
export function buyLines(suggestions: ReadonlyMap<string, Suggestion>, typed: Record<string, number>, batches: readonly Batch[]): BuyLine[] {
  return [...suggestions.values()].flatMap((s) => {
    const qty = typed[s.variantId] ?? s.suggested;
    if (qty <= 0) return [];
    const newest = batches.filter((b) => b.variantId === s.variantId).sort((a, b) => b.lotNo - a.lotNo)[0];
    return [{ variantId: s.variantId, qty, vendor: newest?.vendor ?? 'No vendor yet' }];
  });
}

/** The message for a vendor: one line per design and colour, sizes with pairs. */
export function buyText(lines: readonly BuyLine[], designs: readonly Design[], variants: readonly Variant[], business: string): string {
  const want = new Map(lines.map((l) => [l.variantId, l.qty]));
  const rows = designColours(designs, variants).flatMap((g) => {
    const own = g.variants.filter((v) => want.has(v.id));
    if (own.length === 0) return [];
    const total = own.reduce((a, v) => a + want.get(v.id)!, 0);
    return [`${g.design.designNo} ${g.design.name}${g.colour ? `, ${g.colour}` : ''}`, `  ${own.map((v) => `${v.size}×${want.get(v.id)}`).join(', ')} = ${total}`];
  });
  return [`Order from ${business}`, '', ...rows, '', `Total ${lines.reduce((a, l) => a + l.qty, 0)} pairs`].join('\n');
}

