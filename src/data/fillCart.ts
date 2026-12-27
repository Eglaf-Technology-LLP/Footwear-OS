import type { Paise } from '../domain/money';
import { evaluatePrice, newLine, pickBatchForVariant } from './cart';
import type { Batch, CartLine, Staff, Variant } from './types';

export interface Wanted {
  variantId: string;
  qty: number;
  /** Price offered before. Left out: the price of today. */
  rate?: Paise;
}

/**
 * Many pairs at once: from a quotation, or the last bill again. Pairs come from the oldest lots that
 * have them, at the price of today. An offered price that is lower is checked like a price typed at
 * the counter, so it may need approval. Pairs of one lot and price are one line, so one approval is enough.
 */
export function fillCart(
  wanted: readonly Wanted[],
  d: { variants: readonly Variant[]; batches: readonly Batch[]; available: ReadonlyMap<string, number>; salesperson: Staff },
): { lines: CartLine[]; missing: Wanted[] } {
  const free = new Map(d.available);
  const lines = new Map<string, CartLine>();
  const missing: Wanted[] = [];
  for (const w of wanted) {
    const variant = d.variants.find((v) => v.id === w.variantId);
    let left = w.qty;
    while (left > 0) {
      const batch = variant && pickBatchForVariant(variant.id, d.batches, free);
      if (!batch) break;
      const key = `${batch.id}|${w.rate ?? ''}`;
      const line = lines.get(key) ?? { ...newLine(batch, variant, d.salesperson.id, false), qty: 0 };
      const take = Math.min(left, free.get(batch.id) ?? 0);
      lines.set(key, { ...line, qty: line.qty + take });
      free.set(batch.id, (free.get(batch.id) ?? 0) - take);
      left -= take;
    }
    if (left > 0) missing.push({ ...w, qty: left });
  }
  return {
    lines: [...lines.entries()].map(([key, line]) => {
      const rate = Number(key.split('|')[1]) || line.listPrice;
      if (rate >= line.listPrice) return line;
      const outcome = evaluatePrice(line, rate, d.salesperson);
      return outcome.kind === 'blocked' ? line : { ...line, ...outcome.patch };
    }),
    missing,
  };
}

/** The size bought most often, the newest first when equal. */
export function usualSize(bought: readonly { variantId: string; qty: number }[], variants: readonly Variant[]): string | undefined {
  const sizes = new Map<string, number>();
  for (const b of bought) {
    const size = variants.find((v) => v.id === b.variantId)?.size;
    if (size && size !== 'Free') sizes.set(size, (sizes.get(size) ?? 0) + b.qty);
  }
  let best: string | undefined;
  for (const [size, n] of sizes) if (best === undefined || n > sizes.get(best)!) best = size;
  return best;
}
