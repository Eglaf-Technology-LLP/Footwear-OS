-- Footwear OS: server functions for receiving, counting and correcting stock, transfers, vendor
-- returns, reorder and wholesale.

-- ---------------------------------------------------------------------------------------------
-- Pairs that are in stock but promised to someone
-- ---------------------------------------------------------------------------------------------

-- A pair made for one person of a wedding order. It has its own size and colour entry, so its price
-- never becomes the price of the shelf, and it is never sold or shown to anyone else.
alter table public.variants
  add column made_for_item uuid,
  add foreign key (business_id, made_for_item) references public.custom_order_items (business_id, id);
create unique index variants_made_for on public.variants (made_for_item) where made_for_item is not null;

-- location_id is empty for a made pair: it is kept wherever it lies, and may be moved.
create view public.kept_pairs with (security_invoker = true) as
select h.business_id, o.hold_location as location_id, h.batch_id, h.qty, 'online' as source, h.order_id
from public.online_order_holds h
join public.online_orders o on o.id = h.order_id
where o.status = 'out' or (o.status = 'accepted' and o.hold_until > now())
union all
select i.business_id, case when i.batch_id is null then null else i.held_at end, coalesce(i.batch_id, b.id), 1,
       case when i.batch_id is null then 'made' else 'wedding' end, i.order_id
from public.custom_order_items i
join public.custom_orders o on o.id = i.order_id
left join public.variants v on v.made_for_item = i.id and i.batch_id is null
left join public.batches b on b.variant_id = v.id
where o.cancelled_at is null and (i.batch_id is not null or b.id is not null)
  and not exists (select 1 from public.bills x where x.custom_order_id = o.id and x.status <> 'cancelled');

-- Pairs promised but no longer there, for example sold by a counter that was offline. Somebody has
-- to find another pair for that customer.
create view public.stock_short with (security_invoker = true) as
select k.business_id, k.location_id, k.batch_id, sum(k.qty)::integer as kept,
       coalesce((select sum(m.qty) from public.stock_movements m where m.batch_id = k.batch_id and m.location_id = k.location_id), 0)::integer as in_stock
from public.kept_pairs k
where k.location_id is not null
group by k.business_id, k.location_id, k.batch_id
having sum(k.qty) > coalesce((select sum(m.qty) from public.stock_movements m where m.batch_id = k.batch_id and m.location_id = k.location_id), 0);

revoke all on public.kept_pairs, public.stock_short from anon, authenticated;
grant select on public.kept_pairs, public.stock_short to authenticated;

-- Taking stock from one place is done one at a time, so two people cannot promise the same pair.
create or replace function app.lock_stock(p_business uuid, p_location uuid)
returns void
language plpgsql
as $$
begin
  if not exists (select 1 from public.locations where id = p_location and business_id = p_business) then
    raise exception 'Choose the store or godown';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('stock:' || p_location, 0));
end;
$$;

-- Pairs of each lot at one place that may be taken. p_except is the order whose own pairs do not
-- count as kept; p_move leaves out made pairs from what is kept, because those may be moved.
create or replace function app.free_stock(p_business uuid, p_location uuid, p_except uuid default null, p_move boolean default false)
returns table (batch_id uuid, variant_id uuid, qty bigint)
language sql stable
as $$
  select b.id, b.variant_id,
         s.qty - coalesce((select sum(k.qty) from public.kept_pairs k
                           where k.business_id = p_business and k.batch_id = b.id
                             and (k.location_id = p_location or (k.location_id is null and not p_move))
                             and k.order_id is distinct from p_except), 0)
  from (select m.batch_id, sum(m.qty) as qty from public.stock_movements m
        where m.business_id = p_business and m.location_id = p_location group by m.batch_id) s
  join public.batches b on b.id = s.batch_id;
$$;

-- lots: [{batch_id, qty}]. Every lot once, whole pairs, and really free at this place.
create or replace function app.check_lots(p_business uuid, p_location uuid, p_lots jsonb, p_except uuid default null, p_move boolean default false)
returns void
language plpgsql
as $$
declare
  r record;
begin
  if coalesce(jsonb_array_length(p_lots), 0) = 0 then
    raise exception 'Choose the pairs';
  end if;
  if (select count(distinct x ->> 'batch_id') from jsonb_array_elements(p_lots) x) <> jsonb_array_length(p_lots) then
    raise exception 'A lot is entered twice';
  end if;
  for r in
    select (x ->> 'qty')::integer as qty, coalesce(f.qty, 0) as free, d.name, v.size
    from jsonb_array_elements(p_lots) x
    left join public.batches b on b.id = (x ->> 'batch_id')::uuid and b.business_id = p_business
    left join public.variants v on v.id = b.variant_id
    left join public.designs d on d.id = v.design_id
    left join app.free_stock(p_business, p_location, p_except, p_move) f on f.batch_id = b.id
  loop
    if r.qty is null or r.qty < 1 then
      raise exception 'Pairs must be whole numbers';
    end if;
    if r.qty > r.free then
      raise exception '%, size %: only % free pair(s) here', r.name, r.size, greatest(0, r.free);
    end if;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Receiving a lot
-- p: {id, location_id, kind, vendor_id, vendor_bill_no, received_on, freight, packing, other_charges,
--     gst, lines: [{design_id, size, colour, qty, unit_cost, list_price, mrp, floor_price, made_for_item}]}
-- ---------------------------------------------------------------------------------------------
create or replace function app.receive(p_business uuid, p jsonb, p_staff uuid)
returns uuid
language plpgsql
as $$
declare
  v_id uuid := (p ->> 'id')::uuid;
  v_kind text := coalesce(p ->> 'kind', 'purchase');
  v_vendor uuid := (p ->> 'vendor_id')::uuid;
  v_day date := coalesce((p ->> 'received_on')::date, public.ist_day(now()));
  v_freight bigint := coalesce((p ->> 'freight')::bigint, 0);
  v_packing bigint := coalesce((p ->> 'packing')::bigint, 0);
  v_other bigint := coalesce((p ->> 'other_charges')::bigint, 0);
  v_gst bigint := coalesce((p ->> 'gst')::bigint, 0);
  v_pairs bigint;
  v_extra bigint;
  v_line jsonb;
  v_variant uuid;
  v_seen uuid[] := '{}';
  v_size text;
  v_colour text;
  v_list bigint;
  v_mrp bigint;
  v_floor bigint;
  v_cost bigint;
  v_item uuid;
