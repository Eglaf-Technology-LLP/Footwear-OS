/**
 * Runs the real Supabase migrations against PGlite (Postgres compiled to WebAssembly) with a small
 * stand-in for Supabase's auth schema and roles, then exercises the rules end to end. Every attack
 * found in the security review is a test here, so it cannot come back.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { computeBill } from '../../src/domain/bill';
import { financialYear } from '../../src/domain/billNumber';
import { FOOTWEAR_SLAB_2025 } from '../../src/domain/gst';

const MIGRATIONS = fileURLToPath(new URL('../../supabase/migrations/', import.meta.url));

const SUPABASE_STUB = `
  create schema auth;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
  $$;
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public, auth to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
  alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
`;

const OWNER_A = '00000000-0000-4000-8000-00000000000a';
const MANAGER_A = '00000000-0000-4000-8000-0000000000aa';
const DEVICE_A = '00000000-0000-4000-8000-0000000000da';
const DEVICE_B = '00000000-0000-4000-8000-0000000000db';
const CA_A = '00000000-0000-4000-8000-0000000000ca';
const OWNER_B = '00000000-0000-4000-8000-00000000000b';

const FY = financialYear(new Date());
let db: PGlite;
const ids: Record<string, string> = {};
let billCounter = 0;

async function as(userId: string | null): Promise<void> {
  await db.exec('reset role');
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [userId ?? '']);
  if (userId) await db.exec('set role authenticated');
}

async function one<T>(sql: string, params: unknown[] = []): Promise<T> {
  const { rows } = await db.query<T>(sql, params);
  if (rows.length !== 1) throw new Error(`Expected one row, got ${rows.length}: ${sql}`);
  return rows[0] as T;
}

async function stockOf(batchId: string): Promise<number> {
  await as(null);
  const r = await one<{ qty: number }>(
    'select coalesce(sum(qty), 0)::int as qty from public.stock_movements where batch_id = $1',
    [batchId],
  );
  return r.qty;
}

interface LineSpec {
  unitPrice: number;
  listPrice?: number;
  qty?: number;
  approvalId?: string;
  salespersonId?: string;
}

interface BillSpec {
  billDiscount?: number;
  approvalId?: string;
  status?: 'paid' | 'credit';
  customerId?: string;
  payments?: { mode: string; amount: number }[] | 'none';
}

/** A bill exactly as the counter would send it, with totals from the shared domain code. */
function makeBill(lines: LineSpec[], spec: BillSpec = {}) {
  billCounter += 1;
  const computed = computeBill(
    lines.map((l, i) => ({
      key: String(i),
      qty: l.qty ?? 1,
      listPrice: l.listPrice ?? 320_000,
      unitPrice: l.unitPrice,
      floorPrice: 260_000,
      landedCost: 180_000,
      taxRule: FOOTWEAR_SLAB_2025,
    })),
    { billDiscount: spec.billDiscount ?? 0, mode: 'inclusive', interState: false, composition: false },
  );
  const payments =
    spec.payments === 'none' ? [] : (spec.payments ?? [{ mode: 'cash', amount: computed.total }]);
  return {
    id: crypto.randomUUID(),
    business_id: ids.bizA,
    device_id: ids.deviceA,
    shift_id: ids.shiftA,
    bill_no: `S1C1/${FY}/${String(billCounter).padStart(6, '0')}`,
    fy: FY,
    billed_at: new Date().toISOString(),
    price_mode: 'inclusive',
    inter_state: false,
    list_total: computed.listTotal,
    line_discount: computed.lineDiscount,
    bill_discount: computed.billDiscount,
    taxable: computed.taxable,
    tax: computed.tax,
    cgst: computed.cgst,
    sgst: computed.sgst,
    igst: computed.igst,
    round_off: computed.roundOff,
    total: computed.total,
    status: spec.status ?? 'paid',
    customer_id: spec.customerId ?? null,
    approval_id: spec.approvalId ?? null,
    created_by: ids.priya,
    lines: computed.lines.map((l, i) => ({
      batch_id: ids.batch1,
      qty: l.qty,
      list_price: l.listPrice,
      unit_price: l.unitPrice,
      bill_discount_share: l.billDiscountShare,
      gst_rate: l.rate,
      taxable: l.taxable,
      tax: l.tax,
      gross: l.gross,
      salesperson_id: lines[i]?.salespersonId ?? ids.priya,
      approval_id: lines[i]?.approvalId ?? null,
    })),
    payments,
  };
}

