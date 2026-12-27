/** Gift vouchers, combos and coupons, deliveries, bill languages, targets and unusual activity on the live shop. */
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { useCounterWork, useUnsentWork, voucherLeft } from '../../src/data/counterWork';
import { useOffers } from '../../src/data/offerStore';
import { localDay } from '../../src/data/purchase';
import { useCounter, useData } from '../../src/data/store';
import * as account from '../../src/live/account';
import * as work from '../../src/live/actions/counterWork';
import * as stock from '../../src/live/actions/stock';
import { useLive, type Engine } from '../../src/live/engine';
import { offerDiscount, type Offer } from '../../src/domain/offers';
import { migrationsAfter } from '../db/database';
import { LiveShop, person, sellOne, unsent } from './helpers';
import type { Login } from './server';

vi.hoisted(() => {
  const kept = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
});
vi.mock('../../src/data/mode', () => ({ LIVE: true, SUPABASE: null, CAN_LEAVE_DEMO: false, storageName: (n: string) => n, openMode: () => undefined }));

const today = localDay();
let shop: LiveShop;
let engine: Engine;
let manager: Login;
const state = () => useData.getState();
const vouchers = () => useCounterWork.getState().vouchers;
async function as(login: Login, ...routes: string[]): Promise<Engine> {
  engine = await shop.open(login, ...routes);
  vi.spyOn(account, 'theEngine').mockReturnValue(engine);
  return engine;
}
const customer = () => state().parties.find((p) => p.name === 'Gita')!;
const drawer = () => shop.sql(`select app.drawer_cash((select id from public.shifts where closed_at is null))::int as v`);

beforeAll(async () => {
  shop = await LiveShop.start();
  await as(shop.owner);
  state().saveParty({ kind: 'customer', name: 'Gita', mobile: '9810000055' }, useCounter.getState().activeStaffId!);
  await engine.sync();
  manager = await shop.server.addLogin();
  const biz = useLive.getState().snapshot!.business.id;
  await shop.server.db.query(`insert into public.business_members (business_id, user_id, role) values ($1, $2, 'manager')`, [biz, manager.id]);
  await shop.server.db.query(`insert into public.staff (business_id, name, role, max_discount_percent, active, user_id) values ($1, 'Mohan', 'manager', 20, true, $2)`, [biz, manager.id]);
  await as(shop.device);
  state().openShift(person('Priya').id, 100_000);
  await engine.sync();
}, 60_000);
afterAll(() => shop.server.db.close());

it('sells a gift voucher once, pays a bill with it, and takes an unused one back', async () => {
  await as(shop.device, 'vouchers');
  const priya = person('Priya').id;
  await expect(work.makeVoucher({ amount: 5_000, how: 'cash' }, priya)).rejects.toThrow(/₹100 to/);
  shop.lose.add('sell_gift_voucher');
  const input = { amount: 150_000, buyer: 'Ravi', mobile: '9810000001', how: 'cash' as const };
  await expect(work.makeVoucher(input, priya)).rejects.toThrow(/Press again/);
  const v = await work.makeVoucher(input, priya);
  expect(v).toMatchObject({ no: expect.stringMatching(/^GV\/\d{4}\/00000001$/), amount: 150_000, balance: 150_000, buyer: 'Ravi' });
  expect(vouchers()).toHaveLength(1);
  expect(await drawer()).toBe(250_000);
  // It is money owed, not a sale
  expect(await shop.sql(`select coalesce(sum(amount), 0)::int as v from public.book_lines where account = 'credit_notes'`)).toBe(-150_000);
  expect(await shop.booksDifference()).toBe(0);

  const bill = sellOne('8', { payments: (total) => [{ mode: 'credit_note', amount: total, reference: v.no }] });
  await engine.sync();
  await engine.sync();
  expect(unsent()).toEqual([]);
  expect(voucherLeft(vouchers()[0]!, state().creditNotes)).toBe(150_000 - bill.total);
  const other = await work.makeVoucher({ amount: 50_000, how: 'upi', reference: 'T1' }, priya);
  await expect(work.takeVoucherBack(other.id, 'cash', priya)).rejects.toThrow(/owner or a manager/);

  await as(manager, 'vouchers');
  await expect(work.takeVoucherBack(v.id, 'upi', person('Mohan').id)).rejects.toThrow(/already bought/);
  await work.takeVoucherBack(other.id, 'upi', person('Mohan').id);
  expect(vouchers().find((x) => x.id === other.id)).toMatchObject({ voided: true, balance: 0 });
  await expect(shop.sql(`insert into public.credit_note_uses (business_id, credit_note_id, bill_id, amount) select business_id, $1, id, 100 from public.bills limit 1 returning amount as v`, [other.id])).rejects.toThrow(/taken back/);
  expect(await shop.sql(`select coalesce(sum(amount), 0)::int as v from public.book_lines where account = 'credit_notes'`)).toBe(bill.total - 150_000);
  expect(await shop.booksDifference()).toBe(0);
  // The history knows the voucher but not the buyer
  expect(await shop.sql(`select count(*)::int as v from public.audit_events where table_name = 'gift_vouchers' and (new_data::text like '%Ravi%' or new_data::text like '%9810000001%')`)).toBe(0);
});

