import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import type { Papers } from '../../src/data/papers';
import { usePayables } from '../../src/data/payablesStore';
import { joinCorrections } from '../../src/data/moneyRules';
import { monthPeriod, quickPeriod, shiftMonth, type Period } from '../../src/data/period';
import { localDay } from '../../src/data/purchase';
import { dayRows, daysAgainst, moneyDays, monthsAgainst, returnsRegister, salesRegister, sum, type DayRow, type MoneyRow } from '../../src/data/reportCentre';
import { cashByPerson, discountOf, newAgainstReturning, notSeen, topBuyers, vendorDues } from '../../src/data/reportCentrePeople';
import { itemRows, lotRows, vendorRows } from '../../src/data/reportCentreStock';
import { saleFacts, totalFacts } from '../../src/data/reports';
import { useCounter, useData } from '../../src/data/store';
import * as account from '../../src/live/account';
import { OLD_DATABASE, useLive, type Engine } from '../../src/live/engine';
import { useOutbox } from '../../src/live/outbox';
import { bounds, canShow, papersOf, type PapersAnswer } from '../../src/live/papers';
import { loadError } from '../../src/live/period';
import {
  joinPapers, piecesOf, readBuyers, readDays, readDues, readPeople, readStock, withZone, type BuyersAnswer, type DaysAnswer, type DuesAnswer, type PeopleAnswer, type StockAnswer,
} from '../../src/live/reportCentre';
import { LiveShop, person, sellOne, unsent, vi } from './helpers';
import type { Login } from './server';

const today = localDay();
const lastMonth = shiftMonth(today.slice(0, 7), -3);
const long: Period = { from: `${shiftMonth(lastMonth, -1)}-01`, to: today };
const old = monthPeriod(lastMonth);
const PERIODS = [long, old, quickPeriod('today'), quickPeriod('month')];

const QUESTIONS = [['report_days', withZone(long)], ['report_stock', {}], ['report_buyers', {}], ['report_people', bounds(long)], ['report_dues', {}], ['report_money', withZone(long)]] as const;

let shop: LiveShop;
let manager: Login;
let engine: Engine;
let front: string;
const state = () => useData.getState();
const party = (name: string) => state().parties.find((p) => p.name === name)!;
const minus = (n = 0) => 0 - n;

async function as(login: Login, ...routes: string[]): Promise<Engine> {
  engine = await shop.open(login, ...routes);
  vi.spyOn(account, 'theEngine').mockReturnValue(engine);
  return engine;
}
const papersFor = async (p: Period): Promise<Papers> => {
  const parts: PapersAnswer[] = [];
  for (const x of piecesOf(p)) parts.push(await engine.query<PapersAnswer>('shop_papers', bounds(x)));
  const all = joinPapers(parts);
  const s = useLive.getState().snapshot!;
  expect(canShow(all, s)).toBe(true);
  return papersOf(all, p, s, state());
};
const daysFor = async (p: Period): Promise<DayRow[]> => readDays(await engine.query<DaysAnswer>('report_days', withZone(p)));
const stock = async () => readStock(await engine.query<StockAnswer>('report_stock'));
const buyers = async () => readBuyers(await engine.query<BuyersAnswer>('report_buyers'));
const people = async (p: Period) => readPeople(await engine.query<PeopleAnswer>('report_people', bounds(p)));
/** The books of the server, added up without any code of the app. */
async function books(p: Period): Promise<Record<string, number>> {
  const b = bounds(p);
  return shop.sql<Record<string, number>>(
    `select coalesce(jsonb_object_agg(account, amount), '{}') as v from (select account, sum(amount)::bigint as amount from public.book_lines where at >= $1 and at < $2 group by 1) x`, [b.p_from, b.p_until]);
}
const backdate = (table: string, column: string, id: string, day: string) =>
  shop.server.db.exec(`alter table public.${table} disable trigger user; update public.${table} set ${column} = '${day}T12:00:00Z' where id = '${id}'; alter table public.${table} enable trigger user;`);

