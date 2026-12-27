/** Item history, stock on any day, adjustments, prices, files, vendor orders and shelves on the live shop. */
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { lotsFor } from '../../src/data/adjust';
import { NOTHING_PICKED, setTyped } from '../../src/data/lots';
import { checkParties } from '../../src/data/partyImport';
import { addDays, type Period } from '../../src/data/period';
import { FIRST_RULE, matchesFilter, NO_FILTER, previewPrices, priceItems, type PriceRule } from '../../src/data/priceChange';
import { localDay } from '../../src/data/purchase';
import { orderStates, type PlacedOrder } from '../../src/data/reorder';
import { useOrders } from '../../src/data/ordersStore';
import { useReorder } from '../../src/data/reorderStore';
import { stockByBatch } from '../../src/data/selectors';
import { shelfKey, useShelves } from '../../src/data/shelves';
import { checkImport, planImport, TEMPLATE } from '../../src/data/stockImport';
import { useData } from '../../src/data/store';
import { CATEGORY_DEFAULTS, colourHex } from '../../src/features/stockin/catalog';
import * as account from '../../src/live/account';
import * as orders from '../../src/live/actions/orders';
import * as stockActions from '../../src/live/actions/stock';
import * as act from '../../src/live/actions/stockPlus';
import { OLD_DATABASE, useLive, type Engine } from '../../src/live/engine';
import { useOutbox } from '../../src/live/outbox';
import { bounds } from '../../src/live/papers';
import type { Login } from './server';
import { LiveShop, person, sellOne, unsent, vi } from './helpers';

let shop: LiveShop;
let manager: Login;
let godown: string;
let engine: Engine;
const d = () => useData.getState();
const variant = (size: string) => d().variants.find((v) => v.size === size && v.colour === 'Maroon')!;
const lot = (size: string) => d().batches.find((b) => b.variantId === variant(size).id)!;
const main = () => d().locations.find((l) => l.name !== 'Godown')!.id;
const at = (size: string, place = main()) => stockByBatch(d().movements, place).get(lot(size).id) ?? 0;
const today: Period = { from: localDay(), to: localDay() };
const always: Period = { from: '2020-01-01', to: localDay() };
const as = async (login: Login, ...routes: string[]) => {
  engine = await shop.open(login, ...routes);
  vi.spyOn(account, 'theEngine').mockReturnValue(engine);
};
const refused = async (login: Login, fn: string, args: Record<string, unknown> = {}) => (await shop.server.rpc(login, fn, args)).error?.message;

interface Move { kind: string; qty: number; paper: string | null; reason: string | null; note: string | null; staff_id: string | null }
const history = (p: Period, args: Record<string, unknown>) => engine.query<{ opening: number; moves: Move[] }>('stock_history', { ...bounds(p), ...args });
interface Check { stock: number; books: number; cancelled: number; lots: number; costs: number; other: number }
interface Stock {
  rows: { location_id: string; batch_id: string; opening: number; closing: number; moved: Record<string, [number, number]> }[];
  way: { batch_id: string; opening: number; closing: number }[]; costs?: Record<string, number>; checks?: { opening: Check; closing: Check };
}
/** Every line adds up, its value is what the server compares, and nothing is left without a cause. */
const period = async (p: Period): Promise<Stock> => {
  const s = await engine.query<Stock>('stock_period', bounds(p));
  for (const r of s.rows) expect(r.opening + Object.values(r.moved).reduce((a, [i, o]) => a + i - o, 0)).toBe(r.closing);
  if (s.checks) {
    for (const side of ['opening', 'closing'] as const) {
      const c = s.checks[side];
      expect([...s.rows, ...s.way].reduce((a, r) => a + r[side] * s.costs![r.batch_id]!, 0)).toBe(c.stock);
      expect(c.other).toBe(0);
      expect(c.stock - c.books).toBe(c.cancelled + c.lots + c.costs);
    }
  }
  return s;
};
/** Today the stock is worth what the books say. */
const agree = async () => {
  expect(await shop.booksDifference()).toBe(0);
  const { closing } = (await period(always)).checks!;
  expect(closing).toMatchObject({ stock: closing.books, cancelled: 0, lots: 0, costs: 0, other: 0 });
  return closing.stock;
};
const picks = (size: string, n: number) => setTyped(NOTHING_PICKED, variant(size).id, n, d().batches);
const adjust = (size: string, n: number, reason: 'damaged' | 'lost' | 'found' | 'sample' | 'own_use' | 'single_shoe', note = '') =>
  act.saveAdjustment({ locationId: main(), reason, note, picked: picks(size, n) });
