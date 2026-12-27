import { beforeEach, describe, expect, it } from 'vitest';
import type { Voucher } from '../domain/ledger';
import { accountTotals } from '../domain/ledger';
import { allVouchers } from './books';
import { dayOf, quickPeriod, type Period } from './period';
import { localDay } from './purchase';
import {
  byChannel, byMonth, cancelledBills, dayRows, daysAgainst, discountKinds, hoursByWeekday, linesBelowCost, modeDays, moneyDays, moneyRows, monthsAgainst, offersUsed, priceBand,
  returnsRegister, salesRegister, sum, yearBefore, type DayRow,
} from './reportCentre';
import { approvalsOf, buyerHistory, cashByPerson, closedShifts, discountOf, dueRows, newAgainstReturning, notSeen, sellers, topBuyers, vendorDues, type Approval } from './reportCentrePeople';
import { abc, itemRows, lotRows, lotStates, sellThrough, sizeCurve, vendorRows } from './reportCentreStock';
import { belowCost, paymentModes, saleFacts, stockAge, totalFacts, type SaleFact } from './reports';
import { stockByBatch } from './selectors';
import { useData } from './store';
import { sellForTest } from './testShop';

const s = () => useData.getState();
const today = localDay();
const now: Period = { from: today, to: today };
const OWNER = 'st-owner';
const MOJDI = 'b-RM-201-8-L3'; // ₹899, cost ₹420
const POLISH = 'b-AC-901-Free-L9'; // ₹249, cost ₹110
const books = () => accountTotals(allVouchers(s()));
const minus = (n = 0) => 0 - n;
const giveBack = (billId: string, settle: 'cash' | 'credit' = 'cash', damaged = false) => s().saveReturn({ billId, lines: [{ billLine: 0, qty: 1, damaged }], reason: 'Too tight', settle, staffId: OWNER });
const facts = (p = now) => saleFacts(s(), p);

/** Two sales by Priya, one of Arjun on udhaar, one below cost, one cancelled, two returned. */
function day() {
  const a = sellForTest({ batchId: MOJDI, qty: 2, price: 80_000, extra: { customerMobile: '9811100002' } });
  sellForTest({ batchId: POLISH, staffId: 'st-arjun', payments: (t) => [{ mode: 'credit', amount: t }], extra: { customerId: 'c-sunita' } });
  const c = sellForTest({ batchId: MOJDI, payments: (t) => [{ mode: 'upi', amount: t }], extra: { customerMobile: '9999900000' } });
  sellForTest({ batchId: MOJDI, price: 40_000 });
  const gone = sellForTest({ batchId: POLISH });
  s().cancelBill(gone.id, 'Mistake', OWNER);
  giveBack(a.id);
  giveBack(c.id, 'cash', true);
  return { a, c, gone };
}

beforeEach(() => {
  s().resetDemo();
  s().openShift('st-priya', 1_000_000);
});