beforeAll(async () => {
  shop = await LiveShop.start();
  await as(shop.owner);
  const me = useCounter.getState().activeStaffId!;
  state().saveParty({ kind: 'vendor', name: 'Agra Footwear' }, me);
  state().saveParty({ kind: 'customer', name: 'Sunita', mobile: '9811100001', creditLimit: 900_000 }, me);
  await engine.sync();
  await engine.receivePurchase({
    kind: 'purchase', vendorId: party('Agra Footwear').id, vendorBillNo: 'V-1', receivedOn: `${lastMonth}-10`, freight: 20_000, packing: 0, otherCharges: 0, gst: 25_000,
    lines: [{ designId: state().designs[0]!.id, size: '9', colour: 'Gold', qty: 10, unitCost: 50_000, listPrice: 100_000, mrp: 120_000, floorPrice: 60_000 }],
  });
  manager = await shop.server.addLogin();
  const biz = useLive.getState().snapshot!.business.id;
  await shop.server.db.query(`insert into public.business_members (business_id, user_id, role) values ($1, $2, 'manager')`, [biz, manager.id]);
  await shop.server.db.query(`insert into public.staff (business_id, name, role, max_discount_percent, active, user_id) values ($1, 'Mohan', 'manager', 20, true, $2)`, [biz, manager.id]);

  // Three months ago: a bill on a number only, one of Sunita on udhaar. Today: one more of each, one cancelled, one return.
  await as(shop.device);
  front = useLive.getState().snapshot!.device!.id;
  state().openShift(person('Priya').id, 500_000);
  const first = sellOne('7', { mobile: '9999900000' });
  const udhaar = sellOne('8', { customerId: party('Sunita').id, payments: (total) => [{ mode: 'credit', amount: total }] });
  sellOne('9', { customerId: party('Sunita').id, payments: (total) => [{ mode: 'upi', amount: total }] });
  sellOne('9');
  const wrong = sellOne('7');
  await engine.sync();
  expect(unsent()).toEqual([]);
  // The drawer is 10 rupees short
  state().closeShift(person('Priya').id, {}, 500_000 + 3 * 100_000 - 1_000);
  state().openShift(person('Priya').id, 500_000);
  await engine.sync();
  await as(shop.owner);
  await engine.query('cancel_bill', { p_bill: wrong.id, p_reason: 'Mistake' });
  await engine.takeReturn({ billId: first.id, lines: [{ billLine: 0, qty: 1, damaged: true }], reason: 'Sole came off', settle: 'cash', deviceId: front, staffId: person('Asha').id });
  await backdate('bills', 'billed_at', first.id, `${lastMonth}-12`);
  await backdate('bills', 'billed_at', udhaar.id, `${lastMonth}-14`);
  await shop.server.db.exec(`update public.purchases set created_at = '${lastMonth}-10T12:00:00Z' where kind = 'purchase'`);
  useOutbox.setState({ items: [] });
  await engine.sync({ force: true });
});
afterAll(() => shop.server.db.close());
beforeEach(async () => {
  await as(shop.owner, 'payables', 'reports');
});

it('gives the sales of any period as the books have them, also when asked month by month', async () => {
  expect(piecesOf(long).length).toBeGreaterThan(3);
  for (const p of PERIODS) {
    const [papers, b] = [await papersFor(p), await books(p)];
    const [bills, returns] = [salesRegister(papers, p), returnsRegister(papers, p)];
    expect(sum(bills, (r) => r.taxable ?? 0) - sum(returns, (r) => r.taxable)).toBe(minus(b.sales));
    expect(sum(bills, (r) => r.tax ?? 0) - sum(returns, (r) => r.tax)).toBe(minus(b.gst_output));
    expect(sum(bills, (r) => r.roundOff ?? 0) - sum(returns, (r) => r.roundOff)).toBe(minus(b.round_off));
    const t = totalFacts(saleFacts(papers, p));
    expect(t.profit).toBe(minus(b.sales) - (b.cogs ?? 0) - (b.stock_loss ?? 0));
    // The days added up by the server are the days added up here
    const sorted = (rows: DayRow[]) => [...rows].sort((x, y) => x.day.localeCompare(y.day));
    expect(sorted(await daysFor(p))).toEqual(sorted(dayRows(saleFacts(papers, p))));
  }
  const months = monthsAgainst(await daysFor(long), long);
  expect(sum(months, (r) => r.taxable)).toBe(minus((await books(long)).sales));
  expect(daysAgainst(await daysFor(long), quickPeriod('today'), 'year')).toMatchObject([{ now: today, then: null, bills: 2, returned: 1 }]);
});