async function postBill(bill: object): Promise<string> {
  const r = await one<{ id: string }>('select public.post_bill($1::jsonb) as id', [JSON.stringify(bill)]);
  return r.id;
}

/** The counter (device A) asks for an approval. */
async function ask(
  reason: 'over_limit' | 'below_floor' | 'bill_discount' | 'cancel_bill',
  fields: { asked?: number; qty?: number; listTotal?: number; billId?: string; note?: string } = {},
): Promise<string> {
  await as(DEVICE_A);
  const id = crypto.randomUUID();
  await db.query(
    `insert into public.approval_requests
       (id, business_id, location_id, requested_by, approver_role, reason, batch_id, bill_id, qty, list_price, asked_price, note)
     values ($1, $2, $3, $4, 'manager', $5, $6, $7, $8, $9, $10, $11)`,
    [
      id,
      ids.bizA,
      ids.location,
      ids.priya,
      reason,
      reason === 'over_limit' || reason === 'below_floor' ? ids.batch1 : null,
      fields.billId ?? null,
      fields.qty ?? 1,
      fields.listTotal ?? null,
      fields.asked ?? null,
      fields.note ?? null,
    ],
  );
  return id;
}

async function decide(user: string, request: string, decision: string, price: number | null = null) {
  await as(user);
  await db.query('select public.decide_approval($1, $2, $3)', [request, decision, price]);
}

beforeAll(async () => {
  db = new PGlite({ extensions: { pg_trgm } });
  await db.exec(SUPABASE_STUB);
  for (const file of readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()) {
    await db.exec(readFileSync(join(MIGRATIONS, file), 'utf8'));
  }
  await db.query('insert into auth.users (id) values ($1), ($2), ($3), ($4), ($5), ($6)', [
    OWNER_A,
    MANAGER_A,
    DEVICE_A,
    DEVICE_B,
    CA_A,
    OWNER_B,
  ]);
});

afterAll(async () => {
  await db?.close();
});

