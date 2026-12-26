import { beforeEach, describe, expect, it } from 'vitest';
import { resetModuleStores } from './moduleStore';
import { brokenSizes, buyLines, buyText, DEFAULT_RULES, oldStock, onOrder, salesSpeed, suggest, suggestAll } from './reorder';
import { useReorder } from './reorderStore';
import { stockByBatch } from './selectors';
import { useData } from './store';
import { sumByVariant } from './lots';
import type { Bill, SalesReturn } from './types';

const d = () => useData.getState();
const now = new Date('2026-12-27T12:00:00Z');
const ago = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();
const bill = (id: string, days: number, qty: number, extra: Partial<Bill> = {}) =>
  ({ id, status: 'paid', billedAt: ago(days), lines: [{ variantId: 'v', qty }], ...extra }) as unknown as Bill;
const base = { variantId: 'v', min: 0, inStock: 0, onWay: 0, ordered: 0, promised: 0, daysHere: 200 };

beforeEach(() => {
  d().resetDemo();
  resetModuleStores();
});

describe('sales speed', () => {
  it('leaves out cancelled, wholesale and returned pairs', () => {
    const bills = [bill('a', 5, 4), bill('b', 60, 3), bill('c', 100, 9), bill('d', 1, 9, { status: 'cancelled' }), bill('e', 2, 50, { channel: 'wholesale' })];
    const returns = [{ billId: 'a', lines: [{ variantId: 'v', qty: 1 }] }] as unknown as SalesReturn[];
    expect(salesSpeed(bills, returns, false, now).get('v')).toEqual({ sold30: 3, sold90: 6, lastSold: ago(2) });
    expect(salesSpeed(bills, returns, true, now).get('v')?.sold30).toBe(53);
  });
});

describe('suggestion', () => {
  it('uses the faster speed, the minimum, promises and what is coming', () => {
    const s = suggest({ ...base, speed: { sold30: 6, sold90: 12 }, min: 2, inStock: 1, onWay: 1, ordered: 1, promised: 4 }, DEFAULT_RULES);
    expect(s.suggested).toBe(7);
    expect(s.how).toBe('Sold 6 in 30 days, so 30 days need 6. Minimum 2. Keep 6. Promised to retailers 4. In stock 1, between our places 1, already ordered 1. Buy 6 + 4 − 3 = 7.');
    expect(suggest({ ...base, speed: { sold30: 0, sold90: 10 } }, DEFAULT_RULES).suggested).toBe(4); // 3.33 rounds up
    expect(suggest({ ...base, min: 2, inStock: 5 }, DEFAULT_RULES)).toMatchObject({ suggested: 0 });
  });
  it('does not call a new size slow, or one sale on day one very fast', () => {
    expect(suggest({ ...base, speed: { sold30: 5, sold90: 5 }, daysHere: 10 }, DEFAULT_RULES).suggested).toBe(15);
    expect(suggest({ ...base, speed: { sold30: 1, sold90: 1 }, daysHere: 0 }, DEFAULT_RULES).suggested).toBe(5);
  });
});

it('counts an order as coming until the delivery', () => {
  const v = 'v-SD-501-8';
  const r = () => useReorder.getState();
  expect(() => r().placeOrder('X', [{ variantId: v, qty: 5, vendor: 'X' }], 'st-priya')).toThrow(/owner or a manager/);
  r().placeOrder('City Distributors', [{ variantId: v, qty: 5, vendor: 'City Distributors' }], 'st-owner');
  const lot = (qtyReceived: number, receivedAt: string) => ({ ...d().batches.find((b) => b.variantId === v)!, id: 'n', qtyReceived, receivedAt });
  expect(onOrder(r().placed, d().batches).get(v)).toBe(5);
  expect(onOrder(r().placed, [...d().batches, lot(3, '2099-01-01T00:00:00Z')]).get(v)).toBe(2);
  r().closePlaced(r().placed[0]!.id, 'st-manager');
  expect(onOrder(r().placed, d().batches).size).toBe(0);
});

it('finds broken sizes and old stock, and writes the list', () => {
  const stock = stockByBatch(d().movements);
  stock.set('b-SD-501-8-L7', 0);
  const broken = brokenSizes(d().designs, d().variants, sumByVariant(d().batches, stock));
  expect(broken.map((b) => [b.design.designNo, b.missing.map((v) => v.size), b.left])).toEqual([['SD-501', ['8'], 16]]);

  const old = oldStock(d(), stock, 90, 180, now);
  expect(old.map((o) => o.design.designNo).sort()).toEqual(['KP-401', 'RM-201']);
  expect(old.find((o) => o.design.designNo === 'KP-401')).toMatchObject({ pairs: 15, money: 15 * 52_000 });
  expect(oldStock(d(), stock, 180, Infinity, now)).toEqual([]);

  const all = suggestAll(d(), { stock, onWay: new Map(), ordered: new Map(), promised: new Map(), min: { 'v-SD-501-8': 3 } }, DEFAULT_RULES, now);
  const lines = buyLines(all, { 'v-SD-501-9': 2 }, d().batches);
  expect(lines).toEqual([{ variantId: 'v-SD-501-8', qty: 3, vendor: 'City Distributors' }, { variantId: 'v-SD-501-9', qty: 2, vendor: 'City Distributors' }]);
  expect(buyText(lines, d().designs, d().variants, 'Shop')).toContain('SD-501 Daily wear sandal, Black\n  8×3, 9×2 = 5');
});
