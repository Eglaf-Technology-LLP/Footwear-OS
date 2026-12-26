import { beforeEach, describe, expect, it } from 'vitest';
import { accountTotals, partyBalance } from '../domain/ledger';
import { addUsualMaterials, buyMaterial, giveAdvance, giveJob, karigarMoney, partyBooks, receiveJob, useKarigar } from './karigarStore';
import { books, sideBalance } from './moneyRules';
import { resetModuleStores } from './moduleStore';
import { addDays, billDue, openBills } from './payables';
import { payCharges, payVendor, receiveFromVendor, returnToVendor, saveTerms, usePayables } from './payablesStore';
import { localDay } from './purchase';
import { stockByBatch } from './selectors';
import { useData } from './store';

const s = () => useData.getState();
const V = 'vn-2'; // Rajasthan Crafts
const today = localDay();

function delivery(qty = 3, freight = 1_000, gst = 9_000) {
  return s().receivePurchase(
    { kind: 'purchase', vendorId: V, receivedOn: today, freight, packing: 0, otherCharges: 0, gst, lines: [{ designId: 'd-WM-102', size: '8', colour: 'Golden', qty, unitCost: 60_000, listPrice: 450_000, mrp: 450_000, floorPrice: 300_000 }] },
    'st-owner',
  );
}
const lotBatch = (lotNo: number) => s().batches.find((b) => b.lotNo === lotNo)!;
const bills = (id = V) => openBills(partyBooks(), 'creditors', id);
function allRight() {
  const all = books();
  for (const v of all) expect(v.lines.reduce((a, l) => a + l.amount, 0), v.text).toBe(0);
  const stock = stockByBatch(s().movements);
  expect(accountTotals(all).get('stock')).toBe(s().batches.reduce((a, b) => a + (stock.get(b.id) ?? 0) * b.landedCost, 0));
}

beforeEach(() => {
  s().resetDemo();
  resetModuleStores();
  s().openShift('st-priya', 500_000);
});

describe('paying', () => {
  it('pays one bill, or the oldest first, and never too much', async () => {
    const a = delivery();
    await new Promise((r) => setTimeout(r, 5)); // a later moment, so it is the newer bill
    const b = delivery(1, 0, 0);
    const owed = -partyBalance(books(), V);
    payVendor({ partyId: V, amount: 50_000, pay: { how: 'bank', reference: 'N123' }, billKey: b.id, asAdvance: false, staffId: 'st-manager' });
    expect(bills().bills.find((x) => x.key === b.id)).toMatchObject({ paid: 50_000, left: 10_000 });
    payVendor({ partyId: V, amount: 100_000, pay: { how: 'cash' }, asAdvance: false, staffId: 'st-manager' });
    expect(bills().bills.find((x) => x.key === a.id)!.paid).toBe(100_000);
    expect(-partyBalance(books(), V)).toBe(owed - 150_000);
    const pay = (amount: number, extra = {}) => payVendor({ partyId: V, amount, pay: { how: 'upi' }, asAdvance: false, staffId: 'st-owner', ...extra });
    expect(() => pay(20_000, { billKey: b.id })).toThrow(/left on this bill/);
    expect(() => pay(owed)).toThrow(/We owe Rajasthan Crafts only/);
    expect(() => pay(1_000, { staffId: 'st-priya' })).toThrow(/owner or a manager/);
    expect(() => pay(1_000, { pay: { how: 'bank' } })).toThrow(/reference/);
    pay(owed, { asAdvance: true });
    expect(partyBalance(books(), V)).toBe(150_000);
    expect(bills().credit).toBe(150_000);
    receiveFromVendor(V, 150_000, { how: 'upi' }, 'st-owner');
    expect(partyBalance(books(), V)).toBe(0);
    allRight();
  });

  it('clears freight without touching any party', () => {
    const a = delivery();
    const open = () => openBills(books(), 'charges_payable', undefined).bills;
    expect(open()).toMatchObject([{ key: a.id, left: 1_000 }]);
    expect(() => payCharges({ billKey: a.id, amount: 1_001, pay: { how: 'cash' }, paidTo: 'City Roadways', staffId: 'st-owner' })).toThrow(/left to pay/);
    payCharges({ billKey: a.id, amount: 1_000, pay: { how: 'cash' }, paidTo: 'City Roadways', staffId: 'st-owner' });
    expect(open()[0]!.left).toBe(0);
    expect(accountTotals(books()).get('charges_payable')).toBe(0);
  });
});

