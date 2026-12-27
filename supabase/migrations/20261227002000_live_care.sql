-- Footwear OS: sizes that were asked for and not here, people to tell when they come, and pairs taken for
-- repair or with a complaint.
--
--   * size_requests: one line for each pair a customer wanted and did not get. With a mobile number, the
--     shop tells the person when the size comes. The number is removed when the request is closed.
--   * repairs, repair_photos: a slip number, a promised day, and the lot the pair came from.
--   * price_tops(): the price before the first cut, for the page that clears old stock.
--   * live_care(): what a counter needs. care_year(): the last year for the office.
-- No old table, function or figure is changed. Neither moves stock or money.

do $$
begin
  if to_regclass('public.size_requests') is not null then
    raise exception 'This file was already run. There is nothing more to do.';
  end if;
end;
$$;

create table public.size_requests (
  id uuid primary key,
  business_id uuid not null references public.businesses (id) on delete cascade,
  location_id uuid not null,
  asked_at timestamptz not null default now(),
  -- A size of the list, or a design with a size that was never bought, or only words.
  variant_id uuid,
  design_id uuid,
  size text check (length(size) between 1 and 10),
  what text check (length(what) between 1 and 100),
  -- The price of one pair, in paise. 0: not known.
  value bigint not null default 0 check (value >= 0),
  name text check (length(name) <= 100),
  mobile text check (mobile ~ '^[6-9][0-9]{9}$'),
  staff_id uuid not null,
  told_at timestamptz,
  outcome text check (outcome in ('bought', 'dropped', 'mistake')),
  closed_at timestamptz,
  unique (business_id, id),
  check (design_id is not null or what is not null),
  check (variant_id is null or design_id is not null),
  check ((outcome is null) = (closed_at is null)),
  foreign key (business_id, location_id) references public.locations (business_id, id),
  foreign key (business_id, variant_id) references public.variants (business_id, id),
  foreign key (business_id, design_id) references public.designs (business_id, id),
  foreign key (business_id, staff_id) references public.staff (business_id, id)
);
create index size_requests_day on public.size_requests (business_id, asked_at desc);
create index size_requests_waiting on public.size_requests (business_id) where mobile is not null and outcome is null;

create table public.repairs (
  id uuid primary key,
  business_id uuid not null references public.businesses (id) on delete cascade,
  location_id uuid not null,
  repair_no text not null, -- REP/2627/0000001, its own series
  kind text not null check (kind in ('repair', 'complaint')),
  taken_at timestamptz not null default now(),
  staff_id uuid not null,
  name text check (length(name) <= 100),
  mobile text check (mobile ~ '^[6-9][0-9]{9}$'),
  bill_id uuid,
  -- The lot says from which vendor the pair came. Missing: not one of our pairs.
  batch_id uuid,
  item text check (length(item) between 1 and 100),
  problem text not null check (problem in ('sole', 'stitching', 'strap', 'heel', 'colour', 'size', 'other')),
  note text check (length(note) <= 300),
  charge bigint not null default 0 check (charge between 0 and 100000000),
  due_on date not null,
  sent_to text check (length(sent_to) between 1 and 100),
  sent_at timestamptz,
  ready_at timestamptz,
  outcome text check (outcome in ('repaired', 'replaced', 'money_back', 'not_repaired')),
  closed_at timestamptz,
  closed_by uuid,
  unique (business_id, id),
  unique (business_id, repair_no),
  check (batch_id is not null or item is not null),
  check ((outcome is null) = (closed_at is null)),
  foreign key (business_id, location_id) references public.locations (business_id, id),
  foreign key (business_id, bill_id) references public.bills (business_id, id),
  foreign key (business_id, batch_id) references public.batches (business_id, id),
  foreign key (business_id, staff_id) references public.staff (business_id, id),
  foreign key (business_id, closed_by) references public.staff (business_id, id)
);
create index repairs_day on public.repairs (business_id, taken_at desc);
create index repairs_open on public.repairs (business_id) where closed_at is null;

