import { formatINR, type Paise } from '../domain/money';
import { uid } from '../lib/util';
import { stockByBatch } from './selectors';
import type { Batch, LotCorrection, StockMovement, Variant } from './types';

/** What one size of a lot should have been. */
export interface LotEdit {
  batchId: string;
  qtyReceived: number;
  landedCost: Paise;
  mrp: Paise;
  floorPrice: Paise;
  /** Only for the newest lot of a size, which sets today's selling price. */
  listPrice?: Paise;
}

/** The newest lot of a size carries the catalog's selling price and MRP. */
export function isNewestLot(batch: Batch, batches: readonly Batch[]): boolean {
  return !batches.some((b) => b.variantId === batch.variantId && b.lotNo > batch.lotNo);
}

/**
 * Corrects typing mistakes in a saved lot. The pairs change through a new stock movement and the old
 * values are kept in the correction. Bills already made keep the cost they were saved with.
 */
export function planLotCorrection(
  lotNo: number,
  edits: readonly LotEdit[],
  reason: string,
  data: { variants: readonly Variant[]; batches: readonly Batch[]; movements: readonly StockMovement[] },
  staffId: string,
  now = new Date(),
) {
  const why = reason.trim();
  if (why.length < 3) throw new Error('Give a reason for the correction');
  const stock = stockByBatch(data.movements);
  const id = uid();
  const at = now.toISOString();
  const changes: string[] = [];
  const movements: StockMovement[] = [];
  const batches = new Map(data.batches.map((b) => [b.id, b]));
  const variants = new Map(data.variants.map((v) => [v.id, v]));
  let tagsChanged = false;

  for (const e of edits) {
    const batch = batches.get(e.batchId);
    const variant = batch && variants.get(batch.variantId);
    if (!batch || !variant || batch.lotNo !== lotNo) throw new Error('This lot has changed; open it again');
    const size = `Size ${variant.size}`;
    for (const n of [e.qtyReceived, e.landedCost, e.mrp, e.floorPrice, e.listPrice ?? 0]) {
      if (!Number.isSafeInteger(n) || n < 0) throw new Error(`${size}: enter valid pairs and amounts`);
    }
    if (e.mrp === 0) throw new Error(`${size}: enter the MRP`);
    if (e.floorPrice > e.mrp) throw new Error(`${size}: the floor price is above the MRP`);
    const newest = isNewestLot(batch, data.batches);
    const list = newest ? e.listPrice : undefined;
    if (newest) {
      if (!list) throw new Error(`${size}: enter the selling price`);
      if (list > e.mrp) throw new Error(`${size}: the selling price is above the MRP`);
      if (e.floorPrice > list) throw new Error(`${size}: the floor price is above the selling price`);
    }

    const parts: string[] = [];
    const money = (label: string, from: Paise, to: Paise) => {
      if (from !== to) parts.push(`${label} ${formatINR(from)} → ${formatINR(to)}`);
    };
    const delta = e.qtyReceived - batch.qtyReceived;
    if (delta !== 0) {
      const inStock = stock.get(batch.id) ?? 0;
      if (delta < 0 && inStock + delta < 0) {
        throw new Error(`${size}: only ${Math.max(0, inStock)} left in stock, so at most ${Math.max(0, inStock)} can be taken off`);
      }
      parts.push(`pairs ${batch.qtyReceived} → ${e.qtyReceived}`);
      movements.push({ id: uid(), batchId: batch.id, qty: delta, reason: 'adjustment', refId: id, at });
    }
    money('cost', batch.landedCost, e.landedCost);
    money('MRP', batch.mrp, e.mrp);
    money('floor', batch.floorPrice, e.floorPrice);
    if (list) money('selling price', variant.listPrice, list);
    if (parts.length === 0) continue;

    if (batch.mrp !== e.mrp || batch.floorPrice !== e.floorPrice) tagsChanged = true;
    changes.push(`${size}${variant.colour ? ` ${variant.colour}` : ''}: ${parts.join(', ')}`);
    batches.set(batch.id, {
      ...batch,
      qtyReceived: e.qtyReceived,
      landedCost: e.landedCost,
      mrp: e.mrp,
      floorPrice: e.floorPrice,
    });
    if (list) variants.set(variant.id, { ...variant, listPrice: list, mrp: e.mrp });
  }

  if (changes.length === 0) throw new Error('Nothing is changed');
  const correction: LotCorrection = { id, lotNo, at, staffId, reason: why, changes };
  return { correction, movements, batches: [...batches.values()], variants: [...variants.values()], tagsChanged };
}
