-- Footwear OS: questions of the report centre that a device cannot answer from its 45 days of papers.
--
--   * report_days(from, until, zone): sales of each day and store, for comparing months and years.
--   * report_stock(): each lot in each store since the start: sold, came back, sent back to the vendor, left, last sold.
--   * report_buyers(): first and last visit of every buyer, and what they bought in all.
--   * report_people(from, until): approvals asked, and shifts closed with their cash difference.
--   * report_dues(): what every buyer owes, by age.
--   * report_money(from, until, zone): cash and bank money of customers, day by day.
-- They only read. Only the owner or a manager may ask, from their own login, and a manager gets no cost.
-- Periods are [from, until). zone is the time zone of the device, so a day is the same day everywhere.

do $$
begin
  if to_regprocedure('public.report_stock()') is not null then
    raise exception 'This file was already run. There is nothing more to do.';
  end if;
end;
$$;

-- The same figures as saleFacts() and groupFacts() in src/data/reports.ts: a return is a minus on the day it
-- came back, a cancelled bill does not count, and discount is not given back by a return.
create function public.report_days(p_from timestamptz, p_until timestamptz, p_zone text default 'Asia/Kolkata')
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
begin
  perform app.senior(v_biz, 'see the reports');
  perform app.check_period(p_from, p_until);
  return jsonb_build_object('stamp', app.shop_stamp(v_biz), 'rows', (
    with f as (
      select (b.billed_at at time zone p_zone)::date as day, b.location_id, b.id as bill_id, l.qty, 0 as back, l.gross, l.taxable, l.tax,
             greatest(0, l.list_price - l.unit_price) * l.qty + l.bill_discount_share as discount
      from public.bills b join public.bill_lines l on l.bill_id = b.id
      where b.business_id = v_biz and b.status <> 'cancelled' and b.billed_at >= p_from and b.billed_at < p_until
      union all
      select (r.returned_at at time zone p_zone)::date, r.location_id, null, -l.qty, l.qty, -l.gross, -l.taxable, -l.tax, 0
      from public.sales_returns r join public.sales_return_lines l on l.return_id = r.id
      where r.business_id = v_biz and r.returned_at >= p_from and r.returned_at < p_until
    )
    select coalesce(jsonb_agg(to_jsonb(x) order by x.day, x.location_id), '[]')
    from (select f.day, f.location_id, count(distinct f.bill_id) as bills, sum(f.qty)::bigint as pairs, sum(f.back)::bigint as returned,
                 sum(f.gross)::bigint as sales, sum(f.taxable)::bigint as taxable, sum(f.tax)::bigint as tax, sum(f.discount)::bigint as discount
          from f group by 1, 2) x));
end;
$$;

-- cost is what the pairs sold cost us, less pairs that came back good: only for the owner. days: for every
-- pair sold, the days since it came in, added up. sold is before returns.
create function public.report_stock()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  v_me public.staff%rowtype := app.senior(v_biz, 'see the reports');
begin
  return jsonb_build_object('stamp', app.shop_stamp(v_biz), 'rows', (
    with f as (
      select m.location_id, m.batch_id, m.qty as left_now,
             case when m.reason = 'purchase_return' then -m.qty else 0 end as to_vendor,
             0 as sold, 0 as back, 0::bigint as taxable, 0::bigint as cost, 0::numeric as days, null::timestamptz as last_sold
      from public.stock_movements m where m.business_id = v_biz
      union all
      select b.location_id, l.batch_id, 0, 0, l.qty, 0, l.taxable, l.landed_cost * l.qty,
             l.qty * greatest(0, floor(extract(epoch from b.billed_at - t.received_at) / 86400)), b.billed_at
      from public.bills b join public.bill_lines l on l.bill_id = b.id join public.batches t on t.id = l.batch_id
      where b.business_id = v_biz and b.status <> 'cancelled'
      union all
      select r.location_id, l.batch_id, 0, 0, 0, l.qty, -l.taxable, case when l.damaged then 0 else -l.landed_cost * l.qty end, 0, null
      from public.sales_returns r join public.sales_return_lines l on l.return_id = r.id
      where r.business_id = v_biz
    )
    select coalesce(jsonb_agg(case when v_me.role = 'owner' then to_jsonb(x) else to_jsonb(x) - 'cost' end), '[]')
    from (select f.location_id, f.batch_id, sum(f.to_vendor)::bigint as to_vendor, sum(f.sold)::bigint as sold,
                 sum(f.back)::bigint as back, sum(f.left_now)::bigint as left, sum(f.taxable)::bigint as taxable, sum(f.cost)::bigint as cost,
                 sum(f.days)::bigint as days, max(f.last_sold) as last_sold
          from f group by 1, 2) x));