describe('setup', () => {
  it('lets a signed-in user create a business; the owner gets a 15% counter limit', async () => {
    await as(OWNER_A);
    ids.bizA = (await one<{ id: string }>(
      `select public.create_business('Demo Footwear', 'Demo Footwear LLP', '27', null, 'Owner A') as id`,
    )).id;
    ids.location = (await one<{ id: string }>('select id from public.locations where business_id = $1', [ids.bizA])).id;
    const owner = await one<{ id: string; max_discount_percent: string }>(
      `select id, max_discount_percent from public.staff where business_id = $1 and role = 'owner'`,
      [ids.bizA],
    );
    expect(Number(owner.max_discount_percent)).toBe(15);
    ids.ownerStaff = owner.id;
  });

  it('adds staff, a manager login, two counter devices and their logins', async () => {
    await as(OWNER_A);
    ids.priya = (await one<{ id: string }>(
      `insert into public.staff (business_id, name, role, max_discount_percent)
       values ($1, 'Priya', 'salesperson', 10) returning id`,
      [ids.bizA],
    )).id;
    ids.manager = (await one<{ id: string }>(
      `insert into public.staff (business_id, name, role, max_discount_percent, user_id)
       values ($1, 'Imran', 'manager', 15, $2) returning id`,
      [ids.bizA, MANAGER_A],
    )).id;
    for (const [user, role] of [
      [MANAGER_A, 'manager'],
      [DEVICE_A, 'device'],
      [DEVICE_B, 'device'],
    ] as const) {
      await db.query('insert into public.business_members (business_id, user_id, role) values ($1, $2, $3)', [
        ids.bizA,
        user,
        role,
      ]);
    }
    ids.deviceA = (await one<{ id: string }>(
      `insert into public.devices (business_id, location_id, name, series_prefix, approved, auth_user_id)
       values ($1, $2, 'Counter 1', 'S1C1', true, $3) returning id`,
      [ids.bizA, ids.location, DEVICE_A],
    )).id;
    ids.deviceB = (await one<{ id: string }>(
      `insert into public.devices (business_id, location_id, name, series_prefix, approved, auth_user_id)
       values ($1, $2, 'Counter 2', 'S1C2', true, $3) returning id`,
      [ids.bizA, ids.location, DEVICE_B],
    )).id;
  });

  it('keeps PIN hashes away from everyone but the counter, which can check a PIN offline', async () => {
    await as(OWNER_A);
    await db.query(`select public.set_staff_pin($1, '3333')`, [ids.priya]);
    await db.query(`select public.set_staff_pin($1, '2222')`, [ids.manager]);
    await expect(db.query(`select public.set_staff_pin($1, '3333')`, [ids.manager])).rejects.toThrow(/already uses this PIN/);
    await expect(db.query('select pin_hash from public.staff')).rejects.toThrow(/permission denied/);
    const flag = await one<{ has_pin: boolean }>('select has_pin from public.staff where id = $1', [ids.priya]);
    expect(flag.has_pin).toBe(true);

    await as(DEVICE_A);
    const row = await one<{ pin_salt: string; pin_hash: string }>(
      'select pin_salt, pin_hash from public.counter_staff() where id = $1',
      [ids.priya],
    );
    const check = createHash('sha256').update(`${row.pin_salt}:3333`).digest('hex');
    expect(row.pin_hash).toBe(check);

    await as(MANAGER_A);
    const seen = await db.query('select * from public.counter_staff()');
    expect(seen.rows).toHaveLength(0);
  });

  it('numbers variants and lots per business and puts received pairs into stock', async () => {
    await as(OWNER_A);
    const design = await one<{ id: string }>(
      `insert into public.designs (business_id, design_no, name, category, occasion, search_terms)
       values ($1, 'WM-101', 'Velvet wedding mojdi', 'mojdi', 'wedding', 'mojari jutti') returning id`,
      [ids.bizA],
    );
    const v8 = await one<{ id: string; variant_no: number }>(
      `insert into public.variants (business_id, design_id, size, colour, list_price, mrp)
       values ($1, $2, '8', 'Maroon', 320000, 320000) returning id, variant_no`,
      [ids.bizA, design.id],
    );
    expect(v8.variant_no).toBe(1);
    const purchase = await one<{ id: string; lot_no: number }>(
      `insert into public.purchases (business_id, location_id) values ($1, $2) returning id, lot_no`,
      [ids.bizA, ids.location],
    );
    expect(purchase.lot_no).toBe(1);
    ids.batch1 = (await one<{ id: string }>(
      `insert into public.batches (business_id, variant_id, purchase_id, landed_cost, mrp, floor_price, qty_received)
       values ($1, $2, $3, 180000, 320000, 260000, 50) returning id`,
      [ids.bizA, v8.id, purchase.id],
    )).id;
    expect(await stockOf(ids.batch1)).toBe(50);
  });

  it('lets each counter open only its own shift', async () => {
    await as(DEVICE_A);
    ids.shiftA = crypto.randomUUID();
    await db.query(
      `insert into public.shifts (id, business_id, location_id, device_id, opened_by, opening_float)
       values ($1, $2, $3, $4, $5, 200000)`,
      [ids.shiftA, ids.bizA, ids.location, ids.deviceA, ids.priya],
    );
    await expect(
      db.query(
        `insert into public.shifts (id, business_id, location_id, device_id, opened_by, opening_float)
         values ($1, $2, $3, $4, $5, 0)`,
        [crypto.randomUUID(), ids.bizA, ids.location, ids.deviceB, ids.priya],
      ),
    ).rejects.toThrow(/row-level security/);

    await as(DEVICE_B);
    ids.shiftB = crypto.randomUUID();
    await db.query(
      `insert into public.shifts (id, business_id, location_id, device_id, opened_by, opening_float)
       values ($1, $2, $3, $4, $5, 0)`,
      [ids.shiftB, ids.bizA, ids.location, ids.deviceB, ids.priya],
    );
  });
});

