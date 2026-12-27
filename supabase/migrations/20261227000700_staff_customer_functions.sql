-- Footwear OS: server functions for salaries and for deleting a customer on request.

-- ---------------------------------------------------------------------------------------------
-- Salary. The same rules as src/data/team.ts. Every figure is worked out here from attendance, bills
-- and returns, so nobody can send a better one.
-- ---------------------------------------------------------------------------------------------

create or replace function app.team_rules(p_business uuid)
returns jsonb
language sql stable
as $$
  select '{"shiftStart": "10:30", "graceMinutes": 10, "halfDayHours": 4, "paidDaysOff": 4, "latesPerHalfDay": 0,
           "incentiveBps": 0, "perPair": 0, "oldLotDays": 90, "oldLotPerPair": 0, "allChannels": false}'::jsonb
      || coalesce((select value from public.module_settings where business_id = p_business and module = 'team'), '{}'::jsonb);
$$;

-- What each day of a month counts as, up to p_today. The newest correction replaces the punches.
create or replace function app.attendance(p_staff uuid, p_month date, p_today date, p_joined date, p_rules jsonb)
returns table (present integer, half integer, away integer, late integer, not_joined integer)
language sql stable
as $$
  with days as (
    select d::date as day from generate_series(p_month::timestamp, p_month + interval '1 month' - interval '1 day', interval '1 day') d
    where d::date <= p_today
  ), marks as (
    select x.day, coalesce(p_joined > x.day, false) as before,
           case when c.status is not null then c.status when i.at is null then 'none'
                when o.at is not null and o.at - i.at < make_interval(secs => (p_rules ->> 'halfDayHours')::numeric::double precision * 3600) then 'half'
                else 'present' end as status,
           case when c.status is not null then c.late
                else coalesce(date_trunc('minute', i.at at time zone 'Asia/Kolkata')::time
                       > (p_rules ->> 'shiftStart')::time + make_interval(mins => (p_rules ->> 'graceMinutes')::integer), false) end as late
    from days x
    left join public.attendance_punches i on i.staff_id = p_staff and i.day = x.day and i.kind = 'in'
    left join public.attendance_punches o on o.staff_id = p_staff and o.day = x.day and o.kind = 'out'
    left join lateral (select k.status, k.late from public.attendance_corrections k where k.staff_id = p_staff and k.day = x.day order by k.at desc limit 1) c on true
  )
  select count(*) filter (where not before and status = 'present')::integer,
         count(*) filter (where not before and status = 'half')::integer,
         count(*) filter (where not before and status in ('absent', 'none'))::integer,
         count(*) filter (where not before and late and status <> 'absent')::integer,
         count(*) filter (where before)::integer
  from marks;
$$;

-- Own sales of a month, less pairs that came back. A returned pair is taken off the month it was sold
-- in; if that month's salary was already paid, off the first month not yet paid.
create or replace function app.own_sales(p_staff uuid, p_month date, p_rules jsonb, out sales bigint, out pairs bigint, out old_pairs bigint)
language sql stable
as $$
  with sold as (
    select l.id, l.gross, l.qty, b.billed_at, b.status, b.cancelled_at,
           b.billed_at - t.received_at > make_interval(days => (p_rules ->> 'oldLotDays')::integer) as old
    from public.bill_lines l
    join public.bills b on b.id = l.bill_id
    join public.batches t on t.id = l.batch_id
    where l.salesperson_id = p_staff
      and ((p_rules ->> 'allChannels')::boolean or b.channel not in ('online', 'wholesale'))
      and public.ist_day(b.billed_at) < p_month + interval '1 month'
  ), events as (
    select billed_at, billed_at as at, gross, qty, old from sold
    union all
    select billed_at, coalesce(cancelled_at, billed_at), -gross, -qty, old from sold where status = 'cancelled'
    union all
    select s.billed_at, r.returned_at, -x.gross, -x.qty, s.old
    from sold s join public.sales_return_lines x on x.bill_line_id = s.id join public.sales_returns r on r.id = x.return_id
  ), placed as (
    select e.*, (
      select min(m) from generate_series(date_trunc('month', public.ist_day(e.billed_at)::timestamp), p_month + interval '1 month', interval '1 month') m
      where not exists (select 1 from public.salary_runs r where r.staff_id = p_staff and r.reversed_at is null and r.month = m::date and r.paid_at <= e.at)
    )::date as month
    from events e
  )
  select coalesce(sum(gross), 0)::bigint, coalesce(sum(qty), 0)::bigint, coalesce(sum(qty) filter (where old), 0)::bigint
  from placed where month = p_month;
$$;

