-- Footwear OS: the owner's day, quotations, collection of udhaar, day-end page, and what stands on an A4 invoice.
--
--   * owner_desk(): everything on the owner's first screen, in one light call.
--   * quotations: a price offered until a date. It moves no stock and no money.
--   * collections(), collection_notes: who owes what on which bill, and what they promised.
--   * statement_between(): one account for a period, with opening and closing balance.
--   * day_end(): one page per day and store.
--   * bill_extras: the note of a bill and the quotation it came from. post_bill() stays as it is.
--   * print_settings: logo, terms, bank details and footer of an invoice, per GST registration.
-- No old table, function or figure is changed.

do $$
begin
  if to_regclass('public.quotations') is not null then
    raise exception 'This file was already run. There is nothing more to do.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------------------------

create table public.quotations (
  id uuid primary key,
  business_id uuid not null references public.businesses (id) on delete cascade,
  location_id uuid not null,
  quote_no text not null, -- QTN/2627/0000001, its own series
  made_at timestamptz not null default now(),
  valid_until date not null,
  party_id uuid,
  name text check (length(name) <= 100),
  mobile text check (mobile ~ '^[6-9][0-9]{9}$'),
  note text check (length(note) <= 300),
  price_mode text not null check (price_mode in ('inclusive', 'exclusive')),
  -- [{variant_id, qty, rate}]: rate is the offered price of one pair, in paise.
  lines jsonb not null check (jsonb_typeof(lines) = 'array' and jsonb_array_length(lines) between 1 and 200),
  total bigint not null check (total > 0),
  staff_id uuid not null,
  cancelled_at timestamptz,
  cancelled_by uuid,
  unique (business_id, id),
  unique (business_id, quote_no),
  check ((cancelled_at is null) = (cancelled_by is null)),
  foreign key (business_id, location_id) references public.locations (business_id, id),
  foreign key (business_id, party_id) references public.parties (business_id, id),
  foreign key (business_id, staff_id) references public.staff (business_id, id),
  foreign key (business_id, cancelled_by) references public.staff (business_id, id)
);
create index quotations_recent on public.quotations (business_id, made_at desc);

create table public.bill_extras (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  bill_id uuid not null,
  note text check (length(note) <= 200),
  quotation_id uuid,
  staff_id uuid not null,
  at timestamptz not null default now(),
  unique (business_id, bill_id),
  foreign key (business_id, bill_id) references public.bills (business_id, id),
  foreign key (business_id, quotation_id) references public.quotations (business_id, id),
  foreign key (business_id, staff_id) references public.staff (business_id, id)
);
create index bill_extras_quotation on public.bill_extras (quotation_id) where quotation_id is not null;

-- One line for everything done about a debt. The newest mute or unmute counts.
create table public.collection_notes (
  id uuid primary key,
  business_id uuid not null references public.businesses (id) on delete cascade,
  party_id uuid not null,
  at timestamptz not null default now(),
  staff_id uuid not null,
  kind text not null check (kind in ('note', 'reminded', 'promise', 'mute', 'unmute')),
  note text check (length(note) <= 300),
  promised_on date,
  amount bigint check (amount > 0),
  check ((kind = 'promise') = (promised_on is not null)),
  check (kind <> 'note' or length(trim(note)) > 0),
  foreign key (business_id, party_id) references public.parties (business_id, id),
  foreign key (business_id, staff_id) references public.staff (business_id, id)
);
create index collection_notes_party on public.collection_notes (business_id, party_id, at desc);

create table public.print_settings (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  firm_id uuid not null,
  logo text check (length(logo) <= 150000 and logo ~ '^data:image/(jpeg|png);base64,[A-Za-z0-9+/=]+$'),
  terms text not null default '' check (length(terms) <= 1500),
  footer text not null default '' check (length(footer) <= 300),
  bank_name text not null default '' check (length(bank_name) <= 80),
  account_name text not null default '' check (length(account_name) <= 100),
  account_no text not null default '' check (account_no ~ '^([0-9]{6,20})?$'),
  ifsc text not null default '' check (ifsc ~ '^([A-Z]{4}0[A-Z0-9]{6})?$'),
  paper text not null default 'A4' check (paper in ('A4', 'A5')),
  logo_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (business_id, firm_id),
  foreign key (business_id, firm_id) references public.firms (business_id, id)
);

do $$
declare
  t text;
