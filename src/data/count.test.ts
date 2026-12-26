import { describe, expect, it } from 'vitest';
import { lotTargets, planCount, reviewCount, type CountRows } from './count';
import { buildDemoData } from './demo';
import { planLotCorrection, type LotEdit } from './lotCorrection';
import { stockByBatch } from './selectors';

const data = buildDemoData();
const stock = stockByBatch(data.movements);
const V8 = 'v-WM-101-8';
const L1 = 'b-WM-101-8-L1'; // 2 pairs, ₹1,800, older
const L4 = 'b-WM-101-8-L4'; // 2 pairs, ₹1,950, newer
const row = (count: number, scans: Record<string, number> = {}, expected = 4): CountRows => ({ [V8]: { count, scans, expected } });
const save = (rows: CountRows, reasons = {}) =>
  planCount({ rows, reasons, note: '', countedBy: ['st-priya'] }, { ...data, stock }, 'st-owner');

describe('matching a count to lots', () => {
  const lots = [
    { batchId: 'old', lotNo: 1, receivedAt: '2026-10-01', stock: 2 },
    { batchId: 'new', lotNo: 4, receivedAt: '2026-12-01', stock: 2 },
  ];
  const at = (count: number, scans = {}) => {
    const t = lotTargets(lots, count, scans);
    return [t.get('old'), t.get('new')];
  };
  it('takes a missing untagged pair from the oldest lot', () => {
    expect(at(4)).toEqual([2, 2]);
    expect(at(3)).toEqual([1, 2]);
    expect(at(0)).toEqual([0, 0]);
  });
  it('trusts scanned tags over that guess', () => {
    expect(at(3, { old: 2 })).toEqual([2, 1]);
    expect(at(4, { old: 3 })).toEqual([3, 1]);
  });
  it('puts extra pairs in the newest lot', () => expect(at(6)).toEqual([2, 4]));
  it('brings negative stock up to what is on the shelf', () => {
    expect(lotTargets([{ ...lots[0]!, stock: -1 }], 0, {}).get('old')).toBe(0);
  });
  it('always adds up to the count', () => {
    for (let c = 0; c < 9; c++) {
      for (let o = 0; o <= c; o++) expect(at(c, { old: o }).reduce((a, n) => a! + n!, 0)).toBe(c);
    }
  });
});

describe('saving a count', () => {
  it('leaves the system equal to the shelf and values the loss at cost', () => {
    const { count, movements } = save(row(3));
    expect(movements).toMatchObject([{ batchId: L1, qty: -1, reason: 'adjustment', refId: count.id }]);
    expect(count.lines).toEqual([{ variantId: V8, expected: 4, counted: 3, value: -180_000, reason: 'not_found' }]);
    const after = stockByBatch([...data.movements, ...movements]);
    expect(reviewCount(row(3, {}, 3), data.batches, after)[0]).toMatchObject({ diff: 0, moves: [] });
  });
  it('makes no movement when the count matches', () => expect(save(row(4)).movements).toEqual([]));
  it('moves pairs between lots when the tags say so', () => {
    expect(save(row(4, { [L1]: 3 })).movements.map((m) => [m.batchId, m.qty])).toEqual([[L1, 1], [L4, -1]]);
  });
  it('records damage, and refuses a reason that does not fit', () => {
    expect(save(row(3), { [V8]: 'damaged' }).movements[0]!.reason).toBe('damage');
    expect(() => save(row(5), { [V8]: 'damaged' })).toThrow(/Extra pairs/);
    expect(() => save(row(3), { [V8]: 'found' })).toThrow(/Missing pairs/);
  });
  it('refuses a size that was sold after it was counted', () => {
    expect(() => save(row(4, {}, 5))).toThrow(/Count them again/);
    expect(() => save({})).toThrow(/Nothing is counted/);
  });
});

describe('correcting a lot', () => {
  const edit = (patch: Partial<LotEdit> = {}): LotEdit => ({
    batchId: L4, qtyReceived: 2, landedCost: 195_000, mrp: 320_000, floorPrice: 275_000, listPrice: 320_000, ...patch,
  });
  const fix = (e: LotEdit, lotNo = 4, reason = 'Typed wrong') => planLotCorrection(lotNo, [e], reason, data, 'st-owner');

  it('changes pairs by a movement and keeps the old values', () => {
    const p = fix(edit({ qtyReceived: 5, landedCost: 190_000 }));
    expect(p.movements).toMatchObject([{ batchId: L4, qty: 3, reason: 'adjustment' }]);
    expect(p.batches.find((b) => b.id === L4)).toMatchObject({ qtyReceived: 5, landedCost: 190_000 });
    expect(p.correction.changes[0]).toMatch(/pairs 2 → 5, cost ₹1,950\.00 → ₹1,900\.00/);
    expect(p.tagsChanged).toBe(false);
  });
  it('corrects the MRP and selling price, and says the tags are wrong', () => {
    const p = fix(edit({ mrp: 350_000, listPrice: 340_000 }));
    expect(p.variants.find((v) => v.id === V8)).toMatchObject({ mrp: 350_000, listPrice: 340_000 });
    expect(p.tagsChanged).toBe(true);
  });
  it('never lets an older lot change today’s selling price', () => {
    const p = fix(edit({ batchId: L1, landedCost: 170_000, floorPrice: 260_000, listPrice: 100 }), 1);
    expect(p.variants.find((v) => v.id === V8)!.listPrice).toBe(320_000);
  });
  it('refuses impossible corrections', () => {
    expect(() => fix(edit())).toThrow(/Nothing is changed/);
    expect(() => fix(edit({ landedCost: 1 }), 4, ' ')).toThrow(/reason/);
    expect(() => fix(edit({ landedCost: 1 }), 3)).toThrow(/open it again/);
    expect(() => fix(edit({ floorPrice: 330_000 }))).toThrow(/above the MRP/);
    expect(() => fix(edit({ listPrice: 330_000 }))).toThrow(/selling price is above/);
    const sold = [...data.movements, { id: 's', batchId: L4, qty: -2, reason: 'sale' as const, at: '2026-12-27' }];
    expect(() => planLotCorrection(4, [edit({ qtyReceived: 1 })], 'Typed wrong', { ...data, movements: sold }, 'st-owner')).toThrow(/only 0 left/);
  });
});
