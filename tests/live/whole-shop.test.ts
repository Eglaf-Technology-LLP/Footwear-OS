/** All connected parts in one shop: what one of them does must be right in the others. */
import { afterAll, beforeAll, expect, it } from 'vitest';
import { drawerCash } from '../../src/data/moneyRules';
import { NOTHING_PICKED, setTyped } from '../../src/data/lots';
import { gstMonth } from '../../src/data/gst';
import { useOnline } from '../../src/data/onlineStore';
import { planDelivery, useOrders } from '../../src/data/ordersStore';
import type { Papers } from '../../src/data/papers';
import { monthPeriod } from '../../src/data/period';
import { localDay } from '../../src/data/purchase';
import { saleFacts, totalFacts } from '../../src/data/reports';
import { useData } from '../../src/data/store';
import { useTransfers } from '../../src/data/transfersStore';
import { EMPTY_PACKING, packTyped } from '../../src/data/wholesale';
import { useWholesale } from '../../src/data/wholesaleStore';
import * as account from '../../src/live/account';
import { deleteCustomerLive } from '../../src/live/actions/customers';
import { shopCopy } from '../../src/live/actions/money';
import * as online from '../../src/live/actions/online';
import * as orders from '../../src/live/actions/orders';
import { makeOfficeSeries, nextOfficeSeries, officeSeries, settingsAt } from '../../src/live/actions/orderWork';
import * as stock from '../../src/live/actions/stock';
import * as wholesale from '../../src/live/actions/wholesale';
import { useLive, type Engine } from '../../src/live/engine';
import { bounds, papersOf, type PapersAnswer } from '../../src/live/papers';
import { liveRoutes } from '../../src/live/routes';
import { MODULES } from '../../src/modules';
import { LiveShop, person, sellOne, unsent, vi } from './helpers';
import type { Login } from './server';

let shop: LiveShop;
let engine: Engine;
let godown: string;
const cash = { how: 'cash' as const };
const data = () => useData.getState();
const snap = () => useLive.getState().snapshot!;
const here = () => data().settings.locationId;
const variant = (size: string) => data().variants.find((v) => v.size === size)!.id;
const lot = (size: string) => data().batches.find((b) => b.variantId === variant(size))!.id;
const pairs = (qty: number) => setTyped(NOTHING_PICKED, variant('7'), qty, data().batches);
const front = () => snap().devices.find((d) => d.series_prefix === 'S1C1')!.id;
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const month = localDay().slice(0, 7);
const party = (mobile: string) => data().parties.find((p) => p.mobile === mobile)!;

async function as(login: Login, ...routes: string[]): Promise<void> {
  engine = await shop.open(login, ...routes);
  vi.spyOn(account, 'theEngine').mockReturnValue(engine);
}
const office = () => as(shop.owner, 'orders', 'wholesale', 'karigar', 'transfers', 'online', 'customers', 'reports');
const counter = () => as(shop.device, 'orders', 'online', 'transfers', 'customers');
const papers = async (): Promise<Papers> => papersOf(await engine.query<PapersAnswer>('shop_papers', bounds(monthPeriod(month))), monthPeriod(month), snap(), data());
const placeOnline = async (size: string, mobile: string): Promise<string> => {
  const a = await shop.server.rpc(null, 'place_online_order', {
    p: { business_id: snap().business.id, name: 'Meena', mobile, method: 'store', address: '', note: '', consent: true, lines: [{ variant_id: variant(size), qty: 2, seen: 100_000 }] },
  });
  expect(a.error).toBeFalsy();
  await engine.sync();
  return useOnline.getState().orders.find((o) => o.no === (a.data as { no: string }).no)!.id;
};

let wedding: string;
let web: string;

beforeAll(async () => {
  shop = await LiveShop.start();
  await office();
  data().saveParty({ kind: 'retailer', name: 'Raj Shoes', mobile: '9810000002', stateCode: '27', creditLimit: 5_000_000, creditDays: 30, priceList: 'A' }, person('Asha').id);
  await engine.sync();
  await engine.change(async (api, s) => {
    godown = await api.insertForId('locations', { business_id: s.business.id, firm_id: s.locations[0]!.firm_id, code: 'G1', name: 'Godown', kind: 'godown' });
  });
  await online.publishAllLive();
  await counter();
  data().openShift(person('Priya').id, 100_000);
  await engine.sync();
}, 60_000);
afterAll(() => shop.server.db.close());

it('has every screen connected on one login or the other', () => {
  const open = new Set([...liveRoutes(true), ...liveRoutes(false)]);
  expect(MODULES.map((m) => m.route).filter((r) => !open.has(r))).toEqual([]);
});

