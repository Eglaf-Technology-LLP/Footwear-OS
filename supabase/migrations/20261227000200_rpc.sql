-- Footwear OS: server functions.
--
-- Bills, payments and stock are written only here. The server trusts nothing about money from a
-- counter: it takes list prices from the catalog, works out the GST slab, taxable value, tax and
-- totals itself, and refuses a bill whose numbers differ. Approvals and cancellations are decided
-- only from an owner's or manager's own login; a counter device can ask, never decide.

-- ---------------------------------------------------------------------------------------------
-- line_tax: GST for one line, the same rules as src/domain/gst.ts.
-- p_rule is a tax class from businesses.settings; null means a composition firm (no tax).
-- ---------------------------------------------------------------------------------------------
create or replace function public.line_tax(
  p_rule jsonb,
  p_line_net bigint,
  p_qty integer,
  p_mode text,
  out rate numeric,
  out taxable bigint,
  out tax bigint,
  out gross bigint
)
language plpgsql immutable
as $$
declare
  v_low numeric;
  v_high numeric;
  v_threshold bigint;
begin
  if p_rule is null then
    rate := 0;
  elsif p_rule ->> 'kind' = 'fixed' then
    rate := (p_rule ->> 'rate')::numeric;
  elsif p_rule ->> 'kind' = 'footwear_slab' then
    v_low := (p_rule ->> 'lowRate')::numeric;
    v_high := (p_rule ->> 'highRate')::numeric;
    v_threshold := (p_rule ->> 'thresholdPerPair')::bigint;
    -- Per pair, on the value excluding GST; inclusive prices are tested at the low rate first.
    if p_mode = 'inclusive' then
      rate := case when p_line_net * 100 <= v_threshold * p_qty * (100 + v_low) then v_low else v_high end;
    else
      rate := case when p_line_net * 100 <= v_threshold * p_qty * 100 then v_low else v_high end;
    end if;
  else
    raise exception 'Unknown tax rule %', p_rule;
  end if;

  if p_mode = 'inclusive' then
    taxable := round(p_line_net * 100.0 / (100 + rate));
    tax := p_line_net - taxable;
    gross := p_line_net;
  else
    tax := round(p_line_net * rate / 100.0);
    taxable := p_line_net;
    gross := p_line_net + tax;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- create_business: the signed-in user becomes the owner of a new business.
-- ---------------------------------------------------------------------------------------------
create or replace function public.create_business(
  p_name text,
  p_legal_name text,
  p_state_code text,
  p_gstin text default null,
  p_owner_name text default 'Owner'
)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_business uuid;
  v_firm uuid;
begin
  if v_uid is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;

  insert into public.businesses (name, settings)
  values (
    p_name,
    jsonb_build_object(
      'price_code_word', 'BLACKHORSE',
      'default_price_mode', 'inclusive',
      'cash_out_limit', 200000,
      'tax_classes', jsonb_build_object(
        'footwear', jsonb_build_object('kind', 'footwear_slab', 'thresholdPerPair', 250000, 'lowRate', 5, 'highRate', 18),
        'accessory_5', jsonb_build_object('kind', 'fixed', 'rate', 5),
        'accessory_18', jsonb_build_object('kind', 'fixed', 'rate', 18)
      )
    )
  )
  returning id into v_business;

  insert into public.business_members (business_id, user_id, role) values (v_business, v_uid, 'owner');

  insert into public.firms (business_id, legal_name, gstin, state_code)
  values (v_business, p_legal_name, p_gstin, p_state_code)
  returning id into v_firm;

  insert into public.locations (business_id, firm_id, name, kind, code)
  values (v_business, v_firm, 'Main store', 'store', 'S1');

  -- The owner's own counter limit is 15%; above it the owner approves from the phone like
  -- anyone else, because a PIN at a shared counter cannot prove who is typing.
  insert into public.staff (business_id, name, role, max_discount_percent, user_id)
  values (v_business, p_owner_name, 'owner', 15, v_uid);

  return v_business;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- set_staff_pin: the owner sets a 4-digit counter PIN (salted SHA-256, unique in the business).
