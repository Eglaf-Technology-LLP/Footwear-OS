-- Footwear OS: core schema.
--
-- Rules this schema enforces (see docs/decisions.md):
--   * Multi-tenant from day one: every row carries business_id, row-level security isolates
--     businesses, and composite foreign keys (business_id, id) stop a row in one business from
--     pointing at a row in another.
--   * Money is bigint paise.
--   * Stock is the sum of stock_movements; nothing overwrites a stock number.
--   * Bills are never edited or deleted; a bill is cancelled with a reason and stock comes back
--     through a reversing movement. Bills, lines, payments and stock are written only by the
--     security-definer functions in the next migration, which recompute every amount on the
--     server and re-check the price rules.
--   * A counter device logs in as itself. Staff at the counter identify with a PIN, which only
--     says who is selling. Approvals and cancellations come from an owner's or manager's own
--     login, never from a device.
--   * Every change to sensitive tables lands in audit_events, which nobody can edit or delete.

create schema if not exists extensions;
create extension if not exists pg_trgm with schema extensions;

-- ---------------------------------------------------------------------------------------------
-- Tenancy
-- ---------------------------------------------------------------------------------------------

create table public.businesses (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  -- Changed only by the billing system (service role); owners can edit name and settings.
  plan text not null default 'free' check (plan in ('free', 'shop', 'business', 'chain')),
  -- tax classes, price code word, default price mode, cash-out limit
  settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table public.business_members (
  business_id uuid not null references public.businesses (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('owner', 'manager', 'accountant', 'ca', 'device')),
  created_at timestamptz not null default now(),
  primary key (business_id, user_id)
);

-- Helpers used by policies and functions. Security definer so policies can call them without
-- recursing into business_members' own RLS. They only reveal the caller's own memberships.
create or replace function public.my_business_ids()
returns setof uuid
language sql stable security definer set search_path = public
as $$
  select m.business_id from public.business_members m where m.user_id = auth.uid();
$$;

create or replace function public.is_member(p_business uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.business_members m
    where m.business_id = p_business and m.user_id = auth.uid()
  );
$$;

create or replace function public.member_role(p_business uuid)
returns text
language sql stable security definer set search_path = public
as $$
  select m.role from public.business_members m
  where m.business_id = p_business and m.user_id = auth.uid();
$$;

-- Per-business running numbers (variant numbers and lot numbers printed in tag barcodes).
create table public.business_counters (
  business_id uuid not null references public.businesses (id) on delete cascade,
  name text not null,
  value bigint not null default 0,
  primary key (business_id, name)
);

create or replace function public.bump_counter(p_business uuid, p_name text)
returns bigint
language plpgsql security definer set search_path = public
as $$
declare
  v bigint;
begin
  insert into public.business_counters as c (business_id, name, value)
  values (p_business, p_name, 1)
  on conflict (business_id, name) do update set value = c.value + 1
  returning c.value into v;
  return v;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Firms, locations, staff, devices
-- ---------------------------------------------------------------------------------------------

create table public.firms (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  legal_name text not null,
  gstin text check (gstin is null or gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  state_code text not null check (state_code ~ '^[0-9]{2}$'),
  is_composition boolean not null default false,
  created_at timestamptz not null default now(),
  unique (business_id, id)
);

create table public.locations (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  firm_id uuid not null,
  name text not null,
  kind text not null check (kind in ('store', 'godown', 'wholesale', 'stall')),
  code text not null check (code ~ '^[A-Z0-9]{1,3}$'),
  address text,
  created_at timestamptz not null default now(),
  unique (business_id, id),
  unique (business_id, code),
  foreign key (business_id, firm_id) references public.firms (business_id, id)
);

create table public.staff (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  name text not null,
  mobile text check (mobile is null or mobile ~ '^[6-9][0-9]{9}$'),
  role text not null check (role in ('owner', 'manager', 'cashier', 'salesperson', 'godown', 'accountant')),
  -- The counter PIN says who is selling; it never authorises anything. Salted SHA-256, set by
  -- set_staff_pin(), hidden from clients except a counter device (counter_staff()).
  pin_salt text,
  pin_hash text,
  has_pin boolean generated always as (pin_hash is not null) stored,
  -- Highest discount this person may give without approval, as a percent of list price.
  -- Applies to everyone at the counter, the owner included.
  max_discount_percent numeric(5, 2) not null default 0 check (max_discount_percent between 0 and 100),
  active boolean not null default true,
  -- The person's own login (owner and manager apps). Approvals come only from such a login.
  user_id uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (business_id, id)
);

create unique index staff_one_per_login on public.staff (business_id, user_id) where user_id is not null;

create table public.devices (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  location_id uuid not null,
  name text not null,
  -- GST invoice series of this device, e.g. S1C2 (store 1, counter 2).
  series_prefix text not null check (series_prefix ~ '^[A-Z0-9]{1,5}$'),
  approved boolean not null default false,
  -- The device's own login. One login drives one device.
  auth_user_id uuid unique references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (business_id, id),
  unique (business_id, series_prefix),
  foreign key (business_id, location_id) references public.locations (business_id, id)
);

-- The approved counter device the caller is logged in as (all fields null when not a device).
create or replace function public.current_device()
returns public.devices
language sql stable security definer set search_path = public
as $$
  select d.*
  from public.devices d
  join public.business_members m
    on m.business_id = d.business_id and m.user_id = d.auth_user_id and m.role = 'device'
  where d.auth_user_id = auth.uid() and d.approved;
$$;

-- Who may run the shop in this business: an owner or manager login, or one of its devices.
create or replace function public.is_operator(p_business uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select coalesce(public.member_role(p_business) in ('owner', 'manager'), false)
      or coalesce((select d.business_id from public.current_device() d) = p_business, false);
$$;

create or replace function public.cash_out_limit(p_business uuid)
returns bigint
language sql stable security definer set search_path = public
as $$
  select coalesce((b.settings ->> 'cash_out_limit')::bigint, 200000) from public.businesses b where b.id = p_business;
$$;

-- ---------------------------------------------------------------------------------------------
-- Catalog: design -> variant (size, colour) -> batch (one purchase lot of a variant)
-- ---------------------------------------------------------------------------------------------

create table public.designs (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  design_no text not null,
  name text not null,
  brand text,
  category text not null,
  occasion text,
  material text,
  hsn text not null default '6403' check (hsn ~ '^[0-9]{4,8}$'),
  -- Key into businesses.settings->'tax_classes', e.g. 'footwear' (price slab) or 'accessory_18'.
  tax_class text not null default 'footwear',
  photos text[] not null default '{}',
  -- Synonyms for typo-tolerant Hinglish search: juti jutti mojari mojdi kaali laal
  search_terms text not null default '',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (business_id, id),
  unique (business_id, design_no)
);

create index designs_search_trgm on public.designs
  using gin ((name || ' ' || design_no || ' ' || search_terms) extensions.gin_trgm_ops);

create table public.variants (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  design_id uuid not null,
  -- Assigned by trigger from business_counters; printed in the tag barcode.
  variant_no integer not null check (variant_no between 1 and 999999),
  size text not null,
  colour text not null default '',
  list_price bigint not null check (list_price >= 0),
  mrp bigint not null check (mrp >= list_price),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (business_id, id),
  unique (business_id, variant_no),
  unique (design_id, size, colour),
  foreign key (business_id, design_id) references public.designs (business_id, id) on delete cascade
);

create index variants_design on public.variants (design_id);

-- ---------------------------------------------------------------------------------------------
-- Parties: customers, retailers, vendors, karigar, brokers, transporters
-- ---------------------------------------------------------------------------------------------

create table public.parties (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  kind text not null check (kind in ('customer', 'retailer', 'vendor', 'karigar', 'broker', 'transporter')),
  name text not null,
  mobile text check (mobile is null or mobile ~ '^[6-9][0-9]{9}$'),
  gstin text check (gstin is null or gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  state_code text check (state_code is null or state_code ~ '^[0-9]{2}$'),
  credit_limit bigint not null default 0 check (credit_limit >= 0),
  price_list text not null default 'retail',
  -- DPDP Act: marketing only with a recorded, affirmative opt-in.
  marketing_consent boolean not null default false,
  consent_at timestamptz,
  created_at timestamptz not null default now(),
  unique (business_id, id),
  check (not marketing_consent or consent_at is not null)
);

create unique index parties_mobile on public.parties (business_id, kind, mobile) where mobile is not null;

-- ---------------------------------------------------------------------------------------------
-- Purchases and batches
-- ---------------------------------------------------------------------------------------------

create table public.purchases (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  location_id uuid not null,
  vendor_id uuid,
  kind text not null default 'purchase' check (kind in ('purchase', 'opening', 'job_work', 'consignment')),
  -- Assigned by trigger; every pair from this purchase carries it in its tag barcode.
  lot_no integer not null check (lot_no between 1 and 99999),
  vendor_bill_no text,
  bill_date date not null default current_date,
  freight bigint not null default 0 check (freight >= 0),
  packing bigint not null default 0 check (packing >= 0),
  other_charges bigint not null default 0 check (other_charges >= 0),
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (business_id, id),
  unique (business_id, lot_no),
  foreign key (business_id, location_id) references public.locations (business_id, id),
  foreign key (business_id, vendor_id) references public.parties (business_id, id),
  foreign key (business_id, created_by) references public.staff (business_id, id)
);

create table public.batches (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  variant_id uuid not null,
  purchase_id uuid not null,
  -- Copied from the purchase by trigger.
  lot_no integer not null,
  received_at timestamptz not null default now(),
  landed_cost bigint not null check (landed_cost >= 0),
  mrp bigint not null check (mrp >= 0),
  floor_price bigint not null check (floor_price >= 0),
  qty_received integer not null check (qty_received > 0),
  created_at timestamptz not null default now(),
  unique (business_id, id),
  unique (business_id, variant_id, lot_no),
  check (floor_price <= mrp),
  foreign key (business_id, variant_id) references public.variants (business_id, id),
  foreign key (business_id, purchase_id) references public.purchases (business_id, id)
);

create index batches_variant on public.batches (variant_id);

-- ---------------------------------------------------------------------------------------------
-- Stock: append-only movements. Stock may go negative when counters sell offline; reports
-- flag it instead of refusing a sale that already happened.
-- ---------------------------------------------------------------------------------------------

create table public.stock_movements (
  id bigint generated always as identity primary key,
  business_id uuid not null references public.businesses (id) on delete cascade,
  location_id uuid not null,
  batch_id uuid not null,
  qty integer not null check (qty <> 0),
  reason text not null check (reason in (
    'opening', 'purchase', 'sale', 'sale_return', 'transfer_out', 'transfer_in', 'adjustment', 'damage'
  )),
  ref_id uuid,
  staff_id uuid,
  created_at timestamptz not null default now(),
  foreign key (business_id, location_id) references public.locations (business_id, id),
  foreign key (business_id, batch_id) references public.batches (business_id, id),
  foreign key (business_id, staff_id) references public.staff (business_id, id)
);

create index stock_movements_batch on public.stock_movements (business_id, location_id, batch_id);

create view public.stock_levels with (security_invoker = true) as
select m.business_id, m.location_id, m.batch_id, b.variant_id, sum(m.qty)::integer as qty
from public.stock_movements m
join public.batches b on b.id = m.batch_id
group by m.business_id, m.location_id, m.batch_id, b.variant_id;

-- ---------------------------------------------------------------------------------------------
-- Approvals: discount above limit, price below floor, bill discount, bill cancellation.
-- A counter asks; an owner or manager decides from their own login (decide_approval).
-- ---------------------------------------------------------------------------------------------

create table public.approval_requests (
  id uuid primary key, -- made on the device
  business_id uuid not null references public.businesses (id) on delete cascade,
  location_id uuid not null,
  device_id uuid,
  requested_by uuid not null,
  approver_role text not null check (approver_role in ('manager', 'owner')),
  reason text not null check (reason in (
    'over_limit', 'below_floor', 'bill_discount', 'cancel_bill', 'return_without_bill'
  )),
  batch_id uuid,
  bill_id uuid,
  -- Pairs covered by a price approval.
  qty integer not null default 1 check (qty > 0),
  -- Set by trigger from the catalog for price requests; the bill's list total for bill discounts.
  list_price bigint,
  floor_price bigint,
  -- Price requests: price per pair asked. Bill discount: discount amount asked.
  asked_price bigint check (asked_price is null or asked_price >= 0),
  -- Reason typed at the counter (cancellations).
  note text,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'countered', 'expired')),
  decided_price bigint,
  decided_by uuid,
  decided_at timestamptz,
  expires_at timestamptz not null default now() + interval '5 minutes',
  created_at timestamptz not null default now(),
  unique (business_id, id),
  check (status in ('pending', 'expired') or (decided_by is not null and decided_at is not null)),
  check (status not in ('approved', 'countered') or reason = 'cancel_bill' or decided_price is not null),
  foreign key (business_id, location_id) references public.locations (business_id, id),
  foreign key (business_id, device_id) references public.devices (business_id, id),
  foreign key (business_id, requested_by) references public.staff (business_id, id),
  foreign key (business_id, decided_by) references public.staff (business_id, id),
  foreign key (business_id, batch_id) references public.batches (business_id, id)
);

create index approval_requests_pending on public.approval_requests (business_id, status);

-- The server, not the client, fills in prices, expiry and the decision fields.
create or replace function public.approval_before_insert()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_device public.devices%rowtype := public.current_device();
begin
  new.status := 'pending';
  new.decided_price := null;
  new.decided_by := null;
  new.decided_at := null;
  new.created_at := now();
  new.expires_at := now() + interval '5 minutes';
  if v_device.id is not null then
    new.device_id := v_device.id;
    new.location_id := v_device.location_id;
  end if;

  perform 1 from public.staff where id = new.requested_by and business_id = new.business_id and active;
  if not found then
    raise exception 'Unknown or inactive staff member';
  end if;

  if new.reason in ('over_limit', 'below_floor') then
    select least(v.list_price, b.mrp), b.floor_price into new.list_price, new.floor_price
    from public.batches b
    join public.variants v on v.id = b.variant_id
    where b.id = new.batch_id and b.business_id = new.business_id;
    if not found then
      raise exception 'A price approval needs a batch of this business';
    end if;
    if new.asked_price is null then
      raise exception 'A price approval needs the asked price';
    end if;
    new.bill_id := null;
  elsif new.reason = 'bill_discount' then
    if coalesce(new.asked_price, 0) <= 0 or coalesce(new.list_price, 0) <= 0 then
      raise exception 'A bill discount approval needs the discount and the bill''s list total';
    end if;
    new.batch_id := null;
    new.bill_id := null;
    new.floor_price := null;
  elsif new.reason = 'cancel_bill' then
    perform 1 from public.bills where id = new.bill_id and business_id = new.business_id and status <> 'cancelled';
    if not found then
      raise exception 'There is no open bill to cancel';
    end if;
    if length(trim(coalesce(new.note, ''))) < 3 then
      raise exception 'Give a reason for cancelling';
    end if;
    new.batch_id := null;
    new.asked_price := null;
    new.list_price := null;
    new.floor_price := null;
  end if;
  return new;
end;
$$;

create trigger approval_requests_fill before insert on public.approval_requests
  for each row execute function public.approval_before_insert();

-- ---------------------------------------------------------------------------------------------
-- Shifts and cash
-- ---------------------------------------------------------------------------------------------

create table public.shifts (
  id uuid primary key, -- made on the device
  business_id uuid not null references public.businesses (id) on delete cascade,
  location_id uuid not null,
  device_id uuid not null,
  opened_by uuid not null,
  opened_at timestamptz not null default now(),
  opening_float bigint not null check (opening_float >= 0),
  closed_by uuid,
  closed_at timestamptz,
  note_counts jsonb,
  coins bigint,
  counted bigint,
  expected bigint,
  difference bigint,
  unique (business_id, id),
  check ((closed_at is null) = (closed_by is null)),
  foreign key (business_id, location_id) references public.locations (business_id, id),
  foreign key (business_id, device_id) references public.devices (business_id, id),
  foreign key (business_id, opened_by) references public.staff (business_id, id),
  foreign key (business_id, closed_by) references public.staff (business_id, id)
);

create unique index shifts_one_open_per_device on public.shifts (device_id) where closed_at is null;

create table public.cash_movements (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  shift_id uuid not null,
  kind text not null check (kind in ('in', 'out')),
  amount bigint not null check (amount > 0),
  reason text not null check (length(trim(reason)) > 0),
  staff_id uuid not null,
  created_at timestamptz not null default now(),
  foreign key (business_id, shift_id) references public.shifts (business_id, id),
  foreign key (business_id, staff_id) references public.staff (business_id, id)
);

create index cash_movements_shift on public.cash_movements (shift_id);

-- ---------------------------------------------------------------------------------------------
-- Bills
-- ---------------------------------------------------------------------------------------------

create table public.bills (
  id uuid primary key, -- made on the device, so a retried sync never creates a second bill
  business_id uuid not null references public.businesses (id) on delete cascade,
  firm_id uuid not null,
  location_id uuid not null,
  device_id uuid not null,
  shift_id uuid not null,
  bill_no text not null check (length(bill_no) <= 16 and bill_no ~ '^[A-Z0-9/-]+$'),
  fy text not null check (fy ~ '^[0-9]{4}$'),
  billed_at timestamptz not null,
  customer_id uuid,
  customer_mobile text check (customer_mobile is null or customer_mobile ~ '^[6-9][0-9]{9}$'),
  doc_type text not null check (doc_type in ('tax_invoice', 'bill_of_supply')),
  price_mode text not null check (price_mode in ('inclusive', 'exclusive')),
  inter_state boolean not null default false,
  list_total bigint not null,
  line_discount bigint not null check (line_discount >= 0),
  bill_discount bigint not null check (bill_discount >= 0),
  taxable bigint not null,
  tax bigint not null,
  cgst bigint not null,
  sgst bigint not null,
  igst bigint not null,
  round_off bigint not null check (abs(round_off) < 100),
  total bigint not null check (total >= 0),
  approval_id uuid, -- approval for a bill-level discount
  status text not null default 'paid' check (status in ('paid', 'credit', 'cancelled')),
  cancel_reason text,
  cancelled_by uuid,
  cancelled_at timestamptz,
  created_by uuid not null,
  synced_at timestamptz not null default now(),
  unique (business_id, id),
  unique (business_id, bill_no),
  check (cgst + sgst + igst = tax),
  check (status <> 'cancelled' or (cancel_reason is not null and cancelled_by is not null and cancelled_at is not null)),
  foreign key (business_id, firm_id) references public.firms (business_id, id),
  foreign key (business_id, location_id) references public.locations (business_id, id),
  foreign key (business_id, device_id) references public.devices (business_id, id),
  foreign key (business_id, shift_id) references public.shifts (business_id, id),
  foreign key (business_id, customer_id) references public.parties (business_id, id),
  foreign key (business_id, approval_id) references public.approval_requests (business_id, id),
  foreign key (business_id, cancelled_by) references public.staff (business_id, id),
  foreign key (business_id, created_by) references public.staff (business_id, id)
);

create index bills_business_date on public.bills (business_id, billed_at desc);
create index bills_shift on public.bills (shift_id);
create index bills_customer on public.bills (customer_id) where customer_id is not null;
-- A bill discount approval covers one bill.
create unique index bills_one_per_approval on public.bills (approval_id) where approval_id is not null;

alter table public.approval_requests
  add foreign key (business_id, bill_id) references public.bills (business_id, id);

create table public.bill_lines (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  bill_id uuid not null,
  line_no smallint not null check (line_no > 0),
  batch_id uuid not null,
  qty integer not null check (qty > 0),
  mrp bigint not null,
  list_price bigint not null,
  unit_price bigint not null check (unit_price >= 0),
  bill_discount_share bigint not null default 0 check (bill_discount_share >= 0),
  gst_rate numeric(5, 2) not null,
  taxable bigint not null,
  tax bigint not null,
  gross bigint not null,
  landed_cost bigint not null,
  salesperson_id uuid not null,
  approval_id uuid,
  unique (bill_id, line_no),
  check (unit_price <= mrp),
  foreign key (business_id, bill_id) references public.bills (business_id, id),
  foreign key (business_id, batch_id) references public.batches (business_id, id),
  foreign key (business_id, salesperson_id) references public.staff (business_id, id),
  foreign key (business_id, approval_id) references public.approval_requests (business_id, id)
);

create index bill_lines_bill on public.bill_lines (bill_id);
create index bill_lines_batch on public.bill_lines (batch_id);
create index bill_lines_salesperson on public.bill_lines (business_id, salesperson_id);
-- A price approval covers one line, once, even when two counters sync at the same moment.
create unique index bill_lines_one_per_approval on public.bill_lines (approval_id) where approval_id is not null;

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  bill_id uuid,
  party_id uuid,
  shift_id uuid,
  mode text not null check (mode in ('cash', 'upi', 'card', 'credit_note')),
  amount bigint not null check (amount > 0),
  reference text,
  matched boolean not null default false,
  created_at timestamptz not null default now(),
  foreign key (business_id, bill_id) references public.bills (business_id, id),
  foreign key (business_id, party_id) references public.parties (business_id, id),
  foreign key (business_id, shift_id) references public.shifts (business_id, id)
);

create index payments_bill on public.payments (bill_id);
create index payments_shift on public.payments (shift_id);
create index payments_party on public.payments (party_id) where party_id is not null;

-- ---------------------------------------------------------------------------------------------
-- Audit log: append-only
-- ---------------------------------------------------------------------------------------------

create table public.audit_events (
  id bigint generated always as identity primary key,
  business_id uuid not null,
  table_name text not null,
  record_id text not null,
  action text not null check (action in ('insert', 'update', 'delete')),
  old_data jsonb,
  new_data jsonb,
  actor uuid,
  at timestamptz not null default now()
);

create index audit_events_business on public.audit_events (business_id, at desc);

create or replace function public.audit_row()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.audit_events (business_id, table_name, record_id, action, new_data, actor)
    values (new.business_id, tg_table_name, new.id::text, 'insert', to_jsonb(new) - 'pin_hash' - 'pin_salt', auth.uid());
    return new;
  elsif tg_op = 'UPDATE' then
    insert into public.audit_events (business_id, table_name, record_id, action, old_data, new_data, actor)
    values (new.business_id, tg_table_name, new.id::text, 'update',
            to_jsonb(old) - 'pin_hash' - 'pin_salt', to_jsonb(new) - 'pin_hash' - 'pin_salt', auth.uid());
    return new;
  else
    insert into public.audit_events (business_id, table_name, record_id, action, old_data, actor)
    values (old.business_id, tg_table_name, old.id::text, 'delete', to_jsonb(old) - 'pin_hash' - 'pin_salt', auth.uid());
    return old;
  end if;
end;
$$;

create or replace function public.audit_business()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  insert into public.audit_events (business_id, table_name, record_id, action, old_data, new_data, actor)
  values (
    coalesce(new.id, old.id), tg_table_name, coalesce(new.id, old.id)::text, lower(tg_op),
    case when tg_op <> 'INSERT' then to_jsonb(old) end,
    case when tg_op <> 'DELETE' then to_jsonb(new) end,
    auth.uid()
  );
  return coalesce(new, old);
end;
$$;

create or replace function public.audit_membership()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  insert into public.audit_events (business_id, table_name, record_id, action, old_data, new_data, actor)
  values (
    coalesce(new.business_id, old.business_id), tg_table_name, coalesce(new.user_id, old.user_id)::text, lower(tg_op),
    case when tg_op <> 'INSERT' then to_jsonb(old) end,
    case when tg_op <> 'DELETE' then to_jsonb(new) end,
    auth.uid()
  );
  return coalesce(new, old);
end;
$$;

create trigger audit_businesses after insert or update or delete on public.businesses
  for each row execute function public.audit_business();
create trigger audit_business_members after insert or update or delete on public.business_members
  for each row execute function public.audit_membership();
create trigger audit_staff after insert or update or delete on public.staff
  for each row execute function public.audit_row();
create trigger audit_devices after insert or update or delete on public.devices
  for each row execute function public.audit_row();
create trigger audit_parties after insert or update or delete on public.parties
  for each row execute function public.audit_row();
create trigger audit_variants after insert or update or delete on public.variants
  for each row execute function public.audit_row();
create trigger audit_batches after insert or update or delete on public.batches
  for each row execute function public.audit_row();
create trigger audit_bills after insert or update on public.bills
  for each row execute function public.audit_row();
create trigger audit_payments after insert on public.payments
  for each row execute function public.audit_row();
create trigger audit_approvals after insert or update on public.approval_requests
  for each row execute function public.audit_row();
create trigger audit_shifts after insert or update on public.shifts
  for each row execute function public.audit_row();
create trigger audit_cash_movements after insert on public.cash_movements
  for each row execute function public.audit_row();

-- ---------------------------------------------------------------------------------------------
-- Triggers: numbering, stock on receipt, immutability
-- ---------------------------------------------------------------------------------------------

create or replace function public.assign_variant_no()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  new.variant_no := public.bump_counter(new.business_id, 'variant');
  return new;
end;
$$;

create trigger variants_assign_no before insert on public.variants
  for each row execute function public.assign_variant_no();

create or replace function public.assign_lot_no()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  new.lot_no := public.bump_counter(new.business_id, 'lot');
  return new;
end;
$$;

create trigger purchases_assign_lot before insert on public.purchases
  for each row execute function public.assign_lot_no();

create or replace function public.batch_copy_lot()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  select p.lot_no into new.lot_no
  from public.purchases p
  where p.id = new.purchase_id and p.business_id = new.business_id;
  if new.lot_no is null then
    raise exception 'Purchase % does not belong to this business', new.purchase_id;
  end if;
  return new;
end;
$$;

create trigger batches_copy_lot before insert on public.batches
  for each row execute function public.batch_copy_lot();

-- Receiving a batch puts its pairs into stock at the purchase's location.
create or replace function public.batch_receive_stock()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  p record;
begin
  select location_id, kind, created_by into p from public.purchases where id = new.purchase_id;
  insert into public.stock_movements (business_id, location_id, batch_id, qty, reason, ref_id, staff_id)
  values (
    new.business_id, p.location_id, new.id, new.qty_received,
    case when p.kind = 'opening' then 'opening' else 'purchase' end,
    new.purchase_id, p.created_by
  );
  return null;
end;
$$;

create trigger batches_receive_stock after insert on public.batches
  for each row execute function public.batch_receive_stock();

-- A saved bill may only be cancelled: every other column must stay exactly as it was.
create or replace function public.guard_bill_update()
returns trigger
language plpgsql
as $$
declare
  v_kept text[] := array['status', 'cancel_reason', 'cancelled_by', 'cancelled_at'];
begin
  if old.status = 'cancelled' then
    raise exception 'Bill % is already cancelled', old.bill_no;
  end if;
  if new.status <> 'cancelled' then
    raise exception 'A saved bill can only be cancelled';
  end if;
  if (to_jsonb(new) - v_kept) is distinct from (to_jsonb(old) - v_kept) then
    raise exception 'A saved bill cannot be edited; cancel it and make a new one';
  end if;
  return new;
end;
$$;

create trigger bills_guard before update on public.bills
  for each row execute function public.guard_bill_update();

create or replace function public.forbid_change()
returns trigger
language plpgsql
as $$
begin
  raise exception '% rows cannot be changed or deleted', tg_table_name;
end;
$$;

create trigger bills_no_delete before delete on public.bills
  for each row execute function public.forbid_change();
create trigger bill_lines_frozen before update or delete on public.bill_lines
  for each row execute function public.forbid_change();
create trigger payments_frozen before update or delete on public.payments
  for each row execute function public.forbid_change();
create trigger stock_movements_frozen before update or delete on public.stock_movements
  for each row execute function public.forbid_change();
create trigger audit_events_frozen before update or delete on public.audit_events
  for each row execute function public.forbid_change();

-- TRUNCATE skips row triggers, so block it too.
create trigger bills_no_truncate before truncate on public.bills
  for each statement execute function public.forbid_change();
create trigger bill_lines_no_truncate before truncate on public.bill_lines
  for each statement execute function public.forbid_change();
create trigger payments_no_truncate before truncate on public.payments
  for each statement execute function public.forbid_change();
create trigger stock_movements_no_truncate before truncate on public.stock_movements
  for each statement execute function public.forbid_change();
create trigger audit_events_no_truncate before truncate on public.audit_events
  for each statement execute function public.forbid_change();

-- ---------------------------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------------------------

alter table public.businesses enable row level security;
alter table public.business_members enable row level security;
alter table public.business_counters enable row level security;
alter table public.firms enable row level security;
alter table public.locations enable row level security;
alter table public.staff enable row level security;
alter table public.devices enable row level security;
alter table public.designs enable row level security;
alter table public.variants enable row level security;
alter table public.parties enable row level security;
alter table public.purchases enable row level security;
alter table public.batches enable row level security;
alter table public.stock_movements enable row level security;
alter table public.approval_requests enable row level security;
alter table public.shifts enable row level security;
alter table public.cash_movements enable row level security;
alter table public.bills enable row level security;
alter table public.bill_lines enable row level security;
alter table public.payments enable row level security;
alter table public.audit_events enable row level security;

-- Read: members of the business. "in (select ...)" lets Postgres work out the caller's
-- businesses once per query instead of once per row.
create policy businesses_read on public.businesses for select to authenticated
  using (id in (select public.my_business_ids()));
create policy businesses_owner_update on public.businesses for update to authenticated
  using (public.member_role(id) = 'owner') with check (public.member_role(id) = 'owner');

create policy members_read on public.business_members for select to authenticated
  using (business_id in (select public.my_business_ids()));
create policy members_owner_write on public.business_members for all to authenticated
  using (public.member_role(business_id) = 'owner') with check (public.member_role(business_id) = 'owner');

create policy firms_read on public.firms for select to authenticated
  using (business_id in (select public.my_business_ids()));
create policy firms_owner_write on public.firms for all to authenticated
  using (public.member_role(business_id) = 'owner') with check (public.member_role(business_id) = 'owner');

create policy locations_read on public.locations for select to authenticated
  using (business_id in (select public.my_business_ids()));
create policy locations_owner_write on public.locations for all to authenticated
  using (public.member_role(business_id) = 'owner') with check (public.member_role(business_id) = 'owner');

create policy staff_read on public.staff for select to authenticated
  using (business_id in (select public.my_business_ids()));
create policy staff_owner_write on public.staff for all to authenticated
  using (public.member_role(business_id) = 'owner') with check (public.member_role(business_id) = 'owner');

create policy devices_read on public.devices for select to authenticated
  using (business_id in (select public.my_business_ids()));
create policy devices_owner_write on public.devices for all to authenticated
  using (public.member_role(business_id) = 'owner') with check (public.member_role(business_id) = 'owner');

create policy designs_read on public.designs for select to authenticated
  using (business_id in (select public.my_business_ids()));
create policy designs_write on public.designs for all to authenticated
  using (public.member_role(business_id) in ('owner', 'manager'))
  with check (public.member_role(business_id) in ('owner', 'manager'));

create policy variants_read on public.variants for select to authenticated
  using (business_id in (select public.my_business_ids()));
create policy variants_write on public.variants for all to authenticated
  using (public.member_role(business_id) in ('owner', 'manager'))
  with check (public.member_role(business_id) in ('owner', 'manager'));

create policy purchases_read on public.purchases for select to authenticated
  using (business_id in (select public.my_business_ids()));
create policy purchases_write on public.purchases for insert to authenticated
  with check (public.member_role(business_id) in ('owner', 'manager'));

create policy batches_read on public.batches for select to authenticated
  using (business_id in (select public.my_business_ids()));
create policy batches_write on public.batches for insert to authenticated
  with check (public.member_role(business_id) in ('owner', 'manager'));

-- Parties: a counter device may add a walk-in customer, with no credit and the retail price list.
create policy parties_read on public.parties for select to authenticated
  using (business_id in (select public.my_business_ids()));
create policy parties_insert on public.parties for insert to authenticated
  with check (
    public.member_role(business_id) in ('owner', 'manager')
    or (
      (select d.business_id from public.current_device() d) = business_id
      and kind = 'customer' and credit_limit = 0 and price_list = 'retail'
    )
  );
create policy parties_update on public.parties for update to authenticated
  using (public.member_role(business_id) in ('owner', 'manager'))
  with check (public.member_role(business_id) in ('owner', 'manager'));

-- Approvals: counters and approvers may ask; decisions go through decide_approval().
create policy approvals_read on public.approval_requests for select to authenticated
  using (business_id in (select public.my_business_ids()));
create policy approvals_insert on public.approval_requests for insert to authenticated
  with check (public.is_operator(business_id));

-- Shifts: a counter device opens its own shift; closing goes through close_shift().
create policy shifts_read on public.shifts for select to authenticated
  using (business_id in (select public.my_business_ids()));
create policy shifts_open on public.shifts for insert to authenticated
  with check (
    device_id = (select d.id from public.current_device() d)
    and location_id = (select d.location_id from public.current_device() d)
    and closed_at is null and closed_by is null and counted is null
  );

-- Cash in/out: only into an open shift. A counter takes out at most the cash-out limit;
-- an owner or manager login records larger amounts.
create policy cash_read on public.cash_movements for select to authenticated
  using (business_id in (select public.my_business_ids()));
create policy cash_insert on public.cash_movements for insert to authenticated
  with check (
    exists (
      select 1 from public.shifts s
      where s.id = cash_movements.shift_id
        and s.business_id = cash_movements.business_id
        and s.closed_at is null
        and (
          public.member_role(cash_movements.business_id) in ('owner', 'manager')
          or (
            s.device_id = (select d.id from public.current_device() d)
            and (cash_movements.kind = 'in' or cash_movements.amount <= public.cash_out_limit(cash_movements.business_id))
          )
        )
    )
  );

-- Bills, lines, payments, stock: read only; written by post_bill() and the cancel functions.
create policy bills_read on public.bills for select to authenticated
  using (business_id in (select public.my_business_ids()));
create policy bill_lines_read on public.bill_lines for select to authenticated
  using (business_id in (select public.my_business_ids()));
create policy payments_read on public.payments for select to authenticated
  using (business_id in (select public.my_business_ids()));
create policy stock_read on public.stock_movements for select to authenticated
  using (business_id in (select public.my_business_ids()));

-- Audit log: the owner reads it; nobody writes it except the triggers.
create policy audit_owner_read on public.audit_events for select to authenticated
  using (public.member_role(business_id) = 'owner');

-- ---------------------------------------------------------------------------------------------
-- Grants on top of Supabase's defaults
-- ---------------------------------------------------------------------------------------------

revoke truncate on all tables in schema public from anon, authenticated;
revoke all on public.business_counters from anon, authenticated;
revoke insert, update, delete on public.bills, public.bill_lines, public.payments,
  public.stock_movements, public.audit_events from anon, authenticated;

-- Owners edit the business name and settings, not the plan.
revoke update on public.businesses from anon, authenticated;
grant update (name, settings) on public.businesses to authenticated;

-- PIN salt and hash are never readable or writable by clients (counter_staff() and
-- set_staff_pin() handle them). Staff are deactivated, never deleted.
revoke select, insert, update, delete on public.staff from anon, authenticated;
grant select (id, business_id, name, mobile, role, has_pin, max_discount_percent, active, user_id, created_at)
  on public.staff to authenticated;
grant insert (business_id, name, mobile, role, max_discount_percent, active, user_id) on public.staff to authenticated;
grant update (name, mobile, role, max_discount_percent, active, user_id) on public.staff to authenticated;

revoke all on function public.bump_counter(uuid, text) from public, anon, authenticated;

-- The owner's and managers' phones listen for new approval requests (Supabase Realtime).
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.approval_requests;
  end if;
end;
$$;