it('gives combos and coupons, and the server counts them like the app', async () => {
  await as(shop.owner);
  const me = person('Asha').id;
  const base = { percent: 0, get: 0, minBill: 0, from: '2026-01-01', to: '2099-12-31', active: true, belowFloor: false, categories: [] as string[] };
  await stock.saveOffer({ ...base, name: 'Three', type: 'bundle', buy: 3, amount: 250_000 }, me);
  await stock.saveOffer({ ...base, name: 'Pair set', type: 'set', buy: 0, amount: 150_000, categories: ['mojdi', 'juti'], code: 'JODI' }, me);
  await expect(stock.saveOffer({ ...base, name: 'Bad', type: 'bundle', buy: 1, amount: 100 }, me)).rejects.toThrow(/2 or more/);
  await expect(stock.saveOffer({ ...base, name: 'Again', type: 'percent', percent: 5, buy: 0, amount: 0, code: 'JODI' }, me)).rejects.toThrow(/has this code/);
  const saved = (name: string) => useOffers.getState().offers.find((o) => o.name === name)!;
  expect(useCounterWork.getState().codes).toEqual({ [saved('Pair set').id]: 'JODI' });
  const cases: [string, number, number][][] = [
    [['mojdi', 3, 100_000]], [['mojdi', 5, 100_000], ['juti', 2, 70_050]], [['mojdi', 2, 100_000]], [['juti', 1, 90_000], ['mojdi', 1, 80_000]], [['mojdi', 3, 50_000]], [['mojdi', 1, 100_000], ['juti', 3, 95_000]],
  ];
  for (const name of ['Three', 'Pair set']) {
    const o: Offer = saved(name);
    for (const c of cases) {
      const pairs = c.map(([category, qty, price]) => ({ category, qty, listPrice: price, unitPrice: price }));
      const sent = JSON.stringify(pairs.map((p) => ({ category: p.category, qty: p.qty, list_price: p.listPrice, unit_price: p.unitPrice })));
      expect([name, c, await shop.sql(`select app.offer_discount(o, $1, public.ist_day(now()))::int as v from public.offers o where o.id = $2`, [sent, o.id])]).toEqual([name, c, offerDiscount(o, pairs, today)]);
    }
  }
  expect(offerDiscount(saved('Three'), [{ category: 'mojdi', qty: 3, listPrice: 100_000, unitPrice: 100_000 }], today)).toBe(50_000);
  await stock.saveOffer({ ...saved('Pair set'), code: 'NEW1' }, me);
  expect(Object.values(useCounterWork.getState().codes)).toEqual(['NEW1']);
  await stock.saveOffer({ ...saved('Pair set') }, me);
  expect(useCounterWork.getState().codes).toEqual({});
});

it('books a delivery without internet, sends it after its bill, and closes it', async () => {
  await as(shop.device);
  const priya = person('Priya').id;
  shop.network = 'off';
  await engine.sync();
  const bill = sellOne('7', { customerId: customer().id });
  const d = work.bookDelivery({ name: 'Gita', mobile: '9810000055', address: '12 Station Road', charge: 5_000, dueOn: today }, bill, priya);
  await expect(work.moveDelivery(d.id, { step: 'sent', carrier: 'Raju' }, priya)).rejects.toThrow(/not on the server yet/);
  shop.network = 'on';
  await engine.sync();
  shop.lose.add('save_delivery');
  await work.sendWork();
  await work.sendWork();
  expect(useUnsentWork.getState().deliveries).toEqual([]);
  await engine.sync();
  expect(useCounterWork.getState().deliveries).toMatchObject([{ id: d.id, billNo: bill.billNo, address: '12 Station Road', charge: 5_000, toPay: 0 }]);
  await work.moveDelivery(d.id, { step: 'sent', carrier: 'Raju' }, priya);
  await as(manager);
  const gita = customer();
  await expect(engine.query('delete_customer', { p_customer: gita.id })).rejects.toThrow(/on the way/);
  await as(shop.device);
  await work.moveDelivery(d.id, { step: 'delivered' }, priya);
  await expect(work.moveDelivery(d.id, { step: 'back' }, priya)).rejects.toThrow(/already closed/);
  expect(useCounterWork.getState().deliveries[0]).toMatchObject({ outcome: 'delivered', carrier: 'Raju' });
  // A second one for the same bill is refused and stays on the page with its reason
  work.bookDelivery({ address: '99 Other Road', charge: 0, dueOn: today }, bill, priya);
  await vi.waitFor(() => expect(useUnsentWork.getState().deliveries).toMatchObject([{ error: expect.stringMatching(/already has a delivery/) }]));
  work.fixDelivery(useUnsentWork.getState().deliveries[0]!.id, null);
  expect(useUnsentWork.getState().deliveries).toEqual([]);
  expect(await shop.sql(`select count(*)::int as v from public.audit_events where table_name = 'deliveries' and new_data::text like '%Station%'`)).toBe(0);
});

