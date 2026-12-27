-- Footwear OS: server functions for wedding orders, karigar job work and the online catalog.

-- ---------------------------------------------------------------------------------------------
-- Shared by the bills of an order
-- ---------------------------------------------------------------------------------------------

-- Splits an amount by weight so the parts add up exactly (largest remainder first).
create or replace function app.allocate(p_total bigint, p_weights bigint[])
returns bigint[]
language sql immutable
as $$
  with w as (
    select i, case when (select sum(x) from unnest(p_weights) x) > 0 then x else 1 end as weight
    from unnest(p_weights) with ordinality as t (x, i)
  ), raw as (
    select i, p_total * weight::numeric / sum(weight) over () as part from w
  ), ranked as (
    select i, floor(part) as whole, row_number() over (order by part - floor(part) desc, i) as rank,
           p_total - sum(floor(part)) over () as rest
    from raw
  )
  select coalesce(array_agg((whole + case when rank <= rest then 1 else 0 end)::bigint order by i), '{}') from ranked;
$$;

-- What a bill of these lines comes to. lines: [{design_id, qty, unit_price, share}]
create or replace function app.quote_total(p_business uuid, p_location uuid, p_mode text, p_lines jsonb)
returns bigint
language sql stable
as $$
  select ((sum(t.gross)::bigint + 50) / 100) * 100
  from jsonb_array_elements(p_lines) x
  join public.designs d on d.id = (x ->> 'design_id')::uuid and d.business_id = p_business
  join public.businesses b on b.id = p_business
  join public.locations l on l.id = p_location and l.business_id = p_business
  join public.firms f on f.id = l.firm_id
  cross join lateral public.line_tax(
    case when f.is_composition then null else b.settings -> 'tax_classes' -> d.tax_class end,
    (x ->> 'unit_price')::bigint * (x ->> 'qty')::integer - coalesce((x ->> 'share')::bigint, 0), (x ->> 'qty')::integer, p_mode) t;
$$;

create or replace function app.price_mode(p_business uuid)
returns text
language sql stable
as $$
  select coalesce(settings ->> 'default_price_mode', 'inclusive') from public.businesses where id = p_business;
$$;

-- Where an order's bill is made and what number it gets. A counter sends its own next number, because
-- it also numbers bills offline. A person's own login uses an office series.
create or replace function app.bill_place(
  p_business uuid, p jsonb, out location_id uuid, out device_id uuid, out shift_id uuid, out bill_no text
)
language plpgsql
as $$
declare
  v public.devices%rowtype := public.current_device();
begin
  if v.id is not null then
    bill_no := p ->> 'bill_no';
    if split_part(bill_no, '/', 1) is distinct from v.series_prefix or split_part(bill_no, '/', 2) <> app.fy(now()) then
      raise exception 'Bill number % is not in this counter''s series', bill_no;
    end if;
    location_id := v.location_id;
  else
    v := app.office_device(p_business, (p ->> 'device_id')::uuid);
    bill_no := app.next_number(p_business, v.series_prefix, now());
    location_id := coalesce((p ->> 'location_id')::uuid, v.location_id);
  end if;
  device_id := v.id;
  if p ->> 'shift_id' is not null then
    shift_id := (app.lock_shift(p_business, (p ->> 'shift_id')::uuid)).id;
  end if;
  perform app.lock_stock(p_business, location_id);
end;
$$;

-- A counter works only for its own store.
create or replace function app.own_place(p_business uuid, p_location uuid)
returns uuid
language plpgsql stable
as $$
declare
  v public.devices%rowtype := public.current_device();
begin
  if v.id is not null and p_location is distinct from v.location_id then
    raise exception 'This counter works only for its own store' using errcode = '42501';
  end if;
  return p_location;
end;
$$;

-- The customer with this mobile, added when new.
create or replace function app.customer_by_mobile(p_business uuid, p_mobile text, p_name text)
returns uuid
language plpgsql
as $$
declare
  v uuid;
begin
  if p_mobile is null or p_mobile !~ '^[6-9][0-9]{9}$' then
    raise exception 'Mobile must be 10 digits, starting 6 to 9';
  end if;
  select id into v from public.parties where business_id = p_business and kind = 'customer' and mobile = p_mobile;
  if v is null then
    if trim(coalesce(p_name, '')) = '' then
      raise exception 'Enter the customer name';
    end if;
    insert into public.parties (business_id, kind, name, mobile) values (p_business, 'customer', trim(p_name), p_mobile) returning id into v;
  end if;
  return v;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Wedding orders: where an order stands is worked out, never stored
-- ---------------------------------------------------------------------------------------------

create or replace function app.order(p_id uuid)
returns public.custom_orders
language plpgsql
as $$
declare
  o public.custom_orders%rowtype;
begin
  select * into o from public.custom_orders where id = p_id for update;
  if not found or not public.is_operator(o.business_id) then
    raise exception 'Order not found';
  end if;
  return o;
end;
$$;

create or replace function app.item_size(i public.custom_order_items)
returns text
language sql immutable
as $$
  select coalesce(nullif(upper(trim(i.size)), ''), trim_scale(i.foot_mm / 10.0)::text || ' CM');
$$;

-- The pair of one person that is in stock, at one place or anywhere.
create or replace function app.item_batch(i public.custom_order_items, p_location uuid default null)
returns uuid
language sql stable
as $$
  select b.id from public.batches b
  left join public.variants v on v.id = b.variant_id
  where (b.id = i.batch_id or (i.batch_id is null and v.made_for_item = i.id))
    and (select coalesce(sum(m.qty), 0) from public.stock_movements m
         where m.batch_id = b.id and (p_location is null or m.location_id = p_location)) > 0
  order by b.lot_no desc limit 1;
$$;

create or replace function app.order_stage(o public.custom_orders)
returns text
language sql stable
as $$
  select case
    when o.cancelled_at is not null then 'cancelled'
    when exists (select 1 from public.bills b where b.custom_order_id = o.id and b.status <> 'cancelled') then 'delivered'
    when not exists (select 1 from public.custom_order_items i where i.order_id = o.id and app.item_batch(i) is null) then 'ready'
    when exists (select 1 from public.karigar_jobs j where j.custom_order_id = o.id and j.closed_at is null) then 'karigar'
    else 'booked'
  end;
$$;

create or replace function app.order_note(o public.custom_orders, p_staff uuid, p_note text)
returns void
language sql
as $$
  insert into public.custom_order_events (business_id, order_id, staff_id, note) values (o.business_id, o.id, p_staff, p_note);
$$;

create or replace function app.order_total(p_order uuid)
returns bigint
language sql stable
as $$
  select coalesce(sum(price), 0)::bigint from public.custom_order_items where order_id = p_order;
$$;

-- The counter's price rules on a whole order: every pair, after its share of any extra discount,
-- against its usual price and its floor.
create or replace function app.order_price(p_order uuid, p_extra bigint, p_limit numeric, out off bigint, out needs boolean, out below_floor boolean)
language sql stable
as $$
  with i as (
    select price, floor_price, greatest(list_price, price) as list, row_number() over (order by item_no) as n
    from public.custom_order_items where order_id = p_order
  ), s as (
    select app.allocate(p_extra, (select array_agg(price order by n) from i)) as shares
  ), f as (
    select i.list, i.floor_price, i.price, i.price - s.shares[i.n] as final from i cross join s
  )
  select (sum(list) - sum(price) + p_extra)::bigint,
         bool_or(final < floor_price or (list - final) * 100.0 / list > p_limit),
         bool_or(final < floor_price)
  from f;
$$;

create or replace function app.order_covered(o public.custom_orders, p_extra bigint, p_limit numeric)
returns boolean
language sql stable
as $$
  select not c.needs or exists (
    select 1 from public.approval_requests a join public.staff s on s.id = a.decided_by
    where a.id = o.approval_id and a.status in ('approved', 'countered') and a.decided_price >= c.off and (not c.below_floor or s.role = 'owner'))
  from app.order_price(o.id, p_extra, p_limit) c;
$$;

create or replace function app.need_order_price(o public.custom_orders)
returns void
language plpgsql stable
as $$
begin
  if not app.order_covered(o, 0, (select s.max_discount_percent from public.staff s where s.id = o.booked_by)) then
    raise exception 'The price of this order still needs approval from the phone';
  end if;
end;
$$;

-- book_order: a new order, or a change before any pair is made. The advance is taken in the same step.
-- p: {id, business_id, staff_id, customer: {mobile, name}, occasion, function_on, ready_by, note,
--     items: [{id, person, size, foot_mm, design_id, colour, details, photo, price}],
--     advance, advance_id, pay, change: true to change a booked order}
-- Returns the order number.
create or replace function public.book_order(p jsonb)
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid := (p ->> 'id')::uuid;
  v_business uuid := (p ->> 'business_id')::uuid;
  v_me public.staff%rowtype := app.actor(v_business, (p ->> 'staff_id')::uuid);
  o public.custom_orders%rowtype;
  v_old boolean;
  v_customer uuid;
  v_function date := (p ->> 'function_on')::date;
  v_ready date := (p ->> 'ready_by')::date;
  v_advance bigint := coalesce((p ->> 'advance')::bigint, 0);
  v_before text;
  v_after text;
  v_total bigint;
  v_x jsonb;
  v_n smallint := 0;
  v_list bigint;
  v_floor bigint;
  v_size text;
  v_sizes jsonb := '{}'::jsonb;
