-- Footwear OS: count, lot correction, transfers and reorder on the live screens.
--
--   * stock_papers(), transfer_list(), reorder_data(): what these screens show.
--   * move_transfer(): send, receive or write off with an id from the app, so that pressing again after a
--     lost answer never moves the same pairs twice.
--   * save_reorder(): the reorder rules and the smallest stock per size.
-- save_count(), correct_lot(), request_transfer(), cancel_transfer(), place_vendor_order() and
-- close_vendor_order() already exist and do not change. Offers come with shop_snapshot().
--   * A bill with an offer is accepted when the offer was right in the last 3 days, as with prices: a
--     counter without internet has not heard yet that the owner stopped or changed it.

do $$
begin
  if to_regprocedure('app.offer_discount_of(public.offers, jsonb, date)') is not null then
    raise exception 'This file was already run. There is nothing more to do.';
  end if;
end;
$$;

alter function app.offer_discount(public.offers, jsonb, date) rename to offer_discount_of;

-- The most this offer gave on that day: as it is now, or as it was before a change in the audit log.
create or replace function app.offer_discount(o public.offers, p_pairs jsonb, p_day date)
returns bigint
language sql stable
as $$
  select greatest(app.offer_discount_of(o, p_pairs, p_day), (
    select max(app.offer_discount_of(jsonb_populate_record(null::public.offers, a.old_data), p_pairs, p_day))
    from public.audit_events a
    where a.business_id = o.business_id and a.table_name = 'offers' and a.record_id = o.id::text and a.action = 'update'
      and public.ist_day(a.at) >= p_day - 3));
$$;

-- The last counts and lot corrections. They show costs, so only for the owner's or a manager's own login.
create or replace function public.stock_papers()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
begin
  perform app.senior(v_biz, 'see stock counts');
  return jsonb_build_object(
    'counts', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'at', c.counted_at, 'counted_by', to_jsonb(c.counted_by), 'approved_by', c.approved_by, 'note', c.note,
        'lines', (select coalesce(jsonb_agg(jsonb_build_object('variant_id', l.variant_id, 'expected', l.expected, 'counted', l.counted, 'value', l.value, 'reason', l.reason)), '[]')
          from public.stock_count_lines l where l.count_id = c.id)) order by c.counted_at desc), '[]')
      from (select * from public.stock_counts x where x.business_id = v_biz order by x.counted_at desc limit 20) c),
    'corrections', (select coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'lot_no', p.lot_no, 'at', k.corrected_at, 'staff_id', k.staff_id, 'reason', k.reason,
        'changes', to_jsonb(k.changes)) order by k.corrected_at desc), '[]')
      from public.lot_corrections k join public.purchases p on p.id = k.purchase_id where k.business_id = v_biz));
end;
$$;

-- The app's id of the paper that moved these pairs.
alter table public.transfer_lots add column paper uuid default nullif(current_setting('app.paper', true), '')::uuid;

-- p: {id, transfer_id, step: 'send' | 'receive' | 'write_off', lots: [{batch_id, qty}], carrier, place, shortage, reason}
create or replace function public.move_transfer(p jsonb)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid := (p ->> 'id')::uuid;
  t public.transfers%rowtype := app.transfer((p ->> 'transfer_id')::uuid); -- locked until the end
begin
  if v_id is null then
    raise exception 'The paper has no id';
  end if;
  if exists (select 1 from public.transfer_lots l where l.transfer_id = t.id and l.paper = v_id) then
    return;
  end if;
  perform set_config('app.paper', v_id::text, true);
  case p ->> 'step'
    when 'send' then perform public.send_transfer(t.id, p -> 'lots', p ->> 'carrier');
    when 'receive' then perform public.receive_transfer(t.id, (p ->> 'place')::uuid, p -> 'lots', p ->> 'shortage');
    when 'write_off' then perform public.write_off_transfer(t.id, p ->> 'reason');
    else raise exception 'Unknown step';
  end case;
  perform set_config('app.paper', '', true);
end;
$$;

-- Open transfers and those of the last 90 days. The value of lost pairs is a cost, so not for a counter.
create or replace function public.transfer_list()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  v_senior boolean := coalesce(public.member_role(v_biz) in ('owner', 'manager'), false);
begin
  if v_biz is null then
    raise exception 'Only the shop can see transfers' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'transfers', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'no', t.no, 'from', t.from_location, 'to', t.to_location, 'note', t.note,
        'requested_at', t.requested_at, 'requested_by', t.requested_by, 'carrier', t.carrier,
        'shortage_reason', t.shortage_reason, 'shortage_by', t.shortage_by, 'shortage_at', t.shortage_at,
        'cancel_reason', t.cancel_reason, 'cancelled_by', t.cancelled_by, 'cancelled_at', t.cancelled_at,
        'lines', (select coalesce(jsonb_agg(jsonb_build_object('variant_id', l.variant_id, 'qty', l.qty)), '[]') from public.transfer_lines l where l.transfer_id = t.id),
        'steps', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'step', s.step, 'at', s.at, 'by', s.staff_id, 'place', s.location_id, 'reason', s.reason,
            'lots', s.lots) order by s.at), '[]')
          from (select coalesce(l.paper::text, l.step || l.at) as id, l.step, l.at, l.staff_id, l.location_id, l.reason,
                       jsonb_agg(jsonb_build_object('batch_id', l.batch_id, 'qty', l.qty)) as lots
                from public.transfer_lots l where l.transfer_id = t.id group by 1, 2, 3, 4, 5, 6) s),
        'lost', case when v_senior then (select coalesce(sum(l.amount), 0) from public.vouchers v join public.voucher_lines l on l.voucher_id = v.id
          where v.business_id = v_biz and v.ref_id = t.id and v.kind = 'stock' and l.account = 'stock_loss') end
        ) order by t.no desc), '[]')
      from public.transfers t
      where t.business_id = v_biz
        and (t.requested_at >= now() - interval '90 days'
             or (t.cancelled_at is null and t.dispatched_at is null)
             or exists (select 1 from public.stock_on_the_way w where w.transfer_id = t.id))),
    -- Pairs promised to customers cannot be sent. A pair made for one person may be moved.
    'kept', (select coalesce(jsonb_agg(jsonb_build_object('location_id', k.location_id, 'batch_id', k.batch_id, 'qty', k.qty)), '[]')
      from (select location_id, batch_id, sum(qty) as qty from public.kept_pairs where business_id = v_biz and location_id is not null group by 1, 2) k));