const inPast = async (sql: string, params: unknown[] = []) => {
  await shop.server.db.exec('reset role; set session_replication_role = replica');
  await shop.server.db.query(sql, params);
  await shop.server.db.exec('set session_replication_role = origin');
};

beforeAll(async () => {
  shop = await LiveShop.start();
  manager = await shop.server.addLogin();
  await as(shop.owner);
  await engine.change(async (api, s) => {
    godown = await api.insertForId('locations', { business_id: s.business.id, firm_id: s.firms[0]!.id, name: 'Godown', kind: 'godown', code: 'G1' });
    const id = await api.insertForId('staff', { business_id: s.business.id, name: 'Rakesh', role: 'manager', max_discount_percent: 15, active: true });
    await api.insert('business_members', { business_id: s.business.id, user_id: manager.id, role: 'manager' });
    await shop.server.db.query('update public.staff set user_id = $1 where id = $2', [manager.id, id]);
  });
}, 60_000);
afterAll(() => shop.server.db.close());
beforeEach(() => {
  shop.network = 'on';
  shop.lose.clear();
});

it('adjusts once, balanced, and takes it back once', async () => {
  await as(shop.owner);
  const value = await agree();
  const cost = lot('7').landedCost;
  shop.lose.add('save_adjustment');
  await expect(adjust('7', 2, 'damaged', 'Sole torn')).rejects.toThrow(/did not arrive/);
  expect(await adjust('7', 2, 'damaged', 'Sole torn')).toBe(1);
  expect(at('7')).toBe(8);
  expect(await agree()).toBe(value - 2 * cost);
  expect(await shop.sql(`select sum(amount)::int as v from public.book_lines where account = 'stock_loss'`)).toBe(2 * cost);
  const list = () => engine.query<{ rows: { id: string; no: number; value: number | null; reversed_by: number | null; reverses: number | null }[] }>('adjustment_list', bounds(today));
  const id = (await list()).rows[0]!.id;
  await expect(act.reverseAdjustment(id, '')).rejects.toThrow(/reason/i);
  expect(await act.reverseAdjustment(id, 'It was glued')).toBe(2);
  await expect(act.reverseAdjustment(id, 'Once more')).rejects.toThrow(/already taken back/);
  expect(at('7')).toBe(10);
  expect(await agree()).toBe(value);
  expect((await list()).rows.map((r) => [r.no, r.value, r.reverses, r.reversed_by])).toEqual([[2, 2 * cost, 1, null], [1, -2 * cost, null, 2]]);

  await adjust('8', 1, 'sample');
  await adjust('8', 1, 'own_use');
  await adjust('8', 1, 'found');
  expect(await shop.sql(`select jsonb_object_agg(account, a) as v from (select account, sum(amount) as a from public.book_lines where kind = 'stock' group by 1) x`)).toEqual({ stock: -cost, stock_loss: -cost, other_expense: cost, capital: cost });
  await agree();
});

