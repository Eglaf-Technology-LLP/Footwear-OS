import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { balanceSheet, profitAndLoss, trialBalance } from '../../src/data/accounts';
import { useAccounts } from '../../src/data/accountsStore';
import { findAlerts } from '../../src/data/alerts';
import { useBackup } from '../../src/data/backupStore';
import { bankBookLines, matchBank, parseStatement } from '../../src/data/bankMatch';
import { eInvoice } from '../../src/data/einvoice';
import { exportLists } from '../../src/data/exportLists';
import { compositionQuarter, gstMonth } from '../../src/data/gst';
import { useGst } from '../../src/data/gstStore';
import { joinCorrections } from '../../src/data/moneyRules';
import { openBills } from '../../src/data/payables';
import { previewReturn, usePayables } from '../../src/data/payablesStore';
import type { Papers } from '../../src/data/papers';
import { addDays, monthPeriod, quickPeriod, shiftMonth, type Period } from '../../src/data/period';
import { localDay } from '../../src/data/purchase';
import { answer, understand } from '../../src/data/questions';
import { dailySummary, paymentModes, saleFacts, totalFacts } from '../../src/data/reports';
import { useCounter, useData } from '../../src/data/store';
import { tallyFiles } from '../../src/data/tally';
import { accountTotals } from '../../src/domain/ledger';
import * as account from '../../src/live/account';
import * as money from '../../src/live/actions/money';
import { useLive, type Engine } from '../../src/live/engine';
import { useOutbox } from '../../src/live/outbox';
import { useOnTheWay } from '../../src/live/modules/money';
import { bounds, booksOf, canShow, papersOf, type BooksAnswer, type PapersAnswer } from '../../src/live/papers';
import { LiveShop, person, sellOne, unsent, vi } from './helpers';
import type { Login, Row } from './server';

const VENDOR_GSTIN = '27AAPFU0939F1ZV';
const today = localDay();
const lastMonth = shiftMonth(today.slice(0, 7), -3);
const long: Period = { from: `${shiftMonth(lastMonth, -1)}-01`, to: today };
const old: Period = monthPeriod(lastMonth);

let shop: LiveShop;
let manager: Login;
let engine: Engine;
let front: string;
let plainId: string;
const state = () => useData.getState();
const party = (name: string) => state().parties.find((p) => p.name === name)!;

async function as(login: Login, ...routes: string[]): Promise<Engine> {
  engine = await shop.open(login, ...routes);
  vi.spyOn(account, 'theEngine').mockReturnValue(engine);
  return engine;
}
const papersFor = async (p: Period): Promise<Papers> => {
  const a = await engine.query<PapersAnswer>('shop_papers', bounds(p));
  const s = useLive.getState().snapshot!;
  expect(canShow(a, s)).toBe(true);
  return papersOf(a, p, s, state());
};
const booksFor = async (p: Period) => booksOf(await engine.query<BooksAnswer>('shop_books', bounds(p)), p);
/** What the server's own books say, added up without any code of the app. */
async function server(p: Period, until = false): Promise<Record<string, number>> {
  const b = bounds(p);
  return shop.sql<Record<string, number>>(
    `select coalesce(jsonb_object_agg(account, amount), '{}') as v from (select account, sum(amount)::bigint as amount from public.book_lines
     where at < $2 and ($3 or at >= $1) group by 1 having sum(amount) <> 0) x`, [b.p_from, b.p_until, until]);
}
const minus = (n = 0) => 0 - n;
const nonZero = (m: ReadonlyMap<string, number>) => Object.fromEntries([...m].filter(([, n]) => n !== 0));
/** Puts a saved paper on another day. */
const backdate = (table: string, column: string, id: string, day: string) =>
  shop.server.db.exec(`alter table public.${table} disable trigger user; update public.${table} set ${column} = '${day}T12:00:00Z' where id = '${id}'; alter table public.${table} enable trigger user;`);