describe('sales', () => {
  it('registers less returns are the sales, GST and round off of the books', () => {
    const { gone } = day();
    const [bills, returns] = [salesRegister(s(), now), returnsRegister(s(), now)];
    const net = (pick: 'taxable' | 'tax' | 'roundOff') => sum(bills, (r) => r[pick] ?? 0) - sum(returns, (r) => r[pick]);
    expect(net('taxable')).toBe(minus(books().get('sales')));
    expect(net('tax')).toBe(minus(books().get('gst_output')));
    expect(net('roundOff')).toBe(minus(books().get('round_off')));
    expect(sum(bills, (r) => r.udhaar ?? 0)).toBe(books().get('debtors'));
    expect(bills).toHaveLength(5);
    expect(bills.find((r) => r.id === gone.id)).toMatchObject({ status: 'Cancelled', total: null, pairs: null });
    expect(bills.find((r) => r.customer === 'Sunita Verma')).toMatchObject({ status: 'Udhaar', way: 'Udhaar', people: 'Arjun', mobile: '9811100001' });
    expect(cancelledBills(s(), now)).toMatchObject([{ id: gone.id, reason: 'Mistake', cancelledBy: 'Rakesh', total: 24_900 }]);
    expect(returns.map((r) => r.damaged).sort()).toEqual([0, 1]);
    expect(salesRegister(s(), now, 'loc-station')).toEqual([]);
  });

  it('gives the total of the Sales tab however it is grouped', () => {
    day();
    const t = totalFacts(facts());
    for (const rows of [dayRows(facts()), byChannel(facts()), byMonth(facts()), sellers(facts(), String), topBuyers(facts(), buyerHistory(s()), s().parties), newAgainstReturning(facts(), buyerHistory(s()), s().parties, now)]) {
      for (const f of ['pairs', 'returned', 'sales', 'taxable', 'tax', 'discount'] as const) expect(sum<Record<typeof f, number>>(rows, (r) => r[f]), f).toBe(t[f]);
    }
    const hours = hoursByWeekday(facts(), 'sales');
    expect(sum(hours, (r) => r.total)).toBe(t.sales);
    expect(sum(hoursByWeekday(facts(), 'bills'), (r) => r.total)).toBe(t.bills);
    expect(sum(abc(facts()), (r) => r.sales)).toBe(t.sales);
  });

  it('puts a day beside the period before and beside last year', () => {
    const row = (d: string, sales: number, locationId = 'a'): DayRow => ({ day: d, locationId, bills: 1, pairs: 1, returned: 0, sales, taxable: sales, tax: 0, discount: 0 });
    const rows = [row('2024-02-28', 5), row('2024-02-29', 7), row('2025-02-28', 10), row('2025-02-28', 3, 'b'), row('2025-03-01', 20), row('2025-01-31', 40), row('2024-03-01', 1)];
    const march = { from: '2025-03-01', to: '2025-03-31' };
    // March beside February: the first beside the first, the last day of February beside 28 March
    expect(daysAgainst(rows, march, 'before').map((r) => [r.now, r.then, r.sales, r.wasSales])).toEqual([['2025-03-01', null, 20, 0], [null, '2025-02-28', 0, 13]]);
    expect(daysAgainst(rows, { from: '2025-02-01', to: '2025-03-01' }, 'year').map((r) => [r.now, r.then, r.sales, r.wasSales])).toEqual([
      ['2025-02-28', '2024-02-28', 13, 5], [null, '2024-02-29', 0, 7], ['2025-03-01', '2024-03-01', 20, 1],
    ]);
    expect(daysAgainst(rows, march, 'before', 'b').map((r) => r.wasSales)).toEqual([3]);
    expect(monthsAgainst(rows, { from: '2025-01-01', to: '2025-03-31' }).map((r) => [r.now, r.then, r.sales, r.wasSales])).toEqual([
      ['2025-01', null, 40, 0], ['2025-02', '2024-02', 13, 12], ['2025-03', '2024-03', 20, 1],
    ]);
    // Longer than a year: a day is counted in the period and as "last year" of the next one
    expect(monthsAgainst(rows, { from: '2024-01-01', to: '2025-03-31' }).find((r) => r.now === '2025-02')).toMatchObject({ sales: 13, wasSales: 12 });
    expect(yearBefore('2024-02-29')).toBe('2023-02-28');
  });

  it('sorts pairs into price bands by what was paid', () => {
    expect(priceBand({ sales: 50_000, qty: 1 })[1]).toBe('Over ₹300, up to ₹500');
    expect(priceBand({ sales: -100_002, qty: -2 })[1]).toBe('Over ₹500, up to ₹1,000');
    expect(priceBand({ sales: 30_000, qty: 1 })[1]).toBe('Up to ₹300');
    expect(priceBand({ sales: 500_001, qty: 1 })[1]).toBe('Over ₹5,000');
  });
});

describe('money', () => {
  it('adds the ways of paying up to the card on the Sales tab', () => {
    day();
    const days = modeDays(s(), now);
    for (const m of paymentModes(s(), now)) expect(sum(days, (r) => r[m.mode]), m.mode).toBe(m.net);
    expect(sum(days, (r) => r.total)).toBe(sum(salesRegister(s(), now), (r) => r.total ?? 0) - sum(returnsRegister(s(), now), (r) => r.total));
  });

  it('counts cash and bank money of customers as the books do, and nothing else', () => {
    day();
    s().recordMoney({ direction: 'in', mode: 'upi', amount: 10_000, account: 'debtors', partyId: 'c-sunita', staffId: OWNER, text: 'Udhaar' });
    s().recordMoney({ direction: 'in', mode: 'cash', amount: 50_000, account: 'customer_advance', partyId: 'c-amit', staffId: OWNER, text: 'Advance' });
    const before = moneyDays(moneyRows(allVouchers(s()), now))[0]!;
    s().recordMoney({ direction: 'out', mode: 'cash', amount: 30_000, account: 'rent', staffId: OWNER, text: 'Rent' });
    const after = moneyDays(moneyRows(allVouchers(s()), now))[0]!;
    expect(after).toEqual(before);
    expect(after).toMatchObject({ udhaarBank: 10_000, advanceCash: 50_000, returnCash: -169_900, billBank: 89_900 });
    expect(after.cash - 30_000).toBe(books().get('cash'));
    expect(after.bank).toBe(books().get('bank'));
  });
});

