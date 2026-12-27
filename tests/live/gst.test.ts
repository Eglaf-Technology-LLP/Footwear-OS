/** GST of each number by itself, expense bills, GSTR-2B and closed months, on the server's own functions. */
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { plainNo, type ExpenseInput } from '../../src/data/expenseBills';
import { gstMonth } from '../../src/data/gst';
import { match2b, parse2b, type TwoBFile } from '../../src/data/gst2b';
import { allHeads, checks3b, creditChain, creditOf, gstr3b, inwardOf, NONE, NOTHING_TYPED, papersFor, registrations, sumsOf, type GstPapers, type Registration } from '../../src/data/gstBooks';
import { caPack, yearRows } from '../../src/data/gstPack';
import { monthPeriod, shiftMonth, type Period } from '../../src/data/period';
import { localDay } from '../../src/data/purchase';
import { useCounter, useData } from '../../src/data/store';
import type { Voucher } from '../../src/domain/ledger';
import * as account from '../../src/live/account';
import * as gst from '../../src/live/actions/gst';
import * as money from '../../src/live/actions/money';
import { useLive, type Engine } from '../../src/live/engine';
import { useOutbox } from '../../src/live/outbox';
import { bounds, booksOf, papersOf, type BooksAnswer, type PapersAnswer } from '../../src/live/papers';
import { OLD_DATABASE } from '../../src/live/engine';
import { loadError } from '../../src/live/period';
import { migrationsAfter } from '../db/database';
import { LiveShop, person, sellOne, unsent, vi } from './helpers';
import type { Login } from './server';

const VENDOR = '27AAPFU0939F1ZV';
const SECOND = '24AAACC1206D1ZM';
const today = localDay();
const month = today.slice(0, 7);
const before = shiftMonth(month, -1);
const whole: Period = { from: '2017-07-01', to: monthPeriod(month).to };

let shop: LiveShop;
let manager: Login;
let engine: Engine;
let firms: { id: string; gstin: string }[];
const state = () => useData.getState();
const party = (name: string) => state().parties.find((p) => p.name === name)!;
async function as(login: Login, ...routes: string[]): Promise<Engine> {
  engine = await shop.open(login, ...routes);
  vi.spyOn(account, 'theEngine').mockReturnValue(engine);
  return engine;
}
const facts = () => engine.query<GstPapers>('gst_papers', bounds(whole));
const regs = (): Registration[] => registrations(useLive.getState().snapshot!.firms);
const moved = (account: string, m: string) => shop.sql<number>(`select coalesce(sum(amount), 0)::int as v from public.book_lines where account = $1 and to_char(public.ist_day(at), 'YYYY-MM') = $2`, [account, m]);
const backdate = (table: string, column: string, id: string, day: string) =>
  shop.server.db.exec(`alter table public.${table} disable trigger user; update public.${table} set ${column} = '${day}T12:00:00Z' where id = '${id}'; alter table public.${table} enable trigger user;`);
const bill = (over: Partial<ExpenseInput & { firmId: string }> = {}) => ({
  partyId: party('Power Company').id, billNo: 'E-1', billDate: `${before}-03`, day: `${before}-05`, account: 'electricity' as const, note: '', taxable: 100_000, rate: 18, tax: 18_000,
  roundOff: 0, claim: true, reverseCharge: false, firmId: firms[0]!.id, interState: false, ...over,
});
async function threeB(p: GstPapers, r: Registration, m: string) {
  const s = useLive.getState().snapshot!;
  const period = monthPeriod(m);
  const all = papersOf(await engine.query<PapersAnswer>('shop_papers', bounds(period)), period, s, state());
  const rows = inwardOf(p.inward, r, state().parties);
  const papers = papersFor(all, r, new Map(s.locations.map((l) => [l.id, l.firm_id])), p.bill_firms);
  const g = gstMonth(papers, m, creditOf(rows, m));
  return { g, rows, r3: gstr3b(g, rows, r, creditChain(p, r, state().parties, m).opening) };
}

