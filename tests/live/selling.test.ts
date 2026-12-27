/** Group C on the live shop: the owner's screen, quotations, collection, day end, invoice settings and bill notes. */
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { debtRow, debtsOf } from '../../src/data/collect';
import { dayTotals, dayEndFrom, laterChange } from '../../src/data/dayEnd';
import { deskSales, waysOf } from '../../src/data/desk';
import { NO_PRINT } from '../../src/data/invoice';
import { joinCorrections } from '../../src/data/moneyRules';
import { DEFAULT_CREDIT_DAYS, billDue, openBills } from '../../src/data/payables';
import { usePayables } from '../../src/data/payablesStore';
import type { Papers } from '../../src/data/papers';
import { addDays, previousPeriod, type Period } from '../../src/data/period';
import { localDay } from '../../src/data/purchase';
import { stockAge } from '../../src/data/reports';
import { printOf, useLogos, useSelling, useUnsentExtras } from '../../src/data/sellingStore';
import { useCounter, useData } from '../../src/data/store';
import * as account from '../../src/live/account';
import * as money from '../../src/live/actions/money';
import * as selling from '../../src/live/actions/selling';
import { useLive, type Engine } from '../../src/live/engine';
import { bounds, booksOf, papersOf, type BooksAnswer, type PapersAnswer } from '../../src/live/papers';
import { migrationsAfter } from '../db/database';
import { LiveShop, person, sellOne, unsent } from './helpers';
import type { Login } from './server';

// The actions choose between the demo and the server by this; a test runs without a browser.
vi.hoisted(() => {
  const kept = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
});
vi.mock('../../src/data/mode', () => ({ LIVE: true, SUPABASE: null, CAN_LEAVE_DEMO: false, storageName: (n: string) => n, openMode: () => undefined }));

const today = localDay();
const month: Period = { from: `${today.slice(0, 7)}-01`, to: today };
let shop: LiveShop;
let manager: Login;
let engine: Engine;
let front: string;
const state = () => useData.getState();
const party = (name: string) => state().parties.find((p) => p.name === name)!;
const desk = () => useSelling.getState().desk!;

async function as(login: Login, ...routes: string[]): Promise<Engine> {
  engine = await shop.open(login, ...routes);
  vi.spyOn(account, 'theEngine').mockReturnValue(engine);
  return engine;
}
const papersFor = async (p: Period): Promise<Papers> => papersOf(await engine.query<PapersAnswer>('shop_papers', bounds(p)), p, useLive.getState().snapshot!, state());
const backdate = (table: string, column: string, id: string, day: string) =>
  shop.server.db.exec(`reset role; alter table public.${table} disable trigger user; update public.${table} set ${column} = '${day}T06:30:00Z' where id = '${id}'; alter table public.${table} enable trigger user;`);
const inBooks = (name: string) => shop.sql<number>('select coalesce(sum(amount), 0)::int as v from public.book_lines where account = $1', [name]);

