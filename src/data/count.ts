import type { Paise } from '../domain/money';
import { uid } from '../lib/util';
import type { Batch, CountReason, StockCount, StockMovement, Variant } from './types';

/*
 * Counting the shelf. A size is counted as a whole, because untagged pairs do not show their lot;
 * scanned tags do, so those pairs are matched to their own lot. No React and no storage here.
 */

export interface CountRow {
  /** Pairs on the shelf, scanned and typed together. */
  count: number;
  /** How many of them were scanned, by lot. */
  scans: Record<string, number>;
  /** System stock when this size was first counted. If it has moved since, the size is counted again. */
  expected: number;
}
export type CountRows = Record<string, CountRow>;

export interface Lot {
  batchId: string;
  lotNo: number;
  receivedAt: string;
  stock: number;
}

/**
 * Pairs each lot should hold after the count. Scanned pairs stay in their own lot. The others go to
 * the newest lots first, because untagged sales take the oldest lot, so a missing pair is most
 * likely an old one. Pairs beyond the system stock go to the newest lot.
 */
export function lotTargets(lots: readonly Lot[], count: number, scans: Record<string, number>): Map<string, number> {
  const newestFirst = [...lots].sort((a, b) => b.receivedAt.localeCompare(a.receivedAt) || b.lotNo - a.lotNo);
  const target = new Map(newestFirst.map((l) => [l.batchId, scans[l.batchId] ?? 0]));
  let left = count - [...target.values()].reduce((a, n) => a + n, 0);
  for (const l of newestFirst) {
    const have = target.get(l.batchId) ?? 0;
    const take = Math.min(left, Math.max(0, l.stock - have));
    target.set(l.batchId, have + take);
    left -= take;
  }
  const newest = newestFirst[0];
  if (newest && left > 0) target.set(newest.batchId, (target.get(newest.batchId) ?? 0) + left);
  return target;
}

export interface ReviewLine {
  variantId: string;
  expected: number;
  counted: number;
  diff: number;
  /** The system stock moved after this size was counted (a sale, a return): count it again. */
  stale: boolean;
  moves: { batchId: string; qty: number }[];
  /** The difference at landed cost; negative is a loss. */
  value: Paise;
}

export function stockByVariant(batches: readonly Batch[], stock: Map<string, number>): Map<string, number> {
  const map = new Map<string, number>();
  for (const b of batches) map.set(b.variantId, (map.get(b.variantId) ?? 0) + (stock.get(b.id) ?? 0));
  return map;
}

export function reviewCount(rows: CountRows, batches: readonly Batch[], stock: Map<string, number>): ReviewLine[] {
  return Object.entries(rows).map(([variantId, row]) => {
    const own = batches.filter((b) => b.variantId === variantId);
    const lots = own.map((b) => ({ batchId: b.id, lotNo: b.lotNo, receivedAt: b.receivedAt, stock: stock.get(b.id) ?? 0 }));
    const now = lots.reduce((a, l) => a + l.stock, 0);
    const target = lotTargets(lots, row.count, row.scans);
    const moves = lots
      .map((l) => ({ batchId: l.batchId, qty: (target.get(l.batchId) ?? 0) - l.stock }))
      .filter((m) => m.qty !== 0);
    return {
      variantId,
      expected: now,
      counted: row.count,
      diff: row.count - now,
      stale: now !== row.expected,
      moves,
      value: moves.reduce((a, m) => a + m.qty * (own.find((b) => b.id === m.batchId)?.landedCost ?? 0), 0),
    };
  });
}

export const defaultReason = (diff: number): CountReason => (diff < 0 ? 'not_found' : 'found');

export interface CountInput {
  rows: CountRows;
  reasons: Record<string, CountReason>;
  note: string;
  countedBy: string[];
}

/** The saved count and the movements that bring the system to what is on the shelf. */
export function planCount(
  input: CountInput,
  data: { variants: readonly Variant[]; batches: readonly Batch[]; stock: Map<string, number> },
  staffId: string,
  now = new Date(),
): { count: StockCount; movements: StockMovement[] } {
  const review = reviewCount(input.rows, data.batches, data.stock);
  if (review.length === 0) throw new Error('Nothing is counted yet');
  const stale = review.filter((l) => l.stale).length;
  if (stale > 0) throw new Error(`${stale} size(s) were sold or returned after counting. Count them again.`);

  const id = uid();
  const at = now.toISOString();
  const movements: StockMovement[] = [];
  const lines = review.map((l) => {
    if (l.moves.length > 0 && !data.variants.some((v) => v.id === l.variantId)) throw new Error('A counted size no longer exists');
    const reason = input.reasons[l.variantId] ?? defaultReason(l.diff);
    if (l.diff > 0 && (reason === 'damaged' || reason === 'not_found')) throw new Error('Extra pairs cannot be damaged or missing');
    if (l.diff < 0 && reason === 'found') throw new Error('Missing pairs cannot be "found extra"');
    for (const m of l.moves) {
      movements.push({
        id: uid(),
        batchId: m.batchId,
        qty: m.qty,
        reason: reason === 'damaged' && m.qty < 0 ? 'damage' : 'adjustment',
        refId: id,
        at,
      });
    }
    return {
      variantId: l.variantId,
      expected: l.expected,
      counted: l.counted,
      value: l.value,
      ...(l.diff !== 0 ? { reason } : {}),
    };
  });
  const count: StockCount = { id, at, countedBy: input.countedBy, approvedBy: staffId, lines };
  if (input.note.trim()) count.note = input.note.trim();
  return { count, movements };
}