describe('profit', () => {
  it('lists what was sold below cost with the loss of the old report', () => {
    day();
    const lines = linesBelowCost(facts());
    expect(lines).toHaveLength(1);
    expect(minus(sum(lines, (f) => f.profit))).toBe(sum(belowCost(s().bills, now), (x) => x.loss));
  });

  it('splits the discount by how it was given, and loses none', () => {
    const f = (x: Partial<SaleFact>): SaleFact => ({ kind: 'sale', billId: 'a', discount: 0, billShare: 0, profit: 100, qty: 1, sales: 1, listValue: 1_000, taxable: 1, tax: 0, ...x }) as SaleFact;
    const list = [f({ discount: 50, billShare: 20, offer: 'Diwali' }), f({ discount: 30, billShare: 30, offer: 'Diwali' }), f({ billId: 'b', discount: 7, billShare: 7 }), f({ kind: 'return', profit: -100, qty: -1 })];
    expect(discountKinds(list)).toEqual([
      { key: 'offer Diwali', label: 'Offer: Diwali', bills: 1, discount: 50, profit: 200 }, { key: 'pair', label: 'Price of a pair made lower', bills: 1, discount: 30, profit: 200 },
      { key: 'bill', label: 'Discount on the whole bill', bills: 1, discount: 7, profit: 100 },
    ]);
    expect(sum(discountKinds(list), (r) => r.discount)).toBe(totalFacts(list).discount);
    expect(offersUsed(list)).toMatchObject([{ label: 'Diwali', bills: 1, given: 50, pairs: 2 }]);
  });
});

describe('stock', () => {
  it('knows for each lot what was sold, came back and is left', () => {
    day();
    const states = lotStates(s());
    const stock = stockByBatch(s().movements);
    for (const [id, n] of stock) expect(sum(states.filter((x) => x.batchId === id), (x) => x.left)).toBe(n);
    expect(states.find((x) => x.batchId === MOJDI && x.sold > 0)).toMatchObject({ sold: 4, back: 2 });
    expect(sum(states, (x) => x.taxable)).toBe(minus(books().get('sales')));
    expect(sum(states, (x) => x.taxable - x.cost!)).toBe(totalFacts(facts()).profit);
  });

  it('tells what sells and how long the stock lasts', () => {
    day();
    const month = { from: quickPeriod('month').from.slice(0, 4) + '-01-01', to: today };
    const rows = itemRows(s(), lotStates(s()), facts(month), month, '', today);
    expect(sum(rows, (r) => r.sold)).toBe(totalFacts(facts()).pairs);
    expect(sum(rows, (r) => r.left)).toBe([...stockByBatch(s().movements).values()].reduce((a, b) => a + b, 0));
    expect(sum(rows, (r) => r.leftCost)).toBe(sum(stockAge(s()).bands, (b) => b.cost));
    expect(sum(rows, (r) => r.leftValue)).toBe(sum(stockAge(s()).bands, (b) => b.selling));
    const mojdi = rows.find((r) => r.item.startsWith('RM-201'))!;
    expect(mojdi).toMatchObject({ sold: 2, lastSold: today, firstIn: '2026-09-20' });
    expect(mojdi.through).toBe(sellThrough(2, mojdi.left));
    expect(sellThrough(0, 0)).toBeNull();
    expect(sellThrough(3, -1)).toBe(100);
  });

  it('counts the speed of a new design from the day it came', () => {
    const d = { ...s(), batches: s().batches.map((b) => ({ ...b, receivedAt: `${b.id === POLISH ? '2026-06-20' : '2026-01-01'}T12:00:00` })) };
    const f = (designId: string, qty: number) => ({ kind: 'sale', designId, design: designId, category: '', qty, sales: qty }) as SaleFact;
    const list = [f('d-AC-901', 5), f('d-RM-201', 2)];
    const rows = itemRows(d, lotStates(d), list, { from: '2026-04-01', to: '2026-06-29' }, '', '2026-06-29');
    // 10 left, 5 sold in the 10 days since it came
    expect(rows.find((r) => r.id === 'd-AC-901')).toMatchObject({ lasts: 20, speed: 'Fast' });
    // 36 left, 2 sold in 90 days
    expect(rows.find((r) => r.id === 'd-RM-201')).toMatchObject({ lasts: 1620, speed: 'Slow' });
    expect(rows.find((r) => r.id === 'd-SD-501')).toMatchObject({ lasts: null, speed: 'Not selling' });
  });

  it('puts the designs with 80% of the sales in class A', () => {
    const f = (id: string, sales: number) => ({ kind: 'sale', billId: id, designId: id, design: id, category: 'x', qty: 1, sales, taxable: sales, tax: 0, discount: 0, listValue: 0, profit: 0 }) as SaleFact;
    const rows = abc([f('a', 700), f('b', 150), f('c', 100), f('d', 50), f('e', -30)]);
    expect(rows.map((r) => [r.id, r.grade, r.share, r.upTo])).toEqual([['a', 'A', 70, 70], ['b', 'A', 15, 85], ['c', 'B', 10, 95], ['d', 'C', 5, 100], ['e', 'C', -3, 100]]);
  });

  it('shows the share of each size in sales and in stock', () => {
    day();
    const rows = sizeCurve(s(), lotStates(s()), facts(), '');
    expect(sum(rows, (r) => r.sold)).toBe(totalFacts(facts()).pairs);
    const mojdi = rows.filter((r) => r.category === 'mojdi');
    expect(mojdi.map((r) => r.size)).toEqual(['6', '7', '8', '9', '10', '11']);
    expect(mojdi.find((r) => r.size === '8')!.soldShare).toBe(100);
    expect(Math.round(sum(mojdi, (r) => r.leftShare))).toBe(100);
  });

  it('follows every pair of a lot: sold, sent back, left or other', () => {
    day();
    const year = { from: '2026-01-01', to: '2099-01-01' };
    const lots = lotRows(s(), lotStates(s()), year);
    expect(sum(lots, (r) => r.value)).toBe(sum(s().batches, (b) => b.landedCost * b.qtyReceived));
    for (const l of lots) expect(l.sold + l.toVendor + l.left + l.other).toBe(l.bought);
    // One pair came back damaged
    expect(sum(lots, (r) => r.other)).toBe(1);
    const vendors = vendorRows(lots);
    expect(sum(vendors, (r) => r.bought)).toBe(sum(lots, (r) => r.bought));
    expect(sum(vendors, (r) => r.profit)).toBe(totalFacts(facts()).profit);
    expect(lotRows(s(), lotStates(s()), { from: '2026-09-20', to: '2026-09-20' }).map((r) => r.lotNo)).toEqual([6, 3]);
  });
});

