/** The live app without its screens: the real store actions and sync engine on the real migrations. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildLookups, computeCart, newLine } from '../../src/data/cart';
import { allVouchers } from '../../src/data/books';
import { stockByBatch } from '../../src/data/selectors';
import { partyBalance } from '../../src/domain/ledger';
import { useApprovals, useCounter, useData } from '../../src/data/store';
import type { Batch, Bill, Payment } from '../../src/data/types';
import { readAnswer, ServerError, type Api } from '../../src/live/api';
import { Engine, onSay, OLD_DATABASE, useLive, type Saved } from '../../src/live/engine';
import { useOutbox, waiting } from '../../src/live/outbox';
import { findByPin } from '../../src/live/pin';
import { makeRequest } from '../../src/features/counter/CounterPage';
import { FakeSupabase, type Login, type Row } from './server';

let shop: FakeSupabase;
let owner: Login;
let device: Login;
let network: 'on' | 'off' | 'answer lost' = 'on';
const said: string[] = [];

function apiFor(login: Login): Api {
  const go = async (work: () => Promise<Parameters<typeof readAnswer>[0]>) => {
    if (network === 'off') return readAnswer({ data: null, error: { message: 'fetch failed' }, status: 0 });
    const a = await work();
    return network === 'answer lost' ? readAnswer({ data: null, error: { message: 'fetch failed' }, status: 0 }) : readAnswer(a);
  };
  return {
    call: async <T,>(fn: string, args: Row = {}) => (await go(() => shop.rpc(login, fn, args))) as T,
    insert: async (table, row) => void (await go(() => shop.insert(login, table, row, null))),
    insertForId: async (table, row) => ((await go(() => shop.insert(login, table, row, 'id'))) as { id: string }[])[0]!.id,
    update: async (table, id, patch) => {
      if (((await go(() => shop.update(login, table, id, patch))) as unknown[]).length === 0) throw new ServerError('nothing changed', '42501', true);
    },
    remove: async (table, match) => void (await go(() => shop.remove(login, table, match))),
  };
}
const caches = new Map<string, Saved>();
const cacheOf = (login: Login) => ({ load: async () => structuredClone(caches.get(login.id)), save: async (s: Saved) => void caches.set(login.id, structuredClone(s)) });

/** Closes the app on one device and opens it as this login. The outbox stays, as localStorage does. */
async function open(login: Login): Promise<Engine> {
  const engine = new Engine(apiFor(login), cacheOf(login));
  useLive.setState({ phase: 'starting', snapshot: null });
  await engine.start(login.id, login.is_anonymous);
  await engine.sync();
  return engine;
}
const sql = async <T = number>(text: string, params: unknown[] = []) => (await shop.db.query<{ v: T }>(text, params)).rows[0]!.v;
const state = () => useData.getState();
const left = () => waiting(useOutbox.getState().items);
const stockOf = (size: string) => {
  const s = state();
  const ids = s.variants.filter((v) => v.size === size).map((v) => v.id);
  const stock = stockByBatch(s.movements, s.settings.locationId);
  return s.batches.filter((b) => ids.includes(b.variantId)).reduce((a, b) => a + (stock.get(b.id) ?? 0), 0);
};
const batchOf = (lot: number, size: string) => state().batches.find((b) => b.lotNo === lot && state().variants.find((v) => v.id === b.variantId)?.size === size)!;
const priya = () => state().staff.find((s) => s.name === 'Priya')!;

