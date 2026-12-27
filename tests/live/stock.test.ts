/** Count, lot correction, transfers, reorder and offers on the live shop. */
import { LIVE_MODULES } from '../../src/live/modules';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { NOTHING_PICKED, setTyped } from '../../src/data/lots';
import { useOffers } from '../../src/data/offerStore';
import { onOrder, serverSpeed } from '../../src/data/reorder';
import { useReorder } from '../../src/data/reorderStore';
import { stockByBatch } from '../../src/data/selectors';
import { useData, useStockCount } from '../../src/data/store';
import { onTheWay, pickKey, transferStatus, useTransfers } from '../../src/data/transfersStore';
import * as account from '../../src/live/account';
import * as act from '../../src/live/actions/stock';
import { useLive, type Engine } from '../../src/live/engine';
import type { Login } from './server';
import { LiveShop, person, sellOne, unsent, vi } from './helpers';

let shop: LiveShop;
let manager: Login;
let godown: string;
let engine: Engine;
const d = () => useData.getState();
const t = () => useTransfers.getState();
const variant = (size: string) => d().variants.find((v) => v.size === size)!.id;
const batch = (size: string) => d().batches.find((b) => b.variantId === variant(size))!;
const at = (size: string, place = d().locations[0]!.id) => stockByBatch(d().movements, place).get(batch(size).id) ?? 0;
const pick = (size: string, n: number) => setTyped(NOTHING_PICKED, variant(size), n, d().batches);

const as = async (login: Login, ...routes: string[]) => {
  engine = await shop.open(login, ...routes);
  vi.spyOn(account, 'theEngine').mockReturnValue(engine);
};
/** The internet goes together with the answer, so the shop cannot be asked whether it was saved. */
const loseWithInternet = (fn: string) => {
  shop.lose.add(fn);
  const spy = vi.spyOn(shop.lose, 'delete').mockImplementation((x) => {
    const lost = Set.prototype.delete.call(shop.lose, x);
    if (lost) {
      shop.network = 'off';
      spy.mockRestore();
    }
    return lost;
  });
};
/** Debit is credit, and the books' stock is the pairs on the shelf and on the way at cost. */
const booksMatch = async () => {
  expect(await shop.booksDifference()).toBe(0);
  expect(await shop.sql(`select coalesce(sum(amount), 0)::int as v from public.book_lines where account = 'stock'`)).toBe(
    await shop.sql(`select (select coalesce(sum(m.qty * b.landed_cost), 0) from public.stock_movements m join public.batches b on b.id = m.batch_id)::int
      + (select coalesce(sum(w.qty * b.landed_cost), 0) from public.stock_on_the_way w join public.batches b on b.id = w.batch_id)::int as v`),
  );
};
const row = (size: string, count: number) => useStockCount.getState().setRow(variant(size), { count, scans: {}, expected: at(size) }, person('Asha').id);
const count = (reasons = {}) => act.saveCount({ rows: useStockCount.getState().rows, reasons, note: 'Monthly', countedBy: useStockCount.getState().countedBy });

beforeAll(async () => {
  shop = await LiveShop.start();
  manager = await shop.server.addLogin();
  await engineReady();
});
async function engineReady() {
  await as(shop.owner);
  await engine.change(async (api, s) => {
    godown = await api.insertForId('locations', { business_id: s.business.id, firm_id: s.firms[0]!.id, name: 'Godown', kind: 'godown', code: 'G1' });
    const id = await api.insertForId('staff', { business_id: s.business.id, name: 'Rakesh', role: 'manager', max_discount_percent: 15, active: true });
    await api.insert('business_members', { business_id: s.business.id, user_id: manager.id, role: 'manager' });
    await shop.server.db.query('update public.staff set user_id = $1 where id = $2', [manager.id, id]);
  });
}
afterAll(() => shop.server.db.close());
beforeEach(() => {
  shop.network = 'on';
  shop.lose.clear();
});

