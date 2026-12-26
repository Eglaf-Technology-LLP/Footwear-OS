import { beforeEach, describe, expect, it } from 'vitest';
import { accountTotals, partyBalance } from '../domain/ledger';
import { statement } from '../domain/ageing';
import { daysLate, formatQty, jobProgress, karigarStats, materialPools, parseQty, takeValue, type PairPrices } from './karigar';
import { addUsualMaterials, buyMaterial, closeJob, correctMaterial, giveAdvance, giveJob, issueMaterial, karigarMoney, partyBooks, receiveJob, settleKarigar, useKarigar } from './karigarStore';
import { books, sideBalance } from './moneyRules';
import { resetModuleStores } from './moduleStore';
import { localDay } from './purchase';
import { stockByBatch } from './selectors';
import { useData } from './store';

const K = 'vn-1'; // Karigar Salim
const s = () => useData.getState();
const k = () => useKarigar.getState();
const mat = (name: string) => k().materials.find((m) => m.name === name)!.id;
const today = localDay();
const prices: PairPrices = { list: 320_000, mrp: 320_000, floor: 260_000 };

/** Every voucher balances, books' stock = pairs × cost, books' material = what the module says. */
function allRight() {
  const all = books();
  for (const v of all) expect(v.lines.reduce((a, l) => a + l.amount, 0), v.text).toBe(0);
  const stock = stockByBatch(s().movements);
  expect(accountTotals(all).get('stock')).toBe(s().batches.reduce((a, b) => a + (stock.get(b.id) ?? 0) * b.landedCost, 0));
  expect(sideBalance(all, 'karigar_advance')).toBe(k().moves.reduce((a, m) => a + m.value, 0));
}

const buy = (staffId = 'st-owner') =>
  buyMaterial({ lines: [{ materialId: mat('Leather'), qty: 100_000, cost: 1_000_001 }, { materialId: mat('Sole'), qty: 20_000, cost: 200_000 }], payment: 'old', gst: 0, staffId });
const job = (advance = 0) =>
  giveJob({
    karigarId: K, dueOn: today, advance, pay: { how: 'upi' }, staffId: 'st-manager',
    lines: ['8', '9'].map((size) => ({ designId: 'd-WM-101', colour: 'Maroon', size, qty: 5, rate: 50_000 })),
    material: [{ materialId: mat('Leather'), qty: 30_000 }, { materialId: mat('Sole'), qty: 10_000 }],
  });

beforeEach(() => {
  s().resetDemo();
  resetModuleStores();
  s().openShift('st-priya', 1_000_000);
  addUsualMaterials('st-owner');
  expect(k().moves).toEqual([]);
});

describe('material', () => {
  it('reads quantities without floating point and never strands value', () => {
    expect(parseQty('2.5')).toBe(2500);
    expect(parseQty('1.2345')).toBeNull();
    expect(parseQty('-1')).toBeNull();
    expect(formatQty(2500)).toBe('2.5');
    const pool = { qty: 3000, value: 100 };
    expect(takeValue(pool, 1000, 'x')).toBe(33);
    expect(takeValue({ qty: 2000, value: 67 }, 2000, 'x')).toBe(67);
    expect(() => takeValue(pool, 3001, 'x')).toThrow(/only 3 available/);
  });

  it('is an asset when bought, on credit, for cash or with GST', () => {
    const line = [{ materialId: mat('Thread'), qty: 4_000, cost: 40_000 }];
    buyMaterial({ lines: line, payment: 'later', vendorId: 'vn-2', gst: 2_000, staffId: 'st-owner' });
    expect(partyBalance(books(), 'vn-2')).toBe(-42_000);
    buyMaterial({ lines: line, payment: { how: 'cash' }, vendorId: 'vn-2', gst: 2_000, staffId: 'st-owner' });
    expect(partyBalance(books(), 'vn-2')).toBe(-42_000);
    buyMaterial({ lines: line, payment: { how: 'cash' }, gst: 0, staffId: 'st-owner' });
    allRight();
    expect(materialPools(k().moves).get(mat('Thread'))).toEqual({ qty: 12_000, value: 120_000 });
    expect(accountTotals(books()).get('cash')).toBe(-82_000);
  });

  it('refuses before anything is written', () => {
    const line = [{ materialId: mat('Thread'), qty: 4_000, cost: 4_000_000 }];
    expect(() => buyMaterial({ lines: line, payment: 'later', gst: 0, staffId: 'st-owner' })).toThrow(/Choose the vendor/);
    expect(() => buyMaterial({ lines: line, payment: { how: 'cash' }, gst: 0, staffId: 'st-owner' })).toThrow(/drawer has only/);
    expect(() => buyMaterial({ lines: line, payment: { how: 'bank' }, gst: 0, staffId: 'st-owner' })).toThrow(/reference/);
    expect(() => buy('st-priya')).toThrow(/owner or a manager/);
    expect(k().moves).toHaveLength(0);
    expect(s().vouchers).toHaveLength(0);
  });

  it('a count that finds less is a loss', () => {
    buy();
    correctMaterial(mat('Sole'), 19_000, 'One pair torn', 'st-manager');
    allRight();
    expect(accountTotals(books()).get('stock_loss')).toBe(10_000);
    expect(() => correctMaterial(mat('Beads'), 5_000, 'Found', 'st-owner')).toThrow(/Buy material/);
  });
});