function sell(options: { price?: number; approvalId?: string; mobile?: string; customerId?: string; mode?: Payment['mode']; note?: string; batch?: Batch } = {}): Bill {
  const s = state();
  const batch = options.batch ?? batchOf(1, '7');
  const line = newLine(batch, s.variants.find((v) => v.id === batch.variantId)!, priya().id, true);
  if (options.price) line.unitPrice = options.price;
  const r = computeCart([line], buildLookups(s), s.settings, 0);
  return s.saveBill({
    shiftId: s.shifts.find((x) => !x.closedAt)!.id, createdBy: priya().id, channel: 'retail', priceMode: s.settings.priceMode, docType: r.docType,
    ...(options.mobile ? { customerMobile: options.mobile } : {}), ...(options.customerId ? { customerId: options.customerId } : {}),
    lines: r.lines.map((x) => ({
      variantId: line.variantId, batchId: line.batchId, qty: 1, listPrice: line.listPrice, unitPrice: line.unitPrice, mrp: line.mrp, landedCost: line.landedCost,
      floorPrice: line.floorPrice, billDiscountShare: x.billDiscountShare, rate: x.rate, taxable: x.taxable, tax: x.tax, gross: x.gross, salespersonId: priya().id,
      ...(options.approvalId ? { approvalId: options.approvalId } : {}),
    })),
    listTotal: r.listTotal, lineDiscount: r.lineDiscount, billDiscount: r.billDiscount, taxable: r.taxable, tax: r.tax, cgst: r.cgst, sgst: r.sgst, igst: r.igst,
    byRate: r.byRate, roundOff: r.roundOff, total: r.total, profit: r.profit, payments: [{ mode: options.mode ?? 'cash', amount: r.total, ...(options.note ? { reference: options.note } : {}) }],
  });
}
const receive = (engine: Engine, list: number, qty = 3) =>
  engine.receivePurchase({
    kind: 'opening', receivedOn: '2026-01-05', freight: 0, packing: 0, otherCharges: 0,
    lines: ['7', '8'].map((size) => ({ designId: state().designs[0]!.id, size, colour: 'Maroon', qty, unitCost: 58_000, listPrice: list, mrp: 150_000, floorPrice: 90_000 })),
  });

beforeAll(async () => {
  shop = await FakeSupabase.open();
  owner = await shop.addLogin();
  device = await shop.addLogin(true);
  onSay((m) => said.push(m));
});
afterAll(() => shop.db.close());
beforeEach(() => {
  network = 'on';
  said.length = 0;
});