begin
  select * into o from public.custom_orders where id = v_id and business_id = v_business for update;
  v_old := found;
  if v_old and coalesce((p ->> 'change')::boolean, false) is false then
    return o.no; -- the same booking sent again
  end if;
  if v_advance <> 0 and p ->> 'advance_id' is null then
    raise exception 'The advance needs its own id';
  end if;
  if v_old and exists (select 1 from public.vouchers where id = (p ->> 'advance_id')::uuid and ref_id = o.id) then
    return o.no; -- the same change sent again: its advance is already in the books
  end if;
  if v_function is null or v_ready is null or v_ready > v_function then
    raise exception 'The pairs must be ready before the function';
  end if;
  if v_function < public.ist_day(now()) and v_function is distinct from o.function_on then
    raise exception 'The function date is already over';
  end if;
  if coalesce(jsonb_array_length(p -> 'items'), 0) = 0 then
    raise exception 'Add at least one pair';
  end if;
  v_customer := app.customer_by_mobile(v_business, p -> 'customer' ->> 'mobile', p -> 'customer' ->> 'name');

  if v_old then
    if app.order_stage(o) <> 'booked' or exists (select 1 from public.custom_order_items i where i.order_id = o.id and (i.batch_id is not null or app.item_batch(i) is not null)) then
      raise exception 'This order has moved on and cannot be changed';
    end if;
    if exists (select 1 from public.karigar_job_lines l join public.custom_order_items i on i.id = l.order_item_id where i.order_id = o.id) then
      raise exception 'A karigar already worked on this order, so it cannot be changed';
    end if;
    if v_customer <> o.customer_id then
      raise exception 'The customer of an order cannot be changed. Cancel it and book again.';
    end if;
    select string_agg(concat_ws('/', i.design_id, i.list_price, i.floor_price), ',' order by i.item_no) into v_before from public.custom_order_items i where i.order_id = o.id;
    delete from public.custom_order_items where order_id = o.id;
    update public.custom_orders set occasion = p ->> 'occasion', function_on = v_function, ready_by = v_ready, note = nullif(trim(p ->> 'note'), '')
    where id = o.id;
  else
    insert into public.custom_orders (id, business_id, customer_id, booked_by, occasion, function_on, ready_by, note)
    values (v_id, v_business, v_customer, v_me.id, p ->> 'occasion', v_function, v_ready, nullif(trim(p ->> 'note'), ''));
  end if;

  for v_x in select * from jsonb_array_elements(p -> 'items') loop
    v_n := v_n + 1;
    if trim(coalesce(v_x ->> 'person', '')) = '' then
      raise exception 'Pair %: enter who will wear it', v_n;
    end if;
    v_size := nullif(upper(trim(v_x ->> 'size')), '');
    v_size := case v_size when 'FREE' then 'Free' else v_size end;
    -- The usual price of this size, or of the dearest size when this one was never stocked.
    select v.list_price, least(v.list_price, coalesce((select b.floor_price from public.batches b where b.variant_id = v.id order by b.lot_no desc limit 1), v.list_price))
    into v_list, v_floor
    from public.variants v
    where v.business_id = v_business and v.design_id = (v_x ->> 'design_id')::uuid and v.made_for_item is null
    order by (lower(v.size) = lower(coalesce(v_size, '')) and lower(v.colour) = lower(trim(coalesce(v_x ->> 'colour', '')))) desc, v.list_price desc
    limit 1;
    if not found then
      raise exception 'Pair %: this design has no price yet. Receive it once, or choose the nearest design.', v_n;
    end if;
    insert into public.custom_order_items (id, business_id, order_id, item_no, person, size, foot_mm, design_id, colour, details, photo, list_price, price, floor_price)
    values ((v_x ->> 'id')::uuid, v_business, v_id, v_n, trim(v_x ->> 'person'), v_size, (v_x ->> 'foot_mm')::integer, (v_x ->> 'design_id')::uuid,
            trim(coalesce(v_x ->> 'colour', '')), nullif(trim(v_x ->> 'details'), ''), v_x ->> 'photo', v_list, (v_x ->> 'price')::bigint, v_floor);
    if v_size is not null then
      v_sizes := v_sizes || jsonb_build_object(trim(v_x ->> 'person'), v_size);
    end if;
  end loop;
  update public.parties set sizes = sizes || v_sizes where id = v_customer and not sizes @> v_sizes;

  if v_old then
    -- An approved discount belongs to these pairs: on cheaper ones the same rupees are a bigger cut.
    select string_agg(concat_ws('/', i.design_id, i.list_price, i.floor_price), ',' order by i.item_no) into v_after from public.custom_order_items i where i.order_id = o.id;
    if v_before is distinct from v_after then
      update public.custom_orders set approval_id = null where id = o.id;
    end if;
    perform app.order_note(o, v_me.id, 'Order changed');
  end if;
  select * into o from public.custom_orders where id = v_id;
  v_total := app.order_total(v_id);
  if app.order_advance(v_id) > v_total then
    raise exception 'The new total is less than the advance already taken';
  end if;
  if v_advance <> 0 then
    perform app.need_order_price(o);
    if v_advance > v_total - app.order_advance(v_id) then
      raise exception 'The advance is more than the order';
    end if;
    perform app.record_money(v_business, v_me.id, 'in', v_advance, p -> 'pay', 'customer_advance', v_customer, 'Advance for order O-' || lpad(o.no::text, 4, '0'), v_id,
                             (p ->> 'advance_id')::uuid);
  end if;
  return o.no;
end;
$$;

-- Money taken before delivery (from anyone at the counter), or given back (senior only).
-- p: {id, order_id, direction: in|out, amount, pay, staff_id}
create or replace function public.order_advance(p jsonb)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  o public.custom_orders%rowtype := app.order((p ->> 'order_id')::uuid);
  v_amount bigint := (p ->> 'amount')::bigint;
  v_no text := 'O-' || lpad(o.no::text, 4, '0');
  v_me public.staff%rowtype;
begin
  if p ->> 'direction' = 'out' then
    v_me := app.senior(o.business_id, 'give an advance back');
  else
    v_me := app.actor(o.business_id, (p ->> 'staff_id')::uuid);
  end if;
  if exists (select 1 from public.vouchers where id = (p ->> 'id')::uuid and business_id = o.business_id) then
    return (p ->> 'id')::uuid;
  end if;
  if p ->> 'direction' = 'out' then
    if v_amount > app.order_advance(o.id) then
      raise exception 'Only % of advance is left', app.order_advance(o.id);
    end if;
    return app.record_money(o.business_id, v_me.id, 'out', v_amount, p -> 'pay', 'customer_advance', o.customer_id, 'Advance given back, order ' || v_no, o.id, (p ->> 'id')::uuid);
  end if;
  if app.order_stage(o) in ('delivered', 'cancelled') then
    raise exception 'This order is finished';
  end if;
  perform app.need_order_price(o);
  if v_amount > app.order_total(o.id) - app.order_advance(o.id) then
    raise exception 'Only % is left to pay on this order', greatest(0, app.order_total(o.id) - app.order_advance(o.id));
  end if;
  return app.record_money(o.business_id, v_me.id, 'in', v_amount, p -> 'pay', 'customer_advance', o.customer_id, 'Advance for order ' || v_no, o.id, (p ->> 'id')::uuid);
end;
$$;

-- Keeps a pair of the shop's own stock for one person, or lets it go again (no batch).
create or replace function public.hold_order_pair(p_item uuid, p_batch uuid, p_location uuid, p_staff uuid default null)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  i public.custom_order_items%rowtype;
  o public.custom_orders%rowtype;
  v_me public.staff%rowtype;
  v_stage text;
  b record;
begin
  select * into i from public.custom_order_items where id = p_item;
  o := app.order(i.order_id);
  v_me := app.actor(o.business_id, p_staff);
  v_stage := app.order_stage(o);
  if v_stage <> 'booked' and not (v_stage = 'ready' and i.batch_id is not null) then
    raise exception 'This order has moved on and cannot be changed';
  end if;
  if p_batch is null then
    update public.custom_order_items set batch_id = null, held_at = null where id = i.id;
    perform app.order_note(o, v_me.id, i.person || ': to be made, not from stock');
    return;
  end if;
  if i.batch_id is not null then
    raise exception 'A pair is already kept for %', i.person;
  end if;
  perform app.lock_stock(o.business_id, app.own_place(o.business_id, p_location));
  select x.id, x.lot_no, x.mrp, x.floor_price, v.list_price into b
  from public.batches x join public.variants v on v.id = x.variant_id
  where x.id = p_batch and x.business_id = o.business_id and v.design_id = i.design_id and v.made_for_item is null
    and lower(v.size) = lower(app.item_size(i)) and lower(v.colour) = lower(i.colour);
  if not found then
    raise exception 'This pair is not the size, colour and design ordered for %', i.person;
  end if;
  perform app.check_lots(o.business_id, p_location, jsonb_build_array(jsonb_build_object('batch_id', p_batch, 'qty', 1)));
  if i.price > b.mrp then
    raise exception 'The agreed price is above the MRP printed on that pair';
  end if;
  update public.custom_order_items
  set batch_id = p_batch, held_at = p_location, list_price = least(b.list_price, b.mrp), floor_price = b.floor_price where id = i.id;
  perform app.order_note(o, v_me.id, i.person || ': pair taken from lot ' || b.lot_no);
end;
$$;

-- Lines for receiving made pairs. A pair gets its own colour name, for example "Maroon (order 12-1)".
create or replace function app.made_line(o public.custom_orders, i public.custom_order_items, p_cost bigint)
returns jsonb
language sql immutable
as $$
  select jsonb_build_object(
    'design_id', i.design_id, 'size', app.item_size(i), 'colour', trim(i.colour || ' (order ' || o.no || '-' || i.item_no || ')'), 'qty', 1,
    'unit_cost', p_cost, 'list_price', greatest(i.list_price, i.price), 'mrp', greatest(i.list_price, i.price),
    'floor_price', least(greatest(i.list_price, i.price), i.floor_price), 'made_for_item', i.id);