end;
$$;

-- key: the id of the party, or the mobile number when the bill has only that. The bills of a customer who
-- was deleted on request belong to nobody. seen is the last bill or return, as in app.customer_facts().
create function public.report_buyers()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
begin
  perform app.senior(v_biz, 'see the reports');
  return jsonb_build_object('stamp', app.shop_stamp(v_biz), 'rows', (
    with gone as (
      select unnest(d.bill_ids) as bill_id from public.customer_deletions d where d.business_id = v_biz
    ), b as (
      select coalesce(b.customer_id::text, p.id::text, b.customer_mobile) as key, b.id, b.billed_at, b.total
      from public.bills b
      left join public.parties c on c.id = b.customer_id
      left join public.parties p on p.business_id = v_biz and p.kind = 'customer' and p.erased_at is null and p.mobile = b.customer_mobile
      where b.business_id = v_biz and b.status <> 'cancelled' and c.erased_at is null
        and (b.customer_id is not null or (b.customer_mobile is not null and not exists (select 1 from gone g where g.bill_id = b.id)))
    ), r as (
      select b.key, sum(r.total) as total, max(r.returned_at) as at from b join public.sales_returns r on r.bill_id = b.id group by 1
    )
    select coalesce(jsonb_agg(to_jsonb(x)), '[]')
    from (select b.key, min(b.billed_at) as first, greatest(max(b.billed_at), max(r.at)) as seen, count(*) as bills,
                 (sum(b.total) - coalesce(max(r.total), 0))::bigint as spent
          from b left join r on r.key = b.key group by 1) x));
end;
$$;

create function public.report_people(p_from timestamptz, p_until timestamptz)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
begin
  perform app.senior(v_biz, 'see the reports');
  perform app.check_period(p_from, p_until);
  return jsonb_build_object(
    'stamp', app.shop_stamp(v_biz),
    'approvals', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'at', a.created_at, 'location_id', a.location_id, 'asked_by', a.requested_by,
        'reason', a.reason, 'batch_id', a.batch_id, 'qty', a.qty, 'list', a.list_price, 'asked', a.asked_price, 'given', a.decided_price, 'note', a.note,
        'status', case when a.status = 'pending' and a.expires_at < now() then 'expired' else a.status end, 'decided_by', a.decided_by, 'decided_at', a.decided_at,
        -- The bill it was used on, or the bill to be cancelled.
        'bill_no', coalesce(
          (select b.bill_no from public.bills b where b.id = a.bill_id),
          (select b.bill_no from public.bills b where b.approval_id = a.id limit 1),
          (select b.bill_no from public.bill_lines l join public.bills b on b.id = l.bill_id where l.approval_id = a.id limit 1)),
        'order_no', (select o.no from public.custom_orders o where o.id = a.custom_order_id)) order by a.created_at desc, a.id), '[]')
      from public.approval_requests a where a.business_id = v_biz and a.created_at >= p_from and a.created_at < p_until),
    'shifts', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'location_id', s.location_id, 'device', d.name, 'opened_at', s.opened_at, 'closed_at', s.closed_at,
        'opened_by', s.opened_by, 'closed_by', s.closed_by, 'expected', s.expected, 'counted', s.counted, 'difference', s.difference) order by s.closed_at desc, s.id), '[]')
      from public.shifts s join public.devices d on d.id = s.device_id
      where s.business_id = v_biz and s.closed_at >= p_from and s.closed_at < p_until));