it('never takes more pairs than are free: a pair kept for an order stays', async () => {
  await as(shop.owner, 'orders');
  const { id } = await orders.bookOrder({
    customer: { mobile: '9820000001', name: 'Meera' }, occasion: 'Wedding', functionDate: addDays(localDay(), 20), readyBy: addDays(localDay(), 15), note: '', advance: 0, pay: { how: 'cash' }, staffId: person('Asha').id,
    items: [{ id: crypto.randomUUID(), person: 'Riya', size: '7', designId: d().designs[0]!.id, colour: 'Maroon', details: '', price: 100_000 }],
  });
  await orders.takeFromStock(id, useOrders.getState().orders[0]!.items[0]!.id, person('Asha').id);
  await expect(adjust('7', 10, 'lost')).rejects.toThrow(/only 9 here/);
  const biz = await shop.sql<string>('select id::text as v from public.businesses');
  const p = { id: crypto.randomUUID(), business_id: biz, location_id: main(), reason: 'lost', note: null, lots: [{ batch_id: lot('7').id, qty: 10 }] };
  expect(await refused(shop.owner, 'save_adjustment', { p })).toBeTruthy();
  expect(await refused(shop.owner, 'save_adjustment', { p: { ...p, lots: [{ batch_id: lot('7').id, qty: -1 }] } })).toBeTruthy();
  expect(await refused(shop.owner, 'save_adjustment', { p: { ...p, lots: [] } })).toBeTruthy();
  expect(await refused(shop.owner, 'save_adjustment', { p: { ...p, reason: 'other' } })).toMatch(/Choose the reason/);
  expect(at('7')).toBe(10);
});

it('explains every difference with the books on an old day, and has none today', async () => {
  // The lots came 40 days ago and a bill was made 30 days ago.
  await inPast(`update public.purchases set created_at = now() - interval '40 days'`);
  await inPast(`update public.stock_movements set created_at = now() - interval '40 days' where reason = 'opening'`);
  await as(shop.device);
  d().openShift(person('Priya').id, 0);
  const cancelled = sellOne('7');
  const sold = sellOne('8');
  await engine.sync();
  expect(unsent()).toEqual([]);
  await inPast(`update public.bills set billed_at = now() - interval '30 days' where id = any ($1::uuid[])`, [[cancelled.id, sold.id]]);
  await as(shop.owner, 'transfers');
  await engine.change((api) => api.call('cancel_bill', { p_bill: cancelled.id, p_reason: 'Wrong size' }));
  await engine.takeReturn({ billId: sold.id, lines: [{ billLine: 0, qty: 1, damaged: true }], reason: 'Sole came off', settle: 'upi', deviceId: useLive.getState().snapshot!.devices[0]!.id, staffId: person('Asha').id });
  await agree();

  const old: Period = { from: addDays(localDay(), -29), to: addDays(localDay(), -20) };
  const cost = lot('7').landedCost;
  // The pair of the cancelled bill was out that day; the books forgot the bill.
  expect((await period(old)).checks!.closing).toMatchObject({ cancelled: -cost, lots: 0, costs: 0 });

  // A lot is corrected: one pair more came, and each cost 10 rupees more. The books change it back to the first day.
  const opened = ['7', '8'].map((s) => ({ batch: lot(s), variant: variant(s), newest: true }));
  await stockActions.correctLot(1, opened, opened.map(({ batch: b, variant: v }) => ({
    batchId: b.id, qtyReceived: b.qtyReceived + (v.size === '7' ? 1 : 0), landedCost: b.landedCost + 1_000, mrp: b.mrp, floorPrice: b.floorPrice, listPrice: v.listPrice,
  })), 'One more came', main());
  const { closing } = (await period(old)).checks!;
  expect(closing).toMatchObject({ cancelled: -(cost + 1_000), lots: -(cost + 1_000) });
  expect(closing.costs).not.toBe(0); // the pair of the bill left at the old cost
  const now = (await period(always)).checks!.closing;
  expect(now).toMatchObject({ cancelled: 0, lots: 0, other: 0 });
  expect(now.stock - now.books).toBe(now.costs);

  // Pairs between two places are in the stock of nobody's shelf, but in the books.
  const t = await stockActions.askTransfer({ from: main(), to: godown, note: '', lines: [{ variantId: variant('8').id, qty: 2 }] }, person('Asha').id);
  await stockActions.sendTransfer(t.id, picks('8', 2), '');
  const s = await period(today);
  expect(s.way).toEqual([{ batch_id: lot('8').id, opening: 0, closing: 2 }]);
  expect(s.checks!.closing.other).toBe(0);
  await stockActions.receiveTransfer(t.id, picks('8', 2), godown, undefined);
  expect((await period(today)).way).toEqual([]);
});