-- All figures of one person for a month. p_today: up to which day attendance is counted.
create or replace function app.pay_sheet(p_person public.staff, p_month date, p_today date)
returns jsonb
language plpgsql stable
as $$
declare
  v_rules jsonb := app.team_rules(p_person.business_id);
  v_terms public.staff_pay_terms%rowtype;
  a record;
  s record;
  v_monthly bigint;
  v_halves integer;
  v_cut bigint;
  v_incentive bigint;
begin
  select * into v_terms from public.staff_pay_terms where staff_id = p_person.id and from_month <= p_month order by from_month desc, at desc limit 1;
  v_monthly := coalesce(v_terms.monthly, 0);
  select * into a from app.attendance(p_person.id, p_month, p_today, v_terms.joined_on, v_rules);
  select * into s from app.own_sales(p_person.id, p_month, v_rules);
  -- Counted in half days so there are no fractions. A day's pay is a 30th of the month.
  if a.present + a.half = 0 then
    v_halves := 60;
    v_cut := v_monthly;
  else
    v_halves := a.not_joined * 2 + greatest(0, a.away * 2 + a.half - (v_rules ->> 'paidDaysOff')::integer * 2)
              + case when (v_rules ->> 'latesPerHalfDay')::integer > 0 then a.late / (v_rules ->> 'latesPerHalfDay')::integer else 0 end;
    v_cut := least(v_monthly, round(v_monthly::numeric * v_halves / 60));
  end if;
  -- Can be below zero when pairs of an already paid month came back.
  v_incentive := floor(s.sales::numeric * (v_rules ->> 'incentiveBps')::integer / 10000 + 0.5)
               + s.pairs * (v_rules ->> 'perPair')::bigint + s.old_pairs * (v_rules ->> 'oldLotPerPair')::bigint;
  return jsonb_build_object(
    'has_terms', v_terms.id is not null, 'monthly', v_monthly, 'half_days_cut', v_halves, 'cut', v_cut, 'incentive', v_incentive,
    'attendance', jsonb_build_object('present', a.present, 'half', a.half, 'away', a.away, 'late', a.late, 'notJoined', a.not_joined),
    'sales', s.sales, 'pairs', s.pairs, 'old_pairs', s.old_pairs, 'earned', greatest(0, v_monthly - v_cut + v_incentive),
    'advance', app.balance(p_person.business_id, 'staff_advance', null, p_person.id),
    'paid', exists (select 1 from public.salary_runs r where r.staff_id = p_person.id and r.month = p_month and r.reversed_at is null));
end;
$$;

-- Someone who left is settled on the day; the rest of the month is then not worked.
create or replace function app.pay_until(p_person public.staff, p_month date)
returns date
language sql stable
as $$
  select case when p_person.active then public.ist_day(now()) else (p_month + interval '1 month' - interval '1 day')::date end;
$$;

-- For the owner, or for the person from their own login.
create or replace function public.pay_sheet(p_staff uuid, p_month date)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v public.staff%rowtype;
begin
  select * into v from public.staff where id = p_staff;
  if not found or not (coalesce(v.active and v.user_id = auth.uid(), false) or coalesce(public.member_role(v.business_id) = 'owner', false)) then
    raise exception 'Only the owner can see another person''s salary' using errcode = '42501';
  end if;
  return app.pay_sheet(v, date_trunc('month', p_month::timestamp)::date, app.pay_until(v, date_trunc('month', p_month::timestamp)::date));
end;
$$;

-- One salary per person per month: the expense, the advance taken back, and the net paid.
-- p: {id, business_id, staff_id, month, bonus, bonus_note, advance_cut, pay: {how, reference, shift_id},
--     expected: the net the owner saw}. Returns the payment number.
create or replace function public.run_salary(p jsonb)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid := (p ->> 'id')::uuid;
  v_business uuid := (p ->> 'business_id')::uuid;
  v_me public.staff%rowtype := app.owner(v_business, 'pay salaries');
  v_person public.staff%rowtype;
  v_month date := date_trunc('month', (p ->> 'month')::date::timestamp)::date;
  v_today date := public.ist_day(now());
  v_sheet jsonb;
  v_bonus bigint := coalesce((p ->> 'bonus')::bigint, 0);
  v_cut bigint := coalesce((p ->> 'advance_cut')::bigint, 0);
  v_earned bigint;
  v_net bigint;
  v_no integer;
  v_label text;