begin
  foreach t in array array['quotations', 'bill_extras', 'collection_notes', 'print_settings'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon, authenticated', t);
    execute format('grant select on table public.%I to authenticated', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.audit_row()', 'audit_' || t, t);
  end loop;
end;
$$;
create policy quotations_read on public.quotations for select to authenticated
  using (business_id in (select public.my_businesses_as(array['owner', 'manager', 'device'])));
create policy bill_extras_read on public.bill_extras for select to authenticated
  using (business_id in (select public.my_businesses_as(array['owner', 'manager', 'device'])));
create policy print_settings_read on public.print_settings for select to authenticated
  using (business_id in (select public.my_businesses_as(array['owner', 'manager', 'device'])));
create policy collection_notes_read on public.collection_notes for select to authenticated
  using (business_id in (select public.my_businesses_as(array['owner', 'manager'])));

-- A customer deleted on request also leaves these papers.
create or replace function app.erase_selling()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  update public.quotations set name = null, mobile = null, note = null
  where business_id = new.business_id and (party_id = new.id or (party_id is null and mobile = old.mobile));
  update public.collection_notes set note = case when kind = 'note' then 'Removed on request' end where business_id = new.business_id and party_id = new.id;
  update public.bill_extras x set note = null from public.bills b
  where x.business_id = new.business_id and b.id = x.bill_id and x.note is not null
    and (b.customer_id = new.id or (b.customer_id is null and b.customer_mobile = old.mobile));
  return new;
end;
$$;
create trigger parties_erase_selling after update of erased_at on public.parties
  for each row when (old.erased_at is null and new.erased_at is not null) execute function app.erase_selling();

-- ---------------------------------------------------------------------------------------------
-- Sums shared by the owner's screen and the day-end page. Days are Indian days.
-- ---------------------------------------------------------------------------------------------

create or replace function app.day_start(p_day date)
returns timestamptz
language sql stable
as $$ select p_day::timestamp at time zone 'Asia/Kolkata' $$;

-- Sales less returns from one day to another, both included. The same rule as saleFacts() in
-- src/data/reports.ts: a pair that comes back is a minus on the day it came back.
create or replace function app.sales_between(p_business uuid, p_from date, p_to date, p_location uuid, p_profit boolean)
returns jsonb
language sql stable
as $$
  with s as (
    select count(distinct b.id) as bills, coalesce(sum(l.qty), 0) as pairs, coalesce(sum(l.gross), 0) as gross,
           coalesce(sum(greatest(0, l.list_price - l.unit_price) * l.qty + l.bill_discount_share), 0) as discount,
           coalesce(sum(l.taxable - l.landed_cost * l.qty), 0) as profit
    from public.bills b join public.bill_lines l on l.bill_id = b.id
    where b.business_id = p_business and b.status <> 'cancelled' and (p_location is null or b.location_id = p_location)
      and b.billed_at >= app.day_start(p_from) and b.billed_at < app.day_start(p_to + 1)
  ), r as (
    select coalesce(sum(l.qty), 0) as pairs, coalesce(sum(l.gross), 0) as gross,
           coalesce(sum(-l.taxable + case when l.damaged then 0 else l.landed_cost * l.qty end), 0) as profit
    from public.sales_returns r join public.sales_return_lines l on l.return_id = r.id
    where r.business_id = p_business and (p_location is null or r.location_id = p_location)
      and r.returned_at >= app.day_start(p_from) and r.returned_at < app.day_start(p_to + 1)
  )
  select jsonb_build_object('bills', s.bills, 'pairs', s.pairs - r.pairs, 'returned', r.pairs, 'sales', s.gross - r.gross, 'discount', s.discount)
    || case when p_profit then jsonb_build_object('profit', s.profit + r.profit) else '{}'::jsonb end
  from s, r;
$$;

-- How the bills of some days were paid (credit: what stayed as udhaar), and how returns were given back.
create or replace function app.ways_between(p_business uuid, p_from date, p_to date, p_location uuid)
returns jsonb
language sql stable
as $$
  with b as (
    select b.id, b.total from public.bills b
    where b.business_id = p_business and b.status <> 'cancelled' and (p_location is null or b.location_id = p_location)
      and b.billed_at >= app.day_start(p_from) and b.billed_at < app.day_start(p_to + 1)
  ), p as (
    select p.mode, sum(p.amount) as amount from b join public.payments p on p.bill_id = b.id group by 1
  ), w as (
    select mode, amount from p
    union all
    select 'credit', (select coalesce(sum(total), 0) from b) - (select coalesce(sum(amount), 0) from p)
  ), r as (
    select r.settle, sum(r.total) as amount from public.sales_returns r
    where r.business_id = p_business and (p_location is null or r.location_id = p_location)
      and r.returned_at >= app.day_start(p_from) and r.returned_at < app.day_start(p_to + 1) group by 1
  )
  select jsonb_build_object('received', (select coalesce(jsonb_object_agg(mode, amount), '{}') from w where amount <> 0),
                            'returned', (select coalesce(jsonb_object_agg(settle, amount), '{}') from r where amount <> 0));
$$;

-- What is still open on every udhaar entry. Money received clears the oldest first, as in src/domain/ageing.ts.
create or replace function app.open_debts(p_business uuid, p_party uuid default null)
returns table (party_id uuid, source_id uuid, kind text, at timestamptz, due_on date, amount bigint, left_over bigint)
language sql stable
as $$
  with e as (
    select l.party_id, l.source_id, min(l.kind) as kind, min(l.at) as at, sum(l.amount) as net
    from public.book_lines l where l.business_id = p_business and l.account = 'debtors' and l.party_id is not null and (p_party is null or l.party_id = p_party)
    group by 1, 2 having sum(l.amount) <> 0
  ), runs as (
    select e.*, sum(greatest(e.net, 0)) over (partition by e.party_id order by e.at, e.source_id) as upto,
           sum(greatest(-e.net, 0)) over (partition by e.party_id) as paid
    from e
  )
  select r.party_id, r.source_id, r.kind, r.at, public.ist_day(r.at) + p.credit_days, r.net::bigint, least(r.net, r.upto - r.paid)::bigint
  from runs r join public.parties p on p.id = r.party_id
  where r.net > 0 and r.upto > r.paid;
$$;

-- What is still open on every vendor bill: the same rule as openBills() in src/data/payables.ts. A payment
-- that names a bill goes to that bill, the rest pays the oldest first. An entry that only takes our own
-- material out of a karigar's lot belongs to that lot.
create or replace function app.open_vendor_bills(p_business uuid)
returns table (party_id uuid, ref uuid, at timestamptz, due_on date, left_over bigint)
language sql stable
as $$
  with fixes as (
    select r.voucher_id from public.karigar_receipts r where r.business_id = p_business and r.voucher_id is not null and r.purchase_id is not null
  ), e as (
    select l.party_id, case when f.voucher_id is not null and v.ref_id is not null then v.ref_id else l.source_id end as source,
           case when v.id is null then l.source_id else v.ref_id end as ref, l.at, l.amount, f.voucher_id is not null as fix
    from public.book_lines l
    left join public.vouchers v on v.id = l.source_id
    left join fixes f on f.voucher_id = l.source_id
    where l.business_id = p_business and l.account = 'creditors'
  ), n as (
    -- The day of a lot is its own, not that of its correction.
    select e.party_id, e.source, coalesce((array_agg(e.ref order by e.fix))[1], e.source) as ref, (array_agg(e.ref order by e.fix))[1] as named,
           coalesce(min(e.at) filter (where not e.fix), min(e.at)) as at, sum(e.amount) as net
    from e group by 1, 2
  ), bills as (
    select n.party_id, n.ref, min(n.at) as at, sum(-n.net) as amount from n where n.net < 0 group by 1, 2
  ), paid as (
    select n.party_id, n.named as ref, sum(n.net) as amount from n where n.net > 0 group by 1, 2
  ), direct as (
    select b.*, greatest(0, b.amount - coalesce(p.amount, 0)) as left_1, greatest(0, coalesce(p.amount, 0) - b.amount) as over
    from bills b left join paid p on p.party_id = b.party_id and p.ref = b.ref
  ), loose as (
    select x.party_id, sum(x.amount) as amount from (
      select p.party_id, p.amount from paid p where not exists (select 1 from bills b where b.party_id = p.party_id and b.ref = p.ref)
      union all
      select d.party_id, d.over from direct d) x group by 1
  ), runs as (
    select d.*, sum(d.left_1) over (partition by d.party_id order by d.at, d.ref) as upto, coalesce(l.amount, 0) as loose
    from direct d left join loose l on l.party_id = d.party_id
  )
  select r.party_id, r.ref, r.at,
         coalesce((select x.bill_date from public.purchases x where x.id = r.ref), public.ist_day(r.at)) + coalesce(nullif(p.credit_days, 0), 30),
         least(r.left_1, r.upto - r.loose)::bigint
  from runs r join public.parties p on p.id = r.party_id
  where r.left_1 > 0 and r.upto > r.loose;
$$;

-- ---------------------------------------------------------------------------------------------
-- The owner's first screen
-- ---------------------------------------------------------------------------------------------

-- Only the owner gets a profit. Everything is as of now.
create or replace function public.owner_desk()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  v_me public.staff%rowtype := app.senior(v_biz, 'see the day of the shop');
  v_owner boolean := v_me.role = 'owner';
  v_day date := public.ist_day(now());
  v_first date := date_trunc('month', v_day::timestamp)::date;
  v_last_first date := (v_first - interval '1 month')::date;
begin
  return jsonb_build_object(
    'day', v_day,
    'today', app.sales_between(v_biz, v_day, v_day, null, v_owner),
    'yesterday', app.sales_between(v_biz, v_day - 1, v_day - 1, null, v_owner),
    'month', app.sales_between(v_biz, v_first, v_day, null, v_owner),
    -- The same days of the month before; the last day of a month stands against the whole month before.
    'month_before', app.sales_between(v_biz, v_last_first,
      case when v_day + 1 = (v_first + interval '1 month')::date then v_first - 1 else least(v_last_first + (v_day - v_first), v_first - 1) end, null, v_owner),
    'ways', app.ways_between(v_biz, v_day, v_day, null),
    'shifts', (select coalesce(jsonb_agg(jsonb_build_object('name', d.name, 'cash', app.drawer_cash(s.id), 'opened_at', s.opened_at,
        'old', public.ist_day(s.opened_at) < v_day) order by d.name), '[]')
      from public.shifts s join public.devices d on d.id = s.device_id where s.business_id = v_biz and s.closed_at is null),
    'udhaar', (select jsonb_build_object('owed', coalesce(sum(o.left_over), 0), 'people', count(distinct o.party_id),
        'overdue', coalesce(sum(o.left_over) filter (where o.due_on < v_day), 0), 'late_people', count(distinct o.party_id) filter (where o.due_on < v_day))
      from app.open_debts(v_biz) o),
    -- A promise is over when money came after it.
    'promised', (select count(*) from (
        select distinct on (n.party_id) n.party_id, n.promised_on, n.at from public.collection_notes n
        where n.business_id = v_biz and n.kind = 'promise' order by n.party_id, n.at desc) x
      where x.promised_on <= v_day and x.party_id in (select o.party_id from app.open_debts(v_biz) o)
        and not exists (select 1 from public.vouchers v join public.voucher_lines l on l.voucher_id = v.id
          where v.business_id = v_biz and v.kind = 'receipt' and v.at > x.at and l.party_id = x.party_id and l.account = 'debtors' and l.amount < 0)),
    'vendors', (select jsonb_build_object('owed', coalesce(sum(o.left_over), 0), 'overdue', coalesce(sum(o.left_over) filter (where o.due_on < v_day), 0),
        'week', coalesce(sum(o.left_over) filter (where o.due_on between v_day and v_day + 7), 0)) from app.open_vendor_bills(v_biz) o),
    'stock', (
      with s as (
        select b.id, b.variant_id, b.received_at, sum(m.qty) as qty
        from public.stock_movements m join public.batches b on b.id = m.batch_id where m.business_id = v_biz group by b.id
      )
      select jsonb_build_object(
        'low', (select count(*) from public.reorder_minimums r where r.business_id = v_biz and r.pairs > 0
          and coalesce((select sum(s.qty) from s where s.variant_id = r.variant_id), 0) < r.pairs),
        'minimums', (select count(*) from public.reorder_minimums r where r.business_id = v_biz and r.pairs > 0),
        -- The last age group of the report on stock age.
        'old', (select coalesce(sum(s.qty), 0) from s where s.qty > 0 and floor(extract(epoch from now() - s.received_at) / 86400) > 180))),
    'wedding', (select jsonb_build_object('open', count(*), 'soon', count(*) filter (where o.ready_by between v_day and v_day + 7), 'late', count(*) filter (where o.ready_by < v_day))
      from public.custom_orders o where o.business_id = v_biz and o.cancelled_at is null
        and not exists (select 1 from public.bills b where b.custom_order_id = o.id and b.status <> 'cancelled')),
    'online', (select jsonb_build_object('fresh', count(*) filter (where o.status = 'new'), 'open', count(*))
      from public.online_orders o where o.business_id = v_biz and o.status in ('new', 'accepted', 'out')),
    'wholesale', (select jsonb_build_object('open', count(*), 'soon', count(*) filter (where o.due_on between v_day and v_day + 7), 'late', count(*) filter (where o.due_on < v_day))
      from public.sales_orders o where o.business_id = v_biz and o.closed_at is null
        and exists (select 1 from app.order_pending(o.id) n where n.qty > 0)),
    'approvals', (select count(*) from public.approval_requests a where a.business_id = v_biz and a.status = 'pending' and a.expires_at > now()));
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- The day-end page
-- ---------------------------------------------------------------------------------------------

create or replace function public.day_end(p_day date, p_location uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  v_from timestamptz := app.day_start(p_day);
  v_until timestamptz := app.day_start(p_day + 1);
begin
  perform app.senior(v_biz, 'see the day-end page');
  if p_day is null then
    raise exception 'Choose the day';
  end if;
  if p_location is not null and not exists (select 1 from public.locations where id = p_location and business_id = v_biz) then
    raise exception 'Unknown store';
  end if;
  return jsonb_build_object(
    'stamp', app.shop_stamp(v_biz),
    'sales', app.sales_between(v_biz, p_day, p_day, p_location, false),
    'ways', app.ways_between(v_biz, p_day, p_day, p_location),
    'bills', (select jsonb_build_object('total', coalesce(sum(b.total) filter (where b.status <> 'cancelled'), 0),
        'round_off', coalesce(sum(b.round_off) filter (where b.status <> 'cancelled'), 0), 'cancelled', count(*) filter (where b.status = 'cancelled'))
      from public.bills b where b.business_id = v_biz and (p_location is null or b.location_id = p_location) and b.billed_at >= v_from and b.billed_at < v_until),
    'returns', (select jsonb_build_object('count', count(*), 'total', coalesce(sum(r.total), 0))
      from public.sales_returns r where r.business_id = v_biz and (p_location is null or r.location_id = p_location) and r.returned_at >= v_from and r.returned_at < v_until),
    -- Cash put into or taken out of a drawer, with the account it was booked on.
    'cash', (select coalesce(jsonb_agg(jsonb_build_object('at', c.created_at, 'kind', c.kind, 'amount', c.amount, 'reason', c.reason, 'counter', d.name,
        -- Money for an expense bill is the expense, not a payment to a vendor.
        'account', coalesce((select e.account from public.vouchers v join public.expense_bills e on e.id = v.ref_id where v.id = c.voucher_id),
          (select l.account from public.voucher_lines l where l.voucher_id = c.voucher_id and l.account <> 'cash' order by abs(l.amount) desc, l.id limit 1))) order by c.created_at, c.id), '[]')
      from public.cash_movements c join public.shifts s on s.id = c.shift_id join public.devices d on d.id = s.device_id
      where c.business_id = v_biz and (p_location is null or s.location_id = p_location) and c.created_at >= v_from and c.created_at < v_until),
    -- Udhaar paid back. Money that did not go through a drawer belongs to no store, so it is given only for all stores.
    'collected', (select jsonb_build_object('drawer', coalesce(sum(x.amount) filter (where x.place is not null and (p_location is null or x.place = p_location)), 0),
        'bank', coalesce(sum(x.amount) filter (where x.place is null and x.bank), 0), 'outside', coalesce(sum(x.amount) filter (where x.place is null and not x.bank), 0))
      from (
        select -l.amount as amount,
               (select s.location_id from public.cash_movements c join public.shifts s on s.id = c.shift_id where c.voucher_id = v.id limit 1) as place,
               exists (select 1 from public.voucher_lines b where b.voucher_id = v.id and b.account = 'bank') as bank
        from public.vouchers v join public.voucher_lines l on l.voucher_id = v.id
        where v.business_id = v_biz and l.account = 'debtors' and v.at >= v_from and v.at < v_until) x),
    'shifts', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'counter', d.name, 'opened_at', s.opened_at, 'opened_by', o.name, 'closed_at', s.closed_at,
        'closed_by', c.name, 'opening', s.opening_float,
        'sales', coalesce((select sum(p.amount) from public.payments p join public.bills b on b.id = p.bill_id where b.shift_id = s.id and p.mode = 'cash' and b.status <> 'cancelled'), 0),
        'returns', coalesce((select sum(r.total) from public.sales_returns r where r.shift_id = s.id and r.settle = 'cash'), 0),
        'cash_in', coalesce((select sum(m.amount) from public.cash_movements m where m.shift_id = s.id and m.kind = 'in'), 0),
        'cash_out', coalesce((select sum(m.amount) from public.cash_movements m where m.shift_id = s.id and m.kind = 'out'), 0),
        'expected', case when s.closed_at is null then app.drawer_cash(s.id) else s.expected end, 'counted', s.counted, 'difference', s.difference) order by s.opened_at, s.id), '[]')
      from public.shifts s join public.devices d on d.id = s.device_id join public.staff o on o.id = s.opened_by left join public.staff c on c.id = s.closed_by
      where s.business_id = v_biz and (p_location is null or s.location_id = p_location) and s.opened_at < v_until and (s.closed_at is null or s.closed_at >= v_from)));
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Collections and statements
-- ---------------------------------------------------------------------------------------------