beforeAll(async () => {
  shop = await LiveShop.start();
  await as(shop.owner);
  const me = useCounter.getState().activeStaffId!;
  state().saveParty({ kind: 'vendor', name: 'Agra Footwear', gstin: VENDOR }, me);
  state().saveParty({ kind: 'vendor', name: 'Power Company', gstin: '27AAACR5055K1Z7' }, me);
  state().saveParty({ kind: 'vendor', name: 'Landlord' }, me);
  await engine.sync();
  const biz = useLive.getState().snapshot!.business.id;
  manager = await shop.server.addLogin();
  await shop.server.db.query(`insert into public.business_members (business_id, user_id, role) values ($1, $2, 'manager')`, [biz, manager.id]);
  await shop.server.db.query(`insert into public.staff (business_id, name, role, max_discount_percent, active, user_id) values ($1, 'Mohan', 'manager', 20, true, $2)`, [biz, manager.id]);
  // A second store in another state, with its own GST number, stock and counter
  await engine.change((api, s) => api.insert('locations', { business_id: s.business.id, firm_id: s.firms[0]!.id, name: 'Surat', kind: 'store', code: 'S2' }));
  const surat = state().locations.find((l) => l.name === 'Surat')!.id;
  await expect(gst.addFirm({ name: 'Mojdi Gujarat', gstin: SECOND, composition: false, places: [state().settings.locationId] })).rejects.toThrow(/already has bills or stock/);
  await gst.addFirm({ name: 'Mojdi Gujarat', gstin: SECOND, composition: false, places: [surat] });
  firms = useLive.getState().snapshot!.firms.map((f) => ({ id: f.id, gstin: f.gstin! })).sort((a) => (a.gstin === SECOND ? 1 : -1));
  const lot = (location: string, billNo: string, gstAmount: number) => shop.api(shop.owner).call('receive_purchase', { p: {
    id: crypto.randomUUID(), business_id: biz, location_id: location, kind: 'purchase', vendor_id: party('Agra Footwear').id, vendor_bill_no: billNo, received_on: today, freight: 0, packing: 0, other_charges: 0, gst: gstAmount,
    lines: [{ design_id: state().designs[0]!.id, size: '9', colour: 'Gold', qty: 10, unit_cost: 50_000, list_price: 100_000, mrp: 120_000, floor_price: 60_000 }],
  } });
  await lot(state().settings.locationId, 'V-001', 25_000);
  await lot(surat, 'V-002', 25_001);
  await engine.sync({ force: true });

  await as(shop.device);
  state().openShift(person('Priya').id, 500_000);
  const first = sellOne('7');
  const second = sellOne('8');
  await engine.sync();
  expect(unsent()).toEqual([]);
  await shop.server.db.exec('alter table public.bills disable trigger user');
  await shop.server.db.query('update public.bills set location_id = $1, firm_id = $2 where id = $3', [surat, firms[1]!.id, second.id]);
  await shop.server.db.exec('alter table public.bills enable trigger user');
  await backdate('bills', 'billed_at', first.id, `${before}-12`);
  useOutbox.setState({ items: [] });
  await as(shop.owner);
  await engine.sync({ force: true });
}, 60_000);
afterAll(() => shop.server.db.close());
beforeEach(() => as(shop.owner));

it('saves expense bills on their day, with credit, blocked credit and reverse charge', async () => {
  await gst.saveExpenseBill(bill(), { how: 'upi', deviceId: '' });
  await gst.saveExpenseBill(bill({ billNo: 'F-7', claim: false, account: 'other_expense', note: 'Staff food', taxable: 20_000, rate: 5, tax: 1_000 }), null);
  await gst.saveExpenseBill(bill({ partyId: party('Landlord').id, billNo: 'R-1', account: 'rent', taxable: 500_000, tax: 90_000, reverseCharge: true }), null);
  expect(await moved('gst_input', before)).toBe(18_000 + 90_000);
  expect(await moved('gst_output', before)).toBeLessThan(-90_000);
  expect(await shop.booksDifference()).toBe(0);
  // Paid at once: nothing is owed on the first, and the landlord is owed only the rent
  const owed = (name: string) => shop.sql(`select coalesce(sum(amount), 0)::int as v from public.book_lines where account = 'creditors' and party_id = $1`, [party(name).id]);
  expect(await owed('Power Company')).toBe(-21_000);
  expect(await owed('Landlord')).toBe(-500_000);

  await expect(gst.saveExpenseBill(bill({ billNo: 'e/01' }), null)).rejects.toThrow(/already entered/);
  await expect(gst.saveExpenseBill(bill({ billNo: 'E-2', tax: 19_000 }), null)).rejects.toThrow(/does not fit/);
  await expect(gst.saveExpenseBill(bill({ billNo: 'E-2', partyId: party('Landlord').id }), null)).rejects.toThrow(/vendor with a GSTIN/);
  await expect(gst.saveExpenseBill(bill({ billNo: 'E-2', firmId: firms[1]!.id }), null)).rejects.toThrow(/another state/);
  await expect(gst.saveExpenseBill(bill({ billNo: 'E-2', day: shiftMonth(month, 1) + '-01' }), null)).rejects.toThrow(/future/);
});

