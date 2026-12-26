import { freeByBatch, type OnlineOrder } from './online';
import { cartQtyByBatch, type KeptOptions } from './selectors';
import type { Batch, CartLine, Design, StockMovement, Variant } from './types';
import { compareSizes } from '../domain/sizes';

/*
 * Picking pairs for a transfer or a wholesale carton: some are scanned (their lot is known), the
 * others are typed per size and come from the oldest lots. No React and no storage here.
 */

/** Pairs picked so far. A typed number replaces the scans of that size, as in a stock count. */
export interface Picked {
  count: Record<string, number>;
  scans: Record<string, number>;
}
export const NOTHING_PICKED: Picked = { count: {}, scans: {} };

/** "1 pair", "3 pairs". */
export const nPairs = (n: number): string => `${n} ${n === 1 ? 'pair' : 'pairs'}`;

export interface LotQty {
  batchId: string;
  qty: number;
}

export function setTyped(p: Picked, variantId: string, qty: number, batches: readonly Batch[]): Picked {
  const own = new Set(batches.filter((b) => b.variantId === variantId).map((b) => b.id));
  const count = { ...p.count, [variantId]: qty };
  if (qty === 0) delete count[variantId];
  return { count, scans: Object.fromEntries(Object.entries(p.scans).filter(([id]) => !own.has(id))) };
}

export function addScan(p: Picked, batch: Batch): Picked {
  return {
    count: { ...p.count, [batch.variantId]: (p.count[batch.variantId] ?? 0) + 1 },
    scans: { ...p.scans, [batch.id]: (p.scans[batch.id] ?? 0) + 1 },
  };
}

/** Scanned pairs from their own lots, the rest from the oldest lots. Refuses more than there is. */
export function takeLots(
  batches: readonly Batch[],
  available: ReadonlyMap<string, number>,
  variantId: string,
  qty: number,
  scans: Record<string, number>,
  label: string,
): LotQty[] {
  if (!Number.isInteger(qty) || qty < 0) throw new Error(`${label}: pairs must be a whole number`);
  const own = batches
    .filter((b) => b.variantId === variantId)
    .sort((a, b) => a.receivedAt.localeCompare(b.receivedAt) || a.lotNo - b.lotNo || a.id.localeCompare(b.id));
  const total = own.reduce((a, b) => a + Math.max(0, available.get(b.id) ?? 0), 0);
  if (qty > total) throw new Error(`${label}: only ${total} here, not ${qty}`);
  const taken = new Map<string, number>();
  let left = qty;
  for (const b of own) {
    const n = scans[b.id] ?? 0;
    if (n === 0) continue;
    if (n > (available.get(b.id) ?? 0)) throw new Error(`${label}: more tags of lot ${b.lotNo} were scanned than there are`);
    taken.set(b.id, n);
    left -= n;
  }
  if (left < 0) throw new Error(`${label}: more tags were scanned than pairs entered`);
  for (const b of own) {
    const n = Math.min(left, Math.max(0, (available.get(b.id) ?? 0) - (taken.get(b.id) ?? 0)));
    if (n > 0) taken.set(b.id, (taken.get(b.id) ?? 0) + n);
    left -= n;
  }
  return own.flatMap((b) => (taken.get(b.id) ? [{ batchId: b.id, qty: taken.get(b.id)! }] : []));
}

/** Pairs a place can send: its stock, less pairs kept for orders and those in the bill being made at its counter. */
export function freeStock(movements: readonly StockMovement[], place: string, cart: readonly CartLine[], here: string, webOrders: readonly OnlineOrder[], kept: KeptOptions = {}): Map<string, number> {
  const stock = freeByBatch(movements, webOrders, place, Date.now(), undefined, kept);
  if (place === here) for (const [id, n] of cartQtyByBatch(cart)) stock.set(id, (stock.get(id) ?? 0) - n);
  return stock;
}

export function sumByVariant(batches: readonly Batch[], byBatch: ReadonlyMap<string, number>): Map<string, number> {
  const out = new Map<string, number>();
  for (const b of batches) {
    const n = byBatch.get(b.id) ?? 0;
    if (n) out.set(b.variantId, (out.get(b.variantId) ?? 0) + n);
  }
  return out;
}

/** One design in one colour with its sizes in order: how people ask for and pack shoes. */
export interface DesignColour {
  key: string;
  design: Design;
  colour: string;
  variants: Variant[];
}

export function designColours(designs: readonly Design[], variants: readonly Variant[]): DesignColour[] {
  return designs.flatMap((design) => {
    const own = variants.filter((v) => v.designId === design.id);
    return [...new Set(own.map((v) => v.colour))].sort().map((colour) => ({
      key: `${design.id}|${colour}`, design, colour,
      variants: own.filter((v) => v.colour === colour).sort((a, b) => compareSizes(a.size, b.size)),
    }));
  });
}

export function variantLabel(variantId: string, designs: readonly Design[], variants: readonly Variant[]): string {
  const v = variants.find((x) => x.id === variantId);
  const d = designs.find((x) => x.id === v?.designId);
  return v ? `${d?.name ?? 'Item'}${v.colour ? ` ${v.colour}` : ''} size ${v.size}` : 'Unknown item';
}
