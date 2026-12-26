import { beforeEach, describe, expect, it } from 'vitest';
import { useTransfers } from './transfersStore';
import { accountTotals } from '../domain/ledger';
import { allVouchers } from './books';
import { deleteCustomer, matchSegment, messageCustomer, personalDataRows, recordConsent, saveCustomer, startCampaign, useCustomers } from './customersStore';
import { searchCustomers } from './customers';
import { resetModuleStores } from './moduleStore';
import { freeByBatch, publicCatalog, trackOrder } from './online';
import { acceptOrder, billOrder, cancelOwnOrder, placeOrder, publishAll, rejectOrder, saveOnlineConfig, setPublished, useOnline } from './onlineStore';
import { stockByBatch } from './selectors';
import { useCounter, useData } from './store';

const s = () => useData.getState();
const orders = () => useOnline.getState().orders;
const catalog = () => publicCatalog(s(), useOnline.getState().published, orders(), Date.now());
const VARIANT = 'v-WM-101-8'; // lots 1 and 4, two pairs each, ₹3,200
const buyer = { name: 'Neha Shah', mobile: '9822200001', method: 'store' as const, address: '', note: '', consent: false };
function place(qty = 1, over: Partial<typeof buyer> = {}, variantId = VARIANT) {
  const seen = catalog().flatMap((d) => d.sizes).find((x) => x.variantId === variantId)!.price;
  const r = placeOrder({ ...buyer, ...over, cart: [{ variantId, qty, seen }] });
  if (!('order' in r)) throw new Error(r.problems.join());
  return r.order;
}
const free = () => freeByBatch(s().movements, orders(), 'loc-main', Date.now());

beforeEach(() => {
  s().resetDemo();
  resetModuleStores();
  publishAll('st-owner');
});

describe('catalog', () => {
  it('starts empty and never holds private numbers', () => {
    const text = JSON.stringify(catalog());
    for (const word of ['landedCost', 'floorPrice', 'free', 'qty', 'vendor', '180000', '260000']) expect(text).not.toContain(word);
    expect(Object.keys(catalog()[0]!.sizes[0]!).sort()).toEqual(['colour', 'mrp', 'price', 'size', 'stores', 'variantId']);
    resetModuleStores();
    expect(catalog()).toEqual([]);
  });
  it('is changed only by the owner or a manager', () => {
    expect(() => setPublished('d-WM-101', false, 'st-priya')).toThrow(/Only the owner or a manager/);
    setPublished('d-WM-101', false, 'st-manager');
    expect(catalog().some((d) => d.id === 'd-WM-101')).toBe(false);
  });
  it('does not offer a lot whose floor is above the price', () => {
    useData.setState({ variants: s().variants.map((v) => (v.id === VARIANT ? { ...v, listPrice: 270_000 } : v)) });
    // Only lot 1 (floor ₹2,600) can be sold at ₹2,700.
    expect(() => place(3)).toThrow(/do not have/);
    expect(place(2).total).toBe(540_000);
  });
});

describe('ordering', () => {
  it('reads price and stock again and orders nothing when they moved', () => {
    const r = placeOrder({ ...buyer, cart: [{ variantId: VARIANT, qty: 5, seen: 100 }] });
    expect(r).toMatchObject({ cart: [{ qty: 1, seen: 320_000 }] });
    expect(orders()).toHaveLength(0);
    expect(() => placeOrder({ ...buyer, mobile: '123', cart: [{ variantId: VARIANT, qty: 1, seen: 320_000 }] })).toThrow(/10-digit/);
    expect(() => place(1, { method: 'delivery' as never })).toThrow(/Delivery is not available/);
  });
  it('shows an order only with its own mobile', () => {
    const o = place();
    expect(trackOrder(s(), orders(), o.no.toLowerCase(), buyer.mobile, Date.now())?.status).toBe('new');
    expect(trackOrder(s(), orders(), o.no, '9822200002', Date.now())).toBeNull();
    expect(JSON.stringify(trackOrder(s(), orders(), o.no, buyer.mobile, Date.now()))).not.toContain(buyer.name);
    expect(() => cancelOwnOrder(o.no, '9822200002')).toThrow(/not found/);
    cancelOwnOrder(o.no, buyer.mobile);
    expect(orders()[0]!.status).toBe('cancelled');
  });
  it('stops one mobile from flooding the shop', () => {
    place(); place(); place();
    expect(() => place()).toThrow(/waiting for the shop/);
  });
});