describe('live shop', () => {
  it('starts empty, takes staff, a design and stock from the owner', async () => {
    await open(owner);
    expect(useLive.getState().phase).toBe('no_shop');
    const refused = await shop.rpc(device, 'create_business', { p_name: 'X', p_legal_name: 'X', p_state_code: '27' });
    expect(refused.error?.message).toMatch(/your own e-mail/);
    readAnswer(await shop.rpc(owner, 'create_business', { p_name: 'Mojdi House', p_legal_name: 'Mojdi LLP', p_state_code: '27', p_gstin: null, p_owner_name: 'Asha' }));
    const engine = await open(owner);
    expect(useLive.getState().phase).toBe('ready');
    expect(state()).toMatchObject({ designs: [], bills: [], parties: [], batches: [] });
    expect(state().settings).toMatchObject({ businessName: 'Mojdi House', stateCode: '27', live: true });

    await engine.change(async (api, s) => {
      const id = await api.insertForId('staff', { business_id: s.business.id, name: 'Priya', role: 'salesperson', max_discount_percent: 10, active: true });
      await api.call('set_staff_pin', { p_staff: id, p_pin: '3333' });
    });
    // The hash is for counters only.
    expect(useLive.getState().snapshot!.staff.find((s) => s.name === 'Priya')).toMatchObject({ has_pin: true });
    expect(JSON.stringify(useLive.getState().snapshot)).not.toContain('pin_hash');

    const me = useCounter.getState().activeStaffId!;
    state().saveDesign({
      id: crypto.randomUUID(), designNo: 'MJ-101', name: 'Velvet mojdi', category: 'mojdi', occasion: 'wedding', style: 'mojdi', colourHex: '#7f1d1d', accentHex: '#fde68a',
      taxClass: 'footwear', hsn: '6405', searchTerms: '', photos: ['data:image/jpeg;base64,AAAA'],
    }, me);
    expect((await receive(engine, 105_000)).lotNo).toBe(1);
    expect(stockOf('7')).toBe(3);
    // The photo travels apart from the snapshot, and is on a device that never saw it.
    caches.clear();
    await open(owner);
    expect(state().designs[0]!.photos).toEqual(['data:image/jpeg;base64,AAAA']);
    // Billing needs a counter; parts that are not connected refuse instead of pretending.
    expect(() => state().openShift(me, 0)).toThrow(/Only a counter/);
    expect(() => state().saveSettings({ phone: '1' }, me)).toThrow(/not connected to the database yet/);
  });

  it('gives nothing to a counter until the owner links it', async () => {
    await open(device);
    expect(useLive.getState().phase).toBe('blocked');
    const business = await sql<string>('select id as v from public.businesses');
    const store = await sql<string>('select id as v from public.locations');
    readAnswer(await shop.insert(owner, 'business_members', { business_id: business, user_id: device.id, role: 'device' }, null));
    readAnswer(await shop.insert(owner, 'devices', { business_id: business, location_id: store, name: 'Front', series_prefix: 'S1C1', approved: true, auth_user_id: device.id }, null));
    await open(device);
    expect(useLive.getState().phase).toBe('ready');
    const people = useLive.getState().snapshot!.staff;
    expect((await findByPin('3333', people))?.name).toBe('Priya');
    expect(await findByPin('1234', people)).toBeNull();
    expect(stockOf('7')).toBe(3);
  });

  it('bills with no internet, through a restart, and sends everything once in order', async () => {
    let engine = await open(device);
    network = 'off';
    state().openShift(priya().id, 100_000);
    const customer = state().saveParty({ kind: 'customer', name: 'Riya', mobile: '9876500001' }, priya().id);
    const first = sell({ mobile: '9876500001', customerId: customer.id });
    state().addCashMovement('out', 5_000, 'Tea', priya().id);
    expect(() => state().addCashMovement('out', 300_000, 'Owner pickup', priya().id)).toThrow(/at most ₹2,000/);
    await engine.sync();
    expect(useLive.getState().online).toBe(false);
    expect(first.billNo).toMatch(/^S1C1\/\d{4}\/000001$/);
    expect(stockOf('7')).toBe(2);

    // The app is closed and opened, still offline.
    engine = await open(device);
    expect(useLive.getState().phase).toBe('ready');
    expect(state().bills.map((b) => [b.billNo, b.synced])).toEqual([[first.billNo, false]]);
    expect(stockOf('7')).toBe(2);
    const second = sell();
    expect(second.billNo).toMatch(/000002$/);
    expect(left()).toHaveLength(5);

    // The server takes everything but the answers are lost, so all of it is sent again.
    network = 'answer lost';
    for (let i = 0; i < 5; i++) await engine.sync();
    expect(left()).toHaveLength(5);
    network = 'on';
    await engine.sync();
    expect(left()).toEqual([]);
    expect(said).toEqual([]);
    expect(await sql('select count(*)::int as v from public.bills')).toBe(2);
    expect(await sql('select count(*)::int as v from public.cash_movements')).toBe(1);
    expect(await sql<string>(`select p.name as v from public.bills b join public.parties p on p.id = b.customer_id`)).toBe('Riya');
    expect(state().bills.every((b) => b.synced)).toBe(true);
    // Read back from the server, a bill is the same bill.
    const back = state().bills.find((b) => b.id === first.id)!;
    expect(back).toMatchObject({ total: first.total, byRate: first.byRate, profit: first.profit, payments: first.payments, lines: [{ gross: first.lines[0]!.gross }] });
    expect(stockOf('7')).toBe(1);
  });

  it('keeps numbering and sent bills when the answer after sending is lost', async () => {
    const engine = await open(device);
    const api = (engine as unknown as { api: Api }).api;
    const call = api.call.bind(api);
    // Bill sent, then the internet goes before the new snapshot arrives.
    const spy = vi.spyOn(api, 'call').mockImplementation(async (fn, args) => {
      if (fn === 'shop_snapshot') throw new ServerError('No internet', '', false);
      return call(fn, args) as never;
    });
    sell({ batch: batchOf(1, '8') });
    await engine.sync();
    expect(left()).toEqual([]);
    spy.mockRestore();
    network = 'off';
    await open(device);
    expect(state().bills).toHaveLength(3);
    expect(stockOf('8')).toBe(2);
    expect(sell({ batch: batchOf(1, '8') }).billNo).toMatch(/000004$/);
    network = 'on';
    await open(device);
    expect(left()).toEqual([]);
    expect(await sql('select count(*)::int as v from public.bills')).toBe(4);
  });

  it('accepts a bill at the price the counter knew, but not at an invented one', async () => {
    const engine = await open(device);
    network = 'off';
    const old = sell();
    network = 'on';
    // Meanwhile the owner's phone receives a lot at a new price.
    const design = await sql<string>('select id as v from public.designs');
    const p = {
      id: crypto.randomUUID(), business_id: useLive.getState().snapshot!.business.id, location_id: state().settings.locationId, kind: 'opening',
      lines: ['7', '8'].map((size) => ({ design_id: design, size, colour: 'Maroon', qty: 5, unit_cost: 60_000, list_price: 120_000, mrp: 150_000, floor_price: 95_000 })),
    };
    readAnswer(await shop.rpc(owner, 'receive_purchase', { p }));
    await engine.sync();
    expect(left()).toEqual([]);
    expect(await sql('select list_price::int as v from public.bill_lines where bill_id = $1', [old.id])).toBe(105_000);
    expect(state().variants[0]!.listPrice).toBe(120_000);

    useData.setState({ variants: state().variants.map((v) => ({ ...v, listPrice: 99_900 })) });
    const bad = sell({ batch: batchOf(1, '8') });
    await engine.sync();
    expect(left()).toMatchObject([{ kind: 'bill', error: expect.stringMatching(/list price does not match/) as string }]);
    expect(said.join()).toMatch(/refused/);
    engine.show(); // the real prices again
    // The refused bill stays, others go on, and the shift does not close without it.
    const good = sell({ batch: batchOf(2, '7') });
    state().closeShift(priya().id, { 50_000: 1 }, 0);
    await engine.sync();
    expect(await sql('select count(*)::int as v from public.bills where id = $1', [good.id])).toBe(1);
    expect(left().map((i) => i.kind)).toEqual(['bill', 'shift_close']);
    expect(() => engine.discard(left()[0]!.key)).not.toThrow();
    expect(left()).toHaveLength(2);
    // Corrected on the server side (here: the price really was so), it goes through and the shift closes.
    await shop.db.query(`update public.variants set list_price = 99900`);
    await engine.sync({ retry: true });
    expect(left()).toEqual([]);
    expect(await sql('select count(*)::int as v from public.shifts where closed_at is null')).toBe(0);
    expect(state().bills.find((b) => b.id === bad.id)?.synced).toBe(true);
  });

  it('asks the owner, applies the answer, and lets the owner cancel', async () => {
    const engine = await open(device);
    state().openShift(priya().id, 0);
    await engine.sync();
    const batch = batchOf(2, '7');
    const list = state().variants[0]!.listPrice;
    const ask = (price: number) =>
      makeRequest({ requestedBy: priya().id, approverRole: 'manager', reason: 'over_limit', qty: 1, batchId: batch.id, variantId: batch.variantId, lineKey: 'k', listPrice: list, floorPrice: batch.floorPrice, landedCost: batch.landedCost, asked: price, discountPercent: 12 });
    const requestOf = (id: string) => useApprovals.getState().requests.find((r) => r.id === id)!;

    network = 'off';
    const lost = ask(88_000);
    useApprovals.getState().add(lost);
    await vi.waitFor(() => expect(requestOf(lost.id).status).toBe('expired'));
    expect(said.at(-1)).toMatch(/No internet/);

    network = 'on';
    const r = ask(96_000 * 0.9);
    useApprovals.getState().add(r);
    await vi.waitFor(async () => expect(await sql('select count(*)::int as v from public.approval_requests')).toBe(1));
    readAnswer(await shop.rpc(owner, 'decide_approval', { p_request: r.id, p_decision: 'countered', p_price: 96_000 }));
    await engine.pollApprovals();
    expect(requestOf(r.id)).toMatchObject({ status: 'countered', decided: 96_000, lineKey: 'k' });
    const bill = sell({ batch, price: 89_000, approvalId: r.id });
    await engine.sync();
    expect(left()[0]?.error).toMatch(/lower than the approved price/);
    useOutbox.setState({ items: [] }); // only this test: a wrong bill made on purpose
    engine.show();
    expect(state().bills.some((b) => b.id === bill.id)).toBe(false);
    const right = sell({ batch, price: 96_000, approvalId: r.id });
    await engine.sync();
    expect(left()).toEqual([]);

    const cancel = makeRequest({ requestedBy: priya().id, approverRole: 'manager', reason: 'cancel_bill', qty: 1, billId: right.id, note: 'Wrong size', listPrice: right.total, floorPrice: 0, landedCost: 0, asked: 0, discountPercent: 0 });
    useApprovals.getState().add(cancel);
    await vi.waitFor(async () => expect(await sql(`select count(*)::int as v from public.approval_requests where reason = 'cancel_bill'`)).toBe(1));
    await engine.pollApprovals();
    // A counter cannot say yes to itself.
    await engine.decide(cancel.id, 'approved', undefined);
    expect(said.at(-1)).toMatch(/not from a counter/);
    const before = stockOf('7') + stockOf('8');
    readAnswer(await shop.rpc(owner, 'decide_approval', { p_request: cancel.id, p_decision: 'approved', p_price: null }));
    await engine.pollApprovals();
    await engine.sync();
    expect(state().bills.find((b) => b.id === right.id)).toMatchObject({ status: 'cancelled', cancelReason: 'Wrong size' });
    expect(stockOf('7') + stockOf('8')).toBe(before + 1);
  });

  it('joins a customer two counters added at the same time', async () => {
    const engine = await open(device);
    network = 'off';
    const mine = state().saveParty({ kind: 'customer', name: 'Meena', mobile: '9876500002' }, priya().id);
    const bill = sell({ batch: batchOf(2, '7'), mobile: '9876500002', customerId: mine.id });
    network = 'on';
    const theirs = crypto.randomUUID();
    readAnswer(await shop.insert(owner, 'parties', { id: theirs, business_id: useLive.getState().snapshot!.business.id, kind: 'customer', name: 'Meena S', mobile: '9876500002' }, null));
    await engine.sync();
    expect(left()).toEqual([]);
    expect(await sql<string>('select customer_id as v from public.bills where id = $1', [bill.id])).toBe(theirs);
    expect(state().parties.filter((p) => p.mobile === '9876500002')).toHaveLength(1);
  });

  it('gives udhaar within the limit and takes the money back once', async () => {
    let engine = await open(owner);
    expect((await receive(engine, 100_000, 10)).lotNo).toBe(3);
    const riya = () => state().parties.find((p) => p.name === 'Riya')!;
    const owes = () => partyBalance(allVouchers(state()), riya().id);
    expect(owes()).toBe(0);
    await engine.changeParty({ ...riya(), creditLimit: 250_000, creditDays: 15 });
    expect(riya()).toMatchObject({ creditLimit: 250_000, creditDays: 15 });
    const vendor = state().saveParty({ kind: 'retailer', name: 'Pune Shoes', creditLimit: 500_000, priceList: 'B' }, useCounter.getState().activeStaffId!);
    await engine.sync();
    expect(left()).toEqual([]);
    expect(state().parties.find((p) => p.id === vendor.id)).toMatchObject({ creditLimit: 500_000, priceList: 'B' });

    engine = await open(device);
    await expect(engine.changeParty({ ...riya(), creditLimit: 9_000_000 })).rejects.toThrow(/nothing changed/);
    network = 'off';
    const credit = () => sell({ batch: batchOf(3, '7'), mobile: '9876500001', customerId: riya().id, mode: 'credit' });
    credit();
    const second = credit();
    expect(owes()).toBe(200_000);
    expect(credit).toThrow(/limit crossed/);
    await expect(engine.takeMoney({ partyId: riya().id, amount: 50_000, how: 'cash', reference: '', staffId: priya().id })).rejects.toThrow(/No internet/);
    network = 'on';
    await engine.sync();
    expect(left()).toEqual([]);
    expect(owes()).toBe(200_000);

    // The server saved it, but the answer was lost: pressing again does not take the money twice.
    const api = (engine as unknown as { api: Api }).api;
    const call = api.call.bind(api);
    const spy = vi.spyOn(api, 'call').mockImplementation(async (fn, args) => {
      const answer = await call(fn, args);
      if (fn === 'save_money') throw new ServerError('No internet', '', false);
      return answer as never;
    });
    const money = { partyId: riya().id, amount: 50_000, how: 'cash' as const, reference: '', staffId: priya().id };
    await expect(engine.takeMoney(money)).rejects.toThrow(/saved only once/);
    spy.mockRestore();
    await engine.takeMoney(money);
    expect(await sql('select count(*)::int as v from public.vouchers')).toBe(1);
    expect(owes()).toBe(150_000);
    expect(state().cashMovements[0]).toMatchObject({ kind: 'in', amount: 50_000 });
    // The same amount again is new money.
    await engine.takeMoney(money);
    expect(owes()).toBe(100_000);
    await expect(engine.takeMoney({ ...money, amount: 500_000 })).rejects.toThrow('Riya owes only ₹1,000');
    expect((await engine.statement(riya().id)).map((r) => [r.debit, r.credit, r.balance])).toEqual([
      [100_000, 0, 100_000], [100_000, 0, 200_000], [0, 50_000, 150_000], [0, 50_000, 100_000],
    ]);

    // A pair of an udhaar bill comes back and takes the udhaar down.
    const back = await engine.takeReturn({ billId: second.id, lines: [{ billLine: 0, qty: 1, damaged: false }], reason: 'Size does not fit', settle: 'credit', staffId: priya().id });
    expect(back.note).toBeUndefined();
    expect(owes()).toBe(0);

    // The owner sees the same, with the age of what is owed.
    credit();
    await engine.sync();
    await shop.db.exec(`alter table public.bills disable trigger user; update public.bills set billed_at = billed_at - interval '70 days' where customer_id = '${riya().id}' and status = 'credit'; alter table public.bills enable trigger user;`);
    await open(owner);
    expect(owes()).toBe(100_000);
    expect(useLive.getState().snapshot!.dues).toEqual([{ party_id: riya().id, d30: 0, d60: 0, d90: 100_000, older: 0, oldest_days: 70 }]);
    await expect(engine.statement(state().parties.find((p) => p.name === 'Pune Shoes')!.id)).resolves.toEqual([]);
  });

  it('takes pairs back for a credit note that pays the next bill once', async () => {
    let engine = await open(device);
    const bill = sell({ batch: batchOf(3, '8') });
    await engine.sync();
    const take = (settle: 'credit_note' | 'cash' | 'credit', billId = bill.id) => ({ billId, lines: [{ billLine: 0, qty: 1, damaged: false }], reason: 'Size does not fit', settle, staffId: priya().id });
    network = 'off';
    await expect(engine.takeReturn(take('credit_note'))).rejects.toThrow(/No internet/);
    network = 'on';
    await expect(engine.takeReturn(take('cash'))).rejects.toThrow(/Money back needs the owner/);
    await expect(engine.takeReturn(take('credit'))).rejects.toThrow(/more than the udhaar/);
    const before = stockOf('8');
    const { ret, note } = await engine.takeReturn(take('credit_note'));
    expect(ret).toMatchObject({ billNo: bill.billNo, total: bill.total, lines: [{ billLine: 0, qty: 1 }] });
    expect(ret.returnNo).toMatch(/^RS1C1\/\d{4}\/00002$/);
    expect(note).toMatchObject({ no: ret.returnNo, amount: bill.total, used: 0 });
    expect(stockOf('8')).toBe(before + 1);
    await expect(engine.takeReturn({ ...take('credit_note'), reason: 'Once more' })).rejects.toThrow(/More pairs than the bill/);

    network = 'off';
    await engine.sync();
    expect(() => sell({ batch: batchOf(3, '7'), mode: 'credit_note', note: ret.returnNo })).toThrow(/checked on the server/);
    network = 'on';
    await engine.sync();
    sell({ batch: batchOf(3, '7'), mode: 'credit_note', note: ret.returnNo });
    expect(state().creditNotes[0]!.used).toBe(bill.total);
    expect(() => sell({ batch: batchOf(3, '7'), mode: 'credit_note', note: ret.returnNo })).toThrow(/has only ₹0 left/);
    await engine.sync();
    expect(left()).toEqual([]);
    expect(state().creditNotes[0]!.used).toBe(bill.total);

    // Another counter does not hold this bill, but finds it.
    const other = await shop.addLogin(true);
    const business = await sql<string>('select id as v from public.businesses');
    readAnswer(await shop.insert(owner, 'business_members', { business_id: business, user_id: other.id, role: 'device' }, null));
    readAnswer(await shop.insert(owner, 'devices', { business_id: business, location_id: await sql<string>('select id as v from public.locations'), name: 'Second', series_prefix: 'S1C2', approved: true, auth_user_id: other.id }, null));
    const sold = sell({ batch: batchOf(3, '8'), mobile: '9876500009' });
    await engine.sync();
    engine = await open(other);
    expect(state().bills).toEqual([]);
    expect(await engine.findBills('98765')).toEqual({ bills: [], returns: [] });
    expect((await engine.findBills('9876500009')).bills).toMatchObject([{ id: sold.id, total: sold.total }]);
    expect((await engine.findBills(String(Number(sold.billNo.split('/')[2])))).bills).toHaveLength(1);
    expect((await engine.findBills('XX', batchOf(3, '8').id)).bills.map((b) => b.id)).toContain(sold.id);
    expect((await engine.findBills(bill.billNo)).returns).toMatchObject([{ id: ret.id }]);
    expect((await engine.takeReturn(take('credit_note', sold.id))).ret.returnNo).toMatch(/^RS1C2/);
    readAnswer(await shop.update(owner, 'devices', await sql<string>(`select id as v from public.devices where series_prefix = 'S1C2'`), { approved: false, auth_user_id: null }));
  });

  it('gives cash back from the office only out of an open drawer', async () => {
    let engine = await open(device);
    const bill = sell({ batch: batchOf(3, '8') });
    await engine.sync();
    const front = useLive.getState().snapshot!.device!.id;
    engine = await open(owner);
    const me = useCounter.getState().activeStaffId!;
    const input = { billId: bill.id, lines: [{ billLine: 0, qty: 1, damaged: true }], reason: 'Sole came off', settle: 'cash' as const, staffId: me };
    await expect(engine.takeReturn({ ...input, deviceId: crypto.randomUUID() })).rejects.toThrow(/Open the shift first/);
    const before = stockOf('8');
    await engine.takeReturn({ ...input, deviceId: front });
    expect(stockOf('8')).toBe(before); // damaged: not on the shelf again
    // The counter hears of the cash that left its drawer.
    await open(device);
    const shift = state().shifts.find((s) => !s.closedAt)!;
    expect(state().salesReturns.filter((r) => r.shiftId === shift.id && r.settle === 'cash').map((r) => r.total)).toEqual([bill.total]);
    expect(await sql('select coalesce(sum(amount), 0)::int as v from public.book_lines')).toBe(0);
  });

  it('works on a database without the newest migration, and says what is missing', async () => {
    const engine = await open(device);
    const api = (engine as unknown as { api: Api }).api;
    const call = api.call.bind(api);
    const spy = vi.spyOn(api, 'call').mockImplementation(async (fn, args) => {
      const answer = await call(fn, args);
      if (fn !== 'shop_snapshot') return answer as never;
      const { returns: _r, credit_notes: _n, accounts: _a, dues: _d, ...old } = answer as Row;
      return old as never;
    });
    await engine.sync({ force: true });
    expect(state()).toMatchObject({ salesReturns: [], creditNotes: [], vouchers: [] });
    sell({ batch: batchOf(3, '7') });
    await engine.sync();
    expect(left()).toEqual([]);
    await expect(engine.findBills('123')).rejects.toThrow(OLD_DATABASE);
    await expect(engine.takeReturn({ billId: 'x', lines: [], reason: 'abc', settle: 'credit_note', staffId: priya().id })).rejects.toThrow(OLD_DATABASE);
    spy.mockRestore();
    expect((await engine.sync({ force: true }), state().salesReturns.length)).toBeGreaterThan(0);
  });

  it('stops a counter that is turned off, keeps its unsent bills, and goes on in a new browser login', async () => {
    let engine = await open(device);
    network = 'off';
    const bill = sell({ batch: batchOf(2, '7') });
    network = 'on';
    const counter = await sql<string>(`select id as v from public.devices where series_prefix = 'S1C1'`);
    readAnswer(await shop.update(owner, 'devices', counter, { approved: false, auth_user_id: null }));
    await engine.sync();
    expect(left()).toHaveLength(1);
    expect(await sql('select count(*)::int as v from public.business_members where user_id = $1', [device.id])).toBe(0);

    const next = await shop.addLogin(true);
    readAnswer(await shop.insert(owner, 'business_members', { business_id: await sql<string>('select id as v from public.businesses'), user_id: next.id, role: 'device' }, null));
    readAnswer(await shop.update(owner, 'devices', counter, { approved: true, auth_user_id: next.id }));
    engine = await open(next);
    await engine.sync({ retry: true });
    expect(left()).toEqual([]);
    expect(await sql('select count(*)::int as v from public.bills where id = $1', [bill.id])).toBe(1);
    expect(state().shifts.filter((s) => !s.closedAt)).toHaveLength(1);
    expect(Number(sell({ batch: batchOf(2, '7') }).billNo.split('/')[2])).toBe(Number(bill.billNo.split('/')[2]) + 1);
    await engine.sync();
  });

  it('asks the server for everything only when something changed', async () => {
    const login = { id: await sql<string>(`select auth_user_id as v from public.devices where series_prefix = 'S1C1'`), is_anonymous: true };
    const a = (await shop.rpc(login, 'shop_snapshot', {})).data as { stamp: string };
    expect((await shop.rpc(login, 'shop_snapshot', { p_stamp: a.stamp })).data).toMatchObject({ same: true });
    await shop.db.query(`update public.designs set name = 'Velvet mojdi, new'`);
    expect((await shop.rpc(login, 'shop_snapshot', { p_stamp: a.stamp })).data).not.toHaveProperty('same');
    const visitor = await shop.rpc(null, 'shop_snapshot', {});
    expect(visitor.status).toBe(401);
    const stranger = await shop.addLogin();
    expect((await shop.rpc(stranger, 'shop_snapshot', {})).data).toEqual({ role: null });
    expect((await shop.rpc(stranger, 'recent_approvals', {})).data).toEqual([]);
    expect((await shop.rpc(stranger, 'find_bills', { p_query: '1' })).status).toBe(403);
    expect((await shop.rpc(stranger, 'party_statement', { p_party: await sql<string>('select id as v from public.parties limit 1') })).status).toBe(403);
    expect((await shop.rpc(null, 'find_bills', { p_query: '1' })).status).toBe(401);
    expect((await shop.rpc(stranger, 'design_photos', { p_designs: [await sql<string>('select id as v from public.designs')] })).data).toEqual([]);
  });
});