begin
  if v_kind not in ('purchase', 'opening') then
    raise exception 'Unknown kind of lot';
  end if;
  if v_kind = 'purchase' then
    perform app.lock_party(p_business, v_vendor, 'vendor', 'karigar');
  end if;
  if v_day > public.ist_day(now()) then
    raise exception 'The date is in the future';
  end if;
  if v_gst > 0 and (select f.is_composition from public.firms f join public.locations l on l.firm_id = f.id
                    where l.id = (p ->> 'location_id')::uuid and l.business_id = p_business) then
    raise exception 'A composition shop cannot claim GST back: add it to the cost';
  end if;
  select sum((x ->> 'qty')::integer) into v_pairs from jsonb_array_elements(coalesce(p -> 'lines', '[]'::jsonb)) x;
  if coalesce(v_pairs, 0) < 1 then
    raise exception 'Nothing to receive';
  end if;
  v_extra := round((v_freight + v_packing + v_other)::numeric / v_pairs); -- shared equally by every pair

  insert into public.purchases (id, business_id, location_id, vendor_id, kind, vendor_bill_no, bill_date, freight, packing, other_charges, gst, created_by)
  values (v_id, p_business, (p ->> 'location_id')::uuid, v_vendor, v_kind, nullif(trim(p ->> 'vendor_bill_no'), ''), v_day, v_freight, v_packing, v_other, v_gst, p_staff);

  for v_line in select * from jsonb_array_elements(p -> 'lines') loop
    v_size := upper(trim(v_line ->> 'size'));
    v_size := case v_size when 'FREE' then 'Free' else v_size end;
    v_colour := trim(coalesce(v_line ->> 'colour', ''));
    v_list := (v_line ->> 'list_price')::bigint;
    v_mrp := (v_line ->> 'mrp')::bigint;
    v_floor := (v_line ->> 'floor_price')::bigint;
    v_cost := (v_line ->> 'unit_cost')::bigint;
    v_item := (v_line ->> 'made_for_item')::uuid;
    if coalesce(v_size, '') = '' or coalesce((v_line ->> 'qty')::integer, 0) < 1 then
      raise exception 'Every line needs a size and whole pairs';
    end if;
    if v_cost is null or v_cost < 0 or coalesce(v_list, 0) <= 0 or v_mrp is null or v_floor is null or v_floor < 0 then
      raise exception 'Size %: enter the cost, selling price, MRP and floor price', v_size;
    end if;
    if v_list > v_mrp then
      raise exception 'Size %: the selling price is above the MRP', v_size;
    end if;
    if v_floor > v_list then
      raise exception 'Size %: the floor price is above the selling price', v_size;
    end if;
    select v.id into v_variant from public.variants v
    where v.business_id = p_business and v.design_id = (v_line ->> 'design_id')::uuid
      and lower(v.size) = lower(v_size) and lower(v.colour) = lower(v_colour) and v.made_for_item is not distinct from v_item;
    if found then
      -- A new delivery sets the selling price, older lots included (never above their own MRP).
      update public.variants set list_price = v_list, mrp = v_mrp where id = v_variant;
    else
      insert into public.variants (business_id, design_id, size, colour, list_price, mrp, made_for_item)
      values (p_business, (v_line ->> 'design_id')::uuid, v_size, v_colour, v_list, v_mrp, v_item)
      returning id into v_variant;
    end if;
    if v_variant = any (v_seen) then
      raise exception 'Size % is entered twice', v_size;
    end if;
    v_seen := v_seen || v_variant;
    insert into public.batches (business_id, variant_id, purchase_id, received_at, landed_cost, mrp, floor_price, qty_received)
    values (p_business, v_variant, v_id,
            case when v_day = public.ist_day(now()) then now() else (v_day::timestamp + interval '6 hours 30 minutes') at time zone 'UTC' end,
            v_cost + v_extra, v_mrp, v_floor, (v_line ->> 'qty')::integer);
  end loop;
  return v_id;
end;
$$;

-- Returns the lot number.
create or replace function public.receive_purchase(p jsonb)
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  v_business uuid := (p ->> 'business_id')::uuid;
  v_me public.staff%rowtype := app.senior(v_business, 'receive stock');
begin
  if not exists (select 1 from public.purchases where id = (p ->> 'id')::uuid and business_id = v_business) then
    if exists (select 1 from jsonb_array_elements(p -> 'lines') x where x ->> 'made_for_item' is not null) then
      raise exception 'Receive the pairs of an order from the order';
    end if;
    perform app.receive(v_business, p, v_me.id);
  end if;
  return (select lot_no from public.purchases where id = (p ->> 'id')::uuid);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Stock count. The lots are chosen here: scanned pairs stay in their own lot, the others go to the
-- newest lots first, because untagged sales take the oldest, so a missing pair is most likely old.
-- p: {id, business_id, location_id, counted_by: [staff], note,
--     lines: [{variant_id, expected, counted, reason, scans: {batch_id: pairs}}]}
-- ---------------------------------------------------------------------------------------------
create or replace function public.save_count(p jsonb)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid := (p ->> 'id')::uuid;
  v_business uuid := (p ->> 'business_id')::uuid;
  v_place uuid := (p ->> 'location_id')::uuid;
  v_me public.staff%rowtype := app.senior(v_business, 'save a stock count');
  v_line jsonb;
  v_variant uuid;
  v_counted integer;
  v_now bigint;
  v_left bigint;
  v_reason text;
  v_moves jsonb;
  v_value bigint;
  v_target bigint;
  r record;