beforeAll(async () => {
  shop = await LiveShop.start();
  await as(shop.owner);
  const me = useCounter.getState().activeStaffId!;
  state().saveParty({ kind: 'vendor', name: 'Agra Footwear', gstin: VENDOR_GSTIN }, me);
  state().saveParty({ kind: 'vendor', name: 'No Paper Traders' }, me);
  state().saveParty({ kind: 'retailer', name: 'Pune Shoes', gstin: '27AAACR5055K1Z7', creditLimit: 900_000, creditDays: 15 }, me);
  await engine.sync();
  const lot = (vendor: string, gst: number, colour: string) => engine.receivePurchase({
    kind: 'purchase', vendorId: party(vendor).id, vendorBillNo: 'V-1', receivedOn: `${lastMonth}-10`, freight: 20_000, packing: 0, otherCharges: 0, gst,
    lines: [{ designId: state().designs[0]!.id, size: '9', colour, qty: 10, unitCost: 50_000, listPrice: 100_000, mrp: 120_000, floorPrice: 60_000 }],
  });
  await lot('Agra Footwear', 25_000, 'Gold');
  await lot('No Paper Traders', 5_000, 'Green');
  // A manager with a login of their own
  manager = await shop.server.addLogin();
  const biz = useLive.getState().snapshot!.business.id;
  await shop.server.db.query(`insert into public.business_members (business_id, user_id, role) values ($1, $2, 'manager')`, [biz, manager.id]);
  await shop.server.db.query(`insert into public.staff (business_id, name, role, max_discount_percent, active, user_id) values ($1, 'Mohan', 'manager', 20, true, $2)`, [biz, manager.id]);

  // The counter: bills of three months ago (one returned today), of today, and one on udhaar.
  await as(shop.device);
  front = useLive.getState().snapshot!.device!.id;
  state().openShift(person('Priya').id, 500_000);
  const first = sellOne('7');
  const plain = sellOne('8');
  const b2b = sellOne('7', { customerId: party('Pune Shoes').id, payments: (total) => [{ mode: 'credit', amount: total }] });
  // A device keeps the bills of a recent shift, however old they are. So the old ones are in an old shift.
  state().closeShift(person('Priya').id, {}, 500_000 + first.total + plain.total);
  state().openShift(person('Priya').id, 500_000);
  sellOne('8', { payments: (total) => [{ mode: 'upi', amount: total, reference: '412345678901' }] });
  await engine.sync();
  expect(unsent()).toEqual([]);
  await as(shop.owner);
  await engine.takeReturn({ billId: first.id, lines: [{ billLine: 0, qty: 1, damaged: true }], reason: 'Sole came off', settle: 'cash', deviceId: front, staffId: person('Asha').id });
  await backdate('bills', 'billed_at', first.id, `${lastMonth}-12`);
  await backdate('bills', 'billed_at', plain.id, `${lastMonth}-14`);
  plainId = plain.id;
  await backdate('bills', 'billed_at', b2b.id, `${lastMonth}-13`);
  await shop.server.db.exec(`alter table public.shifts disable trigger user; update public.shifts set opened_at = '${lastMonth}-12T04:00:00Z', closed_at = '${lastMonth}-14T15:00:00Z' where closed_at is not null; alter table public.shifts enable trigger user;`);
  await shop.server.db.exec(`update public.purchases set created_at = '${lastMonth}-10T12:00:00Z' where kind = 'purchase'`);
  useOutbox.setState({ items: [] }); // the sent bills of the counter, which the owner's device never had
  await engine.sync({ force: true }); // changed behind the back of the app
});
afterAll(() => shop.server.db.close());
beforeEach(async () => {
  shop.lose.clear();
  await as(shop.owner, 'payables', 'accounts', 'gst', 'reports', 'backup');
});