beforeAll(async () => {
  shop = await LiveShop.start();
  await as(shop.owner);
  const me = useCounter.getState().activeStaffId!;
  state().saveParty({ kind: 'vendor', name: 'Agra Footwear', creditDays: 10 }, me);
  state().saveParty({ kind: 'vendor', name: 'Kanpur Leather' }, me);
  state().saveParty({ kind: 'customer', name: 'Ravi', mobile: '9810000001', creditLimit: 900_000, creditDays: 15 }, me);
  state().saveParty({ kind: 'customer', name: 'Sunita', mobile: '9810000002', creditLimit: 900_000 }, me);
  await engine.sync();
  const lot = (vendor: string, day: string, colour: string) => engine.receivePurchase({
    kind: 'purchase', vendorId: party(vendor).id, vendorBillNo: `V-${colour}`, receivedOn: day, freight: 10_000, packing: 0, otherCharges: 0, gst: 25_000,
    lines: [{ designId: state().designs[0]!.id, size: '9', colour, qty: 10, unitCost: 50_000, listPrice: 100_000, mrp: 120_000, floorPrice: 60_000 }],
  });
  await lot('Agra Footwear', addDays(today, -30), 'Gold');
  await lot('Agra Footwear', addDays(today, -5), 'Green');
  await lot('Kanpur Leather', addDays(today, -28), 'Blue');
  manager = await shop.server.addLogin();
  const biz = useLive.getState().snapshot!.business.id;
  await shop.server.db.query(`insert into public.business_members (business_id, user_id, role) values ($1, $2, 'manager')`, [biz, manager.id]);
  await shop.server.db.query(`insert into public.staff (business_id, name, role, max_discount_percent, active, user_id) values ($1, 'Mohan', 'manager', 20, true, $2)`, [biz, manager.id]);

  await as(shop.device);
  front = useLive.getState().snapshot!.device!.id;
  state().openShift(person('Priya').id, 200_000);
  const udhaar = (name: string, size: string) => sellOne(size, { customerId: party(name).id, mobile: party(name).mobile!, payments: (total) => [{ mode: 'cash', amount: 20_000 }, { mode: 'credit', amount: total - 20_000 }] });
  const old = udhaar('Ravi', '7');
  udhaar('Ravi', '8');
  const yesterday = sellOne('7');
  const back = sellOne('8');
  sellOne('7', { payments: (total) => [{ mode: 'upi', amount: total, reference: '412345678901' }] });
  udhaar('Sunita', '7');
  await engine.sync();
  expect(unsent()).toEqual([]);

  await as(shop.owner);
  await engine.takeReturn({ billId: back.id, lines: [{ billLine: 0, qty: 1, damaged: false }], reason: 'Too small', settle: 'cash', deviceId: front, staffId: me });
  await engine.takeMoney({ partyId: party('Ravi').id, amount: 30_000, how: 'cash', reference: '', staffId: me, deviceId: front });
  await engine.takeMoney({ partyId: party('Ravi').id, amount: 5_000, how: 'upi', reference: 'x1', staffId: me });
  await money.payVendor({ partyId: party('Agra Footwear').id, amount: 50_000, pay: { how: 'cash', deviceId: front }, asAdvance: false });
  await backdate('bills', 'billed_at', old.id, addDays(today, -40));
  await backdate('bills', 'billed_at', yesterday.id, addDays(today, -1));
}, 90_000);
afterAll(() => shop.server.db.close());

it('gives the owner the same figures as the reports, the books and the vendor page', async () => {
  await as(shop.owner, 'home', 'payables');
  const d = desk();
  const before = previousPeriod(month);
  const papers = await papersFor({ from: before.from < addDays(today, -1) ? before.from : addDays(today, -1), to: today });
  const day = { from: today, to: today };
  const eve = { from: addDays(today, -1), to: addDays(today, -1) };
  expect(d.today).toEqual(deskSales(papers, day, true));
  expect(d.today.bills).toBe(4);
  expect(d.today.returned).toBe(1);
  expect(d.yesterday).toEqual(deskSales(papers, eve, true));
  expect(d.yesterday.bills).toBe(1);
  expect(d.month).toEqual(deskSales(papers, month, true));
  expect(d.monthBefore).toEqual(deskSales(papers, before, true));
  expect(d.ways).toEqual(waysOf(papers, day));

  expect(d.udhaar.owed).toBe(await inBooks('debtors'));
  expect(d.udhaar.owed).toBe([...papers.debts!.values()].reduce((a, x) => a + x.owed, 0));
  expect(d.udhaar).toMatchObject({ people: 2, latePeople: 1 });

  expect(d.vendors.owed).toBe(-(await inBooks('creditors')));
  const live = usePayables.getState().live!;
  const joined = joinCorrections(live.books, live.corrections);
  const open = state().parties.flatMap((p) => openBills(joined, 'creditors', p.id).bills.filter((b) => b.left > 0).map((b) => ({
    left: b.left, days: billDue(state().purchases.find((x) => x.id === b.key)!.receivedOn, p.creditDays ?? DEFAULT_CREDIT_DAYS, undefined, today).daysLeft,
  })));
  const sum = (list: typeof open) => list.reduce((a, b) => a + b.left, 0);
  expect(d.vendors).toEqual({ owed: sum(open), overdue: sum(open.filter((b) => b.days < 0)), week: sum(open.filter((b) => b.days >= 0 && b.days <= 7)) });
  expect(d.vendors.overdue).toBeGreaterThan(0);
  expect(d.vendors.week).toBeGreaterThan(d.vendors.owed - d.vendors.overdue - 1);

  expect(d.stock.old).toBe(stockAge(state()).bands.at(-1)!.pairs);
  expect(d.shifts).toEqual([expect.objectContaining({ name: 'Front', cash: papers.drawers![0]!.cash, old: false })]);
  expect(await shop.booksDifference()).toBe(0);
});

