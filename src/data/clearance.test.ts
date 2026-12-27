import { expect, it } from 'vitest';
import { clearance, FIRST_STEPS, stepsText } from './clearance';
import { priceItems } from './priceChange';
import type { Batch, Design, Variant } from './types';

const now = new Date('2026-12-27T12:00:00Z');
const ago = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();
const design = { id: 'd', name: 'Mojdi', designNo: 'M-1', category: 'mojdi', searchTerms: '' } as Design;
const variant = (size: string, listPrice = 100_000): Variant => ({ id: size, designId: 'd', variantNo: Number(size), size, colour: 'Red', listPrice, mrp: 120_000 });
const lot = (size: string, days: number, floorPrice = 60_000, lotNo = 1): Batch => ({ id: `${size}-${lotNo}`, variantId: size, lotNo, receivedAt: ago(days), landedCost: 50_000, mrp: 120_000, floorPrice, qtyReceived: 5, vendor: 'V' });
const run = (variants: Variant[], batches: Batch[], more: { tops?: [string, number][]; sold30?: [string, number][] } = {}) => {
  const stock = new Map(batches.map((b) => [b.id, 2]));
  return clearance(priceItems({ designs: [design], variants, batches }, stock, now), FIRST_STEPS, { tops: new Map(more.tops), sold30: new Map(more.sold30), stock }, now);
};

it('takes more off the longer a pair stays, and nothing off a new one', () => {
  const { rows } = run([variant('6'), variant('7'), variant('8'), variant('9')], [lot('6', 89), lot('7', 90), lot('8', 130), lot('9', 400)]);
  expect(rows.map((r) => [r.variantId, r.list, r.off])).toEqual([['9', 69_900, 30], ['8', 79_900, 20], ['7', 89_900, 10]]);
  expect(rows.every((r) => r.mrp === r.oldMrp && r.floor === null && !r.problem)).toBe(true);
});

it('never goes below the floor of any lot', () => {
  const { rows, stuck } = run([variant('7'), variant('8'), variant('9', 80_000)], [lot('7', 200, 85_000), lot('8', 200, 60_000), lot('8', 5, 90_000, 2), lot('9', 200, 80_000)]);
  expect(rows.find((r) => r.variantId === '7')).toMatchObject({ list: 85_000, atFloor: true, off: 15 });
  expect(rows.find((r) => r.variantId === '8')).toMatchObject({ list: 90_000, atFloor: true, newer: 2 });
  expect(stuck.map((i) => i.variant.id)).toEqual(['9']);
});

it('counts from the first price, so a cut is not cut again', () => {
  expect(run([variant('7', 89_900)], [lot('7', 95)], { tops: [['7', 100_000]] })).toEqual({ rows: [], stuck: [] });
  expect(run([variant('7', 89_900)], [lot('7', 125)], { tops: [['7', 100_000]], sold30: [['7', 3]] }).rows[0]).toMatchObject({ first: 100_000, list: 79_900, off: 20, sold30: 3 });
});

it('says in words what was done', () => {
  expect(stepsText(FIRST_STEPS)).toBe('Old stock: 10% off after 90 days, 20% off after 120 days, 30% off after 180 days, never below the floor');
});