describe('post_bill', () => {
  it('sells an older lot at its own MRP after the catalog price goes up', async () => {
    const setPrice = async (price: number) => {
      await as(OWNER_A);
      await db.query(
        `update public.variants set list_price = $1, mrp = $1 where id = (select variant_id from public.batches where id = $2)`,
        [price, ids.batch1],
      );
    };
    await setPrice(400_000); // the lot's tags still say ₹3,200
    try {
      await as(DEVICE_A);
      await expect(postBill(makeBill([{ unitPrice: 320_000, listPrice: 400_000 }]))).rejects.toThrow(/does not match the catalog/);
      const bill = makeBill([{ unitPrice: 320_000 }]);
      expect(await postBill(bill)).toBe(bill.id); // 20% under the new price, but no approval needed
      const request = await ask('over_limit', { asked: 280_000 });
      const row = await one<{ list_price: number }>('select list_price from public.approval_requests where id = $1', [request]);
      expect(Number(row.list_price)).toBe(320_000);
    } finally {
      await setPrice(320_000);
    }
  });

  it('saves a bill, reduces stock, and ignores a retried sync', async () => {
    const before = await stockOf(ids.batch1!);
    await as(DEVICE_A);
    const bill = makeBill([{ unitPrice: 300_000 }]);
    expect(await postBill(bill)).toBe(bill.id);
    await postBill(bill);
    await as(OWNER_A);
    const n = await one<{ n: number }>('select count(*)::int as n from public.bills where id = $1', [bill.id]);
    expect(n.n).toBe(1);
    expect(await stockOf(ids.batch1!)).toBe(before - 1);
    ids.firstBill = bill.id;
  });

  it('recomputes the money and refuses a bill whose numbers were changed', async () => {
    await as(DEVICE_A);
    const cut = makeBill([{ unitPrice: 300_000 }]);
    await expect(postBill({ ...cut, total: 100, round_off: 0 })).rejects.toThrow(/do not match the server/);

    const gross = makeBill([{ unitPrice: 300_000 }]);
    gross.lines[0]!.gross = 500_000;
    await expect(postBill(gross)).rejects.toThrow(/GST does not match/);

    const zeroGst = makeBill([{ unitPrice: 300_000 }]);
    zeroGst.lines[0]!.gst_rate = 0;
    await expect(postBill(zeroGst)).rejects.toThrow(/GST does not match/);

    // Hiding a 12.5% discount by sending the sale price as the list price
    await expect(postBill(makeBill([{ unitPrice: 280_000, listPrice: 280_000 }]))).rejects.toThrow(
      /list price does not match the catalog/,
    );
  });

  it('gives nobody an exemption at the counter, not even a line in the owner’s name', async () => {
    await as(DEVICE_A);
    await expect(postBill(makeBill([{ unitPrice: 1_000, salespersonId: ids.ownerStaff }]))).rejects.toThrow(
      /needs approval/,
    );
    await expect(postBill(makeBill([{ unitPrice: 330_000, listPrice: 320_000 }]))).rejects.toThrow(/above MRP/);
  });

  it('ties a bill to its own counter, its open shift and the financial year', async () => {
    await as(DEVICE_A);
    await expect(postBill({ ...makeBill([{ unitPrice: 300_000 }]), device_id: ids.deviceB })).rejects.toThrow(
      /another counter/,
    );
    await expect(postBill({ ...makeBill([{ unitPrice: 300_000 }]), shift_id: ids.shiftB })).rejects.toThrow(
      /Open the shift/,
    );
    await expect(
      postBill({ ...makeBill([{ unitPrice: 300_000 }]), bill_no: 'S1C1/2526/000999', fy: '2526' }),
    ).rejects.toThrow(/financial year/);
  });

  it('refuses a payment by credit note until credit notes can be checked', async () => {
    await as(DEVICE_A);
    const bill = makeBill([{ unitPrice: 300_000 }]);
    await expect(postBill({ ...bill, payments: [{ mode: 'credit_note', amount: bill.total }] })).rejects.toThrow(
      /not accepted/,
    );
  });
});

