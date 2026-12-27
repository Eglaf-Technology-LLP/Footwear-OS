import type { Design } from './types';

export const NO_BRAND = 'No brand';

export const brandsOf = (designs: readonly Pick<Design, 'brand'>[]): string[] =>
  [...new Set(designs.map((d) => d.brand?.trim() ?? '').filter(Boolean))].sort((a, b) => a.localeCompare(b));

/** What was typed, in the spelling already in use, so that "bata" and "Bata" stay one brand in reports. */
export function sameBrand(typed: string, designs: readonly Pick<Design, 'brand'>[]): string {
  const brand = typed.trim().replace(/\s+/g, ' ');
  return brandsOf(designs).find((b) => b.toLowerCase() === brand.toLowerCase()) ?? brand;
}
