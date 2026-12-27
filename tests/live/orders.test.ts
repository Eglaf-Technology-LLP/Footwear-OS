import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { useKarigar } from '../../src/data/karigarStore';
import { karigarMoney } from '../../src/data/karigarStore';
import { materialPools } from '../../src/data/karigar';
import { drawerCash, joinCorrections } from '../../src/data/moneyRules';
import { openBills } from '../../src/data/payables';
import { usePayables } from '../../src/data/payablesStore';
import type { Order } from '../../src/data/orders';
import { missingItems, planDelivery, priceSettled, useOrders, type BookOrderInput } from '../../src/data/ordersStore';
import { keptByBatch, stockByBatch } from '../../src/data/selectors';
import { useApprovals, useData } from '../../src/data/store';
import type { PartyKind } from '../../src/data/types';
import { EMPTY_PACKING, orderStatus, packTyped, sentByVariant } from '../../src/data/wholesale';
import { useWholesale } from '../../src/data/wholesaleStore';
import * as account from '../../src/live/account';
import * as karigar from '../../src/live/actions/karigar';
import * as orders from '../../src/live/actions/orders';
import { isOfficeSeries, makeOfficeSeries, nextOfficeSeries, settingsAt } from '../../src/live/actions/orderWork';
import * as wholesale from '../../src/live/actions/wholesale';
import { useLive, type Engine } from '../../src/live/engine';
import { useOutbox } from '../../src/live/outbox';
import { LiveShop, person, sellOne, unsent, vi } from './helpers';
import type { Login } from './server';

let shop: LiveShop;
let engine: Engine;
const cash = { how: 'cash' as const };
const home = { how: 'home' as const };
const data = () => useData.getState();
const snap = () => useLive.getState().snapshot!;
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const variant = (size: string, colour = 'Maroon') => data().variants.find((v) => v.size === size && v.colour === colour)!;
const stockOf = (size: string) => {
  const stock = stockByBatch(data().movements);
  return data().batches.filter((b) => b.variantId === variant(size).id).reduce((a, b) => a + (stock.get(b.id) ?? 0), 0);
};
const party = (name: string) => data().parties.find((p) => p.name === name)!;

async function as(login: Login, ...routes: string[]): Promise<void> {
  engine = await shop.open(login, ...routes);
  vi.spyOn(account, 'theEngine').mockReturnValue(engine);
}
const office = () => as(shop.owner, 'orders', 'wholesale', 'karigar');
const counter = () => as(shop.device, 'orders');
const loses = async (fn: string, work: () => Promise<unknown>) => {
  shop.lose.add(fn);
  await expect(work()).rejects.toThrow(/did not arrive/);
};

/** The first screen of the owner owes vendors and karigar what the page for vendor payments says, bill by bill. */
const vendorsAgree = async () => {
  await engine.want('payables');
  const live = usePayables.getState().live!;
  const joined = joinCorrections(live.books, live.corrections);
  const mine = data().parties.flatMap((p) => openBills(joined, 'creditors', p.id).bills.filter((b) => b.left > 0).map((b) => [p.name, b.left]));
  const { rows } = await shop.server.db.query<{ name: string; left_over: number }>('select p.name, o.left_over::int from public.businesses b, app.open_vendor_bills(b.id) o join public.parties p on p.id = o.party_id');
  expect(rows.map((r) => [r.name, r.left_over]).sort()).toEqual(mine.sort());
  expect(mine.length).toBeGreaterThan(0);
};

beforeAll(async () => {
  shop = await LiveShop.start();
  await office();
  const add = (kind: PartyKind, name: string, more = {}) => data().saveParty({ kind, name, ...more }, person('Asha').id);
  add('karigar', 'Salim', { mobile: '9810000001' });
  add('vendor', 'Leather House');
  add('broker', 'Bharat');
  add('transporter', 'VRL');
  add('retailer', 'Raj Shoes', { mobile: '9810000002', stateCode: '27', creditLimit: 5_000_000, creditDays: 30, priceList: 'A' });
  await engine.sync();
  await counter();
  data().openShift(person('Priya').id, 100_000);
  await engine.sync();
  expect(unsent()).toEqual([]);
}, 60_000);
afterAll(() => shop.server.db.close());
beforeEach(() => shop.lose.clear());