describe('accept and bill', () => {
  it('keeps pairs aside until the time is over', () => {
    const o = place(3);
    acceptOrder(o.id, 'st-priya');
    expect(free().get('b-WM-101-8-L1')).toBe(0);
    expect(free().get('b-WM-101-8-L4')).toBe(1);
    const other = place(1);
    acceptOrder(other.id, 'st-priya');
    expect(catalog().find((d) => d.id === 'd-WM-101')!.sizes.find((x) => x.variantId === VARIANT)!.stores).toEqual([]);
    const later = Date.now() + 25 * 3_600_000;
    expect(freeByBatch(s().movements, orders(), 'loc-main', later).get('b-WM-101-8-L1')).toBe(2);
    expect(() => billOrder({ id: o.id, mode: 'upi', staffId: 'st-priya' }, later)).toThrow(/moved on/);
    acceptOrder(o.id, 'st-priya', later);
  });
  it('does not let a transfer take pairs kept for an online order', () => {
    acceptOrder(place(3).id, 'st-priya'); // 4 in the main store, so 1 is free
    const t = useTransfers.getState();
    const id = t.request({ from: 'loc-main', to: 'loc-godown', note: '', lines: [{ variantId: VARIANT, qty: 2 }] }, 'st-priya').id;
    t.setPicked(id, { count: { [VARIANT]: 2 }, scans: {} });
    expect(() => t.dispatch(id, '', 'st-owner')).toThrow(/only 1 here/);
    t.setPicked(id, { count: { [VARIANT]: 1 }, scans: {} });
    t.dispatch(id, '', 'st-owner');
  });
  it('bills the oldest lots, once, with cash only in an open shift', () => {
    const o = place(3, { consent: true });
    expect(() => billOrder({ id: o.id, mode: 'cash', staffId: 'st-priya' })).toThrow(/moved on/);
    acceptOrder(o.id, 'st-priya');
    expect(() => billOrder({ id: o.id, mode: 'cash', staffId: 'st-priya' })).toThrow(/Open the shift/);
    expect(s().bills).toHaveLength(0);
    expect(s().parties.some((p) => p.mobile === buyer.mobile)).toBe(false);
    s().openShift('st-priya', 0);
    const bill = billOrder({ id: o.id, mode: 'cash', staffId: 'st-priya', expected: o.total });
    expect(bill).toMatchObject({ channel: 'online', total: 960_000, orderId: o.id });
    expect(bill.lines.map((l) => [l.batchId, l.qty])).toEqual([['b-WM-101-8-L1', 2], ['b-WM-101-8-L4', 1]]);
    expect(stockByBatch(s().movements, 'loc-main').get('b-WM-101-8-L4')).toBe(1);
    expect(free().get('b-WM-101-8-L4')).toBe(1);
    expect(s().parties.find((p) => p.id === bill.customerId)).toMatchObject({ name: 'Neha Shah', marketingConsent: true });
    expect(accountTotals(allVouchers(s())).get('cash')).toBe(960_000);
    expect(() => billOrder({ id: o.id, mode: 'cash', staffId: 'st-priya' })).toThrow(/moved on/);
  });
  it('honours the agreed price after a rise and says so when the floor is in the way', () => {
    const o = place();
    useData.setState({
      variants: s().variants.map((v) => (v.id === VARIANT ? { ...v, listPrice: 400_000 } : v)),
      batches: s().batches.map((b) => (b.variantId === VARIANT ? { ...b, mrp: 400_000 } : b)),
    });
    acceptOrder(o.id, 'st-priya');
    expect(billOrder({ id: o.id, mode: 'upi', staffId: 'st-priya' }).total).toBe(320_000);
    useData.setState({ batches: s().batches.map((b) => (b.variantId === VARIANT ? { ...b, floorPrice: 390_000 } : b)) });
    const dear = place();
    useOnline.setState({ orders: orders().map((x) => (x.id === dear.id ? { ...x, lines: [{ ...x.lines[0]!, price: 320_000 }] } : x)) });
    expect(() => acceptOrder(dear.id, 'st-priya')).toThrow(/owner's approval/);
  });
  it('needs a reason to reject, and frees the pairs', () => {
    const o = place(2);
    acceptOrder(o.id, 'st-priya');
    expect(() => rejectOrder(o.id, ' ', 'st-priya')).toThrow(/reason/);
    rejectOrder(o.id, 'Pair is damaged', 'st-priya');
    expect(free().get('b-WM-101-8-L1')).toBe(2);
    expect(trackOrder(s(), orders(), o.no, buyer.mobile, Date.now())?.reason).toBe('Pair is damaged');
    expect(() => saveOnlineConfig({ takingOrders: true, delivery: true, deliveryNote: '', holdHours: 0 }, 'st-owner')).toThrow(/168/);
  });
});

describe('customers', () => {
  const find = (q: string, role: 'salesperson' | 'owner') => searchCustomers(s().parties, q, role);
  it('gives a salesperson one customer at a time', () => {
    expect(find('', 'salesperson')).toHaveProperty('message');
    expect(find('98111', 'salesperson')).toHaveProperty('message');
    expect(find('9811100001', 'salesperson')).toMatchObject({ list: [{ id: 'c-sunita' }] });
    saveCustomer({ name: 'Sunita Rao', mobile: '9833300001', birthday: '', sizes: [] }, 'st-priya');
    expect(find('sunita', 'salesperson')).toMatchObject({ message: expect.stringMatching(/More than one/) });
    expect(find('Sunita Rao', 'salesperson')).toMatchObject({ list: [{ name: 'Sunita Rao' }] });
    expect((find('', 'owner') as { list: unknown[] }).list).toHaveLength(3);
    expect(() => matchSegment({}, 'st-priya')).toThrow(/Only the owner or a manager/);
    expect(() => personalDataRows('c-sunita', 'st-priya')).toThrow(/Only the owner or a manager/);
  });
  it('protects the mobile number and keeps credit terms', () => {
    const input = { id: 'c-sunita', name: 'Sunita V', mobile: '9811100009', birthday: '1990-12-05', sizes: [{ who: 'Papa', size: '9' }] };
    expect(() => saveCustomer(input, 'st-priya')).toThrow(/mobile number/);
    expect(saveCustomer({ ...input, mobile: '9811100001' }, 'st-priya')).toMatchObject({ creditLimit: 500_000, sizes: { Papa: '9' } });
    expect(matchSegment({ birthdayThisMonth: true }, 'st-owner').all).toHaveLength(new Date().getMonth() === 11 ? 1 : 0);
    expect(matchSegment({ size: '9', notSeenDays: 0 }, 'st-owner').all.map((f) => f.customer.id).sort()).toEqual(['c-amit', 'c-sunita']);
  });
  it('messages only people who said yes, once per campaign, and stops at once', () => {
    const c = startCampaign({ name: 'New stock', text: 'Namaste {name}, new pairs', segment: {} }, 'st-owner');
    expect(c.audience).toEqual(['c-sunita']);
    expect(messageCustomer(c.id, 'c-sunita', 'st-owner').text).toMatch(/^Namaste Sunita, new pairs[\s\S]*STOP/);
    expect(() => messageCustomer(c.id, 'c-sunita', 'st-owner')).toThrow(/already got/);
    const second = startCampaign({ name: 'Second', text: 'Namaste {name}, again', segment: {} }, 'st-owner');
    recordConsent('c-sunita', false, 'st-priya');
    expect(() => messageCustomer(second.id, 'c-sunita', 'st-owner')).toThrow(/does not want/);
    expect(useCustomers.getState().consents[0]).toMatchObject({ given: false, staffId: 'st-priya' });
  });
  it('deletes the person, keeps the bill, and refuses while money is open', () => {
    s().recordMoney({ direction: 'in', mode: 'upi', amount: 50_000, account: 'customer_advance', partyId: 'c-amit', text: 'Advance', staffId: 'st-owner' });
    expect(() => deleteCustomer('c-amit', 'st-owner')).toThrow(/still open/);
    const o = place();
    acceptOrder(o.id, 'st-priya');
    const bill = billOrder({ id: o.id, mode: 'upi', staffId: 'st-priya' });
    const id = bill.customerId!;
    expect(() => deleteCustomer(id, 'st-priya')).toThrow(/Only the owner or a manager/);
    const open = place();
    expect(() => deleteCustomer(id, 'st-owner')).toThrow(/order is still open/);
    cancelOwnOrder(open.no, buyer.mobile);
    deleteCustomer(id, 'st-owner');
    const gone = s().parties.find((p) => p.id === id)!;
    expect(gone.mobile).toBeUndefined();
    expect(JSON.stringify(gone)).not.toContain('Neha');
    expect(JSON.stringify(orders())).not.toContain(buyer.mobile);
    expect(s().bills).toHaveLength(1);
    // The same number later starts fresh, and a second deletion does not clash with the first.
    const again = saveCustomer({ name: 'Neha', mobile: buyer.mobile, birthday: '', sizes: [] }, 'st-priya');
    expect(matchSegment({}, 'st-owner').all.find((f) => f.customer.id === again.id)!.bills).toHaveLength(0);
    deleteCustomer(again.id, 'st-owner');
    expect(useCounter.getState().lines).toHaveLength(0);
  });
});