it('keeps the counter and the manager out', async () => {
  for (const login of [manager, shop.device]) {
    const api = shop.api(login);
    for (const [fn, args] of [['gst_papers', bounds(whole)], ['gstr_files', bounds(whole)], ['close_month', { p_month: `${before}-01` }], ['save_money_on', { p: { business_id: useLive.getState().snapshot!.business.id, kind: 'rent' }, p_day: today }],
      ['save_expense_bill', { p: { id: crypto.randomUUID(), business_id: useLive.getState().snapshot!.business.id } }], ['save_gst_opening', { p: {} }]] as const) {
      await expect(api.call(fn, args as never), fn).rejects.toThrow(/Only the owner/);
    }
    await expect(api.insert('expense_bills', { id: crypto.randomUUID() })).rejects.toThrow(/permission denied/);
  }
  await expect(shop.api(shop.owner).insert('month_closings', { month: '2020-01-01' })).rejects.toThrow(/permission denied/);
});

it('gives each GST number its own return, and together they are the books', async () => {
  const p = await facts();
  expect(regs().map((r) => r.gstin)).toEqual(['27ABCDE1234F1Z0', SECOND]);
  for (const m of [before, month]) {
    let [output, credit, sales] = [0, 0, 0];
    for (const r of regs()) {
      const { r3, g, rows } = await threeB(p, r, m);
      expect(sumsOf(p, r, m).outward).toEqual(r3.outward);
      output += allHeads(r3.outward) + allHeads(r3.reverse);
      credit += allHeads(r3.credit.net) + creditOf(rows, m).noGstin;
      sales += r3.outward.taxable + r3.nil;
      expect(g.bills.length).toBe(m === before && r.gstin === SECOND ? 0 : m === month && r.gstin !== SECOND ? 0 : 1);
    }
    expect(output).toBe(0 - (await moved('gst_output', m)));
    expect(credit).toBe(await moved('gst_input', m));
    expect(sales).toBe(0 - (await moved('sales', m)));
  }
  const { r3 } = await threeB(p, regs()[0]!, before);
  expect(r3.credit).toMatchObject({ reverse: { cgst: 45_000, sgst: 45_000, igst: 0 }, other: { cgst: 9_500, sgst: 9_500, igst: 0 }, blocked: { cgst: 500, sgst: 500, igst: 0 } });
  expect(allHeads(r3.credit.net)).toBe(108_000);
  // Bought in Surat from Maharashtra: IGST
  const surat = await threeB(p, regs()[1]!, month);
  expect(surat.r3.credit.net).toEqual({ cgst: 0, sgst: 0, igst: 25_001 });
});

it('takes credit back on pairs sent back, and names transfers between two numbers', async () => {
  await as(shop.owner, 'payables', 'transfers');
  const here = state().settings.locationId;
  const lot = state().purchases.find((x) => x.vendorBillNo === 'V-001')!;
  const batch = state().batches.find((b) => b.lotNo === lot.lotNo)!;
  await money.returnToVendor({ purchaseId: lot.id, lines: [{ batchId: batch.id, qty: 2 }], reason: 'Sole came off' });
  const id = crypto.randomUUID();
  const surat = state().locations.find((l) => l.name === 'Surat')!.id;
  await engine.change(async (api, s) => {
    await api.call('request_transfer', { p: { id, business_id: s.business.id, from: here, to: surat, note: '', staff_id: person('Asha').id, lines: [{ variant_id: batch.variantId, qty: 3 }] } });
    await api.call('move_transfer', { p: { id: crypto.randomUUID(), transfer_id: id, step: 'send', lots: [{ batch_id: batch.id, qty: 3 }], carrier: '' } });
  });
  const p = await facts();
  expect(p.inward.filter((x) => x.kind === 'debit_note')).toMatchObject([{ doc_no: 'DN-0001', tax: -5_000 }]);
  expect(p.inward.filter((x) => x.kind === 'other')).toEqual([]);
  expect(p.transfers).toMatchObject([{ pairs: 3, cost: 3 * batch.landedCost, from_firm: firms[0]!.id, to_firm: firms[1]!.id }]);
  let credit = 0;
  for (const r of regs()) credit += allHeads((await threeB(p, r, month)).r3.credit.net);
  expect(credit).toBe(await moved('gst_input', month));
  const { r3, rows } = await threeB(p, regs()[0]!, month);
  expect(checks3b(r3, p, regs()[0]!, rows, true).join(' ')).toContain('has another GST number');
  // A bill number is compared in the same way here and in the app
  for (const no of ['INV/0012', 'inv-12', 'GST/25-26/007', 'A-0', '000', 'X 00Y', '10/001']) expect(await shop.sql<string>('select app.plain_no($1) as v', [no])).toBe(plainNo(no));
});