describe('job work', () => {
  it('owes the karigar only wages through advance, two part receipts and settlement', () => {
    buy();
    const j = job(200_000);
    allRight();
    expect(partyBalance(books(), K)).toBe(200_000); // they hold our money
    const [l8, l9] = j.lines;

    const first = receiveJob(
      {
        jobId: j.id, prices, chargeRejected: false, cutAdvance: 150_000,
        lines: [{ lineId: l8!.id, good: 3, rejected: 0 }],
        material: [{ materialId: mat('Leather'), used: 8_000, wasted: 1_000 }, { materialId: mat('Sole'), used: 3_000, wasted: 0 }],
      },
      'st-manager',
    );
    allRight();
    expect(first.wages).toBe(150_000);
    const lot = s().batches.find((b) => b.lotNo === first.lotNo)!;
    // Leather 9 of 30 sq ft at ₹3,000.00 = ₹900, soles ₹300: ₹400 a pair, and ₹500 wage
    expect(lot.landedCost).toBe(90_000);
    expect(karigarMoney(K)).toEqual({ wages: 0, advance: 50_000, net: -50_000 });
    expect(partyBalance(books(), K)).toBe(50_000);

    receiveJob(
      {
        jobId: j.id, prices, chargeRejected: false, cutAdvance: 0, rejectReason: 'Stitching open',
        lines: [{ lineId: l8!.id, good: 2, rejected: 0 }, { lineId: l9!.id, good: 4, rejected: 1 }],
        material: [{ materialId: mat('Leather'), used: 20_000, wasted: 0 }, { materialId: mat('Sole'), used: 7_000, wasted: 0 }],
      },
      'st-manager',
    );
    allRight();
    expect(karigarMoney(K)).toEqual({ wages: 300_000, advance: 50_000, net: 250_000 });
    expect(accountTotals(books()).get('stock_loss')).toBeGreaterThan(0); // material of the rejected pair
    // 1 sq ft of leather is still with the karigar, so the job stays open and cannot be settled for good
    expect(k().jobs[0]!.closedAt).toBeUndefined();
    const settle = (amount: number, final: boolean) => settleKarigar({ karigarId: K, amount, final, pay: { how: 'cash' }, staffId: 'st-owner' });
    expect(() => settle(250_000, true)).toThrow(/Close job 1 first/);
    closeJob({ jobId: j.id, returned: [{ materialId: mat('Leather'), qty: 1_000 }], chargeLost: false, reason: '', staffId: 'st-manager' });
    allRight();
    expect(materialPools(k().moves).get(mat('Leather'))!.qty).toBe(71_000);

    expect(() => settle(300_000, false)).toThrow(/Only ₹2,500.00 is owed/);
    settle(100_000, false);
    expect(karigarMoney(K)).toEqual({ wages: 150_000, advance: 0, net: 150_000 });
    settle(150_000, true);
    allRight();
    expect(partyBalance(books(), K)).toBe(0);
    const rows = statement(partyBooks(), K);
    expect(rows[rows.length - 1]!.balance).toBe(0);
    // The lot shows as its wages, without our material
    expect(rows.filter((r) => /^Lot/.test(r.text)).map((r) => r.credit).sort()).toEqual([150_000, 300_000]);
    expect(karigarStats(K, k().jobs, k().receipts, k().moves, today)).toMatchObject({ good: 9, rejected: 1, pending: 0, lateJobs: 0 });
  });

  it('can charge rejected and missing material to the karigar, and take an advance back', () => {
    buy();
    giveAdvance(K, 100_000, { how: 'upi' }, 'st-owner');
    const j = job();
    receiveJob(
      { jobId: j.id, chargeRejected: true, cutAdvance: 0, rejectReason: 'Wrong size', lines: [{ lineId: j.lines[0]!.id, good: 0, rejected: 1 }], material: [{ materialId: mat('Sole'), used: 1_000, wasted: 0 }] },
      'st-owner',
    );
    expect(karigarMoney(K).net).toBe(-110_000);
    allRight();
    expect(() => closeJob({ jobId: j.id, returned: [], chargeLost: true, reason: '', staffId: 'st-owner' })).toThrow(/Give a reason/);
    closeJob({ jobId: j.id, returned: [{ materialId: mat('Leather'), qty: 30_000 }], chargeLost: true, reason: 'Left the work', staffId: 'st-owner' });
    expect(karigarMoney(K).net).toBe(-200_000); // 9 pairs of soles lost: ₹900 more
    settleKarigar({ karigarId: K, amount: 200_000, final: true, pay: { how: 'cash' }, staffId: 'st-owner' });
    expect(partyBalance(books(), K)).toBe(0);
    expect(karigarMoney(K)).toEqual({ wages: 0, advance: 0, net: 0 });
    allRight();
  });

  it('refuses too many pairs, too much material, a salesperson, and writes nothing', () => {
    buy();
    const j = job();
    const before = [s().vouchers.length, s().purchases.length, k().moves.length];
    const receive = (good: number, leather: number, staffId = 'st-owner', p: PairPrices = prices) =>
      receiveJob({ jobId: j.id, prices: p, chargeRejected: false, cutAdvance: 0, lines: [{ lineId: j.lines[0]!.id, good, rejected: 0 }], material: [{ materialId: mat('Leather'), used: leather, wasted: 0 }] }, staffId);
    expect(() => receive(6, 0)).toThrow(/only 5 pairs are pending/);
    expect(() => receive(1, 31_000)).toThrow(/only 30 available/);
    expect(() => receive(1, 0, 'st-priya')).toThrow(/owner or a manager/);
    expect(() => receive(1, 0, 'st-owner', { ...prices, list: 330_000 })).toThrow(/above the MRP/);
    expect(() => issueMaterial(j.id, [{ materialId: mat('Sole'), qty: 11_000 }], 'st-owner')).toThrow(/only 10 available/);
    expect([s().vouchers.length, s().purchases.length, k().moves.length]).toEqual(before);
    expect(daysLate(j, [], '2999-01-01')).toBeGreaterThan(0);
    expect(jobProgress(j, []).pending).toBe(10);
  });
});