it('gives a manager no profit, and a counter nothing of it', async () => {
  await as(manager, 'home', 'collections');
  expect(desk().today.sales).toBeGreaterThan(0);
  expect(JSON.stringify(desk())).not.toMatch(/profit|cost/);
  await expect(selling.savePrintSettings(NO_PRINT, null, person('Mohan').id)).rejects.toThrow(/Only the owner/);
  await as(shop.device);
  for (const [fn, args] of [['owner_desk', {}], ['collections', {}], ['day_end', { p_day: today }], ['save_collection_note', { p: {} }]] as const) {
    await expect(engine.query(fn, args), fn).rejects.toThrow(/Only the owner or a manager/);
  }
  await expect(engine.query('statement_between', { p_party: party('Agra Footwear')?.id ?? crypto.randomUUID(), ...bounds(month) })).rejects.toThrow(/cannot be opened here/);
  const stranger = await shop.server.addLogin();
  for (const fn of ['owner_desk', 'collections', 'live_selling']) await expect(shop.api(stranger).call(fn)).rejects.toThrow();
});

it('lists open bills by age as the books have them, and keeps promises and marks', async () => {
  await as(shop.owner, 'collections');
  const all = booksOf(await engine.query<BooksAnswer>('shop_books', bounds({ from: '2026-01-01', to: today })), { from: '2026-01-01', to: today });
  const mine = debtsOf(all, state().parties, []);
  const got = () => useSelling.getState().debts!;
  const plain = (list: typeof mine) => list.map((d) => ({ id: d.partyId, open: d.open.map((o) => [o.text, o.dueOn, o.amount, o.left]), last: d.lastPaid?.amount })).sort((a, b) => a.id.localeCompare(b.id));
  // Both receipts were on one day, so only the one of Ravi with the later second counts
  expect(plain(got())).toEqual(plain(mine));
  const ravi = () => debtRow(got().find((d) => d.partyId === party('Ravi').id)!, today);
  expect(ravi().lateDays).toBe(25);
  expect(ravi().overdue).toBe(ravi().open[0]!.left);

  // The code on an invoice asks for the open part of that bill, and for nothing on a paid one
  const bills = (await papersFor({ from: '2026-01-01', to: today })).bills;
  for (const b of bills) {
    const left = got().flatMap((d) => d.open).find((o) => o.text.includes(b.billNo))?.left ?? 0;
    expect(await engine.query<number>('bill_open', { p_bill: b.id }), b.billNo).toBe(left);
  }

  const by = person('Asha').id;
  await expect(selling.saveNote({ partyId: ravi().partyId, by, kind: 'promise', promisedOn: addDays(today, -1) })).rejects.toThrow(/today or later/);
  await selling.saveNote({ partyId: ravi().partyId, by, kind: 'promise', promisedOn: today, amount: 10_000 });
  await selling.saveNote({ partyId: ravi().partyId, by, kind: 'mute' });
  expect(ravi()).toMatchObject({ muted: true, promise: { promisedOn: today, amount: 10_000 } });
  await engine.want('home');
  expect(desk().promised).toBe(1);
  await engine.takeMoney({ partyId: ravi().partyId, amount: 10_000, how: 'upi', reference: 'x2', staffId: by });
  await engine.sync({ force: true });
  expect(ravi().promise).toBeUndefined();
  expect(desk().promised).toBe(0);
});

it('makes a statement of any period that ends at the balance of the account', async () => {
  await as(shop.device);
  const id = party('Ravi').id;
  const all = await selling.partyStatement(id, '2026-01-01', today);
  const now = await engine.statement(id);
  expect(all.rows.map((r) => r.balance)).toEqual(now.map((r) => r.balance));
  expect(all).toMatchObject({ opening: 0, closing: now.at(-1)!.balance });
  const late = await selling.partyStatement(id, addDays(today, -3), today);
  expect(late.opening).toBe(all.rows[0]!.debit);
  expect(late.closing).toBe(all.closing);
});