-- Apart from the slip, because a photo is large and is looked at one at a time.
create table public.repair_photos (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  repair_id uuid not null,
  photo text not null check (length(photo) <= 200000 and photo ~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$'),
  unique (business_id, repair_id),
  foreign key (business_id, repair_id) references public.repairs (business_id, id) on delete cascade
);

-- The history says what was done, but not the name, the number or the words about a person.
create or replace function app.audit_care()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_hide constant text[] := array['name', 'mobile', 'note'];
begin
  insert into public.audit_events (business_id, table_name, record_id, action, old_data, new_data, actor)
  values (new.business_id, tg_table_name, new.id::text, lower(tg_op), case when tg_op = 'UPDATE' then to_jsonb(old) - v_hide end, to_jsonb(new) - v_hide, auth.uid());
  return new;
end;
$$;
create trigger audit_size_requests after insert or update on public.size_requests for each row execute function app.audit_care();
create trigger audit_repairs after insert or update on public.repairs for each row execute function app.audit_care();

do $$
declare
  t text;
begin
  foreach t in array array['size_requests', 'repairs', 'repair_photos'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon, authenticated', t);
    execute format('grant select on table public.%I to authenticated', t);
    execute format('create policy %I on public.%I for select to authenticated using (business_id in (select public.my_businesses_as(array[''owner'', ''manager'', ''device''])))', t || '_read', t);
  end loop;
end;
$$;

-- A customer deleted on request also leaves these papers. Not while the shop still has a pair of theirs.
create or replace function app.erase_care()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_repairs uuid[];
begin
  select coalesce(array_agg(r.id), '{}') into v_repairs
  from public.repairs r left join public.bills b on b.id = r.bill_id
  where r.business_id = new.business_id and (r.mobile = old.mobile or b.customer_id = new.id);
  if exists (select 1 from public.repairs r where r.id = any (v_repairs) and r.closed_at is null) then
    raise exception 'Not deleted: a pair of this customer is still here for repair';
  end if;
  update public.repairs set name = null, mobile = null, note = null where id = any (v_repairs);
  delete from public.repair_photos where repair_id = any (v_repairs);
  update public.size_requests set name = null, mobile = null where business_id = new.business_id and mobile = old.mobile;
  return new;
end;
$$;
create trigger parties_erase_care after update of erased_at on public.parties
  for each row when (old.erased_at is null and new.erased_at is not null) execute function app.erase_care();

-- ---------------------------------------------------------------------------------------------
-- Sizes that were not here
-- ---------------------------------------------------------------------------------------------

-- p: {id, location_id, asked_at, variant_id, design_id, size, what, name, mobile, staff_id}. A counter without
-- internet sends it later, so the time is its own, at most 30 days old.
create or replace function public.save_size_request(p jsonb)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  v_me public.staff%rowtype := app.actor(v_biz, (p ->> 'staff_id')::uuid);
  v_place uuid := coalesce((select d.location_id from public.current_device() d), (p ->> 'location_id')::uuid);
  v_variant public.variants%rowtype;
  v_design uuid := (p ->> 'design_id')::uuid;
  v_size text := nullif(upper(trim(p ->> 'size')), '');
  v_value bigint := 0;
begin
  if exists (select 1 from public.size_requests where id = (p ->> 'id')::uuid and business_id = v_biz) then
    return;
  end if;
  if not exists (select 1 from public.locations where id = v_place and business_id = v_biz) then
    raise exception 'Choose the store';
  end if;
  if p ->> 'variant_id' is not null then
    select * into v_variant from public.variants where id = (p ->> 'variant_id')::uuid and business_id = v_biz;
    if not found then
      raise exception 'This size is not in the list any more';
    end if;
    v_design := v_variant.design_id;
    v_size := v_variant.size;
    v_value := v_variant.list_price;
  elsif v_design is not null then
    if not exists (select 1 from public.designs where id = v_design and business_id = v_biz) then
      raise exception 'This design is not in the list any more';
    end if;
    if v_size is null then
      raise exception 'Enter the size';
    end if;
    select coalesce(max(v.list_price), 0) into v_value from public.variants v where v.design_id = v_design and v.business_id = v_biz;
  elsif trim(coalesce(p ->> 'what', '')) = '' then
    raise exception 'Write what was asked for';
  end if;
  insert into public.size_requests (id, business_id, location_id, asked_at, variant_id, design_id, size, what, value, name, mobile, staff_id)
  values ((p ->> 'id')::uuid, v_biz, v_place, greatest(least(coalesce((p ->> 'asked_at')::timestamptz, now()), now()), now() - interval '30 days'),
          v_variant.id, v_design, v_size, nullif(trim(p ->> 'what'), ''), v_value, nullif(trim(p ->> 'name'), ''), nullif(p ->> 'mobile', ''), v_me.id);
end;
$$;

-- p_step: told (the message was opened), bought, dropped (no longer wanted), mistake (never asked for).
-- Closing removes the name and the number: they were given only for the message.
create or replace function public.close_size_request(p_id uuid, p_step text, p_staff uuid default null)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  r public.size_requests%rowtype;
begin
  perform app.actor(v_biz, p_staff);
  if p_step is null or p_step not in ('told', 'bought', 'dropped', 'mistake') then
    raise exception 'Choose what happened';
  end if;
  select * into r from public.size_requests where id = p_id and business_id = v_biz for update;
  if not found then
    raise exception 'This request was not found';
  end if;
  if r.outcome is not null then
    if p_step in ('told', r.outcome) then
      return;
    end if;
    raise exception 'This request is already closed';
  end if;
  if p_step = 'told' then
    update public.size_requests set told_at = now() where id = r.id;
  else
    update public.size_requests set outcome = p_step, closed_at = now(), name = null, mobile = null where id = r.id;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Repairs and complaints
-- ---------------------------------------------------------------------------------------------

-- p: {id, location_id, kind, name, mobile, bill_id, batch_id, item, problem, note, charge, due_on, photo, staff_id}.
create or replace function public.save_repair(p jsonb)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  v_me public.staff%rowtype := app.actor(v_biz, (p ->> 'staff_id')::uuid);
  v_place uuid := coalesce((select d.location_id from public.current_device() d), (p ->> 'location_id')::uuid);
  v_id uuid := (p ->> 'id')::uuid;
  v_due date := (p ->> 'due_on')::date;
  v_no text;
begin
  select r.repair_no into v_no from public.repairs r where r.id = v_id and r.business_id = v_biz;
  if found then
    return v_no;
  end if;
  if not exists (select 1 from public.locations where id = v_place and business_id = v_biz) then
    raise exception 'Choose the store';
  end if;
  if trim(coalesce(p ->> 'name', '')) = '' and coalesce(p ->> 'mobile', '') = '' then
    raise exception 'Enter the name or mobile of the customer';
  end if;
  if p ->> 'batch_id' is not null and not exists (select 1 from public.batches where id = (p ->> 'batch_id')::uuid and business_id = v_biz) then
    raise exception 'This lot is not in the list';
  end if;
  if p ->> 'bill_id' is not null and not exists (select 1 from public.bills where id = (p ->> 'bill_id')::uuid and business_id = v_biz) then
    raise exception 'The bill is not on the server yet. Send it first, or leave it out.';
  end if;
  if p ->> 'batch_id' is null and trim(coalesce(p ->> 'item', '')) = '' then
    raise exception 'Say which pair it is';
  end if;
  if v_due is null or v_due < public.ist_day(now()) or v_due > public.ist_day(now()) + 365 then
    raise exception 'Choose the promised day, today or later';
  end if;
  v_no := app.next_number(v_biz, 'REP', now());
  insert into public.repairs (id, business_id, location_id, repair_no, kind, staff_id, name, mobile, bill_id, batch_id, item, problem, note, charge, due_on)
  values (v_id, v_biz, v_place, v_no, p ->> 'kind', v_me.id, nullif(trim(p ->> 'name'), ''), nullif(p ->> 'mobile', ''), (p ->> 'bill_id')::uuid, (p ->> 'batch_id')::uuid,
          nullif(trim(p ->> 'item'), ''), p ->> 'problem', nullif(trim(p ->> 'note'), ''), coalesce((p ->> 'charge')::bigint, 0), v_due);
  if coalesce(p ->> 'photo', '') <> '' then
    insert into public.repair_photos (business_id, repair_id, photo) values (v_biz, v_id, p ->> 'photo');
  end if;
  return v_no;
end;
$$;

-- p: {id, step, sent_to, outcome, due_on, staff_id}. step: sent, ready, given, day (a new promised day).
create or replace function public.move_repair(p jsonb)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  v_me public.staff%rowtype := app.actor(v_biz, (p ->> 'staff_id')::uuid);
  v_step text := p ->> 'step';
  r public.repairs%rowtype;
begin
  select * into r from public.repairs where id = (p ->> 'id')::uuid and business_id = v_biz for update;
  if not found then
    raise exception 'This slip was not found';
  end if;
  if r.closed_at is not null then
    if v_step = 'given' and r.outcome = p ->> 'outcome' then
      return;
    end if;
    raise exception 'This pair was already given back';
  end if;
  case v_step
    when 'sent' then
      if trim(coalesce(p ->> 'sent_to', '')) = '' then
        raise exception 'Say who repairs it';
      end if;
      update public.repairs set sent_to = trim(p ->> 'sent_to'), sent_at = now(), ready_at = null where id = r.id;
    when 'ready' then
      update public.repairs set ready_at = coalesce(ready_at, now()) where id = r.id;
    when 'given' then
      if p ->> 'outcome' is null then
        raise exception 'Choose how it ended';
      end if;
      update public.repairs set outcome = p ->> 'outcome', closed_at = now(), closed_by = v_me.id where id = r.id;
    when 'day' then
      if coalesce((p ->> 'due_on')::date, date '1900-01-01') < public.ist_day(now()) or (p ->> 'due_on')::date > public.ist_day(now()) + 365 then
        raise exception 'Choose the promised day, today or later';
      end if;
      update public.repairs set due_on = (p ->> 'due_on')::date where id = r.id;
    else
      raise exception 'Choose what happened';
  end case;
end;
$$;

create or replace function public.repair_photo(p_id uuid)
returns text
language plpgsql stable security definer set search_path = public
as $$
begin
  return (select f.photo from public.repair_photos f where f.repair_id = p_id and f.business_id = app.my_shop());
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Reading
-- ---------------------------------------------------------------------------------------------

create or replace function app.repair_json(r public.repairs)
returns jsonb
language sql stable
as $$
  select jsonb_build_object('id', r.id, 'no', r.repair_no, 'kind', r.kind, 'at', r.taken_at, 'location_id', r.location_id, 'by', r.staff_id, 'name', r.name, 'mobile', r.mobile,
    'bill_id', r.bill_id, 'bill_no', (select b.bill_no from public.bills b where b.id = r.bill_id), 'batch_id', r.batch_id, 'item', r.item, 'problem', r.problem, 'note', r.note,
    'charge', r.charge, 'due_on', r.due_on, 'sent_to', r.sent_to, 'sent_at', r.sent_at, 'ready_at', r.ready_at, 'outcome', r.outcome, 'closed_at', r.closed_at,
    'photo', exists (select 1 from public.repair_photos f where f.repair_id = r.id));
$$;

-- People who wait, what was noted today, the slips that are open and those of the last 60 days.
-- Someone who was told is on the list for 30 more days.
create or replace function public.live_care()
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
    'requests', (select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'at', q.asked_at, 'location_id', q.location_id, 'variant_id', q.variant_id, 'design_id', q.design_id,
        'size', q.size, 'what', q.what, 'value', q.value, 'name', q.name, 'mobile', q.mobile, 'by', q.staff_id, 'told_at', q.told_at) order by q.asked_at desc), '[]')
      from (select * from public.size_requests s where s.business_id = v_biz and s.outcome is null
              and (s.asked_at >= app.day_start(public.ist_day(now())) or (s.mobile is not null and (s.told_at is null or s.told_at > now() - interval '30 days')))
            order by s.asked_at desc limit 1000) q),
    'repairs', (select coalesce(jsonb_agg(app.repair_json(r) order by r.taken_at desc), '[]')
      from public.repairs r where r.business_id = v_biz and (r.closed_at is null or r.id in (
        select c.id from public.repairs c where c.business_id = v_biz and c.closed_at > now() - interval '60 days' order by c.closed_at desc limit 300))));
