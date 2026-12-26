import { beforeEach, describe, expect, it } from 'vitest';
import { accountTotals, partyBalance } from '../domain/ledger';
import { receiveJob, closeJob, useKarigar } from './karigarStore';
import { deleteCustomer } from './customersStore';
import { books } from './moneyRules';
import { freeByBatch, publicCatalog } from './online';
import { resetModuleStores } from './moduleStore';
import { checkOrderPrice, isCovered, orderAlert, orderMessage, orderMoney, type Order } from './orders';
import {
  applyDecisions, askPrice, bookOrder, cancelOrder, deliverOrder, getOrder, planDelivery, priceSettled, receiveOrderPairs, refundAdvance, sendToKarigar, stageOf, takeAdvance, takeFromStock, useOrders,
  type BookItem, type BookOrderInput,
} from './ordersStore';
import { addDays } from './payables';
import { localDay } from './purchase';
import { stockByBatch } from './selectors';
import { useApprovals, useData } from './store';

const s = () => useData.getState();
const today = localDay();
const groom: BookItem = { person: 'Rohan', size: '9', designId: 'd-WM-101', colour: 'Maroon', details: 'Name in gold', price: 320_000 };
const kid: BookItem = { person: 'Pihu', size: '', footMm: 172, designId: 'd-KD-601', colour: 'Red', details: '', price: 59_900 };
const book = (extra: Partial<BookOrderInput> = {}) =>
  bookOrder({
    customer: { mobile: '9822200001', name: 'Meena Shah' }, occasion: 'Wedding', functionDate: addDays(today, 20), readyBy: addDays(today, 15),
    note: '', items: [groom, kid], advance: 100_000, pay: { how: 'cash' }, staffId: 'st-priya', ...extra,
  });
const money = (o: Order) => orderMoney(getOrder(o.id), books(), s().bills);
const ready = (o: Order) => receiveOrderPairs({ orderId: o.id, vendorId: 'vn-1', costs: Object.fromEntries(o.items.map((i) => [i.id, 20_000])), gst: 0, staffId: 'st-manager' });
function allRight() {
  const all = books();
  for (const v of all) expect(v.lines.reduce((a, l) => a + l.amount, 0), v.text).toBe(0);
  const stock = stockByBatch(s().movements);
  expect(accountTotals(all).get('stock')).toBe(s().batches.reduce((a, b) => a + (stock.get(b.id) ?? 0) * b.landedCost, 0));
}

beforeEach(() => {
  s().resetDemo();
  resetModuleStores();
  useApprovals.setState({ requests: [] });
  s().openShift('st-priya', 1_000_000);
});

