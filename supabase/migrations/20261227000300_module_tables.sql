-- Footwear OS: tables for returns, accounts, offers, stock count, transfers, reorder, wholesale,
-- wedding orders, karigar, vendor returns, customers, online orders and staff.
--
-- The same rules as the core schema, plus:
--   * A row that moves stock writes its own stock movement by trigger, as batches do, so a saved
--     document and the stock cannot disagree.
--   * What is still open (a credit note's balance, pairs on the way, material with a karigar) is
--     worked out from the rows and never stored. Triggers lock the parent row and refuse too much.
--   * Tables that move stock or money are read-only for every login. They are written by server
--     functions, which save a whole document or nothing. Until those exist nothing can write them.
--   * Pay is visible to the owner and to the person it belongs to, from their own login. A counter
--     device never sees it, because a PIN does not prove who is reading.

-- ---------------------------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------------------------

-- Businesses where the caller has one of these roles. A counter device counts only while approved.
create or replace function public.my_businesses_as(p_roles text[])
returns setof uuid
language sql stable security definer set search_path = public
as $$
  select m.business_id from public.business_members m
  where m.user_id = auth.uid() and m.role = any (p_roles)
    and (m.role <> 'device'
         or exists (select 1 from public.devices d
                    where d.auth_user_id = m.user_id and d.business_id = m.business_id and d.approved));
$$;

-- The caller's own staff rows.
create or replace function public.my_staff_ids()
returns setof uuid
language sql stable security definer set search_path = public
as $$
  select s.id from public.staff s where s.user_id = auth.uid() and s.active;
$$;

-- Day in India (UTC+5:30, no daylight saving).
create or replace function public.ist_day(p_at timestamptz)
returns date
language sql immutable
as $$
  select ((p_at at time zone 'UTC') + interval '5 hours 30 minutes')::date;
$$;

-- fill_actor('column'): who did it. A person's login is always recorded as that person; a counter
-- device names the staff member whose PIN is active.
create or replace function public.fill_actor()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_column text := tg_argv[0];
  v_staff uuid;
begin
  if auth.uid() is null then
    return new; -- the server itself
  end if;
  if coalesce(public.member_role(new.business_id), '') = 'device' then
    select s.id into v_staff from public.staff s
    where s.id = (to_jsonb(new) ->> v_column)::uuid and s.business_id = new.business_id and s.active;
  else
    select s.id into v_staff from public.staff s
    where s.user_id = auth.uid() and s.business_id = new.business_id and s.active;
  end if;
  if v_staff is null then
    raise exception 'Unknown or inactive staff member' using errcode = '42501';
  end if;
  return jsonb_populate_record(new, jsonb_build_object(v_column, v_staff));
end;
$$;

-- assign_number('counter'): the next running number of this kind in the business.
create or replace function public.assign_number()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  new.no := public.bump_counter(new.business_id, tg_argv[0]);
  return new;
end;
$$;

-- check_party('column', 'kind', ...): the party is of the right kind.
create or replace function public.check_party()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_party uuid := (to_jsonb(new) ->> tg_argv[0])::uuid;
begin
  if v_party is not null and not exists (
    select 1 from public.parties p
    where p.id = v_party and p.business_id = new.business_id and p.kind = any (tg_argv[1:])
  ) then
    raise exception '% must be a % of this business', tg_argv[0], array_to_string(tg_argv[1:], ' or ');
  end if;
  return new;
end;
$$;

-- write_once('column', ...): only these columns may change after saving, each from empty to a value.
create or replace function public.write_once()
returns trigger
language plpgsql
as $$
declare
  v_old jsonb := to_jsonb(old);
  v_new jsonb := to_jsonb(new);
  v_key text;
begin
  for v_key in select key from jsonb_each(v_new) loop
    if v_new -> v_key is distinct from v_old -> v_key
       and not (v_key = any (tg_argv) and v_old -> v_key = 'null'::jsonb) then
      raise exception '% of a saved % row cannot be changed', v_key, tg_table_name;
    end if;
  end loop;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Changes to the core tables
-- ---------------------------------------------------------------------------------------------

alter table public.parties
  add column address text,
  add column city text,
  add column pin_code text check (pin_code is null or pin_code ~ '^[1-9][0-9]{5}$'),
  add column credit_days integer not null default 0 check (credit_days between 0 and 365),
  add column broker_id uuid,
  -- Vendors: a registered small business must be paid in 45 days, or 15 with no written agreement.
  add column msme boolean not null default false,
  add column written_agreement boolean not null default false,
  -- Sizes of the family: {"Papa": "9", "Riya": "5"}.
  add column sizes jsonb not null default '{}'::jsonb check (jsonb_typeof(sizes) = 'object'),
  add column birthday date,
  -- Deleted on request: name and mobile cleared, bills kept for tax.
  add column erased_at timestamptz,
  add constraint parties_price_list_check check (price_list in ('retail', 'A', 'B', 'C')),
  add constraint parties_erased_check check (
    erased_at is null
    or (mobile is null and address is null and birthday is null and sizes = '{}'::jsonb and not marketing_consent)
  ),
  add foreign key (business_id, broker_id) references public.parties (business_id, id);

create trigger parties_broker_kind before insert or update on public.parties
  for each row execute function public.check_party('broker_id', 'broker');

alter table public.firms
  add column address text,
  add column city text,
  add column pin_code text check (pin_code is null or pin_code ~ '^[1-9][0-9]{5}$');

-- Shown in the public catalog. Nothing is shown until the shop says so.
alter table public.designs
  add column online boolean not null default false,
  -- The drawing shown until there is a photo.
  add column style text not null default 'mojdi' check (style in ('mojdi', 'juti', 'kolhapuri', 'sandal', 'kids', 'accessory')),
  add column colour_hex text not null default '#7f1d1d' check (colour_hex ~ '^#[0-9A-Fa-f]{6}$'),
  add column accent_hex text not null default '#d4a017' check (accent_hex ~ '^#[0-9A-Fa-f]{6}$');

alter table public.purchases
  -- GST on the vendor's bill, claimed back; not part of the landed cost.
  add column gst bigint not null default 0 check (gst >= 0),
  -- Entered before the books started: nothing is owed for it.
  add column settled boolean not null default false;

-- A lot size typed by mistake is corrected to 0 pairs. A new lot still needs at least one, because
-- receiving it writes a stock movement and those cannot be 0.
alter table public.batches drop constraint batches_qty_received_check;
alter table public.batches add constraint batches_qty_received_check check (qty_received >= 0);

alter table public.stock_movements drop constraint stock_movements_reason_check;
alter table public.stock_movements add constraint stock_movements_reason_check check (reason in (
  'opening', 'purchase', 'sale', 'sale_return', 'transfer_out', 'transfer_in', 'adjustment', 'damage',
  'purchase_return'
));

alter table public.bill_lines add unique (business_id, id);
alter table public.cash_movements add unique (business_id, id);

-- post_bill() still accepts only cash, UPI and card.
alter table public.payments drop constraint payments_mode_check;
alter table public.payments add constraint payments_mode_check
  check (mode in ('cash', 'upi', 'card', 'credit_note', 'advance', 'loyalty'));

-- Settings of a module that are not the owner's alone. value has the shape the app uses.
create table public.module_settings (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  module text not null check (module in ('team', 'online', 'reorder')),
  value jsonb not null check (jsonb_typeof(value) = 'object'),
  updated_by uuid not null, -- when: see audit_events
  unique (business_id, module),
  foreign key (business_id, updated_by) references public.staff (business_id, id)
);

-- ---------------------------------------------------------------------------------------------
-- Accounts. Bills, purchases, returns, counts and shifts are turned into entries when the books are
-- read; only money and journal entries are stored here.
-- ---------------------------------------------------------------------------------------------

create table public.vouchers (
  id uuid primary key,
  business_id uuid not null references public.businesses (id) on delete cascade,
  kind text not null check (kind in ('receipt', 'payment', 'expense', 'journal', 'purchase', 'stock')),
  at timestamptz not null default now(),
  note text not null check (length(trim(note)) > 0),
  -- The bill, lot, order, job or voucher it belongs to; ref_no when that has only a number.
  ref_id uuid,
  ref_no text,
  staff_id uuid not null,
  created_at timestamptz not null default now(),
  unique (business_id, id),
  foreign key (business_id, staff_id) references public.staff (business_id, id)
);

create index vouchers_business_date on public.vouchers (business_id, at desc);
create index vouchers_ref on public.vouchers (ref_id) where ref_id is not null;

create table public.voucher_lines (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  voucher_id uuid not null,
  -- The accounts of src/domain/ledger.ts.
  account text not null check (account in (
    'cash', 'bank', 'debtors', 'stock', 'gst_input', 'staff_advance', 'karigar_advance', 'creditors',
    'charges_payable', 'customer_advance', 'credit_notes', 'gst_output', 'capital', 'sales',
    'other_income', 'round_off', 'cogs', 'stock_loss', 'cash_difference', 'counter_cash', 'loyalty',
    'commission', 'salary', 'rent', 'electricity', 'transport', 'other_expense'
  )),
  -- Debit positive, credit negative.
  amount bigint not null check (amount <> 0),
  party_id uuid,
  staff_id uuid,
  check (account not in ('debtors', 'creditors', 'customer_advance') or party_id is not null),
  check ((account = 'staff_advance') = (staff_id is not null)),
  foreign key (business_id, voucher_id) references public.vouchers (business_id, id),
  foreign key (business_id, party_id) references public.parties (business_id, id),
  foreign key (business_id, staff_id) references public.staff (business_id, id)
);

create index voucher_lines_voucher on public.voucher_lines (voucher_id);
create index voucher_lines_party on public.voucher_lines (party_id) where party_id is not null;

-- Checked when the transaction ends, once every line is in.
create or replace function public.check_voucher_balance()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid := case when tg_table_name = 'vouchers' then (to_jsonb(new) ->> 'id')::uuid
                    else (to_jsonb(new) ->> 'voucher_id')::uuid end;
  v_sum bigint;
  v_n integer;
begin
  select coalesce(sum(amount), 0), count(*) into v_sum, v_n from public.voucher_lines where voucher_id = v_id;
  if v_n < 2 or v_sum <> 0 then
    raise exception 'Debit and credit of a voucher must be equal (% lines, difference %)', v_n, v_sum;
  end if;
  return null;
end;
$$;

create constraint trigger vouchers_balance after insert on public.vouchers
  deferrable initially deferred for each row execute function public.check_voucher_balance();
create constraint trigger voucher_lines_balance after insert on public.voucher_lines
  deferrable initially deferred for each row execute function public.check_voucher_balance();

-- Set when the same drawer cash is already in the books as a voucher.
alter table public.cash_movements
  add column voucher_id uuid,
  add foreign key (business_id, voucher_id) references public.vouchers (business_id, id);

-- Bank statement lines read from a file. id is made from the line, so overlapping files add only
-- what is new.
create table public.bank_statement_lines (
  business_id uuid not null references public.businesses (id) on delete cascade,
  id text not null,
  day date not null,
  description text not null,
  amount bigint not null, -- in positive, out negative
  added_at timestamptz not null default now(),
  primary key (business_id, id)
);

-- ---------------------------------------------------------------------------------------------
-- Offers: the owner's approval given in advance
-- ---------------------------------------------------------------------------------------------

create table public.offers (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  name text not null check (length(trim(name)) > 0),
  kind text not null check (kind in ('percent', 'flat', 'buy_get', 'second_pair')),
  percent numeric(5, 2) not null default 0,
  amount bigint not null default 0,
  buy integer not null default 0,
  get integer not null default 0,
  categories text[] not null default '{}', -- empty: every category
  min_bill bigint not null default 0 check (min_bill >= 0),
  starts_on date not null,
  ends_on date not null check (ends_on >= starts_on),
  active boolean not null default true,
  below_floor boolean not null default false,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  unique (business_id, id),
  check (kind not in ('percent', 'second_pair') or (percent > 0 and percent <= 100)),
  check (kind <> 'flat' or (amount > 0 and min_bill >= amount)),
  check (kind <> 'buy_get' or (buy > 0 and get > 0)),
  foreign key (business_id, created_by) references public.staff (business_id, id)
);

-- ---------------------------------------------------------------------------------------------
-- Returns and credit notes
-- ---------------------------------------------------------------------------------------------

create table public.sales_returns (
  id uuid primary key,
  business_id uuid not null references public.businesses (id) on delete cascade,
  location_id uuid not null,
  device_id uuid,
  shift_id uuid,
  return_no text not null check (length(return_no) <= 16 and return_no ~ '^[A-Z0-9/-]+$'),
  fy text not null check (fy ~ '^[0-9]{4}$'),
  returned_at timestamptz not null default now(),
  bill_id uuid not null,
  taxable bigint not null check (taxable >= 0),
  tax bigint not null check (tax >= 0),
  total bigint not null check (total >= 0),
  reason text not null check (length(trim(reason)) >= 3),
  settle text not null check (settle in ('cash', 'upi', 'credit_note', 'credit')),
  created_by uuid not null,
  synced_at timestamptz not null default now(),
  unique (business_id, id),
  unique (business_id, return_no),
  check (settle <> 'cash' or shift_id is not null),
  foreign key (business_id, location_id) references public.locations (business_id, id),
  foreign key (business_id, device_id) references public.devices (business_id, id),
  foreign key (business_id, shift_id) references public.shifts (business_id, id),
  foreign key (business_id, bill_id) references public.bills (business_id, id),
  foreign key (business_id, created_by) references public.staff (business_id, id)
);

create index sales_returns_bill on public.sales_returns (bill_id);
create index sales_returns_date on public.sales_returns (business_id, returned_at desc);
create index sales_returns_shift on public.sales_returns (shift_id) where shift_id is not null;

create table public.sales_return_lines (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  return_id uuid not null,
  bill_line_id uuid not null,
  qty integer not null check (qty > 0),
  taxable bigint not null check (taxable >= 0),
  tax bigint not null check (tax >= 0),
  gross bigint not null,
  damaged boolean not null default false,
  -- Copied from the bill line by trigger.
  batch_id uuid not null,
  gst_rate numeric(5, 2) not null,
  landed_cost bigint not null,
  unique (return_id, bill_line_id),
  check (gross = taxable + tax),
  foreign key (business_id, return_id) references public.sales_returns (business_id, id),
  foreign key (business_id, bill_line_id) references public.bill_lines (business_id, id),
  foreign key (business_id, batch_id) references public.batches (business_id, id)
);

create index sales_return_lines_bill_line on public.sales_return_lines (bill_line_id);

create or replace function public.sales_return_before_insert()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_bill public.bills%rowtype;
  v_before bigint;
begin
  select * into v_bill from public.bills where id = new.bill_id and business_id = new.business_id for update;
  if not found or v_bill.status = 'cancelled' then
    raise exception 'This bill cannot be returned';
  end if;
  select coalesce(sum(total), 0) into v_before from public.sales_returns where bill_id = new.bill_id;
  if v_before + new.total > v_bill.total then
    raise exception 'Returns are more than the bill';
  end if;
  return new;
end;
$$;

create trigger sales_returns_check before insert on public.sales_returns
  for each row execute function public.sales_return_before_insert();

create or replace function public.sales_return_line_before_insert()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_line public.bill_lines%rowtype;
  v_qty bigint;
  v_gross bigint;
begin
  select l.* into v_line
  from public.sales_returns r
  join public.bill_lines l on l.bill_id = r.bill_id and l.id = new.bill_line_id
  where r.id = new.return_id and r.business_id = new.business_id
  for update of l;
  if not found then
    raise exception 'This item is not on the bill';
  end if;
  select coalesce(sum(qty), 0), coalesce(sum(gross), 0) into v_qty, v_gross
  from public.sales_return_lines where bill_line_id = new.bill_line_id;
  if v_qty + new.qty > v_line.qty then
    raise exception 'More pairs are coming back than were sold';
  end if;
  if v_gross + new.gross > v_line.gross then
    raise exception 'More money is going back than was paid for this item';
  end if;
  new.batch_id := v_line.batch_id;
  new.gst_rate := v_line.gst_rate;
  new.landed_cost := v_line.landed_cost;
  return new;
end;
$$;

create trigger sales_return_lines_check before insert on public.sales_return_lines
  for each row execute function public.sales_return_line_before_insert();

-- A damaged pair does not go back on the shelf.
create or replace function public.sales_return_line_stock()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if not new.damaged then
    insert into public.stock_movements (business_id, location_id, batch_id, qty, reason, ref_id, staff_id)
    select new.business_id, r.location_id, new.batch_id, new.qty, 'sale_return', r.id, r.created_by
    from public.sales_returns r where r.id = new.return_id;
  end if;
  return null;
end;
$$;

create trigger sales_return_lines_stock after insert on public.sales_return_lines
  for each row execute function public.sales_return_line_stock();

create or replace function public.check_return_totals()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid := case when tg_table_name = 'sales_returns' then (to_jsonb(new) ->> 'id')::uuid
                    else (to_jsonb(new) ->> 'return_id')::uuid end;
begin
  if not exists (
    select 1 from public.sales_returns r
    join public.sales_return_lines l on l.return_id = r.id
    where r.id = v_id
    group by r.id
    having sum(l.taxable) = r.taxable and sum(l.tax) = r.tax and abs(r.total - sum(l.gross)) < 100
  ) then
    raise exception 'The return does not match its lines';
  end if;
  return null;
end;
$$;

create constraint trigger sales_returns_totals after insert on public.sales_returns
  deferrable initially deferred for each row execute function public.check_return_totals();
create constraint trigger sales_return_lines_totals after insert on public.sales_return_lines
  deferrable initially deferred for each row execute function public.check_return_totals();

-- Cancelling a bill puts all its pairs back, so it cannot follow a return.
create or replace function public.bill_cancel_after_return()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if new.status = 'cancelled' and exists (select 1 from public.sales_returns r where r.bill_id = new.id) then
    raise exception 'Pairs of bill % were already returned, so it cannot be cancelled', new.bill_no;
  end if;
  return new;
end;
$$;

create trigger bills_no_cancel_after_return before update on public.bills
  for each row execute function public.bill_cancel_after_return();

create table public.credit_notes (
  id uuid primary key,
  business_id uuid not null references public.businesses (id) on delete cascade,
  return_id uuid not null unique, -- its number is the return's number
  customer_id uuid,
  customer_mobile text check (customer_mobile is null or customer_mobile ~ '^[6-9][0-9]{9}$'),
  amount bigint not null check (amount > 0),
  issued_at timestamptz not null default now(),
  expires_at timestamptz not null,
  unique (business_id, id),
  check (expires_at > issued_at),
  foreign key (business_id, return_id) references public.sales_returns (business_id, id),
  foreign key (business_id, customer_id) references public.parties (business_id, id)
);

create or replace function public.credit_note_before_insert()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if not exists (
    select 1 from public.sales_returns r
    where r.id = new.return_id and r.settle = 'credit_note' and r.total = new.amount
  ) then
    raise exception 'A credit note is for the amount of a return settled by credit note';
  end if;
  return new;
end;
$$;

create trigger credit_notes_check before insert on public.credit_notes
  for each row execute function public.credit_note_before_insert();

-- Use of a note on a bill. When that bill is cancelled the use no longer counts.
create table public.credit_note_uses (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  credit_note_id uuid not null,
  bill_id uuid not null,
  amount bigint not null check (amount > 0),
  used_at timestamptz not null default now(),
  unique (credit_note_id, bill_id),
  foreign key (business_id, credit_note_id) references public.credit_notes (business_id, id),
  foreign key (business_id, bill_id) references public.bills (business_id, id)
);

create or replace function public.credit_note_use_before_insert()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_note public.credit_notes%rowtype;
  v_used bigint;
begin
  select * into v_note from public.credit_notes
  where id = new.credit_note_id and business_id = new.business_id for update;
  if not found then
    raise exception 'Credit note not found';
  end if;
  if v_note.expires_at < new.used_at then
    raise exception 'This credit note has expired';
  end if;
  select coalesce(sum(u.amount), 0) into v_used
  from public.credit_note_uses u
  join public.bills b on b.id = u.bill_id
  where u.credit_note_id = v_note.id and b.status <> 'cancelled';
  if v_used + new.amount > v_note.amount then
    raise exception 'This credit note has only % left', v_note.amount - v_used;
  end if;
  return new;
end;
$$;

create trigger credit_note_uses_check before insert on public.credit_note_uses
  for each row execute function public.credit_note_use_before_insert();

create view public.credit_note_balances with (security_invoker = true) as
select n.id, n.business_id, r.return_no as note_no, n.customer_id, n.customer_mobile, n.amount, n.expires_at,
       n.amount - coalesce((
         select sum(u.amount) from public.credit_note_uses u
         join public.bills b on b.id = u.bill_id
         where u.credit_note_id = n.id and b.status <> 'cancelled'
       ), 0)::bigint as balance
from public.credit_notes n
join public.sales_returns r on r.id = n.return_id;

-- ---------------------------------------------------------------------------------------------
-- Stock count and lot corrections
-- ---------------------------------------------------------------------------------------------

create table public.stock_counts (
  id uuid primary key,
  business_id uuid not null references public.businesses (id) on delete cascade,
  location_id uuid not null,
  counted_at timestamptz not null default now(),
  counted_by uuid[] not null,
  approved_by uuid not null,
  note text,
  unique (business_id, id),
  foreign key (business_id, location_id) references public.locations (business_id, id),
  foreign key (business_id, approved_by) references public.staff (business_id, id)
);

create table public.stock_count_lines (
  business_id uuid not null references public.businesses (id) on delete cascade,
  count_id uuid not null,
  variant_id uuid not null,
  -- What the system said at that moment.
  expected integer not null,
  counted integer not null check (counted >= 0),
  value bigint not null default 0,
  reason text check (reason in ('not_found', 'damaged', 'found', 'entry_mistake')),
  primary key (count_id, variant_id),
  check (counted = expected or reason is not null),
  foreign key (business_id, count_id) references public.stock_counts (business_id, id),
  foreign key (business_id, variant_id) references public.variants (business_id, id)
);

-- The lots a difference was taken from or added to.
create table public.stock_count_lots (
  business_id uuid not null references public.businesses (id) on delete cascade,
  count_id uuid not null,
  variant_id uuid not null,
  batch_id uuid not null,
  qty integer not null check (qty <> 0),
  primary key (count_id, batch_id),
  foreign key (count_id, variant_id) references public.stock_count_lines (count_id, variant_id),
  foreign key (business_id, batch_id) references public.batches (business_id, id)
);

create or replace function public.stock_count_lot_stock()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if not exists (select 1 from public.batches b where b.id = new.batch_id and b.variant_id = new.variant_id) then
    raise exception 'This lot is of another size';
  end if;
  insert into public.stock_movements (business_id, location_id, batch_id, qty, reason, ref_id, staff_id)
  select new.business_id, c.location_id, new.batch_id, new.qty,
         case when l.reason = 'damaged' then 'damage' else 'adjustment' end, c.id, c.approved_by
  from public.stock_counts c
  join public.stock_count_lines l on l.count_id = c.id and l.variant_id = new.variant_id
  where c.id = new.count_id;
  return null;
end;
$$;

create trigger stock_count_lots_stock after insert on public.stock_count_lots
  for each row execute function public.stock_count_lot_stock();

create or replace function public.check_count_lots()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if exists (
    select 1 from public.stock_count_lines l
    where l.count_id = new.count_id and l.variant_id = new.variant_id
      and l.counted - l.expected <> coalesce((
        select sum(x.qty) from public.stock_count_lots x
        where x.count_id = l.count_id and x.variant_id = l.variant_id), 0)
  ) then
    raise exception 'The lots of a count do not add up to its difference';
  end if;
  return null;
end;
$$;

create constraint trigger stock_count_lines_lots after insert on public.stock_count_lines
  deferrable initially deferred for each row execute function public.check_count_lots();
create constraint trigger stock_count_lots_lines after insert on public.stock_count_lots
  deferrable initially deferred for each row execute function public.check_count_lots();

create table public.lot_corrections (
  id uuid primary key,
  business_id uuid not null references public.businesses (id) on delete cascade,
  purchase_id uuid not null,
  corrected_at timestamptz not null default now(),
  staff_id uuid not null,
  reason text not null check (length(trim(reason)) >= 3),
  -- Old and new values in words; the exact rows are in audit_events.
  changes text[] not null check (cardinality(changes) > 0),
  foreign key (business_id, purchase_id) references public.purchases (business_id, id),
  foreign key (business_id, staff_id) references public.staff (business_id, id)
);

-- ---------------------------------------------------------------------------------------------
-- Transfers between places
-- ---------------------------------------------------------------------------------------------

create table public.transfers (
  id uuid primary key,
  business_id uuid not null references public.businesses (id) on delete cascade,
  no integer not null,
  from_location uuid not null,
  to_location uuid not null,
  note text,
  requested_by uuid not null,
  requested_at timestamptz not null default now(),
  carrier text,
  dispatched_by uuid,
  dispatched_at timestamptz,
  -- Said by the receiving place when something did not arrive. It may change while pairs still come.
  shortage_reason text check (shortage_reason in ('coming', 'missing', 'damaged', 'wrong_count')),
  shortage_by uuid,
  shortage_at timestamptz,
  cancel_reason text,
  cancelled_by uuid,
  cancelled_at timestamptz,
  unique (business_id, id),
  unique (business_id, no),
  check (from_location <> to_location),
  check ((dispatched_at is null) = (dispatched_by is null)),
  check ((cancelled_at is null) = (cancelled_by is null)),
  check (cancelled_at is null or (dispatched_at is null and length(trim(cancel_reason)) >= 3)),
  check (shortage_reason is null or (shortage_by is not null and shortage_at is not null)),
  foreign key (business_id, from_location) references public.locations (business_id, id),
  foreign key (business_id, to_location) references public.locations (business_id, id),
  foreign key (business_id, requested_by) references public.staff (business_id, id),
  foreign key (business_id, dispatched_by) references public.staff (business_id, id),
  foreign key (business_id, shortage_by) references public.staff (business_id, id),
  foreign key (business_id, cancelled_by) references public.staff (business_id, id)
);

create trigger transfers_assign_no before insert on public.transfers
  for each row execute function public.assign_number('transfer');

create table public.transfer_lines (
  business_id uuid not null references public.businesses (id) on delete cascade,
  transfer_id uuid not null,
  variant_id uuid not null,
  qty integer not null check (qty > 0), -- asked
  primary key (transfer_id, variant_id),
  foreign key (business_id, transfer_id) references public.transfers (business_id, id),
  foreign key (business_id, variant_id) references public.variants (business_id, id)
);

-- What happened to the pairs. On the way = sent - received - written off.
create table public.transfer_lots (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  transfer_id uuid not null,
  step text not null check (step in ('sent', 'received', 'written_off')),
  batch_id uuid not null,
  qty integer not null check (qty > 0),
  -- Where they left from or were found: a received pair may also be back at the sending place.
  location_id uuid,
  reason text,
  staff_id uuid not null,
  at timestamptz not null default now(),
  check ((step = 'written_off') = (location_id is null)),
  check (step <> 'written_off' or length(trim(reason)) >= 3),
  foreign key (business_id, transfer_id) references public.transfers (business_id, id),
  foreign key (business_id, batch_id) references public.batches (business_id, id),
  foreign key (business_id, location_id) references public.locations (business_id, id),
  foreign key (business_id, staff_id) references public.staff (business_id, id)
);

create index transfer_lots_transfer on public.transfer_lots (transfer_id, batch_id);

create or replace function public.transfer_lot_before_insert()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  t public.transfers%rowtype;
  v_variant uuid;
  v_asked integer;
  v_sent bigint;
  v_open bigint;
begin
  select * into t from public.transfers where id = new.transfer_id and business_id = new.business_id for update;
  if not found or t.cancelled_at is not null or t.dispatched_at is null then
    raise exception 'This transfer was cancelled or not sent yet';
  end if;

  if new.step = 'sent' then
    if new.location_id is distinct from t.from_location then
      raise exception 'Pairs leave from the sending place';
    end if;
    select variant_id into v_variant from public.batches where id = new.batch_id;
    select qty into v_asked from public.transfer_lines where transfer_id = t.id and variant_id = v_variant;
    select coalesce(sum(l.qty), 0) into v_sent
    from public.transfer_lots l join public.batches b on b.id = l.batch_id
    where l.transfer_id = t.id and l.step = 'sent' and b.variant_id = v_variant;
    if v_sent + new.qty > coalesce(v_asked, 0) then
      raise exception 'More pairs are sent than were asked for';
    end if;
    return new;
  end if;

  select coalesce(sum(case when step = 'sent' then qty else -qty end), 0) into v_open
  from public.transfer_lots where transfer_id = t.id and batch_id = new.batch_id;
  if new.qty > v_open then
    raise exception 'Only % pair(s) of this lot are on the way', v_open;
  end if;
  if new.step = 'received' and new.location_id not in (t.from_location, t.to_location) then
    raise exception 'These pairs were not sent to this place';
  end if;
  if new.step = 'written_off' and t.shortage_reason is null then
    raise exception 'Only pairs that the receiving place reported short can be written off';
  end if;
  return new;
end;
$$;

create trigger transfer_lots_check before insert on public.transfer_lots
  for each row execute function public.transfer_lot_before_insert();

create or replace function public.transfer_lot_stock()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if new.step <> 'written_off' then -- those left the sending place's stock when they were sent
    insert into public.stock_movements (business_id, location_id, batch_id, qty, reason, ref_id, staff_id)
    values (
      new.business_id, new.location_id, new.batch_id,
      case when new.step = 'sent' then -new.qty else new.qty end,
      case when new.step = 'sent' then 'transfer_out' else 'transfer_in' end,
      new.transfer_id, new.staff_id
    );
  end if;
  return null;
end;
$$;

create trigger transfer_lots_stock after insert on public.transfer_lots
  for each row execute function public.transfer_lot_stock();

-- Pairs that left one place and have not reached the other. Stock of all places + this = all stock.
create view public.stock_on_the_way with (security_invoker = true) as
select l.business_id, l.transfer_id, t.to_location, l.batch_id,
       sum(case when l.step = 'sent' then l.qty else -l.qty end)::integer as qty
from public.transfer_lots l
join public.transfers t on t.id = l.transfer_id
group by l.business_id, l.transfer_id, t.to_location, l.batch_id
having sum(case when l.step = 'sent' then l.qty else -l.qty end) <> 0;

-- ---------------------------------------------------------------------------------------------
-- Reorder: smallest stock to keep, and orders placed with vendors
-- ---------------------------------------------------------------------------------------------

create table public.reorder_minimums (
  business_id uuid not null references public.businesses (id) on delete cascade,
  variant_id uuid not null,
  pairs integer not null check (pairs between 0 and 9999),
  primary key (business_id, variant_id),
  foreign key (business_id, variant_id) references public.variants (business_id, id) on delete cascade
);

create table public.vendor_orders (
  id uuid primary key,
  business_id uuid not null references public.businesses (id) on delete cascade,
  vendor_id uuid not null,
  placed_at timestamptz not null default now(),
  placed_by uuid not null,
  -- Set when the rest is not coming.
  closed_at timestamptz,
  closed_by uuid,
  unique (business_id, id),
  check ((closed_at is null) = (closed_by is null)),
  foreign key (business_id, vendor_id) references public.parties (business_id, id),
  foreign key (business_id, placed_by) references public.staff (business_id, id),
  foreign key (business_id, closed_by) references public.staff (business_id, id)
);

create trigger vendor_orders_kind before insert on public.vendor_orders
  for each row execute function public.check_party('vendor_id', 'vendor', 'karigar');
create trigger vendor_orders_kept before update on public.vendor_orders
  for each row execute function public.write_once('closed_at', 'closed_by');

create table public.vendor_order_lines (
  business_id uuid not null references public.businesses (id) on delete cascade,
  order_id uuid not null,
  variant_id uuid not null,
  qty integer not null check (qty between 1 and 9999),
  primary key (order_id, variant_id),
  foreign key (business_id, order_id) references public.vendor_orders (business_id, id),
  foreign key (business_id, variant_id) references public.variants (business_id, id)
);

-- ---------------------------------------------------------------------------------------------
-- Vendor returns (debit notes)
-- ---------------------------------------------------------------------------------------------

create table public.debit_notes (
  id uuid primary key,
  business_id uuid not null references public.businesses (id) on delete cascade,
  no integer not null,
  vendor_id uuid not null,
  purchase_id uuid not null,
  location_id uuid not null,
  noted_at timestamptz not null default now(),
  staff_id uuid not null,
  -- What the vendor gives back, and what nobody does (freight, our own material).
  goods bigint not null check (goods >= 0),
  gst bigint not null check (gst >= 0),
  total bigint not null,
  lost bigint not null,
  reason text not null check (length(trim(reason)) >= 3),
  unique (business_id, id),
  unique (business_id, no),
  check (total = goods + gst),
  foreign key (business_id, vendor_id) references public.parties (business_id, id),
  foreign key (business_id, purchase_id) references public.purchases (business_id, id),
  foreign key (business_id, location_id) references public.locations (business_id, id),
  foreign key (business_id, staff_id) references public.staff (business_id, id)
);

create trigger debit_notes_assign_no before insert on public.debit_notes
  for each row execute function public.assign_number('debit_note');

create table public.debit_note_lines (
  business_id uuid not null references public.businesses (id) on delete cascade,
  note_id uuid not null,
  batch_id uuid not null,
  qty integer not null check (qty > 0),
  landed_cost bigint not null, -- copied from the lot by trigger
  primary key (note_id, batch_id),
  foreign key (business_id, note_id) references public.debit_notes (business_id, id),
  foreign key (business_id, batch_id) references public.batches (business_id, id)
);

create index debit_note_lines_batch on public.debit_note_lines (batch_id);

create or replace function public.debit_note_line_before_insert()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_batch public.batches%rowtype;
  v_before bigint;
begin
  select b.* into v_batch
  from public.debit_notes n
  join public.purchases p on p.id = n.purchase_id and p.vendor_id = n.vendor_id
  join public.batches b on b.purchase_id = p.id and b.id = new.batch_id
  where n.id = new.note_id and n.business_id = new.business_id
  for update of b;
  if not found then
    raise exception 'These pairs did not come from this vendor in this lot';
  end if;
  select coalesce(sum(qty), 0) into v_before from public.debit_note_lines where batch_id = new.batch_id;
  if v_before + new.qty > v_batch.qty_received then
    raise exception 'More pairs go back than were received';
  end if;
  new.landed_cost := v_batch.landed_cost;
  return new;
end;
$$;

create trigger debit_note_lines_check before insert on public.debit_note_lines
  for each row execute function public.debit_note_line_before_insert();

create or replace function public.debit_note_line_stock()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  insert into public.stock_movements (business_id, location_id, batch_id, qty, reason, ref_id, staff_id)
  select new.business_id, n.location_id, new.batch_id, -new.qty, 'purchase_return', n.id, n.staff_id
  from public.debit_notes n where n.id = new.note_id;
  return null;
end;
$$;

create trigger debit_note_lines_stock after insert on public.debit_note_lines
  for each row execute function public.debit_note_line_stock();

-- ---------------------------------------------------------------------------------------------
-- Wholesale
-- ---------------------------------------------------------------------------------------------

create table public.price_list_rates (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  design_id uuid not null,
  list text not null check (list in ('A', 'B', 'C')),
  rate bigint not null check (rate > 0), -- per pair, without GST
  -- Set by the owner, so a manager may use it even when it is below cost.
  by_owner boolean not null,
  set_by uuid not null,
  set_at timestamptz not null default now(),
  unique (business_id, design_id, list),
  foreign key (business_id, design_id) references public.designs (business_id, id) on delete cascade,
  foreign key (business_id, set_by) references public.staff (business_id, id)
);

create table public.sales_orders (
  id uuid primary key,
  business_id uuid not null references public.businesses (id) on delete cascade,
  no integer not null,
  party_id uuid not null,
  ordered_at timestamptz not null default now(),
  created_by uuid not null,
  due_on date,
  note text,
  broker_id uuid,
  broker_bps integer not null default 0 check (broker_bps between 0 and 9999), -- 2% is 200
  closed_at timestamptz,
  closed_by uuid,
  close_reason text,
  unique (business_id, id),
  unique (business_id, no),
  check ((closed_at is null) = (closed_by is null)),
  check (closed_at is null or length(trim(close_reason)) >= 3),
  check (broker_bps = 0 or broker_id is not null),
  foreign key (business_id, party_id) references public.parties (business_id, id),
  foreign key (business_id, broker_id) references public.parties (business_id, id),
  foreign key (business_id, created_by) references public.staff (business_id, id),
  foreign key (business_id, closed_by) references public.staff (business_id, id)
);

create index sales_orders_party on public.sales_orders (party_id);
create trigger sales_orders_assign_no before insert on public.sales_orders
  for each row execute function public.assign_number('sales_order');
create trigger sales_orders_retailer before insert on public.sales_orders
  for each row execute function public.check_party('party_id', 'retailer');
create trigger sales_orders_broker before insert on public.sales_orders
  for each row execute function public.check_party('broker_id', 'broker');
create trigger sales_orders_kept before update on public.sales_orders
  for each row execute function public.write_once('closed_at', 'closed_by', 'close_reason');

create table public.sales_order_lines (
  business_id uuid not null references public.businesses (id) on delete cascade,
  order_id uuid not null,
  variant_id uuid not null,
  qty integer not null check (qty > 0),
  rate bigint not null check (rate > 0),
  list_rate bigint,
  owner_rate boolean not null default false, -- the owner agreed, so it may be below cost
  primary key (order_id, variant_id),
  foreign key (business_id, order_id) references public.sales_orders (business_id, id),
  foreign key (business_id, variant_id) references public.variants (business_id, id)
);

create table public.dispatches (
  id uuid primary key,
  business_id uuid not null references public.businesses (id) on delete cascade,
  order_id uuid not null,
  bill_id uuid not null unique,
  location_id uuid not null,
  dispatched_at timestamptz not null default now(),
  staff_id uuid not null,
  transporter_id uuid,
  lr_no text,
  vehicle_no text,
  eway_no text check (eway_no is null or eway_no ~ '^[0-9]{12}$'),
  freight bigint not null default 0 check (freight >= 0),
  freight_by text not null default 'party' check (freight_by in ('party', 'us')),
  unique (business_id, id),
  foreign key (business_id, order_id) references public.sales_orders (business_id, id),
  foreign key (business_id, bill_id) references public.bills (business_id, id),
  foreign key (business_id, location_id) references public.locations (business_id, id),
  foreign key (business_id, staff_id) references public.staff (business_id, id),
  foreign key (business_id, transporter_id) references public.parties (business_id, id)
);

create index dispatches_order on public.dispatches (order_id);
create trigger dispatches_transporter before insert on public.dispatches
  for each row execute function public.check_party('transporter_id', 'transporter');

create table public.dispatch_cartons (
  business_id uuid not null references public.businesses (id) on delete cascade,
  dispatch_id uuid not null,
  carton_no smallint not null check (carton_no > 0),
  variant_id uuid not null,
  qty integer not null check (qty > 0),
  primary key (dispatch_id, carton_no, variant_id),
  foreign key (business_id, dispatch_id) references public.dispatches (business_id, id),
  foreign key (business_id, variant_id) references public.variants (business_id, id)
);

-- ---------------------------------------------------------------------------------------------
-- Wedding and custom orders. Their stage is worked out from the stock, jobs and bills.
-- ---------------------------------------------------------------------------------------------

create table public.custom_orders (
  id uuid primary key,
  business_id uuid not null references public.businesses (id) on delete cascade,
  no integer not null,
  customer_id uuid not null,
  booked_at timestamptz not null default now(),
  booked_by uuid not null,
  occasion text not null,
  function_on date not null,
  ready_by date not null check (ready_by <= function_on),
  note text,
  approval_id uuid,
  cancelled_at timestamptz,
  cancelled_by uuid,
  cancel_reason text,
  refunded bigint check (refunded >= 0),
  kept bigint check (kept >= 0),
  unique (business_id, id),
  unique (business_id, no),
  check ((cancelled_at is null) = (cancelled_by is null)),
  check (cancelled_at is null or (cancel_reason is not null and refunded is not null and kept is not null)),
  foreign key (business_id, customer_id) references public.parties (business_id, id),
  foreign key (business_id, booked_by) references public.staff (business_id, id),
  foreign key (business_id, cancelled_by) references public.staff (business_id, id),
  foreign key (business_id, approval_id) references public.approval_requests (business_id, id)
);

create index custom_orders_customer on public.custom_orders (customer_id);
create trigger custom_orders_assign_no before insert on public.custom_orders
  for each row execute function public.assign_number('custom_order');
create trigger custom_orders_customer_kind before insert on public.custom_orders
  for each row execute function public.check_party('customer_id', 'customer');

create table public.custom_order_items (
  id uuid primary key,
  business_id uuid not null references public.businesses (id) on delete cascade,
  order_id uuid not null,
  item_no smallint not null check (item_no > 0),
  person text not null,
  size text,
  foot_mm integer check (foot_mm between 80 and 350),
  design_id uuid not null,
  colour text not null default '',
  details text,
  photo text,
  list_price bigint not null check (list_price >= 0),
  price bigint not null check (price > 0),
  floor_price bigint not null check (floor_price >= 0),
  -- A pair taken from the shop's stock instead of being made, and where it is kept.
  batch_id uuid,
  held_at uuid,
  unique (business_id, id),
  unique (order_id, item_no),
  check (size is not null or foot_mm is not null),
  check ((batch_id is null) = (held_at is null)),
  foreign key (business_id, order_id) references public.custom_orders (business_id, id),
  foreign key (business_id, design_id) references public.designs (business_id, id),
  foreign key (business_id, batch_id) references public.batches (business_id, id),
  foreign key (business_id, held_at) references public.locations (business_id, id)
);

create index custom_order_items_batch on public.custom_order_items (batch_id) where batch_id is not null;

create table public.custom_order_events (
  id bigint generated always as identity primary key,
  business_id uuid not null references public.businesses (id) on delete cascade,
  order_id uuid not null,
  at timestamptz not null default now(),
  staff_id uuid not null,
  note text not null,
  foreign key (business_id, order_id) references public.custom_orders (business_id, id),
  foreign key (business_id, staff_id) references public.staff (business_id, id)
);

create index custom_order_events_order on public.custom_order_events (order_id);

-- An order's price is approved for the order as a whole: asked_price is the discount in all.
alter table public.approval_requests add column custom_order_id uuid;
alter table public.approval_requests
  add foreign key (business_id, custom_order_id) references public.custom_orders (business_id, id);
alter table public.approval_requests drop constraint approval_requests_reason_check;
alter table public.approval_requests add constraint approval_requests_reason_check check (reason in (
  'over_limit', 'below_floor', 'bill_discount', 'cancel_bill', 'return_without_bill', 'order_price'
));
alter table public.approval_requests add constraint approval_requests_order_check
  check ((reason = 'order_price') = (custom_order_id is not null));

-- Runs after approval_requests_fill (triggers fire in name order).
create or replace function public.approval_fill_order()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if new.reason <> 'order_price' then
    return new;
  end if;
  if coalesce(new.asked_price, 0) <= 0 then
    raise exception 'An order approval needs the discount asked';
  end if;
  select sum(greatest(i.list_price, i.price)), sum(i.floor_price) into new.list_price, new.floor_price
  from public.custom_order_items i
  join public.custom_orders o on o.id = i.order_id
  where o.id = new.custom_order_id and o.business_id = new.business_id and o.cancelled_at is null;
  if new.list_price is null then
    raise exception 'There is no open order to approve';
  end if;
  if new.asked_price > new.list_price then
    raise exception 'The discount is larger than the order';
  end if;
  new.batch_id := null;
  new.bill_id := null;
  -- The customer is choosing for an occasion, not waiting at the till.
  new.expires_at := now() + interval '60 minutes';
  return new;
end;
$$;

create trigger approval_requests_fill_order before insert on public.approval_requests
  for each row execute function public.approval_fill_order();

-- ---------------------------------------------------------------------------------------------
-- Karigar job work. Quantities are whole thousandths of the unit (2.5 sq ft = 2500).
-- ---------------------------------------------------------------------------------------------

create table public.materials (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  name text not null check (length(trim(name)) > 0),
  unit text not null check (length(trim(unit)) > 0),
  created_at timestamptz not null default now(),
  unique (business_id, id)
);

create unique index materials_name on public.materials (business_id, lower(name));

create table public.karigar_jobs (
  id uuid primary key,
  business_id uuid not null references public.businesses (id) on delete cascade,
  no integer not null,
  karigar_id uuid not null,
  given_at timestamptz not null default now(),
  created_by uuid not null,
  due_on date not null,
  note text,
  custom_order_id uuid,
  closed_at timestamptz,
  closed_by uuid,
  close_reason text,
  unique (business_id, id),
  unique (business_id, no),
  check ((closed_at is null) = (closed_by is null)),
  foreign key (business_id, karigar_id) references public.parties (business_id, id),
  foreign key (business_id, custom_order_id) references public.custom_orders (business_id, id),
  foreign key (business_id, created_by) references public.staff (business_id, id),
  foreign key (business_id, closed_by) references public.staff (business_id, id)
);

create index karigar_jobs_karigar on public.karigar_jobs (karigar_id);
create index karigar_jobs_order on public.karigar_jobs (custom_order_id) where custom_order_id is not null;
create trigger karigar_jobs_assign_no before insert on public.karigar_jobs
  for each row execute function public.assign_number('karigar_job');
create trigger karigar_jobs_kind before insert on public.karigar_jobs
  for each row execute function public.check_party('karigar_id', 'karigar');
create trigger karigar_jobs_kept before update on public.karigar_jobs
  for each row execute function public.write_once('closed_at', 'closed_by', 'close_reason');

create table public.karigar_job_lines (
  id uuid primary key,
  business_id uuid not null references public.businesses (id) on delete cascade,
  job_id uuid not null,
  design_id uuid not null,
  colour text not null default '',
  size text not null,
  qty integer not null check (qty > 0),
  rate bigint not null check (rate > 0), -- wage per good pair
  -- The person of a wedding order this pair is made for.
  order_item_id uuid,
  -- Known already for a customer's order; a normal job gets its prices when the pairs arrive.
  list_price bigint,
  mrp bigint,
  floor_price bigint,
  unique (business_id, id),
  check (num_nulls(list_price, mrp, floor_price) in (0, 3)),
  check (floor_price <= list_price and list_price <= mrp),
  check (order_item_id is null or qty = 1),
  foreign key (business_id, job_id) references public.karigar_jobs (business_id, id),
  foreign key (business_id, order_item_id) references public.custom_order_items (business_id, id),
  foreign key (business_id, design_id) references public.designs (business_id, id)
);

create index karigar_job_lines_job on public.karigar_job_lines (job_id);

create table public.karigar_receipts (
  id uuid primary key,
  business_id uuid not null references public.businesses (id) on delete cascade,
  job_id uuid not null,
  received_at timestamptz not null default now(),
  staff_id uuid not null,
  wages bigint not null check (wages >= 0),
  purchase_id uuid unique, -- missing when every pair was rejected
  -- Takes our own material out of what the karigar is owed.
  voucher_id uuid,
  reject_reason text,
  unique (business_id, id),
  foreign key (business_id, job_id) references public.karigar_jobs (business_id, id),
  foreign key (business_id, staff_id) references public.staff (business_id, id),
  foreign key (business_id, purchase_id) references public.purchases (business_id, id),
  foreign key (business_id, voucher_id) references public.vouchers (business_id, id)
);

create index karigar_receipts_job on public.karigar_receipts (job_id);

create table public.karigar_receipt_lines (
  business_id uuid not null references public.businesses (id) on delete cascade,
  receipt_id uuid not null,
  job_line_id uuid not null,
  good integer not null check (good >= 0),
  rejected integer not null check (rejected >= 0),
  primary key (receipt_id, job_line_id),
  check (good + rejected > 0),
  foreign key (business_id, receipt_id) references public.karigar_receipts (business_id, id),
  foreign key (business_id, job_line_id) references public.karigar_job_lines (business_id, id)
);

create index karigar_receipt_lines_job_line on public.karigar_receipt_lines (job_line_id);

create or replace function public.karigar_receipt_line_before_insert()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_ordered integer;
  v_before bigint;
begin
  select l.qty into v_ordered
  from public.karigar_receipts r
  join public.karigar_jobs j on j.id = r.job_id and j.closed_at is null
  join public.karigar_job_lines l on l.job_id = j.id and l.id = new.job_line_id
  where r.id = new.receipt_id and r.business_id = new.business_id
  for update of l;
  if not found then
    raise exception 'This job is closed, or the size is not on it';
  end if;
  -- A rejected pair counts as done: another one needs a new job.
  select coalesce(sum(good + rejected), 0) into v_before
  from public.karigar_receipt_lines where job_line_id = new.job_line_id;
  if v_before + new.good + new.rejected > v_ordered then
    raise exception 'More pairs came than were given to make';
  end if;
  return new;
end;
$$;

create trigger karigar_receipt_lines_check before insert on public.karigar_receipt_lines
  for each row execute function public.karigar_receipt_line_before_insert();

create table public.material_moves (
  id uuid primary key,
  business_id uuid not null references public.businesses (id) on delete cascade,
  material_id uuid not null,
  job_id uuid, -- with the karigar for this job; empty: in our own store
  kind text not null check (kind in ('buy', 'issue', 'used', 'wasted', 'returned', 'lost', 'count')),
  qty bigint not null check (qty <> 0),
  value bigint not null,
  ref_id uuid,
  staff_id uuid not null,
  at timestamptz not null default now(),
  foreign key (business_id, material_id) references public.materials (business_id, id),
  foreign key (business_id, job_id) references public.karigar_jobs (business_id, id),
  foreign key (business_id, staff_id) references public.staff (business_id, id)
);

create index material_moves_pool on public.material_moves (material_id, job_id);

create or replace function public.material_move_before_insert()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_qty bigint;
  v_value bigint;
begin
  perform 1 from public.materials where id = new.material_id and business_id = new.business_id for update;
  select coalesce(sum(qty), 0) + new.qty, coalesce(sum(value), 0) + new.value into v_qty, v_value
  from public.material_moves
  where material_id = new.material_id and job_id is not distinct from new.job_id;
  if v_qty < 0 or v_value < 0 or (v_qty = 0 and v_value <> 0) then
    raise exception 'There is not that much of this material';
  end if;
  return new;
end;
$$;

create trigger material_moves_check before insert on public.material_moves
  for each row execute function public.material_move_before_insert();

-- ---------------------------------------------------------------------------------------------
-- Customers: consent, messages, deletion on request
-- ---------------------------------------------------------------------------------------------

create table public.customer_consents (
  id bigint generated always as identity primary key,
  business_id uuid not null references public.businesses (id) on delete cascade,
  customer_id uuid not null,
  given boolean not null,
  at timestamptz not null default now(),
  staff_id uuid not null,
  foreign key (business_id, customer_id) references public.parties (business_id, id),
  foreign key (business_id, staff_id) references public.staff (business_id, id)
);

create index customer_consents_customer on public.customer_consents (customer_id);

-- The newest answer counts, and it is the server's clock that says which is newest.
create or replace function public.consent_apply()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  new.at := now();
  update public.parties set marketing_consent = new.given, consent_at = new.at
  where id = new.customer_id and business_id = new.business_id and kind = 'customer' and erased_at is null;
  if not found then
    raise exception 'Customer not found';
  end if;
  return new;
end;
$$;

create trigger customer_consents_actor before insert on public.customer_consents
  for each row execute function public.fill_actor('staff_id');
create trigger customer_consents_apply before insert on public.customer_consents
  for each row execute function public.consent_apply();

create table public.campaigns (
  id uuid primary key,
  business_id uuid not null references public.businesses (id) on delete cascade,
  name text not null check (length(trim(name)) > 0),
  message text not null check (length(trim(message)) >= 10),
  created_at timestamptz not null default now(),
  created_by uuid not null,
  unique (business_id, id),
  foreign key (business_id, created_by) references public.staff (business_id, id)
);

create unique index campaigns_name on public.campaigns (business_id, lower(name));
create trigger campaigns_actor before insert on public.campaigns
  for each row execute function public.fill_actor('created_by');

-- Who matched and had said yes when it was started; sent_at when the message was opened to send.
create table public.campaign_customers (
  business_id uuid not null references public.businesses (id) on delete cascade,
  campaign_id uuid not null,
  customer_id uuid not null,
  sent_at timestamptz,
  sent_by uuid,
  primary key (campaign_id, customer_id),
  check ((sent_at is null) = (sent_by is null)),
  foreign key (business_id, campaign_id) references public.campaigns (business_id, id),
  foreign key (business_id, customer_id) references public.parties (business_id, id),
  foreign key (business_id, sent_by) references public.staff (business_id, id)
);

-- Consent is checked when a person is added and again when the message is sent.
create or replace function public.campaign_customer_check()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if not exists (
    select 1 from public.parties p
    where p.id = new.customer_id and p.business_id = new.business_id and p.kind = 'customer'
      and p.marketing_consent and p.mobile is not null
  ) then
    raise exception 'This customer has not said yes to messages';
  end if;
  if tg_op = 'INSERT' then
    new.sent_at := null;
    new.sent_by := null;
  else
    new.sent_at := now();
    select s.id into new.sent_by from public.staff s
    where s.user_id = auth.uid() and s.business_id = new.business_id and s.active;
  end if;
  return new;
end;
$$;

create trigger campaign_customers_check before insert or update on public.campaign_customers
  for each row execute function public.campaign_customer_check();
create trigger campaign_customers_kept before update on public.campaign_customers
  for each row execute function public.write_once('sent_at', 'sent_by');

create table public.customer_deletions (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  customer_id uuid not null,
  at timestamptz not null default now(),
  staff_id uuid not null,
  -- Bills kept for tax that no longer count as this person's.
  bill_ids uuid[] not null default '{}',
  foreign key (business_id, customer_id) references public.parties (business_id, id),
  foreign key (business_id, staff_id) references public.staff (business_id, id)
);

-- ---------------------------------------------------------------------------------------------
-- Online orders. A customer has no login: placing and tracking go through server functions that
-- return only safe fields. No table is open to visitors.
-- ---------------------------------------------------------------------------------------------

create table public.online_orders (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  no text not null check (no ~ '^W[2-9A-HJ-NP-Z]{6}$'),
  placed_at timestamptz not null default now(),
  name text not null check (length(name) between 2 and 60),
  mobile text check (mobile ~ '^[6-9][0-9]{9}$'), -- cleared when the customer is deleted
  method text not null check (method in ('store', 'delivery')),
  address text check (length(address) <= 300),
  note text check (length(note) <= 200),
  consent boolean not null default false,
  total bigint not null check (total > 0),
  status text not null default 'new' check (status in ('new', 'accepted', 'out', 'billed', 'rejected', 'cancelled')),
  -- Pairs are kept aside while accepted (until then) or out for delivery.
  hold_location uuid,
  hold_until timestamptz,
  unique (business_id, id),
  unique (business_id, no),
  check ((hold_location is null) = (hold_until is null)),
  check ((status in ('accepted', 'out')) = (hold_location is not null)),
  check (mobile is not null or status in ('billed', 'rejected', 'cancelled')),
  foreign key (business_id, hold_location) references public.locations (business_id, id)
);

create index online_orders_open on public.online_orders (business_id, status, placed_at desc);
create index online_orders_mobile on public.online_orders (business_id, mobile) where mobile is not null;

create table public.online_order_lines (
  business_id uuid not null references public.businesses (id) on delete cascade,
  order_id uuid not null,
  variant_id uuid not null,
  qty integer not null check (qty between 1 and 5),
  price bigint not null check (price >= 0), -- per pair, as agreed when the order was placed
  primary key (order_id, variant_id),
  foreign key (business_id, order_id) references public.online_orders (business_id, id),
  foreign key (business_id, variant_id) references public.variants (business_id, id)
);

create table public.online_order_holds (
  business_id uuid not null references public.businesses (id) on delete cascade,
  order_id uuid not null,
  batch_id uuid not null,
  qty integer not null check (qty > 0),
  primary key (order_id, batch_id),
  foreign key (business_id, order_id) references public.online_orders (business_id, id),
  foreign key (business_id, batch_id) references public.batches (business_id, id)
);

create index online_order_holds_batch on public.online_order_holds (batch_id);

create table public.online_order_events (
  id bigint generated always as identity primary key,
  business_id uuid not null references public.businesses (id) on delete cascade,
  order_id uuid not null,
  at timestamptz not null default now(),
  status text not null,
  staff_id uuid, -- empty when the customer did it
  note text,
  foreign key (business_id, order_id) references public.online_orders (business_id, id),
  foreign key (business_id, staff_id) references public.staff (business_id, id)
);

create index online_order_events_order on public.online_order_events (order_id);

-- ---------------------------------------------------------------------------------------------
-- Where a bill came from. guard_bill_update() keeps these as they were saved.
-- ---------------------------------------------------------------------------------------------

alter table public.bills
  add column channel text not null default 'retail' check (channel in ('retail', 'wholesale', 'order', 'online')),
  add column sales_order_id uuid,
  add column custom_order_id uuid,
  add column online_order_id uuid,
  add column offer_id uuid,
  add constraint bills_channel_order_check check (
    (sales_order_id is not null) = (channel = 'wholesale')
    and (custom_order_id is not null) = (channel = 'order')
    and (online_order_id is not null) = (channel = 'online')
  ),
  -- An invoice that takes no drawer cash may be made while no shift is open.
  alter column shift_id drop not null,
  add constraint bills_shift_check check (channel <> 'retail' or shift_id is not null),
  add foreign key (business_id, sales_order_id) references public.sales_orders (business_id, id),
  add foreign key (business_id, custom_order_id) references public.custom_orders (business_id, id),
  add foreign key (business_id, online_order_id) references public.online_orders (business_id, id),
  add foreign key (business_id, offer_id) references public.offers (business_id, id);

create index bills_sales_order on public.bills (sales_order_id) where sales_order_id is not null;
create unique index bills_one_per_custom_order on public.bills (custom_order_id)
  where custom_order_id is not null and status <> 'cancelled';
create unique index bills_one_per_online_order on public.bills (online_order_id)
  where online_order_id is not null and status <> 'cancelled';

create or replace function public.dispatch_matches_bill()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if not exists (select 1 from public.bills b where b.id = new.bill_id and b.sales_order_id = new.order_id) then
    raise exception 'This invoice is not for this order';
  end if;
  return new;
end;
$$;

create trigger dispatches_bill before insert on public.dispatches
  for each row execute function public.dispatch_matches_bill();

-- ---------------------------------------------------------------------------------------------
-- Staff: attendance, targets and pay
-- ---------------------------------------------------------------------------------------------

create table public.attendance_punches (
  id uuid primary key,
  business_id uuid not null references public.businesses (id) on delete cascade,
  staff_id uuid not null,
  day date not null, -- a late evening can end after midnight and still belongs to its day
  kind text not null check (kind in ('in', 'out')),
  at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (staff_id, day, kind),
  check (public.ist_day(at) - day between 0 and 1),
  check (kind = 'out' or public.ist_day(at) = day),
  foreign key (business_id, staff_id) references public.staff (business_id, id)
);

create or replace function public.punch_before_insert()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  -- Only a counter may send an earlier time, because it may have been offline. A person's own login
  -- is always "now", so nobody fills in their own past days.
  if auth.uid() is not null and coalesce(public.member_role(new.business_id), '') <> 'device' then
    new.at := now();
  elsif new.at > now() + interval '5 minutes' or new.at < now() - interval '7 days' then
    raise exception 'The time must be within the last 7 days';
  end if;
  new.created_at := now(); -- shows a punch that was sent late
  if new.kind = 'out' and not exists (
    select 1 from public.attendance_punches p
    where p.staff_id = new.staff_id and p.day = new.day and p.kind = 'in'
      and p.at <= new.at and p.at > new.at - interval '18 hours'
  ) then
    raise exception 'Check in first';
  end if;
  return new;
end;
$$;

create trigger attendance_punches_actor before insert on public.attendance_punches
  for each row execute function public.fill_actor('staff_id');
create trigger attendance_punches_check before insert on public.attendance_punches
  for each row execute function public.punch_before_insert();

-- Replaces what the punches say for one day. The newest one counts; older ones are kept.
create table public.attendance_corrections (
  id uuid primary key,
  business_id uuid not null references public.businesses (id) on delete cascade,
  staff_id uuid not null,
  day date not null,
  status text not null check (status in ('present', 'half', 'absent')),
  late boolean not null default false,
  reason text not null check (length(trim(reason)) >= 3),
  corrected_by uuid not null,
  at timestamptz not null default now(),
  check (not late or status <> 'absent'),
  foreign key (business_id, staff_id) references public.staff (business_id, id),
  foreign key (business_id, corrected_by) references public.staff (business_id, id)
);

create index attendance_corrections_staff on public.attendance_corrections (staff_id, day);

create table public.staff_targets (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  staff_id uuid not null,
  month date not null check (extract(day from month) = 1),
  amount bigint not null check (amount >= 0),
  unique (staff_id, month),
  foreign key (business_id, staff_id) references public.staff (business_id, id)
);

create table public.staff_pay_terms (
  id uuid primary key,
  business_id uuid not null references public.businesses (id) on delete cascade,
  staff_id uuid not null,
  monthly bigint not null check (monthly > 0),
  from_month date not null check (extract(day from from_month) = 1),
  joined_on date,
  set_by uuid not null,
  at timestamptz not null default now(),
  foreign key (business_id, staff_id) references public.staff (business_id, id),
  foreign key (business_id, set_by) references public.staff (business_id, id)
);

create index staff_pay_terms_staff on public.staff_pay_terms (staff_id, from_month);

create table public.salary_runs (
  id uuid primary key,
  business_id uuid not null references public.businesses (id) on delete cascade,
  no integer not null, -- shared with staff advances, so the drawer list needs no names
  staff_id uuid not null,
  month date not null check (extract(day from month) = 1),
  paid_at timestamptz not null default now(),
  paid_by uuid not null,
  monthly bigint not null check (monthly >= 0),
  attendance jsonb not null, -- days present, half, away, late, not yet joined
  cut bigint not null check (cut >= 0),
  incentive bigint not null,
  bonus bigint not null check (bonus >= 0),
  bonus_note text not null default '',
  earned bigint not null check (earned >= 0),
  advance_cut bigint not null check (advance_cut >= 0),
  net bigint not null check (net >= 0),
  paid_from text not null check (paid_from in ('drawer', 'outside', 'upi')),
  sales bigint not null,
  pairs integer not null,
  reversed_at timestamptz,
  reversed_by uuid,
  reverse_reason text,
  unique (business_id, id),
  check (earned = greatest(0, monthly - cut + incentive) + bonus),
  check (net = earned - advance_cut),
  check (bonus = 0 or length(trim(bonus_note)) > 0),
  check ((reversed_at is null) = (reversed_by is null)),
  check (reversed_at is null or length(trim(reverse_reason)) >= 3),
  foreign key (business_id, staff_id) references public.staff (business_id, id),
  foreign key (business_id, paid_by) references public.staff (business_id, id),
  foreign key (business_id, reversed_by) references public.staff (business_id, id)
);

-- One salary per person per month, unless the earlier one was undone.
create unique index salary_runs_once on public.salary_runs (staff_id, month) where reversed_at is null;
create trigger salary_runs_assign_no before insert on public.salary_runs
  for each row execute function public.assign_number('staff_payment');
create trigger salary_runs_kept before update on public.salary_runs
  for each row execute function public.write_once('reversed_at', 'reversed_by', 'reverse_reason');

-- A paid month is closed for attendance and for the salary itself.
create or replace function public.paid_month_closed()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_row jsonb := to_jsonb(new);
begin
  if tg_table_name = 'attendance_corrections' then
    if (v_row ->> 'day')::date > public.ist_day(now()) then
      raise exception 'Choose a day up to today';
    end if;
    if exists (select 1 from public.salary_runs r
               where r.staff_id = new.staff_id and r.reversed_at is null
                 and r.month = date_trunc('month', (v_row ->> 'day')::date::timestamp)::date) then
      raise exception 'The salary of this month is already paid';
    end if;
  elsif exists (select 1 from public.salary_runs r
                where r.staff_id = new.staff_id and r.reversed_at is null
                  and r.month >= (v_row ->> 'from_month')::date) then
    raise exception 'A salary from this month on is already paid';
  end if;
  return new;
end;
$$;

create trigger attendance_corrections_actor before insert on public.attendance_corrections
  for each row execute function public.fill_actor('corrected_by');
create trigger attendance_corrections_check before insert on public.attendance_corrections
  for each row execute function public.paid_month_closed();
create trigger staff_pay_terms_actor before insert on public.staff_pay_terms
  for each row execute function public.fill_actor('set_by');
create trigger staff_pay_terms_check before insert on public.staff_pay_terms
  for each row execute function public.paid_month_closed();

create trigger module_settings_actor before insert or update on public.module_settings
  for each row execute function public.fill_actor('updated_by');
create trigger offers_actor before insert or update on public.offers
  for each row execute function public.fill_actor('created_by');

-- ---------------------------------------------------------------------------------------------
-- Audit and immutability
-- ---------------------------------------------------------------------------------------------

do $$
declare
  t text;
begin
  -- Orders of customers are not copied here: they hold names and addresses, which must be erasable,
  -- and they keep their own history.
  foreach t in array array[
    'module_settings', 'vouchers', 'voucher_lines', 'offers', 'sales_returns', 'credit_notes', 'credit_note_uses',
    'stock_counts', 'lot_corrections', 'transfers', 'transfer_lots', 'vendor_orders', 'debit_notes',
    'price_list_rates', 'sales_orders', 'dispatches', 'karigar_jobs', 'karigar_receipts', 'material_moves',
    'customer_deletions', 'attendance_corrections', 'staff_targets', 'staff_pay_terms', 'salary_runs'
  ] loop
    execute format('create trigger %I after insert or update or delete on public.%I
                    for each row execute function public.audit_row()', 'audit_' || t, t);
  end loop;

  -- Saved once, never changed.
  foreach t in array array[
    'vouchers', 'voucher_lines', 'sales_returns', 'sales_return_lines', 'credit_notes', 'credit_note_uses',
    'stock_counts', 'stock_count_lines', 'stock_count_lots', 'lot_corrections', 'transfer_lines', 'transfer_lots',
    'debit_notes', 'debit_note_lines', 'sales_order_lines', 'dispatch_cartons', 'custom_order_events',
    'karigar_receipts', 'karigar_receipt_lines', 'material_moves', 'customer_consents', 'customer_deletions',
    'attendance_punches', 'attendance_corrections', 'staff_pay_terms'
  ] loop
    execute format('create trigger %I before update or delete on public.%I
                    for each row execute function public.forbid_change()', t || '_frozen', t);
  end loop;
  foreach t in array array['salary_runs', 'transfers', 'sales_orders', 'dispatches', 'karigar_jobs', 'custom_orders'] loop
    execute format('create trigger %I before delete on public.%I
                    for each row execute function public.forbid_change()', t || '_no_delete', t);
  end loop;
  foreach t in array array[
    'vouchers', 'voucher_lines', 'sales_returns', 'sales_return_lines', 'credit_notes', 'credit_note_uses',
    'stock_count_lots', 'transfer_lots', 'debit_note_lines', 'material_moves', 'salary_runs'
  ] loop
    execute format('create trigger %I before truncate on public.%I
                    for each statement execute function public.forbid_change()', t || '_no_truncate', t);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Row-level security: who reads
-- ---------------------------------------------------------------------------------------------

do $$
declare
  t text;
  -- Everyone who runs the shop, the counter included.
  v_shop text[] := array[
    'module_settings', 'offers', 'sales_returns', 'sales_return_lines', 'credit_notes', 'credit_note_uses',
    'transfers', 'transfer_lines', 'transfer_lots', 'reorder_minimums', 'custom_orders', 'custom_order_items',
    'custom_order_events', 'online_orders', 'online_order_lines', 'online_order_holds', 'online_order_events',
    'attendance_punches', 'attendance_corrections'
  ];
  -- Costs, margins, bank and vendors: the office only.
  v_office text[] := array[
    'vouchers', 'voucher_lines', 'bank_statement_lines', 'stock_counts', 'stock_count_lines', 'stock_count_lots',
    'lot_corrections', 'vendor_orders', 'vendor_order_lines', 'debit_notes', 'debit_note_lines', 'price_list_rates',
    'sales_orders', 'sales_order_lines', 'dispatches', 'dispatch_cartons', 'materials', 'karigar_jobs',
    'karigar_job_lines', 'karigar_receipts', 'karigar_receipt_lines', 'material_moves'
  ];
  -- The accountant and the CA need returns for GST as well.
  v_books text[] := array['sales_returns', 'sales_return_lines', 'credit_notes', 'credit_note_uses'];
  v_senior text[] := array['customer_consents', 'campaigns', 'campaign_customers', 'customer_deletions'];
  v_pay text[] := array['staff_targets', 'staff_pay_terms', 'salary_runs'];
begin
  foreach t in array v_shop || v_office || v_senior || v_pay loop
    execute format('alter table public.%I enable row level security', t);
    -- Read-only for every login until a policy and a grant below say otherwise.
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
  foreach t in array v_shop loop
    execute format($p$create policy %I on public.%I for select to authenticated
      using (business_id in (select public.my_businesses_as(array['owner', 'manager', 'device'])))$p$, t || '_read', t);
  end loop;
  foreach t in array v_office loop
    execute format($p$create policy %I on public.%I for select to authenticated
      using (business_id in (select public.my_businesses_as(array['owner', 'manager', 'accountant', 'ca'])))$p$, t || '_read', t);
  end loop;
  foreach t in array v_books loop
    execute format($p$create policy %I on public.%I for select to authenticated
      using (business_id in (select public.my_businesses_as(array['accountant', 'ca'])))$p$, t || '_books_read', t);
  end loop;
  foreach t in array v_senior loop
    execute format($p$create policy %I on public.%I for select to authenticated
      using (business_id in (select public.my_businesses_as(array['owner', 'manager'])))$p$, t || '_read', t);
  end loop;
  foreach t in array v_pay loop
    execute format($p$create policy %I on public.%I for select to authenticated
      using (business_id in (select public.my_businesses_as(array['owner']))
             or staff_id in (select public.my_staff_ids()))$p$, t || '_read', t);
  end loop;
end;
$$;

revoke all on public.credit_note_balances, public.stock_on_the_way from anon, authenticated;
grant select on public.credit_note_balances, public.stock_on_the_way to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Who writes directly: only plain lists and settings, where one row is the whole record
-- ---------------------------------------------------------------------------------------------

-- Attendance and incentive rules are a promise about pay, so they are the owner's.
grant insert, update on public.module_settings to authenticated;
create policy module_settings_insert on public.module_settings for insert to authenticated
  with check (business_id in (select public.my_businesses_as(array['owner']))
              or (module <> 'team' and business_id in (select public.my_businesses_as(array['manager']))));
create policy module_settings_update on public.module_settings for update to authenticated
  using (business_id in (select public.my_businesses_as(array['owner']))
         or (module <> 'team' and business_id in (select public.my_businesses_as(array['manager']))))
  with check (business_id in (select public.my_businesses_as(array['owner']))
              or (module <> 'team' and business_id in (select public.my_businesses_as(array['manager']))));

grant insert, update on public.offers to authenticated;
create policy offers_insert on public.offers for insert to authenticated
  with check (business_id in (select public.my_businesses_as(array['owner'])));
create policy offers_update on public.offers for update to authenticated
  using (business_id in (select public.my_businesses_as(array['owner'])))
  with check (business_id in (select public.my_businesses_as(array['owner'])));

grant insert, update, delete on public.reorder_minimums to authenticated;
create policy reorder_minimums_write on public.reorder_minimums for all to authenticated
  using (business_id in (select public.my_businesses_as(array['owner', 'manager'])))
  with check (business_id in (select public.my_businesses_as(array['owner', 'manager'])));

grant insert on public.materials to authenticated;
create policy materials_insert on public.materials for insert to authenticated
  with check (business_id in (select public.my_businesses_as(array['owner', 'manager'])));

grant insert, delete on public.bank_statement_lines to authenticated;
create policy bank_lines_insert on public.bank_statement_lines for insert to authenticated
  with check (business_id in (select public.my_businesses_as(array['owner', 'accountant'])));
create policy bank_lines_delete on public.bank_statement_lines for delete to authenticated
  using (business_id in (select public.my_businesses_as(array['owner', 'accountant'])));

-- Transport details arrive after the goods have left.
grant update (lr_no, vehicle_no, eway_no) on public.dispatches to authenticated;
create policy dispatches_transport on public.dispatches for update to authenticated
  using (business_id in (select public.my_businesses_as(array['owner', 'manager'])))
  with check (business_id in (select public.my_businesses_as(array['owner', 'manager'])));

grant insert on public.customer_consents to authenticated;
create policy customer_consents_insert on public.customer_consents for insert to authenticated
  with check (business_id in (select public.my_businesses_as(array['owner', 'manager', 'device'])));

grant insert on public.campaigns, public.campaign_customers to authenticated;
grant update (sent_at) on public.campaign_customers to authenticated;
create policy campaigns_insert on public.campaigns for insert to authenticated
  with check (business_id in (select public.my_businesses_as(array['owner', 'manager'])));
create policy campaign_customers_insert on public.campaign_customers for insert to authenticated
  with check (business_id in (select public.my_businesses_as(array['owner', 'manager'])));
create policy campaign_customers_send on public.campaign_customers for update to authenticated
  using (business_id in (select public.my_businesses_as(array['owner', 'manager'])))
  with check (business_id in (select public.my_businesses_as(array['owner', 'manager'])));

-- A counter device sends the punch of the person whose PIN is active; a login punches for itself.
grant insert on public.attendance_punches, public.attendance_corrections to authenticated;
create policy punches_insert on public.attendance_punches for insert to authenticated
  with check (business_id in (select public.my_businesses_as(array['owner', 'manager', 'device'])));
create policy corrections_insert on public.attendance_corrections for insert to authenticated
  with check (business_id in (select public.my_businesses_as(array['owner']))
              or (business_id in (select public.my_businesses_as(array['manager']))
                  and staff_id not in (select public.my_staff_ids())));

grant insert, update on public.staff_targets to authenticated;
create policy staff_targets_insert on public.staff_targets for insert to authenticated
  with check (business_id in (select public.my_businesses_as(array['owner'])));
create policy staff_targets_update on public.staff_targets for update to authenticated
  using (business_id in (select public.my_businesses_as(array['owner'])))
  with check (business_id in (select public.my_businesses_as(array['owner'])));

grant insert on public.staff_pay_terms to authenticated;
create policy staff_pay_terms_insert on public.staff_pay_terms for insert to authenticated
  with check (business_id in (select public.my_businesses_as(array['owner'])));

-- A counter may add a walk-in customer, still with no credit and no business terms.
drop policy parties_insert on public.parties;
create policy parties_insert on public.parties for insert to authenticated
  with check (
    public.member_role(business_id) in ('owner', 'manager')
    or (
      (select d.business_id from public.current_device() d) = business_id
      and kind = 'customer' and credit_limit = 0 and credit_days = 0 and price_list = 'retail'
      and broker_id is null and erased_at is null
    )
  );

-- The shop hears about a new online order at once (Supabase Realtime).
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.online_orders;
  end if;
end;
$$;
