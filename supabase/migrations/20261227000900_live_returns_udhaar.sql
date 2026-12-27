-- Footwear OS: returns, credit notes and udhaar on the live screens.
--
--   * shop_snapshot() also gives recent returns, open credit notes and what every party owes. The first
--     version stays as app.shop_snapshot_base(); this one adds to its answer.
--   * find_bills(): a bill of another counter, or one older than the snapshot, for a return.
--   * party_statement(): every entry of one party, from the books.
-- post_return() and save_money() already exist and do not change.

do $$
begin
  if to_regprocedure('app.shop_snapshot_base(text)') is not null then
    raise exception 'This file was already run. There is nothing more to do.';
  end if;
end;
$$;

alter function public.shop_snapshot(text) set schema app;
alter function app.shop_snapshot(text) rename to shop_snapshot_base;
revoke all on function app.shop_snapshot_base(text) from public, anon, authenticated;

-- The same shape as a bill in the snapshot.
create or replace function app.bill_json(b public.bills)
returns jsonb
language sql stable
as $$
  select jsonb_build_object('id', b.id, 'bill_no', b.bill_no, 'fy', b.fy, 'billed_at', b.billed_at, 'shift_id', b.shift_id,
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
      from public.payments y where y.bill_id = b.id));
$$;

create or replace function app.return_json(r public.sales_returns)
returns jsonb
language sql stable
as $$
  select jsonb_build_object('id', r.id, 'return_no', r.return_no, 'fy', r.fy, 'at', r.returned_at, 'bill_id', r.bill_id, 'bill_no', b.bill_no,
    'customer_id', b.customer_id, 'customer_mobile', b.customer_mobile, 'created_by', r.created_by, 'shift_id', r.shift_id, 'location_id', r.location_id,
    'taxable', r.taxable, 'tax', r.tax, 'total', r.total, 'reason', r.reason, 'settle', r.settle,
    'lines', (select jsonb_agg(jsonb_build_object('line_no', l.line_no, 'batch_id', x.batch_id, 'qty', x.qty, 'rate', x.gst_rate, 'taxable', x.taxable,
        'tax', x.tax, 'gross', x.gross, 'landed_cost', x.landed_cost, 'damaged', x.damaged) order by l.line_no)
      from public.sales_return_lines x join public.bill_lines l on l.id = x.bill_line_id where x.return_id = r.id))
  from public.bills b where b.id = r.bill_id;
$$;

create or replace function public.shop_snapshot(p_stamp text default null)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v jsonb := app.shop_snapshot_base(p_stamp);
  v_biz uuid := (v #>> '{business,id}')::uuid;
  v_device uuid := (v #>> '{device,id}')::uuid;
  v_since timestamptz := now() - interval '45 days';
begin
  if v_biz is null then
    return v; -- no shop, not allowed, or nothing changed
  end if;
  return v || jsonb_build_object(
    -- Returns on the bills shown, wherever the pairs were taken back, and those taken back here.
    'returns', (select coalesce(jsonb_agg(app.return_json(r) order by r.returned_at desc), '[]') from public.sales_returns r
      where r.business_id = v_biz
        and (r.bill_id in (select (x ->> 'id')::uuid from jsonb_array_elements(v -> 'bills') x)
             or (r.returned_at >= v_since and (v_device is null or r.device_id = v_device)))),
    -- A note may be used at any counter, so all open ones are here.
    'credit_notes', (select coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'no', n.note_no, 'return_id', c.return_id, 'amount', n.amount, 'balance', n.balance,
        'issued_at', c.issued_at, 'expires_at', n.expires_at, 'customer_mobile', n.customer_mobile) order by c.issued_at desc), '[]')
      from public.credit_note_balances n join public.credit_notes c on c.id = n.id
      where n.business_id = v_biz and ((n.balance > 0 and n.expires_at > now()) or c.issued_at >= v_since)),
    -- Positive: they owe us. A counter gets buyers only.
    'accounts', (select coalesce(jsonb_agg(jsonb_build_object('party_id', x.party_id, 'account', x.account, 'amount', x.amount)), '[]')
      from (select l.party_id, l.account, sum(l.amount)::bigint as amount
            from public.book_lines l join public.parties p on p.id = l.party_id
            where l.business_id = v_biz and (v_device is null or p.kind in ('customer', 'retailer'))
            group by 1, 2 having sum(l.amount) <> 0) x),
    -- What buyers owe by age, the same rule as src/domain/ageing.ts: money received clears the oldest first.
    'dues', case when v_device is null then
      (with entries as (
        select l.party_id, l.source_id, min(l.at) as at, sum(l.amount) as net
        from public.book_lines l join public.parties p on p.id = l.party_id
        where l.business_id = v_biz and p.kind in ('customer', 'retailer')
        group by 1, 2
      ), runs as (
        select party_id, floor(extract(epoch from now() - at) / 86400) as days, greatest(net, 0) as debit,
               sum(greatest(net, 0)) over (partition by party_id order by at, source_id) as upto,
               sum(greatest(-net, 0)) over (partition by party_id) as paid
        from entries
      ), open as (
        select party_id, greatest(days, 0) as days, least(debit, upto - paid) as due from runs where debit > 0 and upto > paid
      )
      select coalesce(jsonb_agg(jsonb_build_object('party_id', x.party_id, 'd30', x.d30, 'd60', x.d60, 'd90', x.d90, 'older', x.older, 'oldest_days', x.oldest)), '[]')
      from (select party_id, coalesce(sum(due) filter (where days <= 30), 0) as d30, coalesce(sum(due) filter (where days > 30 and days <= 60), 0) as d60,
                   coalesce(sum(due) filter (where days > 60 and days <= 90), 0) as d90, coalesce(sum(due) filter (where days > 90), 0) as older, max(days) as oldest
            from open group by party_id) x) else '[]' end
  );