it('knows every lot since the start, equal to stock and books', async () => {
  const states = await stock();
  const all = await books({ from: '2020-01-01', to: today });
  expect(sum(states, (s) => s.left)).toBe(await shop.sql('select sum(qty)::int as v from public.stock_movements'));
  expect(sum(states, (s) => s.taxable)).toBe(minus(all.sales));
  expect(sum(states, (s) => s.taxable - s.cost!)).toBe(minus(all.sales) - (all.cogs ?? 0) - (all.stock_loss ?? 0));
  expect(sum(states, (s) => s.sold)).toBe(4);
  expect(sum(states, (s) => s.back)).toBe(1);
  const lots = lotRows(state(), states, old);
  expect(lots).toMatchObject([{ vendor: 'Agra Footwear', bought: 10, sold: 2, left: 8, other: 0, value: 520_000, through: 20 }]);
  expect(sum(lots, (l) => l.value)).toBe((await books(old)).stock! + (await books(old)).cogs!);
  expect(vendorRows(lots)[0]!.toSell).toBeGreaterThan(60);
  const items = itemRows(state(), states, saleFacts(await papersFor(long), long), long, '', today);
  expect(items).toMatchObject([{ sold: 3, soldEver: 3, lastSold: today }]);
});

it('knows since when a customer comes', async () => {
  const history = await buyers();
  const sunita = party('Sunita').id;
  expect(history.map((h) => [h.key, h.bills]).sort()).toEqual([['9999900000', 1], [sunita, 2]].sort());
  expect(history.find((h) => h.key === '9999900000')).toMatchObject({ spent: 0 });
  const p = quickPeriod('today');
  const facts = saleFacts(await papersFor(p), p);
  expect(newAgainstReturning(facts, history, state().parties, p)).toMatchObject([{ label: 'Came again', people: 2, bills: 1 }, { label: 'No name or number', bills: 1 }]);
  expect(sum(topBuyers(facts, history, state().parties), (r) => r.sales)).toBe(totalFacts(facts).sales);
  expect(notSeen(history, state().parties, 30, today)).toEqual([]);
  // A deleted customer's bills belong to nobody
  await shop.server.db.exec(`reset role; begin; alter table public.parties disable trigger user;
    update public.parties set erased_at = now(), name = 'Deleted customer', mobile = null, gstin = null, address = null where id = '${sunita}'`);
  expect((await buyers()).map((h) => h.key)).toEqual(['9999900000']);
  await shop.server.db.exec('reset role; rollback');
  expect(await buyers()).toHaveLength(2);
});