begin
  select no into v_no from public.salary_runs where id = v_id and business_id = v_business;
  if v_no is not null then
    return 'P' || lpad(v_no::text, 4, '0');
  end if;
  select * into v_person from public.staff where id = (p ->> 'staff_id')::uuid and business_id = v_business for update;
  if not found or v_month is null then
    raise exception 'Choose the person and the month';
  end if;
  if exists (select 1 from public.salary_runs where staff_id = v_person.id and month = v_month and reversed_at is null) then
    raise exception 'This salary of % is already paid', v_person.name;
  end if;
  if v_today < (v_month + interval '1 month' - interval '1 day')::date
     and (v_person.active or date_trunc('month', v_today::timestamp)::date <> v_month) then
    raise exception 'The month is not over yet. Pay on or after the last day.';
  end if;
  v_sheet := app.pay_sheet(v_person, v_month, app.pay_until(v_person, v_month));
  if not (v_sheet ->> 'has_terms')::boolean then
    raise exception 'Set the salary of % first', v_person.name;
  end if;
  if v_bonus < 0 or (v_bonus > 0 and length(trim(coalesce(p ->> 'bonus_note', ''))) = 0) then
    raise exception 'Write what the bonus is for';
  end if;
  v_earned := (v_sheet ->> 'earned')::bigint + v_bonus;
  if v_cut < 0 or v_cut > (v_sheet ->> 'advance')::bigint then
    raise exception '% has less advance than this', v_person.name;
  end if;
  if v_cut > v_earned then
    raise exception 'The advance taken back is more than the pay of this month';
  end if;
  if v_earned = 0 then
    raise exception 'Nothing to pay for this month. Check the attendance.';
  end if;
  v_net := v_earned - v_cut;
  if (p ->> 'expected')::bigint <> v_net then
    raise exception 'The pay is now %. Check it and try again.', v_net;
  end if;
  if p -> 'pay' ->> 'how' is null or p -> 'pay' ->> 'how' not in ('cash', 'home', 'upi') then
    raise exception 'Choose how the salary is paid';
  end if;

  insert into public.salary_runs (id, business_id, staff_id, month, paid_by, monthly, attendance, cut, incentive, bonus, bonus_note, earned, advance_cut, net, paid_from, sales, pairs)
  values (v_id, v_business, v_person.id, v_month, v_me.id, (v_sheet ->> 'monthly')::bigint, v_sheet -> 'attendance', (v_sheet ->> 'cut')::bigint,
          (v_sheet ->> 'incentive')::bigint, v_bonus, trim(coalesce(p ->> 'bonus_note', '')), v_earned, v_cut, v_net,
          case p -> 'pay' ->> 'how' when 'cash' then 'drawer' when 'home' then 'outside' else 'upi' end, (v_sheet ->> 'sales')::bigint, (v_sheet ->> 'pairs')::integer)
  returning no into v_no;
  -- No name in the text: the drawer list is seen by everyone.
  v_label := 'P' || lpad(v_no::text, 4, '0');
  if v_net > 0 then
    perform app.record_money(v_business, v_me.id, 'out', v_net, p -> 'pay', 'salary', null, 'Staff payment ' || v_label, v_id, null, v_label);
  end if;
  perform app.post_voucher(v_business, v_me.id, 'journal', 'Advance taken back (' || v_label || ')', v_id, jsonb_build_array(
    jsonb_build_object('account', 'salary', 'amount', v_cut),
    jsonb_build_object('account', 'staff_advance', 'amount', -v_cut, 'staff_id', v_person.id)), null, v_label);
  return v_label;
end;
$$;

-- A wrong salary is undone with opposite entries; then the month can be paid again.
create or replace function public.reverse_salary(p_run uuid, p_reason text, p_shift uuid default null)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  r public.salary_runs%rowtype;
  v_me public.staff%rowtype;
  v_label text;
begin
  select * into r from public.salary_runs where id = p_run for update;
  if not found or not public.is_member(r.business_id) then
    raise exception 'Salary not found';
  end if;
  v_me := app.owner(r.business_id, 'undo a salary');
  if r.reversed_at is not null then
    raise exception 'This salary is already undone';
  end if;
  perform 1 from public.staff where id = r.staff_id for update;
  if exists (select 1 from public.salary_runs x where x.staff_id = r.staff_id and x.reversed_at is null and x.month > r.month) then
    raise exception 'Undo the later months first';
  end if;
  update public.salary_runs set reversed_at = now(), reversed_by = v_me.id, reverse_reason = app.need_reason(p_reason) where id = r.id;
  v_label := 'P' || lpad(r.no::text, 4, '0');
  if r.net > 0 then
    perform app.record_money(r.business_id, v_me.id, 'in', r.net,
      jsonb_build_object('how', case r.paid_from when 'drawer' then 'cash' when 'outside' then 'home' else 'upi' end, 'shift_id', p_shift),
      'salary', null, 'Staff payment ' || v_label || ' undone', r.id, null, v_label);
  end if;
  perform app.post_voucher(r.business_id, v_me.id, 'journal', 'Advance put back (' || v_label || ' undone)', r.id, jsonb_build_array(
    jsonb_build_object('account', 'staff_advance', 'amount', r.advance_cut, 'staff_id', r.staff_id),
    jsonb_build_object('account', 'salary', 'amount', -r.advance_cut)), null, v_label);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- delete_customer: clears the person, keeps the bills (tax law). Refused while money or an order is open.
