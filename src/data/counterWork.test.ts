import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const kept = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
});
import { checkOffer, comboNeeds, offerDiscount, type Offer, type OfferPair } from '../domain/offers';
import { buildTender, partsTotal } from '../domain/tender';
import { allVouchers } from './books';
import { buildLookups, computeCart, newLine } from './cart';
import { billedTrial, checkDelivery, eraseFromCounter, newDelivery, reasons, sellVoucher, stepDelivery, takeOut, useCounterWork, useTrials, voidVoucher, voucherLeft, voucherStatus, watchFrom } from './counterWork';
import { bestSellers, choicesOf, fitting, NO_FILTERS, suggestFor } from './find';
import { resetModuleStores } from './moduleStore';
import { localDay } from './purchase';
import { stockByBatch } from './selectors';
import { useCounter, useData } from './store';
import type { Bill, Payment } from './types';

const s = () => useData.getState();
const today = localDay();
const PRIYA = 'st-priya';
const OWNER = () => s().staff.find((x) => x.role === 'owner')!.id;
const pairs = () => {
  const stock = stockByBatch(s().movements, s().settings.locationId);
  const map = new Map<string, number>();
  for (const b of s().batches) map.set(b.variantId, (map.get(b.variantId) ?? 0) + (stock.get(b.id) ?? 0));
  return map;
};
function sell(variantIds: string[], pay: (total: number) => Payment[] = (t) => [{ mode: 'cash', amount: t }], extra: Partial<Bill> = {}): Bill {
  const free = stockByBatch(s().movements, s().settings.locationId);
  const lines = variantIds.map((id) => newLine(s().batches.find((b) => b.variantId === id && (free.get(b.id) ?? 0) > 0)!, s().variants.find((v) => v.id === id)!, PRIYA, true));
  const r = computeCart(lines, buildLookups(s()), s().settings, 0);
  return s().saveBill({
    shiftId: s().shifts.find((x) => !x.closedAt)!.id, createdBy: PRIYA, channel: 'retail', priceMode: s().settings.priceMode, docType: r.docType, listTotal: r.listTotal, lineDiscount: 0, billDiscount: 0,
    taxable: r.taxable, tax: r.tax, cgst: r.cgst, sgst: r.sgst, igst: r.igst, byRate: r.byRate, roundOff: r.roundOff, total: r.total, profit: r.profit, payments: pay(r.total), ...extra,
    lines: lines.map((l, i) => ({ variantId: l.variantId, batchId: l.batchId, qty: 1, listPrice: l.listPrice, unitPrice: l.unitPrice, mrp: l.mrp, landedCost: l.landedCost, floorPrice: l.floorPrice, billDiscountShare: 0, rate: r.lines[i]!.rate, taxable: r.lines[i]!.taxable, tax: r.lines[i]!.tax, gross: r.lines[i]!.gross, salespersonId: PRIYA })),
  });
}
beforeEach(() => {
  s().resetDemo();
  resetModuleStores();
  useCounter.getState().clearCart();
  useCounter.setState({ held: [] });
  s().openShift(PRIYA, 100_000);
});

describe('combos and coupons', () => {
  const base: Offer = { id: 'o', name: 'X', type: 'bundle', percent: 0, amount: 99_900, buy: 3, get: 0, categories: [], minBill: 0, from: today, to: today, active: true, belowFloor: false, createdBy: 'x' };
  const p = (category: string, qty: number, price: number): OfferPair => ({ category, qty, listPrice: price, unitPrice: price });
  it('three pairs for one price: every full three, dearest first', () => {
    expect(offerDiscount(base, [p('kids', 2, 40_000)], today)).toBe(0);
    expect(offerDiscount(base, [p('kids', 3, 40_000)], today)).toBe(20_100);
    expect(offerDiscount(base, [p('kids', 3, 40_000), p('juti', 1, 60_000)], today)).toBe(40_100);
    expect(offerDiscount(base, [p('kids', 3, 20_000)], today)).toBe(0); // cheaper without the offer
    expect(comboNeeds(base, [p('kids', 2, 40_000)], today)).toEqual({ pairs: 1 });
    expect(comboNeeds(base, [p('kids', 3, 40_000)], today)).toBeNull();
  });
  it('one of each kind for one price', () => {
    const set: Offer = { ...base, type: 'set', buy: 0, amount: 150_000, categories: ['mojdi', 'juti'] };
    expect(offerDiscount(set, [p('mojdi', 2, 100_000), p('juti', 1, 80_000), p('kids', 5, 10_000)], today)).toBe(30_000);
    expect(comboNeeds(set, [p('mojdi', 1, 100_000)], today)).toEqual({ kinds: ['juti'] });
    expect(comboNeeds(set, [p('kids', 1, 100_000)], today)).toBeNull();
  });
  it('refuses combos and codes that cannot work', () => {
    expect(checkOffer({ ...base, buy: 1 })).toMatch(/2 or more/);
    expect(checkOffer({ ...base, type: 'set', categories: ['mojdi'] })).toMatch(/2 to 5/);
    expect(checkOffer({ ...base, code: 'a b' })).toMatch(/3 to 12/);
    expect(checkOffer({ ...base, code: 'EID25' })).toBeNull();
  });
});