$$;

-- Pairs that came without a karigar job: bought ready, or made at an all-in price.
-- p: {id, order_id, location_id, vendor_id, gst, costs: {item_id: paise}}. Returns the lot number.
create or replace function public.receive_order_pairs(p jsonb)
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  o public.custom_orders%rowtype := app.order((p ->> 'order_id')::uuid);
  v_me public.staff%rowtype := app.senior(o.business_id, 'put pairs in stock');
  v_id uuid := (p ->> 'id')::uuid;
  v_lines jsonb;
  v_stage text;
begin
  if not exists (select 1 from public.purchases where id = v_id and business_id = o.business_id) then
    v_stage := app.order_stage(o);
    if v_stage = 'karigar' then
      raise exception 'These pairs are with a karigar. Receive them from the job, so that wages and material are right.';
    end if;
    if v_stage <> 'booked' then
      raise exception 'This order is not waiting for pairs';
    end if;
    perform app.need_order_price(o);
    select jsonb_agg(app.made_line(o, i, (p -> 'costs' ->> i.id::text)::bigint) order by i.item_no) into v_lines
    from public.custom_order_items i
    where i.order_id = o.id and i.batch_id is null and app.item_batch(i) is null and (p -> 'costs' ->> i.id::text)::bigint > 0;
    if v_lines is null then
      raise exception 'Enter the cost of the pairs that came';
    end if;
    perform app.receive(o.business_id, p || jsonb_build_object('kind', 'purchase', 'vendor_bill_no', 'Order O-' || lpad(o.no::text, 4, '0'), 'lines', v_lines,
                                                              'freight', 0, 'packing', 0, 'other_charges', 0), v_me.id);
    perform app.order_note(o, v_me.id, jsonb_array_length(v_lines) || ' pair(s) received');
  end if;
  return (select lot_no from public.purchases where id = v_id);
end;
$$;

-- deliver_order: the final bill. The advance is used first; payments and udhaar make up the rest.
-- p: {id (bill), order_id, staff_id, extra, payments: [{mode, amount, reference}], credit,
--     shift_id, bill_no (counter) or device_id and location_id (own login)}. Returns the bill number.
create or replace function public.deliver_order(p jsonb)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  o public.custom_orders%rowtype := app.order((p ->> 'order_id')::uuid);
  v_me public.staff%rowtype := app.actor(o.business_id, (p ->> 'staff_id')::uuid);
  v_extra bigint := coalesce((p ->> 'extra')::bigint, 0);
  v_mode text := app.price_mode(o.business_id);
  v_place record;
  v_lines jsonb;
  v_shares bigint[];
  v_total bigint;
  v_advance bigint;
  v_paid bigint;
  v_no text;
begin
  select bill_no into v_no from public.bills where id = (p ->> 'id')::uuid and business_id = o.business_id;
  if v_no is not null then
    return v_no;
  end if;
  if app.order_stage(o) <> 'ready' then
    raise exception 'All pairs must be ready before delivery';
  end if;
  perform app.need_order_price(o);
  -- The price agreed at booking stays agreed. Only a further discount is judged by who gives it now.
  if v_extra < 0 or v_extra > app.order_total(o.id) then
    raise exception 'The discount is larger than the order';
  end if;
  if v_extra > 0 and not app.order_covered(o, v_extra, v_me.max_discount_percent) then
    raise exception 'This discount needs approval from the phone first';
  end if;
  v_place := app.bill_place(o.business_id, p);
  if v_place.shift_id is null then
    raise exception 'Open the shift first';
  end if;

  select app.allocate(v_extra, array_agg(i.price order by i.item_no)) into v_shares from public.custom_order_items i where i.order_id = o.id;
  select jsonb_agg(jsonb_build_object(
           'batch_id', b.id, 'design_id', i.design_id, 'person', i.person, 'qty', 1, 'unit_price', i.price, 'share', v_shares[i.item_no],
           'list_price', greatest(least(v.list_price, b.mrp), least(i.price, b.mrp)), 'salesperson_id', o.booked_by) order by i.item_no)
  into v_lines
  from public.custom_order_items i
  left join public.batches b on b.id = app.item_batch(i, v_place.location_id)
  left join public.variants v on v.id = b.variant_id
  where i.order_id = o.id;
  if exists (select 1 from jsonb_array_elements(v_lines) x where x ->> 'batch_id' is null) then
    raise exception 'A pair of this order is in another store. Bring it here first.';
  end if;
  perform app.check_lots(o.business_id, v_place.location_id,
    (select jsonb_agg(jsonb_build_object('batch_id', y.batch, 'qty', y.qty)) from (select x ->> 'batch_id' as batch, count(*) as qty from jsonb_array_elements(v_lines) x group by 1) y), o.id);

  v_total := app.quote_total(o.business_id, v_place.location_id, v_mode, v_lines);
  v_advance := least(app.order_advance(o.id), v_total);
  select coalesce(sum((x ->> 'amount')::bigint), 0) into v_paid from jsonb_array_elements(coalesce(p -> 'payments', '[]'::jsonb)) x;
  if exists (select 1 from jsonb_array_elements(coalesce(p -> 'payments', '[]'::jsonb)) x where x ->> 'mode' is null or x ->> 'mode' not in ('cash', 'upi', 'card')) then
    raise exception 'Pay by cash, UPI, card or udhaar';
  end if;
  if v_paid + coalesce((p ->> 'credit')::bigint, 0) <> v_total - v_advance then
    raise exception 'The balance is %, but % is entered', v_total - v_advance, v_paid + coalesce((p ->> 'credit')::bigint, 0);
  end if;
  perform app.save_bill(jsonb_build_object(
    'id', p ->> 'id', 'business_id', o.business_id, 'location_id', v_place.location_id, 'device_id', v_place.device_id, 'shift_id', v_place.shift_id,
    'bill_no', v_place.bill_no, 'billed_at', now(), 'customer_id', o.customer_id, 'channel', 'order', 'custom_order_id', o.id, 'price_mode', v_mode,
    'created_by', v_me.id, 'lines', v_lines,
    'payments', coalesce(p -> 'payments', '[]'::jsonb) || case when v_advance > 0 then jsonb_build_array(jsonb_build_object('mode', 'advance', 'amount', v_advance)) else '[]'::jsonb end));
  return v_place.bill_no;
end;
$$;

-- p: {order_id, reason, refund, pay}. What is not given back is kept as other income.
create or replace function public.cancel_order(p jsonb)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  o public.custom_orders%rowtype := app.order((p ->> 'order_id')::uuid);
  v_me public.staff%rowtype := app.senior(o.business_id, 'cancel an order');
  v_reason text := app.need_reason(p ->> 'reason');
  v_refund bigint := coalesce((p ->> 'refund')::bigint, 0);
  v_left bigint := app.order_advance(o.id);
  v_no text := 'O-' || lpad(o.no::text, 4, '0');
begin
  case app.order_stage(o)
    when 'delivered' then raise exception 'This order is delivered. Take the pairs back as a return.';
    when 'cancelled' then raise exception 'This order is already cancelled';
    when 'karigar' then raise exception 'The karigar is still working on it. Close the job first.';
    else null;
  end case;
  if v_refund < 0 or v_refund > v_left then
    raise exception 'The refund must be between 0 and %', v_left;
  end if;
  update public.custom_orders set cancelled_at = now(), cancelled_by = v_me.id, cancel_reason = v_reason, refunded = v_refund, kept = v_left - v_refund where id = o.id;
  perform app.order_note(o, v_me.id, 'Cancelled: ' || v_reason);
  if v_refund > 0 then
    perform app.record_money(o.business_id, v_me.id, 'out', v_refund, p -> 'pay', 'customer_advance', o.customer_id, 'Advance given back, order ' || v_no || ' cancelled', o.id);
  end if;
  perform app.post_voucher(o.business_id, v_me.id, 'journal', 'Advance kept, order ' || v_no || ' cancelled', o.id, jsonb_build_array(
    jsonb_build_object('account', 'customer_advance', 'amount', v_left - v_refund, 'party_id', o.customer_id),
    jsonb_build_object('account', 'other_income', 'amount', v_refund - v_left)));
end;
$$;

-- decide_approval: as before, and now an order's price: the owner, or a manager within their limit
-- when no pair goes below its floor. The decision is written on the order.
create or replace function public.decide_approval(p_request uuid, p_decision text, p_price bigint default null)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_req public.approval_requests%rowtype;
  v_me public.staff%rowtype;
  v_price bigint;
  v_pct numeric;
  o public.custom_orders%rowtype;
