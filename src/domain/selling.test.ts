import { describe, expect, it } from 'vitest';
import { ageing, statement } from './ageing';
import type { Voucher } from './ledger';
import { checkOffer, offerDiscount, type Offer } from './offers';
import { buildTender } from './tender';

const offer = (p: Partial<Offer>): Offer => ({
  id: 'o', name: 'Diwali', type: 'percent', percent: 10, amount: 0, buy: 2, get: 1, categories: [], minBill: 0,
  from: '2026-12-01', to: '2026-12-31', active: true, belowFloor: false, createdBy: 'st-owner', ...p,
});
const pair = (price: number, category = 'mojdi', unit = price) => ({ category, qty: 1, listPrice: price * 100, unitPrice: unit * 100 });

describe('offers', () => {
  const off = (o: Partial<Offer>, pairs = [pair(1000), pair(800), pair(600)], day = '2026-12-27') => offerDiscount(offer(o), pairs, day) / 100;
  it('works out each kind', () => {
    expect(off({})).toBe(240);
    expect(off({ type: 'buy_get' })).toBe(600); // the cheapest is free
    expect(off({ type: 'buy_get' }, [pair(1000), pair(800)])).toBe(0);
    expect(off({ type: 'second_pair', percent: 50 })).toBe(400);
    expect(off({ type: 'flat', amount: 30_000, minBill: 200_000 })).toBe(300);
    expect(off({ type: 'flat', amount: 30_000, minBill: 300_000 })).toBe(0);
  });
  it('respects dates, category and pairs already discounted', () => {
    expect(off({}, undefined, '2027-01-01')).toBe(0);
    expect(off({}, undefined, '2026-12-31')).toBe(240);
    expect(off({ categories: ['juti'] })).toBe(0);
    expect(off({}, [pair(1000, 'mojdi', 900), pair(500)])).toBe(50);
  });
  it('refuses a broken offer', () => {
    expect(checkOffer(offer({}))).toBeNull();
    expect(checkOffer(offer({ percent: 120 }))).toMatch(/percent/);
    expect(checkOffer(offer({ from: '2027-01-01' }))).toMatch(/dates/);
    expect(checkOffer(offer({ type: 'flat', amount: 500, minBill: 100 }))).toMatch(/minimum/);
  });
});

describe('payment', () => {
  const sum = (t: ReturnType<typeof buildTender>) => t.payments.reduce((a, p) => a + p.amount, 0);
  const base = { total: 100_000, part: 0, points: 0, mode: 'cash' as const };
  it('always adds up to the bill', () => {
    for (const t of [
      buildTender(base),
      buildTender({ ...base, mode: 'split', part: 30_000 }),
      buildTender({ ...base, mode: 'credit', part: 25_000, points: 50, creditNote: { no: 'R1', left: 10_000 } }),
      buildTender({ ...base, creditNote: { no: 'R1', left: 500_000 }, points: 50 }),
    ]) {
      expect(t.error).toBeUndefined();
      expect(sum(t)).toBe(100_000);
    }
  });
  it('uses the credit note first and leaves the rest of it', () => {
    expect(buildTender({ ...base, creditNote: { no: 'R1', left: 500_000 }, points: 50 }).payments).toEqual([{ mode: 'credit_note', amount: 100_000, reference: 'R1' }]);
  });
  it('asks for a sensible split', () => {
    expect(buildTender({ ...base, mode: 'split' }).error).toBeTruthy();
    expect(buildTender({ ...base, mode: 'credit', part: 100_000 }).error).toBeTruthy();
  });
});

it('ages dues with the oldest cleared first', () => {
  const v = (at: string, amount: number): Voucher => ({
    id: at, at, kind: 'sale', text: 'x', lines: [{ account: 'debtors', partyId: 'p', amount }, { account: 'sales', amount: -amount }],
  });
  const rows = statement([v('2026-12-20T00:00:00Z', 500), v('2026-08-01T00:00:00Z', 1000), v('2026-12-22T00:00:00Z', -700)], 'p');
  expect(rows.map((r) => r.balance)).toEqual([1000, 1500, 800]);
  expect(ageing(rows, new Date('2026-12-27T00:00:00Z'))).toMatchObject({ older: 300, d30: 500, oldestDays: 148 });
});