it('does not send pairs away that a wedding or an online order waits for', async () => {
  await counter();
  ({ id: wedding } = await orders.bookOrder({
    customer: { mobile: '9820000001', name: 'Meera' }, occasion: 'Wedding', functionDate: day(20), readyBy: day(15), note: '', advance: 30_000, pay: cash, staffId: person('Priya').id,
    items: [{ id: crypto.randomUUID(), person: 'Riya', size: '7', designId: data().designs[0]!.id, colour: 'Maroon', details: '', price: 100_000 }],
  }));
  await orders.takeFromStock(wedding, useOrders.getState().orders[0]!.items[0]!.id, person('Priya').id);
  web = await placeOnline('7', '9822200001');
  await online.acceptOrderLive(web, person('Priya').id);

  // 10 in stock, 1 kept for the wedding, 2 for the online order
  await office();
  const free = () => stock.freeToSend(data().movements, useTransfers.getState().kept, here()).get(lot('7'));
  expect(free()).toBe(7);
  const asked = await stock.askTransfer({ from: here(), to: godown, note: '', lines: [{ variantId: variant('7'), qty: 8 }] }, person('Asha').id);
  await expect(stock.sendTransfer(asked.id, pairs(8), '')).rejects.toThrow(/7/);
  await stock.sendTransfer(asked.id, pairs(7), '');
  expect(free()).toBe(0);

  // Wholesale cannot take them either
  await wholesale.setRate(data().designs[0]!.id, 'A', 80_000);
  await makeOfficeSeries(here(), nextOfficeSeries(snap(), here()));
  const { id } = await wholesale.createOrder({ partyId: party('9810000002').id, dueOn: '', note: '', brokerId: '', brokerBps: 0, lines: [{ variantId: variant('7'), qty: 1, rate: 80_000 }] });
  useWholesale.getState().setPacking(id, packTyped(EMPTY_PACKING, 0, variant('7'), 1, data().batches));
  await expect(wholesale.dispatch({ orderId: id, place: here(), cash: 0, upi: 0, upiRef: '', transport: { freight: 0, freightBy: 'party' } })).rejects.toThrow('only 0 here, not 1');
});

it('bills on the counter, in the office, from the web and in wholesale, each number once', async () => {
  await office();
  const { id } = await wholesale.createOrder({ partyId: party('9810000002').id, dueOn: '', note: '', brokerId: '', brokerBps: 0, lines: [{ variantId: variant('8'), qty: 2, rate: 80_000 }] });
  useWholesale.getState().setPacking(id, packTyped(EMPTY_PACKING, 0, variant('8'), 2, data().batches));
  const send = { orderId: id, place: here(), cash: 50_000, upi: 0, upiRef: '', transport: { freight: 0, freightBy: 'party' as const } };
  const numbers = [await wholesale.dispatch(send)];
  const order = useOnline.getState().orders.find((o) => o.id === web)!;
  numbers.push(await online.billOrderLive({ id: web, mode: 'cash', reference: '', staffId: person('Asha').id, expected: online.billTotalLive(order, person('Asha').id) }, front()));
  // The web series is there now too; the next wholesale or delivery bill still goes on
  expect(officeSeries(snap(), here())).toBeDefined();
  const plan = planDelivery(useOrders.getState().orders.find((o) => o.id === wedding)!, 0, person('Asha').id, settingsAt(here()));
  numbers.push(await orders.deliverOrder({ orderId: wedding, extra: 0, staffId: person('Asha').id, payments: [{ mode: 'cash', amount: plan.bill.total - 30_000 }] }));

  await counter();
  numbers.push(sellOne('8', { mobile: '9820000001' }).billNo);
  await engine.sync();
  expect(unsent()).toEqual([]);
  expect(new Set(numbers).size).toBe(4);
  // All cash of the office went through this drawer, and is counted once
  expect(drawerCash()).toBe(Number(await shop.sql<string>('select app.drawer_cash(id)::text as v from public.shifts where closed_at is null')));
});

it('has all of it in GST, reports, books and the copy', async () => {
  await office();
  const p = await papers();
  expect(p.bills.map((b) => b.channel).sort()).toEqual(['online', 'order', 'retail', 'wholesale']);
  const book = (name: string) => shop.sql(`select coalesce(-sum(amount), 0)::int as v from public.book_lines where account = '${name}'`);
  const g = gstMonth(p, month);
  expect(g.output.taxable).toBe(await book('sales'));
  expect(g.output.cgst + g.output.sgst + g.output.igst).toBe(await book('gst_output'));
  const t = totalFacts(saleFacts(p, monthPeriod(month)));
  expect(t.taxable).toBe(await book('sales'));
  expect(t.profit).toBe((await book('sales')) + (await book('cogs')));
  expect(await shop.booksDifference()).toBe(0);
  const copy = JSON.parse(await shopCopy()) as { tables: Record<string, unknown[]> };
  for (const table of ['custom_orders', 'online_orders', 'dispatches', 'transfers', 'bills']) expect(copy.tables[table]?.length, table).toBeGreaterThan(0);
});

it('deletes a customer with a delivered order, and the money stays right', async () => {
  await office();
  const before = await papers();
  await deleteCustomerLive(party('9820000001').id);
  const after = await papers();
  expect(gstMonth(after, month).output).toEqual(gstMonth(before, month).output);
  expect(JSON.stringify(useOrders.getState().orders)).not.toMatch(/Meera|Riya|9820000001/);
  expect(await shop.booksDifference()).toBe(0);
  await counter();
  // The bills stay for tax, with the number printed on them
  expect(JSON.stringify([data().parties, useOrders.getState().orders])).not.toMatch(/Meera|9820000001/);
});