it('counts the shelf once, also when the answer is lost', async () => {
  await as(shop.owner, 'count');
  row('7', 8);
  row('8', 10);
  shop.lose.add('save_count');
  await count({ [variant('7')]: 'damaged' });
  expect(at('7')).toBe(8);
  expect(await shop.sql('select count(*)::int as v from public.stock_counts')).toBe(1);
  expect(d().stockCounts[0]).toMatchObject({ note: 'Monthly', countedBy: [person('Asha').id], lines: expect.arrayContaining([expect.objectContaining({ expected: 10, counted: 8, reason: 'damaged', value: -120_000 })]) });
  expect(useStockCount.getState().rows).toEqual({});
  await booksMatch();
});

it('forgets a count that turns out to be saved, and refuses one that is out of date', async () => {
  await as(shop.owner, 'count');
  row('7', 9);
  loseWithInternet('save_count');
  await expect(count()).rejects.toThrow(/did not arrive/);
  expect(Object.keys(useStockCount.getState().rows)).toHaveLength(1);
  shop.network = 'on';
  await engine.sync();
  expect(useStockCount.getState().rows).toEqual({});
  expect(at('7')).toBe(9);

  useStockCount.getState().setRow(variant('7'), { count: 5, scans: {}, expected: 10 }, person('Asha').id);
  await expect(count()).rejects.toThrow(/sold or returned after counting/);
  expect(at('7')).toBe(9);
  expect(useStockCount.getState().place).toBe(d().locations[0]!.id);
  useStockCount.getState().clearCount();
  await booksMatch();
});

it('corrects a lot, and refuses when it changed under the open window', async () => {
  await as(shop.owner, 'stock-in');
  const opened = () => ['7', '8'].map((s) => ({ batch: batch(s), variant: d().variants.find((v) => v.size === s)!, newest: true }));
  const edits = (mrp: number, qty8: number) => opened().map(({ batch: b, variant: v }) => ({
    batchId: b.id, qtyReceived: v.size === '8' ? qty8 : b.qtyReceived, landedCost: b.landedCost, mrp, floorPrice: b.floorPrice, listPrice: v.listPrice,
  }));
  const place = d().settings.locationId;
  const before = opened();
  shop.lose.add('correct_lot');
  expect(await act.correctLot(1, before, edits(130_000, 12), 'Typed wrong', place)).toEqual({ tagsChanged: true });
  expect(at('8')).toBe(12);
  expect(batch('7').mrp).toBe(130_000);
  expect(d().lotCorrections).toHaveLength(1);
  expect(d().lotCorrections[0]!.changes.join()).toMatch(/pairs 10 → 12, MRP ₹1,200\.00 → ₹1,300\.00/);
  await expect(act.correctLot(1, before, edits(140_000, 12), 'Typed wrong', place)).rejects.toThrow(/changed meanwhile/);
  await expect(act.correctLot(1, opened(), edits(130_000, 12), 'Typed wrong', place)).rejects.toThrow(/Nothing is changed/);
  // The godown has none of them, so none can be taken off there.
  await expect(act.correctLot(1, opened(), edits(130_000, 11), 'Typed wrong', godown)).rejects.toThrow(/only 0 left in stock here/);
  await booksMatch();
});

