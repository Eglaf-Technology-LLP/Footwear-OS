/** The tables of the newer modules: who may read and write them, and what they refuse. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { ACCOUNTS } from '../../src/domain/ledger';
import { openDatabase } from './database';

const user = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const OWNER = user(1);
const MANAGER = user(2);
const DEVICE = user(3);
const CA = user(4);
const PRIYA = user(5);
const STRANGER = user(6);
const OLD_DEVICE = user(7);

let db: PGlite;
const id: Record<string, string> = {};
const uuid = () => crypto.randomUUID();

/** null is the server itself, which the write functions will run as. */
async function as(userId: string | null): Promise<void> {
  await db.exec('reset role');
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [userId ?? '']);
  if (userId) await db.exec('set role authenticated');
}

async function insert(table: string, row: Record<string, unknown>): Promise<string> {
  const full: Record<string, unknown> = { business_id: id.biz, ...row };
  const keys = Object.keys(full);
  await db.query(`insert into public.${table} (${keys.join(', ')}) values (${keys.map((_, i) => `$${i + 1}`).join(', ')})`, Object.values(full));
  return full.id as string;
}

/** Everything in one transaction, as a server function would do it. */
async function together(work: () => Promise<void>): Promise<void> {
  await db.exec('begin');
  try {
    await work();
    await db.exec('commit');
  } catch (e) {
    await db.exec('rollback');
    throw e;
  }
}

async function value<T = number>(sql: string, params: unknown[] = []): Promise<T> {
  const { rows } = await db.query<{ v: T }>(sql, params);
  return rows[0]!.v;
}
const stock = (batch: string, location: string) =>
  value('select coalesce(sum(qty), 0)::int as v from public.stock_movements where batch_id = $1 and location_id = $2', [batch, location]);
const count = (table: string) => value(`select count(*)::int as v from public.${table}`);

let billNo = 0;
/** A bill of two pairs at ₹1,000 + 5%, saved as the server. */
async function bill(extra: Record<string, unknown> = {}): Promise<{ bill: string; line: string }> {
  billNo += 1;
  const b = uuid();
  const line = uuid();
  await insert('bills', {
    id: b, firm_id: id.firm, location_id: id.store, device_id: id.device, shift_id: id.shift, bill_no: `S1C1/2627/${String(billNo).padStart(6, '0')}`,
    fy: '2627', billed_at: new Date().toISOString(), doc_type: 'tax_invoice', price_mode: 'inclusive', list_total: 210_000, line_discount: 0,
    bill_discount: 0, taxable: 200_000, tax: 10_000, cgst: 5_000, sgst: 5_000, igst: 0, round_off: 0, total: 210_000, created_by: id.priya, ...extra,
  });
  await insert('bill_lines', {
    id: line, bill_id: b, line_no: 1, batch_id: id.batch, qty: 2, mrp: 150_000, list_price: 105_000, unit_price: 105_000, gst_rate: 5,
    taxable: 200_000, tax: 10_000, gross: 210_000, landed_cost: 60_000, salesperson_id: id.priya,
  });
  return { bill: b, line };
}

let returnNo = 0;
async function returnPair(b: { bill: string; line: string }, x: { qty?: number; damaged?: boolean; total?: number; settle?: string } = {}): Promise<string> {
  returnNo += 1;
  const r = uuid();
  const qty = x.qty ?? 1;
  await together(async () => {
    await insert('sales_returns', {
      id: r, location_id: id.store, shift_id: id.shift, return_no: `RS1C1/2627/${String(returnNo).padStart(5, '0')}`, fy: '2627', bill_id: b.bill,
      taxable: 100_000 * qty, tax: 5_000 * qty, total: x.total ?? 105_000 * qty, reason: 'too small', settle: x.settle ?? 'credit_note', created_by: id.priya,
    });
    await insert('sales_return_lines', {
      return_id: r, bill_line_id: b.line, qty, taxable: 100_000 * qty, tax: 5_000 * qty, gross: 105_000 * qty, damaged: x.damaged ?? false,
    });
  });
  return r;
}