begin
  if exists (select 1 from public.stock_counts where id = v_id and business_id = v_business) then
    return v_id;
  end if;
  perform app.lock_stock(v_business, v_place);
  if coalesce(jsonb_array_length(p -> 'lines'), 0) = 0 then
    raise exception 'Nothing is counted yet';
  end if;
  if exists (select 1 from jsonb_array_elements_text(coalesce(p -> 'counted_by', '[]'::jsonb)) x
             where not exists (select 1 from public.staff s where s.id = x::uuid and s.business_id = v_business)) then
    raise exception 'Unknown staff member';
  end if;
  insert into public.stock_counts (id, business_id, location_id, counted_by, approved_by, note)
  values (v_id, v_business, v_place, array(select x::uuid from jsonb_array_elements_text(coalesce(p -> 'counted_by', '[]'::jsonb)) x),
          v_me.id, nullif(trim(p ->> 'note'), ''));

  for v_line in select * from jsonb_array_elements(p -> 'lines') loop
    v_variant := (v_line ->> 'variant_id')::uuid;
    v_counted := (v_line ->> 'counted')::integer;
    if v_counted is null or v_counted < 0 then
      raise exception 'Type the pairs counted; none on the shelf is 0';
    end if;
    select coalesce(sum(m.qty), 0) into v_now
    from public.stock_movements m join public.batches b on b.id = m.batch_id
    where b.variant_id = v_variant and m.location_id = v_place;
    if v_now is distinct from (v_line ->> 'expected')::bigint then
      raise exception 'A size was sold or returned after counting. Count it again.';
    end if;
    v_reason := case when v_counted = v_now then null
                     else coalesce(v_line ->> 'reason', case when v_counted < v_now then 'not_found' else 'found' end) end;
    if (v_counted > v_now and v_reason in ('damaged', 'not_found')) or (v_counted < v_now and v_reason = 'found') then
      raise exception 'This reason does not fit the difference';
    end if;
    v_left := v_counted - coalesce((select sum(x.value::integer) from jsonb_each_text(coalesce(v_line -> 'scans', '{}'::jsonb)) x), 0);
    if v_left < 0 or exists (
      select 1 from jsonb_each_text(coalesce(v_line -> 'scans', '{}'::jsonb)) x
      where x.value::integer < 0 or not exists (select 1 from public.batches b where b.id = x.key::uuid and b.variant_id = v_variant)
    ) then
      raise exception 'The scanned pairs do not fit the count';
    end if;
    v_moves := '[]'::jsonb;
    v_value := 0;
    for r in
      select b.id, b.landed_cost, coalesce((v_line -> 'scans' ->> b.id::text)::bigint, 0) as scanned,
             coalesce((select sum(m.qty) from public.stock_movements m where m.batch_id = b.id and m.location_id = v_place), 0) as stock
      from public.batches b where b.variant_id = v_variant and b.business_id = v_business
      order by b.received_at desc, b.lot_no desc
    loop
      v_target := r.scanned + least(v_left, greatest(0, r.stock - r.scanned));
      v_left := v_left - (v_target - r.scanned);
      v_moves := v_moves || jsonb_build_array(jsonb_build_object('batch', r.id, 'cost', r.landed_cost, 'qty', v_target - r.stock));
    end loop;
    if v_left > 0 then -- more than the system knows of: the newest lot
      if jsonb_array_length(v_moves) = 0 then
        raise exception 'This size was never received. Enter it in Stock in.';
      end if;
      v_moves := jsonb_set(v_moves, '{0,qty}', to_jsonb((v_moves -> 0 ->> 'qty')::bigint + v_left));
    end if;
    select coalesce(sum((x ->> 'qty')::bigint * (x ->> 'cost')::bigint), 0) into v_value from jsonb_array_elements(v_moves) x;
    insert into public.stock_count_lines (business_id, count_id, variant_id, expected, counted, value, reason)
    values (v_business, v_id, v_variant, v_now, v_counted, v_value, v_reason);
    insert into public.stock_count_lots (business_id, count_id, variant_id, batch_id, qty)
    select v_business, v_id, v_variant, (x ->> 'batch')::uuid, (x ->> 'qty')::integer
    from jsonb_array_elements(v_moves) x where (x ->> 'qty')::integer <> 0;
  end loop;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- correct_lot: typing mistakes in a saved lot. Owner only, because it can lower a floor price.
-- Bills already made keep the cost they were saved with.
-- p: {id, purchase_id, location_id, reason, lines: [{batch_id, qty_received, landed_cost, mrp,
--     floor_price, list_price}]}
-- ---------------------------------------------------------------------------------------------
create or replace function public.correct_lot(p jsonb)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid := (p ->> 'id')::uuid;
  v_lot public.purchases%rowtype;
  v_place uuid := (p ->> 'location_id')::uuid;
  v_me public.staff%rowtype;
  v_line jsonb;
  b public.batches%rowtype;
  v public.variants%rowtype;
  v_qty integer;
  v_cost bigint;
  v_mrp bigint;
  v_floor bigint;
  v_list bigint;
  v_stock bigint;
  v_newest boolean;
  v_parts text[];
  v_changes text[] := '{}';