describe('people', () => {
  it('works out pairs per bill and average bill of a salesperson', () => {
    day();
    const priya = sellers(facts(), (id) => id).find((r) => r.key === 'st-priya')!;
    expect(priya).toMatchObject({ bills: 3, pairs: 2, returned: 2, sales: 160_000 + 89_900 + 40_000 - 80_000 - 89_900 });
    expect(priya.averageBill).toBe(Math.round(priya.sales / 3));
    expect(priya.pairsPerBill).toBe(0.67);
  });

  it('counts a discount for every pair asked, and allowed only after a yes', () => {
    const a: Approval = { id: 'x', at: '', locationId: '', askedBy: '', reason: 'below_floor', qty: 2, list: 1_000, asked: 700, given: 800, status: 'countered' };
    expect([discountOf(a, 'asked'), discountOf(a, 'given')]).toEqual([600, 400]);
    expect(discountOf({ ...a, status: 'rejected' }, 'given')).toBeNull();
    expect(discountOf({ ...a, reason: 'bill_discount', asked: 50 }, 'asked')).toBe(50);
    expect(discountOf({ ...a, reason: 'cancel_bill' }, 'asked')).toBeNull();
    expect(approvalsOf([{ id: 'r', createdAt: new Date().toISOString(), expiresAt: '2020', requestedBy: 'st-priya', approverRole: 'owner', reason: 'below_floor', qty: 1, listPrice: 9, floorPrice: 5, landedCost: 1, asked: 4, discountPercent: 1, status: 'pending' }], [], 'loc', now)).toMatchObject([{ status: 'expired', given: null }]);
  });

  it('adds cash differences up to the books', () => {
    day();
    s().closeShift('st-priya', {}, 900_000);
    const shifts = closedShifts(s().shifts, 'loc-main', now);
    const people = cashByPerson(shifts);
    expect(sum(shifts, (r) => r.difference)).toBe(minus(books().get('cash_difference')));
    expect(people).toMatchObject([{ id: 'st-priya', shifts: 1, shortTimes: 1, overTimes: 0, net: people[0]!.short }]);
    expect(people[0]!.net).toBeLessThan(0);
  });
});