describe('paid in many ways', () => {
  const t = (parts: { cash: number; upi: number; card: number; credit: number }) => buildTender({ total: 1000, mode: 'many', part: 0, points: 0, parts });
  it('is ready only when the parts are the bill', () => {
    const parts = { cash: 300, upi: 200, card: 100, credit: 400 };
    expect(partsTotal(parts)).toBe(1000);
    expect(t(parts)).toEqual({ due: 1000, payments: [{ mode: 'cash', amount: 300 }, { mode: 'upi', amount: 200, reference: 'UPI-QR' }, { mode: 'card', amount: 100, reference: 'CARD' }, { mode: 'credit', amount: 400 }] });
    expect(t({ ...parts, credit: 0 }).error).toMatch(/less/);
    expect(t({ ...parts, credit: 500 }).error).toMatch(/more/);
  });
  it('counts what is left after a credit note', () => {
    const r = buildTender({ total: 1000, mode: 'many', part: 0, points: 0, creditNote: { no: 'N', left: 600 }, parts: { cash: 100, upi: 300, card: 0, credit: 0 } });
    expect(r.error).toBeUndefined();
    expect(r.payments.map((p) => p.amount)).toEqual([600, 100, 300]);
  });
});

describe('gift vouchers', () => {
  const some = () => s().variants.find((v) => (pairs().get(v.id) ?? 0) > 1 && v.listPrice > 30_000)!;
  it('takes the money in, pays a bill, and keeps the books right', () => {
    const v = sellVoucher({ amount: 1_000_000, how: 'cash', buyer: 'Ravi' }, PRIYA);
    expect(v.no).toMatch(/^GV\/\d{4}\/00000001$/);
    expect(s().cashMovements[0]).toMatchObject({ kind: 'in', amount: 1_000_000 });
    const bill = sell([some().id], (total) => [{ mode: 'credit_note', amount: total, reference: v.no }]);
    expect(voucherLeft(v, s().creditNotes)).toBe(1_000_000 - bill.total);
    expect(voucherStatus(v, s().creditNotes)).toBe('part');
    const owed = allVouchers(s()).flatMap((x) => x.lines).filter((l) => l.account === 'credit_notes').reduce((a, l) => a + l.amount, 0);
    expect(owed).toBe(bill.total - 1_000_000);
    expect(() => voidVoucher(v.id, 'cash', OWNER())).toThrow(/already bought/);
  });
  it('goes back only by a senior and only once', () => {
    const v = sellVoucher({ amount: 50_000, how: 'upi' }, PRIYA);
    expect(() => voidVoucher(v.id, 'upi', PRIYA)).toThrow(/owner or a manager/);
    voidVoucher(v.id, 'upi', OWNER());
    expect(voucherLeft(useCounterWork.getState().vouchers[0]!, s().creditNotes)).toBe(0);
    expect(() => voidVoucher(v.id, 'upi', OWNER())).toThrow(/already taken back/);
    expect(() => sell([some().id], (total) => [{ mode: 'credit_note', amount: total, reference: v.no }])).toThrow(/only/);
    expect(() => sellVoucher({ amount: 12_345, how: 'cash' }, PRIYA)).toThrow(/whole rupees/);
  });
});