const booking = (over: Partial<BookOrderInput> = {}, price = 100_000): BookOrderInput => ({
  customer: { mobile: '9820000001', name: 'Meera' }, occasion: 'Wedding', functionDate: day(20), readyBy: day(15), note: '', advance: 0, pay: cash, staffId: person('Priya').id,
  items: [{ id: crypto.randomUUID(), person: 'Riya', size: '7', designId: data().designs[0]!.id, colour: 'Maroon', details: '', price }], ...over,
});
const order = (id: string): Order => useOrders.getState().orders.find((o) => o.id === id)!;

describe('wedding orders', () => {
  it('books at a counter with an advance, once, also when the answer is lost', async () => {
    await counter();
    const drawer = drawerCash()!;
    const input = booking({ advance: 30_000 });
    input.items[0]!.photo = 'data:image/png;base64,AAAA';
    await loses('book_order', () => orders.bookOrder(input));
    const { id } = await orders.bookOrder(input);
    expect(useOrders.getState().orders).toHaveLength(1);
    expect(order(id).live).toMatchObject({ stage: 'booked', taken: 30_000, left: 30_000 });
    expect(order(id).items[0]).toMatchObject({ hasPhoto: true, person: 'Riya' });
    expect(order(id).items[0]).not.toHaveProperty('photo');
    expect(await orders.orderPhotos(id)).toEqual({ [order(id).items[0]!.id]: 'data:image/png;base64,AAAA' });
    expect(party('Meera').sizes).toEqual({ Riya: '7' });
    expect(drawerCash()).toBe(drawer + 30_000);
    expect(await shop.booksDifference()).toBe(0);
  });

  it('keeps a pair of the stock, tells every counter, and delivers it with the next bill number', async () => {
    await counter();
    const id = useOrders.getState().orders[0]!.id;
    const item = order(id).items[0]!;
    await loses('hold_order_pair', () => orders.takeFromStock(id, item.id, person('Priya').id));
    await orders.takeFromStock(id, item.id, person('Priya').id);
    expect(order(id).live!.stage).toBe('ready');
    const batch = order(id).items[0]!.batchId!;
    expect(keptByBatch(data().settings.locationId).get(batch)).toBe(1);
    expect(keptByBatch(data().settings.locationId, { exceptOrder: id }).size).toBe(0);
    // Also where the page with orders was never opened.
    useOrders.setState({ orders: [], kept: [] });
    await as(shop.device);
    expect(keptByBatch(data().settings.locationId).get(batch)).toBe(1);

    await counter();
    const sold = sellOne('8');
    await engine.sync();
    const plan = planDelivery(order(id), 0, person('Priya').id);
    const left = plan.bill.total - 30_000;
    const input = { orderId: id, extra: 0, staffId: person('Priya').id, payments: [{ mode: 'cash' as const, amount: left - 10_000 }, { mode: 'upi' as const, amount: 10_000, reference: 'U1' }] };
    await expect(orders.deliverOrder({ ...input, payments: [{ mode: 'cash', amount: 100 }] })).rejects.toThrow(/The balance is ₹700\.00, but ₹1\.00 is entered/);
    await loses('deliver_order', () => orders.deliverOrder(input));
    // A bill made before the second try must not get the number that was sent.
    const between = sellOne('8');
    const no = await orders.deliverOrder(input);
    const last = (n: string) => Number(n.split('/')[2]);
    expect(last(no)).toBe(last(sold.billNo) + 1);
    expect(last(between.billNo)).toBe(last(no) + 1);
    await engine.sync();
    expect(unsent()).toEqual([]);
    expect(order(id).live).toMatchObject({ stage: 'delivered', left: 0, bill: { billNo: no } });
    expect(data().bills.find((b) => b.billNo === no)).toMatchObject({ channel: 'order', orderId: id, total: plan.bill.total });
    expect(keptByBatch(data().settings.locationId).size).toBe(0);
    expect(stockOf('7')).toBe(9);
    expect(await shop.booksDifference()).toBe(0);
  });

  it('gives a refused bill number back', async () => {
    await counter();
    const { id } = await orders.bookOrder(booking());
    const before = useOutbox.getState().seq;
    await expect(orders.deliverOrder({ orderId: id, extra: 0, staffId: person('Priya').id, payments: [] })).rejects.toThrow('All pairs must be ready');
    expect(Object.values(useOutbox.getState().seq)).toEqual(Object.values(before));
  });

  it('asks the phone for a low price and reads the answer', async () => {
    await counter();
    const { id } = await orders.bookOrder(booking({ customer: { mobile: '9820000002', name: 'Kiran' } }, 85_000));
    expect(priceSettled(order(id))).toBe(false);
    await expect(orders.takeAdvance(id, 10_000, cash, person('Priya').id)).rejects.toThrow('still needs approval');
    await orders.askPrice(id, 0, person('Priya').id);
    const request = useApprovals.getState().requests.find((r) => r.lineKey === `order:${id}`)!;
    expect(request).toMatchObject({ reason: 'bill_discount', asked: 15_000, status: 'pending', note: `Order O-000${order(id).no}` });

    await office();
    await engine.pollApprovals();
    expect(useApprovals.getState().requests.find((r) => r.id === request.id)).toMatchObject({ lineKey: `order:${id}`, listPrice: 100_000 });
    await engine.decide(request.id, 'approved', undefined);
    await counter();
    expect(order(id).approval).toMatchObject({ off: 15_000, owner: true });
    expect(order(id).history[0]!.text).toBe('Asha allowed ₹150.00 off');
    expect(priceSettled(order(id))).toBe(true);
    await orders.takeAdvance(id, 10_000, cash, person('Priya').id);
    expect(order(id).live!.left).toBe(10_000);
  });

  it('changes an order, and refuses a cancellation at a counter', async () => {
    await counter();
    const o = useOrders.getState().orders.find((x) => x.live!.left === 10_000)!;
    const items = [{ ...booking({}, 85_000).items[0]!, id: o.items[0]!.id }, { ...booking().items[0]!, person: 'Papa', size: '8' }];
    await orders.bookOrder(booking({ orderId: o.id, customer: { mobile: '9820000002', name: 'Kiran' }, items, note: 'Call first' }));
    expect(order(o.id)).toMatchObject({ note: 'Call first', items: [{ person: 'Riya' }, { person: 'Papa' }] });
    await expect(orders.cancelOrder({ orderId: o.id, reason: 'Not needed', refund: 0, pay: cash })).rejects.toThrow();
    expect(order(o.id).cancelled).toBeUndefined();
  });

  it('cancels in the office and gives the money back once', async () => {
    await office();
    const o = useOrders.getState().orders.find((x) => x.live!.left === 10_000)!;
    const drawer = await shop.sql<string>('select app.drawer_cash(id)::text as v from public.shifts where closed_at is null');
    const input = { orderId: o.id, reason: 'Function is off', refund: 6_000, pay: cash };
    await loses('cancel_order', () => orders.cancelOrder(input));
    await orders.cancelOrder(input);
    expect(order(o.id)).toMatchObject({ cancelled: { refunded: 6_000, kept: 4_000 }, live: { stage: 'cancelled', left: 0 } });
    expect(Number(await shop.sql<string>('select app.drawer_cash(id)::text as v from public.shifts where closed_at is null'))).toBe(Number(drawer) - 6_000);
    expect(await shop.booksDifference()).toBe(0);
  });

  it('has the pairs made, and delivers in the office with its own series through the counter drawer', async () => {
    await office();
    const { id } = await orders.bookOrder(booking({ staffId: person('Asha').id, advance: 20_000, pay: { how: 'upi' } }));
    const item = order(id).items[0]!;
    await orders.takeFromStock(id, item.id, person('Asha').id);
    await orders.takeFromStock(id, item.id, person('Asha').id);
    expect(order(id).items[0]!.batchId).toBeUndefined();
    const work = { orderId: id, karigarId: party('Salim').id, dueOn: day(10), rates: { [item.id]: 25_000 }, note: 'Riya', advance: 0, pay: cash };
    await expect(orders.sendToKarigar({ ...work, rates: { [item.id]: 0 } })).rejects.toThrow('wage');
    await loses('give_job', () => orders.sendToKarigar(work));
    await orders.sendToKarigar(work);
    expect(useKarigar.getState().jobs).toHaveLength(1);
    expect(order(id).live).toMatchObject({ stage: 'karigar', job: { karigarId: party('Salim').id } });
    const job = useKarigar.getState().jobs[0]!;
    expect(job.lines[0]!.prices).toMatchObject({ list: 100_000 });
    await karigar.receiveJob({ jobId: job.id, lines: [{ lineId: job.lines[0]!.id, good: 1, rejected: 0 }], material: [], chargeRejected: false, cutAdvance: 0 });
    expect(order(id).live!.stage).toBe('ready');
    expect(missingItems(order(id))).toEqual([]);

    const place = data().settings.locationId;
    const plan = planDelivery(order(id), 0, person('Asha').id, settingsAt(place));
    const input = { orderId: id, extra: 0, staffId: person('Asha').id, payments: [{ mode: 'cash' as const, amount: plan.bill.total - 20_000 }] };
    await expect(orders.deliverOrder(input)).rejects.toThrow('number series');
    expect(nextOfficeSeries(snap(), place)).toBe('S1W1');
    await makeOfficeSeries(place, 's1w1');
    expect(snap().devices.filter(isOfficeSeries)).toHaveLength(1);
    expect(await orders.deliverOrder(input)).toMatch(/^S1W1\/\d{4}\/0+1$/);
    expect(order(id).live!.stage).toBe('delivered');

    // The counter does not hold that bill, but its cash is in the drawer.
    await counter();
    expect(data().bills.some((b) => b.billNo.startsWith('S1W1'))).toBe(false);
    expect(drawerCash()).toBe(Number(await shop.sql<string>('select app.drawer_cash(id)::text as v from public.shifts where closed_at is null')));
    expect(await shop.booksDifference()).toBe(0);
  });

  it('receives pairs that were bought ready', async () => {
    await office();
    const { id } = await orders.bookOrder(booking({ staffId: person('Asha').id }));
    const input = { orderId: id, vendorId: party('Leather House').id, costs: { [order(id).items[0]!.id]: 50_000 }, gst: 0 };
    await loses('receive_order_pairs', () => orders.receiveOrderPairs(input));
    const lots = await shop.sql('select count(*)::int as v from public.purchases');
    expect(await orders.receiveOrderPairs(input)).toBeGreaterThan(0);
    expect(await shop.sql('select count(*)::int as v from public.purchases')).toBe(lots);
    const made = [...keptByBatch(data().settings.locationId)];
    expect(made).toHaveLength(1);
    expect(keptByBatch(data().settings.locationId, { shelfOnly: true }).size).toBe(0);
    await orders.cancelOrder({ orderId: id, reason: 'Changed mind', refund: 0, pay: cash });
    expect(keptByBatch(data().settings.locationId).size).toBe(0);
  });
});