it('tells the history of a size with papers, people and the balance', async () => {
  await as(shop.owner);
  const all = await history(always, { p_variant: variant('7').id });
  expect(all.opening).toBe(0);
  expect(all.moves.map((m) => [m.kind, m.qty])).toEqual([['opening', 10], ['sale', -1], ['adjust', -2], ['adjust', 2], ['cancel', 1], ['correct', 1]]);
  expect(all.moves.reduce((a, m) => a + m.qty, 0)).toBe(at('7'));
  expect(all.moves.find((m) => m.kind === 'adjust')).toMatchObject({ paper: 'SA-1', reason: 'damaged', note: 'Sole torn', staff_id: person('Asha').id });
  expect(all.moves.find((m) => m.kind === 'sale')!.paper).toMatch(/S1C1/);
  expect((await history(today, { p_variant: variant('7').id })).opening).toBe(9);
  const eight = await history(always, { p_design: variant('8').designId, p_variant: variant('8').id, p_location: godown });
  expect(eight.moves.map((m) => [m.kind, m.qty, m.paper])).toEqual([['transfer_in', 2, 'TR-1']]);
  await expect(history(always, {})).rejects.toThrow(/Choose a design/);
});

const plan = (rule: Partial<PriceRule>) => {
  const items = priceItems(d(), stockByBatch(d().movements)).filter((i) => matchesFilter(i, { ...NO_FILTER, search: 'MJ-101' }));
  return previewPrices(items, { ...FIRST_RULE, ...rule }).filter((r) => r.changed);
};

it('changes prices once, and a counter without internet may still sell at the old one', async () => {
  await as(shop.owner);
  await inPast(`update public.variants set list_price = 100000`); // so that nothing else is in the way
  await engine.sync({ force: true });
  const rows = plan({ how: 'up', amount: '9.5', round: '9' });
  expect(rows.map((r) => [r.list, r.problem])).toEqual([[109_900, null], [109_900, null]]);
  await as(shop.device);
  shop.network = 'off';
  const bill = sellOne('8');
  shop.network = 'on';
  // Meanwhile the owner saves, and the answer is lost.
  const kept = { ...useOutbox.getState() };
  useOutbox.setState({ items: [], owner: null });
  await as(shop.owner);
  shop.lose.add('change_prices');
  await expect(act.changePrices(rows, 'Diwali')).rejects.toThrow(/did not arrive/);
  await engine.sync({ force: true });
  expect(await act.changePrices(rows, 'Diwali')).toBe(2);
  expect(variant('8').listPrice).toBe(109_900);
  await expect(act.changePrices(rows, 'Diwali')).rejects.toThrow(/changed meanwhile/);
  useOutbox.setState(kept);
  await as(shop.device);
  await engine.sync();
  expect(unsent()).toEqual([]);
  expect(await shop.sql(`select status as v from public.bills where id = '${bill.id}'`)).toBe('paid');
});

it('refuses prices above the MRP or below the floor, and a new MRP while a counter is open', async () => {
  await as(shop.owner);
  await expect(act.changePrices(plan({ how: 'up', amount: '50' }), 'x')).rejects.toThrow(/above the MRP/);
  await expect(act.changePrices(plan({ how: 'down', amount: '50' }), 'x')).rejects.toThrow(/below the floor/);
  const mrp = plan({ how: 'up', amount: '50', mrp: 'fit' });
  await expect(act.changePrices(mrp, 'x')).rejects.toThrow(/Close the shift on every counter/);
  await inPast(`update public.shifts set closed_at = now(), closed_by = opened_by where closed_at is null`).catch(() => inPast(`update public.shifts set closed_at = now() where closed_at is null`));
  await engine.sync({ force: true });
  expect(await act.changePrices(mrp, 'New MRP')).toBe(2);
  expect(lot('8').mrp).toBe(variant('8').mrp);
  expect(variant('8').mrp).toBe(mrp.find((r) => r.variantId === variant('8').id)!.mrp);
  expect(await act.changePrices(plan({ how: 'down', amount: '60', floor: 'fit' }), 'Sale')).toBe(2);
  expect(lot('8').floorPrice).toBe(variant('8').listPrice);
  expect((await engine.query<{ rows: { note: string }[] }>('price_change_list')).rows.map((r) => r.note)).toEqual(['Sale', 'New MRP', 'Diwali']);
});