it('closes the day: every part of the page adds up', async () => {
  await as(shop.owner, 'day-end');
  const d = await selling.loadDayEnd(today, '');
  const papers = await papersFor({ from: today, to: today });
  expect(d.sales).toEqual((({ profit: _, ...x }) => x)(deskSales(papers, { from: today, to: today }, true)));
  // Goods sold, less goods returned, with the rounding: that is what the bills and returns say
  expect(d.sales.sales).toBe(d.bills.total - d.bills.roundOff - d.returns.total);
  const paid = Object.values(d.ways.received).reduce((a, n) => a + n, 0);
  expect(paid).toBe(d.bills.total);
  expect(d.shifts.map(laterChange)).toEqual([0]);
  expect(d.shifts[0]!.expected).toBe(papers.drawers![0]!.cash);
  const t = dayTotals(d);
  expect(t).toMatchObject({ udhaarBack: 45_000, cashIn: 30_000, cashOut: 50_000, expenses: 0, unsorted: 0 });
  expect(d.collected).toEqual({ drawer: 30_000, bank: 15_000, outside: 0 });
  // One place alone gives the same, but not the money that belongs to no store
  const one = await selling.loadDayEnd(today, state().settings.locationId);
  expect(one).toEqual(d);
  // The demo works it out from its own papers by the same rules
  const demo = dayEndFrom({ ...state(), bills: papers.bills, salesReturns: papers.salesReturns }, today);
  expect({ sales: demo.sales, ways: demo.ways, bills: demo.bills, returns: demo.returns }).toEqual({ sales: d.sales, ways: d.ways, bills: d.bills, returns: d.returns });
});

it('makes a quotation at the counter, sells it, and opens it again when the bill is cancelled', async () => {
  await as(shop.device, 'quotes');
  const v = state().variants.find((x) => x.size === '8')!;
  const stock = await shop.sql('select sum(qty)::int as v from public.stock_movements');
  shop.lose.add('save_quotation'); // the answer is lost, and the person tries again
  const input = { name: 'Meena', mobile: '9810000077', validUntil: addDays(today, 7), lines: [{ variantId: v.id, qty: 2, rate: 95_000 }] };
  await expect(selling.makeQuote(input, person('Priya').id)).rejects.toThrow();
  const q = await selling.makeQuote(input, person('Priya').id);
  expect(await shop.sql('select count(*)::int as v from public.quotations')).toBe(1);
  expect(q.no).toMatch(/^QTN\/\d{4}\/0000001$/);
  expect(q.total).toBe(190_000);
  expect(await shop.sql('select sum(qty)::int as v from public.stock_movements')).toBe(stock);
  await expect(engine.query('save_quotation', { p: { id: crypto.randomUUID(), name: 'x', valid_until: today, staff_id: person('Priya').id, lines: [{ variant_id: v.id, qty: 1, rate: 130_000 }] } })).rejects.toThrow(/MRP/);

  // The bill is made without internet; its note waits for it
  shop.network = 'off';
  const bill = sellOne('8');
  selling.noteBill(bill.id, { note: 'Deliver on Friday', quoteId: q.id }, person('Priya').id);
  await engine.sync();
  await selling.sendExtras();
  expect(useUnsentExtras.getState().items).toHaveLength(1);
  shop.network = 'on';
  await engine.sync({ retry: true });
  await selling.sendExtras();
  expect(useUnsentExtras.getState().items).toHaveLength(0);
  await engine.sync({ force: true });
  expect(useSelling.getState().quotes[0]!.billNo).toBe(bill.billNo);
  await expect(selling.dropQuote(q.id, person('Priya').id)).rejects.toThrow(/already billed/);

  await as(shop.owner, 'quotes');
  expect(useSelling.getState().extras[bill.id]).toEqual({ note: 'Deliver on Friday', quoteId: q.id });
  await shop.server.db.exec(`reset role; alter table public.bills disable trigger user; update public.bills set status = 'cancelled', cancelled_at = now(), cancelled_by = created_by, cancel_reason = 'test' where id = '${bill.id}'; alter table public.bills enable trigger user;`);
  await engine.sync({ force: true });
  await selling.dropQuote(q.id, person('Asha').id);
  expect(useSelling.getState().quotes[0]).toMatchObject({ cancelledAt: expect.any(String) });
});