describe('deliveries and pairs out to show', () => {
  it('goes out once, is closed once, and forgets a deleted customer', () => {
    expect(() => checkDelivery({ address: 'x', charge: 0, dueOn: today })).toThrow(/address/);
    const v = s().variants.find((x) => (pairs().get(x.id) ?? 0) > 0)!;
    const d = newDelivery(checkDelivery({ name: ' Gita ', mobile: '9810000055', address: '12 Station Road', charge: 5_000, dueOn: today }), sell([v.id]), PRIYA);
    useCounterWork.setState({ deliveries: [d] });
    stepDelivery(d.id, { step: 'sent', carrier: 'Raju' }, PRIYA);
    stepDelivery(d.id, { step: 'delivered' }, PRIYA);
    expect(() => stepDelivery(d.id, { step: 'back' }, PRIYA)).toThrow(/already closed/);
    eraseFromCounter('nobody', '9810000055');
    const left = useCounterWork.getState().deliveries[0]!;
    expect(left).toMatchObject({ outcome: 'delivered', address: '' });
    expect(left.name ?? left.mobile).toBeUndefined();
  });
  it('a pair out to show leaves the list when it is billed', () => {
    takeOut('v1', PRIYA);
    takeOut('v1', PRIYA);
    billedTrial('v1');
    expect(useTrials.getState().items).toHaveLength(1);
    billedTrial('v2');
    expect(useTrials.getState().items).toHaveLength(1);
  });
  it('an open bill keeps its place, name, address and voucher', () => {
    const v = s().variants.find((x) => (pairs().get(x.id) ?? 0) > 0)!;
    const line = newLine(s().batches.find((b) => b.variantId === v.id)!, v, PRIYA, false);
    const c = () => useCounter.getState();
    c().addLine(line);
    c().setDelivery({ address: '12 Station Road', charge: 0, dueOn: today });
    c().setCreditNoteNo('GV/1');
    c().holdBill(PRIYA);
    const { id, at } = c().held[0]!;
    c().renameHeld(id, 'Red bag');
    c().resumeBill(id, PRIYA);
    expect(c()).toMatchObject({ creditNoteNo: 'GV/1', delivery: { address: '12 Station Road' }, tab: { at, name: 'Red bag' }, held: [] });
    c().holdBill(PRIYA);
    expect(c().held[0]).toMatchObject({ at, name: 'Red bag' });
    expect(c().delivery).toBeNull();
  });
});

describe('finding goods', () => {
  it('shows only what is here in the size, colour and price', () => {
    const all = choicesOf(s().designs, s().variants, pairs(), 'all');
    expect(all.sizes.length).toBeGreaterThan(3);
    expect(all.sizes).not.toContain('Free');
    const one = s().variants.find((v) => (pairs().get(v.id) ?? 0) > 0 && v.listPrice > 100_000 && v.listPrice <= 200_000 && v.size !== 'Free')!;
    const size = one.size;
    const got = s().designs.flatMap((d) => fitting(d, s().variants.filter((v) => v.designId === d.id), { ...NO_FILTERS, size, price: 2 }, pairs()));
    expect(got.length).toBeGreaterThan(0);
    expect(got.every((v) => v.size === size && pairs().get(v.id)! > 0 && v.listPrice > 100_000 && v.listPrice <= 200_000)).toBe(true);
  });
  it('puts what sold most first, and shows care goods with a pair', () => {
    const [a, b] = s().variants.filter((v) => (pairs().get(v.id) ?? 0) > 2 && v.size !== 'Free');
    sell([a!.id]);
    sell([b!.id]);
    sell([b!.id]);
    expect(bestSellers(s().bills, s().settings.locationId, s().variants, pairs(), '2020').map((v) => v.id)).toEqual([b!.id, a!.id]);
    const care = suggestFor([a!.id], s().bills, s().designs, s().variants, pairs());
    expect(care.length).toBeGreaterThan(0);
    expect(care.every((v) => s().designs.find((d) => d.id === v.designId)!.category === 'accessory')).toBe(true);
    expect(suggestFor([], s().bills, s().designs, s().variants, pairs())).toEqual([]);
  });
});

it('counts unusual activity by person', () => {
  const v = s().variants.find((x) => (pairs().get(x.id) ?? 0) > 3)!;
  const bill = sell([v.id]);
  sell([v.id]);
  s().cancelBill(bill.id, 'wrong size', PRIYA);
  const event = { id: 'e', at: new Date().toISOString(), kind: 'line_removed' as const, staffId: PRIYA, pairs: 6, value: 600_000, what: 'x' };
  const w = watchFrom(s(), [event, { ...event, id: 'old', at: '2020-01-01T10:00:00.000Z' }], { from: today, to: today });
  expect(w.people).toEqual([expect.objectContaining({ staffId: PRIYA, removed: 6, bills: 1, cancelled: 1, cancelledValue: bill.total })]);
  expect(w.events).toHaveLength(2);
  expect(reasons(w.people[0]!)).toEqual(['6 pairs taken off before saving']);
  expect(reasons({ ...w.people[0]!, removed: 0, bills: 10, listTotal: 1000, off: 150, short: 30_000 })).toEqual(['15% discount on all bills', 'Cash was short by ₹300']);
});