describe('approvals', () => {
  it('never lets a counter decide its own request', async () => {
    const req = await ask('over_limit', { asked: 280_000 });
    await as(DEVICE_A);
    await expect(db.query(`select public.decide_approval($1, 'approved')`, [req])).rejects.toThrow(/not from a counter/);
  });

  it('accepts an over-limit price once a manager approves from their login, once only', async () => {
    const req = await ask('over_limit', { asked: 280_000 });
    await as(DEVICE_A);
    await expect(postBill(makeBill([{ unitPrice: 280_000 }]))).rejects.toThrow(/needs approval/);
    await decide(MANAGER_A, req, 'approved');
    await as(DEVICE_A);
    await postBill(makeBill([{ unitPrice: 280_000, approvalId: req }]));
    await expect(postBill(makeBill([{ unitPrice: 280_000, approvalId: req }]))).rejects.toThrow(/already used/);
  });

  it('holds an approval to the number of pairs it covers', async () => {
    const req = await ask('over_limit', { asked: 280_000, qty: 1 });
    await decide(MANAGER_A, req, 'approved');
    await as(DEVICE_A);
    await expect(postBill(makeBill([{ unitPrice: 280_000, qty: 2, approvalId: req }]))).rejects.toThrow(/covers 1 pair/);
  });

  it('keeps prices below the floor for the owner, who can counter-offer', async () => {
    const req = await ask('below_floor', { asked: 250_000 });
    await as(MANAGER_A);
    await expect(db.query(`select public.decide_approval($1, 'approved')`, [req])).rejects.toThrow(/Only the owner/);
    await decide(OWNER_A, req, 'countered', 255_000);
    await as(DEVICE_A);
    await expect(postBill(makeBill([{ unitPrice: 250_000, approvalId: req }]))).rejects.toThrow(/lower than the approved/);
    await postBill(makeBill([{ unitPrice: 255_000, approvalId: req }]));
  });

  it('does not accept an approved cancellation as a price approval', async () => {
    await as(DEVICE_A);
    const spare = makeBill([{ unitPrice: 300_000 }]);
    await postBill(spare);
    const cancel = await ask('cancel_bill', { billId: spare.id, note: 'customer changed mind' });
    await decide(MANAGER_A, cancel, 'approved');
    await as(DEVICE_A);
    await expect(postBill(makeBill([{ unitPrice: 280_000, approvalId: cancel }]))).rejects.toThrow(/needs approval/);
  });

  it('needs approval for a bill discount above the bill-maker’s limit, used once', async () => {
    await as(DEVICE_A);
    await expect(postBill(makeBill([{ unitPrice: 320_000 }], { billDiscount: 40_000 }))).rejects.toThrow(
      /bill discount needs approval/,
    );
    const req = await ask('bill_discount', { asked: 40_000, listTotal: 320_000 });
    await decide(MANAGER_A, req, 'approved');
    await as(DEVICE_A);
    await postBill(makeBill([{ unitPrice: 320_000 }], { billDiscount: 40_000, approvalId: req }));
    await expect(
      postBill(makeBill([{ unitPrice: 320_000 }], { billDiscount: 40_000, approvalId: req })),
    ).rejects.toThrow(/already used/);
  });

  it('needs the owner when a bill discount takes a pair below its floor', async () => {
    const req = await ask('bill_discount', { asked: 35_000, listTotal: 320_000 });
    await decide(MANAGER_A, req, 'approved');
    await as(DEVICE_A);
    await expect(
      postBill(makeBill([{ unitPrice: 290_000 }], { billDiscount: 35_000, approvalId: req })),
    ).rejects.toThrow(/Only the owner can approve a bill discount/);
  });

  it('lets a manager reject a request above their own limit', async () => {
    const req = await ask('over_limit', { asked: 200_000 });
    await decide(MANAGER_A, req, 'rejected');
  });
});