it('carries credit from month to month, from the typed start and from kept returns', async () => {
  const [first] = regs();
  await gst.saveOpening(firms[0]!.id, before, { cgst: 1_000, sgst: 2_000, igst: 3_000 });
  let p = await facts();
  const was = await threeB(p, first!, before);
  expect(was.r3.opening).toEqual({ cgst: 1_000, sgst: 2_000, igst: 3_000 });
  expect(creditChain(p, first!, state().parties, month).opening).toEqual(was.r3.left);
  expect(allHeads(was.r3.opening) + allHeads(was.r3.credit.net) + allHeads(was.r3.cash)).toBe(allHeads(was.r3.outward) + allHeads(was.r3.left));

  const filed = gstr3b(was.g, was.rows, first!, was.r3.opening, { ...NOTHING_TYPED, hold: { ...NONE, cgst: 700 } });
  await gst.keepReturn(firms[0]!.id, filed);
  await expect(gst.saveOpening(firms[0]!.id, before, NONE)).rejects.toThrow(/already kept/);
  p = await facts();
  expect(creditChain(p, first!, state().parties, month).opening).toEqual(filed.left);
  expect(filed.left.cgst).toBe(was.r3.left.cgst - 700);
  const april = shiftMonth(before, -((Number(before.slice(5)) + 8) % 12));
  expect(yearRows(p, first!, state().parties, april, month).find((y) => y.month === before)).toMatchObject({ state: 'filed', sales: filed.outward.taxable });
  const books: Voucher[] = booksOf(await engine.query<BooksAnswer>('shop_books', bounds(monthPeriod(before))), monthPeriod(before));
  const pack = caPack({ g: was.g, r3: filed, rows: was.rows, books, r: first!, business: 'Mojdi', monthName: before });
  expect(pack.map((s) => s.name)).toEqual(['Sales', 'Credit notes', 'Purchases', 'Expenses', 'HSN', 'GSTR-3B', 'Tax payment', 'Trial balance']);
  expect(pack[7]!.rows.at(-1)![4]).toBe(0);
});

it('matches GSTR-2B with the books and keeps it', async () => {
  const [mm, yy] = [month.slice(5), month.slice(0, 4)];
  const inv = (inum: string, taxable: number, tax: number) => ({ inum, typ: 'R', dt: `01-${mm}-${yy}`, val: taxable + 2 * tax, txval: taxable, igst: 0, cgst: tax, sgst: tax, cess: 0, pos: '27', rev: 'N', itcavl: 'Y', rsn: '' });
  const text = JSON.stringify({ data: { gstin: firms[0]!.gstin, rtnprd: `${mm}${yy}`, version: '4.0', gendt: `14-${mm}-${yy}`, docdata: { b2b: [
    { ctin: VENDOR, trdnm: 'AGRA FOOTWEAR', inv: [inv('V/1', 5000, 125), inv('V/9', 100, 2.5)] },
  ] } } });
  expect(() => parse2b(text, SECOND)).toThrow(/not 24AAACC/);
  const file = { ...parse2b(text, firms[0]!.gstin), file_name: '2b.json' };
  await gst.save2b(firms[0]!.id, file);
  await gst.save2b(firms[0]!.id, file); // a second time takes the place of the first
  const files = () => engine.query<{ files: TwoBFile[] }>('gstr_files', bounds(monthPeriod(month))).then((a) => a.files);
  expect(await files()).toHaveLength(1);
  const [first] = regs();
  const rows = inwardOf((await facts()).inward, first!, state().parties);
  const match = match2b(await files(), rows, first!);
  expect(match.map((x) => [x.state, x.line?.no, x.atStake])).toEqual([['matched', 'V/1', 0], ['only_2b', 'V/9', 500], ['only_books', undefined, -5_000]]);
  const [saved] = await files();
  await gst.link2b(saved!.id, match[1]!.key, match[0]!.ours!.id);
  expect(match2b(await files(), rows, first!).map((x) => x.state)).toEqual(['only_2b', 'differs', 'only_books']);
  await gst.link2b(saved!.id, match[1]!.key, null);
});

