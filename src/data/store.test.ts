import { beforeEach, describe, expect, it } from 'vitest';
import { accountTotals, partyBalance } from '../domain/ledger';
import { loyaltyPoints } from '../domain/loyalty';
import { allVouchers } from './books';
import { computeCart, buildLookups, newLine } from './cart';
import { stockByBatch } from './selectors';
import { useData, type SaveBillInput } from './store';
import type { Payment } from './types';

const L1 = 'b-WM-101-8-L1';
const s = () => useData.getState();

/** Two pairs from the oldest lot at ₹3,200 with ₹100.50 off the bill, as the counter saves it. */
function sell(payments: (total: number) => Payment[], extra: Partial<SaveBillInput> = {}, qty = 2) {
  const d = s();
  const batch = d.batches.find((b) => b.id === L1)!;
  const variant = d.variants.find((v) => v.id === batch.variantId)!;
  const line = { ...newLine(batch, variant, 'st-priya', true), qty };
  const r = computeCart([line], buildLookups(d), d.settings, 10_050);
  return s().saveBill({
    shiftId: d.shifts[0]!.id, createdBy: 'st-priya', priceMode: 'inclusive', docType: r.docType,
    lines: r.lines.map((x) => ({ ...line, billDiscountShare: x.billDiscountShare, rate: x.rate, taxable: x.taxable, tax: x.tax, gross: x.gross })),
    listTotal: r.listTotal, lineDiscount: r.lineDiscount, billDiscount: r.billDiscount, taxable: r.taxable, tax: r.tax,
    cgst: r.cgst, sgst: r.sgst, igst: r.igst, byRate: r.byRate, roundOff: r.roundOff, total: r.total, profit: r.profit,
    payments: payments(r.total), ...extra,
  });
}
const cash = (total: number): Payment[] => [{ mode: 'cash', amount: total }];
const booksBalance = () => {
  for (const v of allVouchers(s())) expect(v.lines.reduce((a, l) => a + l.amount, 0), v.text).toBe(0);
};
/** The books' stock must equal pairs × cost for the whole business. */
const stockMatches = () => {
  const stock = stockByBatch(s().movements);
  const real = s().batches.reduce((a, b) => a + (stock.get(b.id) ?? 0) * b.landedCost, 0);
  expect(accountTotals(allVouchers(s())).get('stock')).toBe(real);
};

beforeEach(() => {
  s().resetDemo();
  s().openShift('st-priya', 100_000);
});

describe('books', () => {
  it('balance after a sale, a return, damage, a count and money in and out', () => {
    const bill = sell(cash);
    s().saveReturn({ billId: bill.id, lines: [{ billLine: 0, qty: 1, damaged: true }], reason: 'Sole came off', settle: 'cash', staffId: 'st-owner' });
    s().saveCount({ rows: { 'v-WM-101-9': { count: 3, scans: {}, expected: 4 } }, reasons: {}, note: '', countedBy: [] }, 'st-owner');
    s().recordMoney({ direction: 'out', mode: 'cash', amount: 5_000, account: 'transport', text: 'Auto', staffId: 'st-manager' });
    s().addCashMovement('out', 2_000, 'Tea', 'st-priya');
    booksBalance();
    stockMatches();
    const t = accountTotals(allVouchers(s()));
    // Drawer and books agree: the shift closes with no difference.
    const refund = s().salesReturns[0]!.total;
    expect(t.get('cash')).toBe(bill.total - refund - 5_000 - 2_000);
    const close = s().closeShift('st-priya', {}, 100_000 + t.get('cash')!);
    expect(close.status).toBe('match');
  });

  it('owe a vendor for a delivery, and not after paying', () => {
    s().receivePurchase(
      { kind: 'purchase', vendorId: 'vn-1', receivedOn: '2026-12-27', freight: 1_000, packing: 0, otherCharges: 0, gst: 9_000,
        lines: [{ designId: 'd-WM-101', size: '8', colour: 'Maroon', qty: 3, unitCost: 60_000, listPrice: 320_000, mrp: 320_000, floorPrice: 100_000 }] },
      'st-owner',
    );
    booksBalance();
    stockMatches();
    expect(partyBalance(allVouchers(s()), 'vn-1')).toBeCloseTo(-189_000, -1);
    expect(() => s().recordMoney({ direction: 'out', mode: 'upi', amount: 1, account: 'creditors', partyId: 'vn-1', text: 'x', staffId: 'st-priya' })).toThrow(/owner or a manager/);
  });
});