beforeAll(async () => {
  db = await openDatabase();
  for (const u of [OWNER, MANAGER, DEVICE, CA, PRIYA, STRANGER, OLD_DEVICE]) await db.query('insert into auth.users (id) values ($1)', [u]);
  await as(STRANGER);
  await db.query(`select public.create_business('Other shop', 'Other', '27')`);
  await as(OWNER);
  id.biz = await value<string>(`select public.create_business('Demo', 'Demo LLP', '27') as v`);
  await as(null);
  id.firm = await value<string>('select id as v from public.firms where business_id = $1', [id.biz]);
  id.store = await value<string>('select id as v from public.locations where business_id = $1', [id.biz]);
  id.owner = await value<string>('select id as v from public.staff where business_id = $1', [id.biz]);
  id.godown = await insert('locations', { id: uuid(), firm_id: id.firm, name: 'Godown', kind: 'godown', code: 'G1' });
  id.manager = await insert('staff', { id: uuid(), name: 'Imran', role: 'manager', user_id: MANAGER });
  // Priya sells at the counter and has her own login only to see her own pay.
  id.priya = await insert('staff', { id: uuid(), name: 'Priya', role: 'salesperson', user_id: PRIYA });
  for (const [u, role] of [[MANAGER, 'manager'], [DEVICE, 'device'], [OLD_DEVICE, 'device'], [CA, 'ca']]) await insert('business_members', { user_id: u, role });
  id.device = await insert('devices', { id: uuid(), location_id: id.store, name: 'Counter', series_prefix: 'S1C1', approved: true, auth_user_id: DEVICE });
  await insert('devices', { id: uuid(), location_id: id.store, name: 'Lost phone', series_prefix: 'S1C2', approved: false, auth_user_id: OLD_DEVICE });
  id.shift = await insert('shifts', { id: uuid(), location_id: id.store, device_id: id.device, opened_by: id.priya, opening_float: 0 });
  for (const kind of ['customer', 'vendor', 'karigar', 'retailer', 'broker']) id[kind] = await insert('parties', { id: uuid(), kind, name: kind });
  await db.query(`update public.parties set mobile = '9876543210' where id = $1`, [id.customer]);
  id.design = await insert('designs', { id: uuid(), design_no: 'J1', name: 'Jutti', category: 'juti' });
  id.variant = await insert('variants', { id: uuid(), design_id: id.design, size: '7', list_price: 105_000, mrp: 150_000 });
  id.lot = await insert('purchases', { id: uuid(), location_id: id.store, vendor_id: id.vendor });
  id.batch = await insert('batches', { id: uuid(), variant_id: id.variant, purchase_id: id.lot, landed_cost: 60_000, mrp: 150_000, floor_price: 90_000, qty_received: 40 });
});
afterAll(() => db?.close());

describe('who may do what', () => {
  it('protects every table, and lets clients write only the ones meant for it', async () => {
    await as(null);
    const open = await db.query(`select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity`);
    expect(open.rows).toEqual([]);
    const { rows } = await db.query<{ t: string }>(
      `select c.relname as t from pg_class c
       where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
         and has_any_column_privilege('authenticated', c.oid, 'insert, update')
         and exists (select 1 from pg_policy p where p.polrelid = c.oid and p.polcmd <> 'r')
       order by 1`,
    );
    expect(rows.map((r) => r.t)).toEqual([
      'approval_requests', 'attendance_corrections', 'attendance_punches', 'bank_statement_lines', 'batches', 'business_members', 'businesses',
      'campaign_customers', 'campaigns', 'cash_movements', 'customer_consents', 'designs', 'devices', 'dispatches', 'firms', 'locations',
      'materials', 'module_settings', 'offers', 'parties', 'purchases', 'reorder_minimums', 'shifts', 'staff', 'staff_pay_terms', 'staff_targets', 'variants',
    ]);
  });

  it('refuses a direct write of stock and money papers, even by the owner', async () => {
    await as(OWNER);
    for (const table of ['vouchers', 'sales_returns', 'credit_notes', 'transfers', 'transfer_lots', 'stock_counts', 'debit_notes', 'sales_orders', 'custom_orders', 'online_orders', 'material_moves', 'salary_runs', 'price_list_rates']) {
      await expect(db.query(`insert into public.${table} (business_id) values ($1)`, [id.biz]), table).rejects.toThrow(/permission denied/);
    }
  });

  it('shows a visitor nothing', async () => {
    await as(null);
    await db.exec('set role anon');
    await expect(db.query('select * from public.online_orders')).rejects.toThrow(/permission denied/);
    await expect(db.query('select * from public.credit_note_balances')).rejects.toThrow(/permission denied/);
  });
});