it('closes a month: nothing is dated in it any more, but a late counter bill is never lost', async () => {
  await money.saveEntry({ kind: 'rent', amount: 5_000, pay: { how: 'upi', deviceId: '' }, note: 'Old rent', day: `${before}-20` });
  expect(await shop.sql(`select to_char(public.ist_day(at), 'YYYY-MM-DD') as v from public.vouchers where note like '%Old rent%'`)).toBe(`${before}-20`);
  const front = useLive.getState().snapshot!.devices.find((d) => d.approved)!.id;
  await expect(money.saveEntry({ kind: 'rent', amount: 5_000, pay: { how: 'cash', deviceId: front }, note: '', day: `${before}-20` })).rejects.toThrow(/moves today/);
  await expect(gst.closeMonth(month)).rejects.toThrow(/when it is over/);
  const was = [await moved('gst_output', before), await moved('sales', before), await moved('gst_input', before)];
  await gst.closeMonth(before);
  await expect(money.saveEntry({ kind: 'rent', amount: 5_000, pay: { how: 'upi', deviceId: '' }, note: '', day: `${before}-21` })).rejects.toThrow(/month is closed/);
  await expect(gst.saveExpenseBill(bill({ billNo: 'E-9' }), null)).rejects.toThrow(/month is closed/);
  const old = await shop.sql<string>(`select id as v from public.bills where to_char(public.ist_day(billed_at), 'YYYY-MM') = $1`, [before]);
  await expect(shop.server.db.query(`update public.bills set status = 'cancelled', cancel_reason = 'Wrong bill', cancelled_at = now() where id = $1`, [old])).rejects.toThrow(/month is closed/);
  // An old bill can still come back today, and an expense bill of it is reversed today
  const expense = (await facts()).inward.find((x) => x.doc_no === 'E-1')!;
  await gst.cancelExpenseBill(expense.id, 'Entered twice');
  expect((await facts()).inward.find((x) => x.reverses === expense.id)!.at.slice(0, 7)).toBe(new Date().toISOString().slice(0, 7));
  expect([await moved('gst_output', before), await moved('sales', before), await moved('gst_input', before)]).toEqual(was);

  // The counter was offline since before the month was closed
  await shop.server.db.exec(`alter table public.shifts disable trigger user; update public.shifts set opened_at = '${before}-10T04:00:00Z'; alter table public.shifts enable trigger user;`);
  await as(shop.device);
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${before}-28T10:00:00+05:30`) });
  sellOne('7');
  vi.useRealTimers();
  await engine.sync();
  expect(unsent()).toEqual([]);
  await as(shop.owner);
  const p = await facts();
  expect(p.closed).toBe(before);
  expect(p.late).toHaveLength(1);
  const [first] = regs();
  const now = await threeB(p, first!, month);
  expect(checks3b(now.r3, p, first!, now.rows, true).join(' ')).toContain('came from a counter after that month was closed');
  expect(await shop.booksDifference()).toBe(0);

  await expect(gst.reopenMonth(before, 'x')).rejects.toThrow(/reason/);
  await gst.reopenMonth(before, 'CA found a mistake');
  expect((await facts()).closed).toBeNull();
  await money.saveEntry({ kind: 'rent', amount: 5_000, pay: { how: 'upi', deviceId: '' }, note: '', day: `${before}-21` });
});

it('says what is missing on an older database, and takes the new SQL once without changing a figure', async () => {
  const BEFORE = '20261227001400';
  const older = await LiveShop.start(BEFORE);
  const old = await older.open(older.owner);
  vi.spyOn(account, 'theEngine').mockReturnValue(old);
  expect(await old.query('gst_papers', bounds(whole)).catch(loadError)).toBe(OLD_DATABASE);
  await expect(money.saveEntry({ kind: 'rent', amount: 5_000, pay: { how: 'upi', deviceId: '' }, note: '', day: `${before}-20` })).rejects.toThrow(OLD_DATABASE);
  await money.saveEntry({ kind: 'rent', amount: 5_000, pay: { how: 'upi', deviceId: '' }, note: '' }); // today still works
  const books = () => older.sql<object>(`select jsonb_object_agg(account, a) as v from (select account, sum(amount) as a from public.book_lines group by 1) x`);
  const was = await books();
  await older.server.db.exec('reset role');
  await older.server.db.exec(`begin; ${migrationsAfter(BEFORE)}; commit;`);
  expect(await books()).toEqual(was);
  expect(await older.sql('select count(*)::int as v from public.purchases where firm_id is null')).toBe(0);
  await expect(older.server.db.exec(`begin; ${migrationsAfter(BEFORE)}; commit;`)).rejects.toThrow('This file was already run. There is nothing more to do.');
  await older.server.db.exec('rollback');
  await older.server.db.close();
}, 60_000);