describe('order', () => {
  it('goes from booking to the final bill, using the advance', () => {
    const o = book();
    expect(stageOf(o)).toBe('booked');
    expect(money(o)).toMatchObject({ total: 379_900, taken: 100_000, balance: 279_900 });
    const customer = s().parties.find((p) => p.id === o.customerId)!;
    expect(customer.sizes).toEqual({ Rohan: '9' });
    takeAdvance(o.id, 50_000, { how: 'upi' }, 'st-arjun');

    const shelf = s().variants.find((v) => v.id === 'v-WM-101-9')!;
    ready(o);
    expect(s().variants.find((v) => v.id === 'v-WM-101-9')).toEqual(shelf); // ordinary pairs keep their price
    expect(stageOf(o)).toBe('ready');
    expect(() => deliverOrder({ orderId: o.id, extra: 0, payments: [{ mode: 'cash', amount: 1 }], staffId: 'st-arjun' })).toThrow(/The balance is ₹2,299.00/);
    const bill = deliverOrder({ orderId: o.id, extra: 0, payments: [{ mode: 'cash', amount: 129_900 }, { mode: 'upi', amount: 100_000 }], staffId: 'st-arjun' });
    expect(bill).toMatchObject({ channel: 'order', orderId: o.id, total: 379_900 });
    expect(bill.payments[0]).toMatchObject({ mode: 'advance', amount: 150_000 });
    expect(bill.lines[0]!.salespersonId).toBe('st-priya');
    expect(stageOf(o)).toBe('delivered');
    expect(partyBalance(books(), o.customerId)).toBe(0);
    allRight();
    // A cancelled bill gives the advance and the pairs back to the order
    s().cancelBill(bill.id, 'Wrong payment', 'st-owner');
    expect(stageOf(o)).toBe('ready');
    expect(money(o).left).toBe(150_000);
    allRight();
  });

  it('refuses bad input and writes nothing', () => {
    expect(() => book({ customer: { mobile: '123', name: 'X' } })).toThrow(/Mobile/);
    expect(() => book({ readyBy: addDays(today, 21) })).toThrow(/before the function/);
    expect(() => book({ functionDate: addDays(today, -1), readyBy: addDays(today, -2) })).toThrow(/already over/);
    expect(() => book({ items: [{ ...groom, size: '' }] })).toThrow(/size or the foot length/);
    expect(() => book({ advance: 379_901 })).toThrow(/left to pay/);
    expect(useOrders.getState().orders).toHaveLength(0);
    expect(s().parties.some((p) => p.mobile === '9822200001')).toBe(false);
    expect(s().vouchers).toHaveLength(0);
  });

  it('can use a pair from the shelf, once', () => {
    const o = book({ items: [groom], advance: 0 });
    takeFromStock(o.id, o.items[0]!.id, 'st-priya');
    expect(stageOf(getOrder(o.id))).toBe('ready');
    for (let n = 0; n < 3; n++) {
      const x = book({ items: [groom], advance: 0 });
      takeFromStock(x.id, x.items[0]!.id, 'st-priya');
    }
    const last = book({ items: [groom], advance: 0 });
    expect(() => takeFromStock(last.id, last.items[0]!.id, 'st-priya')).toThrow(/No free pair/); // four pairs, all promised
  });

  it('keeps its pairs from every other sale until it is delivered or cancelled', () => {
    const o = book();
    ready(o);
    const mine = s().batches.filter((b) => b.lotNo === Math.max(...s().batches.map((x) => x.lotNo)));
    const free = (id: string) => freeByBatch(s().movements, [], 'loc-main', Date.now()).get(id);
    expect(mine.map((b) => free(b.id))).toEqual([0, 0]);
    expect(freeByBatch(s().movements, [], 'loc-main', Date.now(), undefined, { shelfOnly: true }).get(mine[0]!.id)).toBe(1); // may move to another store
    const plan = planDelivery(o, 0, 'st-priya');
    const sale = {
      shiftId: 'x', createdBy: 'st-priya', priceMode: 'inclusive' as const, docType: plan.bill.docType, lines: plan.lines, listTotal: plan.bill.listTotal,
      lineDiscount: 0, billDiscount: 0, taxable: plan.bill.taxable, tax: plan.bill.tax, cgst: plan.bill.cgst, sgst: plan.bill.sgst, igst: 0,
      byRate: plan.bill.byRate, roundOff: 0, total: plan.bill.total, profit: 0, payments: [{ mode: 'upi' as const, amount: plan.bill.total }],
    };
    expect(() => s().saveBill(sale)).toThrow(/kept for a wedding order/);
    expect(publicCatalog(s(), ['d-WM-101', 'd-KD-601'], [], Date.now()).flatMap((d) => d.sizes).some((x) => x.colour.includes('order'))).toBe(false);
    expect(() => deleteCustomer(o.customerId, 'st-owner')).toThrow(/still open/);
    cancelOrder({ orderId: o.id, reason: 'Wedding moved', refund: 100_000, pay: { how: 'cash' }, staffId: 'st-manager' });
    expect(mine.map((b) => free(b.id))).toEqual([1, 1]);
    deleteCustomer(o.customerId, 'st-owner');
    expect(getOrder(o.id).items.map((i) => i.person)).toEqual(['Pair 1', 'Pair 2']);
  });
  it('is made by a karigar, who is owed the wage', () => {
    const o = book();
    const rates = { [o.items[0]!.id]: 70_000, [o.items[1]!.id]: 20_000 };
    const send = (dueOn: string, staffId = 'st-manager') => sendToKarigar({ orderId: o.id, karigarId: 'vn-1', dueOn, rates, advance: 0, pay: { how: 'cash' }, staffId });
    expect(() => send(addDays(today, 25))).toThrow(/after the function/);
    expect(() => send(addDays(today, 10), 'st-priya')).toThrow(/owner or a manager/);
    const job = send(addDays(today, 10));
    expect(stageOf(o)).toBe('karigar');
    expect(() => book({ orderId: o.id, advance: 0 })).toThrow(/moved on/);
    expect(() => cancelOrder({ orderId: o.id, reason: 'Called off', refund: 0, pay: { how: 'cash' }, staffId: 'st-owner' })).toThrow(/Close the job/);
    receiveJob({ jobId: job.id, lines: job.lines.map((l) => ({ lineId: l.id, good: 1, rejected: 0 })), material: [], chargeRejected: false, cutAdvance: 0 }, 'st-manager');
    expect(useKarigar.getState().jobs[0]!.closedAt).toBeTruthy();
    expect(stageOf(o)).toBe('ready');
    expect(partyBalance(books(), 'vn-1')).toBe(-90_000);
    expect(() => closeJob({ jobId: job.id, returned: [], chargeLost: false, reason: '', staffId: 'st-owner' })).toThrow(/closed/);
    allRight();
  });
});