begin
  select * into v_req from public.approval_requests where id = p_request for update;
  if not found or not public.is_member(v_req.business_id) then
    raise exception 'Request not found';
  end if;
  if coalesce(public.member_role(v_req.business_id), '') not in ('owner', 'manager') then
    raise exception 'Approvals are given from the owner or manager app, not from a counter' using errcode = '42501';
  end if;
  v_me := app.senior(v_req.business_id, 'approve');
  if v_req.status <> 'pending' then
    raise exception 'This request is already %', v_req.status;
  end if;
  if v_req.expires_at < now() then
    raise exception 'This request has expired; ask again';
  end if;
  if p_decision is null or p_decision not in ('approved', 'rejected', 'countered') then
    raise exception 'Decision must be approved, rejected or countered';
  end if;
  if p_decision = 'rejected' then
    update public.approval_requests set status = 'rejected', decided_by = v_me.id, decided_at = now() where id = p_request;
    return;
  end if;
  if p_decision = 'countered' then
    if v_req.reason = 'cancel_bill' then
      raise exception 'A cancellation is approved or rejected, not countered';
    end if;
    if p_price is null or p_price < 0 then
      raise exception 'A counter offer needs a price';
    end if;
  end if;
  v_price := case p_decision when 'approved' then v_req.asked_price else p_price end;

  if v_req.reason = 'over_limit' then
    if v_me.role = 'manager' then
      v_pct := case when coalesce(v_req.list_price, 0) > 0 then (v_req.list_price - v_price) * 100.0 / v_req.list_price else 100 end;
      if v_pct > v_me.max_discount_percent then
        raise exception 'This discount is above your own limit; the owner must approve it';
      end if;
      if v_price < coalesce(v_req.floor_price, 0) then
        raise exception 'Only the owner can approve a price below the floor';
      end if;
    end if;
  elsif v_req.reason = 'below_floor' then
    if v_me.role <> 'owner' then
      raise exception 'Only the owner can approve a price below the floor';
    end if;
  elsif v_req.reason in ('bill_discount', 'order_price') then
    if v_me.role = 'manager' then
      v_pct := case when coalesce(v_req.list_price, 0) > 0 then v_price * 100.0 / v_req.list_price else 100 end;
      if v_pct > v_me.max_discount_percent then
        raise exception 'This discount is above your own limit; the owner must approve it';
      end if;
      -- What is allowed beyond the agreed prices is shared over the pairs, as it will be on the bill.
      if v_req.reason = 'order_price' and exists (
        select 1 from app.order_price(v_req.custom_order_id, 0, 100) n
        cross join lateral app.order_price(v_req.custom_order_id, greatest(0, v_price - n.off), 100) x where x.below_floor
      ) then
        raise exception 'Only the owner can approve a price below the floor';
      end if;
    end if;
  elsif v_req.reason = 'cancel_bill' then
    perform public.apply_cancel(v_req.bill_id, v_req.note, v_me.id);
  elsif v_me.role <> 'owner' then
    raise exception 'Only the owner can decide this request';
  end if;

  update public.approval_requests set status = p_decision, decided_price = v_price, decided_by = v_me.id, decided_at = now() where id = p_request;
  if v_req.reason = 'order_price' then
    o := app.order(v_req.custom_order_id);
    update public.custom_orders set approval_id = p_request where id = o.id;
    perform app.order_note(o, v_me.id, v_me.name || ' allowed ' || v_price || ' paise off');
  end if;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Karigar: our material, their work. Material is ours until it is part of a finished pair. It sits
-- in "karigar_advance" with no party on the line, so a karigar's own balance is only money.
-- ---------------------------------------------------------------------------------------------

create or replace function app.job(p_id uuid)
returns public.karigar_jobs
language plpgsql
as $$
declare
  j public.karigar_jobs%rowtype;
begin
  select * into j from public.karigar_jobs where id = p_id for update;
  if not found or not public.is_member(j.business_id) then
    raise exception 'Job not found';
  end if;
  if j.closed_at is not null then
    raise exception 'This job is closed';
  end if;
  return j;
end;
$$;

-- Value of part of a pool at its average cost. The last bit takes all that is left.
create or replace function app.take_value(p_material uuid, p_job uuid, p_qty bigint)
returns bigint
language plpgsql
as $$
declare
  m public.materials%rowtype;
  v_qty bigint;
  v_value bigint;
begin
  select * into m from public.materials where id = p_material for update;
  select coalesce(sum(qty), 0), coalesce(sum(value), 0) into v_qty, v_value
  from public.material_moves where material_id = p_material and job_id is not distinct from p_job;
  if p_qty is null or p_qty < 0 or p_qty > v_qty then
    raise exception '%: only % available', m.name, trim_scale(v_qty / 1000.0);
  end if;
  return case when p_qty = v_qty then v_value else round(v_value::numeric * p_qty / v_qty) end;
end;
$$;

create or replace function app.move_material(p_business uuid, p_material uuid, p_job uuid, p_kind text, p_qty bigint, p_value bigint, p_ref uuid, p_staff uuid)
returns void
language sql
as $$
  insert into public.material_moves (id, business_id, material_id, job_id, kind, qty, value, ref_id, staff_id)
  values (gen_random_uuid(), p_business, p_material, p_job, p_kind, p_qty, p_value, p_ref, p_staff);
$$;

-- p: {id, business_id, lines: [{material_id, qty, cost}], payment: later|old|paid, pay, vendor_id, bill_no, gst}
create or replace function public.buy_material(p jsonb)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid := (p ->> 'id')::uuid;
  v_business uuid := (p ->> 'business_id')::uuid;
  v_me public.staff%rowtype := app.senior(v_business, 'buy material');
  v_payment text := p ->> 'payment';
  v_gst bigint := coalesce((p ->> 'gst')::bigint, 0);
  v_party public.parties%rowtype;
  v_goods bigint;
  v_note text;
  x jsonb;
begin
  if exists (select 1 from public.material_moves where ref_id = v_id and business_id = v_business) then
    return v_id;
  end if;
  if v_id is null or coalesce(jsonb_array_length(p -> 'lines'), 0) = 0 then
    raise exception 'Enter what was bought';
  end if;
  if v_payment is null or v_payment not in ('later', 'old', 'paid') then
    raise exception 'Choose how it is paid';
  end if;
  if p ->> 'vendor_id' is not null then
    v_party := app.lock_party(v_business, (p ->> 'vendor_id')::uuid, 'vendor', 'karigar');
  elsif v_payment = 'later' or v_gst <> 0 then
    raise exception 'Choose the vendor';
  end if;
  if v_gst < 0 or (v_gst > 0 and not exists (select 1 from public.firms f where f.business_id = v_business and not f.is_composition)) then
    raise exception 'GST cannot be claimed here: add it to the cost';
  end if;
  for x in select * from jsonb_array_elements(p -> 'lines') loop
    if coalesce((x ->> 'qty')::bigint, 0) <= 0 or coalesce((x ->> 'cost')::bigint, 0) <= 0 then
      raise exception 'Enter the quantity and the cost';
    end if;
    perform app.move_material(v_business, (x ->> 'material_id')::uuid, null, 'buy', (x ->> 'qty')::bigint, (x ->> 'cost')::bigint, v_id, v_me.id);
  end loop;
  select sum((l ->> 'cost')::bigint), 'Material: ' || string_agg(m.name, ', ') || coalesce(', bill ' || nullif(trim(p ->> 'bill_no'), ''), '') into v_goods, v_note
  from jsonb_array_elements(p -> 'lines') l join public.materials m on m.id = (l ->> 'material_id')::uuid;

  if v_payment = 'old' then
    perform app.post_voucher(v_business, v_me.id, 'journal', v_note || ' (we already had it)', v_id, jsonb_build_array(
      jsonb_build_object('account', 'karigar_advance', 'amount', v_goods), jsonb_build_object('account', 'capital', 'amount', -v_goods)));
  elsif v_party.id is not null then
    perform app.post_voucher(v_business, v_me.id, 'purchase', v_note, v_id, jsonb_build_array(
      jsonb_build_object('account', 'karigar_advance', 'amount', v_goods), jsonb_build_object('account', 'gst_input', 'amount', v_gst),
      jsonb_build_object('account', 'creditors', 'amount', -v_goods - v_gst, 'party_id', v_party.id)));
    if v_payment = 'paid' then
      perform app.record_money(v_business, v_me.id, 'out', v_goods + v_gst, p -> 'pay', 'creditors', v_party.id, 'Paid to ' || v_party.name, v_id);
    end if;
  else
    perform app.record_money(v_business, v_me.id, 'out', v_goods, p -> 'pay', 'karigar_advance', null, v_note, v_id);
  end if;
  return v_id;
end;
$$;