const file = (rows: string[][], left = new Set<number>()) => {
  const c = checkImport(rows, d(), CATEGORY_DEFAULTS, left);
  expect(c.error).toBeNull();
  const p = planImport(c.rows, left, d(), CATEGORY_DEFAULTS, d().settings, colourHex);
  return { ...p, typed: c.rows };
};
const bring = (rows: string[][], more: object = {}) => {
  const f = file(rows);
  return act.importStock(f.typed, { kind: 'opening', receivedOn: localDay(), freight: 0, packing: 0, otherCharges: 0, lines: f.lines, ...more }, f.designs, main());
};

it('brings in 2,000 rows once, as one lot', async () => {
  await as(shop.owner);
  const [head, row] = TEMPLATE as [string[], string[]];
  const rows = [head, ...Array.from({ length: 2000 }, (_, i) => row.map((c, k) => (k === 0 ? `BIG-${Math.floor(i / 10)}` : k === 4 ? String((i % 10) + 1) : k === 5 ? '2' : c)))];
  const before = (await period(always)).checks!.closing;
  const lots = await shop.sql('select count(*)::int as v from public.purchases');
  shop.lose.add('import_stock');
  const start = performance.now();
  await expect(bring(rows)).rejects.toThrow(/did not arrive/);
  expect(performance.now() - start).toBeLessThan(20_000);
  const lotNo = await bring(rows);
  expect(await shop.sql('select count(*)::int as v from public.purchases')).toBe(lots + 1);
  expect(d().batches.filter((b) => b.lotNo === lotNo)).toHaveLength(2000);
  expect(d().designs.filter((x) => x.designNo.startsWith('BIG-'))).toHaveLength(200);
  const after = (await period(always)).checks!.closing;
  expect(after.stock - before.stock).toBe(4000 * 60_000);
  expect(after.books - before.books).toBe(4000 * 60_000);
  expect(await shop.booksDifference()).toBe(0);
}, 60_000);

it('saves nothing of a file with one wrong row, and no vendor bill twice', async () => {
  await as(shop.owner);
  const counts = () => shop.sql<object>(`select jsonb_build_array((select count(*) from public.designs), (select count(*) from public.batches), (select count(*) from public.stock_movements)) as v`);
  const before = await counts();
  const f = file(TEMPLATE.map((r, i) => (i ? ['NEW-1', ...r.slice(1)] : r)));
  const input = { kind: 'opening' as const, receivedOn: localDay(), freight: 0, packing: 0, otherCharges: 0 };
  await expect(act.importStock({}, { ...input, lines: [f.lines[0]!, { ...f.lines[1]!, listPrice: 999_999_900 }] }, f.designs, main())).rejects.toThrow();
  await expect(act.importStock({}, { ...input, lines: f.lines }, [{ ...f.designs[0]!, designNo: 'mj-101' }], main())).rejects.toThrow(/already used/);
  expect(await counts()).toEqual(before);

  const people = checkParties([['Name', 'Mobile'], ['Jaipur Mojdi', '9876543210'], ['Agra Shoes', '']], 'vendor', d().parties);
  shop.lose.add('import_parties');
  await expect(act.importParties('vendor', people.rows)).rejects.toThrow(/did not arrive/);
  expect(await act.importParties('vendor', people.rows)).toBe(2);
  expect(d().parties.filter((p) => p.kind === 'vendor')).toHaveLength(2);
  await expect(act.importParties('vendor', people.rows)).rejects.toThrow(/already in the list/);
  const vendorId = d().parties.find((p) => p.name === 'Jaipur Mojdi')!.id;
  const rows = TEMPLATE.map((r, i) => (i ? ['NEW-2', ...r.slice(1, 11), ' Desi Walk '] : r));
  const no = await bring(rows, { kind: 'purchase', vendorId, vendorBillNo: 'JM/7', gst: 27_000 });
  expect(await shop.sql(`select sum(amount)::int as v from public.book_lines where account = 'creditors'`)).toBe(-(9 * 60_000 + 27_000));
  expect(d().designs.find((x) => x.designNo === 'NEW-2')!.brand).toBe('Desi Walk');
  expect(await shop.sql(`select jsonb_object_agg(design_no, brand) as v from public.designs where design_no in ('NEW-2', 'BIG-0')`)).toEqual({ 'NEW-2': 'Desi Walk', 'BIG-0': null });
  await expect(bring(rows, { kind: 'purchase', vendorId, vendorBillNo: 'jm/7' })).rejects.toThrow(/already entered/);
  expect(Math.max(...d().batches.map((b) => b.lotNo))).toBe(no);
});

