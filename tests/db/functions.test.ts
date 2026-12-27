/** The server functions: a whole shop run through them, with the books and the stock checked after every step. */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { openDatabase } from './database';

const user = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const OWNER = user(1);
const MANAGER = user(2);
const DEVICE = user(3);
const PRIYA = user(5);
const STRANGER = user(6);
const VISITOR = 'visitor';

let db: PGlite;
const id: Record<string, string> = {};
const uuid = () => crypto.randomUUID();
type Json = Record<string, unknown>;

/** null is the server itself; VISITOR has no login. */
async function as(who: string | null): Promise<void> {
  await db.exec('reset role');
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [who && who !== VISITOR ? who : '']);
  if (who) await db.exec(`set role ${who === VISITOR ? 'anon' : 'authenticated'}`);
}
async function value<T = number>(sql: string, params: unknown[] = []): Promise<T> {
  const { rows } = await db.query<{ v: T }>(sql, params);
  return rows[0]!.v;
}
/** Calls a function as one login. Objects and lists go in as JSON. */
async function call<T = string>(who: string, fn: string, ...args: unknown[]): Promise<T> {
  await as(who);
  try {
    const params = args.map((a) => (a !== null && typeof a === 'object' ? JSON.stringify(a) : a));
    return await value<T>(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as v`, params);
  } finally {
    await as(null);
  }
}
async function insert(table: string, row: Json): Promise<string> {
  const full: Json = { id: uuid(), business_id: id.biz, ...row };
  const keys = Object.keys(full);
  await db.query(`insert into public.${table} (${keys.join(', ')}) values (${keys.map((_, i) => `$${i + 1}`).join(', ')})`, Object.values(full));
  return full.id as string;
}
const stock = (batch: string | undefined, place = id.store) =>
  value('select coalesce(sum(qty), 0)::int as v from public.stock_movements where batch_id = $1 and location_id = $2', [batch, place]);
const balance = (account: string, party: string | null = null, staff: string | null = null) =>
  value('select app.balance($1, $2, $3, $4)::int as v', [id.biz, account, party, staff]);
const account = (name: string) => value('select coalesce(sum(amount), 0)::int as v from public.book_lines where business_id = $1 and account = $2', [id.biz, name]);
const drawer = () => value('select app.drawer_cash($1)::int as v', [id.shift]);
const batchOf = (lot: number, size?: string) =>
  value<string>(`select b.id as v from public.batches b join public.purchases p on p.id = b.purchase_id join public.variants v on v.id = b.variant_id
    where p.business_id = $1 and p.lot_no = $2 and ($3::text is null or v.size = $3) limit 1`, [id.biz, lot, size ?? null]);

const pay = (how: string) => ({ how, ...(how === 'cash' ? { shift_id: id.shift } : {}), ...(how === 'bank' ? { reference: 'NEFT 1' } : {}) });

let billNo = 0;
/** What a counter sends for pairs at ₹1,050, GST inside. */
function counterBill(x: { batch?: string; qty?: number; discount?: number; payments?: Json[]; extra?: Json } = {}): Json & { id: string } {
  billNo += 1;
  const qty = x.qty ?? 1;
  const off = x.discount ?? 0;
  const gross = 105_000 * qty - off;
  const taxable = Math.round((gross * 100) / 105);
  const tax = gross - taxable;
  const total = Math.floor((gross + 50) / 100) * 100;
  const cgst = Math.round(tax / 2);
  return {
    id: uuid(), business_id: id.biz, device_id: id.device, shift_id: id.shift, bill_no: `S1C1/2627/${String(billNo).padStart(6, '0')}`, fy: '2627',
    billed_at: new Date().toISOString(), price_mode: 'inclusive', inter_state: false, list_total: 105_000 * qty, line_discount: 0, bill_discount: off,
    taxable, tax, cgst, sgst: tax - cgst, igst: 0, round_off: total - gross, total, status: 'paid', created_by: id.priya,
    lines: [{ batch_id: x.batch ?? id.batch, qty, list_price: 105_000, unit_price: 105_000, bill_discount_share: off, gst_rate: 5, taxable, tax, gross, salesperson_id: id.priya }],
    payments: x.payments ?? [{ mode: 'cash', amount: total }], ...x.extra,
  };
}

const lotLine = (size: string, qty: number, extra: Json = {}) =>
  ({ design_id: id.design, size, colour: 'Maroon', qty, unit_cost: 58_000, list_price: 105_000, mrp: 150_000, floor_price: 90_000, ...extra });
const purchase = (lines: Json[], extra: Json = {}) =>
  ({ id: uuid(), business_id: id.biz, location_id: id.store, vendor_id: id.vendor, freight: 0, packing: 0, other_charges: 0, gst: 0, lines, ...extra });

beforeAll(async () => {
  db = await openDatabase();
  for (const u of [OWNER, MANAGER, DEVICE, PRIYA, STRANGER]) await db.query('insert into auth.users (id) values ($1)', [u]);
  await call(STRANGER, 'create_business', 'Other shop', 'Other', '27');
  id.biz = await call(OWNER, 'create_business', 'Demo', 'Demo LLP', '27');
  id.firm = await value<string>('select id as v from public.firms where business_id = $1', [id.biz]);
  id.store = await value<string>('select id as v from public.locations where business_id = $1', [id.biz]);
  id.owner = await value<string>('select id as v from public.staff where business_id = $1', [id.biz]);
  id.godown = await insert('locations', { firm_id: id.firm, name: 'Godown', kind: 'godown', code: 'G1' });
  id.manager = await insert('staff', { name: 'Imran', role: 'manager', user_id: MANAGER, max_discount_percent: 15 });
  id.priya = await insert('staff', { name: 'Priya', role: 'salesperson', user_id: PRIYA, max_discount_percent: 5 });
  for (const [u, role] of [[MANAGER, 'manager'], [DEVICE, 'device']]) await db.query('insert into public.business_members (business_id, user_id, role) values ($1, $2, $3)', [id.biz, u, role]);
  id.device = await insert('devices', { location_id: id.store, name: 'Counter', series_prefix: 'S1C1', approved: true, auth_user_id: DEVICE });
  id.office = await insert('devices', { location_id: id.store, name: 'Office', series_prefix: 'OFF', approved: true });
  id.shift = await insert('shifts', { location_id: id.store, device_id: id.device, opened_by: id.priya, opening_float: 1_000_000 });
  for (const kind of ['vendor', 'karigar', 'broker', 'transporter']) id[kind] = await insert('parties', { kind, name: kind });
  id.customer = await insert('parties', { kind: 'customer', name: 'Asha', mobile: '9876543210', credit_limit: 200_000 });
  id.retailer = await insert('parties', { kind: 'retailer', name: 'Pune Shoes', state_code: '27', credit_limit: 10_000_000, price_list: 'A' });
  id.design = await insert('designs', { design_no: 'J1', name: 'Jutti', category: 'juti' });
});
afterAll(() => db?.close());

/** Whatever happened, debit equals credit and the stock in the books is the stock on the shelf and on the way. */
afterEach(async () => {
  await as(null);
  const { rows } = await db.query('select source_id, kind, sum(amount)::int as off from public.book_lines group by 1, 2 having sum(amount) <> 0');
  expect(rows).toEqual([]);
  const shelf = await value(
    `select coalesce(sum(m.qty * b.landed_cost), 0)::int + coalesce((select sum(w.qty * b.landed_cost) from public.stock_on_the_way w join public.batches b on b.id = w.batch_id where w.business_id = $1), 0)::int as v
     from public.stock_movements m join public.batches b on b.id = m.batch_id where m.business_id = $1`, [id.biz]);
  expect(await account('stock')).toBe(shelf);
  const material = await value('select coalesce(sum(value), 0)::int as v from public.material_moves where business_id = $1', [id.biz]);
  expect(await balance('karigar_advance')).toBe(material);
});

describe('who may call what', () => {
  it('opens only the catalog to visitors, and no internal function to anyone', async () => {
    await as(null);
    const { rows } = await db.query<{ f: string }>(
      `select p.proname as f from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and p.prorettype <> 'trigger'::regtype
         and has_function_privilege('anon', p.oid, 'execute') order by 1`);
    expect(rows.map((r) => r.f)).toEqual(['cancel_own_online_order', 'online_catalog', 'place_online_order', 'track_online_order']);
    for (const role of ['anon', 'authenticated']) expect(await value(`select has_schema_privilege('${role}', 'app', 'usage') as v`)).toBe(false);
    // A function that runs with full rights must not look things up in a schema the caller chose.
    const loose = await db.query(`select proname from pg_proc where pronamespace = 'public'::regnamespace and prosecdef and not coalesce(array_to_string(proconfig, ',') like '%search_path%', false)`);
    expect(loose.rows).toEqual([]);
  });

  it('refuses people of another shop and salespeople without a counter', async () => {
    const lot = purchase([lotLine('7', 1)]);
    for (const who of [STRANGER, PRIYA, DEVICE]) await expect(call(who, 'receive_purchase', lot), who).rejects.toThrow(/Only the owner or a manager/);
    const rent = { id: uuid(), business_id: id.biz, kind: 'rent', amount: 100, pay: pay('upi') };
    for (const who of [STRANGER, PRIYA, DEVICE, MANAGER]) await expect(call(who, 'save_money', rent), who).rejects.toThrow(/Only the owner/);
    await expect(call(STRANGER, 'customer_account', id.customer)).rejects.toThrow(/not found/);
    await expect(call(DEVICE, 'save_money', { ...rent, kind: 'customer_payment', staff_id: id.manager, business_id: uuid() })).rejects.toThrow(/Unknown or inactive/);
  });
});

describe('stock', () => {
  it('receives a lot once, with freight shared by the pairs', async () => {
    const p = purchase([lotLine('7', 30), lotLine('8', 10)], { freight: 80_000, gst: 116_000, vendor_bill_no: 'V1' });
    const no = await call<number>(MANAGER, 'receive_purchase', p);
    expect(await call<number>(MANAGER, 'receive_purchase', p)).toBe(no);
    id.lot = p.id;
    id.batch = await batchOf(no, '7');
    id.batch8 = await batchOf(no, '8');
    expect(await stock(id.batch)).toBe(30);
    expect(await value('select landed_cost::int as v from public.batches where id = $1', [id.batch])).toBe(60_000);
    expect(await balance('creditors', id.vendor)).toBe(-(40 * 58_000 + 116_000));
    await expect(call(MANAGER, 'receive_purchase', purchase([lotLine('9', 1, { floor_price: 110_000 })]))).rejects.toThrow(/floor price is above/);
    await expect(call(MANAGER, 'receive_purchase', purchase([lotLine('9', 1), lotLine('9', 1)]))).rejects.toThrow(/entered twice/);
    await expect(call(MANAGER, 'receive_purchase', purchase([lotLine('9', 1, { list_price: 160_000 })]))).rejects.toThrow(/above the MRP/);
  });

  it('lets only the owner correct a lot', async () => {
    const line = { batch_id: id.batch8, qty_received: 12, landed_cost: 60_000, mrp: 150_000, floor_price: 90_000, list_price: 105_000 };
    const p = { id: uuid(), purchase_id: id.lot, location_id: id.store, reason: 'typed wrong', lines: [line] };
    await expect(call(MANAGER, 'correct_lot', p)).rejects.toThrow(/Only the owner/);
    await expect(call(OWNER, 'correct_lot', { ...p, reason: '' })).rejects.toThrow(/Give a reason/);
    await call(OWNER, 'correct_lot', p);
    await call(OWNER, 'correct_lot', p);
    expect(await stock(id.batch8)).toBe(12);
  });

  it('counts a size and refuses a count that is out of date', async () => {
    const variant = await value<string>('select variant_id as v from public.batches where id = $1', [id.batch8]);
    const count = (expected: number, counted: number) => ({ id: uuid(), business_id: id.biz, location_id: id.store, counted_by: [id.priya], lines: [{ variant_id: variant, expected, counted }] });
    await expect(call(MANAGER, 'save_count', count(11, 10))).rejects.toThrow(/Count it again/);
    const p = count(12, 11);
    await call(MANAGER, 'save_count', p);
    await call(MANAGER, 'save_count', p);
    expect(await stock(id.batch8)).toBe(11);
    expect(await account('stock_loss')).toBe(60_000);
    await call(MANAGER, 'save_count', count(11, 12));
    expect(await account('stock_loss')).toBe(0);
  });

  it('moves pairs to the godown, and somebody else writes off what is lost', async () => {
    const variant = await value<string>('select variant_id as v from public.batches where id = $1', [id.batch8]);
    const t = uuid();
    await call(DEVICE, 'request_transfer', { id: t, business_id: id.biz, from: id.store, to: id.godown, staff_id: id.priya, lines: [{ variant_id: variant, qty: 4 }] });
    await expect(call(DEVICE, 'send_transfer', t, [{ batch_id: id.batch8, qty: 4 }])).rejects.toThrow(/Only the owner or a manager/);
    await expect(call(MANAGER, 'send_transfer', t, [{ batch_id: id.batch8, qty: 40 }])).rejects.toThrow(/only 12 free/);
    await call(MANAGER, 'send_transfer', t, [{ batch_id: id.batch8, qty: 4 }]);
    await expect(call(MANAGER, 'receive_transfer', t, id.godown, [{ batch_id: id.batch8, qty: 3 }])).rejects.toThrow(/1 pair\(s\) short/);
    await call(MANAGER, 'receive_transfer', t, id.godown, [{ batch_id: id.batch8, qty: 3 }], 'missing');
    expect([await stock(id.batch8), await stock(id.batch8, id.godown)]).toEqual([8, 3]);
    await expect(call(MANAGER, 'write_off_transfer', t, 'not found')).rejects.toThrow(/the owner must write them off/);
    await call(OWNER, 'write_off_transfer', t, 'not found');
    expect(await account('stock_loss')).toBe(60_000);
    const other = uuid();
    await call(DEVICE, 'request_transfer', { id: other, business_id: id.biz, from: id.store, to: id.godown, staff_id: id.priya, lines: [{ variant_id: variant, qty: 1 }] });
    await expect(call(DEVICE, 'cancel_transfer', other, 'not needed', id.manager)).rejects.toThrow(/Only the person who asked/);
    await call(DEVICE, 'cancel_transfer', other, 'not needed', id.priya);
  });

  it('sends pairs back to the vendor at the vendor price', async () => {
    const before = await balance('creditors', id.vendor);
    const p = { id: uuid(), purchase_id: id.lot, location_id: id.store, reason: 'sole open', lines: [{ batch_id: id.batch8, qty: 2 }] };
    const no = await call<number>(MANAGER, 'return_to_vendor', p);
    expect(await call<number>(MANAGER, 'return_to_vendor', p)).toBe(no);
    const note = await value<{ goods: number; gst: number }>(`select jsonb_build_object('goods', goods, 'gst', gst) as v from public.debit_notes where id = $1`, [p.id]);
    // Freight stays our cost: about ₹1,14,095 of the bill for two pairs, never the landed ₹1,20,000.
    expect(note.goods).toBeLessThan(120_000);
    expect(note.goods).toBeGreaterThan(114_000);
    expect(await balance('creditors', id.vendor)).toBe(before + note.goods + note.gst);
  });
});

describe('counter', () => {
  it('gives udhaar up to the limit and takes it back', async () => {
    const credit = { status: 'credit', customer_id: id.customer };
    await expect(call(DEVICE, 'post_bill', counterBill({ qty: 1, payments: [], extra: { status: 'credit' } }))).rejects.toThrow(/needs a customer/);
    await expect(call(DEVICE, 'post_bill', counterBill({ qty: 3, payments: [], extra: credit }))).rejects.toThrow(/Credit limit exceeded/);
    const b = counterBill({ qty: 2, payments: [{ mode: 'cash', amount: 60_000 }], extra: credit });
    await call(DEVICE, 'post_bill', b);
    await call(DEVICE, 'post_bill', b);
    id.creditBill = b.id;
    expect(await balance('debtors', id.customer)).toBe(150_000);
    expect(await drawer()).toBe(1_060_000);
    await expect(call(DEVICE, 'post_bill', counterBill({ payments: [], extra: credit }))).rejects.toThrow(/Credit limit exceeded/);

    const money = { id: uuid(), business_id: id.biz, kind: 'customer_payment', party_id: id.customer, staff_id: id.priya, amount: 100_000, pay: pay('cash') };
    await expect(call(DEVICE, 'save_money', { ...money, amount: 150_001 })).rejects.toThrow(/owes only 150000/);
    await call(DEVICE, 'save_money', money);
    await call(DEVICE, 'save_money', money);
    expect(await balance('debtors', id.customer)).toBe(50_000);
    expect(await drawer()).toBe(1_160_000);
    await as(DEVICE);
    expect((await db.query('select owed::int, points::int from public.customer_account($1)', [id.customer])).rows).toEqual([{ owed: 50_000, points: 21 }]);
  });

  it('takes a pair back for a credit note at the counter, money back only by a manager', async () => {
    const ret = (settle: string) => ({ id: uuid(), business_id: id.biz, bill_id: id.creditBill, reason: 'too small', settle, staff_id: id.priya, shift_id: id.shift, lines: [{ line_no: 1, qty: 1 }] });
    await expect(call(DEVICE, 'post_return', ret('cash'))).rejects.toThrow(/Money back needs/);
    const p = ret('credit_note');
    const no = await call(DEVICE, 'post_return', p);
    expect(await call(DEVICE, 'post_return', p)).toBe(no);
    expect(no).toBe('RS1C1/2627/00001');
    expect(await stock(id.batch)).toBe(29);

    const use = (amount: number) => counterBill({ payments: [{ mode: 'credit_note', amount, reference: no }, ...(amount < 105_000 ? [{ mode: 'cash', amount: 105_000 - amount }] : [])] });
    await call(DEVICE, 'post_bill', use(100_000));
    await expect(call(DEVICE, 'post_bill', use(100_000))).rejects.toThrow(/credit note/i);
    expect(await account('credit_notes')).toBe(-5_000);

    const cash = await drawer();
    await expect(call(MANAGER, 'post_return', { ...ret('cash'), lines: [{ line_no: 1, qty: 2 }] })).rejects.toThrow(/More pairs than/);
    await call(MANAGER, 'post_return', { ...ret('cash'), lines: [{ line_no: 1, qty: 1, damaged: true }] });
    expect(await drawer()).toBe(cash - 105_000);
    expect(await stock(id.batch)).toBe(28); // damaged: not back on the shelf
  });

  it('gives points and an offer, but never more than there are', async () => {
    const offer = await insert('offers', { name: 'Diwali', kind: 'percent', percent: 10, starts_on: '2026-01-01', ends_on: '2030-01-01', created_by: id.owner });
    await call(DEVICE, 'post_bill', counterBill({ qty: 2, discount: 21_000, extra: { offer_id: offer } }));
    await expect(call(DEVICE, 'post_bill', counterBill({ qty: 2, discount: 21_100, extra: { offer_id: offer } }))).rejects.toThrow(/more than this offer/);
    await expect(call(DEVICE, 'post_bill', counterBill({ qty: 2, discount: 21_000 }))).rejects.toThrow(/needs approval/);

    await call(DEVICE, 'post_bill', counterBill({ qty: 2, extra: { customer_id: id.customer } }));
    const withPoints = (points: number) => counterBill({ payments: [{ mode: 'loyalty', amount: points * 100 }, { mode: 'upi', amount: 105_000 - points * 100 }], extra: { customer_id: id.customer } });
    await expect(call(DEVICE, 'post_bill', withPoints(22))).rejects.toThrow(/that many points/);
    await call(DEVICE, 'post_bill', withPoints(20));
    await expect(call(DEVICE, 'post_bill', withPoints(20))).rejects.toThrow(/that many points/);
  });
});

describe('accounts', () => {
  it('pays from the drawer only what is in it, and reverses a wrong entry', async () => {
    const cash = await drawer();
    const rent = { id: uuid(), business_id: id.biz, kind: 'rent', amount: 50_000, pay: pay('cash') };
    await expect(call(OWNER, 'save_money', { ...rent, amount: cash + 1 })).rejects.toThrow(/drawer has only/);
    await call(OWNER, 'save_money', rent);
    expect(await drawer()).toBe(cash - 50_000);
    await expect(call(OWNER, 'reverse_entry', rent.id, 'wrong amount', null)).rejects.toThrow(/Open the shift/);
    await call(OWNER, 'reverse_entry', rent.id, 'wrong amount', id.shift);
    expect([await drawer(), await account('rent')]).toEqual([cash, 0]);
    await expect(call(OWNER, 'reverse_entry', rent.id, 'wrong amount', id.shift)).rejects.toThrow(/already reversed/);
  });

  it('pays a vendor and the freight of a lot, never more than is owed', async () => {
    const owed = -(await balance('creditors', id.vendor));
    const p = { id: uuid(), business_id: id.biz, kind: 'vendor_payment', party_id: id.vendor, amount: owed + 1, pay: pay('bank') };
    await expect(call(MANAGER, 'save_money', p)).rejects.toThrow(/We owe vendor only/);
    await call(MANAGER, 'save_money', { ...p, amount: owed });
    expect(await balance('creditors', id.vendor)).toBe(0);
    const freight = { id: uuid(), business_id: id.biz, kind: 'charges', ref_id: id.lot, amount: 80_000, pay: pay('upi'), note: 'VRL' };
    await call(MANAGER, 'save_money', freight);
    await expect(call(MANAGER, 'save_money', { ...freight, id: uuid(), amount: 1 })).rejects.toThrow(/Only 0 is left/);
  });

  it('puts counter cash under a heading once', async () => {
    const tea = await insert('cash_movements', { shift_id: id.shift, kind: 'out', amount: 5_000, reason: 'tea', staff_id: id.priya });
    await expect(call(MANAGER, 'sort_cash', tea, 'other_expense')).rejects.toThrow(/Only the owner/);
    await call(OWNER, 'sort_cash', tea, 'other_expense');
    await expect(call(OWNER, 'sort_cash', tea, 'rent')).rejects.toThrow(/already sorted/);
    expect([await account('counter_cash'), await account('other_expense')]).toEqual([0, 5_000]);
  });
});

describe('wholesale', () => {
  it('takes an order at a rate, invoices it from the office series, and pays the broker on what stays sold', async () => {
    const variant = await value<string>('select variant_id as v from public.batches where id = $1', [id.batch]);
    await expect(call(MANAGER, 'set_price_rate', id.design, 'A', 50_000)).rejects.toThrow(/below cost/);
    await call(MANAGER, 'set_price_rate', id.design, 'A', 80_000);
    const order = (rate: number) => ({ id: uuid(), business_id: id.biz, party_id: id.retailer, broker_id: id.broker, broker_bps: 200, lines: [{ variant_id: variant, qty: 10, rate }] });
    await expect(call(MANAGER, 'create_sales_order', order(65_000))).rejects.toThrow(/below the price list/);
    const o = order(80_000);
    const no = await call<number>(MANAGER, 'create_sales_order', o);
    expect(await call<number>(MANAGER, 'create_sales_order', o)).toBe(no);

    const send = (qty: number, device = id.office) => ({
      id: uuid(), bill_id: uuid(), order_id: o.id, location_id: id.store, device_id: device, lots: [{ batch_id: id.batch, qty }], cartons: [{ no: 1, variant_id: variant, qty }],
      transport: { transporter_id: id.transporter, freight: 30_000, freight_by: 'us', lr_no: 'LR 1' },
    });
    await expect(call(MANAGER, 'dispatch_order', send(6, id.device))).rejects.toThrow(/office invoice series/);
    await expect(call(MANAGER, 'dispatch_order', send(11))).rejects.toThrow(/left to send/);
    const d = send(6);
    const invoice = await call(MANAGER, 'dispatch_order', d);
    expect(invoice).toBe('OFF/2627/0000001');
    expect(await call(MANAGER, 'dispatch_order', d)).toBe(invoice);
    expect(await balance('debtors', id.retailer)).toBe(6 * 84_000);
    expect(await balance('creditors', id.broker)).toBe(-9_600);
    expect(await balance('creditors', id.transporter)).toBe(-30_000);

    await call(MANAGER, 'post_return', { id: uuid(), business_id: id.biz, bill_id: d.bill_id, reason: 'not sold', settle: 'credit', device_id: id.office, lines: [{ line_no: 1, qty: 1 }] });
    expect(await balance('creditors', id.broker)).toBe(-8_000);
    expect(await balance('debtors', id.retailer)).toBe(5 * 84_000);
    await call(MANAGER, 'close_sales_order', o.id, 'rest not needed');
    await expect(call(MANAGER, 'dispatch_order', send(1))).rejects.toThrow(/closed/);
  });

  it('keeps a list of what was ordered from vendors', async () => {
    const variant = await value<string>('select variant_id as v from public.batches where id = $1', [id.batch]);
    const p = { id: uuid(), business_id: id.biz, vendor_id: id.vendor, lines: [{ variant_id: variant, qty: 12 }] };
    await call(MANAGER, 'place_vendor_order', p);
    await call(MANAGER, 'close_vendor_order', p.id);
    await expect(call(MANAGER, 'close_vendor_order', p.id)).rejects.toThrow(/already closed/);
  });
});

const booking = (extra: Json = {}, items: Json[] = [{}]) => ({
  id: uuid(), business_id: id.biz, staff_id: id.priya, customer: { mobile: '9812345678', name: 'Ritu' }, occasion: 'Wedding', function_on: '2027-02-10', ready_by: '2027-02-05',
  items: items.map((x, i) => ({ id: uuid(), person: `P${i + 1}`, size: '7', design_id: id.design, colour: 'Maroon', price: 105_000, ...x })), ...extra,
});
const orderAdvance = (order: string) => value('select app.order_advance($1)::int as v', [order]);
const stage = (order: string) => value<string>('select app.order_stage(o) as v from public.custom_orders o where id = $1', [order]);

describe('wedding orders', () => {
  it('books with an advance, keeps a pair from stock and delivers with one bill', async () => {
    const b = booking({ advance: 50_000, advance_id: uuid(), pay: pay('cash') }, [{ person: 'Papa' }, { person: 'Riya', size: '8' }]);
    await call<number>(DEVICE, 'book_order', b);
    await call<number>(DEVICE, 'book_order', b);
    expect(await orderAdvance(b.id)).toBe(50_000);
    const change = { ...b, change: true, note: 'gold work', advance: 10_000, advance_id: uuid() };
    await call(DEVICE, 'book_order', change);
    await call(DEVICE, 'book_order', change); // a retry must not take the advance twice
    expect(await orderAdvance(b.id)).toBe(60_000);
    await expect(call(DEVICE, 'order_advance', { id: uuid(), order_id: b.id, direction: 'in', amount: 150_001, pay: pay('cash'), staff_id: id.priya })).rejects.toThrow(/left to pay/);

    const [papa, riya] = b.items as { id: string }[];
    await expect(call(DEVICE, 'hold_order_pair', papa!.id, id.batch8, id.store, id.priya)).rejects.toThrow(/not the size/);
    await call(DEVICE, 'hold_order_pair', papa!.id, id.batch, id.store, id.priya);
    // The kept pair is not free for a transfer any more.
    const all = await stock(id.batch);
    const t = uuid();
    const variant = await value<string>('select variant_id as v from public.batches where id = $1', [id.batch]);
    await call(MANAGER, 'request_transfer', { id: t, business_id: id.biz, from: id.store, to: id.godown, lines: [{ variant_id: variant, qty: all }] });
    await expect(call(MANAGER, 'send_transfer', t, [{ batch_id: id.batch, qty: all }])).rejects.toThrow(`only ${all - 1} free`);

    const lot = await call<number>(MANAGER, 'receive_order_pairs', { id: uuid(), order_id: b.id, location_id: id.store, vendor_id: id.vendor, costs: { [riya!.id]: 70_000 } });
    expect(await stage(b.id)).toBe('ready');
    const made = await batchOf(lot);
    const deliver = (x: Json) => ({ id: uuid(), order_id: b.id, staff_id: id.priya, shift_id: id.shift, bill_no: `S1C1/2627/${String(++billNo).padStart(6, '0')}`, ...x });
    await expect(call(DEVICE, 'deliver_order', deliver({ payments: [{ mode: 'cash', amount: 100_000 }] }))).rejects.toThrow(/The balance is 150000/);
    await expect(call(DEVICE, 'deliver_order', deliver({ extra: 40_000, payments: [{ mode: 'cash', amount: 110_000 }] }))).rejects.toThrow(/needs approval/);
    const d = deliver({ extra: 2_000, payments: [{ mode: 'cash', amount: 148_000 }] });
    expect(await call(DEVICE, 'deliver_order', d)).toBe(d.bill_no);
    expect(await call(DEVICE, 'deliver_order', d)).toBe(d.bill_no);
    expect([await stage(b.id), await orderAdvance(b.id), await stock(made), await stock(id.batch)]).toEqual(['delivered', 0, 0, all - 1]);
    expect(await account('customer_advance')).toBe(0);
  });

  it('asks for approval of a low price: a manager within the limit, the owner below the floor', async () => {
    const ask = async (order: string, off: number) => {
      const a = uuid();
      await as(DEVICE);
      await db.query(`insert into public.approval_requests (id, business_id, location_id, requested_by, approver_role, reason, custom_order_id, asked_price) values ($1, $2, $3, $4, 'manager', 'order_price', $5, $6)`,
        [a, id.biz, id.store, id.priya, order, off]);
      return a;
    };
    const cheap = booking({}, [{ price: 95_000 }]);
    await call(DEVICE, 'book_order', cheap);
    const advance = { id: uuid(), order_id: cheap.id, direction: 'in', amount: 20_000, pay: pay('upi'), staff_id: id.priya };
    await expect(call(DEVICE, 'order_advance', advance)).rejects.toThrow(/needs approval/);
    const a = await ask(cheap.id, 10_000);
    await expect(call(DEVICE, 'decide_approval', a, 'approved', null)).rejects.toThrow(/not from a counter/);
    await call(MANAGER, 'decide_approval', a, 'approved', null);
    await call(DEVICE, 'order_advance', advance);
    // Dearer or cheaper pairs need a new yes.
    await call(DEVICE, 'book_order', { ...cheap, change: true, items: [{ ...(cheap.items[0] as Json), id: uuid(), price: 95_000 }] });
    expect(await value('select approval_id is not null as v from public.custom_orders where id = $1', [cheap.id])).toBe(true);

    // 14.3% off is within the manager's 15%, but the second pair is below its floor.
    const low = booking({}, [{ price: 105_000 }, { price: 75_000 }]);
    await call(DEVICE, 'book_order', low);
    const b = await ask(low.id, 30_000);
    await expect(call(MANAGER, 'decide_approval', b, 'approved', null)).rejects.toThrow(/below the floor/);
    await call(OWNER, 'decide_approval', b, 'approved', null);

    await expect(call(DEVICE, 'cancel_order', { order_id: cheap.id, reason: 'called off', refund: 0 })).rejects.toThrow(/Only the owner or a manager/);
    await expect(call(MANAGER, 'cancel_order', { order_id: cheap.id, reason: 'called off', refund: 20_001, pay: pay('upi') })).rejects.toThrow(/between 0 and 20000/);
    await call(MANAGER, 'cancel_order', { order_id: cheap.id, reason: 'called off', refund: 15_000, pay: pay('upi') });
    expect([await stage(cheap.id), await orderAdvance(cheap.id), await account('other_income')]).toEqual(['cancelled', 0, -5_000]);
    id.openOrder = low.id;
  });
});

describe('karigar', () => {
  it('makes pairs from our material: the lot carries material and wage, the karigar is owed the wage', async () => {
    const leather = await insert('materials', { name: 'Leather', unit: 'sq ft' });
    const buy = { id: uuid(), business_id: id.biz, payment: 'later', vendor_id: id.vendor, lines: [{ material_id: leather, qty: 100_000, cost: 1_000_000 }] };
    await call(MANAGER, 'buy_material', buy);
    await call(MANAGER, 'buy_material', buy);
    const job = {
      id: uuid(), business_id: id.biz, karigar_id: id.karigar, due_on: '2027-01-20', material: [{ material_id: leather, qty: 20_000 }], advance: 50_000, pay: pay('upi'),
      lines: [{ id: uuid(), design_id: id.design, size: '9', colour: 'Black', qty: 10, rate: 20_000 }],
    };
    await call(MANAGER, 'give_job', job);
    await call(MANAGER, 'give_job', job);
    const more = uuid();
    await call(MANAGER, 'issue_material', more, job.id, [{ material_id: leather, qty: 5_000 }]);
    await call(MANAGER, 'issue_material', more, job.id, [{ material_id: leather, qty: 5_000 }]);
    await expect(call(MANAGER, 'issue_material', uuid(), job.id, [{ material_id: leather, qty: 80_000 }])).rejects.toThrow(/only 75 available/);

    const receive = (good: number, rejected: number, used: number, extra: Json = {}) => ({
      id: uuid(), job_id: job.id, purchase_id: uuid(), location_id: id.store, lines: [{ line_id: job.lines[0]!.id, good, rejected }], material: [{ material_id: leather, used, wasted: 0 }],
      prices: { list_price: 120_000, mrp: 160_000, floor_price: 80_000 }, ...extra,
    });
    await expect(call(MANAGER, 'receive_job', receive(5, 1, 12_000))).rejects.toThrow(/Give a reason/);
    const lost = await account('stock_loss');
    const r = receive(5, 1, 12_000, { reject_reason: 'bad stitching', cut_advance: 30_000 });
    const lot = await call<number>(MANAGER, 'receive_job', r);
    expect(await call<number>(MANAGER, 'receive_job', r)).toBe(lot);
    // ₹1,200 of leather in 6 pairs: ₹200 each, and ₹200 wage.
    expect(await value('select landed_cost::int as v from public.batches where id = $1', [await batchOf(lot)])).toBe(40_000);
    expect(await account('stock_loss')).toBe(lost + 20_000);
    expect([await balance('creditors', id.karigar), await balance('karigar_advance', id.karigar)]).toEqual([-70_000, 20_000]);
    await expect(call(MANAGER, 'receive_job', receive(5, 0, 1_000))).rejects.toThrow();

    const settle = { id: uuid(), business_id: id.biz, karigar_id: id.karigar, amount: 50_000, pay: pay('upi'), final: true };
    await expect(call(MANAGER, 'settle_karigar', settle)).rejects.toThrow(/Close the open jobs/);
    await expect(call(MANAGER, 'close_job', { job_id: job.id, returned: [{ material_id: leather, qty: 10_000 }] })).rejects.toThrow(/Give a reason/);
    await call(MANAGER, 'close_job', { job_id: job.id, returned: [{ material_id: leather, qty: 10_000 }], reason: 'stopped', charge_lost: true });
    expect(await balance('creditors', id.karigar)).toBe(-40_000); // 3 sq ft of ours at ₹100 is cut
    await expect(call(MANAGER, 'settle_karigar', settle)).rejects.toThrow(/Only 20000 is open/);
    const last = { ...settle, amount: 20_000 };
    await call(MANAGER, 'settle_karigar', last);
    await call(MANAGER, 'settle_karigar', last);
    expect([await balance('creditors', id.karigar), await balance('karigar_advance', id.karigar)]).toEqual([0, 0]);

    await call(MANAGER, 'count_material', leather, 80_000, 'counted');
    await expect(call(MANAGER, 'count_material', leather, 80_000, 'counted')).rejects.toThrow(/if it is different/);
    id.leather = leather;
  });

  it('makes the pairs of a wedding order, which only that customer can get', async () => {
    const job = { id: uuid(), business_id: id.biz, karigar_id: id.karigar, order_id: id.openOrder, due_on: '2027-01-20', rates: {} as Record<string, number>, material: [{ material_id: id.leather, qty: 4_000 }] };
    const items = (await db.query<{ id: string }>('select id from public.custom_order_items where order_id = $1 order by item_no', [id.openOrder])).rows;
    for (const i of items) job.rates[i.id] = 25_000;
    await call(MANAGER, 'give_job', job);
    expect(await stage(id.openOrder!)).toBe('karigar');
    await expect(call(MANAGER, 'cancel_order', { order_id: id.openOrder, reason: 'called off', refund: 0 })).rejects.toThrow(/still working/);
    const lines = (await db.query<{ id: string }>('select id from public.karigar_job_lines where job_id = $1', [job.id])).rows;
    const lot = await call<number>(MANAGER, 'receive_job', {
      id: uuid(), job_id: job.id, purchase_id: uuid(), location_id: id.store, lines: lines.map((l) => ({ line_id: l.id, good: 1, rejected: 0 })), material: [{ material_id: id.leather, used: 4_000, wasted: 0 }],
    });
    expect(await stage(id.openOrder!)).toBe('ready');
    expect(await value('select closed_at is not null as v from public.karigar_jobs where id = $1', [job.id])).toBe(true);
    const made = await batchOf(lot);
    expect(await value(`select coalesce(sum(qty), 0)::int as v from app.free_stock($1, $2) where batch_id = $3`, [id.biz, id.store, made])).toBe(0);
    expect(JSON.stringify(await call<Json>(VISITOR, 'online_catalog', id.biz))).not.toContain('order');

    // Delivered from the manager's own login: the bill comes from the office series.
    const bill = await call(MANAGER, 'deliver_order', { id: uuid(), order_id: id.openOrder, device_id: id.office, shift_id: id.shift, payments: [{ mode: 'upi', amount: 180_000 }] });
    expect(bill).toBe('OFF/2627/0000002');
  });
});

describe('online', () => {
  const place = (extra: Json = {}, lines?: Json[]) => ({
    business_id: id.biz, name: 'Meena', mobile: '9900011122', method: 'store', consent: true, lines: lines ?? [{ variant_id: id.shown, qty: 1, seen: 105_000 }], ...extra,
  });

  it('shows a visitor only designs meant for it, and never a cost or a number of pairs', async () => {
    expect((await call<{ designs: unknown[] }>(VISITOR, 'online_catalog', id.biz)).designs).toEqual([]);
    await db.query('update public.designs set online = true where id = $1', [id.design]);
    id.shown = await value<string>('select variant_id as v from public.batches where id = $1', [id.batch]);
    const catalog = await call<{ designs: { sizes: Json[] }[] }>(VISITOR, 'online_catalog', id.biz);
    const size = catalog.designs[0]!.sizes.find((s) => s.variantId === id.shown)!;
    expect(Object.keys(size).sort()).toEqual(['colour', 'mrp', 'price', 'size', 'stores', 'variantId']);
    expect(size.price).toBe(105_000);
    expect(JSON.stringify(catalog)).not.toMatch(/cost|floor|qty|free/i);
    await as(VISITOR);
    for (const t of ['online_orders', 'parties', 'batches', 'book_lines', 'kept_pairs']) await expect(db.query(`select * from public.${t}`), t).rejects.toThrow(/permission denied/);
  });

  it('checks the bag again before it takes an order', async () => {
    const changed = await call<{ cart: { seen: number }[]; problems: string[] }>(VISITOR, 'place_online_order', place({}, [{ variant_id: id.shown, qty: 1, seen: 99_000 }]));
    expect(changed.problems[0]).toMatch(/price of Jutti, size 7, Maroon has changed/);
    expect(changed.cart[0]!.seen).toBe(105_000);
    await expect(call(VISITOR, 'place_online_order', place({}, [{ variant_id: id.shown, qty: 6, seen: 105_000 }]))).rejects.toThrow(/1 to 5/);
    await expect(call(VISITOR, 'place_online_order', place({ method: 'delivery', address: '12 MG Road, Pune' }))).rejects.toThrow(/Delivery is not available/);
    await expect(call(VISITOR, 'place_online_order', place({ mobile: '12' }))).rejects.toThrow(/10-digit/);
    for (let i = 0; i < 3; i += 1) await call(VISITOR, 'place_online_order', place({ mobile: '9900011133' }));
    await expect(call(VISITOR, 'place_online_order', place({ mobile: '9900011133' }))).rejects.toThrow(/already have orders/);
  });

  it('keeps the pair aside, bills it once and takes the consent', async () => {
    const { no } = await call<{ no: string }>(VISITOR, 'place_online_order', place());
    expect(await call(VISITOR, 'track_online_order', id.biz, no, '9900011199')).toBeNull();
    expect((await call<Json>(VISITOR, 'track_online_order', id.biz, no.toLowerCase(), '9900011122')).status).toBe('new');
    const order = await value<string>('select id as v from public.online_orders where no = $1', [no]);
    await expect(call(DEVICE, 'accept_online_order', order, id.store, [{ batch_id: id.batch8, qty: 1 }], id.priya)).rejects.toThrow(/do not match/);
    await expect(call(DEVICE, 'accept_online_order', order, id.godown, [{ batch_id: id.batch, qty: 1 }], id.priya)).rejects.toThrow(/its own store/);
    await call(DEVICE, 'accept_online_order', order, id.store, [{ batch_id: id.batch, qty: 1 }], id.priya);
    await expect(call(DEVICE, 'accept_online_order', order, id.store, [{ batch_id: id.batch, qty: 1 }], id.priya)).rejects.toThrow(/moved on/);
    await expect(call(DEVICE, 'send_online_order', order, id.priya)).rejects.toThrow(/come to the store/);
    const bill = { id: uuid(), order_id: order, staff_id: id.priya, mode: 'upi', expected: 105_000, shift_id: id.shift, bill_no: `S1C1/2627/${String(++billNo).padStart(6, '0')}` };
    await expect(call(DEVICE, 'bill_online_order', { ...bill, expected: 100_000 })).rejects.toThrow(/amount is now 105000/);
    const before = await stock(id.batch);
    expect(await call(DEVICE, 'bill_online_order', bill)).toBe(bill.bill_no);
    expect(await call(DEVICE, 'bill_online_order', bill)).toBe(bill.bill_no);
    expect(await stock(id.batch)).toBe(before - 1);
    expect(await value(`select p.marketing_consent as v from public.bills b join public.parties p on p.id = b.customer_id where b.id = $1`, [bill.id])).toBe(true);
    await expect(call(VISITOR, 'cancel_own_online_order', id.biz, no, '9900011122')).rejects.toThrow(/can no longer/);
  });

  it('lets a customer cancel, and tells them why the shop said no', async () => {
    const orders = (await db.query<{ id: string; no: string }>(`select id, no from public.online_orders where mobile = '9900011133'`)).rows;
    await call(VISITOR, 'cancel_own_online_order', id.biz, orders[0]!.no, '9900011133');
    await call(DEVICE, 'reject_online_order', orders[1]!.id, 'pair is damaged', id.priya);
    expect(await call<Json>(VISITOR, 'track_online_order', id.biz, orders[1]!.no, '9900011133')).toMatchObject({ status: 'rejected', reason: 'pair is damaged' });
    // A hold that ran out frees the pair by itself.
    await call(DEVICE, 'accept_online_order', orders[2]!.id, id.store, [{ batch_id: id.batch, qty: 1 }], id.priya);
    await db.query(`update public.online_orders set hold_until = now() - interval '1 minute' where id = $1`, [orders[2]!.id]);
    expect(await value('select count(*)::int as v from public.kept_pairs where order_id = $1', [orders[2]!.id])).toBe(0);
    await call(DEVICE, 'reject_online_order', orders[2]!.id, 'did not come', id.priya);
  });
});

describe('the less common ways', () => {
  it('buys material for cash or as old stock, and handles a job where every pair is bad', async () => {
    const buy = (extra: Json) => ({ id: uuid(), business_id: id.biz, lines: [{ material_id: id.leather, qty: 10_000, cost: 100_000 }], ...extra });
    const capital = await account('capital');
    await call(MANAGER, 'buy_material', buy({ payment: 'old' }));
    expect(await account('capital')).toBe(capital - 100_000);
    const cash = await drawer();
    await call(MANAGER, 'buy_material', buy({ payment: 'paid', pay: pay('cash') }));
    expect(await drawer()).toBe(cash - 100_000);
    const owed = await balance('creditors', id.vendor);
    await call(MANAGER, 'buy_material', buy({ payment: 'paid', pay: pay('upi'), vendor_id: id.vendor, gst: 5_000 }));
    expect(await balance('creditors', id.vendor)).toBe(owed);
    await expect(call(MANAGER, 'buy_material', buy({ payment: 'later' }))).rejects.toThrow(/Choose the vendor/);

    const line = uuid();
    const job = { id: uuid(), business_id: id.biz, karigar_id: id.karigar, due_on: '2027-01-20', material: [{ material_id: id.leather, qty: 2_000 }], lines: [{ id: line, design_id: id.design, size: '9', colour: 'Black', qty: 2, rate: 20_000 }] };
    await call(MANAGER, 'give_job', job);
    const wages = await balance('creditors', id.karigar); // two wedding pairs, not paid yet
    const lot = await call(MANAGER, 'receive_job', {
      id: uuid(), job_id: job.id, purchase_id: uuid(), location_id: id.store, lines: [{ line_id: line, good: 0, rejected: 2 }], material: [{ material_id: id.leather, used: 1_500, wasted: 500 }],
      reject_reason: 'wrong last', charge_rejected: true,
    });
    expect(lot).toBeNull();
    expect([wages, await balance('creditors', id.karigar)]).toEqual([-50_000, -30_000]); // ₹200 of our leather is cut
    await call(MANAGER, 'settle_karigar', { id: uuid(), business_id: id.biz, karigar_id: id.karigar, amount: 30_000, pay: pay('upi'), final: true });
    expect(await balance('creditors', id.karigar)).toBe(0);
  });

  it('gives an order advance back before anything is made', async () => {
    const b = booking({ advance: 40_000, advance_id: uuid(), pay: pay('upi') });
    await call(DEVICE, 'book_order', b);
    const back = { id: uuid(), order_id: b.id, direction: 'out', amount: 15_000, pay: pay('upi'), staff_id: id.priya };
    await expect(call(DEVICE, 'order_advance', back)).rejects.toThrow(/Only the owner or a manager/);
    await call(MANAGER, 'order_advance', back);
    await call(MANAGER, 'order_advance', back);
    expect(await orderAdvance(b.id)).toBe(25_000);
    await expect(call(MANAGER, 'order_advance', { ...back, id: uuid(), amount: 25_001 })).rejects.toThrow(/Only 25000/);
    await call(MANAGER, 'cancel_order', { order_id: b.id, reason: 'called off', refund: 25_000, pay: pay('upi') });
  });

  it('delivers an online order in a shop that types prices without GST', async () => {
    await db.query(`update public.businesses set settings = settings || '{"default_price_mode": "exclusive"}' where id = $1`, [id.biz]);
    await db.query(`insert into public.module_settings (business_id, module, value, updated_by) values ($1, 'online', '{"delivery": true, "holdHours": 48}', $2)`, [id.biz, id.owner]);
    const catalog = await call<{ designs: { sizes: Json[] }[] }>(VISITOR, 'online_catalog', id.biz);
    expect(catalog.designs[0]!.sizes.find((x) => x.variantId === id.shown)!.price).toBe(110_250); // GST added
    const seen = catalog.designs[0]!.sizes.find((x) => x.variantId === id.shown)!.price;
    const { no } = await call<{ no: string }>(VISITOR, 'place_online_order', {
      business_id: id.biz, name: 'Farhan', mobile: '9900011144', method: 'delivery', address: '12 MG Road, Pune', lines: [{ variant_id: id.shown, qty: 1, seen }],
    });
    const { id: order, total } = (await db.query<{ id: string; total: number }>('select id, total::int from public.online_orders where no = $1', [no])).rows[0]!;
    await call(MANAGER, 'accept_online_order', order, id.store, [{ batch_id: id.batch, qty: 1 }]);
    await call(MANAGER, 'send_online_order', order);
    const bill = await call(MANAGER, 'bill_online_order', { id: uuid(), order_id: order, mode: 'cash', expected: total, shift_id: id.shift, device_id: id.office });
    expect(await value('select total::int as v from public.bills where bill_no = $1', [bill])).toBe(total);
    await db.query(`update public.businesses set settings = settings || '{"default_price_mode": "inclusive"}' where id = $1`, [id.biz]);
  });
});

describe('salary', () => {
  const month = '2026-11-01';
  const salary = (extra: Json = {}) => ({ id: uuid(), business_id: id.biz, staff_id: id.priya, month, bonus: 0, advance_cut: 0, pay: pay('upi'), ...extra });

  it('works out attendance and incentive, and pays a month once', async () => {
    await expect(call(OWNER, 'run_salary', salary())).rejects.toThrow(/Set the salary/);
    await db.query(`insert into public.staff_pay_terms (id, business_id, staff_id, monthly, from_month, set_by) values ($1, $2, $3, 1500000, $4, $5)`, [uuid(), id.biz, id.priya, month, id.owner]);
    await db.query(`insert into public.module_settings (business_id, module, value, updated_by) values ($1, 'team', '{"incentiveBps": 100, "latesPerHalfDay": 2}', $2)`, [id.biz, id.owner]);
    // 1 to 20 present, 21 half, the rest not marked: 9 away and a half, 4 days off are paid.
    for (let d = 1; d <= 21; d += 1) {
      await db.query(`insert into public.attendance_corrections (id, business_id, staff_id, day, status, late, reason, corrected_by) values ($1, $2, $3, $4, $5, $6, 'paper register', $7)`,
        [uuid(), id.biz, id.priya, `2026-11-${String(d).padStart(2, '0')}`, d === 21 ? 'half' : 'present', d <= 3, id.owner]);
    }
    const sheet = await call<Json>(PRIYA, 'pay_sheet', id.priya, month);
    expect(sheet.attendance).toEqual({ present: 20, half: 1, away: 9, late: 3, notJoined: 0 });
    expect([sheet.half_days_cut, sheet.cut, sheet.earned]).toEqual([12, 300_000, 1_200_000]);
    for (const who of [MANAGER, DEVICE, STRANGER]) await expect(call(who, 'pay_sheet', id.priya, month), who).rejects.toThrow(/Only the owner/);

    const advance = { id: uuid(), business_id: id.biz, kind: 'staff_advance', person_id: id.priya, amount: 200_000, pay: pay('upi') };
    await call(MANAGER, 'save_money', advance);
    await expect(call(MANAGER, 'save_money', { ...advance, id: uuid(), person_id: id.manager })).rejects.toThrow(/Only the owner can give you/);
    await expect(call(MANAGER, 'run_salary', salary())).rejects.toThrow(/Only the owner/);
    await expect(call(OWNER, 'run_salary', salary({ advance_cut: 200_001 }))).rejects.toThrow(/less advance/);
    await expect(call(OWNER, 'run_salary', salary({ bonus: 5_000 }))).rejects.toThrow(/what the bonus is for/);
    await expect(call(OWNER, 'run_salary', salary({ expected: 1 }))).rejects.toThrow(/pay is now 1200000/);
    const run = salary({ advance_cut: 150_000, expected: 1_050_000 });
    expect(await call(OWNER, 'run_salary', run)).toBe('P0002');
    expect(await call(OWNER, 'run_salary', run)).toBe('P0002');
    await expect(call(OWNER, 'run_salary', salary())).rejects.toThrow(/already paid/);
    expect([await account('salary'), await balance('staff_advance', null, id.priya)]).toEqual([1_200_000, 50_000]);

    await call(OWNER, 'reverse_salary', run.id, 'wrong attendance');
    expect([await account('salary'), await balance('staff_advance', null, id.priya)]).toEqual([0, 200_000]);
    await expect(call(OWNER, 'reverse_salary', run.id, 'wrong attendance')).rejects.toThrow(/already undone/);
    await call(OWNER, 'run_salary', salary());
  });

  it('takes a returned pair of a paid month off the next one', async () => {
    const sales = async (m: string) => (await call<Json>(OWNER, 'pay_sheet', id.priya, m)).sales as number;
    const b = counterBill();
    await call(DEVICE, 'post_bill', b);
    // Move that sale into November, which is paid already.
    await db.exec('alter table public.bills disable trigger user');
    await db.query(`update public.bills set billed_at = '2026-11-10 12:00+05:30' where id = $1`, [b.id]);
    await db.exec('alter table public.bills enable trigger user');
    const [nov, dec] = [await sales('2026-11-01'), await sales('2026-12-01')];
    expect(nov).toBe(105_000);
    await call(MANAGER, 'post_return', { id: uuid(), business_id: id.biz, bill_id: b.id, reason: 'too small', settle: 'upi', device_id: id.office, lines: [{ line_no: 1, qty: 1 }] });
    expect([await sales('2026-11-01'), await sales('2026-12-01')]).toEqual([nov, dec - 105_000]);
  });
});

describe('deleting a customer', () => {
  it('waits until nothing is open, then clears the person and keeps the bills', async () => {
    await expect(call(DEVICE, 'delete_customer', id.customer)).rejects.toThrow(/Only the owner or a manager/);
    await expect(call(MANAGER, 'delete_customer', id.customer)).rejects.toThrow(/50000 is still open/);
    await call(DEVICE, 'save_money', { id: uuid(), business_id: id.biz, kind: 'customer_payment', party_id: id.customer, staff_id: id.priya, amount: 50_000, pay: pay('upi') });
    await expect(call(MANAGER, 'delete_customer', id.customer)).rejects.toThrow(/credit note/);
    const note = await value<string>('select note_no as v from public.credit_note_balances where balance > 0 limit 1');
    await call(DEVICE, 'post_bill', counterBill({ payments: [{ mode: 'credit_note', amount: 5_000, reference: note }, { mode: 'cash', amount: 100_000 }] }));
    const bills = await value('select count(*)::int as v from public.bills where customer_id = $1', [id.customer]);
    await call(MANAGER, 'delete_customer', id.customer);
    await expect(call(MANAGER, 'delete_customer', id.customer)).rejects.toThrow(/not found/);
    expect(await value(`select name || coalesce(mobile, '') as v from public.parties where id = $1`, [id.customer])).toBe(`Deleted customer ${id.customer!.slice(0, 8)}`);
    expect(await value('select cardinality(bill_ids) as v from public.customer_deletions where customer_id = $1', [id.customer])).toBe(bills);

    // Ritu had two wedding orders: one cancelled, one delivered.
    const ritu = await value<string>(`select id as v from public.parties where mobile = '9812345678'`);
    await call(MANAGER, 'delete_customer', ritu);
    expect(await value(`select count(*)::int as v from public.custom_order_items i join public.custom_orders o on o.id = i.order_id where o.customer_id = $1 and i.person not like 'Pair %'`, [ritu])).toBe(0);
    // Meena ordered online.
    await call(MANAGER, 'delete_customer', await value<string>(`select id as v from public.parties where mobile = '9900011122'`));
    expect(await value(`select count(*)::int as v from public.online_orders where mobile = '9900011122'`)).toBe(0);
  });
});

describe('end of the day', () => {
  it('closes the shift with the refunds and payments counted', async () => {
    const cash = await drawer();
    await as(DEVICE);
    const { rows } = await db.query<Json>('select expected::int, difference::int from public.close_shift($1, $2, $3, $4)', [id.shift, id.priya, '{}', cash - 1_000]);
    expect(rows).toEqual([{ expected: cash, difference: -1_000 }]);
    await as(null);
    expect(await account('cash_difference')).toBe(1_000);
  });
});
