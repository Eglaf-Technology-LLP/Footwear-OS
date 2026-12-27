-- Footwear OS: what the app needs to run on the live database.
--
--   * shop_snapshot(): everything a screen shows, in one call and from one moment. The app keeps the
--     last answer on the device, so the counter opens and bills with no internet.
--   * recent_approvals(): the small question asked every few seconds.
--   * post_bill() accepts a list price that was right until a few days ago: a counter that was offline,
--     or has not heard of a new price yet, already sold and printed the bill.
--   * A counter signs in without an e-mail (an anonymous login the owner links to it). Such a login
--     can do nothing until it is linked, and it cannot start a business of its own.

create or replace function public.refuse_anonymous_owner()
returns trigger
language plpgsql
as $$
begin
  if coalesce((nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'is_anonymous')::boolean, false) then
    raise exception 'Sign in with your own e-mail to start a shop' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger businesses_real_login before insert on public.businesses
  for each row execute function public.refuse_anonymous_owner();

-- A counter that is turned off, or whose place another browser took, loses its login's access at once:
-- being a member is enough to read the shop.
create or replace function public.drop_old_device_login()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if old.auth_user_id is not null and (new.auth_user_id is distinct from old.auth_user_id or not new.approved) then
    delete from public.business_members where business_id = old.business_id and user_id = old.auth_user_id and role = 'device';
  end if;
  return new;
end;
$$;

create trigger devices_drop_old_login after update on public.devices
  for each row execute function public.drop_old_device_login();

-- ---------------------------------------------------------------------------------------------
-- Prices of a counter that was offline
-- ---------------------------------------------------------------------------------------------

-- True when p_price was the selling price of this pair at some time in the 3 days before the bill.
-- Every price change is in audit_events, which nobody can edit.
create or replace function app.had_list_price(p_business uuid, p_variant uuid, p_batch_mrp bigint, p_price bigint, p_at timestamptz)
returns boolean
language sql stable
as $$
  select exists (
    select 1 from public.audit_events a
    where a.business_id = p_business and a.at >= p_at - interval '3 days'
      and a.table_name = 'variants' and a.record_id = p_variant::text and a.action = 'update'
      and least((a.old_data ->> 'list_price')::bigint, p_batch_mrp) = p_price
  );
$$;

-- Only the line that reads the list price changes, so the rest of post_bill() stays in one place.
do $patch$
declare
  v_old constant text := 'v_list := least(v_variant.list_price, v_batch.mrp);';
  v_new constant text := v_old || '
    -- The price may have changed after the counter last heard from the server.
    if (v_line ->> ''list_price'')::bigint is distinct from v_list
       and app.had_list_price(v_business, v_variant.id, v_batch.mrp, (v_line ->> ''list_price'')::bigint, v_billed_at) then
      v_list := (v_line ->> ''list_price'')::bigint;
    end if;';
  v_body text := pg_get_functiondef('public.post_bill(jsonb)'::regprocedure);
begin
  if position('app.had_list_price' in v_body) > 0 then
    return;
  end if;
  if (length(v_body) - length(replace(v_body, v_old, ''))) <> length(v_old) then
    raise exception 'post_bill() is not the version this migration expects';
  end if;
  execute replace(v_body, v_old, v_new);
end;
$patch$;

-- ---------------------------------------------------------------------------------------------
-- shop_snapshot
-- ---------------------------------------------------------------------------------------------

-- Changes whenever anything in the snapshot does. Tables with an audit trail are covered by it; a
-- transaction that finishes late has an earlier number, so today's rows are counted too.
create or replace function app.shop_stamp(p_business uuid)
returns text
language sql stable
as $$
  select md5(concat_ws('|',
    (select max(a.id) from public.audit_events a where a.business_id = p_business and a.at >= now() - interval '2 days' and a.table_name <> 'approval_requests'),
    (select count(*) from public.audit_events a where a.business_id = p_business and a.at >= public.ist_day(now())::timestamp at time zone 'Asia/Kolkata' and a.table_name <> 'approval_requests'),
    (select max(m.id) from public.stock_movements m where m.business_id = p_business),
    (select sum(hashtext(d.ctid::text || d.xmin::text)) from public.designs d where d.business_id = p_business),
    (select sum(hashtext(o.ctid::text || o.xmin::text)) from public.offers o where o.business_id = p_business),
    (select sum(hashtext(l.ctid::text || l.xmin::text)) from public.locations l where l.business_id = p_business),
    (select sum(hashtext(f.ctid::text || f.xmin::text)) from public.firms f where f.business_id = p_business),
    (select count(*) from public.purchases p where p.business_id = p_business)
  ));