it('shows the accounts of any period exactly as the server has them', async () => {
  // The device itself does not hold this old bill.
  expect(state().bills.some((b) => b.id === plainId)).toBe(false);
  for (const p of [long, old, quickPeriod('today'), quickPeriod('month')]) {
    const books = await booksFor(p);
    const inside = books.filter((v) => v.id !== 'opening');
    expect(nonZero(accountTotals(inside))).toEqual(await server(p));
    expect(nonZero(accountTotals(books))).toEqual(await server(p, true));
    const trial = trialBalance(books, p);
    expect(Object.fromEntries(trial.filter((r) => r.closing !== 0).map((r) => [r.account, r.closing]))).toEqual(await server(p, true));
    const sheet = balanceSheet(books, p);
    expect(sheet.totalAssets).toBe(sheet.totalLiabilities);
    for (const v of books) expect(v.lines.reduce((a, l) => a + l.amount, 0)).toBe(0);
  }
  const was = await server(old);
  const pl = profitAndLoss(await booksFor(old), old);
  expect(pl.netProfit).toBe(minus(was.sales) - (was.cogs ?? 0) - (was.round_off ?? 0));
  expect(tallyFiles((await booksFor(old)).filter((v) => v.id !== 'opening'), state().parties)).toBeTruthy();
  expect(await shop.booksDifference()).toBe(0);
});

it('counts GST of old months from complete papers, equal to the books', async () => {
  for (const month of [lastMonth, today.slice(0, 7)]) {
    const p = monthPeriod(month);
    const g = gstMonth(await papersFor(p), month);
    const books = await server(p);
    expect(g.output.cgst + g.output.sgst + g.output.igst).toBe(minus(books.gst_output));
    expect(g.output.taxable).toBe(minus(books.sales));
  }
  const g = gstMonth(await papersFor(old), lastMonth);
  expect(g.b2b.map((d) => d.party!.name)).toEqual(['Pune Shoes']);
  // GST on a lot of a vendor without a GSTIN cannot be claimed
  expect(g.input.cgst + g.input.sgst + g.input.igst).toBe(25_000);
  expect((await server(old)).gst_input).toBe(30_000);
  expect(g.checks.join()).toMatch(/₹50/);
  // The old bill is there for the return of today, but does not count as sold today
  const now = gstMonth(await papersFor(monthPeriod(today.slice(0, 7))), today.slice(0, 7));
  expect(now.notes).toHaveLength(1);
  expect(now.bills).toHaveLength(1);
  expect(compositionQuarter(await papersFor(old), lastMonth).turnover).toBe(0);
});

it('makes an e-invoice for an old bill, with addresses saved for everyone', async () => {
  const buyer = party('Pune Shoes').id;
  await expect(money.savePlaces(null, { id: buyer, place: { address: 'FC Road', city: 'Pune', pin: '41100' } })).rejects.toThrow(/6 digits/);
  await money.savePlaces({ address: 'Main Road 5', city: 'Pune', pin: '411001' }, { id: buyer, place: { address: 'FC Road', city: 'Pune', pin: '411004' } });
  const { places } = useGst.getState();
  expect(places.shop).toEqual({ address: 'Main Road 5', city: 'Pune', pin: '411001' });
  expect(places[buyer]).toEqual({ address: 'FC Road', city: 'Pune', pin: '411004' });
  const papers = await papersFor(old);
  const doc = gstMonth(papers, lastMonth).b2b[0]!;
  const made = eInvoice(papers.bills.find((b) => b.id === doc.id)!, doc, { ...papers.settings, gstin: VENDOR_GSTIN }, places.shop!, places[buyer]!, null);
  expect(made.errors).toEqual([]);
});