-- counter_staff: a counter device fetches the hashes to check PINs offline.
-- ---------------------------------------------------------------------------------------------
create or replace function public.set_staff_pin(p_staff uuid, p_pin text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_target public.staff%rowtype;
  v_salt text;
  r record;
begin
  select * into v_target from public.staff where id = p_staff;
  if not found or coalesce(public.member_role(v_target.business_id), '') <> 'owner' then
    raise exception 'Only the owner can set PINs' using errcode = '42501';
  end if;
  if p_pin is null or p_pin !~ '^[0-9]{4}$' then
    raise exception 'A PIN is 4 digits';
  end if;
  for r in
    select s.pin_salt, s.pin_hash from public.staff s
    where s.business_id = v_target.business_id and s.active and s.id <> p_staff and s.pin_hash is not null
  loop
    if encode(sha256(convert_to(r.pin_salt || ':' || p_pin, 'UTF8')), 'hex') = r.pin_hash then
      raise exception 'Another staff member already uses this PIN';
    end if;
  end loop;
  v_salt := gen_random_uuid()::text;
  update public.staff
  set pin_salt = v_salt, pin_hash = encode(sha256(convert_to(v_salt || ':' || p_pin, 'UTF8')), 'hex')
  where id = p_staff;
end;
$$;

create or replace function public.counter_staff()
returns table (id uuid, name text, role text, max_discount_percent numeric, pin_salt text, pin_hash text)
language sql stable security definer set search_path = public
as $$
  select s.id, s.name, s.role, s.max_discount_percent, s.pin_salt, s.pin_hash
  from public.staff s
  where s.business_id = (select d.business_id from public.current_device() d) and s.active;
$$;

-- ---------------------------------------------------------------------------------------------
-- post_bill: saves a bill made on this counter device. Idempotent on the bill id.
-- ---------------------------------------------------------------------------------------------
create or replace function public.post_bill(p_bill jsonb)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid := (p_bill ->> 'id')::uuid;
  v_device public.devices%rowtype := public.current_device();
  v_business uuid;
  v_settings jsonb;
  v_firm public.firms%rowtype;
  v_shift public.shifts%rowtype;
  v_creator public.staff%rowtype;
  v_mode text := p_bill ->> 'price_mode';
  v_inter boolean := coalesce((p_bill ->> 'inter_state')::boolean, false);
  v_status text := coalesce(p_bill ->> 'status', 'paid');
  v_bill_discount bigint := coalesce((p_bill ->> 'bill_discount')::bigint, 0);
  v_customer uuid := (p_bill ->> 'customer_id')::uuid;
  v_billed_at timestamptz := (p_bill ->> 'billed_at')::timestamptz;
  v_ist timestamp;
  v_fy_start integer;
  v_fy text;
  -- per line
  v_line jsonb;
  v_n integer := 0;
  v_batch public.batches%rowtype;
  v_variant public.variants%rowtype;
  v_design public.designs%rowtype;
  v_sp public.staff%rowtype;
  v_qty integer;
  v_unit bigint;
  v_list bigint;
  v_share bigint;
  v_net bigint;
  v_pct numeric;
  v_rule jsonb;
  v_tax record;
  v_unit_below boolean;
  v_over boolean;
  v_appr_id uuid;
  v_appr_price bigint;
  v_appr_qty integer;
  v_appr_role text;
  v_used uuid[] := '{}';
  v_lines jsonb := '[]'::jsonb;
  v_l jsonb;
  -- bill
  v_needs_owner_for_bill boolean := false;
  v_bill_appr_id uuid;
  v_bill_appr_price bigint;
  v_bill_appr_role text;
  v_bill_pct numeric;
  v_list_total bigint := 0;
  v_line_discount bigint := 0;
  v_share_total bigint := 0;
  v_taxable bigint := 0;
  v_tax_total bigint := 0;
  v_gross bigint := 0;
  v_by_rate jsonb := '{}'::jsonb;
  v_rate_key text;
  v_rate_tax bigint;
  v_cgst bigint := 0;
  v_sgst bigint := 0;
  v_igst bigint := 0;
  v_round bigint;
  v_total bigint;
  v_pay jsonb;
  v_paid bigint := 0;
  v_limit bigint;
  v_owed bigint;
begin
  if v_device.id is null then
    raise exception 'Only an approved counter device can save bills' using errcode = '42501';
  end if;
  v_business := v_device.business_id;
  if v_id is null then
    raise exception 'Bill id is required';
  end if;
  if (p_bill ->> 'business_id')::uuid is distinct from v_business
     or (p_bill ->> 'device_id')::uuid is distinct from v_device.id then
    raise exception 'This bill belongs to another counter';
  end if;

  -- A retried sync of the same bill returns the bill already saved.
  if exists (select 1 from public.bills where id = v_id) then
    if exists (select 1 from public.bills where id = v_id and device_id = v_device.id) then
      return v_id;
    end if;
    raise exception 'Bill id belongs to another counter';
  end if;

  if split_part(p_bill ->> 'bill_no', '/', 1) <> v_device.series_prefix then
    raise exception 'Bill number % is not in this counter''s series %', p_bill ->> 'bill_no', v_device.series_prefix;
  end if;
  if v_mode is null or v_mode not in ('inclusive', 'exclusive') then
    raise exception 'Price mode must be inclusive or exclusive';
  end if;
  if v_status not in ('paid', 'credit') then
    raise exception 'A new bill must be paid or on credit';
  end if;

  select * into v_shift from public.shifts
  where id = (p_bill ->> 'shift_id')::uuid and device_id = v_device.id and closed_at is null;
  if not found then
    raise exception 'Open the shift on this counter before billing';
  end if;
  if v_billed_at is null or v_billed_at < v_shift.opened_at - interval '1 minute' or v_billed_at > now() + interval '5 minutes' then
    raise exception 'Bill time must fall inside the open shift';
  end if;

  -- Financial year from the bill time in India (UTC+5:30, no daylight saving).
  v_ist := (v_billed_at at time zone 'UTC') + interval '5 hours 30 minutes';
  v_fy_start := extract(year from v_ist)::integer - case when extract(month from v_ist) < 4 then 1 else 0 end;
  v_fy := lpad((v_fy_start % 100)::text, 2, '0') || lpad(((v_fy_start + 1) % 100)::text, 2, '0');
  if p_bill ->> 'fy' is distinct from v_fy or split_part(p_bill ->> 'bill_no', '/', 2) <> v_fy then
    raise exception 'Bill number % is not in financial year %', p_bill ->> 'bill_no', v_fy;
  end if;

  select f.* into v_firm
  from public.firms f
  join public.locations l on l.firm_id = f.id
  where l.id = v_device.location_id;
  select b.settings into v_settings from public.businesses b where b.id = v_business;

  select * into v_creator from public.staff
  where id = (p_bill ->> 'created_by')::uuid and business_id = v_business and active;
  if not found then
    raise exception 'Unknown or inactive staff member';
  end if;

  -- 1. Every line: list price from the catalog, GST worked out here, approvals checked.
  for v_line in select * from jsonb_array_elements(coalesce(p_bill -> 'lines', '[]'::jsonb)) loop
    v_n := v_n + 1;
    v_qty := (v_line ->> 'qty')::integer;
    v_unit := (v_line ->> 'unit_price')::bigint;
    v_share := coalesce((v_line ->> 'bill_discount_share')::bigint, 0);
    if v_qty is null or v_qty < 1 or v_qty > 1000 then
      raise exception 'Line %: quantity must be 1 to 1000', v_n;
    end if;
    if v_unit is null or v_unit < 0 or v_share < 0 then
      raise exception 'Line %: invalid price', v_n;
    end if;

    select * into v_batch from public.batches
    where id = (v_line ->> 'batch_id')::uuid and business_id = v_business;
    if not found then
      raise exception 'Line %: unknown batch', v_n;
    end if;
    select * into v_variant from public.variants where id = v_batch.variant_id;
    select * into v_design from public.designs where id = v_variant.design_id;

    -- An older lot may carry a lower printed MRP than today's price; it lists at that MRP.
    v_list := least(v_variant.list_price, v_batch.mrp);
    if (v_line ->> 'list_price')::bigint is distinct from v_list then
      raise exception 'Line %: list price does not match the catalog (%)', v_n, v_list;
    end if;
    if v_unit > v_batch.mrp then
      raise exception 'Line %: price is above MRP', v_n;
    end if;
    v_net := v_unit * v_qty - v_share;
    if v_net < 0 then
      raise exception 'Line %: discount is larger than the line', v_n;
    end if;

    select * into v_sp from public.staff
    where id = (v_line ->> 'salesperson_id')::uuid and business_id = v_business and active;
    if not found then
      raise exception 'Line %: unknown or inactive salesperson', v_n;
    end if;

    if v_firm.is_composition then
      v_rule := null;
    else
      v_rule := v_settings -> 'tax_classes' -> v_design.tax_class;
      if v_rule is null then
        raise exception 'Line %: tax class % is not set up', v_n, v_design.tax_class;
      end if;
    end if;
    select * into v_tax from public.line_tax(v_rule, v_net, v_qty, v_mode);
    if (v_line ->> 'gst_rate')::numeric is distinct from v_tax.rate
       or (v_line ->> 'taxable')::bigint is distinct from v_tax.taxable
       or (v_line ->> 'tax')::bigint is distinct from v_tax.tax
       or (v_line ->> 'gross')::bigint is distinct from v_tax.gross then
      raise exception 'Line %: GST does not match the server (rate %, taxable %, tax %)',
        v_n, v_tax.rate, v_tax.taxable, v_tax.tax;
    end if;

    -- Price rules. Nobody is exempt at a counter: the PIN only says who is selling.
    v_pct := case when v_list > 0
                  then (v_list - v_unit) * 100.0 / v_list else 0 end;
    v_over := v_pct > v_sp.max_discount_percent;
    v_unit_below := v_unit < v_batch.floor_price;
    if not v_unit_below and v_net < v_batch.floor_price * v_qty then
      v_needs_owner_for_bill := true; -- the bill discount takes this pair below its floor
    end if;

    v_appr_id := null;
    if v_over or v_unit_below then
      select a.id, a.decided_price, a.qty, s.role
        into v_appr_id, v_appr_price, v_appr_qty, v_appr_role
      from public.approval_requests a
      join public.staff s on s.id = a.decided_by
      where a.id = (v_line ->> 'approval_id')::uuid
        and a.business_id = v_business
        and a.batch_id = v_batch.id
        and a.reason in ('over_limit', 'below_floor')
        and a.status in ('approved', 'countered')
      for update of a;
      if v_appr_id is null then
        raise exception 'Line %: this price needs approval from the owner or a manager', v_n;
      end if;
      if v_appr_id = any (v_used) or exists (select 1 from public.bill_lines bl where bl.approval_id = v_appr_id) then
        raise exception 'Line %: that approval was already used', v_n;
      end if;
      if v_appr_price > v_unit then
        raise exception 'Line %: price is lower than the approved price', v_n;
      end if;
      if v_qty > v_appr_qty then
        raise exception 'Line %: the approval covers % pair(s), not %', v_n, v_appr_qty, v_qty;
      end if;
      if v_unit_below and v_appr_role <> 'owner' then
        raise exception 'Line %: only the owner can approve a price below the floor', v_n;
      end if;
      v_used := v_used || v_appr_id;
    end if;

    v_list_total := v_list_total + v_list * v_qty;
    v_line_discount := v_line_discount + greatest(0, v_list - v_unit) * v_qty;
    v_share_total := v_share_total + v_share;
    v_taxable := v_taxable + v_tax.taxable;
    v_tax_total := v_tax_total + v_tax.tax;
    v_gross := v_gross + v_tax.gross;
    v_rate_key := v_tax.rate::text;
    v_by_rate := jsonb_set(v_by_rate, array[v_rate_key],
                           to_jsonb(coalesce((v_by_rate ->> v_rate_key)::bigint, 0) + v_tax.tax));

    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'batch_id', v_batch.id, 'qty', v_qty, 'mrp', v_batch.mrp, 'list_price', v_list,
      'unit_price', v_unit, 'share', v_share, 'rate', v_tax.rate, 'taxable', v_tax.taxable,
      'tax', v_tax.tax, 'gross', v_tax.gross, 'cost', v_batch.landed_cost,
      'salesperson_id', v_sp.id, 'approval_id', v_appr_id
    ));
  end loop;

  if v_n = 0 then
    raise exception 'A bill needs at least one line';
  end if;
  if v_share_total <> v_bill_discount then
    raise exception 'The bill discount (%) does not match its shares on the lines (%)', v_bill_discount, v_share_total;
  end if;

  -- 2. Bill discount: within the bill-maker's limit, or approved once; below a floor needs the owner.
  if v_bill_discount > 0 then
    v_bill_pct := case when v_list_total > 0
                       then (v_line_discount + v_bill_discount) * 100.0 / v_list_total else 100 end;
    if v_needs_owner_for_bill or v_bill_pct > v_creator.max_discount_percent then
      select a.id, a.decided_price, s.role
        into v_bill_appr_id, v_bill_appr_price, v_bill_appr_role
      from public.approval_requests a
      join public.staff s on s.id = a.decided_by
      where a.id = (p_bill ->> 'approval_id')::uuid
        and a.business_id = v_business
        and a.reason = 'bill_discount'
        and a.status in ('approved', 'countered')
      for update of a;
      if v_bill_appr_id is null then
        raise exception 'This bill discount needs approval from the owner or a manager';
      end if;
      if exists (select 1 from public.bills b where b.approval_id = v_bill_appr_id) then
        raise exception 'That bill discount approval was already used';
      end if;
      if v_bill_discount > v_bill_appr_price then
        raise exception 'The bill discount is more than was approved';
      end if;
      if v_needs_owner_for_bill and v_bill_appr_role <> 'owner' then
        raise exception 'Only the owner can approve a bill discount that takes a pair below its floor price';
      end if;
    end if;
  end if;

  -- 3. Totals, worked out here and compared with the counter's.
  for v_rate_key, v_rate_tax in select key, value::bigint from jsonb_each_text(v_by_rate) loop
    if v_inter then
      v_igst := v_igst + v_rate_tax;
    else
      v_cgst := v_cgst + round(v_rate_tax / 2.0);
      v_sgst := v_sgst + (v_rate_tax - round(v_rate_tax / 2.0));
    end if;
  end loop;
  v_round := ((v_gross + 50) / 100) * 100 - v_gross;
  v_total := v_gross + v_round;
  if (p_bill ->> 'total')::bigint is distinct from v_total
     or (p_bill ->> 'round_off')::bigint is distinct from v_round
     or (p_bill ->> 'taxable')::bigint is distinct from v_taxable
     or (p_bill ->> 'tax')::bigint is distinct from v_tax_total
     or (p_bill ->> 'cgst')::bigint is distinct from v_cgst
     or (p_bill ->> 'sgst')::bigint is distinct from v_sgst
     or (p_bill ->> 'igst')::bigint is distinct from v_igst
     or (p_bill ->> 'list_total')::bigint is distinct from v_list_total
     or (p_bill ->> 'line_discount')::bigint is distinct from v_line_discount then
    raise exception 'Bill totals do not match the server (total %, tax %)', v_total, v_tax_total;
  end if;

  -- 4. Payments: cash, UPI or card. Credit notes are refused until they can be checked.
  for v_pay in select * from jsonb_array_elements(coalesce(p_bill -> 'payments', '[]'::jsonb)) loop
    if v_pay ->> 'mode' is null or v_pay ->> 'mode' not in ('cash', 'upi', 'card') then
      raise exception 'Payment by % is not accepted', coalesce(v_pay ->> 'mode', 'an unknown mode');
    end if;
    if coalesce((v_pay ->> 'amount')::bigint, 0) <= 0 then
      raise exception 'Payment amounts must be positive';
    end if;
    v_paid := v_paid + (v_pay ->> 'amount')::bigint;
  end loop;

  if v_status = 'paid' and v_paid <> v_total then
    raise exception 'Payments % do not add up to the bill total %', v_paid, v_total;
  end if;
  if v_status = 'credit' then
    if v_customer is null then
      raise exception 'A credit (udhaar) bill needs a customer';
    end if;
    if v_paid > v_total then
      raise exception 'Payments are more than the bill';
    end if;
    select p.credit_limit into v_limit from public.parties p where p.id = v_customer and p.business_id = v_business;
    if not found then
      raise exception 'Unknown customer';
    end if;
    select coalesce(sum(b.total - coalesce((select sum(p.amount) from public.payments p where p.bill_id = b.id), 0)), 0)
      into v_owed
    from public.bills b
    where b.business_id = v_business and b.customer_id = v_customer and b.status = 'credit';
    if v_owed + (v_total - v_paid) > v_limit then
      raise exception 'Credit limit exceeded: % would be owed, limit %', v_owed + (v_total - v_paid), v_limit;
    end if;
  end if;

  -- 5. Save the bill, its lines, the stock it sold and its payments.
  insert into public.bills (
    id, business_id, firm_id, location_id, device_id, shift_id, bill_no, fy, billed_at,
    customer_id, customer_mobile, doc_type, price_mode, inter_state,
    list_total, line_discount, bill_discount, taxable, tax, cgst, sgst, igst, round_off, total,
    approval_id, status, created_by
  ) values (
    v_id, v_business, v_firm.id, v_device.location_id, v_device.id, v_shift.id,
    p_bill ->> 'bill_no', v_fy, v_billed_at,
    v_customer, p_bill ->> 'customer_mobile',
    case when v_firm.is_composition then 'bill_of_supply' else 'tax_invoice' end, v_mode, v_inter,
    v_list_total, v_line_discount, v_bill_discount, v_taxable, v_tax_total, v_cgst, v_sgst, v_igst, v_round, v_total,
    v_bill_appr_id, v_status, v_creator.id
  );

  v_n := 0;
  for v_l in select * from jsonb_array_elements(v_lines) loop
    v_n := v_n + 1;
    insert into public.bill_lines (
      business_id, bill_id, line_no, batch_id, qty, mrp, list_price, unit_price, bill_discount_share,
      gst_rate, taxable, tax, gross, landed_cost, salesperson_id, approval_id
    ) values (
      v_business, v_id, v_n, (v_l ->> 'batch_id')::uuid, (v_l ->> 'qty')::integer, (v_l ->> 'mrp')::bigint,
      (v_l ->> 'list_price')::bigint, (v_l ->> 'unit_price')::bigint, (v_l ->> 'share')::bigint,
      (v_l ->> 'rate')::numeric, (v_l ->> 'taxable')::bigint, (v_l ->> 'tax')::bigint, (v_l ->> 'gross')::bigint,
      (v_l ->> 'cost')::bigint, (v_l ->> 'salesperson_id')::uuid, (v_l ->> 'approval_id')::uuid
    );
    insert into public.stock_movements (business_id, location_id, batch_id, qty, reason, ref_id, staff_id)
    values (
      v_business, v_device.location_id, (v_l ->> 'batch_id')::uuid, -((v_l ->> 'qty')::integer), 'sale', v_id,
      (v_l ->> 'salesperson_id')::uuid
    );
  end loop;

  for v_pay in select * from jsonb_array_elements(coalesce(p_bill -> 'payments', '[]'::jsonb)) loop
    insert into public.payments (business_id, bill_id, party_id, shift_id, mode, amount, reference)
    values (v_business, v_id, v_customer, v_shift.id, v_pay ->> 'mode', (v_pay ->> 'amount')::bigint, v_pay ->> 'reference');
  end loop;

  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- apply_cancel (internal): marks a bill cancelled and puts its pairs back in stock.