$$;

-- p_stamp: the stamp of the answer the app already has. When nothing changed only {stamp, same} comes back.
-- A login that belongs to no shop gets {role: null}. A counter gets its own bills and shifts only.
create or replace function public.shop_snapshot(p_stamp text default null)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_member public.business_members%rowtype;
  v_biz uuid;
  v_device public.devices%rowtype := public.current_device();
  v_stamp text;
  v_since timestamptz := now() - interval '45 days';
  v_shifts uuid[];
begin
  if v_uid is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  select * into v_member from public.business_members where user_id = v_uid order by created_at, business_id limit 1;
  if not found then
    return jsonb_build_object('role', null);
  end if;
  v_biz := v_member.business_id;
  if v_member.role not in ('owner', 'manager', 'device') or (v_member.role = 'device' and v_device.id is null) then
    return jsonb_build_object('role', v_member.role, 'blocked', true);
  end if;

  v_stamp := app.shop_stamp(v_biz);
  if v_stamp = p_stamp then
    return jsonb_build_object('role', v_member.role, 'stamp', v_stamp, 'same', true);
  end if;

  select coalesce(array_agg(s.id), '{}') into v_shifts from public.shifts s
  where s.business_id = v_biz and (v_device.id is null or s.device_id = v_device.id) and (s.closed_at is null or s.opened_at >= v_since);

  return jsonb_build_object(
    'role', v_member.role,
    'stamp', v_stamp,
    'me', (select s.id from public.staff s where s.business_id = v_biz and s.user_id = v_uid),
    'business', (select jsonb_build_object('id', b.id, 'name', b.name, 'settings', b.settings) from public.businesses b where b.id = v_biz),
    'device', case when v_device.id is not null then
      jsonb_build_object('id', v_device.id, 'name', v_device.name, 'location_id', v_device.location_id, 'series_prefix', v_device.series_prefix) end,
    'devices', (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'location_id', d.location_id, 'series_prefix', d.series_prefix,
        'approved', d.approved, 'linked', d.auth_user_id is not null) order by d.series_prefix), '[]') from public.devices d where d.business_id = v_biz),
    'firms', (select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'legal_name', f.legal_name, 'gstin', f.gstin, 'state_code', f.state_code,
        'is_composition', f.is_composition, 'address', f.address) order by f.created_at), '[]') from public.firms f where f.business_id = v_biz),
    'locations', (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'firm_id', l.firm_id, 'name', l.name, 'kind', l.kind, 'code', l.code,
        'address', l.address) order by l.created_at), '[]') from public.locations l where l.business_id = v_biz),
    -- PIN hashes go only to an approved counter, which checks PINs with no internet.
    'staff', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'mobile', s.mobile, 'role', s.role, 'limit', s.max_discount_percent,
        'active', s.active, 'has_pin', s.has_pin, 'has_login', s.user_id is not null)
        || case when v_device.id is not null and s.active then jsonb_build_object('pin_salt', s.pin_salt, 'pin_hash', s.pin_hash) else '{}' end
        order by s.created_at, s.id), '[]') from public.staff s where s.business_id = v_biz),
    -- Photos are large, so only their fingerprint comes here; design_photos() gives the photos.
    'designs', (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'design_no', d.design_no, 'name', d.name, 'category', d.category,
        'occasion', d.occasion, 'style', d.style, 'colour_hex', d.colour_hex, 'accent_hex', d.accent_hex, 'tax_class', d.tax_class, 'hsn', d.hsn,
        'search_terms', d.search_terms, 'photo_key', case when cardinality(d.photos) > 0 then md5(d.photos::text) end)
        order by d.created_at desc, d.id), '[]') from public.designs d where d.business_id = v_biz and d.active),
    'variants', (select coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'design_id', v.design_id, 'variant_no', v.variant_no, 'size', v.size,
        'colour', v.colour, 'list_price', v.list_price, 'mrp', v.mrp) order by v.variant_no), '[]') from public.variants v where v.business_id = v_biz and v.active),
    'batches', (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'variant_id', b.variant_id, 'lot_no', b.lot_no, 'received_at', b.received_at,
        'landed_cost', b.landed_cost, 'mrp', b.mrp, 'floor_price', b.floor_price, 'qty_received', b.qty_received, 'vendor', coalesce(v.name, 'Opening stock'))
        order by b.lot_no, b.id), '[]')
      from public.batches b join public.purchases p on p.id = b.purchase_id left join public.parties v on v.id = p.vendor_id where b.business_id = v_biz),
    'stock', (select coalesce(jsonb_agg(jsonb_build_object('location_id', x.location_id, 'batch_id', x.batch_id, 'qty', x.qty)), '[]')
      from (select m.location_id, m.batch_id, sum(m.qty) as qty from public.stock_movements m where m.business_id = v_biz group by 1, 2 having sum(m.qty) <> 0) x),
    'purchases', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'lot_no', p.lot_no, 'kind', p.kind, 'vendor_id', p.vendor_id, 'vendor_bill_no', p.vendor_bill_no,
        'bill_date', p.bill_date, 'freight', p.freight, 'packing', p.packing, 'other_charges', p.other_charges, 'gst', p.gst, 'settled', p.settled,
        'created_by', p.created_by, 'created_at', p.created_at) order by p.lot_no desc), '[]')
      from public.purchases p where p.business_id = v_biz and p.kind in ('purchase', 'opening')),
    'parties', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'kind', p.kind, 'name', p.name, 'mobile', p.mobile, 'gstin', p.gstin, 'address', p.address,
        'state_code', p.state_code, 'credit_limit', p.credit_limit, 'credit_days', p.credit_days, 'price_list', p.price_list, 'broker_id', p.broker_id,
        'marketing_consent', p.marketing_consent, 'consent_at', p.consent_at, 'created_at', p.created_at) order by p.created_at, p.id), '[]')
      from public.parties p where p.business_id = v_biz and p.erased_at is null),
    'offers', (select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name, 'kind', o.kind, 'percent', o.percent, 'amount', o.amount, 'buy', o.buy,
        'get', o.get, 'categories', to_jsonb(o.categories), 'min_bill', o.min_bill, 'starts_on', o.starts_on, 'ends_on', o.ends_on, 'active', o.active,
        'below_floor', o.below_floor, 'created_by', o.created_by)), '[]') from public.offers o where o.business_id = v_biz),
    'shifts', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'device_id', s.device_id, 'opened_by', s.opened_by, 'opened_at', s.opened_at,
        'opening_float', s.opening_float, 'closed_by', s.closed_by, 'closed_at', s.closed_at, 'note_counts', s.note_counts, 'coins', s.coins,
        'expected', s.expected, 'counted', s.counted, 'difference', s.difference) order by s.opened_at desc), '[]') from public.shifts s where s.id = any (v_shifts)),
    'cash', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'shift_id', c.shift_id, 'kind', c.kind, 'amount', c.amount, 'reason', c.reason,
        'staff_id', c.staff_id, 'at', c.created_at) order by c.created_at desc), '[]') from public.cash_movements c where c.shift_id = any (v_shifts)),
    'bills', (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'bill_no', b.bill_no, 'fy', b.fy, 'billed_at', b.billed_at, 'shift_id', b.shift_id,
        'location_id', b.location_id, 'created_by', b.created_by, 'customer_id', b.customer_id, 'customer_mobile', b.customer_mobile, 'channel', b.channel,
        'offer_id', b.offer_id, 'doc_type', b.doc_type, 'price_mode', b.price_mode, 'inter_state', b.inter_state, 'list_total', b.list_total,
        'line_discount', b.line_discount, 'bill_discount', b.bill_discount, 'taxable', b.taxable, 'tax', b.tax, 'cgst', b.cgst, 'sgst', b.sgst, 'igst', b.igst,
        'round_off', b.round_off, 'total', b.total, 'approval_id', b.approval_id, 'status', b.status, 'cancel_reason', b.cancel_reason,
        'cancelled_by', b.cancelled_by, 'cancelled_at', b.cancelled_at,
        'lines', (select jsonb_agg(jsonb_build_object('batch_id', l.batch_id, 'qty', l.qty, 'mrp', l.mrp, 'list_price', l.list_price, 'unit_price', l.unit_price,
            'share', l.bill_discount_share, 'rate', l.gst_rate, 'taxable', l.taxable, 'tax', l.tax, 'gross', l.gross, 'landed_cost', l.landed_cost,
            'salesperson_id', l.salesperson_id, 'approval_id', l.approval_id,
            'approved_by', (select a.decided_by from public.approval_requests a where a.id = l.approval_id)) order by l.line_no)
          from public.bill_lines l where l.bill_id = b.id),
        'payments', (select coalesce(jsonb_agg(jsonb_build_object('mode', y.mode, 'amount', y.amount, 'reference', y.reference) order by y.created_at, y.id), '[]')
          from public.payments y where y.bill_id = b.id)) order by b.billed_at desc), '[]')
      from public.bills b where b.business_id = v_biz and (v_device.id is null or b.device_id = v_device.id) and (b.billed_at >= v_since or b.shift_id = any (v_shifts))),
    -- The last number of this counter's series in each year, so numbering goes on after a new set-up.
    'bill_seq', case when v_device.id is not null then
      (select coalesce(jsonb_object_agg(x.fy, x.n), '{}') from (select b.fy, max(split_part(b.bill_no, '/', 3)::integer) as n
        from public.bills b where b.device_id = v_device.id and split_part(b.bill_no, '/', 1) = v_device.series_prefix group by b.fy) x) else '{}' end
  );