-- The store is counted: the difference is a loss, or a find at the average cost.
create or replace function public.count_material(p_material uuid, p_counted bigint, p_reason text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  m public.materials%rowtype;
  v_me public.staff%rowtype;
  v_reason text := app.need_reason(p_reason);
  v_qty bigint;
  v_value bigint;
  v_delta bigint;
  v_change bigint;
  v_ref uuid := gen_random_uuid();
begin
  select * into m from public.materials where id = p_material for update;
  if not found or not public.is_member(m.business_id) then
    raise exception 'Material not found';
  end if;
  v_me := app.senior(m.business_id, 'correct material');
  select coalesce(sum(qty), 0), coalesce(sum(value), 0) into v_qty, v_value from public.material_moves where material_id = m.id and job_id is null;
  v_delta := p_counted - v_qty;
  if p_counted is null or p_counted < 0 or v_delta = 0 then
    raise exception 'Enter the quantity counted, if it is different';
  end if;
  if v_delta > 0 and v_qty <= 0 then
    raise exception 'There is none in the store. Enter it as bought, so that it has a cost.';
  end if;
  v_change := case when v_delta < 0 then -app.take_value(m.id, null, -v_delta) else round(v_value::numeric * v_delta / v_qty) end;
  perform app.move_material(m.business_id, m.id, null, 'count', v_delta, v_change, v_ref, v_me.id);
  perform app.post_voucher(m.business_id, v_me.id, 'stock', m.name || ' counted: ' || v_reason, v_ref, jsonb_build_array(
    jsonb_build_object('account', 'karigar_advance', 'amount', v_change), jsonb_build_object('account', 'stock_loss', 'amount', -v_change)));
end;
$$;

create or replace function app.issue(p_business uuid, p_job uuid, p_material jsonb, p_staff uuid, p_ref uuid)
returns void
language plpgsql
as $$
declare
  x jsonb;
  v_qty bigint;
  v_value bigint;
begin
  for x in select * from jsonb_array_elements(coalesce(p_material, '[]'::jsonb)) loop
    v_qty := (x ->> 'qty')::bigint;
    if not exists (select 1 from public.materials where id = (x ->> 'material_id')::uuid and business_id = p_business) or coalesce(v_qty, 0) <= 0 then
      raise exception 'Choose the material and enter the quantity';
    end if;
    v_value := app.take_value((x ->> 'material_id')::uuid, null, v_qty);
    perform app.move_material(p_business, (x ->> 'material_id')::uuid, null, 'issue', -v_qty, -v_value, p_ref, p_staff);
    perform app.move_material(p_business, (x ->> 'material_id')::uuid, p_job, 'issue', v_qty, v_value, p_ref, p_staff);
  end loop;
end;
$$;

-- give_job: pairs to make for the shelf, or the missing pairs of a wedding order.
-- p: {id, business_id, karigar_id, due_on, note, material: [{material_id, qty}], advance, pay,
--     lines: [{design_id, size, colour, qty, rate}]  or  order_id and rates: {item_id: paise}}
-- Returns the job number.
create or replace function public.give_job(p jsonb)
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid := (p ->> 'id')::uuid;
  v_business uuid := (p ->> 'business_id')::uuid;
  v_me public.staff%rowtype := app.senior(v_business, 'give work to a karigar');
  v_party public.parties%rowtype;
  v_due date := (p ->> 'due_on')::date;
  v_advance bigint := coalesce((p ->> 'advance')::bigint, 0);
  o public.custom_orders%rowtype;
  v_no integer;
  v_lines integer;
begin
  select no into v_no from public.karigar_jobs where id = v_id and business_id = v_business;
  if v_no is not null then
    return v_no;
  end if;
  v_party := app.lock_party(v_business, (p ->> 'karigar_id')::uuid, 'karigar');
  if v_due is null or v_due < public.ist_day(now()) then
    raise exception 'Enter a due date from today on';
  end if;
  if p ->> 'order_id' is not null then
    o := app.order((p ->> 'order_id')::uuid);
    if o.business_id <> v_business or app.order_stage(o) <> 'booked' then
      raise exception 'This order is not waiting for a karigar';
    end if;
    perform app.need_order_price(o);
    if v_due > o.function_on then
      raise exception 'The karigar would finish after the function';
    end if;
  end if;
  insert into public.karigar_jobs (id, business_id, karigar_id, created_by, due_on, note, custom_order_id)
  values (v_id, v_business, v_party.id, v_me.id, v_due, nullif(trim(p ->> 'note'), ''), o.id) returning no into v_no;
  if o.id is not null then
    insert into public.karigar_job_lines (id, business_id, job_id, design_id, colour, size, qty, rate, order_item_id, list_price, mrp, floor_price)
    select gen_random_uuid(), v_business, v_id, i.design_id, m.l ->> 'colour', m.l ->> 'size', 1, coalesce((p -> 'rates' ->> i.id::text)::bigint, 0), i.id,
           (m.l ->> 'list_price')::bigint, (m.l ->> 'mrp')::bigint, (m.l ->> 'floor_price')::bigint
    from public.custom_order_items i cross join lateral (select app.made_line(o, i, 0) as l) m
    where i.order_id = o.id and i.batch_id is null and app.item_batch(i) is null;
  else
    insert into public.karigar_job_lines (id, business_id, job_id, design_id, colour, size, qty, rate)
    select coalesce((x ->> 'id')::uuid, gen_random_uuid()), v_business, v_id, (x ->> 'design_id')::uuid, trim(coalesce(x ->> 'colour', '')), upper(trim(x ->> 'size')), (x ->> 'qty')::integer, (x ->> 'rate')::bigint
    from jsonb_array_elements(coalesce(p -> 'lines', '[]'::jsonb)) x;
  end if;
  get diagnostics v_lines = row_count;
  if v_lines = 0 then
    raise exception 'There is no pair to make';
  end if;
  if exists (select 1 from public.karigar_job_lines l where l.job_id = v_id group by l.design_id, lower(l.size), lower(l.colour) having count(*) > 1) then
    raise exception 'A size is entered twice';
  end if;
  perform app.issue(v_business, v_id, p -> 'material', v_me.id, v_id);
  if v_advance <> 0 then
    perform app.record_money(v_business, v_me.id, 'out', v_advance, p -> 'pay', 'karigar_advance', v_party.id, 'Advance to ' || v_party.name || ', job ' || v_no, v_id);
  end if;
  return v_no;
end;
$$;

-- p_id is the id of this handing over: sent twice, the material leaves the store once.
create or replace function public.issue_material(p_id uuid, p_job uuid, p_material jsonb)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  j public.karigar_jobs%rowtype := app.job(p_job);
  v_me public.staff%rowtype := app.senior(j.business_id, 'give out material');
begin
  if p_id is null or coalesce(jsonb_array_length(p_material), 0) = 0 then
    raise exception 'Enter how much material to give';
  end if;
  if exists (select 1 from public.material_moves where ref_id = p_id and job_id = j.id) then
    return;
  end if;
  perform app.issue(j.business_id, j.id, p_material, v_me.id, p_id);
end;
$$;

-- An advance used up by wages. Both lines carry the karigar, so their balance does not change.
create or replace function app.set_off(p_business uuid, p_karigar uuid, p_amount bigint, p_staff uuid, p_ref uuid)
returns void
language sql
as $$
  select app.post_voucher(p_business, p_staff, 'journal', 'Advance cut from wages', p_ref, jsonb_build_array(
    jsonb_build_object('account', 'creditors', 'amount', p_amount, 'party_id', p_karigar),
    jsonb_build_object('account', 'karigar_advance', 'amount', -p_amount, 'party_id', p_karigar)));
$$;

-- receive_job: finished pairs. The lot is worth material + wage; the karigar is owed only the wage.
-- Material in rejected pairs is a loss, or the karigar pays for it.
-- p: {id, job_id, purchase_id, location_id, lines: [{line_id, good, rejected}],
--     material: [{material_id, used, wasted}], prices: {list_price, mrp, floor_price}, reject_reason,
--     charge_rejected, cut_advance, gst}. Returns the lot number, or nothing when all were rejected.
create or replace function public.receive_job(p jsonb)
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid := (p ->> 'id')::uuid;
  j public.karigar_jobs%rowtype;
  v_me public.staff%rowtype;
  v_party public.parties%rowtype;
  v_gst bigint := coalesce((p ->> 'gst')::bigint, 0);
  v_cut bigint := coalesce((p ->> 'cut_advance')::bigint, 0);
  v_charge boolean := coalesce((p ->> 'charge_rejected')::boolean, false);
  v_good bigint;
  v_rejected bigint;
  v_wages bigint;
  v_material bigint := 0;
  v_part bigint;
  v_wasted bigint;
  v_in_good bigint;
  v_per_pair bigint := 0;
  v_lot uuid;
  v_voucher uuid;
  v_lines jsonb;
  v_ref uuid;
  x jsonb;
begin
  select r.job_id, r.purchase_id into j.id, v_lot from public.karigar_receipts r where r.id = v_id;
  if found then
    select * into j from public.karigar_jobs where id = j.id;
    v_me := app.senior(j.business_id, 'receive pairs from a karigar');
    return (select lot_no from public.purchases where id = v_lot);
  end if;
  j := app.job((p ->> 'job_id')::uuid);
  v_me := app.senior(j.business_id, 'receive pairs from a karigar');
  v_party := app.lock_party(j.business_id, j.karigar_id, 'karigar');
  select coalesce(sum((y ->> 'good')::integer), 0), coalesce(sum((y ->> 'rejected')::integer), 0), coalesce(sum((y ->> 'good')::integer * l.rate), 0)
  into v_good, v_rejected, v_wages
  from jsonb_array_elements(coalesce(p -> 'lines', '[]'::jsonb)) y
  join public.karigar_job_lines l on l.id = (y ->> 'line_id')::uuid and l.job_id = j.id;
  if v_good + v_rejected = 0 then
    raise exception 'Enter the pairs that came';
  end if;
  if v_rejected > 0 then
    perform app.need_reason(p ->> 'reject_reason');
  end if;
  if v_gst < 0 or (v_gst > 0 and v_good = 0) then
    raise exception 'No GST when every pair is rejected';
  end if;

  for x in select * from jsonb_array_elements(coalesce(p -> 'material', '[]'::jsonb)) loop
    if least(coalesce((x ->> 'used')::bigint, 0), coalesce((x ->> 'wasted')::bigint, 0)) < 0 then
      raise exception 'Enter a valid quantity';
    end if;
    v_part := app.take_value((x ->> 'material_id')::uuid, j.id, coalesce((x ->> 'used')::bigint, 0) + coalesce((x ->> 'wasted')::bigint, 0));
    v_wasted := round(v_part::numeric * coalesce((x ->> 'wasted')::bigint, 0) / greatest(1, coalesce((x ->> 'used')::bigint, 0) + coalesce((x ->> 'wasted')::bigint, 0)));
    if coalesce((x ->> 'used')::bigint, 0) > 0 then
      perform app.move_material(j.business_id, (x ->> 'material_id')::uuid, j.id, 'used', -(x ->> 'used')::bigint, v_wasted - v_part, v_id, v_me.id);
    end if;
    if coalesce((x ->> 'wasted')::bigint, 0) > 0 then
      perform app.move_material(j.business_id, (x ->> 'material_id')::uuid, j.id, 'wasted', -(x ->> 'wasted')::bigint, -v_wasted, v_id, v_me.id);
    end if;
    v_material := v_material + v_part;
  end loop;
  v_in_good := round(v_material::numeric * v_good / (v_good + v_rejected));
  if v_good > 0 then
    v_per_pair := v_in_good / v_good; -- whole paise; the few left over are round-off
    select jsonb_agg(jsonb_build_object(
             'design_id', l.design_id, 'size', l.size, 'colour', l.colour, 'qty', (y ->> 'good')::integer, 'unit_cost', v_per_pair + l.rate,
             'list_price', coalesce(l.list_price, (p -> 'prices' ->> 'list_price')::bigint), 'mrp', coalesce(l.mrp, (p -> 'prices' ->> 'mrp')::bigint),
             'floor_price', coalesce(l.floor_price, (p -> 'prices' ->> 'floor_price')::bigint), 'made_for_item', l.order_item_id))
    into v_lines
    from jsonb_array_elements(p -> 'lines') y
    join public.karigar_job_lines l on l.id = (y ->> 'line_id')::uuid and l.job_id = j.id
    where (y ->> 'good')::integer > 0;
    v_lot := app.receive(j.business_id, jsonb_build_object('id', p ->> 'purchase_id', 'location_id', p ->> 'location_id', 'vendor_id', v_party.id,
                                                          'vendor_bill_no', 'Job ' || j.no, 'gst', v_gst, 'lines', v_lines), v_me.id);
  end if;
  v_ref := coalesce(v_lot, v_id);
  v_voucher := app.post_voucher(j.business_id, v_me.id, 'journal', 'Our material, job ' || j.no, v_ref, jsonb_build_array(
    jsonb_build_object('account', 'creditors', 'amount', v_per_pair * v_good + case when v_charge then v_material - v_in_good else 0 end, 'party_id', v_party.id),
    jsonb_build_object('account', 'stock_loss', 'amount', case when v_charge then 0 else v_material - v_in_good end),
    jsonb_build_object('account', 'round_off', 'amount', v_in_good - v_per_pair * v_good),
    jsonb_build_object('account', 'karigar_advance', 'amount', -v_material)));
  if v_cut <> 0 then
    if v_cut < 0 or v_cut > app.balance(j.business_id, 'karigar_advance', v_party.id) then
      raise exception '% has less advance than this', v_party.name;
    end if;
    if v_cut > -app.balance(j.business_id, 'creditors', v_party.id) then
      raise exception 'The advance cut is more than the wages';
    end if;
    perform app.set_off(j.business_id, v_party.id, v_cut, v_me.id, v_ref);
  end if;
  insert into public.karigar_receipts (id, business_id, job_id, staff_id, wages, purchase_id, voucher_id, reject_reason)
  values (v_id, j.business_id, j.id, v_me.id, v_wages, v_lot, v_voucher, case when v_rejected > 0 then trim(p ->> 'reject_reason') end);
  insert into public.karigar_receipt_lines (business_id, receipt_id, job_line_id, good, rejected)
  select j.business_id, v_id, (y ->> 'line_id')::uuid, (y ->> 'good')::integer, (y ->> 'rejected')::integer
  from jsonb_array_elements(p -> 'lines') y where (y ->> 'good')::integer <> 0 or (y ->> 'rejected')::integer <> 0;

  -- Every pair is in and no material is left with the karigar: the job is over.
  if not exists (select 1 from public.karigar_job_lines l where l.job_id = j.id
                   and l.qty > (select coalesce(sum(r.good + r.rejected), 0) from public.karigar_receipt_lines r where r.job_line_id = l.id))
     and not exists (select 1 from public.material_moves m where m.job_id = j.id group by m.material_id having sum(m.qty) > 0) then
    update public.karigar_jobs set closed_at = now(), closed_by = v_me.id where id = j.id;
  end if;
  return (select lot_no from public.purchases where id = v_lot);
end;
$$;

-- close_job: everything still with the karigar is either back in the store or lost.
-- p: {job_id, returned: [{material_id, qty}], charge_lost, reason}
create or replace function public.close_job(p jsonb)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  j public.karigar_jobs%rowtype := app.job((p ->> 'job_id')::uuid);
  v_me public.staff%rowtype := app.senior(j.business_id, 'close a job');
  v_back bigint;
  v_value bigint;
  v_lost bigint := 0;
  v_missing boolean := false;
  m record;
begin
  for m in select material_id, sum(qty)::bigint as qty, sum(value)::bigint as value from public.material_moves
           where job_id = j.id group by material_id having sum(qty) > 0 loop
    v_back := coalesce((select (x ->> 'qty')::bigint from jsonb_array_elements(coalesce(p -> 'returned', '[]'::jsonb)) x where (x ->> 'material_id')::uuid = m.material_id), 0);
    v_value := app.take_value(m.material_id, j.id, v_back);
    if v_back > 0 then
      perform app.move_material(j.business_id, m.material_id, j.id, 'returned', -v_back, -v_value, j.id, v_me.id);
      perform app.move_material(j.business_id, m.material_id, null, 'returned', v_back, v_value, j.id, v_me.id);
    end if;
    if m.qty > v_back then
      perform app.move_material(j.business_id, m.material_id, j.id, 'lost', v_back - m.qty, v_value - m.value, j.id, v_me.id);
      v_lost := v_lost + m.value - v_value;
      v_missing := true;
    end if;
  end loop;
  if v_missing or exists (select 1 from public.karigar_job_lines l where l.job_id = j.id
                            and l.qty > (select coalesce(sum(r.good + r.rejected), 0) from public.karigar_receipt_lines r where r.job_line_id = l.id)) then
    perform app.need_reason(p ->> 'reason'); -- pairs are pending or material is missing
  end if;
  update public.karigar_jobs set closed_at = now(), closed_by = v_me.id, close_reason = nullif(trim(p ->> 'reason'), '') where id = j.id;
  perform app.post_voucher(j.business_id, v_me.id, 'journal', 'Material not returned, job ' || j.no, j.id, jsonb_build_array(
    case when coalesce((p ->> 'charge_lost')::boolean, false) then jsonb_build_object('account', 'creditors', 'amount', v_lost, 'party_id', j.karigar_id)
         else jsonb_build_object('account', 'stock_loss', 'amount', v_lost) end,
    jsonb_build_object('account', 'karigar_advance', 'amount', -v_lost)));
end;
$$;

-- settle_karigar: cuts advances from wages first, then pays what is left, or takes back what they owe.
-- p: {id, business_id, karigar_id, amount, pay, final}
create or replace function public.settle_karigar(p jsonb)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid := (p ->> 'id')::uuid;
  v_business uuid := (p ->> 'business_id')::uuid;
  v_me public.staff%rowtype := app.senior(v_business, 'pay a karigar');
  v_party public.parties%rowtype := app.lock_party(v_business, (p ->> 'karigar_id')::uuid, 'karigar');
  v_amount bigint := coalesce((p ->> 'amount')::bigint, 0);
  v_wages bigint := -app.balance(v_business, 'creditors', v_party.id);
  v_advance bigint := app.balance(v_business, 'karigar_advance', v_party.id);
  v_net bigint := v_wages - v_advance;
  v_cut bigint := greatest(0, least(v_wages, v_advance));
  v_from_advance bigint;
begin
  if v_id is null then
    raise exception 'The settlement needs an id';
  end if;
  if exists (select 1 from public.vouchers where business_id = v_business and ref_id = v_id) then
    return;
  end if;
  if v_amount < 0 or v_amount > abs(v_net) then
    raise exception 'Only % is open after the advance', abs(v_net);
  end if;
  if coalesce((p ->> 'final')::boolean, false) then
    if exists (select 1 from public.karigar_jobs where karigar_id = v_party.id and closed_at is null) then
      raise exception 'Close the open jobs first: pairs or material are still with %', v_party.name;
    end if;
    if v_amount <> abs(v_net) then
      raise exception 'A final settlement must be the full %', abs(v_net);
    end if;
  elsif v_amount = 0 and v_cut = 0 then
    raise exception 'Enter an amount';
  end if;
  perform app.set_off(v_business, v_party.id, v_cut, v_me.id, v_id);
  if v_amount > 0 and v_net > 0 then
    perform app.record_money(v_business, v_me.id, 'out', v_amount, p -> 'pay', 'creditors', v_party.id, 'Wages paid to ' || v_party.name, v_id);
  elsif v_amount > 0 then
    v_from_advance := least(v_amount, greatest(0, v_advance - v_cut));
    if v_from_advance > 0 then
      perform app.record_money(v_business, v_me.id, 'in', v_from_advance, p -> 'pay', 'karigar_advance', v_party.id, 'Money back from ' || v_party.name, v_id);
    end if;
    if v_amount > v_from_advance then
      perform app.record_money(v_business, v_me.id, 'in', v_amount - v_from_advance, p -> 'pay', 'creditors', v_party.id, 'Money back from ' || v_party.name, v_id);
    end if;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- The online catalog. The first four functions are open to visitors with no login. They return only
-- what a customer may see: never cost, floor price, pair counts or other people.
-- ---------------------------------------------------------------------------------------------

create or replace function app.online_config(p_business uuid)
returns jsonb
language sql stable
as $$
  select '{"takingOrders": true, "delivery": false, "deliveryNote": "", "holdHours": 24}'::jsonb
      || coalesce((select value from public.module_settings where business_id = p_business and module = 'online'), '{}'::jsonb);
$$;

-- Per size on show: today's price, whether it is there and in which stores. A lot whose floor is above
-- today's price needs the owner's approval, so it is not offered. The dearest lot sets the price, so
-- the bill is never more than what was shown.
create or replace function app.online_sizes(p_business uuid)
returns table (variant_id uuid, design_id uuid, price bigint, mrp bigint, free bigint, stores text[])
language sql stable
as $$
  with lots as (
    select v.id, l.name, f.qty, least(v.list_price, b.mrp) as price, b.mrp
    from public.locations l
    cross join lateral app.free_stock(p_business, l.id) f
    join public.batches b on b.id = f.batch_id
    join public.variants v on v.id = b.variant_id and v.made_for_item is null
    where l.business_id = p_business and l.kind = 'store' and f.qty > 0 and least(v.list_price, b.mrp) >= b.floor_price
  )
  select v.id, v.design_id, coalesce(max(x.price), v.list_price), coalesce((array_agg(x.mrp order by x.price desc) filter (where x.price is not null))[1], v.mrp),
         coalesce(sum(x.qty), 0)::bigint, coalesce(array_agg(distinct x.name) filter (where x.name is not null), '{}')
  from public.variants v
  join public.designs d on d.id = v.design_id and d.online and d.active
  left join lots x on x.id = v.id
  where v.business_id = p_business and v.active and v.made_for_item is null
  group by v.id;
$$;

-- The place whose firm's GST rules apply to online prices.
create or replace function app.online_place(p_business uuid)
returns uuid
language sql stable
as $$
  select id from public.locations where business_id = p_business and kind = 'store' order by created_at, id limit 1;
$$;

-- What one pair costs the customer, tax included whatever way the shop types its prices.
create or replace function app.shown_price(p_business uuid, p_design uuid, p_price bigint)
returns bigint
language sql stable
as $$
  select case when f.is_composition or app.price_mode(p_business) = 'inclusive' then p_price
              else (select t.gross from public.line_tax(b.settings -> 'tax_classes' -> d.tax_class, p_price, 1, 'exclusive') t) end
  from public.designs d
  join public.businesses b on b.id = d.business_id
  join public.locations l on l.id = app.online_place(p_business)
  join public.firms f on f.id = l.firm_id
  where d.id = p_design and d.business_id = p_business;
$$;

create or replace function public.online_catalog(p_business uuid)
returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object(
    'name', b.name,
    'takingOrders', app.online_config(b.id) -> 'takingOrders', 'delivery', app.online_config(b.id) -> 'delivery',
    'deliveryNote', app.online_config(b.id) -> 'deliveryNote',
    'stores', (select coalesce(jsonb_agg(jsonb_build_object('name', l.name, 'address', l.address) order by l.name), '[]'::jsonb)
               from public.locations l where l.business_id = b.id and l.kind = 'store'),
    'designs', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', d.id, 'name', d.name, 'category', d.category, 'occasion', d.occasion, 'style', d.style, 'colourHex', d.colour_hex,
        'accentHex', d.accent_hex, 'photos', d.photos, 'sizes', s.sizes) order by d.created_at desc), '[]'::jsonb)
      from public.designs d
      join (
        select o.design_id, jsonb_agg(jsonb_build_object('variantId', o.variant_id, 'size', v.size, 'colour', v.colour,
                 'price', app.shown_price(b.id, o.design_id, o.price), 'mrp', o.mrp, 'stores', to_jsonb(o.stores)) order by v.colour, v.variant_no) as sizes
        from app.online_sizes(b.id) o join public.variants v on v.id = o.variant_id group by o.design_id
      ) s on s.design_id = d.id
      where d.business_id = b.id))
  from public.businesses b where b.id = p_business;