end;
$$;

-- The business this login works in: its counter's, or the one of an owner or manager.
create or replace function app.my_shop()
returns uuid
language sql stable
as $$
  select coalesce(
    (select d.business_id from public.current_device() d),
    (select m.business_id from public.business_members m where m.user_id = auth.uid() and m.role in ('owner', 'manager') order by m.created_at, m.business_id limit 1)
  );
$$;

-- p_query: the whole bill number, its last part, or the customer's full mobile number. p_batch: the lot
-- and size of a scanned tag. Cancelled bills are left out, because nothing can come back on them.
create or replace function public.find_bills(p_query text, p_batch uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  v_q text := upper(trim(coalesce(p_query, '')));
  v_ids uuid[];
begin
  if v_biz is null then
    raise exception 'Only the shop can look up bills' using errcode = '42501';
  end if;
  select array_agg(x.id) into v_ids from (
    select b.id from public.bills b
    where b.business_id = v_biz and b.status <> 'cancelled'
      and (b.bill_no = v_q
           or (v_q ~ '^[0-9]{1,8}$' and ltrim(split_part(b.bill_no, '/', 3), '0') = ltrim(v_q, '0'))
           or (v_q ~ '^[6-9][0-9]{9}$' and (b.customer_mobile = v_q
               or b.customer_id in (select p.id from public.parties p where p.business_id = v_biz and p.mobile = v_q)))
           or (p_batch is not null and exists (select 1 from public.bill_lines l where l.bill_id = b.id and l.batch_id = p_batch)))
    order by b.billed_at desc limit 20) x;
  return jsonb_build_object(
    'bills', (select coalesce(jsonb_agg(app.bill_json(b) order by b.billed_at desc), '[]') from public.bills b where b.id = any (v_ids)),
    'returns', (select coalesce(jsonb_agg(app.return_json(r) order by r.returned_at desc), '[]') from public.sales_returns r where r.bill_id = any (v_ids)));
end;
$$;

-- The last 300 entries of one party, oldest first, each with the balance after it. A counter may open
-- buyers only.
create or replace function public.party_statement(p_party uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
begin
  if v_biz is null or not exists (
    select 1 from public.parties p where p.id = p_party and p.business_id = v_biz
      and (p.kind in ('customer', 'retailer') or public.member_role(v_biz) in ('owner', 'manager'))
  ) then
    raise exception 'This account cannot be opened here' using errcode = '42501';
  end if;
  return (
    with entries as (
      select l.source_id, l.kind, min(l.at) as at, sum(l.amount)::bigint as net
      from public.book_lines l where l.business_id = v_biz and l.party_id = p_party
      group by 1, 2 having sum(l.amount) <> 0
    ), runs as (
      select e.*, sum(e.net) over (order by e.at, e.source_id)::bigint as balance from entries e
    ), last as (
      select * from runs order by at desc, source_id desc limit 300
    )
    select coalesce(jsonb_agg(jsonb_build_object('id', x.source_id, 'at', x.at, 'net', x.net, 'balance', x.balance, 'text', coalesce(
        (select 'Bill ' || b.bill_no from public.bills b where b.id = x.source_id),
        (select 'Return ' || r.return_no || ' on bill ' || b.bill_no from public.sales_returns r join public.bills b on b.id = r.bill_id where r.id = x.source_id),
        (select 'Lot ' || p.lot_no || coalesce(', bill ' || p.vendor_bill_no, '') from public.purchases p where p.id = x.source_id),
        (select v.note from public.vouchers v where v.id = x.source_id), x.kind)) order by x.at, x.source_id), '[]')
    from last x);
end;
$$;

revoke all on function public.shop_snapshot(text), public.find_bills(text, uuid), public.party_statement(uuid) from public, anon;
grant execute on function public.shop_snapshot(text), public.find_bills(text, uuid), public.party_statement(uuid) to authenticated;
