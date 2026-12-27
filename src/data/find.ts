import type { Paise } from '../domain/money';
import { compareSizes } from '../domain/sizes';
import { isMadeToOrder } from './selectors';
import type { Bill, Design, Variant } from './types';

/* Finding goods quickly while a customer waits. No React, no storage. */

export interface Filters {
  size: string;
  colour: string;
  occasion: string;
  /** Index into PRICE_BANDS, or -1. */
  price: number;
}
export const NO_FILTERS: Filters = { size: '', colour: '', occasion: '', price: -1 };
export const isFiltered = (f: Filters): boolean => f.size !== '' || f.colour !== '' || f.occasion !== '' || f.price >= 0;

/** From (included) and up to (included), in paise. */
export const PRICE_BANDS: readonly { label: string; from: Paise; to: Paise }[] = [
  { label: 'Up to ₹500', from: 0, to: 50_000 },
  { label: '₹501 to ₹1,000', from: 50_001, to: 100_000 },
  { label: '₹1,001 to ₹2,000', from: 100_001, to: 200_000 },
  { label: '₹2,001 to ₹3,500', from: 200_001, to: 350_000 },
  { label: 'Above ₹3,500', from: 350_001, to: Number.MAX_SAFE_INTEGER },
];

/** The sizes and colours of one design that fit. With a size, only those with a pair here. */
export function fitting(design: Design, variants: readonly Variant[], f: Filters, pairs: ReadonlyMap<string, number>): Variant[] {
  if (f.occasion && design.occasion !== f.occasion) return [];
  const band = PRICE_BANDS[f.price];
  return variants.filter((v) =>
    (!f.size || (v.size === f.size && (pairs.get(v.id) ?? 0) > 0)) && (!f.colour || v.colour === f.colour) && (!band || (v.listPrice >= band.from && v.listPrice <= band.to)));
}

export interface Choices { sizes: string[]; colours: string[]; occasions: string[] }
/** Sizes with at least one pair here, and the colours and occasions of the goods in the list. */
export function choicesOf(designs: readonly Design[], variants: readonly Variant[], pairs: ReadonlyMap<string, number>, category: string): Choices {
  const mine = new Map(designs.filter((d) => category === 'all' || d.category === category).map((d) => [d.id, d]));
  const own = variants.filter((v) => mine.has(v.designId) && !isMadeToOrder(v));
  const sorted = (xs: Iterable<string>) => [...new Set(xs)].filter(Boolean).sort((a, b) => a.localeCompare(b));
  return {
    sizes: [...new Set(own.filter((v) => (pairs.get(v.id) ?? 0) > 0 && v.size !== 'Free').map((v) => v.size))].sort(compareSizes),
    colours: sorted(own.map((v) => v.colour)), occasions: sorted([...mine.values()].map((d) => d.occasion)),
  };
}

/** What sold most at this place since `since` and is still here, most pairs first. */
export function bestSellers(bills: readonly Bill[], locationId: string, variants: readonly Variant[], pairs: ReadonlyMap<string, number>, since: string, most = 10): Variant[] {
  const sold = new Map<string, number>();
  for (const b of bills) {
    if (b.status === 'cancelled' || b.channel === 'wholesale' || b.channel === 'order' || b.billedAt < since || (b.locationId ?? locationId) !== locationId) continue;
    for (const l of b.lines) sold.set(l.variantId, (sold.get(l.variantId) ?? 0) + l.qty);
  }
  return variants
    .filter((v) => sold.has(v.id) && (pairs.get(v.id) ?? 0) > 0 && !isMadeToOrder(v))
    .sort((a, b) => sold.get(b.id)! - sold.get(a.id)! || a.id.localeCompare(b.id))
    .slice(0, most);
}

/**
 * What to show beside the goods on the bill: care goods (polish, insoles) that are here, and whatever was sold
 * together with these goods at least twice. Most often sold together comes first.
 */
export function suggestFor(
  inBill: readonly string[], bills: readonly Bill[], designs: readonly Design[], variants: readonly Variant[], pairs: ReadonlyMap<string, number>, most = 2,
): Variant[] {
  if (inBill.length === 0) return [];
  const byId = new Map(variants.map((v) => [v.id, v]));
  const mine = new Set(inBill.map((id) => byId.get(id)?.designId));
  const sizes = new Set(inBill.map((id) => byId.get(id)?.size));
  const together = new Map<string, number>();
  const sold = new Map<string, number>();
  for (const b of bills) {
    if (b.status === 'cancelled') continue;
    const own = new Set(b.lines.map((l) => byId.get(l.variantId)?.designId).filter((x): x is string => Boolean(x)));
    const with_ = [...own].some((id) => mine.has(id));
    for (const id of own) {
      sold.set(id, (sold.get(id) ?? 0) + 1);
      if (with_ && !mine.has(id)) together.set(id, (together.get(id) ?? 0) + 1);
    }
  }
  const best = (d: Design) =>
    variants
      .filter((v) => v.designId === d.id && (pairs.get(v.id) ?? 0) > 0 && !isMadeToOrder(v))
      .sort((a, b) => Number(sizes.has(b.size)) - Number(sizes.has(a.size)) || pairs.get(b.id)! - pairs.get(a.id)! || a.id.localeCompare(b.id))[0];
  return designs
    .filter((d) => !mine.has(d.id) && (d.category === 'accessory' || (together.get(d.id) ?? 0) >= 2))
    .sort((a, b) => (together.get(b.id) ?? 0) - (together.get(a.id) ?? 0) || (sold.get(b.id) ?? 0) - (sold.get(a.id) ?? 0) || a.designNo.localeCompare(b.designNo))
    .map(best)
    .filter((v): v is Variant => v !== undefined)
    .slice(0, most);
}