-- Reached only through cancel_bill() or an approved cancellation request.
-- ---------------------------------------------------------------------------------------------
create or replace function public.apply_cancel(p_bill uuid, p_reason text, p_staff uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_bill public.bills%rowtype;
begin
  select * into v_bill from public.bills where id = p_bill for update;
  if not found then
    raise exception 'Bill not found';
  end if;
  if v_bill.status = 'cancelled' then
    raise exception 'Bill % is already cancelled', v_bill.bill_no;
  end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then
    raise exception 'Give a reason for cancelling';
  end if;

  update public.bills
  set status = 'cancelled', cancel_reason = trim(p_reason), cancelled_by = p_staff, cancelled_at = now()
  where id = p_bill;

  insert into public.stock_movements (business_id, location_id, batch_id, qty, reason, ref_id, staff_id)
  select v_bill.business_id, v_bill.location_id, l.batch_id, l.qty, 'sale_return', v_bill.id, p_staff
  from public.bill_lines l
  where l.bill_id = v_bill.id;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- cancel_bill: an owner or manager cancels a bill from their own app. A counter cannot cancel;
-- it files a 'cancel_bill' approval request instead.
-- ---------------------------------------------------------------------------------------------
create or replace function public.cancel_bill(p_bill uuid, p_reason text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_bill public.bills%rowtype;
  v_me public.staff%rowtype;
begin
  select * into v_bill from public.bills where id = p_bill;
  if not found or not public.is_member(v_bill.business_id) then
    raise exception 'Bill not found';
  end if;
  if coalesce(public.member_role(v_bill.business_id), '') not in ('owner', 'manager') then
    raise exception 'Only the owner or a manager can cancel a bill, from their own app' using errcode = '42501';
  end if;
  select * into v_me from public.staff
  where business_id = v_bill.business_id and user_id = auth.uid() and active and role in ('owner', 'manager');
  if not found then
    raise exception 'Only the owner or a manager can cancel a bill, from their own app' using errcode = '42501';
  end if;
  perform public.apply_cancel(p_bill, p_reason, v_me.id);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- decide_approval: an owner or manager decides a pending request from their own login.
--   over_limit    manager (up to their own limit) or owner
--   below_floor   owner only
--   bill_discount manager (up to their own limit) or owner; post_bill demands the owner when
--                 the discount takes a pair below its floor
--   cancel_bill   manager or owner; approving it cancels the bill
-- Anyone who may decide may also reject.
-- ---------------------------------------------------------------------------------------------
create or replace function public.decide_approval(p_request uuid, p_decision text, p_price bigint default null)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_req public.approval_requests%rowtype;
  v_me public.staff%rowtype;
  v_price bigint;
  v_pct numeric;
begin
  select * into v_req from public.approval_requests where id = p_request for update;
  if not found or not public.is_member(v_req.business_id) then
    raise exception 'Request not found';
  end if;
  if coalesce(public.member_role(v_req.business_id), '') not in ('owner', 'manager') then
    raise exception 'Approvals are given from the owner or manager app, not from a counter' using errcode = '42501';
  end if;
  select * into v_me from public.staff
  where business_id = v_req.business_id and user_id = auth.uid() and active and role in ('owner', 'manager');
  if not found then
    raise exception 'Your login is not linked to an active owner or manager' using errcode = '42501';
  end if;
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
    update public.approval_requests
    set status = 'rejected', decided_by = v_me.id, decided_at = now()
    where id = p_request;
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
      v_pct := case when coalesce(v_req.list_price, 0) > 0
                    then (v_req.list_price - v_price) * 100.0 / v_req.list_price else 100 end;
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
  elsif v_req.reason = 'bill_discount' then
    if v_me.role = 'manager' then
      v_pct := case when coalesce(v_req.list_price, 0) > 0 then v_price * 100.0 / v_req.list_price else 100 end;
      if v_pct > v_me.max_discount_percent then
        raise exception 'This discount is above your own limit; the owner must approve it';
      end if;
    end if;
  elsif v_req.reason = 'cancel_bill' then
    perform public.apply_cancel(v_req.bill_id, v_req.note, v_me.id);
  elsif v_me.role <> 'owner' then
    raise exception 'Only the owner can decide this request';
  end if;

  update public.approval_requests
  set status = p_decision, decided_price = v_price, decided_by = v_me.id, decided_at = now()
  where id = p_request;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- close_shift: counts the drawer note by note and stores expected, counted and difference.
-- From the counter that owns the shift (p_staff = who counted, by PIN), or remotely by a signed-in
-- owner or manager.
-- ---------------------------------------------------------------------------------------------
create or replace function public.close_shift(
  p_shift uuid,
  p_staff uuid,
  p_note_counts jsonb,
  p_coins bigint
)
returns table (expected bigint, counted bigint, difference bigint)
language plpgsql security definer set search_path = public
as $$
declare
  v_shift public.shifts%rowtype;
  v_device public.devices%rowtype := public.current_device();
  v_staff public.staff%rowtype;
  v_note record;
  v_counted bigint := coalesce(p_coins, 0);
  v_expected bigint;
begin
  select * into v_shift from public.shifts where id = p_shift for update;
  if not found or not public.is_member(v_shift.business_id) then
    raise exception 'Shift not found';
  end if;
  if v_shift.closed_at is not null then
    raise exception 'This shift is already closed';
  end if;
  if v_device.id is not null then
    if v_shift.device_id <> v_device.id then
      raise exception 'This shift belongs to another counter' using errcode = '42501';
    end if;
    select * into v_staff from public.staff where id = p_staff and business_id = v_shift.business_id and active;
  elsif coalesce(public.member_role(v_shift.business_id), '') in ('owner', 'manager') then
    select * into v_staff from public.staff
    where user_id = auth.uid() and business_id = v_shift.business_id and active and role in ('owner', 'manager');
  end if;
  if v_staff.id is null then
    raise exception 'Only this counter or a signed-in owner or manager can close the shift' using errcode = '42501';
  end if;
  if v_counted < 0 then
    raise exception 'Coins cannot be negative';
  end if;

  for v_note in select key, value from jsonb_each_text(coalesce(p_note_counts, '{}'::jsonb)) loop
    if v_note.key not in ('50000', '20000', '10000', '5000', '2000', '1000') then
      raise exception 'Unknown note %', v_note.key;
    end if;
    if v_note.value !~ '^[0-9]+$' then
      raise exception 'Count for note % must be a whole number', v_note.key;
    end if;
    v_counted := v_counted + v_note.key::bigint * v_note.value::bigint;
  end loop;

  select v_shift.opening_float
       + coalesce((select sum(p.amount) from public.payments p
                   join public.bills b on b.id = p.bill_id
                   where p.shift_id = p_shift and p.mode = 'cash' and b.status <> 'cancelled'), 0)
       + coalesce((select sum(c.amount) from public.cash_movements c where c.shift_id = p_shift and c.kind = 'in'), 0)
       - coalesce((select sum(c.amount) from public.cash_movements c where c.shift_id = p_shift and c.kind = 'out'), 0)
  into v_expected;

  update public.shifts
  set closed_by = v_staff.id, closed_at = now(), note_counts = p_note_counts, coins = p_coins,
      counted = v_counted, expected = v_expected, difference = v_counted - v_expected
  where id = p_shift;

  return query select v_expected, v_counted, v_counted - v_expected;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Who may call what
-- ---------------------------------------------------------------------------------------------
revoke all on function public.apply_cancel(uuid, text, uuid) from public, anon, authenticated;

revoke all on function public.create_business(text, text, text, text, text) from public, anon;
revoke all on function public.set_staff_pin(uuid, text) from public, anon;
revoke all on function public.counter_staff() from public, anon;
revoke all on function public.post_bill(jsonb) from public, anon;
revoke all on function public.cancel_bill(uuid, text) from public, anon;
revoke all on function public.decide_approval(uuid, text, bigint) from public, anon;
revoke all on function public.close_shift(uuid, uuid, jsonb, bigint) from public, anon;

grant execute on function public.create_business(text, text, text, text, text) to authenticated;
grant execute on function public.set_staff_pin(uuid, text) to authenticated;
grant execute on function public.counter_staff() to authenticated;
grant execute on function public.post_bill(jsonb) to authenticated;
grant execute on function public.cancel_bill(uuid, text) to authenticated;
grant execute on function public.decide_approval(uuid, text, bigint) to authenticated;
grant execute on function public.close_shift(uuid, uuid, jsonb, bigint) to authenticated;