$$;

-- place_online_order: when a price or the stock moved, nothing is ordered and the corrected bag comes
-- back to check: {cart, problems}. Otherwise {no}.
-- p: {business_id, name, mobile, method, address, note, consent, lines: [{variant_id, qty, seen}]}
create or replace function public.place_online_order(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_business uuid := (p ->> 'business_id')::uuid;
  v_config jsonb := app.online_config(v_business);
  v_name text := left(trim(coalesce(p ->> 'name', '')), 60);
  v_mobile text := p ->> 'mobile';
  v_method text := p ->> 'method';
  v_address text := left(trim(coalesce(p ->> 'address', '')), 300);
  v_id uuid := gen_random_uuid();
  v_no text;
  v_bytes bytea;
  v_cart jsonb := '[]'::jsonb;
  v_lines jsonb := '[]'::jsonb;
  v_problems jsonb := '[]'::jsonb;
  v_shown bigint;
  v_qty integer;
  r record;
begin
  if not exists (select 1 from public.businesses where id = v_business) then
    raise exception 'Shop not found';
  end if;
  if not (v_config ->> 'takingOrders')::boolean then
    raise exception 'Online orders are closed right now. Please call the shop.';
  end if;
  if length(v_name) < 2 then
    raise exception 'Enter your name';
  end if;
  if v_mobile is null or v_mobile !~ '^[6-9][0-9]{9}$' then
    raise exception 'Enter your 10-digit mobile number';
  end if;
  if v_method is null or v_method not in ('store', 'delivery') then
    raise exception 'Choose pick up or delivery';
  end if;
  if v_method = 'delivery' and not (v_config ->> 'delivery')::boolean then
    raise exception 'Delivery is not available. Choose pick up at the store.';
  end if;
  if v_method = 'delivery' and length(v_address) < 10 then
    raise exception 'Enter the full address for delivery';
  end if;
  if jsonb_typeof(p -> 'lines') is distinct from 'array' or jsonb_array_length(p -> 'lines') not between 1 and 30 then
    raise exception 'Your bag is empty or too full';
  end if;
  if (select count(distinct x ->> 'variant_id') from jsonb_array_elements(p -> 'lines') x) <> jsonb_array_length(p -> 'lines') then
    raise exception 'A size is in the bag twice';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('online:' || v_business, 0));
  if (select count(*) from public.online_orders where business_id = v_business and mobile = v_mobile and status = 'new') >= 3 then
    raise exception 'You already have orders waiting for the shop. Please wait for the reply.';
  end if;
  -- Anyone can call this, so a flood of made-up orders stops here.
  if (select count(*) from public.online_orders where business_id = v_business and status = 'new' and placed_at > now() - interval '1 hour') >= 60 then
    raise exception 'The shop has too many orders right now. Please call the shop.';
  end if;

  for r in
    select x, o.*, concat_ws(', ', coalesce(d.name, 'Item'), 'size ' || nullif(v.size, 'Free'), nullif(v.colour, '')) as label
    from jsonb_array_elements(p -> 'lines') x
    left join app.online_sizes(v_business) o on o.variant_id = (x ->> 'variant_id')::uuid
    left join public.variants v on v.id = o.variant_id
    left join public.designs d on d.id = o.design_id
  loop
    v_qty := (r.x ->> 'qty')::integer;
    if v_qty is null or v_qty not between 1 and 5 then
      raise exception 'Choose 1 to 5 pairs of a size';
    end if;
    if coalesce(r.free, 0) = 0 then
      v_problems := v_problems || to_jsonb(r.label || ' is sold out, so we took it out of your bag');
      continue;
    end if;
    if r.free < v_qty then
      v_problems := v_problems || to_jsonb(format('We do not have %s pairs of %s. Now 1 in your bag.', v_qty, r.label));
      v_qty := 1; -- does not say how many there are
    end if;
    v_shown := app.shown_price(v_business, r.design_id, r.price);
    if v_shown is distinct from (r.x ->> 'seen')::bigint then
      v_problems := v_problems || to_jsonb('The price of ' || r.label || ' has changed');
    end if;
    v_cart := v_cart || jsonb_build_array(jsonb_build_object('variant_id', r.variant_id, 'qty', v_qty, 'seen', v_shown));
    v_lines := v_lines || jsonb_build_array(jsonb_build_object('variant_id', r.variant_id, 'design_id', r.design_id, 'qty', v_qty, 'unit_price', r.price));
  end loop;
  if jsonb_array_length(v_problems) > 0 then
    return jsonb_build_object('cart', v_cart, 'problems', v_problems);
  end if;

  -- Easy to read out on the phone: no 0/O or 1/I. Six of 32 letters cannot be guessed.
  loop
    v_bytes := uuid_send(gen_random_uuid());
    select 'W' || string_agg(substr('23456789ABCDEFGHJKLMNPQRSTUVWXYZ', get_byte(v_bytes, i) % 32 + 1, 1), '') into v_no from generate_series(0, 5) i;
    exit when not exists (select 1 from public.online_orders where business_id = v_business and no = v_no);
  end loop;
  insert into public.online_orders (id, business_id, no, name, mobile, method, address, note, consent, total)
  values (v_id, v_business, v_no, v_name, v_mobile, v_method, case when v_method = 'delivery' then v_address end, nullif(left(trim(p ->> 'note'), 200), ''),
          coalesce((p ->> 'consent')::boolean, false), app.quote_total(v_business, app.online_place(v_business), app.price_mode(v_business), v_lines));
  insert into public.online_order_lines (business_id, order_id, variant_id, qty, price)
  select v_business, v_id, (x ->> 'variant_id')::uuid, (x ->> 'qty')::integer, (x ->> 'unit_price')::bigint from jsonb_array_elements(v_lines) x;
  insert into public.online_order_events (business_id, order_id, status) values (v_business, v_id, 'new');
  return jsonb_build_object('no', v_no);