describe('price rules', () => {
  it('a big discount waits for the phone, before any advance', () => {
    const cheap = [{ ...groom, price: 270_000 }]; // 15.6%, above the floor
    expect(() => book({ items: cheap })).toThrow(/needs approval/);
    const o = book({ items: cheap, advance: 0 });
    expect(priceSettled(o)).toBe(false);
    expect(() => takeAdvance(o.id, 1_000, { how: 'cash' }, 'st-priya')).toThrow(/approval/);
    expect(() => ready(o)).toThrow(/approval/);
    askPrice(o.id, 0, 'st-priya');
    expect(() => askPrice(o.id, 0, 'st-priya')).toThrow(/Already waiting/);
    const r = useApprovals.getState().requests[0]!;
    expect(r).toMatchObject({ asked: 50_000, listPrice: 320_000 });
    useApprovals.getState().decide(r.id, 'countered', 40_000, 'st-owner');
    applyDecisions();
    expect(priceSettled(getOrder(o.id))).toBe(false);
    const changed = book({ orderId: o.id, items: [{ ...cheap[0]!, price: 280_000 }], advance: 0 });
    expect(priceSettled(changed)).toBe(true);
    // The approval does not move to other pairs
    expect(book({ orderId: o.id, items: [{ ...kid, price: 25_000 }], advance: 0 }).approval).toBeUndefined();
  });

  it('judges a further discount at delivery by the person giving it', () => {
    const o = book({ items: [groom], advance: 0 });
    ready(o);
    const deliver = (extra: number) => {
      const total = planDelivery(getOrder(o.id), extra, 'st-arjun').bill.total;
      return deliverOrder({ orderId: o.id, extra, payments: [{ mode: 'cash', amount: total }], staffId: 'st-arjun' });
    };
    expect(() => deliver(30_000)).toThrow(/needs approval/); // 9.4%, Arjun may give 8%
    askPrice(o.id, 30_000, 'st-arjun');
    useApprovals.getState().decide(useApprovals.getState().requests[0]!.id, 'approved', 30_000, 'st-manager');
    applyDecisions();
    expect(deliver(30_000)).toMatchObject({ total: 290_000, billDiscount: 30_000 });
    allRight();
  });

  it('only the owner covers a price below the floor', () => {
    const items = [{ listPrice: 100_000, price: 60_000, floor: 80_000 }];
    const check = checkOrderPrice(items, 0, { role: 'salesperson', maxDiscountPercent: 10 });
    expect(check).toMatchObject({ status: 'needs_approval', approver: 'owner', reason: 'below_floor', off: 40_000, percent: 40 });
    expect(isCovered(check, { requestId: 'r', by: 'm', off: 40_000, owner: false })).toBe(false);
    expect(isCovered(check, { requestId: 'r', by: 'o', off: 40_000, owner: true })).toBe(true);
    expect(checkOrderPrice([{ ...items[0]!, price: 120_000 }], 0, { role: 'salesperson', maxDiscountPercent: 0 })).toMatchObject({ status: 'ok', off: 0 });
  });
});

describe('cancelling', () => {
  it('gives part of the advance back and keeps the rest, by a senior with a reason', () => {
    const o = book();
    const cancel = (refund: number, reason = 'Wedding postponed', staffId = 'st-manager') => cancelOrder({ orderId: o.id, reason, refund, pay: { how: 'cash' }, staffId });
    expect(() => cancel(0, 'x')).toThrow(/reason/);
    expect(() => cancel(0, 'Postponed', 'st-priya')).toThrow(/owner or a manager/);
    expect(() => cancel(100_001)).toThrow(/between/);
    cancel(60_000);
    expect(stageOf(getOrder(o.id))).toBe('cancelled');
    expect(getOrder(o.id).cancelled).toMatchObject({ refunded: 60_000, kept: 40_000 });
    expect(partyBalance(books(), o.customerId)).toBe(0);
    expect(accountTotals(books()).get('other_income')).toBe(-40_000);
    expect(() => refundAdvance(o.id, 1, { how: 'cash' }, 'st-owner')).toThrow(/₹0.00 of advance/);
    expect(() => cancel(0)).toThrow(/already cancelled/);
    allRight();
  });
});

it('warns against the function date and writes the right message', () => {
  const o = book();
  const at = (days: number) => addDays(today, days);
  expect(orderAlert(o, 'booked', today)).toBeNull();
  expect(orderAlert(o, 'booked', at(13))).toEqual({ level: 'soon', text: 'Must be ready in 2 days' });
  expect(orderAlert(o, 'karigar', at(16))).toEqual({ level: 'late', text: 'Late by 1 day, function in 4 days' });
  expect(orderAlert(o, 'ready', at(18))!.text).toMatch(/call the customer/);
  expect(orderAlert(o, 'delivered', at(30))).toBeNull();
  const c = s().parties.find((p) => p.id === o.customerId)!;
  expect(orderMessage(o, 'booked', money(o), c, s().settings)).toMatch(/advance received ₹1,000. Balance to pay: ₹2,799/);
  expect(orderMessage(o, 'ready', money(o), c, s().settings)).toMatch(/pairs are ready/);
});