it('lets a counter ask for pairs, and only the person who asked cancel there', async () => {
  await as(shop.device, 'transfers', 'reorder', 'count');
  // Points and online orders are always loaded on a counter; count and reorder never are.
  const always = LIVE_MODULES.filter((m) => m.always && m.counter.length > 0).map((m) => [m.name, 'ready']);
  expect(useLive.getState().modules).toEqual({ ...Object.fromEntries(always), transfers: 'ready' });
  const input = { from: d().locations[0]!.id, to: godown, note: 'Fair', lines: [{ variantId: variant('7'), qty: 4 }] };
  shop.lose.add('request_transfer');
  const asked = await act.askTransfer(input, person('Priya').id);
  expect(asked).toMatchObject({ no: 'TR-1', note: 'Fair', requestedBy: person('Priya').id });
  expect(t().transfers).toHaveLength(1);
  // The same again is a new one, because the first is finished.
  const second = await act.askTransfer(input, person('Priya').id);
  expect(second.no).toBe('TR-2');
  await expect(act.cancelTransfer(second.id, 'Not needed', person('Asha').id)).rejects.toThrow(/Only the person who asked/);
  shop.lose.add('cancel_transfer');
  await act.cancelTransfer(second.id, 'Not needed', person('Priya').id);
  expect(transferStatus(t().transfers.find((x) => x.id === second.id)!)).toBe('cancelled');
  await expect(act.sendTransfer(asked.id, pick('7', 4), '')).rejects.toThrow(/from their own login/);
  for (const fn of ['stock_papers', 'reorder_data']) expect((await shop.server.rpc(shop.device, fn, {})).error?.message).toMatch(/own login/);
  expect(at('7')).toBe(9);
});

it('moves the pairs once, though the answers are lost, and keeps stock and books right', async () => {
  await as(manager, 'transfers');
  const one = () => t().transfers.find((x) => x.no === 'TR-1')!;
  const id = one().id;
  await expect(act.sendTransfer(id, pick('7', 5), '')).rejects.toThrow(/More pairs are sent than were asked for/);
  t().setPicked(pickKey(one()), pick('7', 4));
  shop.lose.add('move_transfer');
  await act.sendTransfer(id, pick('7', 4), 'Tempo');
  expect(one().dispatch).toMatchObject({ carrier: 'Tempo', by: person('Rakesh').id, lots: [{ qty: 4 }] });
  expect(at('7')).toBe(5);
  expect(t().picked).toEqual({}); // what was packed is not taken as counted at the other end
  await booksMatch();

  // Two came back and the answer is lost while the internet is away: pressing again takes them once.
  const from = d().locations[0]!.id;
  loseWithInternet('move_transfer');
  await expect(act.receiveTransfer(id, pick('7', 2), from, undefined)).rejects.toThrow(/did not arrive/);
  shop.network = 'on';
  await act.receiveTransfer(id, pick('7', 2), from, undefined);
  expect(at('7')).toBe(7);
  expect(one().receipts).toHaveLength(1);

  await expect(act.receiveTransfer(id, pick('7', 1), godown, undefined)).rejects.toThrow(/1 pair\(s\) short/);
  await act.receiveTransfer(id, pick('7', 1), godown, 'missing');
  expect(at('7', godown)).toBe(1);
  expect(transferStatus(one())).toBe('short');
  await expect(act.writeOffTransfer(id, 'Carton torn')).rejects.toThrow(/the owner must write them off/);
  await booksMatch();
  await as(shop.owner, 'transfers');
  shop.lose.add('move_transfer');
  await act.writeOffTransfer(id, 'Carton torn');
  expect(onTheWay(one()).size).toBe(0);
  expect(one().writeOffs[0]).toMatchObject({ value: 60_000, reason: 'Carton torn' });
  await booksMatch();
});

it('does not send a pair kept for a customer', () => {
  const [a, b] = d().locations.map((l) => l.id) as [string, string];
  const free = act.freeToSend(d().movements, [{ place: a, batchId: batch('7').id, qty: 3 }, { place: b, batchId: batch('8').id, qty: 9 }], a);
  expect(free.get(batch('7').id)).toBe(at('7') - 3);
  expect(free.get(batch('8').id)).toBe(at('8'));
});