describe('karigar', () => {
  const velvet = () => useKarigar.getState().materials.find((m) => m.name === 'Velvet')!;
  const held = (jobId?: string) => materialPools(useKarigar.getState().moves, jobId).get(velvet().id)?.qty ?? 0;

  it('buys, gives, counts and receives, with stock and books in step', async () => {
    await office();
    await karigar.addUsualMaterials();
    expect(useKarigar.getState().materials).toHaveLength(5);
    await expect(karigar.addMaterial({ name: 'velvet', unit: 'metre' })).rejects.toThrow('already in the list');
    const buy = { lines: [{ materialId: velvet().id, qty: 10_000, cost: 100_000 }], payment: 'later' as const, vendorId: party('Leather House').id, billNo: 'V7', gst: 5_000 };
    await loses('buy_material', () => karigar.buyMaterial(buy));
    await karigar.buyMaterial(buy);
    expect(held()).toBe(10_000);
    await expect(karigar.buyMaterial({ ...buy, payment: { how: 'cash' }, lines: [{ ...buy.lines[0]!, cost: 90_000_000 }] })).rejects.toThrow('The counter drawer has only ₹');

    const no = await karigar.giveJob({
      karigarId: party('Salim').id, dueOn: day(9), material: [{ materialId: velvet().id, qty: 4_000 }], advance: 10_000, pay: home,
      lines: [{ designId: data().designs[0]!.id, colour: 'Maroon', size: '7', qty: 4, rate: 20_000 }],
    });
    const job = () => useKarigar.getState().jobs.find((j) => j.no === no)!;
    expect(held(job().id)).toBe(4_000);
    await loses('issue_material', () => karigar.issueMaterial(job().id, [{ materialId: velvet().id, qty: 1_000 }]));
    await karigar.issueMaterial(job().id, [{ materialId: velvet().id, qty: 1_000 }]);
    expect(held(job().id)).toBe(5_000);

    await loses('count_material', () => karigar.countMaterial(velvet().id, 4_500, 'Rats'));
    await karigar.countMaterial(velvet().id, 4_500, 'Rats');
    expect(held()).toBe(4_500);
    await expect(karigar.countMaterial(velvet().id, 4_500, 'Rats')).rejects.toThrow('The quantity is the same');
    await expect(karigar.countMaterial(velvet().id, 4_500, 'Rats')).rejects.toThrow('The quantity is the same');

    const before = stockOf('7');
    const receive = {
      jobId: job().id, lines: [{ lineId: job().lines[0]!.id, good: 2, rejected: 1 }], material: [{ materialId: velvet().id, used: 3_000, wasted: 500 }],
      prices: { list: 100_000, mrp: 120_000, floor: 80_000 }, rejectReason: 'Torn', chargeRejected: true, cutAdvance: 0,
    };
    await loses('receive_job', () => karigar.receiveJob(receive));
    expect(await karigar.receiveJob(receive)).toBeGreaterThan(0);
    expect(stockOf('7')).toBe(before + 2);
    expect(useKarigar.getState().receipts.filter((r) => r.jobId === job().id)).toHaveLength(1);

    await expect(karigar.closeJob({ jobId: job().id, returned: [], chargeLost: false, reason: '' })).rejects.toThrow();
    const close = { jobId: job().id, returned: [{ materialId: velvet().id, qty: 1_000 }], chargeLost: false, reason: 'One pair not made' };
    await loses('close_job', () => karigar.closeJob(close));
    await karigar.closeJob(close);
    expect(job().closedAt).toBeTruthy();
    expect(held()).toBe(5_500);
    expect(await shop.booksDifference()).toBe(0);
    await vendorsAgree();
  });

  it('pays wages after the advance, and settles', async () => {
    await office();
    const id = party('Salim').id;
    await loses('save_money', () => karigar.giveAdvance(id, 5_000, home));
    await karigar.giveAdvance(id, 5_000, home);
    const money = karigarMoney(id);
    expect(money.advance).toBe(15_000);
    await expect(karigar.settleKarigar({ karigarId: id, amount: money.net + 100, pay: home, final: false })).rejects.toThrow(/^Only ₹/);
    await loses('settle_karigar', () => karigar.settleKarigar({ karigarId: id, amount: money.net, pay: home, final: true }));
    await karigar.settleKarigar({ karigarId: id, amount: money.net, pay: home, final: true });
    expect(karigarMoney(id)).toEqual({ wages: 0, advance: 0, net: 0 });
    expect((await engine.statement(id)).at(-1)!.balance).toBe(0);
    expect(await shop.booksDifference()).toBe(0);
    await vendorsAgree();
  });
});

