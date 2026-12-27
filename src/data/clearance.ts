import type { Paise } from '../domain/money';
import { daysSince } from '../lib/util';
import { createModuleStore } from './moduleStore';
import { lineProblem, roundPrice, type PreviewRow, type PriceItem } from './priceChange';

/* Lower prices for pairs that stay too long. No React and no storage of prices here: change_prices() saves them. */

export interface ClearStep {
  /** Pairs at least this many days old. */
  days: number;
  /** Off the first price, not off a price that was already cut. */
  percent: number;
}
export const FIRST_STEPS: readonly ClearStep[] = [{ days: 90, percent: 10 }, { days: 120, percent: 20 }, { days: 180, percent: 30 }];

/** The owner's own steps, kept on this device. */
export const useClearSteps = createModuleStore<{ steps: readonly ClearStep[] }>('clearance', () => ({ steps: FIRST_STEPS }), true);

export interface ClearRow extends PreviewRow {
  step: ClearStep;
  /** The price before the first cut. */
  first: Paise;
  /** Percent off the first price that comes out after the floor. */
  off: number;
  /** The floor kept the price above what the step asks for. */
  atFloor: boolean;
  /** Pairs younger than the first step, which get the lower price too. */
  newer: number;
  sold30: number;
}
export interface Clearance {
  rows: ClearRow[];
  /** Old pairs whose price is already as low as the floor lets it go. */
  stuck: PriceItem[];
}

const usable = (steps: readonly ClearStep[]): ClearStep[] => steps.filter((s) => s.percent > 0 && s.percent < 100 && s.days > 0).sort((a, b) => a.days - b.days);

/**
 * tops: the highest price each size had in the last year. sold30: pairs sold in the last 30 days; a size
 * that sells is still shown, but the page does not tick it. stock: pairs per lot, in all places.
 */
export function clearance(
  items: readonly PriceItem[], steps: readonly ClearStep[], more: { tops: ReadonlyMap<string, Paise>; sold30: ReadonlyMap<string, number>; stock: ReadonlyMap<string, number> }, now = new Date(),
): Clearance {
  const order = usable(steps);
  const rows: ClearRow[] = [];
  const stuck: PriceItem[] = [];
  for (const item of items) {
    const step = order.filter((s) => item.days >= s.days).at(-1);
    if (!step || item.pairs <= 0) continue;
    const { variant: v } = item;
    const first = Math.max(v.listPrice, Math.min(more.tops.get(v.id) ?? 0, v.mrp));
    const wanted = roundPrice(Math.round((first * (100 - step.percent)) / 100), '9');
    const list = Math.max(wanted, item.floor);
    if (list >= v.listPrice) {
      if (wanted < v.listPrice) stuck.push(item);
      continue;
    }
    const line = { variantId: v.id, oldList: v.listPrice, oldMrp: v.mrp, oldFloor: item.floor, list, mrp: v.mrp, floor: null };
    rows.push({
      ...line, item, step, first, changed: true, problem: lineProblem(line), warning: list < item.cost ? 'Below cost' : null, off: Math.round(((first - list) * 100) / first), atFloor: list > wanted,
      newer: item.lots.filter((b) => daysSince(b.receivedAt, now) < order[0]!.days).reduce((a, b) => a + Math.max(0, more.stock.get(b.id) ?? 0), 0), sold30: Math.max(0, more.sold30.get(v.id) ?? 0),
    });
  }
  return { rows: rows.sort((a, b) => b.item.days - a.item.days || b.item.pairs * b.item.cost - a.item.pairs * a.item.cost), stuck };
}

export const stepsText = (steps: readonly ClearStep[]): string => `Old stock: ${usable(steps).map((s) => `${s.percent}% off after ${s.days} days`).join(', ')}, never below the floor`;