it('plans buying from the whole history of the shop', async () => {
  await as(shop.device);
  d().openShift(person('Priya').id, 0);
  sellOne('7');
  sellOne('7');
  await engine.sync();
  expect(unsent()).toEqual([]);
  await shop.server.db.exec(`set session_replication_role = replica`);
  await shop.server.db.query(`update public.bills set billed_at = now() - interval '60 days' where bill_no like '%000001'`);
  await shop.server.db.exec(`set session_replication_role = origin`);
  await as(shop.owner, 'reorder');
  await engine.sync({ force: true });
  const speed = () => serverSpeed(useReorder.getState().server!, false).get(variant('7'));
  expect(speed()).toMatchObject({ sold30: 1, sold90: 2 });

  await act.saveRules({ coverDays: 45, countWholesale: true });
  await expect(act.saveRules({ coverDays: 0, countWholesale: true })).rejects.toThrow(/1 to 365/);
  await act.saveMinimums({ [variant('7')]: 6, [variant('8')]: 0 });
  await act.saveMinimums({ [variant('8')]: 20 });
  expect(useReorder.getState()).toMatchObject({ rules: { coverDays: 45, countWholesale: true }, min: { [variant('7')]: 6, [variant('8')]: 20 } });

  d().saveParty({ kind: 'vendor', name: 'Jaipur Mojdi' }, person('Asha').id);
  await engine.sync();
  const vendor = d().parties.find((p) => p.kind === 'vendor')!.id;
  const lines = [{ variantId: variant('8'), qty: 8, vendor: 'Jaipur Mojdi' }];
  useReorder.getState().setTyped(variant('8'), 8, person('Asha').id);
  await expect(act.orderFromVendor('', lines)).rejects.toThrow(/Choose whom/);
  shop.lose.add('place_vendor_order');
  await act.orderFromVendor(vendor, lines);
  expect(useReorder.getState()).toMatchObject({ typed: {}, placed: [{ vendor: 'Jaipur Mojdi', lines: [{ qty: 8 }] }] });
  expect(onOrder(useReorder.getState().placed, d().batches).get(variant('8'))).toBe(8);
  shop.lose.add('close_vendor_order');
  await act.closeVendorOrder(useReorder.getState().placed[0]!.id);
  expect(useReorder.getState().placed).toEqual([]);
  expect(await shop.sql('select count(*)::int as v from public.vendor_orders where closed_at is not null')).toBe(1);
  await as(manager, 'reorder');
  await act.saveMinimums({ [variant('7')]: 7 });
  expect(useReorder.getState().min[variant('7')]).toBe(7);
});

it('makes an offer the counter gives, and stops it', async () => {
  await as(shop.owner, 'offers');
  const offer = { name: 'Diwali', type: 'percent' as const, percent: 10, amount: 0, buy: Number.NaN, get: 1, categories: [], minBill: 0, from: '2026-01-01', to: '2099-12-31', active: true, belowFloor: false };
  const me = person('Asha').id;
  await act.saveOffer(offer, me);
  await expect(act.saveOffer({ ...offer, percent: 20 }, me)).rejects.toThrow(/Another offer has this name/);
  await expect(act.saveOffer({ ...offer, name: 'X', percent: 0 }, me)).rejects.toThrow(/1 to 100/);
  const saved = useOffers.getState().offers[0]!;
  expect(saved).toMatchObject({ name: 'Diwali', percent: 10, buy: 0, createdBy: me });
  await act.switchOffer(saved.id, false);
  // An open window still says "active": saving it must not start the offer again.
  await act.saveOffer({ ...saved, percent: 15, active: true }, me);
  expect(useOffers.getState().offers).toEqual([expect.objectContaining({ percent: 15, active: false })]);
  // A counter without internet may still have given the 10% before it heard of the stop.
  const given = (day: string) => shop.sql(`select app.offer_discount(o, '[{"category":"mojdi","qty":1,"list_price":100000,"unit_price":100000}]', ${day})::int as v from public.offers o`);
  expect(await given('public.ist_day(now())')).toBe(10_000);
  expect(await given('public.ist_day(now()) + 4')).toBe(0);
  await as(shop.device);
  expect(useOffers.getState().offers).toHaveLength(1);
  expect((await shop.server.update(shop.device, 'offers', saved.id, { active: true })).data).toEqual([]);
  await booksMatch();
});