create or replace function public.collections()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
begin
  perform app.senior(v_biz, 'collect udhaar');
  return (
    with o as (
      select * from app.open_debts(v_biz)
    ), last as (
      select distinct on (l.party_id) l.party_id, v.at, -l.amount as amount
      from public.vouchers v join public.voucher_lines l on l.voucher_id = v.id
      where v.business_id = v_biz and v.kind = 'receipt' and l.account = 'debtors' and l.amount < 0 and l.party_id in (select o.party_id from o)
      order by l.party_id, v.at desc, v.id
    )
    select jsonb_build_object(
      'people', (select coalesce(jsonb_agg(jsonb_build_object('party_id', x.party_id, 'last_paid', x.last, 'open', x.open, 'notes', x.notes)), '[]') from (
        select o.party_id,
          (select jsonb_build_object('at', y.at, 'amount', y.amount) from last y where y.party_id = o.party_id) as last,
          jsonb_agg(jsonb_build_object('id', o.source_id, 'text', app.entry_text(o.source_id, o.kind), 'at', o.at, 'due_on', o.due_on, 'amount', o.amount, 'left', o.left_over) order by o.at, o.source_id) as open,
          (select coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'at', n.at, 'by', n.staff_id, 'kind', n.kind, 'note', n.note, 'promised_on', n.promised_on, 'amount', n.amount) order by n.at desc), '[]')
            from (select * from public.collection_notes n where n.business_id = v_biz and n.party_id = o.party_id order by n.at desc limit 100) n) as notes
        from o group by o.party_id) x)));