begin
  select * into v_lot from public.purchases where id = (p ->> 'purchase_id')::uuid for update;
  if not found or not public.is_member(v_lot.business_id) then
    raise exception 'Lot not found';
  end if;
  v_me := app.owner(v_lot.business_id, 'correct a saved lot');
  if exists (select 1 from public.lot_corrections where id = v_id and business_id = v_lot.business_id) then
    return v_id;
  end if;
  perform app.lock_stock(v_lot.business_id, v_place);
  for v_line in select * from jsonb_array_elements(coalesce(p -> 'lines', '[]'::jsonb)) loop
    select * into b from public.batches where id = (v_line ->> 'batch_id')::uuid and purchase_id = v_lot.id for update;
    if not found then
      raise exception 'This lot has changed; open it again';
    end if;
    select * into v from public.variants where id = b.variant_id for update;
    v_qty := (v_line ->> 'qty_received')::integer;
    v_cost := (v_line ->> 'landed_cost')::bigint;
    v_mrp := (v_line ->> 'mrp')::bigint;
    v_floor := (v_line ->> 'floor_price')::bigint;
    if num_nulls(v_qty, v_cost, v_mrp, v_floor) > 0 or least(v_qty, v_cost, v_floor) < 0 or v_mrp <= 0 then
      raise exception 'Size %: enter valid pairs and amounts', v.size;
    end if;
    -- The newest lot of a size carries today's selling price.
    v_newest := not exists (select 1 from public.batches x where x.variant_id = b.variant_id and x.lot_no > b.lot_no);
    v_list := case when v_newest then (v_line ->> 'list_price')::bigint end;
    if v_newest and (coalesce(v_list, 0) <= 0 or v_list > v_mrp or v_floor > v_list) then
      raise exception 'Size %: the selling price must be between the floor price and the MRP', v.size;
    end if;
    if v_floor > v_mrp then
      raise exception 'Size %: the floor price is above the MRP', v.size;
    end if;
    v_parts := '{}';
    if v_qty <> b.qty_received then
      select coalesce(sum(m.qty), 0) into v_stock from public.stock_movements m where m.batch_id = b.id and m.location_id = v_place;
      if v_stock + v_qty - b.qty_received < 0 then
        raise exception 'Size %: only % left in stock here, so no more than that can be taken off', v.size, greatest(0, v_stock);
      end if;
      v_parts := v_parts || format('pairs %s → %s', b.qty_received, v_qty);
      insert into public.stock_movements (business_id, location_id, batch_id, qty, reason, ref_id, staff_id)
      values (b.business_id, v_place, b.id, v_qty - b.qty_received, 'adjustment', v_id, v_me.id);
    end if;
    if v_cost <> b.landed_cost then v_parts := v_parts || format('cost %s → %s', b.landed_cost, v_cost); end if;
    if v_mrp <> b.mrp then v_parts := v_parts || format('MRP %s → %s', b.mrp, v_mrp); end if;
    if v_floor <> b.floor_price then v_parts := v_parts || format('floor %s → %s', b.floor_price, v_floor); end if;
    if v_list <> v.list_price then v_parts := v_parts || format('selling price %s → %s', v.list_price, v_list); end if;
    if cardinality(v_parts) > 0 then
      update public.batches set qty_received = v_qty, landed_cost = v_cost, mrp = v_mrp, floor_price = v_floor where id = b.id;
      if v_newest then
        update public.variants set list_price = v_list, mrp = v_mrp where id = v.id;
      end if;
      v_changes := v_changes || (trim('Size ' || v.size || ' ' || v.colour) || ': ' || array_to_string(v_parts, ', '));
    end if;
  end loop;
  if cardinality(v_changes) = 0 then
    raise exception 'Nothing is changed';
  end if;
  insert into public.lot_corrections (id, business_id, purchase_id, staff_id, reason, changes)
  values (v_id, v_lot.business_id, v_lot.id, v_me.id, app.need_reason(p ->> 'reason'), v_changes);
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Transfers. Anyone may ask; the owner or a manager sends, receives and writes off.
-- ---------------------------------------------------------------------------------------------

create or replace function app.transfer(p_id uuid)
returns public.transfers
language plpgsql
as $$
declare
  t public.transfers%rowtype;
begin
  select * into t from public.transfers where id = p_id for update;
  if not found or not public.is_member(t.business_id) then
    raise exception 'Transfer not found';
  end if;
  return t;
end;
$$;

create or replace function app.on_the_way(p_transfer uuid)
returns bigint
language sql stable
as $$
  select coalesce(sum(case when step = 'sent' then qty else -qty end), 0)::bigint from public.transfer_lots where transfer_id = p_transfer;
$$;

-- p: {id, business_id, from, to, note, staff_id, lines: [{variant_id, qty}]}. Returns its number.
create or replace function public.request_transfer(p jsonb)
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid := (p ->> 'id')::uuid;
  v_business uuid := (p ->> 'business_id')::uuid;
  v_me public.staff%rowtype := app.actor(v_business, (p ->> 'staff_id')::uuid);
begin
  if not exists (select 1 from public.transfers where id = v_id and business_id = v_business) then
    if coalesce(jsonb_array_length(p -> 'lines'), 0) = 0 then
      raise exception 'Enter the pairs you need';
    end if;
    insert into public.transfers (id, business_id, from_location, to_location, note, requested_by)
    values (v_id, v_business, (p ->> 'from')::uuid, (p ->> 'to')::uuid, nullif(trim(p ->> 'note'), ''), v_me.id);
    insert into public.transfer_lines (business_id, transfer_id, variant_id, qty)
    select v_business, v_id, (x ->> 'variant_id')::uuid, (x ->> 'qty')::integer from jsonb_array_elements(p -> 'lines') x;
  end if;
  return (select no from public.transfers where id = v_id);
end;
$$;

create or replace function public.send_transfer(p_transfer uuid, p_lots jsonb, p_carrier text default null)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  t public.transfers%rowtype := app.transfer(p_transfer);
  v_me public.staff%rowtype := app.senior(t.business_id, 'send pairs');
begin
  if t.dispatched_at is not null or t.cancelled_at is not null then
    raise exception 'This transfer was already sent or cancelled';
  end if;
  perform app.lock_stock(t.business_id, t.from_location);
  perform app.check_lots(t.business_id, t.from_location, p_lots, null, true);
  update public.transfers set dispatched_at = now(), dispatched_by = v_me.id, carrier = nullif(trim(p_carrier), '') where id = t.id;
  insert into public.transfer_lots (business_id, transfer_id, step, batch_id, qty, location_id, staff_id)
  select t.business_id, t.id, 'sent', (x ->> 'batch_id')::uuid, (x ->> 'qty')::integer, t.from_location, v_me.id
  from jsonb_array_elements(p_lots) x;
end;
$$;

-- p_place is where the pairs are: the receiving place, or back at the sending place. When the
-- receiving place is short it says why, and the rest stays open.
create or replace function public.receive_transfer(p_transfer uuid, p_place uuid, p_lots jsonb, p_shortage text default null)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  t public.transfers%rowtype := app.transfer(p_transfer);
  v_me public.staff%rowtype := app.senior(t.business_id, 'receive pairs');
begin
  if app.on_the_way(t.id) <= 0 then
    raise exception 'Nothing of this transfer is on the way';
  end if;
  if p_place = t.from_location and coalesce(jsonb_array_length(p_lots), 0) = 0 then
    raise exception 'Enter the pairs that came back';
  end if;
  insert into public.transfer_lots (business_id, transfer_id, step, batch_id, qty, location_id, staff_id)
  select t.business_id, t.id, 'received', (x ->> 'batch_id')::uuid, (x ->> 'qty')::integer, p_place, v_me.id
  from jsonb_array_elements(coalesce(p_lots, '[]'::jsonb)) x;
  if p_place = t.to_location and app.on_the_way(t.id) > 0 then
    if p_shortage is null then
      raise exception '% pair(s) short. Choose the reason.', app.on_the_way(t.id);
    end if;
    update public.transfers set shortage_reason = p_shortage, shortage_by = v_me.id, shortage_at = now() where id = t.id;
  end if;
