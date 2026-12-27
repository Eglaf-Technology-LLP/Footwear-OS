-- Footwear OS: wholesale, wedding orders and karigar on the live shop. These functions only read; the
-- work itself is done by the functions of files 000500 and 000600.

-- Who is asking, or a refusal.
create or replace function app.need_shop(p_senior boolean)
returns uuid
language plpgsql stable
as $$
declare
  v uuid := app.my_shop();
begin
  if v is null or (p_senior and coalesce(public.member_role(v), '') not in ('owner', 'manager')) then
    raise exception 'This cannot be opened here' using errcode = '42501';
  end if;
  return v;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- For every screen that sells: pairs promised to wedding orders. A counter also gets the cash of
-- invoices made in the office through its drawer, because those bills are not in its own list.
-- ---------------------------------------------------------------------------------------------
create or replace function public.live_kept()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.need_shop(false);
  v_device uuid := (select d.id from public.current_device() d);
begin
  return jsonb_build_object(
    'pairs', (select coalesce(jsonb_agg(jsonb_build_object('location_id', k.location_id, 'batch_id', k.batch_id, 'qty', k.qty, 'order_id', k.order_id,
        'made', k.source = 'made')), '[]')
      from public.kept_pairs k where k.business_id = v_biz and k.source in ('wedding', 'made')),
    'cash', case when v_device is null then '[]'::jsonb else
      (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'shift_id', b.shift_id, 'amount', x.amount, 'text', 'Bill ' || b.bill_no || ' made in the office',
          'staff_id', b.created_by, 'at', b.billed_at) order by b.billed_at desc), '[]')
        from public.bills b
        join public.shifts s on s.id = b.shift_id and s.device_id = v_device and (s.closed_at is null or s.opened_at >= now() - interval '45 days')
        cross join lateral (select sum(p.amount) as amount from public.payments p where p.bill_id = b.id and p.mode = 'cash') x
        where b.business_id = v_biz and b.device_id <> v_device and b.status <> 'cancelled' and x.amount > 0) end);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Wedding orders: open ones, those of the last year, and any with advance left. Photos are large, so
-- order_photos() gives them for one order.
-- ---------------------------------------------------------------------------------------------
create or replace function public.live_orders()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.need_shop(false);
begin
  return jsonb_build_object(
    'orders', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', o.id, 'no', o.no, 'at', o.booked_at, 'booked_by', o.booked_by, 'customer_id', o.customer_id, 'occasion', o.occasion, 'function_on', o.function_on,
        'ready_by', o.ready_by, 'note', o.note, 'cancelled_at', o.cancelled_at, 'cancelled_by', o.cancelled_by, 'cancel_reason', o.cancel_reason,
        'refunded', o.refunded, 'kept', o.kept, 'stage', app.order_stage(o), 'advance_left', m.held, 'advance_taken', m.taken, 'advance_out', m.given,
        'approval', (select jsonb_build_object('request_id', a.id, 'by', a.decided_by, 'off', a.decided_price, 'owner', s.role = 'owner')
          from public.approval_requests a join public.staff s on s.id = a.decided_by where a.id = o.approval_id and a.status in ('approved', 'countered')),
        'bill', (select jsonb_build_object('id', b.id, 'no', b.bill_no, 'total', b.total, 'at', b.billed_at)
          from public.bills b where b.custom_order_id = o.id and b.status <> 'cancelled'),
        'job', (select jsonb_build_object('id', j.id, 'no', j.no, 'karigar_id', j.karigar_id, 'due_on', j.due_on)
          from public.karigar_jobs j where j.custom_order_id = o.id and j.closed_at is null order by j.no desc limit 1),
        'items', (select jsonb_agg(jsonb_build_object('id', i.id, 'person', i.person, 'size', i.size, 'foot_mm', i.foot_mm, 'design_id', i.design_id, 'colour', i.colour,
            'details', i.details, 'has_photo', i.photo is not null, 'list_price', i.list_price, 'price', i.price, 'floor_price', i.floor_price, 'batch_id', i.batch_id,
            'held_at', i.held_at) order by i.item_no) from public.custom_order_items i where i.order_id = o.id),
        'events', (select coalesce(jsonb_agg(jsonb_build_object('at', e.at, 'by', e.staff_id, 'text', e.note) order by e.id desc), '[]')
          from public.custom_order_events e where e.order_id = o.id)) order by o.no desc), '[]')
      from public.custom_orders o
      cross join lateral (select app.order_advance(o.id) as held, coalesce(sum(-l.amount) filter (where l.amount < 0), 0)::bigint as taken,
          coalesce(sum(l.amount) filter (where l.amount > 0), 0)::bigint as given
        from public.vouchers v join public.voucher_lines l on l.voucher_id = v.id
        where v.business_id = v_biz and v.ref_id = o.id and l.account = 'customer_advance') m
      where o.business_id = v_biz and (o.booked_at >= now() - interval '1 year' or m.held <> 0
        or (o.cancelled_at is null and not exists (select 1 from public.bills b where b.custom_order_id = o.id and b.status <> 'cancelled')))),
    -- What each person of the family wore last time.
    'sizes', (select coalesce(jsonb_object_agg(p.id, p.sizes), '{}') from public.parties p
      where p.business_id = v_biz and p.kind = 'customer' and p.sizes <> '{}'::jsonb and p.erased_at is null));