end;
$$;

-- What is left to pay on one bill now, for the QR code on its invoice.
create or replace function public.bill_open(p_bill uuid)
returns bigint
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  b public.bills%rowtype;
begin
  select * into b from public.bills where id = p_bill and business_id = v_biz;
  if not found then
    raise exception 'Bill not found';
  end if;
  if b.customer_id is null or b.status = 'cancelled' then
    return 0;
  end if;
  return coalesce((select o.left_over from app.open_debts(v_biz, b.customer_id) o where o.source_id = b.id), 0);
end;
$$;

-- p: {id, party_id, kind, note, promised_on, amount}.
create or replace function public.save_collection_note(p jsonb)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  v_me public.staff%rowtype := app.senior(v_biz, 'collect udhaar');
begin
  if exists (select 1 from public.collection_notes where id = (p ->> 'id')::uuid and business_id = v_biz) then
    return;
  end if;
  if not exists (select 1 from public.parties where id = (p ->> 'party_id')::uuid and business_id = v_biz and kind in ('customer', 'retailer') and erased_at is null) then
    raise exception 'Customer not found';
  end if;
  if p ->> 'kind' = 'promise' and coalesce((p ->> 'promised_on')::date, date '1900-01-01') < public.ist_day(now()) then
    raise exception 'The promised day cannot be over already';
  end if;
  insert into public.collection_notes (id, business_id, party_id, staff_id, kind, note, promised_on, amount)
  values ((p ->> 'id')::uuid, v_biz, (p ->> 'party_id')::uuid, v_me.id, p ->> 'kind', nullif(trim(p ->> 'note'), ''),
          case when p ->> 'kind' = 'promise' then (p ->> 'promised_on')::date end, (p ->> 'amount')::bigint);