it('numbers orders to vendors and shows what is still to come', async () => {
  await as(shop.owner, 'reorder');
  const vendorId = d().parties.find((p) => p.name === 'Jaipur Mojdi')!.id;
  const list = async () => (await engine.query<{ orders: { id: string; no: number; at: string; by: string; vendor: string; vendor_id: string; due_on: string | null; closed_at: string | null; lines: { variant_id: string; qty: number }[] }[] }>('vendor_order_list')).orders
    .map((o): PlacedOrder => ({ id: o.id, no: o.no, at: new Date(o.at).toISOString(), by: o.by, vendor: o.vendor, vendorId: o.vendor_id, ...(o.due_on ? { dueOn: o.due_on } : {}), ...(o.closed_at ? { closed: { at: new Date(o.closed_at).toISOString(), by: '' } } : {}), lines: o.lines.map((l) => ({ variantId: l.variant_id, qty: l.qty })) }));
  const states = async () => orderStates(await list(), d().batches, d().purchases).map((s) => [s.order.no, s.lines[0]!.got, s.due]);
  const line = (qty: number) => [{ variantId: variant('7').id, qty, vendor: 'Jaipur Mojdi' }];
  shop.lose.add('save_vendor_order');
  await expect(act.saveVendorOrder(vendorId, line(6), addDays(localDay(), 7), 'Soft sole')).rejects.toThrow(/did not arrive/);
  expect(await act.saveVendorOrder(vendorId, line(6), addDays(localDay(), 7), 'Soft sole')).toBe(1);
  await expect(act.saveVendorOrder(vendorId, line(6), addDays(localDay(), -1), '')).rejects.toThrow(/is over/);
  await stockActions.orderFromVendor(vendorId, line(3)); // the old way gets a number too
  expect(await states()).toEqual([[2, 0, 3], [1, 0, 6]]);
  await engine.receivePurchase({
    kind: 'purchase', vendorId, receivedOn: localDay(), freight: 0, packing: 0, otherCharges: 0,
    lines: [{ designId: variant('7').designId, size: '7', colour: 'Maroon', qty: 4, unitCost: 60_000, listPrice: variant('7').listPrice, mrp: variant('7').mrp, floorPrice: 0 }],
  });
  expect(await states()).toEqual([[2, 0, 3], [1, 4, 2]]);
  await stockActions.closeVendorOrder(useReorder.getState().placed.find((o) => o.lines[0]!.qty === 6)!.id);
  expect(await states()).toEqual([[2, 0, 3], [1, 4, 0]]);
});