end;
$$;

create or replace function public.order_photos(p_order uuid)
returns jsonb
language sql stable security definer set search_path = public
as $$
  select coalesce(jsonb_object_agg(i.id, i.photo), '{}') from public.custom_order_items i
  where i.order_id = p_order and i.photo is not null and i.business_id = app.my_shop();
$$;

-- ---------------------------------------------------------------------------------------------
-- Wholesale: open orders and those that moved in the last year. bills: only invoices older than the
-- 45 days every device already has.
-- ---------------------------------------------------------------------------------------------
create or replace function public.live_wholesale()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.need_shop(true);
  v_year timestamptz := now() - interval '1 year';
  v_orders uuid[];
begin
  select coalesce(array_agg(o.id), '{}') into v_orders from public.sales_orders o
  where o.business_id = v_biz and (o.ordered_at >= v_year or exists (select 1 from public.dispatches d where d.order_id = o.id and d.dispatched_at >= v_year)
    or (o.closed_at is null and exists (select 1 from app.order_pending(o.id) x where x.qty > 0)));
  return jsonb_build_object(
    'rates', (select coalesce(jsonb_agg(jsonb_build_object('design_id', r.design_id, 'list', r.list, 'rate', r.rate, 'by_owner', r.by_owner, 'by', r.set_by,
        'at', r.set_at)), '[]') from public.price_list_rates r where r.business_id = v_biz),
    'orders', (select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'no', o.no, 'party_id', o.party_id, 'at', o.ordered_at, 'by', o.created_by, 'due_on', o.due_on,
        'note', o.note, 'broker_id', o.broker_id, 'broker_bps', o.broker_bps, 'closed_at', o.closed_at, 'closed_by', o.closed_by, 'close_reason', o.close_reason,
        'lines', (select coalesce(jsonb_agg(jsonb_build_object('variant_id', l.variant_id, 'qty', l.qty, 'rate', l.rate, 'list_rate', l.list_rate,
            'owner_rate', l.owner_rate)), '[]') from public.sales_order_lines l where l.order_id = o.id)) order by o.no desc), '[]')
      from public.sales_orders o where o.id = any (v_orders)),
    'dispatches', (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'order_id', d.order_id, 'bill_id', d.bill_id, 'at', d.dispatched_at, 'by', d.staff_id,
        'location_id', d.location_id, 'transporter_id', d.transporter_id, 'lr_no', d.lr_no, 'vehicle_no', d.vehicle_no, 'eway_no', d.eway_no, 'freight', d.freight,
        'freight_by', d.freight_by,
        'commission', (select coalesce(sum(l.amount), 0) from public.vouchers v join public.voucher_lines l on l.voucher_id = v.id
          where v.business_id = v_biz and v.ref_id = d.id and l.account = 'commission'),
        'sent', case when b.status = 'cancelled' then '{}'::jsonb else (select coalesce(jsonb_object_agg(x.variant_id, x.qty), '{}')
          from (select y.variant_id, sum(l.qty) as qty from public.bill_lines l join public.batches y on y.id = l.batch_id where l.bill_id = b.id group by 1) x) end,
        'cartons', (select coalesce(jsonb_agg(jsonb_build_object('no', c.carton_no, 'variant_id', c.variant_id, 'qty', c.qty) order by c.carton_no), '[]')
          from public.dispatch_cartons c where c.dispatch_id = d.id)) order by d.dispatched_at desc), '[]')
      from public.dispatches d join public.bills b on b.id = d.bill_id where d.order_id = any (v_orders)),
    'bills', (select coalesce(jsonb_agg(app.bill_json(b) order by b.billed_at desc), '[]')
      from public.dispatches d join public.bills b on b.id = d.bill_id
      where d.order_id = any (v_orders) and b.billed_at < now() - interval '45 days'));
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Karigar: material, open jobs, and all others of the last two years.
-- ---------------------------------------------------------------------------------------------
create or replace function public.live_karigar()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.need_shop(true);
  v_jobs uuid[];