end;
$$;

create or replace function public.write_off_transfer(p_transfer uuid, p_reason text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  t public.transfers%rowtype := app.transfer(p_transfer);
  v_me public.staff%rowtype := app.senior(t.business_id, 'write off pairs');
  v_reason text := app.need_reason(p_reason);
  v_value bigint;
begin
  if app.on_the_way(t.id) <= 0 then
    raise exception 'Nothing of this transfer is on the way';
  end if;
  -- Whoever handled the carton must not be the one who closes the loss.
  if v_me.role <> 'owner' and (v_me.id in (t.dispatched_by, t.shortage_by)
      or exists (select 1 from public.transfer_lots l where l.transfer_id = t.id and l.staff_id = v_me.id)) then
    raise exception 'You sent or received these pairs, so the owner must write them off' using errcode = '42501';
  end if;
  select sum(w.qty * b.landed_cost) into v_value from public.stock_on_the_way w join public.batches b on b.id = w.batch_id where w.transfer_id = t.id;
  insert into public.transfer_lots (business_id, transfer_id, step, batch_id, qty, reason, staff_id)
  select t.business_id, t.id, 'written_off', w.batch_id, w.qty, v_reason, v_me.id from public.stock_on_the_way w where w.transfer_id = t.id;
  perform app.post_voucher(t.business_id, v_me.id, 'stock', 'Transfer TR-' || t.no || ', lost on the way: ' || v_reason, t.id, jsonb_build_array(
    jsonb_build_object('account', 'stock_loss', 'amount', v_value), jsonb_build_object('account', 'stock', 'amount', -v_value)));
end;
$$;

create or replace function public.cancel_transfer(p_transfer uuid, p_reason text, p_staff uuid default null)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  t public.transfers%rowtype := app.transfer(p_transfer);
  v_me public.staff%rowtype := app.actor(t.business_id, p_staff);
begin
  if t.dispatched_at is not null or t.cancelled_at is not null then
    raise exception 'These pairs were already sent, or it is already cancelled';
  end if;
  if public.member_role(t.business_id) = 'device' and v_me.id <> t.requested_by then
    raise exception 'Only the person who asked, a manager or the owner can cancel this' using errcode = '42501';
  end if;
  update public.transfers set cancelled_at = now(), cancelled_by = v_me.id, cancel_reason = app.need_reason(p_reason) where id = t.id;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- return_to_vendor: pairs leave stock at landed cost. The vendor owes us only their own price for
-- them (a karigar: the wage) with its GST. Freight on those pairs, or our material in them, is lost.
-- p: {id, purchase_id, location_id, reason, lines: [{batch_id, qty}]}. Returns the debit note number.
-- ---------------------------------------------------------------------------------------------
create or replace function public.return_to_vendor(p jsonb)
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid := (p ->> 'id')::uuid;
  v_place uuid := (p ->> 'location_id')::uuid;
  v_lot public.purchases%rowtype;
  v_me public.staff%rowtype;
  v_party public.parties%rowtype;
  v_made boolean;
  v_pairs bigint;
  v_value bigint;
  v_charges bigint;
  v_extra bigint;
  v_all bigint;
  v_goods bigint;
  v_landed bigint;
  v_back bigint;
  v_goods_before bigint;
  v_gst_before bigint;
  v_pairs_before bigint;
  v_gst bigint;
  v_no integer;
begin
  select * into v_lot from public.purchases where id = (p ->> 'purchase_id')::uuid for update;
  if not found or not public.is_member(v_lot.business_id) then
    raise exception 'Lot not found';
  end if;
  v_me := app.senior(v_lot.business_id, 'send pairs back');
  select no into v_no from public.debit_notes where id = v_id and business_id = v_lot.business_id;
  if v_no is not null then
    return v_no;
  end if;
  if v_lot.vendor_id is null then
    raise exception 'This lot has no vendor to send it back to';
  end if;
  v_party := app.lock_party(v_lot.business_id, v_lot.vendor_id, 'vendor', 'karigar');
  perform app.lock_stock(v_lot.business_id, v_place);
  perform app.check_lots(v_lot.business_id, v_place, p -> 'lines');

  v_made := exists (select 1 from public.karigar_receipts r where r.purchase_id = v_lot.id);
  select sum(qty_received), sum(landed_cost * qty_received) into v_pairs, v_value from public.batches where purchase_id = v_lot.id;
  v_charges := least(v_value, v_lot.freight + v_lot.packing + v_lot.other_charges);
  v_extra := round(v_charges::numeric / greatest(1, v_pairs));
  with price as (
    select b.id, b.landed_cost, b.qty_received,
           case when v_made then least(b.landed_cost, coalesce((
                  select min(l.rate) from public.karigar_receipts r
                  join public.karigar_job_lines l on l.job_id = r.job_id
                  join public.variants v on v.id = b.variant_id
                  where r.purchase_id = v_lot.id and l.design_id = v.design_id and lower(l.size) = lower(v.size) and lower(l.colour) = lower(v.colour)
                ), b.landed_cost))
                else greatest(0, b.landed_cost - v_extra) end as price
    from public.batches b where b.purchase_id = v_lot.id
  )
  select sum(price.price * price.qty_received), sum(price.price * (x.l ->> 'qty')::bigint), sum(price.landed_cost * (x.l ->> 'qty')::bigint), sum((x.l ->> 'qty')::bigint)
  into v_all, v_goods, v_landed, v_back
  from price left join (select l from jsonb_array_elements(p -> 'lines') l) x on (x.l ->> 'batch_id')::uuid = price.id;
  if v_back is distinct from (select sum((l ->> 'qty')::bigint) from jsonb_array_elements(p -> 'lines') l) then
    raise exception 'These pairs are not in this lot';
  end if;
  if not v_made then
    v_all := v_value - v_charges;
  end if;
  select coalesce(sum(n.goods), 0), coalesce(sum(n.gst), 0),
         coalesce(sum((select sum(l.qty) from public.debit_note_lines l where l.note_id = n.id)), 0)
  into v_goods_before, v_gst_before, v_pairs_before
  from public.debit_notes n where n.purchase_id = v_lot.id;
  -- Freight per pair is rounded, so the last pair takes whatever is left of the vendor's bill.
  if v_pairs_before + v_back = v_pairs then
    v_goods := greatest(0, v_all - v_goods_before);
  end if;
  v_gst := case when v_all > 0 then greatest(0, round(v_lot.gst * least(v_all, v_goods_before + v_goods)::numeric / v_all) - v_gst_before) else 0 end;

  insert into public.debit_notes (id, business_id, vendor_id, purchase_id, location_id, staff_id, goods, gst, total, lost, reason)
  values (v_id, v_lot.business_id, v_party.id, v_lot.id, v_place, v_me.id, v_goods, v_gst, v_goods + v_gst, v_landed - v_goods, app.need_reason(p ->> 'reason'))
  returning no into v_no;
  insert into public.debit_note_lines (business_id, note_id, batch_id, qty, landed_cost)
  select v_lot.business_id, v_id, (l ->> 'batch_id')::uuid, (l ->> 'qty')::integer, 0 from jsonb_array_elements(p -> 'lines') l;
  perform app.post_voucher(v_lot.business_id, v_me.id, 'journal', 'Debit note DN-' || lpad(v_no::text, 4, '0') || ' to ' || v_party.name || ', lot ' || v_lot.lot_no, v_lot.id,
    jsonb_build_array(
      jsonb_build_object('account', 'creditors', 'amount', v_goods + v_gst, 'party_id', v_party.id),
      jsonb_build_object('account', case when v_made then 'stock_loss' else 'transport' end, 'amount', v_landed - v_goods),
      jsonb_build_object('account', 'stock', 'amount', -v_landed),
      jsonb_build_object('account', 'gst_input', 'amount', -v_gst)));
  return v_no;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Orders placed with vendors
-- ---------------------------------------------------------------------------------------------

create or replace function public.place_vendor_order(p jsonb)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid := (p ->> 'id')::uuid;
  v_business uuid := (p ->> 'business_id')::uuid;
  v_me public.staff%rowtype := app.senior(v_business, 'plan buying');
begin
  if not exists (select 1 from public.vendor_orders where id = v_id and business_id = v_business) then
    if coalesce(jsonb_array_length(p -> 'lines'), 0) = 0 then
      raise exception 'Nothing to order';
    end if;
    insert into public.vendor_orders (id, business_id, vendor_id, placed_by) values (v_id, v_business, (p ->> 'vendor_id')::uuid, v_me.id);
    insert into public.vendor_order_lines (business_id, order_id, variant_id, qty)
    select v_business, v_id, (x ->> 'variant_id')::uuid, (x ->> 'qty')::integer from jsonb_array_elements(p -> 'lines') x;
  end if;
  return v_id;
end;
$$;

create or replace function public.close_vendor_order(p_order uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  o public.vendor_orders%rowtype;
  v_me public.staff%rowtype;
begin
  select * into o from public.vendor_orders where id = p_order for update;
  if not found or not public.is_member(o.business_id) then
    raise exception 'Order not found';
  end if;
  v_me := app.senior(o.business_id, 'plan buying');
  if o.closed_at is not null then
    raise exception 'This order is already closed';
  end if;
  update public.vendor_orders set closed_at = now(), closed_by = v_me.id where id = p_order;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Wholesale rates
-- ---------------------------------------------------------------------------------------------

-- The dearest pair of these sizes in stock; with none in stock, the newest lot.
create or replace function app.cost_of(p_variants uuid[])
returns bigint
language sql stable
as $$
  select coalesce(
    (select max(b.landed_cost) from public.batches b where b.variant_id = any (p_variants)
       and (select coalesce(sum(m.qty), 0) from public.stock_movements m where m.batch_id = b.id) > 0),
    (select b.landed_cost from public.batches b where b.variant_id = any (p_variants) order by b.lot_no desc limit 1), 0);
$$;

-- Refuses a rate this person may not give. Never says what the cost is.
create or replace function app.check_rate(p_me public.staff, p_label text, p_rate bigint, p_mrp bigint, p_cost bigint, p_design uuid, p_list public.price_list_rates)
returns void
language plpgsql stable
as $$
declare
  v_rule jsonb;
begin
  if p_rate is null or p_rate <= 0 then
    raise exception '%: enter the rate per pair', p_label;
  end if;
  select b.settings -> 'tax_classes' -> d.tax_class into v_rule
  from public.designs d join public.businesses b on b.id = d.business_id
  where d.id = p_design and exists (select 1 from public.firms f where f.business_id = b.id and not f.is_composition);
  if (select t.gross from public.line_tax(v_rule, p_rate, 1, 'exclusive') t) > p_mrp then
    raise exception '%: the rate with GST is above the MRP', p_label;
  end if;
  if p_me.role = 'owner' then
    return;
  end if;
  if p_rate < p_cost and not (coalesce(p_list.by_owner, false) and p_rate >= p_list.rate) then
    raise exception '%: this rate is below cost. Only the owner can allow it.', p_label using errcode = '42501';
  end if;
  if p_list.rate is not null and (p_list.rate - p_rate) * 100.0 / p_list.rate > p_me.max_discount_percent then
    raise exception '%: more than % percent below the price list. Only the owner can allow it.', p_label, p_me.max_discount_percent using errcode = '42501';
  end if;
end;
$$;

-- A null rate takes the design off the list.
create or replace function public.set_price_rate(p_design uuid, p_list text, p_rate bigint)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  d public.designs%rowtype;
  v_me public.staff%rowtype;
  v_variants uuid[];
  v_mrp bigint;
begin
  select * into d from public.designs where id = p_design;
  if not found or not public.is_member(d.business_id) then
    raise exception 'Design not found';
  end if;
  v_me := app.senior(d.business_id, 'set wholesale rates');
  if p_rate is null then
    delete from public.price_list_rates where design_id = d.id and list = p_list;
    return;
  end if;
  select array_agg(v.id), min(v.mrp) into v_variants, v_mrp from public.variants v where v.design_id = d.id and v.made_for_item is null;
  if v_variants is null then
    raise exception 'Receive this design first';
  end if;
  perform app.check_rate(v_me, d.design_no || ' list ' || p_list, p_rate, v_mrp, app.cost_of(v_variants), d.id, null);
  insert into public.price_list_rates (business_id, design_id, list, rate, by_owner, set_by)
  values (d.business_id, d.id, p_list, p_rate, v_me.role = 'owner', v_me.id)
  on conflict (business_id, design_id, list) do update
    set rate = excluded.rate, by_owner = excluded.by_owner, set_by = excluded.set_by, set_at = now()
    -- Saving the same rate again does not take the owner's word away from it.
    where price_list_rates.rate <> excluded.rate or excluded.by_owner;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Wholesale orders
-- ---------------------------------------------------------------------------------------------

create or replace function app.party_state(p public.parties)
returns text
language plpgsql immutable
as $$
begin
  if coalesce(p.state_code, left(p.gstin, 2)) is null then
    raise exception 'Add the state or GSTIN of % first: the GST depends on it', p.name;
  end if;
  return coalesce(p.state_code, left(p.gstin, 2));
end;
$$;

-- Pairs still to send. A cancelled invoice gives its pairs back to the order.
create or replace function app.order_pending(p_order uuid)
returns table (variant_id uuid, qty bigint)
language sql stable
as $$
  select l.variant_id, l.qty - coalesce((
    select sum(x.qty) from public.bills b
    join public.bill_lines x on x.bill_id = b.id
    join public.batches y on y.id = x.batch_id
    where b.sales_order_id = p_order and b.status <> 'cancelled' and y.variant_id = l.variant_id), 0)
  from public.sales_order_lines l where l.order_id = p_order;
$$;

-- p: {id, business_id, party_id, due_on, note, broker_id, broker_bps, lines: [{variant_id, qty, rate}]}
create or replace function public.create_sales_order(p jsonb)
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid := (p ->> 'id')::uuid;
  v_business uuid := (p ->> 'business_id')::uuid;
  v_me public.staff%rowtype := app.senior(v_business, 'do wholesale');
  v_party public.parties%rowtype;
  v_list public.price_list_rates%rowtype;
  v_no integer;
  v_rate bigint;
  r record;
begin
  select no into v_no from public.sales_orders where id = v_id and business_id = v_business;
  if v_no is not null then
    return v_no;
  end if;
  v_party := app.lock_party(v_business, (p ->> 'party_id')::uuid, 'retailer');
  perform app.party_state(v_party);
  if coalesce(jsonb_array_length(p -> 'lines'), 0) = 0 then
    raise exception 'Add at least one size to the order';
  end if;
  insert into public.sales_orders (id, business_id, party_id, created_by, due_on, note, broker_id, broker_bps)
  values (v_id, v_business, v_party.id, v_me.id, (p ->> 'due_on')::date, nullif(trim(p ->> 'note'), ''), (p ->> 'broker_id')::uuid,
          case when p ->> 'broker_id' is null then 0 else coalesce((p ->> 'broker_bps')::integer, 0) end)
  returning no into v_no;
  for r in
    select x, v.id, v.design_id, v.mrp, d.name || ', size ' || v.size as label
    from jsonb_array_elements(p -> 'lines') x
    left join public.variants v on v.id = (x ->> 'variant_id')::uuid and v.business_id = v_business and v.made_for_item is null
    left join public.designs d on d.id = v.design_id
  loop
    if r.id is null then
      raise exception 'A size on the order does not exist';
    end if;
    v_rate := (r.x ->> 'rate')::bigint;
    v_list := null;
    select * into v_list from public.price_list_rates l where l.design_id = r.design_id and l.list = v_party.price_list;
    perform app.check_rate(v_me, r.label, v_rate, r.mrp, app.cost_of(array[r.id]), r.design_id, v_list);
    insert into public.sales_order_lines (business_id, order_id, variant_id, qty, rate, list_rate, owner_rate)
    values (v_business, v_id, r.id, (r.x ->> 'qty')::integer, v_rate, v_list.rate,
            v_me.role = 'owner' or (coalesce(v_list.by_owner, false) and v_rate >= v_list.rate));
  end loop;
  return v_no;
end;
$$;

-- Cancels an order, or closes one that was part sent. Invoices already made stay.
create or replace function public.close_sales_order(p_order uuid, p_reason text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  o public.sales_orders%rowtype;
  v_me public.staff%rowtype;
begin
  select * into o from public.sales_orders where id = p_order for update;
  if not found or not public.is_member(o.business_id) then
    raise exception 'Order not found';
  end if;
  v_me := app.senior(o.business_id, 'do wholesale');
  if o.closed_at is not null then
    raise exception 'This order is already closed';
  end if;
  if not exists (select 1 from app.order_pending(o.id) x where x.qty > 0) then
    raise exception 'Everything on this order was sent';
  end if;
  update public.sales_orders set closed_at = now(), closed_by = v_me.id, close_reason = app.need_reason(p_reason) where id = o.id;
end;
$$;

-- dispatch_order: the invoice for what is packed, at the order's rates.
-- p: {id, bill_id, order_id, location_id, device_id, lots: [{batch_id, qty}],
--     cartons: [{no, variant_id, qty}], cash, upi, upi_reference, shift_id,
--     transport: {transporter_id, lr_no, vehicle_no, eway_no, freight, freight_by}}
-- Returns the invoice number.
create or replace function public.dispatch_order(p jsonb)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid := (p ->> 'id')::uuid;
  v_place uuid := (p ->> 'location_id')::uuid;
  o public.sales_orders%rowtype;
  v_me public.staff%rowtype;
  v_party public.parties%rowtype;
  v_series public.devices%rowtype;
  v_shift public.shifts%rowtype;
  t jsonb := coalesce(p -> 'transport', '{}'::jsonb);
  v_freight bigint := coalesce((p -> 'transport' ->> 'freight')::bigint, 0);
  v_us boolean := coalesce(p -> 'transport' ->> 'freight_by', 'party') = 'us';
  v_cash bigint := coalesce((p ->> 'cash')::bigint, 0);
  v_upi bigint := coalesce((p ->> 'upi')::bigint, 0);
  v_lines jsonb;
  v_pay jsonb := '[]'::jsonb;
  v_no text;
  r record;
begin
  select * into o from public.sales_orders where id = (p ->> 'order_id')::uuid for update;
  if not found or not public.is_member(o.business_id) then
    raise exception 'Order not found';
  end if;
  v_me := app.senior(o.business_id, 'do wholesale');
  select b.bill_no into v_no from public.dispatches d join public.bills b on b.id = d.bill_id where d.id = v_id and d.business_id = o.business_id;
  if v_no is not null then
    return v_no;
  end if;
  if o.closed_at is not null then
    raise exception 'This order is closed';
  end if;
  v_party := app.lock_party(o.business_id, o.party_id, 'retailer');
  v_series := app.office_device(o.business_id, (p ->> 'device_id')::uuid);
  perform app.lock_stock(o.business_id, v_place);
  perform app.check_lots(o.business_id, v_place, p -> 'lots');

  for r in
    select b.variant_id, sum((x ->> 'qty')::bigint) as qty, max(q.qty) as pending,
           (select coalesce(sum((c ->> 'qty')::bigint), 0) from jsonb_array_elements(coalesce(p -> 'cartons', '[]'::jsonb)) c
            where (c ->> 'variant_id')::uuid = b.variant_id) as packed,
           bool_or(l.rate < b.landed_cost and not l.owner_rate) as below_cost
    from jsonb_array_elements(p -> 'lots') x
    join public.batches b on b.id = (x ->> 'batch_id')::uuid
    left join app.order_pending(o.id) q on q.variant_id = b.variant_id
    left join public.sales_order_lines l on l.order_id = o.id and l.variant_id = b.variant_id
    group by b.variant_id
  loop
    if r.qty > coalesce(r.pending, 0) then
      raise exception 'Only % pair(s) of a size are left to send on this order, not %', coalesce(r.pending, 0), r.qty;
    end if;
    if r.packed <> r.qty then
      raise exception 'The cartons do not hold the pairs that are sent';
    end if;
    if r.below_cost and v_me.role <> 'owner' then
      raise exception 'Some of these pairs cost more than the agreed rate. Only the owner can send them.' using errcode = '42501';
    end if;
  end loop;
  if least(v_cash, v_upi, v_freight) < 0 then
    raise exception 'Enter valid amounts';
  end if;
  if v_freight > 0 and v_us and t ->> 'transporter_id' is null then
    raise exception 'Choose the transporter: we owe them this freight';
  end if;
  if v_cash > 0 then
    v_shift := app.lock_shift(o.business_id, (p ->> 'shift_id')::uuid);
    v_pay := v_pay || jsonb_build_array(jsonb_build_object('mode', 'cash', 'amount', v_cash));
  end if;
  if v_upi > 0 then
    v_pay := v_pay || jsonb_build_array(jsonb_build_object('mode', 'upi', 'amount', v_upi, 'reference', p ->> 'upi_reference'));
  end if;

  select jsonb_agg(jsonb_build_object('batch_id', b.id, 'qty', (x ->> 'qty')::integer, 'unit_price', l.rate,
                                      'list_price', greatest(l.rate, l.list_rate), 'salesperson_id', v_me.id))
  into v_lines
  from jsonb_array_elements(p -> 'lots') x
  join public.batches b on b.id = (x ->> 'batch_id')::uuid
  join public.sales_order_lines l on l.order_id = o.id and l.variant_id = b.variant_id;
  v_no := app.next_number(o.business_id, v_series.series_prefix, now());
  perform app.save_bill(jsonb_build_object(
    'id', p ->> 'bill_id', 'business_id', o.business_id, 'location_id', v_place, 'device_id', v_series.id, 'shift_id', v_shift.id, 'bill_no', v_no,
    'billed_at', now(), 'customer_id', v_party.id, 'channel', 'wholesale', 'sales_order_id', o.id, 'price_mode', 'exclusive',
    'inter_state', app.party_state(v_party) <> (select f.state_code from public.firms f join public.locations l on l.firm_id = f.id where l.id = v_place),
    'created_by', v_me.id, 'lines', v_lines, 'payments', v_pay));
  insert into public.dispatches (id, business_id, order_id, bill_id, location_id, staff_id, transporter_id, lr_no, vehicle_no, eway_no, freight, freight_by)
  values (v_id, o.business_id, o.id, (p ->> 'bill_id')::uuid, v_place, v_me.id, (t ->> 'transporter_id')::uuid, nullif(trim(t ->> 'lr_no'), ''),
          nullif(trim(t ->> 'vehicle_no'), ''), nullif(trim(t ->> 'eway_no'), ''), v_freight, case when v_us then 'us' else 'party' end);
  insert into public.dispatch_cartons (business_id, dispatch_id, carton_no, variant_id, qty)
  select o.business_id, v_id, (c ->> 'no')::smallint, (c ->> 'variant_id')::uuid, (c ->> 'qty')::integer from jsonb_array_elements(p -> 'cartons') c;
  if v_us then
    perform app.post_voucher(o.business_id, v_me.id, 'journal', 'Freight on ' || v_no, v_id, jsonb_build_array(
      jsonb_build_object('account', 'transport', 'amount', v_freight),
      jsonb_build_object('account', 'creditors', 'amount', -v_freight, 'party_id', t ->> 'transporter_id')));
  end if;
  perform app.sync_commission((p ->> 'bill_id')::uuid, v_me.id);
  return v_no;
end;
$$;

do $$
declare
  f regprocedure;
begin
  foreach f in array array[
    'public.receive_purchase(jsonb)', 'public.save_count(jsonb)', 'public.correct_lot(jsonb)', 'public.request_transfer(jsonb)',
    'public.send_transfer(uuid, jsonb, text)', 'public.receive_transfer(uuid, uuid, jsonb, text)', 'public.write_off_transfer(uuid, text)',
    'public.cancel_transfer(uuid, text, uuid)', 'public.return_to_vendor(jsonb)', 'public.place_vendor_order(jsonb)', 'public.close_vendor_order(uuid)',
    'public.set_price_rate(uuid, text, bigint)', 'public.create_sales_order(jsonb)', 'public.close_sales_order(uuid, text)', 'public.dispatch_order(jsonb)'
  ]::regprocedure[] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$$;