it('reports the sales of any period as the books have them', async () => {
  for (const p of [long, old, quickPeriod('today')]) {
    const papers = await papersFor(p);
    const books = await server(p);
    const t = totalFacts(saleFacts(papers, p));
    expect(t.taxable).toBe(minus(books.sales));
    // A damaged pair is a loss, which the reports take off the profit
    expect(t.profit).toBe(minus(books.sales) - (books.cogs ?? 0) - (books.stock_loss ?? 0));
  }
  const p = quickPeriod('today');
  const modes = Object.fromEntries(paymentModes(await papersFor(p), p).map((m) => [m.mode, m.net]));
  expect(modes.upi).toBe((await server(p)).bank);
  const alerts = findAlerts(await papersFor(long), long, 'owner');
  expect(alerts.find((a) => a.id === `udhaar-${party('Pune Shoes').id}`)!.why).toMatch(/Owes ₹1,000/);
  const papers = await papersFor(p);
  const ask = (q: string, role: 'owner' | 'manager' = 'owner') => answer(understand(q, state()) as Parameters<typeof answer>[0], papers, role).lines.join('\n');
  expect(ask('udhaar kitna baaki hai')).toMatch(/^₹1,000 from 1 customer\nPune Shoes/);
  expect(ask('cash kitna hai')).toMatch(/drawer of Front should have ₹4,000/);
  expect(ask('profit aaj', 'manager')).toBe('Only the owner can see profit.');
  expect(dailySummary(papers, today)).toMatch(/Returns: 1, ₹1,000/);
  expect(useOnTheWay.getState()).toEqual({ pairs: 0, cost: 0 });
});

it('pays a vendor once when the answer is lost, and refuses too much', async () => {
  const vendor = party('Agra Footwear').id;
  const due = () => openBills(joinCorrections(usePayables.getState().live!.books, usePayables.getState().live!.corrections), 'creditors', vendor);
  const bill = due().bills[0]!;
  expect(bill.left).toBe(500_000 + 25_000);
  const pay = { how: 'upi' as const, reference: 'UTR1', deviceId: front };
  const input = { partyId: vendor, amount: 100_000, pay, billKey: bill.key, asAdvance: false };
  shop.lose.add('save_money');
  await expect(money.payVendor(input)).rejects.toThrow(/saved only once/);
  await money.payVendor(input);
  expect(await shop.sql(`select count(*)::int as v from public.vouchers where kind = 'payment'`)).toBe(1);
  expect(due().bills[0]!.left).toBe(425_000);
  await expect(money.payVendor({ ...input, amount: 500_000 })).rejects.toThrow('Only ₹4,250.00 is left on this bill');
  const { billKey: _, ...onAccount } = input;
  await expect(money.payVendor({ ...onAccount, amount: 500_000 })).rejects.toThrow('We owe Agra Footwear only ₹4,250.00');
  await money.payVendor({ ...onAccount, amount: 500_000, asAdvance: true });
  expect(due().bills.map((b) => b.left)).toEqual([0]);
  await expect(money.receiveFromVendor(vendor, 80_000, pay)).rejects.toThrow('owes us only ₹750.00');
  // In cash the drawer of the open counter gets it
  const drawer = () => useAccounts.getState().desk!.drawers.find((d) => d.deviceId === front)!.cash;
  const before = drawer();
  await money.receiveFromVendor(vendor, 75_000, { how: 'cash', deviceId: front });
  expect(drawer()).toBe(before + 75_000);
  await expect(money.receiveFromVendor(vendor, 100, { how: 'cash', deviceId: '' })).rejects.toThrow();
  expect(await shop.booksDifference()).toBe(0);
});

it('pays freight, keeps terms and sends pairs back with a debit note', async () => {
  const lot = state().purchases.find((p) => p.vendorId === party('No Paper Traders').id)!;
  const pay = { how: 'home' as const, deviceId: front };
  await money.payCharges({ billKey: lot.id, amount: 5_000, pay, paidTo: 'Ravi Tempo' });
  await expect(money.payCharges({ billKey: lot.id, amount: 20_000, pay, paidTo: 'Ravi Tempo' })).rejects.toThrow('Only ₹150.00 is left to pay');

  await expect(money.saveTerms(lot.vendorId!, { msme: true, agreement: false }, 0)).rejects.toThrow('1 to 365');
  await money.saveTerms(lot.vendorId!, { msme: true, agreement: true }, 20);
  expect(usePayables.getState().terms[lot.vendorId!]).toEqual({ msme: true, agreement: true });
  expect(party('No Paper Traders').creditDays).toBe(20);

  const batch = state().batches.find((b) => b.lotNo === lot.lotNo)!;
  const plan = previewReturn(lot.id, [{ batchId: batch.id, qty: 2 }]);
  const input = { purchaseId: lot.id, lines: [{ batchId: batch.id, qty: 2 }], reason: 'Glue opens' };
  shop.lose.add('return_to_vendor');
  await expect(money.returnToVendor(input)).rejects.toThrow(/saved only once/);
  const note = await money.returnToVendor(input);
  expect(note).toMatchObject({ no: 'DN-0001', total: plan.total, goods: plan.goods, gst: plan.gst });
  expect(usePayables.getState().notes).toHaveLength(1);
  expect(state().movements.filter((m) => m.batchId === batch.id).reduce((a, m) => a + m.qty, 0)).toBe(8);
  await expect(money.returnToVendor({ ...input, lines: [{ batchId: batch.id, qty: 9 }] })).rejects.toThrow();
  expect(await shop.booksDifference()).toBe(0);
});