describe('accounts', () => {
  const voucher = (lines: Record<string, unknown>[]) =>
    together(async () => {
      const v = await insert('vouchers', { id: uuid(), kind: 'expense', note: 'Rent', staff_id: id.owner });
      for (const l of lines) await insert('voucher_lines', { voucher_id: v, ...l });
    });

  it('knows exactly the accounts of the app', async () => {
    await as(null);
    const rule = await value<string>(`select pg_get_constraintdef(oid) as v from pg_constraint where conname = 'voucher_lines_account_check'`);
    expect([...rule.matchAll(/'(\w+)'/g)].map((m) => m[1]).sort()).toEqual(Object.keys(ACCOUNTS).sort());
  });

  it('saves only balanced entries, with a name where money is owed', async () => {
    await as(null);
    await voucher([{ account: 'rent', amount: 50_000 }, { account: 'cash', amount: -50_000 }]);
    await expect(voucher([{ account: 'rent', amount: 50_000 }, { account: 'cash', amount: -40_000 }])).rejects.toThrow(/must be equal/);
    await expect(voucher([])).rejects.toThrow(/must be equal/);
    await expect(voucher([{ account: 'creditors', amount: 5 }, { account: 'cash', amount: -5 }])).rejects.toThrow(/check constraint/);
    await expect(db.query('update public.voucher_lines set amount = 1')).rejects.toThrow(/cannot be changed/);
  });

  it('is for the office: the CA reads it, the counter and other shops do not', async () => {
    await as(CA);
    expect(await count('vouchers')).toBe(1);
    for (const u of [DEVICE, STRANGER, PRIYA]) {
      await as(u);
      expect(await count('vouchers')).toBe(0);
    }
  });
});

describe('returns and credit notes', () => {
  it('brings good pairs back to stock, never more than were sold, and blocks cancelling', async () => {
    await as(null);
    const b = await bill();
    const before = await stock(id.batch!, id.store!);
    await returnPair(b);
    expect(await stock(id.batch!, id.store!)).toBe(before + 1);
    await expect(returnPair(b, { qty: 2 })).rejects.toThrow(/more than|More/);
    await expect(returnPair(b, { total: 50_000 })).rejects.toThrow(/does not match its lines/);
    await returnPair(b, { damaged: true });
    expect(await stock(id.batch!, id.store!)).toBe(before + 1);
    await as(OWNER);
    await expect(db.query(`select public.cancel_bill($1, 'mistake')`, [b.bill])).rejects.toThrow(/already returned/);
  });

  it('spends a credit note once, and gives it back when that bill is cancelled', async () => {
    await as(null);
    const ret = await returnPair(await bill());
    const note = { return_id: ret, amount: 105_000, expires_at: new Date(Date.now() + 86_400_000).toISOString() };
    await expect(insert('credit_notes', { ...note, id: uuid(), amount: 999_999 })).rejects.toThrow(/amount of a return/);
    const n = await insert('credit_notes', { ...note, id: uuid() });
    const paid = await bill();
    await insert('credit_note_uses', { credit_note_id: n, bill_id: paid.bill, amount: 100_000 });
    await expect(insert('credit_note_uses', { credit_note_id: n, bill_id: (await bill()).bill, amount: 6_000 })).rejects.toThrow(/only 5000 left/);
    const left = () => value('select balance::int as v from public.credit_note_balances where id = $1', [n]);
    await as(DEVICE);
    expect(await left()).toBe(5_000);
    await as(OWNER);
    await db.query(`select public.cancel_bill($1, 'mistake')`, [paid.bill]);
    expect(await left()).toBe(105_000);
  });
});

