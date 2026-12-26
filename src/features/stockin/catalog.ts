import type { Design, ShoeStyle } from '../../data/types';
import { normaliseWord } from '../../lib/search';

/** What a new design starts with in each category. HSN is only a suggestion: it depends on material. */
export const CATEGORY_DEFAULTS: { id: ShoeStyle; label: string; prefix: string; hsn: string; taxClass: string; run: string }[] = [
  { id: 'mojdi', label: 'Mojdi', prefix: 'MJ', hsn: '6405', taxClass: 'footwear', run: 'gents' },
  { id: 'juti', label: 'Juti', prefix: 'JT', hsn: '6405', taxClass: 'footwear', run: 'ladies' },
  { id: 'kolhapuri', label: 'Kolhapuri', prefix: 'KP', hsn: '6403', taxClass: 'footwear', run: 'gents' },
  { id: 'sandal', label: 'Sandal', prefix: 'SD', hsn: '6402', taxClass: 'footwear', run: 'gents' },
  { id: 'kids', label: 'Kids', prefix: 'KD', hsn: '6405', taxClass: 'footwear', run: 'kids' },
  { id: 'accessory', label: 'Care and accessories', prefix: 'AC', hsn: '3405', taxClass: 'accessory_18', run: 'free' },
];

export const OCCASIONS = ['daily', 'festive', 'wedding'] as const;

const COLOUR_HEX: Record<string, string> = {
  black: '#1f2937', red: '#dc2626', white: '#e2e8f0', blue: '#1d4ed8', green: '#15803d', yellow: '#eab308',
  golden: '#b45309', maroon: '#7f1d1d', brown: '#78350f', tan: '#92400e', pink: '#be185d', silver: '#94a3b8',
  grey: '#6b7280', orange: '#ea580c', purple: '#7e22ce', cream: '#e7d8b8', beige: '#d6c3a1', navy: '#1e3a8a',
};

/** Colour of the stand-in drawing. Understands Hindi names (kaala, laal) like the counter search. */
export function colourHex(name: string): string {
  for (const w of name.split(/\s+/)) {
    const hex = COLOUR_HEX[normaliseWord(w)];
    if (hex) return hex;
  }
  return '#78716c';
}

/** Handmade pairs rarely come with an article number, so suggest the next free one: MJ-103. */
export function nextDesignNo(prefix: string, designs: readonly Design[]): string {
  const used = designs
    .map((d) => new RegExp(`^${prefix}-(\\d+)$`, 'i').exec(d.designNo)?.[1])
    .filter((n): n is string => Boolean(n))
    .map(Number);
  return `${prefix}-${Math.max(100, ...used) + 1}`;
}
