import { rupees, type Paise } from '../domain/money';
import { compareSizes } from '../domain/sizes';
import { daysSince, nowIso, uid } from '../lib/util';
import { brandOf } from './brand';
import { variantLabel } from './lots';
import { createModuleStore } from './moduleStore';
import { isMadeToOrder } from './selectors';
import { useData } from './store';
import type { Batch, Design, Variant } from './types';

/* Changing the selling price of many sizes at once. The same rules as change_prices() in the database. */

/** One size with what decides its price. */
export interface PriceItem {
  variant: Variant;
  design: Design;
  /** Lots the change reaches: those that still have pairs, and the newest. */
  lots: Batch[];
  /** Pairs in all places and on the way. */
  pairs: number;
  /** Age of the oldest pair, in days; 0 when there is none. */
  days: number;
  /** The highest and lowest floor of its lots. */
  floor: Paise;
  lowFloor: Paise;
  /** The highest cost of its lots. */
  cost: Paise;
}

/** stock: pairs per lot in the whole business, those on the way too. */
export function priceItems(d: { designs: readonly Design[]; variants: readonly Variant[]; batches: readonly Batch[] }, stock: ReadonlyMap<string, number>, now = new Date()): PriceItem[] {
  const lots = new Map<string, Batch[]>();
  for (const b of d.batches) lots.set(b.variantId, [...(lots.get(b.variantId) ?? []), b]);
  const designs = new Map(d.designs.map((x) => [x.id, x]));
  return d.variants
    .flatMap((variant): PriceItem[] => {
      const design = designs.get(variant.designId);
      const all = lots.get(variant.id) ?? [];
      if (!design || isMadeToOrder(variant) || all.length === 0) return [];
      const newest = Math.max(...all.map((b) => b.lotNo));
      const here = all.filter((b) => (stock.get(b.id) ?? 0) > 0);
      const own = all.filter((b) => (stock.get(b.id) ?? 0) > 0 || b.lotNo === newest);
      const floors = own.map((b) => b.floorPrice);
      return [{
        variant, design, lots: own, pairs: here.reduce((a, b) => a + stock.get(b.id)!, 0), days: Math.max(0, ...here.map((b) => daysSince(b.receivedAt, now))),
        floor: Math.max(...floors), lowFloor: Math.min(...floors), cost: Math.max(...own.map((b) => b.landedCost)),
      }];
    })
    .sort((a, b) => a.design.name.localeCompare(b.design.name) || a.variant.colour.localeCompare(b.variant.colour) || compareSizes(a.variant.size, b.variant.size));
}

export interface PriceFilter {
  category: string;
  brand: string;
  vendor: string;
  lotNo: string;
  /** Has pairs at least this many days old. */
  days: string;
  search: string;
  inStock: boolean;
}
export const NO_FILTER: PriceFilter = { category: '', brand: '', vendor: '', lotNo: '', days: '', search: '', inStock: true };

export function matchesFilter(i: PriceItem, f: PriceFilter): boolean {
  if (f.category && i.design.category !== f.category) return false;
  if (f.brand && brandOf(i.design).toLowerCase() !== f.brand.toLowerCase()) return false;
  if (f.inStock && i.pairs <= 0) return false;
  if (f.vendor && !i.lots.some((b) => b.vendor === f.vendor)) return false;
  if (f.lotNo && !i.lots.some((b) => String(b.lotNo) === f.lotNo)) return false;
  if (f.days && i.days < Number(f.days)) return false;
  const text = `${i.design.name} ${i.design.designNo} ${i.design.category} ${i.design.searchTerms} ${brandOf(i.design)} ${i.variant.colour} size ${i.variant.size}`.toLowerCase();
  return f.search.toLowerCase().split(/\s+/).filter(Boolean).every((w) => text.includes(w));
}