end;
$$;

create or replace function app.online_status(o public.online_orders)
returns text
language sql stable
as $$
  select case when o.status = 'accepted' and o.hold_until <= now() then 'expired' else o.status end;
$$;

-- Needs both the number and the mobile, and does not say which one was wrong.
create or replace function public.track_online_order(p_business uuid, p_no text, p_mobile text)
returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object(
    'no', o.no, 'at', o.placed_at, 'status', app.online_status(o), 'method', o.method, 'total', o.total,
    'items', (select jsonb_agg(jsonb_build_object('label', concat_ws(', ', d.name, 'size ' || nullif(v.size, 'Free'), nullif(v.colour, '')), 'qty', l.qty))
              from public.online_order_lines l join public.variants v on v.id = l.variant_id join public.designs d on d.id = v.design_id where l.order_id = o.id),
    'holdUntil', case when app.online_status(o) = 'accepted' then o.hold_until end,
    'reason', case when o.status = 'rejected' then (select e.note from public.online_order_events e where e.order_id = o.id and e.status = 'rejected' order by e.id desc limit 1) end)
  from public.online_orders o
  where o.business_id = p_business and o.no = upper(trim(p_no)) and o.mobile = p_mobile;
$$;

create or replace function app.move_online(o public.online_orders, p_status text, p_staff uuid, p_note text default null)
returns void
language plpgsql
as $$
begin
  if p_status not in ('accepted', 'out') then
    delete from public.online_order_holds where order_id = o.id;
    update public.online_orders set status = p_status, hold_location = null, hold_until = null where id = o.id;
  end if;
  insert into public.online_order_events (business_id, order_id, status, staff_id, note) values (o.business_id, o.id, p_status, p_staff, p_note);