it('saves, reverses and sorts entries in the accounts', async () => {
  const desk = () => useAccounts.getState().desk!;
  const drawer = () => desk().drawers.find((d) => d.deviceId === front)!.cash;
  const before = drawer();
  shop.lose.add('save_money');
  const rent = { kind: 'rent' as const, amount: 40_000, note: 'December', pay: { how: 'cash' as const, deviceId: front } };
  await expect(money.saveEntry(rent)).rejects.toThrow(/saved only once/);
  await money.saveEntry(rent);
  expect(drawer()).toBe(before - 40_000);
  const p = quickPeriod('today');
  const entry = async () => (await booksFor(p)).find((v) => v.lines.some((l) => l.account === 'rent'))!;
  const saved = await entry();
  expect(saved).toMatchObject({ state: 'open', drawer: true });
  // The rent, and freight lost on the pairs sent back above
  expect(answer(understand('kharcha aaj', state()) as Parameters<typeof answer>[0], await papersFor(p), 'owner').lines[0]).toMatch(/^₹440/);

  await expect(money.reverseEntry(saved.id, 'Typed twice')).rejects.toThrow(); // its cash needs a drawer
  shop.lose.add('reverse_entry');
  await expect(money.reverseEntry(saved.id, 'Typed twice', front)).rejects.toThrow(/saved only once/);
  await money.reverseEntry(saved.id, 'Typed twice', front);
  expect(await entry()).toMatchObject({ state: 'reversed' });
  expect(drawer()).toBe(before);
  await expect(money.reverseEntry(saved.id, 'Again', front)).rejects.toThrow(/already reversed/);
  const sale = (await booksFor(long)).find((v) => v.kind === 'sale')!;
  expect(sale.state).toBe('not_here');

  // Cash the counter took out without saying under which heading
  await as(shop.device);
  state().addCashMovement('out', 3_000, 'Tea', person('Priya').id);
  await engine.sync();
  await as(shop.owner, 'accounts');
  const tea = desk().unsorted.find((c) => c.reason === 'Tea')!;
  await money.sortCash(tea.id, 'other_expense');
  expect(desk().unsorted.some((c) => c.id === tea.id)).toBe(false);
  await expect(money.sortCash(tea.id, 'other_expense')).rejects.toThrow(/already/);
  expect((await server(p)).other_expense).toBe(3_000);
  expect(await shop.booksDifference()).toBe(0);
});

it('keeps bank lines with the shop and matches old UPI payments', async () => {
  const dmy = today.split('-').reverse().join('/');
  const { lines } = parseStatement(`Date,Description,Debit,Credit\n${dmy},UPI 412345678901,,1000.00\n${dmy},Unknown,55.00,`);
  expect(await money.addBankLines(lines)).toBe(2);
  expect(await money.addBankLines(lines)).toBe(0);
  const { statement } = useAccounts.getState();
  expect(statement).toHaveLength(2);
  const books = await booksFor({ from: addDays(today, -3), to: addDays(today, 1) });
  const bills = books.filter((v) => v.references.length).map((v) => ({ id: v.refId!, payments: v.references.map((reference) => ({ reference })) }));
  const found = matchBank(statement, bankBookLines(books, bills));
  expect(JSON.stringify(found)).toContain('412345678901');
  await money.clearBankLines();
  expect(useAccounts.getState().statement).toEqual([]);
});