end;
$$;

-- Only the udhaar account, so all rows together are "Customers owe us" of the books. Money received clears
-- the oldest first, the rule of src/domain/ageing.ts. A minus in owed is money paid ahead. advance is money
-- taken for orders, which is not taken off here.
create function public.report_dues()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
begin
  perform app.senior(v_biz, 'see the reports');
  return jsonb_build_object('stamp', app.shop_stamp(v_biz), 'rows', (
    with entries as (
      select l.party_id, l.source_id, min(l.at) as at, sum(l.amount) as net
      from public.book_lines l where l.business_id = v_biz and l.account = 'debtors' group by 1, 2
    ), runs as (
      select e.party_id, greatest(0, floor(extract(epoch from now() - e.at) / 86400)) as days, e.net, greatest(e.net, 0) as debit,
             sum(greatest(e.net, 0)) over (partition by e.party_id order by e.at, e.source_id) as upto,
             sum(greatest(-e.net, 0)) over (partition by e.party_id) as paid
      from entries e
    ), due as (
      select r.party_id, r.net, r.days, case when r.debit > 0 and r.upto > r.paid then least(r.debit, r.upto - r.paid) else 0 end as due from runs r
    ), advance as (
      select l.party_id, -sum(l.amount) as amount from public.book_lines l where l.business_id = v_biz and l.account = 'customer_advance' group by 1
    )
    select coalesce(jsonb_agg(to_jsonb(x)), '[]')
    from (select d.party_id, sum(d.net)::bigint as owed, coalesce(sum(d.due) filter (where d.days <= 30), 0)::bigint as d30,
                 coalesce(sum(d.due) filter (where d.days > 30 and d.days <= 60), 0)::bigint as d60,
                 coalesce(sum(d.due) filter (where d.days > 60 and d.days <= 90), 0)::bigint as d90,
                 coalesce(sum(d.due) filter (where d.days > 90), 0)::bigint as older, coalesce(max(d.days) filter (where d.due > 0), 0)::integer as days,
                 coalesce(max(a.amount), 0)::bigint as advance
          from due d left join advance a on a.party_id = d.party_id group by 1 having sum(d.net) <> 0) x));
end;
$$;

-- Cash and bank lines of bills, of returns, and of entries on a customer's udhaar or advance. A reversed
-- entry is a minus on the day it was reversed.
create function public.report_money(p_from timestamptz, p_until timestamptz, p_zone text default 'Asia/Kolkata')
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
begin
  perform app.senior(v_biz, 'see the reports');
  perform app.check_period(p_from, p_until);
  return jsonb_build_object('stamp', app.shop_stamp(v_biz), 'rows', (
    with e as (
      select l.source_id, l.kind, min(l.at) as at, coalesce(sum(l.amount) filter (where l.account = 'cash'), 0) as cash,
             coalesce(sum(l.amount) filter (where l.account = 'bank'), 0) as bank,
             bool_or(l.account = 'debtors') as debtors, bool_or(l.account = 'customer_advance') as advance
      from public.book_lines l where l.business_id = v_biz and l.at >= p_from and l.at < p_until
      group by 1, 2
    ), k as (
      select (e.at at time zone p_zone)::date as day, e.cash, e.bank,
             case when e.kind in ('sale', 'return') then e.kind when e.debtors then 'udhaar' when e.advance then 'advance' end as what
      from e where e.cash <> 0 or e.bank <> 0
    )
    select coalesce(jsonb_agg(to_jsonb(x) order by x.day, x.what), '[]')
    from (select k.day, k.what, sum(k.cash)::bigint as cash, sum(k.bank)::bigint as bank from k where k.what is not null group by 1, 2) x));
end;
$$;

do $$
declare
  f regprocedure;
begin
  foreach f in array array[
    'public.report_days(timestamptz, timestamptz, text)', 'public.report_stock()', 'public.report_buyers()', 'public.report_people(timestamptz, timestamptz)',
    'public.report_dues()', 'public.report_money(timestamptz, timestamptz, text)'
  ]::regprocedure[] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$$;
