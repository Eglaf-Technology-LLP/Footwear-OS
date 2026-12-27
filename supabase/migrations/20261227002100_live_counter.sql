-- Footwear OS: more for the counter.
--
--   * Gift vouchers: a credit note that was paid for (GV/…). It pays for a bill exactly like a credit note.
--   * Offers with a code, "3 pairs for ₹999", and one pair of each kind at one price.
--   * deliveries: a bill whose pairs go to the customer's home.
--   * parties.language: the language of a customer's bill.
--   * counter_events, watch(): pairs taken off a bill before it was saved, beside cancelled bills and discounts.
--   * live_counter(): what a counter needs of all this.
-- app.save_bill() is changed in one place only: where it looks for the number of a credit note.

do $$
begin
  if to_regclass('public.deliveries') is not null then
    raise exception 'This file was already run. There is nothing more to do.';
  end if;
  if to_regprocedure('public.live_care()') is null then
    raise exception 'First run the file 20261227002000_live_care.sql';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Gift vouchers
-- ---------------------------------------------------------------------------------------------

-- A credit note is never changed, so the note says only the number and the amount; who bought it and
-- whether it was taken back is beside it.
alter table public.credit_notes
  alter column return_id drop not null,
  add column voucher_no text,
  add constraint credit_notes_source check ((return_id is null) <> (voucher_no is null)),
  add constraint credit_notes_voucher_no unique (business_id, voucher_no);

create table public.gift_vouchers (
  note_id uuid primary key,
  business_id uuid not null references public.businesses (id) on delete cascade,
  location_id uuid not null,
  sold_by uuid not null,
  paid_how text not null check (paid_how in ('cash', 'upi', 'card')),
  buyer text check (length(buyer) <= 100),
  mobile text check (mobile ~ '^[6-9][0-9]{9}$'),
  voided_at timestamptz,
  voided_by uuid,
  foreign key (business_id, note_id) references public.credit_notes (business_id, id),
  foreign key (business_id, location_id) references public.locations (business_id, id),
  foreign key (business_id, sold_by) references public.staff (business_id, id),
  foreign key (business_id, voided_by) references public.staff (business_id, id)
);

create or replace function public.credit_note_before_insert()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if new.voucher_no is not null then
    return new;
  end if;
  if not exists (
    select 1 from public.sales_returns r
    where r.id = new.return_id and r.settle = 'credit_note' and r.total = new.amount
  ) then
    raise exception 'A credit note is for the amount of a return settled by credit note';
  end if;
  return new;
end;
$$;

create or replace view public.credit_note_balances with (security_invoker = true) as
select n.id, n.business_id, coalesce(r.return_no, n.voucher_no) as note_no, n.customer_id, n.customer_mobile, n.amount, n.expires_at,
       case when g.voided_at is null then n.amount - coalesce((
         select sum(u.amount) from public.credit_note_uses u
         join public.bills b on b.id = u.bill_id
         where u.credit_note_id = n.id and b.status <> 'cancelled'
       ), 0)::bigint else 0 end as balance
from public.credit_notes n
left join public.sales_returns r on r.id = n.return_id
left join public.gift_vouchers g on g.note_id = n.id;

create or replace function app.gift_voucher_open()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if exists (select 1 from public.gift_vouchers g where g.note_id = new.credit_note_id and g.voided_at is not null) then
    raise exception 'This gift voucher was taken back';
  end if;
  return new;
end;
$$;
-- After credit_note_uses_check, which locks the note.
create trigger credit_note_uses_voucher before insert on public.credit_note_uses
  for each row execute function app.gift_voucher_open();

do $$
declare
  v_old text := pg_get_functiondef((select p.oid from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'app' and p.proname = 'save_bill'));
  v_new text;