describe('stock', () => {
  it('a count corrects the stock by exactly its difference', async () => {
    await as(null);
    const before = await stock(id.batch!, id.store!);
    const save = (taken: number) =>
      together(async () => {
        const c = await insert('stock_counts', { id: uuid(), location_id: id.store, counted_by: [id.priya], approved_by: id.manager });
        await insert('stock_count_lines', { count_id: c, variant_id: id.variant, expected: before, counted: before - 2, value: -120_000, reason: 'not_found' });
        if (taken) await insert('stock_count_lots', { count_id: c, variant_id: id.variant, batch_id: id.batch, qty: -taken });
      });
    await expect(save(1)).rejects.toThrow(/do not add up/);
    await expect(save(0)).rejects.toThrow(/do not add up/);
    await save(2);
    expect(await stock(id.batch!, id.store!)).toBe(before - 2);
  });

  it('a transfer keeps every pair in one place or on the way', async () => {
    await as(null);
    const store = await stock(id.batch!, id.store!);
    const t = await insert('transfers', { id: uuid(), from_location: id.store, to_location: id.godown, requested_by: id.priya });
    await insert('transfer_lines', { transfer_id: t, variant_id: id.variant, qty: 3 });
    const lot = (step: string, qty: number, place: string | null = null) =>
      insert('transfer_lots', { transfer_id: t, step, batch_id: id.batch, qty, location_id: place, staff_id: id.manager, reason: 'lost on the road' });
    await expect(lot('sent', 1, id.store)).rejects.toThrow(/not sent yet/);
    await db.query('update public.transfers set dispatched_at = now(), dispatched_by = $2 where id = $1', [t, id.manager]);
    await expect(lot('sent', 4, id.store)).rejects.toThrow(/asked for/);
    await lot('sent', 3, id.store);
    await lot('received', 2, id.godown);
    await expect(lot('received', 2, id.godown)).rejects.toThrow(/Only 1 pair/);
    await expect(lot('written_off', 1)).rejects.toThrow(/reported short/);
    const way = () => value('select coalesce(sum(qty), 0)::int as v from public.stock_on_the_way where transfer_id = $1', [t]);
    expect([await stock(id.batch!, id.store!), await stock(id.batch!, id.godown!), await way()]).toEqual([store - 3, 2, 1]);
    await db.query(`update public.transfers set shortage_reason = 'missing', shortage_by = $2, shortage_at = now() where id = $1`, [t, id.manager]);
    await lot('written_off', 1);
    expect([await stock(id.batch!, id.store!), await stock(id.batch!, id.godown!), await way()]).toEqual([store - 3, 2, 0]);
    await as(DEVICE);
    expect(await count('transfers')).toBe(1);
  });

  it('sends back to a vendor only pairs of their own lot', async () => {
    await as(null);
    const before = await stock(id.batch!, id.store!);
    const note = (vendor: string) =>
      insert('debit_notes', { id: uuid(), vendor_id: vendor, purchase_id: id.lot, location_id: id.store, staff_id: id.manager, goods: 60_000, gst: 0, total: 60_000, lost: 0, reason: 'torn' });
    const good = await note(id.vendor!);
    await insert('debit_note_lines', { note_id: good, batch_id: id.batch, qty: 1 });
    expect(await stock(id.batch!, id.store!)).toBe(before - 1);
    await expect(insert('debit_note_lines', { note_id: await note(id.karigar!), batch_id: id.batch, qty: 1 })).rejects.toThrow(/this vendor/);
    await expect(insert('debit_note_lines', { note_id: await note(id.vendor!), batch_id: id.batch, qty: 40 })).rejects.toThrow(/than were received/);
  });
});