it('keeps the look of the invoice, and hands it to the counter', async () => {
  await as(shop.owner, 'quotes');
  const logo = 'data:image/png;base64,iVBORw0KGgo=';
  const look = { ...NO_PRINT, terms: 'No return after 7 days', bankName: 'HDFC', accountName: 'Mojdi LLP', accountNo: '123456789', ifsc: 'HDFC0001234' };
  await selling.savePrintSettings(look, logo, person('Asha').id);
  await selling.savePrintSettings({ ...look, footer: 'Thank you' }, undefined, person('Asha').id);
  await as(shop.device);
  const firm = selling.firmOf(undefined);
  expect(await engine.query('shop_logo', { p_firm: firm })).toBe(logo);
  expect(printOf(useSelling.getState().print, useLogos.getState().logos, firm)).toMatchObject({ terms: 'No return after 7 days', footer: 'Thank you', ifsc: 'HDFC0001234' });
});

it('forgets a customer who asks for it, in these papers too', async () => {
  await as(shop.owner);
  const me = person('Asha').id;
  state().saveParty({ kind: 'customer', name: 'Gita', mobile: '9810000055' }, me);
  await engine.sync();
  const id = party('Gita').id;
  const line = { variantId: state().variants[0]!.id, qty: 1, rate: 90_000 };
  await selling.makeQuote({ partyId: id, validUntil: today, note: 'for Gita', lines: [line] }, me);
  await selling.makeQuote({ mobile: '9810000055', name: 'Gita', validUntil: today, lines: [line] }, me);
  await engine.query('delete_customer', { p_customer: id });
  expect(await shop.sql(`select count(*)::int as v from public.quotations where name = 'Gita' or mobile = '9810000055' or note = 'for Gita'`)).toBe(0);
});

it('knows the last pairs of a buyer at the counter, without cost', async () => {
  await as(shop.device);
  const list = await selling.lastBought(party('Ravi').id);
  expect(list.map((x) => state().variants.find((v) => v.id === x.variantId)!.size)).toEqual(['8', '7']);
  expect(JSON.stringify(await engine.query('last_bought', { p_customer: party('Ravi').id }))).not.toMatch(/cost/);
});

it('is refused a second time, and nothing of it can be written past its rules', async () => {
  await shop.server.db.exec('reset role');
  await expect(shop.server.db.exec(`begin; ${migrationsAfter('20261227001799')}; commit;`)).rejects.toThrow(/already run/);
  await shop.server.db.exec('rollback');
  await as(shop.owner);
  for (const t of ['quotations', 'bill_extras', 'collection_notes', 'print_settings']) await expect(shop.api(shop.owner).insert(t, { business_id: useLive.getState().snapshot!.business.id }), t).rejects.toThrow(/permission denied/);
});

it('on a database without this SQL the counter bills as before, and the screens say what is missing', async () => {
  const older = await LiveShop.start('20261227001400');
  engine = await older.open(older.device, 'quotes');
  vi.spyOn(account, 'theEngine').mockReturnValue(engine);
  expect(useLive.getState().modules.selling).toBe('old');
  state().openShift(person('Priya').id, 100_000);
  const bill = sellOne('7');
  selling.noteBill(bill.id, { note: 'later' }, person('Priya').id);
  await engine.sync();
  await selling.sendExtras();
  expect(unsent()).toEqual([]);
  expect(useUnsentExtras.getState().items).toHaveLength(1); // kept until the SQL is run
  expect(await selling.lastBought(crypto.randomUUID())).toEqual([]);
  await expect(selling.makeQuote({ name: 'A', validUntil: today, lines: [{ variantId: state().variants[0]!.id, qty: 1, rate: 90_000 }] }, person('Priya').id)).rejects.toThrow(/newest/i);
  engine = await older.open(older.owner, 'home');
  expect(useLive.getState().modules.desk).toBe('old');
  await older.server.db.close();
}, 60_000);