it('gives the owner every table without PINs and logins', async () => {
  const text = await money.shopCopy();
  const copy = JSON.parse(text) as { tables: Record<string, Row[]>; business: Row };
  const tables = (await shop.server.db.query<{ t: string }>(`select distinct table_name as t from information_schema.columns c join information_schema.tables using (table_schema, table_name)
    where table_schema = 'public' and table_type = 'BASE TABLE'`)).rows.map((r) => r.t);
  // A table with no business_id would be forgotten without a word
  const known = new Set([...Object.keys(copy.tables), 'businesses', 'business_members']);
  expect(tables.filter((t) => !known.has(t))).toEqual([]);
  expect(copy.tables.bills).toHaveLength(4);
  expect(copy.tables.bill_lines).toHaveLength(4);
  expect(copy.tables.designs![0]).toHaveProperty('photos');
  expect(text).not.toMatch(/pin_hash|pin_salt|auth_user_id|"user_id"|"actor"/);
  const logins = (await shop.server.db.query<{ id: string }>('select id from auth.users')).rows;
  expect(logins.length).toBeGreaterThan(2);
  for (const l of logins) expect(text).not.toContain(l.id);
  for (const h of (await shop.server.db.query<{ h: string }>('select pin_hash as h from public.staff where pin_hash is not null')).rows) expect(text).not.toContain(h.h);
  expect(useBackup.getState().counts).toMatchObject({ bills: 4, returns: 1, lots: 3 });

  const lists = exportLists(await money.loadLists(long));
  expect(lists.find((l) => l.id === 'bills')!.rows()).toHaveLength(5);
  const accounts = lists.find((l) => l.id === 'accounts')!.rows();
  expect(accounts.length).toBeGreaterThan(10);
});

it('gives a manager no cost, no accounts and no copy, and a counter nothing', async () => {
  const p = bounds(long);
  await as(manager, 'payables', 'reports');
  const papers = await engine.query<PapersAnswer>('shop_papers', p);
  expect(papers.bills).toHaveLength(4);
  expect(JSON.stringify(papers)).not.toContain('landed_cost');
  expect(useOnTheWay.getState()).toEqual({ pairs: 0 });
  expect(findAlerts(await papersFor(long), long, 'manager').some((a) => a.id.startsWith('cost-'))).toBe(false);
  expect(usePayables.getState().live!.books.length).toBeGreaterThan(0);
  await expect(money.saveEntry({ kind: 'rent', amount: 100, note: '', pay: { how: 'home', deviceId: '' } })).rejects.toThrow(/Only the owner/);
  await expect(money.clearBankLines()).rejects.toThrow(/Only the owner/);

  const ownerOnly: [string, Row][] = [['shop_books', p], ['accounts_desk', {}], ['save_bank_lines', { p_lines: '[]' }], ['gst_places', {}], ['backup_info', {}], ['shop_backup', {}]];
  for (const [fn, args] of ownerOnly) expect((await shop.server.rpc(manager, fn, args)).status, fn).toBe(403);
  for (const login of [shop.device, await shop.server.addLogin(), null]) {
    for (const [fn, args] of [...ownerOnly, ['shop_papers', p], ['vendor_accounts', {}], ['reports_desk', {}]] as [string, Row][]) {
      const a = await shop.server.rpc(login, fn, args);
      expect([401, 403], fn).toContain(a.status);
      expect(a.data).toBeNull();
    }
  }
});

it('refuses a period that is not one, and does nothing without internet', async () => {
  const p = bounds(quickPeriod('today'));
  await expect(engine.query('shop_books', { p_from: p.p_until, p_until: p.p_from })).rejects.toThrow('Choose both dates');
  shop.network = 'off';
  await expect(engine.query('shop_papers', p)).rejects.toThrow();
  await expect(money.saveEntry({ kind: 'rent', amount: 100, note: '', pay: { how: 'home', deviceId: '' } })).rejects.toThrow(/No internet/);
  shop.network = 'on';
});