describe('counters, cash and credit', () => {
  it('stops one counter from closing another counter’s shift', async () => {
    await as(DEVICE_A);
    await expect(
      db.query(`select * from public.close_shift($1, $2, '{}'::jsonb, 0)`, [ids.shiftB, ids.priya]),
    ).rejects.toThrow(/another counter/);
  });

  it('shuts out a counter the owner un-approves', async () => {
    await as(OWNER_A);
    await db.query('update public.devices set approved = false where id = $1', [ids.deviceB]);
    await as(DEVICE_B);
    await expect(
      postBill({ ...makeBill([{ unitPrice: 300_000 }]), device_id: ids.deviceB, shift_id: ids.shiftB }),
    ).rejects.toThrow(/approved counter device/);
  });

  it('caps what a counter can take out of the drawer; larger amounts need a manager login', async () => {
    const out = (amount: number) =>
      db.query(
        `insert into public.cash_movements (business_id, shift_id, kind, amount, reason, staff_id)
         values ($1, $2, 'out', $3, 'test', $4)`,
        [ids.bizA, ids.shiftA, amount, ids.priya],
      );
    await as(DEVICE_A);
    await expect(out(5_000_000)).rejects.toThrow(/row-level security/);
    await out(3_000);
    await as(MANAGER_A);
    await out(500_000);
  });

  it('lets a counter add walk-in customers but not give them credit', async () => {
    await as(DEVICE_A);
    await expect(
      db.query(
        `insert into public.parties (business_id, kind, name, credit_limit) values ($1, 'customer', 'Rich', 1000000)`,
        [ids.bizA],
      ),
    ).rejects.toThrow(/row-level security/);
    ids.customer = (await one<{ id: string }>(
      `insert into public.parties (business_id, kind, name, mobile) values ($1, 'customer', 'Walk-in', '9876543210') returning id`,
      [ids.bizA],
    )).id;
    await expect(
      postBill(makeBill([{ unitPrice: 300_000 }], { status: 'credit', customerId: ids.customer, payments: 'none' })),
    ).rejects.toThrow(/Credit limit exceeded/);

    await as(OWNER_A);
    await db.query('update public.parties set credit_limit = 500000 where id = $1', [ids.customer]);
    await as(DEVICE_A);
    await postBill(makeBill([{ unitPrice: 300_000 }], { status: 'credit', customerId: ids.customer, payments: 'none' }));
  });
});

describe('roles and isolation', () => {
  it('lets the owner rename the business but not change its plan', async () => {
    await as(OWNER_A);
    await db.query(`update public.businesses set name = 'Demo Footwear & Sons' where id = $1`, [ids.bizA]);
    await expect(db.query(`update public.businesses set plan = 'chain' where id = $1`, [ids.bizA])).rejects.toThrow(
      /permission denied/,
    );
  });

  it('lets the CA read the books but not bill, cancel, open a shift or see PINs', async () => {
    await as(OWNER_A);
    await db.query(`insert into public.business_members (business_id, user_id, role) values ($1, $2, 'ca')`, [
      ids.bizA,
      CA_A,
    ]);
    await as(CA_A);
    const seen = await one<{ n: number }>('select count(*)::int as n from public.bills where business_id = $1', [ids.bizA]);
    expect(seen.n).toBeGreaterThan(0);
    await expect(postBill(makeBill([{ unitPrice: 300_000 }]))).rejects.toThrow(/approved counter device/);
    await expect(db.query(`select public.cancel_bill($1, 'not mine')`, [ids.firstBill])).rejects.toThrow(
      /owner or a manager/,
    );
    await expect(
      db.query(
        `insert into public.shifts (id, business_id, location_id, device_id, opened_by, opening_float)
         values ($1, $2, $3, $4, $5, 0)`,
        [crypto.randomUUID(), ids.bizA, ids.location, ids.deviceA, ids.priya],
      ),
    ).rejects.toThrow(/row-level security/);
    await expect(db.query('select pin_hash from public.staff')).rejects.toThrow(/permission denied/);
  });

  it('keeps another business completely out', async () => {
    await as(OWNER_B);
    await one(`select public.create_business('Other Shop', 'Other Shop', '24') as id`);
    expect((await one<{ n: number }>('select count(*)::int as n from public.bills')).n).toBe(0);
    expect((await one<{ n: number }>('select count(*)::int as n from public.designs')).n).toBe(0);
    await expect(
      db.query(`insert into public.designs (business_id, design_no, name, category) values ($1, 'X', 'X', 'mojdi')`, [
        ids.bizA,
      ]),
    ).rejects.toThrow();
    await expect(postBill(makeBill([{ unitPrice: 300_000 }]))).rejects.toThrow(/approved counter device/);
  });
});