end;
$$;

-- Who may see it is the same as for party_statement(). advance: money taken for orders, which is inside the balance.
create or replace function public.statement_between(p_party uuid, p_from timestamptz, p_until timestamptz)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
begin
  perform app.check_period(p_from, p_until);
  if v_biz is null or not exists (
    select 1 from public.parties p where p.id = p_party and p.business_id = v_biz
      and (p.kind in ('customer', 'retailer') or public.member_role(v_biz) in ('owner', 'manager'))
  ) then
    raise exception 'This account cannot be opened here' using errcode = '42501';
  end if;
  return (
    with e as (
      select l.source_id, l.kind, min(l.at) as at, sum(l.amount)::bigint as net, coalesce(sum(l.amount) filter (where l.account = 'customer_advance'), 0)::bigint as advance
      from public.book_lines l where l.business_id = v_biz and l.party_id = p_party and l.at < p_until group by 1, 2
    )
    select jsonb_build_object(
      'opening', coalesce(sum(e.net) filter (where e.at < p_from), 0), 'advance', coalesce(-sum(e.advance), 0),
      'rows', coalesce(jsonb_agg(jsonb_build_object('id', e.source_id, 'at', e.at, 'net', e.net, 'text', app.entry_text(e.source_id, e.kind)) order by e.at, e.source_id)
        filter (where e.at >= p_from and e.net <> 0), '[]')) from e);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Quotations, bill notes and the look of an invoice