describe('customers and dues', () => {
  it('finds a customer by the number on the bill, and tells new from returning', () => {
    const { a } = day();
    const history = buyerHistory(s());
    expect(history.map((h) => h.key).sort()).toEqual(['9999900000', 'c-amit', 'c-sunita']);
    expect(history.find((h) => h.key === 'c-amit')).toMatchObject({ bills: 1, spent: a.total - 80_000 });
    const top = topBuyers(facts(), history, s().parties);
    expect(top.map((r) => r.label)).toEqual(expect.arrayContaining(['Amit Joshi', 'Sunita Verma', '9999900000', 'No name or number']));
    const old = history.map((h) => (h.key === 'c-amit' ? { ...h, first: '2020-01-01T10:00:00.000Z' } : h));
    expect(newAgainstReturning(facts(), old, s().parties, now).map((r) => [r.label, r.people])).toEqual([['New customers', 2], ['Came again', 1], ['No name or number', 0]]);
    // Bills of someone who was deleted belong to nobody
    expect(buyerHistory(s(), new Set([a.id])).map((h) => h.key)).not.toContain('c-amit');
  });

  it('lists who was not here for so many days', () => {
    const history = [{ key: 'c-amit', first: '2026-01-01T10:00:00', seen: '2026-03-01T10:00:00', bills: 2, spent: 5 }, { key: '9999900000', first: '2026-04-20T10:00:00', seen: '2026-04-20T10:00:00', bills: 1, spent: 9 }];
    expect(notSeen(history, s().parties, 60, '2026-04-30')).toMatchObject([{ name: 'Amit Joshi', days: 60, seen: '2026-03-01' }]);
    expect(notSeen(history, s().parties, 10, '2026-04-30').map((r) => r.mobile)).toEqual(['9999900000', '9811100002']);
  });

  it('ages udhaar oldest first and adds up to the books', () => {
    const v = (at: string, amount: number, partyId = 'c-sunita', account: 'debtors' | 'customer_advance' = 'debtors'): Voucher => ({ id: at + amount, at: `${at}T10:00:00`, kind: 'journal', text: '', lines: [{ account, amount, partyId }] });
    const list = [v('2026-01-01', 100), v('2026-03-10', 200), v('2026-04-25', 50), v('2026-04-26', -130), v('2026-04-01', -40, 'c-amit'), v('2026-04-02', -500, 'c-sunita', 'customer_advance')];
    const rows = dueRows(list, new Date('2026-04-30T12:00:00'));
    expect(rows).toEqual([
      { partyId: 'c-sunita', owed: 220, d30: 50, d60: 170, d90: 0, older: 0, days: 51, advance: 500 },
      { partyId: 'c-amit', owed: -40, d30: 0, d60: 0, d90: 0, older: 0, days: 0, advance: 0 },
    ]);
    day();
    expect(sum(dueRows(allVouchers(s())), (r) => r.owed)).toBe(books().get('debtors'));
  });

  it('ages what we owe vendors by the lot, and adds up to the books', () => {
    const vendorId = s().parties.find((p) => p.kind === 'vendor')!.id;
    const design = s().designs[0]!;
    s().receivePurchase({
      kind: 'purchase', vendorId, receivedOn: today, freight: 500, packing: 0, otherCharges: 0, gst: 1_000,
      lines: [{ designId: design.id, size: '6', colour: 'Blue', qty: 2, unitCost: 10_000, listPrice: 50_000, mrp: 50_000, floorPrice: 20_000 }],
    }, OWNER);
    s().recordMoney({ direction: 'out', mode: 'upi', amount: 5_000, account: 'creditors', partyId: vendorId, staffId: OWNER, text: 'Paid' });
    const rows = vendorDues(allVouchers(s()), s().purchases, today);
    expect(rows).toMatchObject([{ partyId: vendorId, owed: 16_000, d30: 16_000, bills: 1, credit: 0, days: 0 }]);
    expect(sum(rows, (r) => r.owed)).toBe(minus(books().get('creditors')));
    s().recordMoney({ direction: 'out', mode: 'upi', amount: 20_000, account: 'creditors', partyId: vendorId, staffId: OWNER, text: 'Advance' });
    expect(vendorDues(allVouchers(s()), s().purchases, today)).toMatchObject([{ owed: -4_000, credit: 4_000, bills: 0 }]);
    expect(dayOf(new Date().toISOString())).toBe(today);
  });
});