end;
$$;

-- What the buying plan needs from the whole history: a device holds only the bills of the last 45 days.
-- The same rules as salesSpeed() in src/data/reorder.ts: a return is taken off on the day of its sale.
create or replace function public.reorder_data()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
begin
  perform app.senior(v_biz, 'plan buying');
  return jsonb_build_object(
    'rules', (select m.value from public.module_settings m where m.business_id = v_biz and m.module = 'reorder'),
    'minimums', (select coalesce(jsonb_object_agg(m.variant_id, m.pairs), '{}') from public.reorder_minimums m where m.business_id = v_biz),
    'orders', (select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'at', o.placed_at, 'by', o.placed_by, 'vendor', v.name,
        'lines', (select coalesce(jsonb_agg(jsonb_build_object('variant_id', l.variant_id, 'qty', l.qty)), '[]') from public.vendor_order_lines l where l.order_id = o.id))
        order by o.placed_at desc), '[]')
      from public.vendor_orders o join public.parties v on v.id = o.vendor_id where o.business_id = v_biz and o.closed_at is null),
    'sold', (select coalesce(jsonb_agg(to_jsonb(s)), '[]') from (
        select x.variant_id, max(x.billed_at) as last_sold,
               coalesce(sum(x.qty) filter (where x.age < 30 and not x.wholesale), 0) as retail30, coalesce(sum(x.qty) filter (where x.age < 90 and not x.wholesale), 0) as retail90,
               coalesce(sum(x.qty) filter (where x.age < 30), 0) as all30, coalesce(sum(x.qty) filter (where x.age < 90), 0) as all90
        from (select y.variant_id, b.billed_at, coalesce(b.channel = 'wholesale', false) as wholesale, floor(extract(epoch from now() - b.billed_at) / 86400) as age,
                     l.qty - coalesce((select sum(r.qty) from public.sales_return_lines r where r.bill_line_id = l.id), 0) as qty
              from public.bills b join public.bill_lines l on l.bill_id = b.id join public.batches y on y.id = l.batch_id
              where b.business_id = v_biz and b.status <> 'cancelled') x
        group by x.variant_id) s),
    -- Pairs still to send on open wholesale orders.
    'promised', (select coalesce(jsonb_object_agg(q.variant_id, q.qty), '{}') from (
        select n.variant_id, sum(n.qty) as qty from public.sales_orders o cross join lateral app.order_pending(o.id) n
        where o.business_id = v_biz and o.closed_at is null and n.qty > 0 group by 1) q));
end;
$$;

-- p: {business_id, rules: {cover_days, count_wholesale}, minimums: [{variant_id, pairs}]}. Both are optional.
create or replace function public.save_reorder(p jsonb)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_biz uuid := (p ->> 'business_id')::uuid;
  v_me public.staff%rowtype := app.senior(v_biz, 'plan buying');
  v_days integer := (p #>> '{rules,cover_days}')::integer;
begin
  if p -> 'rules' is not null then
    if v_days is null or v_days not between 1 and 365 then
      raise exception 'Days must be 1 to 365';
    end if;
    insert into public.module_settings (business_id, module, value, updated_by)
    values (v_biz, 'reorder', jsonb_build_object('cover_days', v_days, 'count_wholesale', coalesce((p #>> '{rules,count_wholesale}')::boolean, false)), v_me.id)
    on conflict (business_id, module) do update set value = excluded.value, updated_by = excluded.updated_by;
  end if;
  insert into public.reorder_minimums (business_id, variant_id, pairs)
  select v_biz, (x ->> 'variant_id')::uuid, (x ->> 'pairs')::integer from jsonb_array_elements(coalesce(p -> 'minimums', '[]'::jsonb)) x
  on conflict (business_id, variant_id) do update set pairs = excluded.pairs;
end;
$$;

revoke all on function public.stock_papers(), public.transfer_list(), public.move_transfer(jsonb), public.reorder_data(), public.save_reorder(jsonb) from public, anon;
grant execute on function public.stock_papers(), public.transfer_list(), public.move_transfer(jsonb), public.reorder_data(), public.save_reorder(jsonb) to authenticated;