describe('return and credit note', () => {
  it('gives back exactly what was paid, pair by pair, and spends the note once', () => {
    const bill = sell(cash, { customerMobile: '9811100001' });
    const back = (settle: 'credit_note' | 'cash', staffId = 'st-priya') =>
      s().saveReturn({ billId: bill.id, lines: [{ billLine: 0, qty: 1, damaged: false }], reason: 'Too tight', settle, staffId });
    expect(() => back('cash')).toThrow(/owner or a manager/);
    const a = back('credit_note');
    const b = back('credit_note');
    expect(a.ret.total + b.ret.total).toBeLessThanOrEqual(bill.total);
    expect(bill.total - a.ret.total - b.ret.total).toBeLessThanOrEqual(100);
    expect(() => back('credit_note')).toThrow(/More pairs/);
    expect(() => s().cancelBill(bill.id, 'Mistake', 'st-owner')).toThrow(/already returned/);
    expect(stockByBatch(s().movements).get(L1)).toBe(2);

    const no = a.note!.no;
    const pay = (total: number): Payment[] => [{ mode: 'credit_note', amount: a.note!.amount, reference: no }, { mode: 'cash', amount: total - a.note!.amount }];
    const second = sell(pay);
    expect(() => sell(pay)).toThrow(/only ₹0 left/);
    s().cancelBill(second.id, 'Mistake', 'st-owner');
    expect(s().creditNotes.find((n) => n.no === no)!.used).toBe(0);
    booksBalance();
  });
});

describe('udhaar', () => {
  it('needs a customer and stays inside the limit', () => {
    const credit = (total: number): Payment[] => [{ mode: 'credit', amount: total }];
    expect(() => sell(credit)).toThrow(/Choose the customer/);
    expect(() => sell(credit, { customerId: 'c-amit' })).toThrow(/limit crossed/);
    expect(() => sell(credit, { customerId: 'c-sunita' })).toThrow(/limit crossed/); // ₹6,300 > ₹5,000
    const half = (total: number): Payment[] => [{ mode: 'credit', amount: 400_000 }, { mode: 'cash', amount: total - 400_000 }];
    sell(half, { customerId: 'c-sunita' });
    expect(partyBalance(allVouchers(s()), 'c-sunita')).toBe(400_000);
    s().recordMoney({ direction: 'in', mode: 'cash', amount: 150_000, account: 'debtors', partyId: 'c-sunita', text: 'From Sunita', staffId: 'st-priya' });
    expect(partyBalance(allVouchers(s()), 'c-sunita')).toBe(250_000);
    booksBalance();
  });

  it('cannot be raised by a salesperson', () => {
    const p = s().parties.find((x) => x.id === 'c-amit')!;
    expect(() => s().saveParty({ ...p, creditLimit: 100 }, 'st-priya')).toThrow(/Only the owner or a manager/);
    expect(s().saveParty({ kind: 'customer', name: 'New', mobile: '9811199999' }, 'st-priya').id).toBeTruthy();
  });

  it('refuses payments that do not add up', () => {
    expect(() => sell((t) => [{ mode: 'cash', amount: t - 1 }])).toThrow(/do not add up/);
  });
});

it('keeps one owner and unique PINs', () => {
  const [owner, manager] = s().staff;
  expect(() => s().saveStaff({ ...owner!, inactive: true }, 'st-owner')).toThrow(/At least one owner/);
  expect(() => s().saveStaff({ ...manager!, pin: '3333' }, 'st-owner')).toThrow(/already uses/);
  expect(() => s().saveStaff({ ...manager!, maxDiscountPercent: 90 }, 'st-manager')).toThrow(/Only the owner/);
});

it('counts loyalty points on money paid, not on points', () => {
  const bills = [
    { customerId: 'a', status: 'paid', total: 100_000, payments: [{ mode: 'cash', amount: 100_000 }] },
    { customerId: 'a', status: 'paid', total: 50_000, payments: [{ mode: 'loyalty', amount: 500 }, { mode: 'cash', amount: 49_500 }] },
    { customerId: 'a', status: 'cancelled', total: 900_000, payments: [] },
  ];
  expect(loyaltyPoints(bills, [{ customerId: 'a', total: 20_000 }], 'a')).toEqual({ earned: 12, used: 5, balance: 7 });
});