describe('wholesale', () => {
  it('sells on a price list, sends in cartons, and pays the broker', async () => {
    await office();
    const design = data().designs[0]!.id;
    await expect(wholesale.setRate(design, 'A', 900_000)).rejects.toThrow(/MRP/);
    await wholesale.setRate(design, 'A', 80_000);
    expect(useWholesale.getState().lists[design]!.A).toMatchObject({ rate: 80_000, byOwner: true });
    const v7 = variant('7').id;
    const v8 = variant('8').id;
    const wanted = { partyId: party('Raj Shoes').id, dueOn: '', note: '', brokerId: party('Bharat').id, brokerBps: 200, lines: [{ variantId: v7, qty: 3, rate: 80_000 }, { variantId: v8, qty: 2, rate: 80_000 }] };
    await loses('create_sales_order', () => wholesale.createOrder(wanted));
    const { id } = await wholesale.createOrder(wanted);
    const so = () => useWholesale.getState().orders.find((o) => o.id === id)!;
    expect(useWholesale.getState().orders).toHaveLength(1);

    let packing = packTyped(EMPTY_PACKING, 0, v7, 2, data().batches);
    packing = packTyped({ ...packing, cartons: [...packing.cartons, {}] }, 1, v8, 1, data().batches);
    useWholesale.getState().setPacking(id, packing);
    const before = stockOf('7');
    const send = {
      orderId: id, place: data().settings.locationId, cash: 50_000, upi: 0, upiRef: '',
      transport: { freight: 20_000, freightBy: 'us' as const, transporterId: party('VRL').id, lrNo: 'LR1' },
    };
    await expect(wholesale.dispatch({ ...send, transport: { ...send.transport, ewayNo: '12' } })).rejects.toThrow('12 digits');
    await loses('dispatch_order', () => wholesale.dispatch(send));
    // Typed differently after the lost answer: not sent a second time.
    await expect(wholesale.dispatch({ ...send, upiRef: 'x' })).rejects.toThrow('already sent');
    expect(useWholesale.getState().packing[id]).toBeUndefined();
    expect(useWholesale.getState().dispatches).toHaveLength(1);
    expect(stockOf('7')).toBe(before - 2);
    const row = useWholesale.getState().dispatches[0]!;
    expect(row).toMatchObject({ sent: { [v7]: 2, [v8]: 1 }, commission: 4_800, cartons: [{ [v7]: 2 }, { [v8]: 1 }], transport: { lrNo: 'LR1' } });
    const bill = data().bills.find((b) => b.id === row.billId)!;
    expect(bill).toMatchObject({ channel: 'wholesale', orderId: id, priceMode: 'exclusive' });
    expect(orderStatus(so(), sentByVariant(id, useWholesale.getState().dispatches, data().bills))).toBe('part');

    await wholesale.setTransport(row.id, { lrNo: 'LR2', vehicleNo: 'MH12', ewayNo: '123456789012' });
    expect(useWholesale.getState().dispatches[0]!.transport).toMatchObject({ lrNo: 'LR2', ewayNo: '123456789012' });
    await loses('close_sales_order', () => wholesale.closeOrder(id, 'Rest not needed'));
    await wholesale.closeOrder(id, 'Rest not needed');
    expect(so().closed?.reason).toBe('Rest not needed');
    expect(await shop.booksDifference()).toBe(0);

    // Older than the bills every device holds: still on the paper.
    await shop.server.db.query(`alter table public.bills disable trigger user`);
    await shop.server.db.query(`update public.bills set billed_at = now() - interval '60 days', shift_id = null where id = $1`, [row.billId]);
    await shop.server.db.query(`alter table public.bills enable trigger user`);
    await office();
    expect(data().bills.some((b) => b.id === row.billId)).toBe(false);
    expect(useWholesale.getState().oldBills.map((b) => b.id)).toEqual([row.billId]);
  });

  it('takes a cancelled invoice and a cancelled order bill back', async () => {
    await office();
    const cancel = async (billId: string) => {
      const r = { id: crypto.randomUUID(), createdAt: new Date().toISOString(), expiresAt: day(1), status: 'pending' as const, requestedBy: person('Asha').id, approverRole: 'manager' as const, reason: 'cancel_bill' as const, qty: 1, billId, note: 'Wrong bill', listPrice: 0, floorPrice: 0, landedCost: 0, asked: 0, discountPercent: 0 };
      await engine.ask(r);
      await engine.decide(r.id, 'approved', undefined);
      await engine.sync();
      expect(data().bills.find((b) => b.id === billId)?.status).toBe('cancelled');
    };
    const v8 = variant('8').id;
    const { id } = await wholesale.createOrder({ partyId: party('Raj Shoes').id, dueOn: '', note: '', brokerId: '', brokerBps: 0, lines: [{ variantId: v8, qty: 1, rate: 80_000 }] });
    const so = () => useWholesale.getState().orders.find((o) => o.id === id)!;
    const status = () => orderStatus(so(), sentByVariant(id, useWholesale.getState().dispatches, data().bills));
    const before = stockOf('8');
    useWholesale.getState().setPacking(id, packTyped(EMPTY_PACKING, 0, v8, 1, data().batches));
    const no = await wholesale.dispatch({ orderId: id, place: data().settings.locationId, cash: 0, upi: 0, upiRef: '', transport: { freight: 0, freightBy: 'party' } });
    expect(status()).toBe('sent');
    await cancel(data().bills.find((b) => b.billNo === no)!.id);
    expect(status()).toBe('open');
    expect(stockOf('8')).toBe(before);

    const delivered = useOrders.getState().orders.find((o) => o.live!.stage === 'delivered')!;
    await cancel(delivered.live!.bill!.id);
    expect(order(delivered.id).live!.stage).not.toBe('delivered');
    expect(order(delivered.id).live!.bill).toBeUndefined();
    expect(order(delivered.id).live!.left).toBeGreaterThan(0);
    expect(await shop.booksDifference()).toBe(0);
  });

  it('is closed to a counter and to strangers', async () => {
    for (const fn of ['live_wholesale', 'live_karigar']) expect((await shop.server.rpc(shop.device, fn, {})).status).toBe(403);
    const stranger = await shop.server.addLogin();
    for (const fn of ['live_wholesale', 'live_karigar', 'live_orders', 'live_kept']) {
      expect((await shop.server.rpc(stranger, fn, {})).status).toBe(403);
      expect((await shop.server.rpc(null, fn, {})).status).toBe(401);
    }
    const some = await shop.sql<string>('select id as v from public.custom_orders limit 1');
    expect((await shop.server.rpc(stranger, 'order_photos', { p_order: some })).data).toEqual({});
  });

  it('stock never differs from what was moved', async () => {
    expect(await shop.sql(`select count(*)::int as v from (select 1 from public.stock_movements group by batch_id, location_id having sum(qty) < 0) x`)).toBe(0);
    await office();
    expect([...stockByBatch(data().movements).values()].reduce((a, n) => a + n, 0)).toBe(await shop.sql('select sum(qty)::int as v from public.stock_movements'));
  });
});
