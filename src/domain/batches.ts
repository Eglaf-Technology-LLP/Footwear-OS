/** Stock of one batch of a variant at one location. */
export interface BatchLot {
  batchId: string;
  /** ISO date-time the batch was received; older batches are sold first. */
  receivedAt: string;
  available: number;
}

export interface Allocation {
  batchId: string;
  qty: number;
}

/**
 * Picks batches oldest-first for an untagged pair picked from the photo grid.
 * Returns null when the location does not have enough pairs.
 */
export function allocateFIFO(lots: readonly BatchLot[], qty: number): Allocation[] | null {
  if (!Number.isInteger(qty) || qty <= 0) throw new Error('qty must be a positive whole number');
  const sorted = [...lots]
    .filter((l) => l.available > 0)
    .sort((a, b) => a.receivedAt.localeCompare(b.receivedAt) || a.batchId.localeCompare(b.batchId));

  const result: Allocation[] = [];
  let needed = qty;
  for (const lot of sorted) {
    if (needed === 0) break;
    const take = Math.min(lot.available, needed);
    result.push({ batchId: lot.batchId, qty: take });
    needed -= take;
  }
  return needed === 0 ? result : null;
}
