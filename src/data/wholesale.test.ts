import { beforeEach, describe, expect, it } from 'vitest';
import { accountTotals, partyBalance } from '../domain/ledger';
import { allVouchers } from './books';
import { resetModuleStores } from './moduleStore';
import { stockByBatch } from './selectors';
import { useCounter, useData } from './store';
import { EMPTY_PACKING, orderStatus, packScan, packTyped, parseBps, parseSet, pendingByVariant, sentByVariant } from './wholesale';
import { useWholesale, type DispatchInput } from './wholesaleStore';

const d = () => useData.getState();
const w = () => useWholesale.getState();
const SD = (size: string) => `v-SD-501-${size}`; // cost ₹300, MRP ₹699, 4 pairs a size
const order = () => w().orders[0]!;
const make = (partyId = 'r-surat', rate = 40_000, qty = 3, staffId = 'st-manager', sizes = ['7', '8']) =>
  w().createOrder(
    { partyId, dueOn: '', note: '', brokerId: partyId === 'r-royal' ? 'b-dalal' : '', brokerBps: partyId === 'r-royal' ? 200 : 0, lines: sizes.map((s) => ({ variantId: SD(s), qty, rate })) },
    staffId,
  );
const pack = (rows: Record<string, number>) => {
  let p = EMPTY_PACKING;
  for (const [size, n] of Object.entries(rows)) p = packTyped(p, 0, SD(size), n, d().batches);
  w().setPacking(order().id, p);
};
const send = (extra: Partial<DispatchInput> = {}, staffId = 'st-manager') =>
  w().dispatch({ orderId: order().id, place: 'loc-main', cash: 0, upi: 0, upiRef: '', transport: { freight: 0, freightBy: 'party' }, ...extra }, staffId);
const status = () => orderStatus(order(), sentByVariant(order().id, w().dispatches, d().bills));
const balanced = () => {
  for (const v of allVouchers(d())) expect(v.lines.reduce((a, l) => a + l.amount, 0), v.text).toBe(0);
  const stock = stockByBatch(d().movements);
  expect(accountTotals(allVouchers(d())).get('stock')).toBe(d().batches.reduce((a, b) => a + (stock.get(b.id) ?? 0) * b.landedCost, 0));
};

beforeEach(() => {
  d().resetDemo();
  resetModuleStores();
  useCounter.getState().clearCart();
});

describe('sets and percents', () => {
  it('reads what people type', () => {
    expect(parseSet('6, 7 8,8', ['6', '7', '8'])).toEqual({ '6': 1, '7': 1, '8': 2 });
    expect(() => parseSet('6,12', ['6'])).toThrow(/Size 12/);
    expect([parseBps('2.5'), parseBps(''), parseBps('100'), parseBps('x')]).toEqual([250, 0, null, null]);
  });
});

describe('rates', () => {
  it('cannot go below cost without the owner, above MRP at all, or far below the list', () => {
    expect(() => w().setRate('d-SD-501', 'B', 29_900, 'st-manager')).toThrow(/below cost/);
    expect(() => w().setRate('d-SD-501', 'B', 68_000, 'st-owner')).toThrow(/above the MRP/);
    expect(() => w().setRate('d-SD-501', 'B', 40_000, 'st-priya')).toThrow(/owner or a manager/);
    w().setRate('d-SD-501', 'B', 40_000, 'st-manager');
    expect(() => make('r-surat', 33_000)).toThrow(/15% below the price list/);
    expect(() => make('r-surat', 29_000)).toThrow(/below cost/);
    // The owner clears a loss-making list rate, and then a manager may use it.
    w().setRate('d-SD-501', 'B', 29_000, 'st-owner');
    make('r-surat', 29_000);
    pack({ '8': 1 });
    expect(send().total).toBe(30_500); // 290 + 5% = 304.50
  });
});

describe('dispatch', () => {
  it('sends in parts with IGST for another state and udhaar', () => {
    make();
    const p = packScan(packTyped(EMPTY_PACKING, 0, SD('7'), 2, d().batches), 0, d().batches.find((b) => b.variantId === SD('8'))!);
    w().setPacking(order().id, p);
    const bill = send();
    expect(bill).toMatchObject({ channel: 'wholesale', priceMode: 'exclusive', interState: true, shiftId: '', taxable: 120_000, igst: 6_000, cgst: 0, total: 126_000 });
    expect(bill.payments).toEqual([{ mode: 'credit', amount: 126_000 }]);
    expect(partyBalance(allVouchers(d()), 'r-surat')).toBe(126_000);
    expect(status()).toBe('part');
    expect(Object.fromEntries(pendingByVariant(order(), sentByVariant(order().id, w().dispatches, d().bills)))).toEqual({ [SD('7')]: 1, [SD('8')]: 2 });
    expect(() => send()).toThrow(/Pack at least one/); // a second tap does nothing
    pack({ '7': 1, '8': 2 });
    send({ upi: 10_000 });
    expect(status()).toBe('sent');
    balanced();
  });

  it('refuses more than ordered or in stock, cash without a shift, and crossing the limit', () => {
    make('r-surat', 40_000, 6);
    pack({ '7': 7 });
    expect(() => send()).toThrow(/only 6 left/);
    pack({ '7': 5 });
    expect(() => send()).toThrow(/only 4 here/);
    pack({ '7': 1 });
    expect(() => send({ cash: 1_000 })).toThrow(/Open the shift/);
    expect(() => send({ upi: 9_999_900 })).toThrow(/more than the invoice/);
    expect(() => send({ place: 'loc-godown' })).toThrow(/its own place/);
    const party = d().parties.find((x) => x.id === 'r-surat')!;
    d().saveParty({ ...party, creditLimit: 41_900 }, 'st-owner');
    expect(() => send()).toThrow(/limit crossed/);
    expect(d().bills).toHaveLength(0);
    expect(w().dispatches).toHaveLength(0);
    d().openShift('st-owner', 0);
    expect(send({ cash: 100 }).shiftId).not.toBe('');
    balanced();
  });

  it('owes the broker and the transporter, and follows returns and cancellations', () => {
    const owed = (id: string) => partyBalance(allVouchers(d()), id);
    make('r-royal');
    pack({ '7': 3, '8': 1 });
    const bill = send({ transport: { freight: 25_000, freightBy: 'us', transporterId: 't-city' } });
    expect(bill).toMatchObject({ interState: false, taxable: 160_000, igst: 0 });
    expect(bill.cgst + bill.sgst).toBe(8_000);
    expect([owed('b-dalal'), owed('t-city')]).toEqual([-3_200, -25_000]);
    d().saveReturn({ billId: bill.id, lines: [{ billLine: 0, qty: 1, damaged: false }], reason: 'Wrong size', settle: 'credit', staffId: 'st-owner' });
    w().syncCommission('st-owner');
    w().syncCommission('st-owner');
    expect(owed('b-dalal')).toBe(-2_400);

    pack({ '8': 2 });
    const second = send();
    expect(owed('b-dalal')).toBe(-4_000);
    d().cancelBill(second.id, 'Wrong rate', 'st-owner');
    w().syncCommission('st-owner');
    expect(owed('b-dalal')).toBe(-2_400);
    expect(status()).toBe('part'); // those pairs can be sent again
    w().closeOrder(order().id, 'Retailer said no', 'st-owner');
    expect(status()).toBe('closed');
    balanced();
  });

  it('needs the state of the retailer', () => {
    const p = d().saveParty({ kind: 'retailer', name: 'New Shoes' }, 'st-owner');
    expect(() => make(p.id)).toThrow(/state or GSTIN/);
  });
});