-- ---------------------------------------------------------------------------------------------

-- Kept on the counter too, for work without internet. The logo is asked separately, because it is large.
create or replace function public.live_selling()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
begin
  if v_biz is null then
    raise exception 'Only the shop can open this' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'extras', (select coalesce(jsonb_agg(jsonb_build_object('bill_id', x.bill_id, 'note', x.note, 'quotation_id', x.quotation_id)), '[]')
      from (select * from public.bill_extras e where e.business_id = v_biz order by e.at desc limit 2000) x),
    'quotes', (select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'no', q.quote_no, 'at', q.made_at, 'valid_until', q.valid_until, 'location_id', q.location_id,
        'party_id', q.party_id, 'name', q.name, 'mobile', q.mobile, 'note', q.note, 'price_mode', q.price_mode, 'lines', q.lines, 'total', q.total, 'by', q.staff_id,
        'cancelled_at', q.cancelled_at,
        'bill_no', (select b.bill_no from public.bill_extras x join public.bills b on b.id = x.bill_id where x.quotation_id = q.id and b.status <> 'cancelled' order by b.billed_at limit 1))
        order by q.made_at desc), '[]')
      from (select * from public.quotations q where q.business_id = v_biz order by q.made_at desc limit 200) q),
    'print', (select coalesce(jsonb_agg(to_jsonb(s) - 'logo' - 'business_id' - 'updated_at'), '[]') from public.print_settings s where s.business_id = v_biz));
