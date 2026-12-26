import { describe, expect, it } from 'vitest';
import { DEMO_SETTINGS, DEMO_STAFF, buildDemoData } from './demo';
import {
  availableByBatch,
  buildLookups,
  computeCart,
  evaluateBillDiscount,
  evaluatePrice,
  findByTag,
  newLine,
  pickBatchForVariant,
} from './cart';
import { cartQtyByBatch, stockByBatch } from './selectors';
import { makeTagCode } from '../domain/tagCode';
import { parseQuery, matchesWords, searchText } from '../lib/search';

const data = buildDemoData();
const lookups = buildLookups({ ...data, staff: DEMO_STAFF });
const staff = (id: string) => DEMO_STAFF.find((s) => s.id === id)!;
const priya = staff('st-priya');
const manager = staff('st-manager');
const owner = staff('st-owner');

const wedding8 = data.variants.find((v) => v.id === 'v-WM-101-8')!;

describe('picking a pair', () => {
  it('sells the oldest lot first for an untagged pair', () => {
    const available = availableByBatch(stockByBatch(data.movements), new Map());
    expect(pickBatchForVariant(wedding8.id, data.batches, available)?.lotNo).toBe(1);
  });

  it('moves to the next lot once the older one is in the cart', () => {
    const stock = stockByBatch(data.movements);
    const first = data.batches.find((b) => b.id === 'b-WM-101-8-L1')!;
    const cart = [newLine(first, wedding8, priya.id, false), newLine(first, wedding8, priya.id, false)];
    const available = availableByBatch(stock, cartQtyByBatch(cart));
    expect(pickBatchForVariant(wedding8.id, data.batches, available)?.lotNo).toBe(4);
  });

  it('finds the exact batch from a scanned tag', () => {
    const found = findByTag(makeTagCode(wedding8.variantNo, 4), data.variants, data.batches);
    expect(found?.batch.id).toBe('b-WM-101-8-L4');
    expect(findByTag('123', data.variants, data.batches)).toBeNull();
  });
});

describe('setting a price at the counter', () => {
  const lot1 = data.batches.find((b) => b.id === 'b-WM-101-8-L1')!;
  const line = newLine(lot1, wedding8, priya.id, false); // list ₹3,200, floor ₹2,600

  it('accepts a discount within the salesperson limit', () => {
    expect(evaluatePrice(line, 300_000, priya).kind).toBe('set');
  });

  it('asks a manager above the salesperson limit', () => {
    const outcome = evaluatePrice(line, 280_000, priya);
    expect(outcome).toMatchObject({ kind: 'needs_approval', approval: { approver: 'manager', reason: 'over_limit' } });
  });

  it('asks the owner when a manager sells above their own limit', () => {
    expect(evaluatePrice({ ...line, salespersonId: manager.id }, 260_000, manager)).toMatchObject({
      kind: 'needs_approval',
      approval: { approver: 'owner', reason: 'over_limit' },
    });
  });

  it('keeps below-floor prices for the owner, even when the owner is selling', () => {
    expect(evaluatePrice(line, 250_000, priya)).toMatchObject({
      kind: 'needs_approval',
      approval: { approver: 'owner', reason: 'below_floor' },
    });
    expect(evaluatePrice({ ...line, salespersonId: owner.id }, 250_000, owner).kind).toBe('needs_approval');
  });

  it('blocks a price above MRP', () => {
    expect(evaluatePrice(line, 330_000, owner).kind).toBe('blocked');
  });
});

describe('bill discount', () => {
  const lot1 = data.batches.find((b) => b.id === 'b-WM-101-8-L1')!;
  const lines = [newLine(lot1, wedding8, priya.id, false)];

  it('is fine within the limit and needs the owner when it breaks the floor', () => {
    expect(evaluateBillDiscount(lines, lookups, DEMO_SETTINGS, 20_000, priya).kind).toBe('ok');
    expect(evaluateBillDiscount(lines, lookups, DEMO_SETTINGS, 70_000, priya)).toMatchObject({
      kind: 'needs_approval',
      reason: 'below_floor',
      approver: 'owner',
    });
  });

  it('switches the pair to 5% GST when the discount takes it to ₹2,625 or less', () => {
    expect(computeCart(lines, lookups, DEMO_SETTINGS, 0).lines[0]?.rate).toBe(18);
    expect(computeCart(lines, lookups, DEMO_SETTINGS, 57_500).lines[0]?.rate).toBe(5);
  });
});

describe('Hinglish search', () => {
  it('maps Hindi colour words and spellings and pulls out the size', () => {
    const q = parseQuery('Mojari kaali 8');
    expect(q).toEqual({ words: ['mojdi', 'black'], size: '8' });
    expect(matchesWords(parseQuery('jutti gulabi'), searchText(['Punjabi juti, mirror work', 'Pink']))).toBe(true);
    expect(matchesWords(parseQuery('12c'), searchText(['x']))).toBe(true);
  });
});