export type Rounding = '1' | '9' | '10' | '50' | '99' | '100';
export const ROUNDINGS: Record<Rounding, string> = {
  1: 'Whole rupee', 9: 'Ending in 9 (499, 509)', 10: 'Next to 10', 50: 'Next to 50', 99: 'Ending in 99 (499, 599)', 100: 'Next to 100',
};

/** The nearest price of this kind, half up, and never 0. */
export function roundPrice(price: Paise, to: Rounding): Paise {
  const [step, end] = to === '9' ? [1000, 900] : to === '99' ? [10_000, 9900] : [Number(to) * 100, 0];
  const n = Math.floor((price - end + step / 2) / step) * step + end;
  return n > 0 ? n : end || step;
}

export interface PriceRule {
  how: 'set' | 'up' | 'down';
  unit: 'percent' | 'rupees';
  /** Percent with up to 2 decimals, or rupees, as typed. */
  amount: string;
  round: Rounding;
  /**
   * What happens to MRP and floor. keep: they stay. fit: the MRP goes up to the new price, or the floor down to
   * it, only where it is in the way. same: changed by the same rule.
   */
  mrp: 'keep' | 'fit' | 'same';
  floor: 'keep' | 'fit' | 'same';
}
export const FIRST_RULE: PriceRule = { how: 'up', unit: 'percent', amount: '', round: '1', mrp: 'keep', floor: 'keep' };

/** Null when the amount is not valid. */
export function ruleAmount(r: PriceRule): number | null {
  const t = r.amount.replace(/[,\s₹%]/g, '');
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(t)) return null;
  const n = rupees(Number(t)); // for a percent: hundredths of a percent
  if (n === 0) return null;
  return r.how !== 'set' && r.unit === 'percent' && r.how === 'down' && n >= 10_000 ? null : n;
}

export function applyRule(price: Paise, r: PriceRule): Paise {
  const n = ruleAmount(r);
  if (n === null) return price;
  if (r.how === 'set') return n;
  const sign = r.how === 'up' ? 1 : -1;
  const raw = r.unit === 'percent' ? Math.round((price * (10_000 + sign * n)) / 10_000) : price + sign * n;
  return roundPrice(Math.max(0, raw), r.round);
}

export interface PriceLine {
  variantId: string;
  oldList: Paise;
  oldMrp: Paise;
  oldFloor: Paise;
  list: Paise;
  mrp: Paise;
  /** Null: the floor of each lot stays. */
  floor: Paise | null;
}
export interface PreviewRow extends PriceLine {
  item: PriceItem;
  problem: string | null;
  warning: string | null;
  changed: boolean;
}

export function previewPrices(items: readonly PriceItem[], r: PriceRule): PreviewRow[] {
  return items.map((item) => {
    const { variant: v } = item;
    const list = applyRule(v.listPrice, r);
    const mrp = r.mrp === 'same' && r.how !== 'set' ? applyRule(v.mrp, r) : r.mrp !== 'keep' ? Math.max(v.mrp, list) : v.mrp;
    const floor = r.floor === 'same' && r.how !== 'set' ? applyRule(item.floor, r) : r.floor !== 'keep' && item.floor > list ? list : null;
    const row: PriceLine = { variantId: v.id, oldList: v.listPrice, oldMrp: v.mrp, oldFloor: item.floor, list, mrp, floor };
    const oldMrpLots = item.lots.filter((b) => b.mrp < list && mrp === v.mrp);
    return {
      ...row, item,
      problem: lineProblem(row),
      warning: list < item.cost ? 'Below cost' : oldMrpLots.length > 0 ? `Lot ${oldMrpLots.map((b) => b.lotNo).join(', ')} still sells at its own lower MRP` : null,
      changed: list !== v.listPrice || mrp !== v.mrp || (floor !== null && (floor !== item.floor || floor !== item.lowFloor)),
    };
  });
}

function lineProblem(l: PriceLine): string | null {
  if (l.list <= 0) return 'The price would be 0';
  if (l.list > l.mrp) return 'Above the MRP';
  return (l.floor ?? l.oldFloor) > l.list ? 'Below the floor price' : null;
}