end;
$$;

create or replace function public.shop_logo(p_firm uuid)
returns text
language plpgsql stable security definer set search_path = public
as $$
begin
  return (select s.logo from public.print_settings s where s.business_id = app.my_shop() and s.firm_id = p_firm);
end;
$$;

-- p: {id, location_id, party_id, name, mobile, valid_until, note, staff_id, lines: [{variant_id, qty, rate}]}.
-- Returns its number. The total is worked out here with the tax rules of today.
create or replace function public.save_quotation(p jsonb)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  v_me public.staff%rowtype := app.actor(v_biz, (p ->> 'staff_id')::uuid);
  v_id uuid := (p ->> 'id')::uuid;
  v_place uuid := coalesce((select d.location_id from public.current_device() d), (p ->> 'location_id')::uuid);
  v_until date := (p ->> 'valid_until')::date;
  v_mode text := app.price_mode(v_biz);
  v_no text;
  v_lines jsonb;
  v_total bigint;
begin
  select q.quote_no into v_no from public.quotations q where q.id = v_id and q.business_id = v_biz;
  if found then
    return v_no;
  end if;
  if not exists (select 1 from public.locations where id = v_place and business_id = v_biz) then
    raise exception 'Choose the store';
  end if;
  if v_until is null or v_until < public.ist_day(now()) or v_until > public.ist_day(now()) + 365 then
    raise exception 'Choose until when the price is good, at most a year';
  end if;
  if p ->> 'party_id' is not null and not exists (
    select 1 from public.parties where id = (p ->> 'party_id')::uuid and business_id = v_biz and kind in ('customer', 'retailer') and erased_at is null) then
    raise exception 'Customer not found';
  end if;
  if p ->> 'party_id' is null and trim(coalesce(p ->> 'name', '')) = '' and coalesce(p ->> 'mobile', '') = '' then
    raise exception 'Enter the name or mobile of the customer';
  end if;
  if jsonb_typeof(p -> 'lines') is distinct from 'array' or jsonb_array_length(p -> 'lines') not between 1 and 200 then
    raise exception 'Add an item';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p -> 'lines') x left join public.variants v on v.id = (x ->> 'variant_id')::uuid and v.business_id = v_biz
    where v.id is null or coalesce((x ->> 'qty')::integer, 0) not between 1 and 99999 or coalesce((x ->> 'rate')::bigint, 0) <= 0 or (v_mode = 'inclusive' and (x ->> 'rate')::bigint > v.mrp)
  ) then
    raise exception 'Check the items: a price must be above zero and not above the MRP';
  end if;
  select jsonb_agg(jsonb_build_object('variant_id', x ->> 'variant_id', 'qty', (x ->> 'qty')::integer, 'rate', (x ->> 'rate')::bigint) order by i),
         app.quote_total(v_biz, v_place, v_mode, jsonb_agg(jsonb_build_object('design_id', v.design_id, 'qty', (x ->> 'qty')::integer, 'unit_price', (x ->> 'rate')::bigint)))
  into v_lines, v_total
  from jsonb_array_elements(p -> 'lines') with ordinality t (x, i) join public.variants v on v.id = (x ->> 'variant_id')::uuid;
  v_no := app.next_number(v_biz, 'QTN', now());
  insert into public.quotations (id, business_id, location_id, quote_no, valid_until, party_id, name, mobile, note, price_mode, lines, total, staff_id)
  values (v_id, v_biz, v_place, v_no, v_until, (p ->> 'party_id')::uuid, nullif(trim(p ->> 'name'), ''), nullif(p ->> 'mobile', ''), nullif(trim(p ->> 'note'), ''), v_mode, v_lines, v_total, v_me.id);
  return v_no;