begin
  select coalesce(array_agg(j.id), '{}') into v_jobs from public.karigar_jobs j
  where j.business_id = v_biz and (j.closed_at is null or j.given_at >= now() - interval '2 years');
  return jsonb_build_object(
    'materials', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name, 'unit', m.unit) order by m.created_at, m.name), '[]')
      from public.materials m where m.business_id = v_biz),
    -- One row for each material, job and kind: the screens only add them up.
    'moves', (select coalesce(jsonb_agg(jsonb_build_object('material_id', x.material_id, 'job_id', x.job_id, 'kind', x.kind, 'qty', x.qty, 'value', x.value)), '[]')
      from (select m.material_id, m.job_id, m.kind, sum(m.qty)::bigint as qty, sum(m.value)::bigint as value from public.material_moves m
            where m.business_id = v_biz and (m.job_id is null or m.job_id = any (v_jobs)) group by 1, 2, 3) x),
    'jobs', (select coalesce(jsonb_agg(jsonb_build_object('id', j.id, 'no', j.no, 'at', j.given_at, 'by', j.created_by, 'karigar_id', j.karigar_id, 'due_on', j.due_on,
        'note', j.note, 'order_id', j.custom_order_id, 'order_no', (select o.no from public.custom_orders o where o.id = j.custom_order_id),
        'closed_at', j.closed_at, 'closed_by', j.closed_by, 'close_reason', j.close_reason,
        'lines', (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'design_id', l.design_id, 'colour', l.colour, 'size', l.size, 'qty', l.qty, 'rate', l.rate,
            'list_price', l.list_price, 'mrp', l.mrp, 'floor_price', l.floor_price)), '[]') from public.karigar_job_lines l where l.job_id = j.id)) order by j.no desc), '[]')
      from public.karigar_jobs j where j.id = any (v_jobs)),
    'receipts', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'job_id', r.job_id, 'at', r.received_at, 'by', r.staff_id, 'wages', r.wages,
        'purchase_id', r.purchase_id, 'lot_no', (select p.lot_no from public.purchases p where p.id = r.purchase_id), 'voucher_id', r.voucher_id,
        'reject_reason', r.reject_reason,
        'lines', (select coalesce(jsonb_agg(jsonb_build_object('line_id', l.job_line_id, 'good', l.good, 'rejected', l.rejected)), '[]')
          from public.karigar_receipt_lines l where l.receipt_id = r.id)) order by r.received_at desc), '[]')
      from public.karigar_receipts r where r.job_id = any (v_jobs)));
end;
$$;

-- As before, and now the wedding order a request is about.
create or replace function public.recent_approvals()
returns jsonb
language sql stable security definer set search_path = public
as $$
  select coalesce(jsonb_agg(x.r order by x.created_at desc), '[]') from (
    select a.created_at, jsonb_build_object('id', a.id, 'requested_by', a.requested_by, 'approver_role', a.approver_role, 'reason', a.reason,
      'batch_id', a.batch_id, 'bill_id', a.bill_id, 'qty', a.qty, 'list_price', a.list_price, 'floor_price', a.floor_price, 'asked_price', a.asked_price,
      'note', a.note, 'decided_price', a.decided_price, 'decided_by', a.decided_by, 'decided_at', a.decided_at, 'created_at', a.created_at,
      'custom_order_id', a.custom_order_id, 'order_no', (select o.no from public.custom_orders o where o.id = a.custom_order_id),
      'status', case when a.status = 'pending' and a.expires_at < now() then 'expired' else a.status end,
      'seconds_left', greatest(0, extract(epoch from a.expires_at - now()))::integer) as r
    from public.approval_requests a
    where a.created_at > now() - interval '1 day'
      and (public.member_role(a.business_id) in ('owner', 'manager') or a.device_id = (select d.id from public.current_device() d))
    order by a.created_at desc limit 100
  ) x;
$$;

revoke all on function public.live_kept(), public.live_orders(), public.order_photos(uuid), public.live_wholesale(), public.live_karigar(),
  public.recent_approvals() from public, anon;
grant execute on function public.live_kept(), public.live_orders(), public.order_photos(uuid), public.live_wholesale(), public.live_karigar(),
  public.recent_approvals() to authenticated;