it('shows shifts, approvals, dues and money as the books have them', async () => {
  const p = quickPeriod('today');
  await shop.server.db.exec(`alter table public.approval_requests disable trigger user;
    insert into public.approval_requests (id, business_id, location_id, requested_by, approver_role, reason, qty, list_price, asked_price, status, decided_price, decided_by, decided_at)
    select gen_random_uuid(), s.business_id, d.location_id, s.id, 'owner', 'below_floor', 2, 100000, 70000, 'countered', 80000, s.id, now() from public.staff s cross join public.devices d where s.name = 'Priya';
    alter table public.approval_requests enable trigger user;`);
  const { shifts, approvals } = await people(p);
  expect(shifts).toMatchObject([{ counter: 'Front', difference: -1_000 }]);
  expect(cashByPerson(shifts)[0]!.net).toBe(minus((await books(p)).cash_difference));
  expect(approvals.map((a) => [discountOf(a, 'asked'), discountOf(a, 'given')])).toEqual([[60_000, 40_000]]);
  expect((await people(old)).approvals).toEqual([]);

  // Part of the old udhaar comes in
  await engine.takeMoney({ partyId: party('Sunita').id, amount: 30_000, how: 'upi', reference: 'UTR9', staffId: person('Asha').id, deviceId: front });
  const dues = readDues(await engine.query<DuesAnswer>('report_dues'));
  expect(sum(dues, (d) => d.owed)).toBe((await books({ from: '2020-01-01', to: today })).debtors);
  expect(dues[0]).toMatchObject({ partyId: party('Sunita').id, d30: 0, d60: 0 });
  expect(dues[0]!.d90 + dues[0]!.older).toBe(dues[0]!.owed);
  const days = moneyDays((await engine.query<{ rows: MoneyRow[] }>('report_money', withZone(p))).rows);
  const b = await books(p);
  expect(sum(days, (d) => d.bank)).toBe(b.bank);
  expect(sum(days, (d) => d.cash)).toBe(b.cash! + 1_000); // the short cash is not from a customer

  const { books: vendor, corrections } = usePayables.getState().live!;
  const owed = vendorDues(joinCorrections(vendor, corrections), state().purchases, today);
  expect(sum(owed, (d) => d.owed)).toBe(minus((await books({ from: '2020-01-01', to: today })).creditors));
  expect(owed[0]!.d30).toBe(0);
});

it('gives a manager the same figures without cost, and a counter nothing', async () => {
  const p = long;
  const mine = await daysFor(p);
  const all = await stock();
  await as(manager);
  expect(await daysFor(p)).toEqual(mine);
  const answer = await engine.query<StockAnswer>('report_stock');
  expect(answer.rows.length).toBe(all.length);
  expect(JSON.stringify([answer, await engine.query('report_people', bounds(p)), await engine.query('report_buyers'), await engine.query('report_dues'), await engine.query('report_money', withZone(p))])).not.toMatch(/cost|profit/);
  await as(shop.device);
  for (const [fn, args] of QUESTIONS) {
    await expect(engine.query(fn, args), fn).rejects.toThrow(/owner or a manager/);
  }
  // Someone with no login, and the owner of another shop
  expect((await shop.server.rpc(null, 'report_stock', {})).error?.code).toBe('42501');
  const stranger = await shop.server.addLogin();
  expect((await shop.server.rpc(stranger, 'report_stock', {})).error).toBeTruthy();
  await shop.server.rpc(stranger, 'create_business', { p_name: 'Other', p_legal_name: 'Other', p_state_code: '27', p_gstin: null, p_owner_name: 'Ravi' });
  expect((await shop.server.rpc(stranger, 'report_stock', {})).data).toMatchObject({ rows: [] });
  expect((await shop.server.rpc(stranger, 'report_buyers', {})).data).toMatchObject({ rows: [] });
});

it('keeps the counter selling without the new SQL, says what is missing, and takes the SQL once', async () => {
  const before = await LiveShop.start('20261227001400');
  try {
    const counter = await before.open(before.device);
    state().openShift(person('Priya').id, 100_000);
    const bill = sellOne('7');
    await counter.sync();
    expect(unsent()).toEqual([]);
    const owner = await before.open(before.owner, 'reports');
    for (const [fn, args] of QUESTIONS) await expect(owner.query(fn, args), fn).rejects.toSatisfy((e) => loadError(e) === OLD_DATABASE);
    const totals = () => before.sql<object>(`select jsonb_build_object('books', (select jsonb_object_agg(account, a) from (select account, sum(amount) as a from public.book_lines group by 1) x),
      'stock', (select sum(qty) from public.stock_movements), 'bills', (select count(*) from public.bills)) as v`);
    const was = await totals();
    await before.server.db.exec('reset role');
    const file = readFileSync('supabase/migrations/20261227001500_live_reports.sql', 'utf8');
    await before.server.db.exec(file);
    expect(await totals()).toEqual(was);
    await expect(before.server.db.exec(file)).rejects.toThrow('This file was already run. There is nothing more to do.');
    const p = quickPeriod('today');
    expect(readDays(await owner.query<DaysAnswer>('report_days', withZone(p)))).toMatchObject([{ bills: 1, taxable: bill.taxable }]);
  } finally {
    await before.server.db.close();
  }
});
