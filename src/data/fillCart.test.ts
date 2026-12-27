import { describe, expect, it } from 'vitest';
import { fillCart, usualSize } from './fillCart';
import type { Batch, Staff, Variant } from './types';

const variant = { id: 'v8', designId: 'd', size: '8', colour: 'Red', listPrice: 100_000, mrp: 120_000 } as Variant;
const lot = (id: string, day: string, mrp = 120_000): Batch => ({ id, variantId: 'v8', lotNo: 1, receivedAt: day, mrp, floorPrice: 60_000, landedCost: 50_000 }) as Batch;
const priya = { id: 'p', name: 'Priya', role: 'salesperson', maxDiscountPercent: 10, active: true, pin: '', color: '' } as Staff;
const fill = (qty: number, rate?: number, stock: [string, number][] = [['old', 2], ['new', 5]], batches = [lot('new', '2026-03-01'), lot('old', '2026-01-01')]) =>
  fillCart([{ variantId: 'v8', qty, ...(rate ? { rate } : {}) }], { variants: [variant], batches, available: new Map(stock), salesperson: priya });

describe('fillCart', () => {
  it('takes the oldest lot first, one line for each lot', () => {
    const { lines, missing } = fill(4);
    expect(lines.map((l) => [l.batchId, l.qty, l.unitPrice, l.state])).toEqual([['old', 2, 100_000, 'ok'], ['new', 2, 100_000, 'ok']]);
    expect(missing).toEqual([]);
  });
  it('says how many pairs are missing', () => {
    const { lines, missing } = fill(9);
    expect(lines.reduce((a, l) => a + l.qty, 0)).toBe(7);
    expect(missing).toEqual([{ variantId: 'v8', qty: 2 }]);
    expect(fill(1, undefined, [['old', 0], ['new', -1]])).toEqual({ lines: [], missing: [{ variantId: 'v8', qty: 1 }] });
  });
  it('checks an offered price by the rules of today', () => {
    expect(fill(1, 95_000).lines[0]).toMatchObject({ unitPrice: 95_000, state: 'ok' });
    expect(fill(1, 80_000).lines[0]).toMatchObject({ unitPrice: 80_000, state: 'needs_approval', approval: { reason: 'over_limit' } });
    expect(fill(1, 50_000).lines[0]).toMatchObject({ state: 'needs_approval', approval: { reason: 'below_floor', approver: 'owner' } });
  });
  it('never sells above the price of today or the MRP of the lot', () => {
    expect(fill(1, 110_000).lines[0]!.unitPrice).toBe(100_000);
    expect(fill(1, 95_000, [['old', 1]], [lot('old', '2026-01-01', 90_000)]).lines[0]).toMatchObject({ unitPrice: 90_000, state: 'ok' });
  });
});

it('knows the usual size', () => {
  const variants = [variant, { ...variant, id: 'v9', size: '9' }, { ...variant, id: 'bag', size: 'Free' }];
  expect(usualSize([{ variantId: 'v9', qty: 1 }, { variantId: 'v8', qty: 1 }, { variantId: 'v8', qty: 1 }, { variantId: 'bag', qty: 9 }], variants)).toBe('8');
  expect(usualSize([], variants)).toBeUndefined();
});