describe('purchase return', () => {
  it('reverses the vendor price and its GST; freight is our loss; all pairs clear the bill exactly', () => {
    const p = delivery();
    const batchId = lotBatch(p.lotNo).id;
    const back = (qty: number) => returnToVendor({ purchaseId: p.id, lines: [{ batchId, qty }], reason: 'Sole came off', staffId: 'st-manager' });
    expect(back(1)).toMatchObject({ no: 'DN-0001', goods: 60_000, gst: 3_000, lost: 333 });
    allRight();
    expect(bills().bills[0]!.left).toBeCloseTo(126_000, -1);
    expect(() => back(3)).toThrow(/Only 2 of these pairs/);
    back(2);
    allRight();
    expect(partyBalance(books(), V)).toBe(0);
    expect(accountTotals(books()).get('gst_input')).toBe(0);
    expect(usePayables.getState().notes).toHaveLength(2);
  });

  it('needs a reason, a senior and pairs in this store', () => {
    const p = delivery();
    const batchId = lotBatch(p.lotNo).id;
    const go = (reason: string, staffId: string) => returnToVendor({ purchaseId: p.id, lines: [{ batchId, qty: 1 }], reason, staffId });
    expect(() => go('', 'st-owner')).toThrow(/reason/);
    expect(() => go('Torn', 'st-priya')).toThrow(/owner or a manager/);
    s().saveSettings({ locationId: 'loc-godown' }, 'st-owner');
    expect(() => go('Torn', 'st-owner')).toThrow(/Only 0/);
    s().saveSettings({ locationId: 'loc-main' }, 'st-owner');
    expect(s().vouchers).toHaveLength(0);
  });

  it('takes only the wage back from a karigar; our material is lost', () => {
    addUsualMaterials('st-owner');
    const sole = useKarigar.getState().materials.find((m) => m.name === 'Sole')!.id;
    buyMaterial({ lines: [{ materialId: sole, qty: 2_000, cost: 40_000 }], payment: 'old', gst: 0, staffId: 'st-owner' });
    const j = giveJob({ karigarId: 'vn-1', dueOn: today, lines: [{ designId: 'd-WM-101', colour: 'Maroon', size: '8', qty: 2, rate: 50_000 }], material: [{ materialId: sole, qty: 2_000 }], advance: 0, pay: { how: 'cash' }, staffId: 'st-owner' });
    receiveJob({ jobId: j.id, prices: { list: 320_000, mrp: 320_000, floor: 200_000 }, lines: [{ lineId: j.lines[0]!.id, good: 2, rejected: 0 }], material: [{ materialId: sole, used: 2_000, wasted: 0 }], chargeRejected: false, cutAdvance: 0 }, 'st-owner');
    const p = s().purchases[0]!;
    expect(bills('vn-1').bills).toMatchObject([{ amount: 100_000, paid: 0, left: 100_000 }]);
    const note = returnToVendor({ purchaseId: p.id, lines: [{ batchId: lotBatch(p.lotNo).id, qty: 1 }], reason: 'Colour ran', staffId: 'st-owner' });
    expect(note).toMatchObject({ goods: 50_000, lost: 20_000 });
    expect(karigarMoney('vn-1').net).toBe(50_000);
    giveAdvance('vn-1', 30_000, { how: 'upi' }, 'st-owner');
    expect(() => payVendor({ partyId: 'vn-1', amount: 50_000, pay: { how: 'upi' }, asAdvance: false, staffId: 'st-owner' })).toThrow(/of advance/);
    allRight();
    expect(sideBalance(books(), 'karigar_advance')).toBe(0);
  });
});

describe('due dates', () => {
  it('warns before a small vendor passes the legal limit', () => {
    const day = '2026-11-01';
    const msme = { msme: true, agreement: true };
    expect(billDue(day, 30, undefined, '2026-11-20')).toMatchObject({ age: 19, dueOn: '2026-12-01', daysLeft: 11 });
    expect(billDue(day, 45, msme, '2026-11-20')).toMatchObject({ msmeBy: '2026-12-16' });
    expect(billDue(day, 45, msme, '2026-11-20').msme).toBeUndefined();
    expect(billDue(day, 45, msme, '2026-12-10').msme).toBe('soon');
    expect(billDue(day, 45, msme, '2026-12-17').msme).toBe('over');
    expect(billDue(day, 60, msme, '2026-11-02').msme).toBe('soon'); // our own days are past the law
    expect(billDue(day, 30, { msme: true, agreement: false }, '2026-11-17').msme).toBe('over');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('keeps the flag, and the credit days on the party', () => {
    saveTerms(V, { msme: true, agreement: false }, 20, 'st-manager');
    expect(usePayables.getState().terms[V]!.msme).toBe(true);
    expect(s().parties.find((p) => p.id === V)!.creditDays).toBe(20);
    expect(() => saveTerms(V, { msme: false, agreement: false }, 20, 'st-priya')).toThrow(/owner or a manager/);
  });
});