it('remembers the language of a bill and counts the target', async () => {
  await as(shop.device);
  await work.keepLanguage(customer().id, 'gu', person('Priya').id);
  await shop.server.db.query(`insert into public.staff_targets (business_id, staff_id, month, amount) select business_id, id, date_trunc('month', public.ist_day(now())::timestamp)::date, 1000000 from public.staff where name = 'Priya'`);
  await as(manager);
  await engine.sync({ force: true });
  expect(useCounterWork.getState().languages).toEqual({ [customer().id]: 'gu' });
  const sold = await shop.sql(`select sum(l.gross)::int as v from public.bill_lines l join public.staff s on s.id = l.salesperson_id where s.name = 'Priya'`);
  expect(useCounterWork.getState().targets).toEqual([{ staffId: person('Priya').id, month: today.slice(0, 7), target: 1_000_000, sales: sold }]);
});

it('tells the owner about pairs taken off, and nobody else', async () => {
  await as(shop.device);
  const priya = person('Priya').id;
  shop.network = 'off';
  await engine.sync();
  work.noteEvent('line_removed', [{ qty: 1, unitPrice: 100_000 }], 'Velvet mojdi', priya);
  work.noteEvent('bill_cleared', [{ qty: 2, unitPrice: 100_000 }, { qty: 1, unitPrice: 50_000 }], '2 lines', priya);
  expect(useUnsentWork.getState().events).toHaveLength(2);
  shop.network = 'on';
  await engine.sync();
  shop.lose.add('save_counter_events');
  await work.sendWork();
  await work.sendWork();
  expect(useUnsentWork.getState().events).toEqual([]);
  await expect(engine.query('watch', { p_from: today, p_to: today })).rejects.toThrow(/owner or a manager/);
  await as(manager);
  const w = await engine.query<{ people: { staff_id: string; removed: number; removed_value: number; bills: number }[]; events: unknown[] }>('watch', { p_from: today, p_to: today });
  expect(w.people.find((p) => p.staff_id === priya)).toMatchObject({ removed: 4, removed_value: 350_000, bills: 2 });
  expect(w.events).toHaveLength(2);
});

it('leaves no name behind when a customer is deleted', async () => {
  await as(shop.owner);
  await engine.query('delete_customer', { p_customer: customer().id });
  expect(await shop.sql(`select count(*)::int as v from public.deliveries where name is not null or address is not null or mobile is not null`)).toBe(0);
  await engine.sync({ force: true });
  expect(useCounterWork.getState().languages).toEqual({});
});

it('bills on a database without this file, and works as soon as it is run', async () => {
  const old = await LiveShop.start('20261227002000');
  const e = await old.open(old.device);
  vi.spyOn(account, 'theEngine').mockReturnValue(e);
  state().openShift(person('Priya').id, 0);
  const bill = sellOne('8');
  work.noteEvent('line_removed', [{ qty: 1, unitPrice: 100 }], 'x', person('Priya').id);
  work.bookDelivery({ address: '12 Station Road', charge: 0, dueOn: today }, bill, person('Priya').id);
  await e.sync();
  await work.sendWork();
  expect(unsent()).toEqual([]);
  expect(useUnsentWork.getState()).toMatchObject({ deliveries: [{ billId: bill.id }], events: [{ what: 'x' }] });
  await expect(work.makeVoucher({ amount: 50_000, how: 'cash' }, person('Priya').id)).rejects.toThrow(/older than this app/);
  await old.server.db.exec(migrationsAfter('20261227002000'));
  await expect(old.server.db.exec(migrationsAfter('20261227002000'))).rejects.toThrow(/already run/);
  await work.sendWork();
  await e.sync({ force: true });
  expect(useUnsentWork.getState()).toMatchObject({ deliveries: [], events: [] });
  expect(useCounterWork.getState().deliveries).toHaveLength(1);
  await old.server.db.close();
}, 60_000);