end;
$$;

create or replace function public.design_photos(p_designs uuid[])
returns jsonb
language sql stable security definer set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'photo_key', md5(d.photos::text), 'photos', to_jsonb(d.photos))), '[]')
  from public.designs d
  where d.id = any (p_designs[1:50]) and cardinality(d.photos) > 0
    and (public.member_role(d.business_id) in ('owner', 'manager') or d.business_id = (select v.business_id from public.current_device() v));
$$;

-- Requests of the last day: a counter sees its own. seconds_left is counted here, because the clock of
-- the device may be wrong.
create or replace function public.recent_approvals()
returns jsonb
language sql stable security definer set search_path = public
as $$
  select coalesce(jsonb_agg(x.r order by x.created_at desc), '[]') from (
    select a.created_at, jsonb_build_object('id', a.id, 'requested_by', a.requested_by, 'approver_role', a.approver_role, 'reason', a.reason,
      'batch_id', a.batch_id, 'bill_id', a.bill_id, 'qty', a.qty, 'list_price', a.list_price, 'floor_price', a.floor_price, 'asked_price', a.asked_price,
      'note', a.note, 'decided_price', a.decided_price, 'decided_by', a.decided_by, 'decided_at', a.decided_at, 'created_at', a.created_at,
      'status', case when a.status = 'pending' and a.expires_at < now() then 'expired' else a.status end,
      'seconds_left', greatest(0, extract(epoch from a.expires_at - now()))::integer) as r
    from public.approval_requests a
    where a.created_at > now() - interval '1 day'
      and (public.member_role(a.business_id) in ('owner', 'manager') or a.device_id = (select d.id from public.current_device() d))
    order by a.created_at desc limit 100
  ) x;
$$;

revoke all on function public.refuse_anonymous_owner(), public.drop_old_device_login() from public, anon, authenticated;
revoke all on function public.shop_snapshot(text), public.design_photos(uuid[]), public.recent_approvals() from public, anon;
grant execute on function public.shop_snapshot(text), public.design_photos(uuid[]), public.recent_approvals() to authenticated;