describe('orders', () => {
  it('numbers wholesale orders, needs a retailer, and ties the dispatch to its own invoice', async () => {
    await as(null);
    const order = (party: string) => insert('sales_orders', { id: uuid(), party_id: party, created_by: id.manager, broker_id: id.broker, broker_bps: 200 });
    await expect(order(id.customer!)).rejects.toThrow(/must be a retailer/);
    const first = await order(id.retailer!);
    const second = await order(id.retailer!);
    expect(await value('select max(no) - min(no) as v from public.sales_orders')).toBe(1);
    const inv = await bill({ channel: 'wholesale', sales_order_id: first });
    const send = (o: string) => insert('dispatches', { id: uuid(), order_id: o, bill_id: inv.bill, location_id: id.store, staff_id: id.manager });
    await expect(send(second)).rejects.toThrow(/not for this order/);
    const d = await send(first);
    await expect(db.query('update public.sales_orders set broker_bps = 0 where id = $1', [first])).rejects.toThrow(/cannot be changed/);

    await as(MANAGER);
    await db.query(`update public.dispatches set lr_no = 'LR 9' where id = $1`, [d]);
    await expect(db.query('update public.dispatches set freight = 5')).rejects.toThrow(/permission denied/);
    await as(DEVICE);
    expect(await count('sales_orders')).toBe(0);
  });

  it('bills a wedding order once, and a manager can allow its price only within their limit', async () => {
    await as(null);
    const o = await insert('custom_orders', { id: uuid(), customer_id: id.customer, booked_by: id.priya, occasion: 'Wedding', function_on: '2027-02-10', ready_by: '2027-02-05' });
    const item = { order_id: o, item_no: 1, person: 'Papa', design_id: id.design, list_price: 300_000, price: 250_000, floor_price: 240_000 };
    await expect(insert('custom_order_items', { ...item, id: uuid() })).rejects.toThrow(/check constraint/);
    await insert('custom_order_items', { ...item, id: uuid(), foot_mm: 265 });
    const made = await bill({ channel: 'order', custom_order_id: o });
    await expect(bill({ channel: 'order', custom_order_id: o })).rejects.toThrow(/bills_one_per_custom_order/);
    await expect(bill({ channel: 'order' })).rejects.toThrow(/bills_channel_order_check/);
    await expect(db.query(`update public.bills set status = 'cancelled', custom_order_id = null, cancel_reason = 'x', cancelled_by = $2, cancelled_at = now() where id = $1`, [made.bill, id.owner])).rejects.toThrow(/cannot be edited/);

    await as(DEVICE);
    const ask = uuid();
    await insert('approval_requests', { id: ask, location_id: id.store, requested_by: id.priya, approver_role: 'owner', reason: 'order_price', custom_order_id: o, asked_price: 50_000, list_price: 1 });
    expect(await value('select list_price::int as v from public.approval_requests where id = $1', [ask])).toBe(300_000);
    await as(MANAGER);
    await expect(db.query(`select public.decide_approval($1, 'approved')`, [ask])).rejects.toThrow(/above your own limit/);
    await as(OWNER);
    await db.query(`select public.decide_approval($1, 'approved')`, [ask]);
    await as(null);
    expect(await value('select approval_id as v from public.custom_orders where id = $1', [o])).toBe(ask);
  });

  it('keeps aside pairs only for accepted online orders', async () => {
    await as(null);
    const row = { no: 'WABC234', name: 'Asha', mobile: '9876500000', method: 'store', total: 105_000 };
    const o = await insert('online_orders', { ...row, id: uuid() });
    await expect(db.query(`update public.online_orders set status = 'accepted' where id = $1`, [o])).rejects.toThrow(/check constraint/);
    await db.query(`update public.online_orders set status = 'accepted', hold_location = $2, hold_until = now() + interval '1 day' where id = $1`, [o, id.store]);
    await expect(db.query('update public.online_orders set mobile = null where id = $1', [o])).rejects.toThrow(/check constraint/);
    await as(DEVICE);
    expect(await count('online_orders')).toBe(1);
    await as(OLD_DEVICE); // a device that is no longer approved
    expect(await count('online_orders')).toBe(0);
  });
});