end;
$$;

create or replace function public.cancel_quotation(p_quotation uuid, p_staff uuid default null)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  v_me public.staff%rowtype := app.actor(v_biz, p_staff);
begin
  if exists (select 1 from public.bill_extras x join public.bills b on b.id = x.bill_id where x.business_id = v_biz and x.quotation_id = p_quotation and b.status <> 'cancelled') then
    raise exception 'This quotation is already billed';
  end if;
  update public.quotations set cancelled_at = now(), cancelled_by = v_me.id where id = p_quotation and business_id = v_biz and cancelled_at is null;
end;
$$;

-- p: {bill_id, note, quotation_id, staff_id}. Sent after the bill itself, so it can never hold up a bill.
-- A counter writes only on its own new bills.
create or replace function public.save_bill_extra(p jsonb)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  v_me public.staff%rowtype := app.actor(v_biz, (p ->> 'staff_id')::uuid);
  v_device uuid := (select d.id from public.current_device() d);
begin
  if not exists (select 1 from public.bills b where b.id = (p ->> 'bill_id')::uuid and b.business_id = v_biz
                   and (v_device is null or (b.device_id = v_device and b.synced_at > now() - interval '2 days'))) then
    raise exception 'Bill not found';
  end if;
  insert into public.bill_extras (business_id, bill_id, note, quotation_id, staff_id)
  values (v_biz, (p ->> 'bill_id')::uuid, nullif(trim(p ->> 'note'), ''),
          (select q.id from public.quotations q where q.id = (p ->> 'quotation_id')::uuid and q.business_id = v_biz), v_me.id)
  on conflict (business_id, bill_id) do update set note = excluded.note, quotation_id = coalesce(bill_extras.quotation_id, excluded.quotation_id);
end;
$$;

-- p: {firm_id, terms, footer, bank_name, account_name, account_no, ifsc, paper, logo}. Without "logo" the old one stays; null removes it.
create or replace function public.save_print_settings(p jsonb)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
begin
  perform app.owner(v_biz, 'change the invoice');
  insert into public.print_settings as s (business_id, firm_id, terms, footer, bank_name, account_name, account_no, ifsc, paper, logo, logo_at)
  values (v_biz, (p ->> 'firm_id')::uuid, trim(coalesce(p ->> 'terms', '')), trim(coalesce(p ->> 'footer', '')), trim(coalesce(p ->> 'bank_name', '')),
          trim(coalesce(p ->> 'account_name', '')), trim(coalesce(p ->> 'account_no', '')), upper(trim(coalesce(p ->> 'ifsc', ''))), coalesce(p ->> 'paper', 'A4'),
          p ->> 'logo', case when p ->> 'logo' is not null then now() end)
  on conflict (business_id, firm_id) do update set terms = excluded.terms, footer = excluded.footer, bank_name = excluded.bank_name, account_name = excluded.account_name,
    account_no = excluded.account_no, ifsc = excluded.ifsc, paper = excluded.paper, updated_at = now(),
    logo = case when p ? 'logo' then excluded.logo else s.logo end, logo_at = case when p ? 'logo' then excluded.logo_at else s.logo_at end;
end;
$$;

-- The last pairs one buyer took, for the counter while billing. No cost.
create or replace function public.last_bought(p_customer uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
begin
  if v_biz is null then
    raise exception 'Only the shop can open this' using errcode = '42501';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object('at', b.billed_at, 'variant_id', t.variant_id, 'qty', l.qty, 'price', l.unit_price) order by b.billed_at desc, l.line_no), '[]')
    from (select * from public.bills x where x.business_id = v_biz and x.customer_id = p_customer and x.status <> 'cancelled' order by x.billed_at desc limit 3) b
    join public.bill_lines l on l.bill_id = b.id join public.batches t on t.id = l.batch_id);
end;
$$;

do $$
declare
  f regprocedure;
begin
  foreach f in array array[
    'public.owner_desk()', 'public.day_end(date, uuid)', 'public.collections()', 'public.save_collection_note(jsonb)',
    'public.statement_between(uuid, timestamptz, timestamptz)', 'public.live_selling()', 'public.shop_logo(uuid)', 'public.save_quotation(jsonb)',
    'public.cancel_quotation(uuid, uuid)', 'public.save_bill_extra(jsonb)', 'public.save_print_settings(jsonb)', 'public.last_bought(uuid)', 'public.bill_open(uuid)'
  ]::regprocedure[] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$$;