-- ---------------------------------------------------------------------------------------------

-- The history of an order never changes, except that its text goes when the customer is deleted.
create or replace function public.order_event_guard()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'UPDATE' and new.note = 'Removed on request' and to_jsonb(new) - 'note' = to_jsonb(old) - 'note' then
    return new;
  end if;
  raise exception '% rows cannot be changed or deleted', tg_table_name;
end;
$$;
drop trigger custom_order_events_frozen on public.custom_order_events;
create trigger custom_order_events_frozen before update or delete on public.custom_order_events
  for each row execute function public.order_event_guard();

create or replace function public.delete_customer(p_customer uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  c public.parties%rowtype;
  v_me public.staff%rowtype;
  v_bills uuid[];
  r record;
begin
  select * into c from public.parties where id = p_customer and kind = 'customer' and erased_at is null for update;
  if not found or not public.is_member(c.business_id) then
    raise exception 'Customer not found';
  end if;
  v_me := app.senior(c.business_id, 'delete a customer');
  select l.account, sum(l.amount) as amount into r from public.book_lines l
  where l.business_id = c.business_id and l.party_id = c.id group by l.account having sum(l.amount) <> 0 limit 1;
  if found then
    raise exception 'Not deleted: % is still open (%). Settle it first.', abs(r.amount), r.account;
  end if;
  select n.note_no, n.balance into r from public.credit_note_balances n
  where n.business_id = c.business_id and n.balance > 0 and n.expires_at > now()
    and (n.customer_id = c.id or (n.customer_id is null and n.customer_mobile = c.mobile)) limit 1;
  if found then
    raise exception 'Not deleted: credit note % still has %', r.note_no, r.balance;
  end if;
  if exists (select 1 from public.online_orders o where o.business_id = c.business_id and o.mobile = c.mobile and o.status in ('new', 'accepted', 'out')) then
    raise exception 'Not deleted: an online order is still open';
  end if;
  if exists (select 1 from public.custom_orders o where o.customer_id = c.id and app.order_stage(o) not in ('delivered', 'cancelled')) then
    raise exception 'Not deleted: a wedding order is still open';
  end if;

  select coalesce(array_agg(b.id), '{}') into v_bills from public.bills b
  where b.business_id = c.business_id and (b.customer_id = c.id or (b.customer_id is null and b.customer_mobile = c.mobile));
  update public.parties
  set name = 'Deleted customer ' || left(c.id::text, 8), mobile = null, address = null, city = null, pin_code = null, gstin = null, birthday = null,
      sizes = '{}'::jsonb, marketing_consent = false, erased_at = now()
  where id = c.id;
  insert into public.customer_deletions (business_id, customer_id, staff_id, bill_ids) values (c.business_id, c.id, v_me.id, v_bills);
  update public.online_orders set name = 'Deleted customer', mobile = null, address = null, note = null where business_id = c.business_id and mobile = c.mobile;
  update public.custom_orders set note = null where customer_id = c.id;
  update public.custom_order_items i set person = 'Pair ' || i.item_no, details = null, photo = null
  from public.custom_orders o where o.id = i.order_id and o.customer_id = c.id;
  update public.custom_order_events e set note = 'Removed on request'
  from public.custom_orders o where o.id = e.order_id and o.customer_id = c.id;
end;
$$;

do $$
declare
  f regprocedure;
begin
  foreach f in array array[
    'public.pay_sheet(uuid, date)', 'public.run_salary(jsonb)', 'public.reverse_salary(uuid, text, uuid)', 'public.delete_customer(uuid)'
  ]::regprocedure[] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$$;

-- A visitor with no login reaches the four catalog functions and nothing else: no table, view or helper.
do $$
declare
  f regprocedure;
begin
  revoke all on all tables in schema public from anon;
  for f in
    select p.oid from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and has_function_privilege('anon', p.oid, 'execute')
      and p.proname not in ('online_catalog', 'place_online_order', 'track_online_order', 'cancel_own_online_order')
  loop
    if has_function_privilege('authenticated', f, 'execute') then
      execute format('grant execute on function %s to authenticated', f); -- it may have come only from "public"
    end if;
    execute format('revoke all on function %s from public, anon', f);
  end loop;
end;
$$;