describe('cancelling and immutability', () => {
  it('cancels only through an owner or manager login; a counter has to ask', async () => {
    const before = await stockOf(ids.batch1!);
    await as(DEVICE_A);
    await expect(db.query(`select public.cancel_bill($1, 'wrong size')`, [ids.firstBill])).rejects.toThrow(
      /owner or a manager/,
    );
    const req = await ask('cancel_bill', { billId: ids.firstBill!, note: 'wrong size billed' });
    await decide(MANAGER_A, req, 'approved');
    expect(await stockOf(ids.batch1!)).toBe(before + 1);

    await as(OWNER_A);
    const bill = await one<{ status: string; cancelled_by: string }>(
      'select status, cancelled_by from public.bills where id = $1',
      [ids.firstBill],
    );
    expect(bill).toEqual({ status: 'cancelled', cancelled_by: ids.manager });
    await expect(db.query(`select public.cancel_bill($1, 'again')`, [ids.firstBill])).rejects.toThrow(/already cancelled/);
    const audit = await one<{ n: number }>(
      `select count(*)::int as n from public.audit_events where table_name = 'bills' and record_id = $1 and action = 'update'`,
      [ids.firstBill],
    );
    expect(audit.n).toBe(1);
  });

  it('does not let anyone edit or delete bills, payments, stock or the audit log', async () => {
    await as(OWNER_A);
    await expect(db.query('delete from public.bills where id = $1', [ids.firstBill])).rejects.toThrow();
    await expect(db.query('update public.bills set total = 1 where id = $1', [ids.firstBill])).rejects.toThrow();
    await expect(db.query('truncate public.audit_events')).rejects.toThrow();

    await as(null); // even the database superuser hits the triggers
    await expect(db.query(`update public.bills set created_by = $1 where id <> $2`, [ids.ownerStaff, ids.firstBill])).rejects.toThrow(
      /only be cancelled|cannot be edited/,
    );
    await expect(db.query('update public.payments set amount = 1')).rejects.toThrow(/cannot be changed/);
    await expect(db.query('delete from public.stock_movements')).rejects.toThrow(/cannot be changed/);
    await expect(db.query('truncate public.audit_events')).rejects.toThrow(/cannot be changed/);
  });

  it('closes a shift with a note-by-note count and works out the difference', async () => {
    await as(null);
    const expected = await one<{ amount: number }>(
      `select (200000
         + coalesce((select sum(p.amount) from public.payments p join public.bills b on b.id = p.bill_id
                     where p.shift_id = $1 and p.mode = 'cash' and b.status <> 'cancelled'), 0)
         + coalesce((select sum(amount) from public.cash_movements where shift_id = $1 and kind = 'in'), 0)
         - coalesce((select sum(amount) from public.cash_movements where shift_id = $1 and kind = 'out'), 0))::bigint as amount`,
      [ids.shiftA],
    );
    await as(DEVICE_A);
    const result = await one<{ expected: number; counted: number; difference: number }>(
      `select * from public.close_shift($1, $2, $3::jsonb, 1000)`,
      [ids.shiftA, ids.priya, JSON.stringify({ '50000': 9, '20000': 2, '5000': 1 })],
    );
    expect(Number(result.expected)).toBe(Number(expected.amount));
    expect(Number(result.counted)).toBe(496_000);
    expect(Number(result.difference)).toBe(496_000 - Number(expected.amount));
  });
});
