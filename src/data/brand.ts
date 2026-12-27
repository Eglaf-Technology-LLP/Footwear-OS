import type { Design } from './types';

/** The brand of a design, empty when it has none. */
export type Branded = Design & { brand?: string };
export const brandOf = (d: Design | undefined): string => (d as Branded | undefined)?.brand?.trim() ?? '';

/** Brands in use, each once, whatever way it is typed. */
export function brandsOf(designs: readonly Design[]): string[] {
  const seen = new Map<string, string>();
  for (const d of designs) if (brandOf(d) && !seen.has(brandOf(d).toLowerCase())) seen.set(brandOf(d).toLowerCase(), brandOf(d));
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}