/** A new MRP or a higher floor must wait until the counters are closed; see change_prices(). */
export const needsClosedShifts = (rows: readonly PreviewRow[]): boolean => rows.some((r) => r.mrp !== r.oldMrp || (r.floor !== null && r.floor > r.item.lowFloor));

/** Tags show the MRP and the floor in code, not the selling price. */
export const tagsWrong = (rows: readonly PreviewRow[]): string[] =>
  rows.filter((r) => r.mrp !== r.oldMrp || (r.floor !== null && (r.floor !== r.oldFloor || r.floor !== r.item.lowFloor))).flatMap((r) => r.item.lots.map((b) => b.id));

export function ruleText(r: PriceRule): string {
  const n = r.amount.trim();
  const what = r.how === 'set' ? `Set to ₹${n}` : `${r.how === 'up' ? 'Raise' : 'Lower'} by ${r.unit === 'percent' ? `${n}%` : `₹${n}`}, ${ROUNDINGS[r.round].toLowerCase()}`;
  return `${what}${r.mrp === 'keep' ? '' : r.mrp === 'fit' ? ', MRP raised where needed' : ', MRP too'}${r.floor === 'keep' ? '' : r.floor === 'fit' ? ', floor lowered where needed' : ', floor too'}`;
}

export interface PriceChange {
  id: string;
  at: string;
  staffId: string;
  note: string;
  lines: { variantId: string; list: [Paise, Paise]; mrp: [Paise, Paise]; floor: [Paise, Paise] }[];
}
export const usePriceChanges = createModuleStore<{ list: PriceChange[] }>('price-changes', () => ({ list: [] }));

/** The demo. rows: only those that change. */
export function changePricesHere(rows: readonly PreviewRow[], note: string, staffId: string): number {
  const d = useData.getState();
  if (d.staff.find((s) => s.id === staffId && !s.inactive)?.role !== 'owner') throw new Error('Only the owner can change prices');
  if (rows.length === 0) throw new Error('Nothing is changed');
  const byVariant = new Map(rows.map((r) => [r.variantId, r]));
  for (const r of rows) {
    const v = d.variants.find((x) => x.id === r.variantId);
    const name = variantLabel(r.variantId, d.designs, d.variants);
    if (!v || v.listPrice !== r.oldList || v.mrp !== r.oldMrp) throw new Error(`${name}: the price was changed meanwhile. Look at the list again.`);
    const problem = lineProblem(r);
    if (problem) throw new Error(`${name}: ${problem.toLowerCase()}`);
  }
  if (needsClosedShifts(rows) && d.shifts.some((s) => !s.closedAt)) throw new Error('Close the shift on every counter first. A bill made just before a new MRP or a higher floor price would be refused.');
  const lots = new Map(rows.flatMap((r) => r.item.lots.map((b) => [b.id, r] as const)));
  useData.setState({
    variants: d.variants.map((v) => {
      const r = byVariant.get(v.id);
      return r ? { ...v, listPrice: r.list, mrp: r.mrp } : v;
    }),
    batches: d.batches.map((b) => {
      const r = lots.get(b.id);
      if (!r) return b;
      const mrp = r.mrp !== r.oldMrp ? r.mrp : b.mrp;
      return { ...b, mrp, floorPrice: Math.min(r.floor ?? b.floorPrice, mrp) };
    }),
  });
  usePriceChanges.setState((s) => ({
    list: [{ id: uid(), at: nowIso(), staffId, note, lines: rows.map((r) => ({ variantId: r.variantId, list: [r.oldList, r.list], mrp: [r.oldMrp, r.mrp], floor: [r.oldFloor, r.floor ?? r.oldFloor] })) } as PriceChange, ...s.list].slice(0, 20),
  }));
  d.log('module', `Prices of ${rows.length} sizes: ${note}`, staffId);
  return rows.length;
}