it('keeps shelves, which a counter can read without internet', async () => {
  await as(manager);
  await act.saveShelf(variant('7').designId, main(), ' B3 ');
  await as(shop.device);
  expect(useShelves.getState().at).toEqual({ [shelfKey(variant('7').designId, main())]: 'B3' });
  await expect(act.saveShelf(variant('7').designId, main(), 'C1')).rejects.toThrow(/own login/);
  await as(shop.owner);
  await act.saveShelf(variant('7').designId, main(), '');
  expect(useShelves.getState().at).toEqual({});
});

it('gives each login only what it may see and do', async () => {
  const stranger = await shop.server.addLogin();
  const biz = await shop.sql<string>('select id::text as v from public.businesses');
  const b = bounds(always);
  const p = { id: crypto.randomUUID(), business_id: biz };
  const senior: [string, Record<string, unknown>][] = [
    ['stock_period', b], ['adjustment_list', b], ['adjustment_photo', { p_id: p.id }], ['vendor_order_list', {}], ['save_adjustment', { p }], ['import_stock', { p }], ['import_parties', { p }], ['save_vendor_order', { p }],
    ['save_shelf', { p_design: p.id, p_location: p.id, p_shelf: 'A' }],
  ];
  for (const [fn, args] of [...senior, ['change_prices', { p }], ['price_change_list', {}], ['stock_history', { ...b, p_variant: variant('7').id }], ['stock_shelves', {}]] as typeof senior) expect(await refused(stranger, fn, args), fn).toBeTruthy();
  for (const [fn, args] of senior) expect(await refused(shop.device, fn, args), fn).toMatch(/own login|owner|manager/i);
  for (const login of [shop.device, manager]) for (const fn of ['change_prices', 'price_change_list']) expect(await refused(login, fn, fn === 'change_prices' ? { p } : {}), fn).toMatch(/owner/i);

  await as(manager);
  const s = await period(always);
  expect(s.rows.length).toBeGreaterThan(2000);
  expect([s.costs, s.checks]).toEqual([undefined, undefined]);
  expect(await adjust('8', 1, 'lost')).toBeGreaterThan(0);
  expect((await engine.query<{ rows: { value: number | null }[] }>('adjustment_list', b)).rows.every((r) => r.value === null)).toBe(true);

  // A counter sees pairs and papers of an item, but no cost and no bill number of the vendor.
  await as(shop.device);
  const seen = JSON.stringify(await history(always, { p_design: d().variants.find((v) => d().designs.find((x) => x.id === v.designId)?.designNo === 'NEW-2')!.designId }));
  expect(seen).toContain('"purchase"');
  expect(seen).not.toMatch(/cost|JM\/7/);
  for (const [table, login] of [['stock_adjustments', shop.device], ['price_changes', shop.device], ['price_changes', manager], ['stock_adjustment_lines', manager]] as const) {
    const answer = await shop.server.insert(login, table, { id: crypto.randomUUID(), business_id: biz }, null);
    expect(answer.error, table).toBeTruthy();
  }
  expect((await shop.server.insert(shop.owner, 'stock_adjustments', { id: crypto.randomUUID(), business_id: biz }, null)).error).toBeTruthy();
});

it('says what is missing on a database without this file, and the counter goes on', async () => {
  await as(shop.owner);
  const old = await LiveShop.start('20261227001400');
  try {
    engine = await old.open(old.owner);
    vi.spyOn(account, 'theEngine').mockReturnValue(engine);
    const v = d().variants[0]!;
    const picked = setTyped(NOTHING_PICKED, v.id, 1, d().batches);
    expect(lotsFor({ locationId: d().locations[0]!.id, reason: 'lost', note: '', picked })).toHaveLength(1);
    await expect(act.saveAdjustment({ locationId: d().locations[0]!.id, reason: 'lost', note: '', picked })).rejects.toThrow(OLD_DATABASE);
    await expect(act.saveShelf(v.designId, d().locations[0]!.id, 'A')).rejects.toThrow(OLD_DATABASE);
    await old.open(old.device);
    d().openShift(person('Priya').id, 0);
    sellOne('7');
    await vi.waitFor(() => expect(unsent()).toEqual([]));
  } finally {
    await old.server.db.close();
  }
}, 60_000);