begin
  v_new := regexp_replace(v_old,
    'from\s+public\.credit_notes\s+n\s+join\s+public\.sales_returns\s+s\s+on\s+s\.id\s*=\s*n\.return_id\s+where\s+n\.business_id\s*=\s*v_business\s+and\s+s\.return_no\s*=\s*v_pay\s*->>\s*''reference''',
    'from public.credit_notes n left join public.sales_returns s on s.id = n.return_id
      where n.business_id = v_business and coalesce(s.return_no, n.voucher_no) = v_pay ->> ''reference''');
  if v_new = v_old then
    raise exception 'save_bill() is not the version this file expects';
  end if;
  execute v_new;
end;
$$;

-- p: {id, location_id, amount, buyer, mobile, how, reference, shift_id, staff_id}. Valid for one year.
create or replace function public.sell_gift_voucher(p jsonb)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  v_me public.staff%rowtype := app.actor(v_biz, (p ->> 'staff_id')::uuid);
  v_place uuid := coalesce((select d.location_id from public.current_device() d), (p ->> 'location_id')::uuid);
  v_id uuid := (p ->> 'id')::uuid;
  v_amount bigint := (p ->> 'amount')::bigint;
  v_no text;
begin
  select n.voucher_no into v_no from public.credit_notes n where n.id = v_id and n.business_id = v_biz;
  if found then
    return v_no;
  end if;
  if not exists (select 1 from public.locations where id = v_place and business_id = v_biz) then
    raise exception 'Choose the store';
  end if;
  if v_amount is null or v_amount < 10000 or v_amount > 10000000 or v_amount % 100 <> 0 then
    raise exception 'A gift voucher is for ₹100 to ₹1,00,000, in whole rupees';
  end if;
  if coalesce(p ->> 'how', '') not in ('cash', 'upi', 'card') then
    raise exception 'Choose how the money moved';
  end if;
  v_no := app.next_number(v_biz, 'GV', now());
  perform app.record_money(v_biz, v_me.id, 'in', v_amount, p, 'credit_notes', null, 'Gift voucher ' || v_no || ' sold', v_id, null, v_no);
  insert into public.credit_notes (id, business_id, voucher_no, amount, expires_at) values (v_id, v_biz, v_no, v_amount, now() + interval '1 year');
  insert into public.gift_vouchers (note_id, business_id, location_id, sold_by, paid_how, buyer, mobile)
  values (v_id, v_biz, v_place, v_me.id, p ->> 'how', nullif(trim(p ->> 'buyer'), ''), nullif(p ->> 'mobile', ''));
  return v_no;
end;
$$;

-- A voucher sold by mistake: the money goes back, if nothing was bought with it. p: {id, how, reference, shift_id}.
create or replace function public.void_gift_voucher(p jsonb)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  v_me public.staff%rowtype := app.senior(v_biz, 'take a gift voucher back');
  n public.credit_notes%rowtype;
begin
  select * into n from public.credit_notes where id = (p ->> 'id')::uuid and business_id = v_biz and voucher_no is not null for update;
  if not found then
    raise exception 'This voucher was not found';
  end if;
  if exists (select 1 from public.gift_vouchers g where g.note_id = n.id and g.voided_at is not null) then
    return;
  end if;
  if exists (select 1 from public.credit_note_uses u join public.bills b on b.id = u.bill_id where u.credit_note_id = n.id and b.status <> 'cancelled') then
    raise exception 'Something was already bought with this voucher';
  end if;
  if n.expires_at <= now() then
    raise exception 'This voucher has expired';
  end if;
  perform app.record_money(v_biz, v_me.id, 'out', n.amount, p, 'credit_notes', null, 'Gift voucher ' || n.voucher_no || ' taken back', n.id, null, n.voucher_no);
  update public.gift_vouchers set voided_at = now(), voided_by = v_me.id where note_id = n.id;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Offers
-- ---------------------------------------------------------------------------------------------

alter table public.offers
  drop constraint offers_kind_check,
  add constraint offers_kind_check check (kind in ('percent', 'flat', 'buy_get', 'second_pair', 'bundle', 'set')),
  -- bundle: "buy" pairs for "amount". set: one pair of each category for "amount".
  add constraint offers_bundle check (kind <> 'bundle' or (buy > 1 and amount > 0)),
  add constraint offers_set check (kind <> 'set' or (cardinality(categories) between 2 and 5 and amount > 0)),
  -- Given only to a customer who says it.
  add column code text check (code ~ '^[A-Z0-9]{3,12}$');
create unique index offers_code on public.offers (business_id, code) where code is not null and active;

-- app.offer_discount() asks this one for the offer as it is now and as it was before a change.
create or replace function app.offer_discount_of(o public.offers, p_pairs jsonb, p_day date)
returns bigint
language sql stable
as $$
  with pairs as (
    select (x ->> 'unit_price')::bigint as price, x ->> 'category' as category,
           row_number() over (order by (x ->> 'unit_price')::bigint desc) - 1 as i,
           row_number() over (partition by x ->> 'category' order by (x ->> 'unit_price')::bigint desc) as nth,
           count(*) over () as n
    from jsonb_array_elements(p_pairs) x
    cross join lateral generate_series(1, (x ->> 'qty')::integer)
    where (x ->> 'unit_price')::bigint >= (x ->> 'list_price')::bigint
      and (cardinality(o.categories) = 0 or x ->> 'category' = any (o.categories))
  ), combos as (
    -- A combo that costs more than its pairs gives nothing.
    select greatest(0, sum(price) - o.amount) as off from pairs where o.kind = 'bundle' and o.buy > 0 group by i / greatest(o.buy, 1) having count(*) = o.buy
    union all
    select greatest(0, sum(price) - o.amount) from pairs where o.kind = 'set' group by nth having count(*) = cardinality(o.categories)
  ), sums as (
    select coalesce(sum(price), 0) as total,
           case o.kind
             when 'percent' then coalesce(sum(price), 0) * o.percent / 100
             when 'flat' then o.amount
             -- Dearest first: in every full group the cheapest pairs are free.
             when 'buy_get' then coalesce(sum(price) filter (where i % greatest(o.buy + o.get, 1) >= o.buy and (i / greatest(o.buy + o.get, 1) + 1) * (o.buy + o.get) <= n), 0)
             when 'second_pair' then coalesce(sum(price) filter (where i % 2 = 1), 0) * o.percent / 100
             else (select coalesce(sum(c.off), 0) from combos c)
           end as off
    from pairs
  )
  select case when not o.active or p_day not between o.starts_on and o.ends_on or total = 0 or total < o.min_bill then 0
              else least(total, floor(off / 100) * 100) end::bigint
  from sums;
$$;

-- ---------------------------------------------------------------------------------------------
-- Delivery to the customer's home
-- ---------------------------------------------------------------------------------------------

create table public.deliveries (
  id uuid primary key,
  business_id uuid not null references public.businesses (id) on delete cascade,
  location_id uuid not null,
  bill_id uuid not null,
  made_at timestamptz not null default now(),
  staff_id uuid not null,
  name text check (length(name) <= 100),
  mobile text check (mobile ~ '^[6-9][0-9]{9}$'),
  address text check (length(address) <= 300),
  note text check (length(note) <= 200),
  -- Taken at the door, apart from the bill.
  charge bigint not null default 0 check (charge between 0 and 1000000),
  due_on date not null,
  carrier text check (length(carrier) between 1 and 100),
  sent_at timestamptz,
  outcome text check (outcome in ('delivered', 'back')),
  closed_at timestamptz,
  closed_by uuid,
  unique (business_id, id),
  unique (business_id, bill_id),
  check ((outcome is null) = (closed_at is null)),
  foreign key (business_id, location_id) references public.locations (business_id, id),
  foreign key (business_id, bill_id) references public.bills (business_id, id),
  foreign key (business_id, staff_id) references public.staff (business_id, id),
  foreign key (business_id, closed_by) references public.staff (business_id, id)
);
create index deliveries_open on public.deliveries (business_id) where closed_at is null;

-- The history says what was done, but not who or where.
create or replace function app.audit_counter()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_hide constant text[] := array['name', 'buyer', 'mobile', 'address', 'note'];
begin
  insert into public.audit_events (business_id, table_name, record_id, action, old_data, new_data, actor)
  values (new.business_id, tg_table_name, coalesce(to_jsonb(new) ->> 'id', to_jsonb(new) ->> 'note_id'), lower(tg_op), case when tg_op = 'UPDATE' then to_jsonb(old) - v_hide end, to_jsonb(new) - v_hide, auth.uid());
  return new;
end;
$$;
create trigger audit_deliveries after insert or update on public.deliveries for each row execute function app.audit_counter();
create trigger audit_gift_vouchers after insert or update on public.gift_vouchers for each row execute function app.audit_counter();

-- p: {id, bill_id, name, mobile, address, note, charge, due_on, staff_id}. Sent after the bill, so a counter without internet can make it too.
create or replace function public.save_delivery(p jsonb)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  v_me public.staff%rowtype := app.actor(v_biz, (p ->> 'staff_id')::uuid);
  b public.bills%rowtype;
begin
  if exists (select 1 from public.deliveries where id = (p ->> 'id')::uuid and business_id = v_biz) then
    return;
  end if;
  select * into b from public.bills where id = (p ->> 'bill_id')::uuid and business_id = v_biz;
  if not found then
    raise exception 'The bill is not on the server yet';
  end if;
  if exists (select 1 from public.deliveries where bill_id = b.id) then
    raise exception 'This bill already has a delivery';
  end if;
  if length(trim(coalesce(p ->> 'address', ''))) < 5 then
    raise exception 'Enter the address';
  end if;
  insert into public.deliveries (id, business_id, location_id, bill_id, staff_id, name, mobile, address, note, charge, due_on)
  values ((p ->> 'id')::uuid, v_biz, b.location_id, b.id, v_me.id, nullif(trim(p ->> 'name'), ''), nullif(p ->> 'mobile', ''), trim(p ->> 'address'), nullif(trim(p ->> 'note'), ''),
          coalesce((p ->> 'charge')::bigint, 0), (p ->> 'due_on')::date);
end;
$$;

-- p: {id, step, carrier, staff_id}. step: sent, delivered, back (the pairs came back to the shop; the bill is then returned or cancelled).
create or replace function public.move_delivery(p jsonb)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  v_me public.staff%rowtype := app.actor(v_biz, (p ->> 'staff_id')::uuid);
  v_step text := coalesce(p ->> 'step', '');
  d public.deliveries%rowtype;
begin
  select * into d from public.deliveries where id = (p ->> 'id')::uuid and business_id = v_biz for update;
  if not found then
    raise exception 'This delivery was not found';
  end if;
  if d.closed_at is not null then
    if d.outcome = v_step then
      return;
    end if;
    raise exception 'This delivery is already closed';
  end if;
  if v_step = 'sent' then
    if trim(coalesce(p ->> 'carrier', '')) = '' then
      raise exception 'Say who takes it';
    end if;
    update public.deliveries set carrier = trim(p ->> 'carrier'), sent_at = now() where id = d.id;
  elsif v_step in ('delivered', 'back') then
    update public.deliveries set outcome = v_step, closed_at = now(), closed_by = v_me.id, sent_at = coalesce(sent_at, now()) where id = d.id;
  else
    raise exception 'Choose what happened';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- The language of a customer's bill
-- ---------------------------------------------------------------------------------------------

alter table public.parties add column language text check (language in ('en', 'hi', 'gu'));

create or replace function public.set_party_language(p_party uuid, p_language text, p_staff uuid default null)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
begin
  perform app.actor(v_biz, p_staff);
  if p_language is null or p_language not in ('en', 'hi', 'gu') then
    raise exception 'Choose the language';
  end if;
  update public.parties set language = p_language where id = p_party and business_id = v_biz and kind in ('customer', 'retailer') and erased_at is null;
  if not found then
    raise exception 'Customer not found';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- What the owner should look at
-- ---------------------------------------------------------------------------------------------

create table public.counter_events (
  id uuid primary key,
  business_id uuid not null references public.businesses (id) on delete cascade,
  location_id uuid not null,
  at timestamptz not null,
  kind text not null check (kind in ('line_removed', 'bill_cleared', 'held_removed')),
  staff_id uuid not null,
  pairs integer not null check (pairs > 0),
  value bigint not null check (value >= 0),
  what text check (length(what) <= 120),
  foreign key (business_id, location_id) references public.locations (business_id, id),
  foreign key (business_id, staff_id) references public.staff (business_id, id)
);
create index counter_events_day on public.counter_events (business_id, at desc);

-- p_events: [{id, at, kind, staff_id, pairs, value, what, location_id}], at most 200. A counter sends them when it has internet.
create or replace function public.save_counter_events(p_events jsonb)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  v_place uuid := (select d.location_id from public.current_device() d);
begin
  if v_biz is null then
    raise exception 'Only the shop can do this' using errcode = '42501';
  end if;
  if jsonb_array_length(p_events) > 200 then
    raise exception 'Too many at once';
  end if;
  insert into public.counter_events (id, business_id, location_id, at, kind, staff_id, pairs, value, what)
  select (x ->> 'id')::uuid, v_biz, coalesce(v_place, (x ->> 'location_id')::uuid), greatest(least((x ->> 'at')::timestamptz, now()), now() - interval '30 days'), x ->> 'kind', s.id,
         (x ->> 'pairs')::integer, (x ->> 'value')::bigint, left(x ->> 'what', 120)
  from jsonb_array_elements(p_events) x join public.staff s on s.id = (x ->> 'staff_id')::uuid and s.business_id = v_biz
  on conflict (id) do nothing;
end;
$$;

create or replace function public.watch(p_from date, p_to date)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  v_from timestamptz := app.day_start(p_from);
  v_to timestamptz := app.day_start(p_to + 1);
begin
  perform app.senior(v_biz, 'see this list');
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then
    raise exception 'Choose at most one year';
  end if;
  return jsonb_build_object(
    'stamp', app.shop_stamp(v_biz),
    'people', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from (
      select s.id as staff_id,
        coalesce(e.n, 0) as removed, coalesce(e.value, 0) as removed_value, coalesce(b.n, 0) as bills, coalesce(b.list_total, 0) as list_total, coalesce(b.off, 0) as off,
        coalesce(c.n, 0) as cancelled, coalesce(c.value, 0) as cancelled_value, coalesce(r.n, 0) as returns, coalesce(r.value, 0) as returned_value, coalesce(h.short, 0) as short
      from public.staff s
      left join (select staff_id, sum(pairs)::integer as n, sum(value)::bigint as value from public.counter_events
                 where business_id = v_biz and at >= v_from and at < v_to group by 1) e on e.staff_id = s.id
      -- Discounts given by hand: an offer is the owner's own decision.
      left join (select created_by, count(*)::integer as n, sum(list_total)::bigint as list_total,
                        sum(line_discount + case when offer_id is null then bill_discount else 0 end)::bigint as off
                 from public.bills where business_id = v_biz and channel = 'retail' and status <> 'cancelled' and billed_at >= v_from and billed_at < v_to group by 1) b on b.created_by = s.id
      left join (select cancelled_by, count(*)::integer as n, sum(total)::bigint as value
                 from public.bills where business_id = v_biz and status = 'cancelled' and cancelled_at >= v_from and cancelled_at < v_to group by 1) c on c.cancelled_by = s.id
      left join (select created_by, count(*)::integer as n, sum(total)::bigint as value
                 from public.sales_returns where business_id = v_biz and returned_at >= v_from and returned_at < v_to group by 1) r on r.created_by = s.id
      left join (select closed_by, sum(-difference)::bigint as short
                 from public.shifts where business_id = v_biz and closed_at >= v_from and closed_at < v_to and difference < 0 group by 1) h on h.closed_by = s.id
      where s.business_id = v_biz) x
      where x.removed + x.bills + x.cancelled + x.returns > 0 or x.short > 0),
    'events', (select coalesce(jsonb_agg(to_jsonb(y) order by y.at desc), '[]') from (
      select at, kind, staff_id, pairs, value, what from public.counter_events where business_id = v_biz and at >= v_from and at < v_to
      union all
      select cancelled_at, 'bill_cancelled', cancelled_by, (select sum(l.qty)::integer from public.bill_lines l where l.bill_id = b.id), total, bill_no || ': ' || coalesce(cancel_reason, '')
      from public.bills b where business_id = v_biz and status = 'cancelled' and cancelled_at >= v_from and cancelled_at < v_to
      order by at desc limit 500) y));
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- What a counter needs
-- ---------------------------------------------------------------------------------------------

create or replace function public.live_counter()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  v_place uuid := (select d.location_id from public.current_device() d);
  v_month date := date_trunc('month', public.ist_day(now())::timestamp)::date;
  v_rules jsonb;
begin
  if v_biz is null then
    raise exception 'Only the shop can open this' using errcode = '42501';
  end if;
  v_rules := app.team_rules(v_biz);
  return jsonb_build_object(
    'codes', (select coalesce(jsonb_object_agg(o.id, o.code), '{}') from public.offers o where o.business_id = v_biz and o.code is not null),
    'languages', (select coalesce(jsonb_object_agg(p.id, p.language), '{}') from public.parties p where p.business_id = v_biz and p.language is not null and p.erased_at is null),
    'vouchers', (select coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'no', n.voucher_no, 'at', n.issued_at, 'amount', n.amount, 'balance', b.balance, 'expires_at', n.expires_at,
        'location_id', g.location_id, 'buyer', g.buyer, 'mobile', g.mobile, 'by', g.sold_by, 'how', g.paid_how, 'voided', g.voided_at is not null) order by n.issued_at desc), '[]')
      from public.gift_vouchers g join public.credit_notes n on n.id = g.note_id join public.credit_note_balances b on b.id = n.id
      where g.business_id = v_biz and n.issued_at > now() - interval '400 days'),
    'deliveries', (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'bill_id', d.bill_id, 'bill_no', b.bill_no, 'total', b.total, 'cancelled', b.status = 'cancelled', 'at', d.made_at,
        'location_id', d.location_id, 'by', d.staff_id, 'name', d.name, 'mobile', d.mobile, 'address', d.address, 'note', d.note, 'charge', d.charge, 'due_on', d.due_on,
        'carrier', d.carrier, 'sent_at', d.sent_at, 'outcome', d.outcome, 'closed_at', d.closed_at,
        'to_pay', coalesce((select b.total - sum(y.amount) from public.payments y where y.bill_id = b.id), b.total)) order by d.made_at desc), '[]')
      from public.deliveries d join public.bills b on b.id = d.bill_id
      where d.business_id = v_biz and (v_place is null or d.location_id = v_place) and (d.closed_at is null or d.closed_at > now() - interval '30 days')),
    -- Only sales against the target: no pay and no incentive.
    'targets', (select coalesce(jsonb_agg(jsonb_build_object('staff_id', t.staff_id, 'month', to_char(v_month, 'YYYY-MM'), 'target', t.amount,
        'sales', (select x.sales from app.own_sales(t.staff_id, v_month, v_rules) x))), '[]')
      from public.staff_targets t join public.staff s on s.id = t.staff_id and s.active where t.business_id = v_biz and t.month = v_month and t.amount > 0));
end;
$$;

-- A customer deleted on request also leaves these papers. Not while pairs are on the way to them.
create or replace function app.erase_counter()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_ids uuid[];
begin
  select coalesce(array_agg(d.id), '{}') into v_ids from public.deliveries d join public.bills b on b.id = d.bill_id
  where d.business_id = new.business_id and (d.mobile = old.mobile or b.customer_id = new.id);
  if exists (select 1 from public.deliveries d where d.id = any (v_ids) and d.closed_at is null) then
    raise exception 'Not deleted: pairs are on the way to this customer';
  end if;
  update public.deliveries set name = null, mobile = null, address = null, note = null where id = any (v_ids);
  update public.gift_vouchers set buyer = null, mobile = null where business_id = new.business_id and mobile = old.mobile;
  return new;
end;
$$;
create trigger parties_erase_counter after update of erased_at on public.parties
  for each row when (old.erased_at is null and new.erased_at is not null) execute function app.erase_counter();

do $$
declare
  t text;
  f regprocedure;
begin
  foreach t in array array['gift_vouchers', 'deliveries', 'counter_events'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon, authenticated', t);
    execute format('grant select on table public.%I to authenticated', t);
    execute format('create policy %I on public.%I for select to authenticated using (business_id in (select public.my_businesses_as(array[''owner'', ''manager''])))', t || '_read', t);
  end loop;
  foreach f in array array[
    'public.sell_gift_voucher(jsonb)', 'public.void_gift_voucher(jsonb)', 'public.save_delivery(jsonb)', 'public.move_delivery(jsonb)', 'public.set_party_language(uuid, text, uuid)',
    'public.save_counter_events(jsonb)', 'public.watch(date, date)', 'public.live_counter()'
  ]::regprocedure[] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$$;