describe('karigar', () => {
  it('takes no more pairs than were given and no more material than there is', async () => {
    await as(MANAGER);
    const leather = await insert('materials', { id: uuid(), name: 'Leather', unit: 'sq ft' });
    await as(null);
    const job = await insert('karigar_jobs', { id: uuid(), karigar_id: id.karigar, created_by: id.manager, due_on: '2027-01-10' });
    const line = await insert('karigar_job_lines', { id: uuid(), job_id: job, design_id: id.design, size: '7', qty: 5, rate: 20_000 });
    const move = (qty: number, val: number, j: string | null = null) =>
      insert('material_moves', { id: uuid(), material_id: leather, job_id: j, kind: 'issue', qty, value: val, staff_id: id.manager });
    await move(10_000, 100_000);
    await expect(move(-11_000, -110_000)).rejects.toThrow(/not that much/);
    await expect(move(-10_000, -90_000)).rejects.toThrow(/not that much/); // no value may be left on nothing
    await move(-4_000, -40_000);
    await move(4_000, 40_000, job);
    const receive = async (good: number, rejected: number) => {
      const r = await insert('karigar_receipts', { id: uuid(), job_id: job, staff_id: id.manager, wages: good * 20_000 });
      await insert('karigar_receipt_lines', { receipt_id: r, job_line_id: line, good, rejected });
    };
    await receive(3, 1);
    await expect(receive(2, 0)).rejects.toThrow(/than were given/);
  });
});

describe('customers', () => {
  it('sends messages only to people who said yes, and once', async () => {
    await as(MANAGER);
    const c = await insert('campaigns', { id: uuid(), name: 'Diwali', message: 'New mojdi have come', created_by: id.priya });
    expect(await value('select created_by as v from public.campaigns where id = $1', [c])).toBe(id.manager); // not whoever was named
    const add = () => insert('campaign_customers', { campaign_id: c, customer_id: id.customer });
    const say = async (given: boolean) => {
      await as(DEVICE);
      await insert('customer_consents', { customer_id: id.customer, given, staff_id: id.priya });
      await as(MANAGER);
    };
    const send = () => db.query('update public.campaign_customers set sent_at = now() where campaign_id = $1', [c]);
    await expect(add()).rejects.toThrow(/not said yes/);
    await say(true);
    await add();
    await say(false);
    await expect(send()).rejects.toThrow(/not said yes/);
    await say(true);
    await send();
    expect(await value('select sent_by as v from public.campaign_customers where campaign_id = $1', [c])).toBe(id.manager);
    await expect(send()).rejects.toThrow(/cannot be changed/);
  });

  it('a deleted customer keeps no personal details', async () => {
    await as(MANAGER);
    const x = await insert('parties', { id: uuid(), kind: 'customer', name: 'Ravi', mobile: '9876511111', birthday: '1990-01-01' });
    await expect(db.query('update public.parties set erased_at = now() where id = $1', [x])).rejects.toThrow(/parties_erased_check/);
    await db.query(`update public.parties set name = 'Deleted', mobile = null, birthday = null, erased_at = now() where id = $1`, [x]);
  });
});

