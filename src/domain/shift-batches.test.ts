import { describe, expect, it } from 'vitest';
import { closeShift, countCash, expectedCash } from './shift';
import { allocateFIFO } from './batches';
import { allocate, roundToRupee } from './money';

const figures = {
  openingFloat: 200_000, // ₹2,000
  cashSales: 1_543_000,
  cashRefunds: 50_000,
  cashIn: 0,
  cashOut: 30_000,
};

describe('shift close', () => {
  it('works out the cash that should be in the drawer', () => {
    expect(expectedCash(figures)).toBe(1_663_000);
  });

  it('counts notes and coins', () => {
    const notes = { 50_000: 30, 20_000: 5, 10_000: 6, 1_000: 2 };
    expect(countCash(notes, 1_000)).toBe(1_663_000);
    expect(closeShift(figures, notes, 1_000)).toEqual({
      expected: 1_663_000,
      counted: 1_663_000,
      difference: 0,
      status: 'match',
    });
  });

  it('reports a shortage as a negative difference', () => {
    const result = closeShift(figures, { 50_000: 30, 20_000: 5, 10_000: 6, 1_000: 2 }, 0);
    expect(result.difference).toBe(-1_000);
    expect(result.status).toBe('short');
  });

  it('refuses part notes', () => {
    expect(() => countCash({ 50_000: 1.5 }, 0)).toThrow();
  });
});

describe('FIFO batch allocation', () => {
  const lots = [
    { batchId: 'B2', receivedAt: '2026-11-01T10:00:00Z', available: 3 },
    { batchId: 'B1', receivedAt: '2026-10-01T10:00:00Z', available: 1 },
    { batchId: 'B0', receivedAt: '2026-09-01T10:00:00Z', available: 0 },
  ];

  it('sells the oldest batch first and spans batches when needed', () => {
    expect(allocateFIFO(lots, 2)).toEqual([
      { batchId: 'B1', qty: 1 },
      { batchId: 'B2', qty: 1 },
    ]);
  });

  it('returns null when stock is short', () => {
    expect(allocateFIFO(lots, 5)).toBeNull();
  });
});

describe('money helpers', () => {
  it('spreads an amount so the parts add up exactly', () => {
    expect(allocate(10_001, [100_000, 300_000])).toEqual([2_500, 7_501]);
    expect(allocate(100, [0, 0])).toEqual([50, 50]);
  });

  it('rounds to the nearest rupee, half up', () => {
    expect(roundToRupee(99_946)).toEqual({ rounded: 99_900, roundOff: -46 });
    expect(roundToRupee(99_950)).toEqual({ rounded: 100_000, roundOff: 50 });
  });
});