end;
$$;

-- The last 365 days for the office: what was missing, by day, without names; and every slip.
create or replace function public.care_year()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  v_from timestamptz := app.day_start(public.ist_day(now()) - 364);
begin
  perform app.senior(v_biz, 'see what was missing');
  return jsonb_build_object(
    'stamp', app.shop_stamp(v_biz),
    'missed', (select coalesce(jsonb_agg(to_jsonb(x) order by x.day desc), '[]') from (
      select public.ist_day(s.asked_at) as day, s.location_id, s.variant_id, s.design_id, s.size, s.what, count(*)::integer as times,
             (count(*) filter (where s.outcome = 'bought'))::integer as bought, sum(s.value)::bigint as value,
             coalesce(sum(s.value) filter (where s.outcome = 'bought'), 0)::bigint as bought_value
      from public.size_requests s where s.business_id = v_biz and s.outcome is distinct from 'mistake' and s.asked_at >= v_from
      group by 1, 2, 3, 4, 5, 6) x),
    'repairs', (select coalesce(jsonb_agg(app.repair_json(r) order by r.taken_at desc), '[]') from (
      select * from public.repairs c where c.business_id = v_biz and c.taken_at >= v_from order by c.taken_at desc limit 3000) r));
end;
$$;

-- The highest price of each size before a change in the last 365 days, so that a second cut for old stock is
-- counted from the first price and not from the price already cut.
create or replace function public.price_tops()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
begin
  perform app.owner(v_biz, 'change prices');
  return jsonb_build_object('stamp', app.shop_stamp(v_biz), 'tops', (
    select coalesce(jsonb_object_agg(x.variant_id, x.top), '{}') from (
      select l ->> 'variant_id' as variant_id, max((l -> 'list' ->> 0)::bigint) as top
      from public.price_changes c cross join jsonb_array_elements(c.lines) l
      where c.business_id = v_biz and c.changed_at > now() - interval '365 days' group by 1) x));
end;
$$;

do $$
declare
  f regprocedure;
begin
  foreach f in array array[
    'public.save_size_request(jsonb)', 'public.close_size_request(uuid, text, uuid)', 'public.save_repair(jsonb)', 'public.move_repair(jsonb)', 'public.repair_photo(uuid)',
    'public.live_care()', 'public.care_year()', 'public.price_tops()'
  ]::regprocedure[] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$$;