end;
$$;

create or replace function public.cancel_own_online_order(p_business uuid, p_no text, p_mobile text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  o public.online_orders%rowtype;
begin
  select * into o from public.online_orders where business_id = p_business and no = upper(trim(p_no)) and mobile = p_mobile for update;
  if not found then
    raise exception 'Order not found';
  end if;
  if o.status not in ('new', 'accepted') then
    raise exception 'This order can no longer be cancelled here. Please call the shop.';
  end if;
  perform app.move_online(o, 'cancelled', null);
end;
$$;

create or replace function app.online_order(p_id uuid, variadic p_allowed text[])
returns public.online_orders
language plpgsql
as $$
declare
  o public.online_orders%rowtype;
begin
  select * into o from public.online_orders where id = p_id for update;
  if not found or not public.is_operator(o.business_id) then
    raise exception 'Order not found';
  end if;
  if not app.online_status(o) = any (p_allowed) then
    raise exception 'This order has moved on. Look at it again.';
  end if;
  return o;
end;
$$;

-- Keeps the pairs aside at one store. An order whose time ran out can be accepted again.
create or replace function public.accept_online_order(p_order uuid, p_location uuid, p_lots jsonb, p_staff uuid default null)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  o public.online_orders%rowtype := app.online_order(p_order, 'new', 'expired');
  v_me public.staff%rowtype := app.actor(o.business_id, p_staff);
begin
  perform app.lock_stock(o.business_id, app.own_place(o.business_id, p_location));
  perform app.check_lots(o.business_id, p_location, p_lots, o.id);
  if exists (
    select 1 from public.online_order_lines l
    full join (select b.variant_id, sum((x ->> 'qty')::integer) as qty from jsonb_array_elements(p_lots) x
               join public.batches b on b.id = (x ->> 'batch_id')::uuid group by b.variant_id) k on k.variant_id = l.variant_id and l.order_id = o.id
    where (l.order_id = o.id or l.order_id is null) and l.qty is distinct from k.qty
  ) then
    raise exception 'The pairs do not match the order';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_lots) x
    join public.batches b on b.id = (x ->> 'batch_id')::uuid
    join public.variants v on v.id = b.variant_id
    join public.online_order_lines l on l.order_id = o.id and l.variant_id = v.id
    where least(l.price, v.list_price, b.mrp) < b.floor_price
  ) then
    raise exception 'The agreed price now needs the owner''s approval. Sell it at the counter instead.';
  end if;
  delete from public.online_order_holds where order_id = o.id;
  insert into public.online_order_holds (business_id, order_id, batch_id, qty)
  select o.business_id, o.id, (x ->> 'batch_id')::uuid, (x ->> 'qty')::integer from jsonb_array_elements(p_lots) x;
  update public.online_orders set status = 'accepted', hold_location = p_location,
         hold_until = now() + make_interval(hours => least(168, greatest(1, (app.online_config(o.business_id) ->> 'holdHours')::integer)))
  where id = o.id;
  perform app.move_online(o, 'accepted', v_me.id);
end;
$$;

create or replace function public.send_online_order(p_order uuid, p_staff uuid default null)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  o public.online_orders%rowtype := app.online_order(p_order, 'accepted');
  v_me public.staff%rowtype := app.actor(o.business_id, p_staff);
begin
  if o.method <> 'delivery' then
    raise exception 'This customer will come to the store';
  end if;
  update public.online_orders set status = 'out' where id = o.id;
  perform app.move_online(o, 'out', v_me.id);
end;
$$;

create or replace function public.reject_online_order(p_order uuid, p_reason text, p_staff uuid default null)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  o public.online_orders%rowtype := app.online_order(p_order, 'new', 'accepted', 'expired', 'out');
  v_me public.staff%rowtype := app.actor(o.business_id, p_staff);
begin
  perform app.move_online(o, 'rejected', v_me.id, app.need_reason(p_reason)); -- the customer sees the reason
end;
$$;

-- p: {id (bill), order_id, staff_id, mode, reference, expected, shift_id,
--     bill_no (counter) or device_id (own login)}. Returns the bill number.
create or replace function public.bill_online_order(p jsonb)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  o public.online_orders%rowtype;
  v_me public.staff%rowtype;
  v_place record;
  v_lines jsonb;
  v_mode text;
  v_total bigint;
  v_party uuid;
  v_customer public.parties%rowtype;
begin
  select b.* into v_place from public.bills b where b.id = (p ->> 'id')::uuid and b.online_order_id = (p ->> 'order_id')::uuid;
  if found and public.is_operator(v_place.business_id) then
    return v_place.bill_no;
  end if;
  o := app.online_order((p ->> 'order_id')::uuid, 'accepted', 'out');
  v_me := app.actor(o.business_id, (p ->> 'staff_id')::uuid);
  perform app.own_place(o.business_id, o.hold_location);
  if p ->> 'mode' is null or p ->> 'mode' not in ('cash', 'upi', 'card') then
    raise exception 'Choose how it was paid';
  end if;
  v_mode := app.price_mode(o.business_id);
  v_place := app.bill_place(o.business_id, p || jsonb_build_object('location_id', o.hold_location));
  -- The customer pays the agreed price, or less when the pair's own price is lower now.
  select jsonb_agg(jsonb_build_object('batch_id', b.id, 'design_id', v.design_id, 'qty', h.qty, 'list_price', least(v.list_price, b.mrp),
                                      'unit_price', least(l.price, v.list_price, b.mrp), 'salesperson_id', v_me.id))
  into v_lines
  from public.online_order_holds h
  join public.batches b on b.id = h.batch_id
  join public.variants v on v.id = b.variant_id
  join public.online_order_lines l on l.order_id = o.id and l.variant_id = v.id
  where h.order_id = o.id;
  perform app.check_lots(o.business_id, o.hold_location, v_lines, o.id);
  v_total := app.quote_total(o.business_id, o.hold_location, v_mode, v_lines);
  if v_total is distinct from (p ->> 'expected')::bigint then
    raise exception 'The amount is now %. Check it and try again.', v_total;
  end if;
  v_party := app.customer_by_mobile(o.business_id, o.mobile, o.name); -- on its own: it may add the row
  select * into v_customer from public.parties where id = v_party;
  perform app.save_bill(jsonb_build_object(
    'id', p ->> 'id', 'business_id', o.business_id, 'location_id', o.hold_location, 'device_id', v_place.device_id, 'shift_id', v_place.shift_id,
    'bill_no', v_place.bill_no, 'billed_at', now(), 'customer_id', v_customer.id, 'channel', 'online', 'online_order_id', o.id, 'price_mode', v_mode,
    'created_by', v_me.id, 'lines', v_lines, 'status', 'paid',
    'payments', jsonb_build_array(jsonb_build_object('mode', p ->> 'mode', 'amount', v_total, 'reference', p ->> 'reference'))));
  perform app.move_online(o, 'billed', v_me.id);
  -- A no given after the order was placed wins over the tick on the order.
  if o.consent and not v_customer.marketing_consent and coalesce(v_customer.consent_at, '-infinity') < o.placed_at then
    insert into public.customer_consents (business_id, customer_id, given, staff_id) values (o.business_id, v_customer.id, true, v_me.id);
  end if;
  return v_place.bill_no;
end;
$$;

do $$
declare
  f regprocedure;
begin
  foreach f in array array[
    'public.book_order(jsonb)', 'public.order_advance(jsonb)', 'public.hold_order_pair(uuid, uuid, uuid, uuid)', 'public.receive_order_pairs(jsonb)',
    'public.deliver_order(jsonb)', 'public.cancel_order(jsonb)', 'public.buy_material(jsonb)', 'public.count_material(uuid, bigint, text)',
    'public.give_job(jsonb)', 'public.issue_material(uuid, uuid, jsonb)', 'public.receive_job(jsonb)', 'public.close_job(jsonb)', 'public.settle_karigar(jsonb)',
    'public.accept_online_order(uuid, uuid, jsonb, uuid)', 'public.send_online_order(uuid, uuid)', 'public.reject_online_order(uuid, text, uuid)',
    'public.bill_online_order(jsonb)'
  ]::regprocedure[] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  foreach f in array array[
    'public.online_catalog(uuid)', 'public.place_online_order(jsonb)', 'public.track_online_order(uuid, text, text)', 'public.cancel_own_online_order(uuid, text, text)'
  ]::regprocedure[] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
end;
$$;