describe('staff', () => {
  const run = (extra: Record<string, unknown> = {}) =>
    insert('salary_runs', {
      id: uuid(), staff_id: id.priya, month: '2026-11-01', paid_by: id.owner, monthly: 1_500_000, attendance: '{}', cut: 50_000, incentive: 10_000,
      bonus: 0, earned: 1_460_000, advance_cut: 60_000, net: 1_400_000, paid_from: 'upi', sales: 0, pairs: 0, ...extra,
    });

  it('shows pay to the owner and to the person, and to nobody else', async () => {
    await as(OWNER);
    await insert('staff_pay_terms', { id: uuid(), staff_id: id.priya, monthly: 1_500_000, from_month: '2026-10-01', set_by: id.owner });
    await insert('staff_pay_terms', { id: uuid(), staff_id: id.manager, monthly: 2_500_000, from_month: '2026-10-01', set_by: id.owner });
    expect(await count('staff_pay_terms')).toBe(2);
    await as(PRIYA);
    expect(await count('staff_pay_terms')).toBe(1);
    await as(MANAGER);
    expect(await count('staff_pay_terms')).toBe(1); // only their own
    await expect(insert('staff_pay_terms', { id: uuid(), staff_id: id.manager, monthly: 9_900_000, from_month: '2026-12-01', set_by: id.owner })).rejects.toThrow(/row-level security/);
    for (const u of [DEVICE, CA, STRANGER]) {
      await as(u);
      expect(await count('staff_pay_terms')).toBe(0);
    }
  });

  it('pays a month once, checks the sum, and closes that month', async () => {
    await as(null);
    await expect(run({ net: 1_460_000 })).rejects.toThrow(/check constraint/);
    const r = await run();
    await expect(run()).rejects.toThrow(/salary_runs_once/);
    await expect(db.query('update public.salary_runs set net = 0 where id = $1', [r])).rejects.toThrow(/cannot be changed/);
    const correct = () => insert('attendance_corrections', { id: uuid(), staff_id: id.priya, day: '2026-11-30', status: 'present', reason: 'forgot', corrected_by: id.owner });
    await as(OWNER);
    await expect(correct()).rejects.toThrow(/already paid/);
    await as(null);
    await db.query(`update public.salary_runs set reversed_at = now(), reversed_by = $2, reverse_reason = 'wrong days' where id = $1`, [r, id.owner]);
    await as(OWNER);
    await correct();
    await as(null);
    await run();
  });

  it('records a punch for the person at the counter, and no manager corrects their own day', async () => {
    const day = await value<string>('select public.ist_day(now())::text as v');
    const punch = (kind: string, staff: string) => insert('attendance_punches', { id: uuid(), staff_id: staff, day, kind });
    await as(DEVICE);
    await expect(punch('out', id.priya!)).rejects.toThrow(/Check in first/);
    await punch('in', id.priya!);
    await expect(punch('in', id.priya!)).rejects.toThrow(/unique/);
    const past = { id: uuid(), staff_id: id.priya, kind: 'in' };
    await expect(insert('attendance_punches', { ...past, day: '2026-01-05', at: '2026-01-05T06:00:00Z' })).rejects.toThrow(/last 7 days/);
    await as(MANAGER);
    const old = new Date(Date.now() - 3 * 86_400_000).toISOString();
    await expect(insert('attendance_punches', { ...past, day: old.slice(0, 10), at: old })).rejects.toThrow(/check constraint/);
    await punch('in', id.priya!); // a login can only punch for itself
    await as(null);
    expect(await value('select count(*)::int as v from public.attendance_punches where staff_id = $1', [id.manager])).toBe(1);
    await as(MANAGER);
    const correct = (staff: string) => insert('attendance_corrections', { id: uuid(), staff_id: staff, day, status: 'half', reason: 'left early', corrected_by: id.manager });
    await correct(id.priya!);
    await expect(correct(id.manager!)).rejects.toThrow(/row-level security/);
  });
});

describe('settings and offers', () => {
  it('leaves pay rules and offers to the owner; a manager may change the catalog and reorder settings', async () => {
    await as(MANAGER);
    const set = (module: string) => insert('module_settings', { module, value: '{}', updated_by: id.manager });
    await set('reorder');
    await expect(set('team')).rejects.toThrow(/row-level security/);
    const offer = { name: 'Diwali 10%', kind: 'percent', percent: 10, starts_on: '2026-12-01', ends_on: '2026-12-31', created_by: id.owner };
    await expect(insert('offers', offer)).rejects.toThrow(/row-level security/);
    await as(OWNER);
    await set('team');
    await insert('offers', offer);
    await expect(insert('offers', { ...offer, percent: 0 })).rejects.toThrow(/check constraint/);
    await as(DEVICE);
    expect(await count('offers')).toBe(1);
  });
});
