-- Footwear OS: customers, staff, online orders and a manager's own login on the live screens.
--
--   * live_points(), live_customers(), live_team(), live_online(): the data of the screens.
--   * Small functions for changes that touch more than one row, or that a counter may do.
--   * A manager gets their own login with a code from the owner. No secret key is needed in the browser.
-- Who may see what: a counter never gets pay, targets or incentive. The owner sees all of it, everyone
-- else only their own, from their own login.

do $$
begin
  if to_regclass('public.staff_invites') is not null then
    raise exception 'This file was already run. There is nothing more to do.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Customers
-- ---------------------------------------------------------------------------------------------

-- Sizes, birthdays and points of every buyer, for the counter too. spend and used are in paise, by the
-- same rule as app.points(). The app adds the bills it has not sent yet and then works out the points.
create or replace function public.live_points()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
begin
  if v_biz is null then
    raise exception 'Only the shop can open this' using errcode = '42501';
  end if;
  return (
    with b as (
      select b.customer_id, sum(b.total - coalesce(y.used, 0)) as spend, sum(coalesce(y.used, 0)) as used
      from public.bills b
      left join (select p.bill_id, sum(p.amount) as used from public.payments p where p.business_id = v_biz and p.mode = 'loyalty' group by 1) y on y.bill_id = b.id
      where b.business_id = v_biz and b.customer_id is not null and b.status <> 'cancelled' and b.channel <> 'wholesale'
      group by 1
    ), r as (
      select b.customer_id, sum(r.total) as back
      from public.sales_returns r join public.bills b on b.id = r.bill_id
      where r.business_id = v_biz and b.customer_id is not null group by 1
    )
    select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'sizes', p.sizes, 'birthday', p.birthday,
             'spend', coalesce(b.spend, 0) - coalesce(r.back, 0), 'used', coalesce(b.used, 0))), '[]')
    from public.parties p left join b on b.customer_id = p.id left join r on r.customer_id = p.id
    where p.business_id = v_biz and p.kind in ('customer', 'retailer') and p.erased_at is null
      and (b.customer_id is not null or r.customer_id is not null or p.sizes <> '{}'::jsonb or p.birthday is not null));
end;
$$;

-- Bills of a customer: joined to them, or with only their mobile number on it. Bills of a person who was
-- deleted on request never come back under the same number.
create or replace function app.customer_bills(p_business uuid)
returns table (customer_id uuid, bill_id uuid)
language sql stable
as $$
  select p.id, b.id
  from public.bills b
  join public.parties p on p.business_id = b.business_id and p.kind = 'customer' and p.erased_at is null
    and (p.id = b.customer_id or (b.customer_id is null and p.mobile = b.customer_mobile))
  where b.business_id = p_business
    and (b.customer_id is not null
         or not exists (select 1 from public.customer_deletions d where d.business_id = p_business and b.id = any (d.bill_ids)));
$$;

-- What the shop knows about its customers, from all bills. The same rules as factsFor() in src/data/customers.ts.
create or replace function app.customer_facts(p_business uuid, p_customer uuid default null)
returns table (customer_id uuid, bills bigint, spent bigint, last_seen timestamptz, sizes text[], categories text[])
language sql stable
as $$
  with mine as (
    select c.customer_id, b.id, b.total, b.billed_at
    from app.customer_bills(p_business) c join public.bills b on b.id = c.bill_id
    where b.status <> 'cancelled' and (p_customer is null or c.customer_id = p_customer)
  ), r as (
    select m.customer_id, sum(r.total) as back, max(r.returned_at) as at
    from mine m join public.sales_returns r on r.bill_id = m.id group by 1
  ), w as (
    select m.customer_id, array_agg(distinct v.size) filter (where v.size <> 'Free') as sizes, array_agg(distinct d.category) as categories
    from mine m join public.bill_lines l on l.bill_id = m.id join public.batches t on t.id = l.batch_id
    join public.variants v on v.id = t.variant_id join public.designs d on d.id = v.design_id group by 1
  )
  select m.customer_id, count(*), (sum(m.total) - coalesce(max(r.back), 0))::bigint, greatest(max(m.billed_at), max(r.at)),
         coalesce(max(w.sizes), '{}'), coalesce(max(w.categories), '{}')
  from mine m left join r on r.customer_id = m.customer_id left join w on w.customer_id = m.customer_id
  group by m.customer_id;
$$;

-- For the owner and managers: groups of customers and the messages sent to them.
create or replace function public.live_customers()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
begin
  if v_biz is null or coalesce(public.member_role(v_biz), '') not in ('owner', 'manager') then
    raise exception 'Only the owner or a manager can see customer groups, from their own login' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'facts', (select coalesce(jsonb_agg(jsonb_build_object('id', f.customer_id, 'bills', f.bills, 'spent', f.spent, 'last_seen', f.last_seen,
        'sizes', to_jsonb(f.sizes), 'categories', to_jsonb(f.categories))), '[]') from app.customer_facts(v_biz) f),
    'campaigns', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'text', c.message, 'created_at', c.created_at, 'created_by', c.created_by,
        'people', (select coalesce(jsonb_agg(jsonb_build_object('id', x.customer_id, 'sent_at', x.sent_at, 'sent_by', x.sent_by) order by p.name, p.id), '[]')
          from public.campaign_customers x join public.parties p on p.id = x.customer_id where x.campaign_id = c.id)) order by c.created_at desc), '[]')
      from (select * from public.campaigns c where c.business_id = v_biz order by c.created_at desc limit 50) c));
end;
$$;

-- One customer, looked up at the counter or in the office: the last 50 bills and what all of them come to.
create or replace function public.customer_profile(p_customer uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  v_bills uuid[];
begin
  if v_biz is null or not exists (select 1 from public.parties where id = p_customer and business_id = v_biz and kind = 'customer' and erased_at is null) then
    raise exception 'Customer not found';
  end if;
  select coalesce(array_agg(c.bill_id), '{}') into v_bills from app.customer_bills(v_biz) c where c.customer_id = p_customer;
  return coalesce((select jsonb_build_object('count', f.bills, 'spent', f.spent, 'last_seen', f.last_seen) from app.customer_facts(v_biz, p_customer) f),
                  '{"count": 0, "spent": 0, "last_seen": null}'::jsonb)
    || jsonb_build_object(
      'bills', (select coalesce(jsonb_agg(app.bill_json(b) order by b.billed_at desc), '[]')
        from (select * from public.bills x where x.id = any (v_bills) and x.status <> 'cancelled' order by x.billed_at desc limit 50) y
        join public.bills b on b.id = y.id),
      'returns', (select coalesce(jsonb_agg(app.return_json(r) order by r.returned_at desc), '[]') from public.sales_returns r where r.bill_id = any (v_bills)),
      'answered_by', (select s.staff_id from public.customer_consents s where s.customer_id = p_customer order by s.id desc limit 1));
end;
$$;

-- p: {id, name, mobile, sizes, birthday, staff_id}. A counter may add a customer and write down sizes and
-- a birthday. The number carries points and credit notes, so a counter cannot change it.
create or replace function public.save_customer(p jsonb)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  v_id uuid := (p ->> 'id')::uuid;
  v_name text := trim(coalesce(p ->> 'name', ''));
  v_mobile text := p ->> 'mobile';
  v_sizes jsonb := coalesce(p -> 'sizes', '{}'::jsonb);
  v_birthday date := nullif(p ->> 'birthday', '')::date;
  c public.parties%rowtype;
begin
  perform app.actor(v_biz, (p ->> 'staff_id')::uuid);
  if v_name = '' or length(v_name) > 100 then
    raise exception 'Enter the name';
  end if;
  if v_mobile is null or v_mobile !~ '^[6-9][0-9]{9}$' then
    raise exception 'Mobile must be 10 digits, starting 6 to 9';
  end if;
  if v_birthday > public.ist_day(now()) or v_birthday < date '1900-01-01' then
    raise exception 'Check the birthday';
  end if;
  if jsonb_typeof(v_sizes) <> 'object' or length(v_sizes::text) > 2000
     or exists (select 1 from jsonb_each(v_sizes) e where jsonb_typeof(e.value) <> 'string' or trim(e.key) = '' or trim(e.value #>> '{}') = '') then
    raise exception 'Every family size needs a name and a size';
  end if;
  select * into c from public.parties where id = v_id and business_id = v_biz for update;
  if not found then
    insert into public.parties (id, business_id, kind, name, mobile, sizes, birthday) values (v_id, v_biz, 'customer', v_name, v_mobile, v_sizes, v_birthday);
    return;
  end if;
  if c.kind <> 'customer' or c.erased_at is not null then
    raise exception 'Customer not found';
  end if;
  if c.mobile is not null and c.mobile <> v_mobile and coalesce(public.member_role(v_biz), '') not in ('owner', 'manager') then
    raise exception 'Only the owner or a manager can change the mobile number, from their own login' using errcode = '42501';
  end if;
  update public.parties set name = v_name, mobile = v_mobile, sizes = v_sizes, birthday = v_birthday where id = c.id;
exception
  when unique_violation then
    raise exception 'This mobile number is already in the list';
end;
$$;

-- p: {id, name, message, customers: [id]}. Only those who said yes are taken. Returns how many.
create or replace function public.start_campaign(p jsonb)
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  v_id uuid := (p ->> 'id')::uuid;
  v_name text := trim(coalesce(p ->> 'name', ''));
  n integer;
begin
  perform app.senior(v_biz, 'send messages');
  select count(*) into n from public.campaign_customers where campaign_id = v_id and business_id = v_biz;
  if n > 0 then
    return n;
  end if;
  if v_name = '' then
    raise exception 'Give the campaign a name';
  end if;
  if length(trim(coalesce(p ->> 'message', ''))) < 10 then
    raise exception 'Write the message';
  end if;
  if exists (select 1 from public.campaigns where business_id = v_biz and lower(name) = lower(v_name)) then
    raise exception 'A campaign with this name exists. Open it below, or choose another name.';
  end if;
  insert into public.campaigns (id, business_id, name, message) values (v_id, v_biz, v_name, trim(p ->> 'message'));
  insert into public.campaign_customers (business_id, campaign_id, customer_id)
  select v_biz, v_id, c.id from public.parties c
  where c.business_id = v_biz and c.kind = 'customer' and c.erased_at is null and c.marketing_consent and c.mobile is not null
    and c.id in (select x::uuid from jsonb_array_elements_text(p -> 'customers') x);
  get diagnostics n = row_count;
  if n = 0 then
    raise exception 'No customer in this group has said yes to messages';
  end if;
  return n;
end;
$$;

-- Asked before WhatsApp opens: is the yes still there, and was it not sent already?
create or replace function public.send_campaign_message(p_campaign uuid, p_customer uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  v_me public.staff%rowtype := app.senior(v_biz, 'send messages');
  x public.campaign_customers%rowtype;
begin
  select * into x from public.campaign_customers where campaign_id = p_campaign and customer_id = p_customer and business_id = v_biz for update;
  if not found then
    raise exception 'This customer is not in the campaign';
  end if;
  if x.sent_at is not null then
    -- The answer may have been lost: the same person may try again at once.
    if x.sent_by = v_me.id and x.sent_at > now() - interval '10 minutes' then
      return;
    end if;
    raise exception 'This customer already got this message';
  end if;
  update public.campaign_customers set sent_at = now() where campaign_id = p_campaign and customer_id = p_customer;
end;
$$;

-- Written in the activity log, then given. Without a customer: the whole list was downloaded.
create or replace function public.export_customer_data(p_customer uuid default null)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  c public.parties%rowtype;
  v_bills uuid[];
begin
  perform app.senior(v_biz, 'export customers');
  if p_customer is not null then
    select * into c from public.parties where id = p_customer and business_id = v_biz and kind = 'customer' and erased_at is null;
    if not found then
      raise exception 'Customer not found';
    end if;
  end if;
  insert into public.audit_events (business_id, table_name, record_id, action, new_data, actor)
  values (v_biz, 'customer_exports', coalesce(p_customer::text, 'all'), 'insert', '{}'::jsonb, auth.uid());
  if p_customer is null then
    return null;
  end if;
  select coalesce(array_agg(x.bill_id), '{}') into v_bills from app.customer_bills(v_biz) x where x.customer_id = c.id;
  return jsonb_build_object(
    'points', app.points(v_biz, c.id),
    'consents', (select coalesce(jsonb_agg(jsonb_build_object('given', x.given, 'at', x.at) order by x.id desc), '[]') from public.customer_consents x where x.customer_id = c.id),
    'notes', (select coalesce(jsonb_agg(jsonb_build_object('no', n.note_no, 'left', n.balance, 'at', k.issued_at)), '[]')
      from public.credit_note_balances n join public.credit_notes k on k.id = n.id join public.sales_returns r on r.id = k.return_id
      where r.bill_id = any (v_bills) and n.balance > 0 and n.expires_at > now()),
    'bills', (select coalesce(jsonb_agg(jsonb_build_object('no', b.bill_no, 'total', b.total, 'at', b.billed_at) order by b.billed_at desc), '[]')
      from public.bills b where b.id = any (v_bills) and b.status <> 'cancelled'),
    'returns', (select coalesce(jsonb_agg(jsonb_build_object('no', r.return_no, 'total', r.total, 'at', r.returned_at) order by r.returned_at desc), '[]')
      from public.sales_returns r where r.bill_id = any (v_bills)),
    'orders', (select coalesce(jsonb_agg(jsonb_build_object('no', o.no, 'total', o.total, 'at', o.placed_at, 'address', o.address, 'note', o.note) order by o.placed_at desc), '[]')
      from public.online_orders o where o.business_id = v_biz and o.mobile = c.mobile),
    'messages', (select coalesce(jsonb_agg(jsonb_build_object('name', g.name, 'at', x.sent_at) order by x.sent_at desc), '[]')
      from public.campaign_customers x join public.campaigns g on g.id = x.campaign_id where x.customer_id = c.id and x.sent_at is not null));
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Staff
-- ---------------------------------------------------------------------------------------------

create or replace function app.salary_json(r public.salary_runs)
returns jsonb
language sql stable
as $$
  select jsonb_build_object('id', r.id, 'no', r.no, 'staff_id', r.staff_id, 'month', to_char(r.month, 'YYYY-MM'), 'at', r.paid_at, 'by', r.paid_by, 'monthly', r.monthly,
    'attendance', r.attendance, 'cut', r.cut, 'incentive', r.incentive, 'bonus', r.bonus, 'bonus_note', r.bonus_note, 'earned', r.earned, 'advance_cut', r.advance_cut,
    'net', r.net, 'paid_from', r.paid_from, 'sales', r.sales, 'pairs', r.pairs, 'reversed_at', r.reversed_at, 'reversed_by', r.reversed_by, 'reverse_reason', r.reverse_reason);
$$;

-- Rules, who is in today, and the payslips this login may see: none on a counter.
create or replace function public.live_team()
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
    'rules', app.team_rules(v_biz),
    'punches', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'staff_id', p.staff_id, 'day', p.day, 'kind', p.kind, 'at', p.at) order by p.at), '[]')
      from public.attendance_punches p where p.business_id = v_biz and p.day >= public.ist_day(now()) - 1),
    'runs', (select coalesce(jsonb_agg(app.salary_json(r) order by r.no desc), '[]')
      from (select * from public.salary_runs x where x.business_id = v_biz
              and (public.member_role(v_biz) = 'owner' or x.staff_id in (select public.my_staff_ids())) order by x.no desc limit 500) y
      join public.salary_runs r on r.id = y.id));
end;
$$;

-- One month of everyone. Attendance: the whole shop. Sales: the owner and managers. Pay, target and
-- joining day: the owner, and the person from their own login.
create or replace function public.team_month(p_month date)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  v_role text := public.member_role(v_biz);
  v_month date := date_trunc('month', p_month::timestamp)::date;
  v_rules jsonb := app.team_rules(v_biz);
  v_out jsonb := '[]'::jsonb;
  v_row jsonb;
  v_terms public.staff_pay_terms%rowtype;
  s public.staff%rowtype;
begin
  if v_biz is null or v_month is null then
    raise exception 'Only the shop can open this' using errcode = '42501';
  end if;
  for s in select * from public.staff x where x.business_id = v_biz order by x.created_at, x.id loop
    v_terms := null;
    select * into v_terms from public.staff_pay_terms t where t.staff_id = s.id and t.from_month <= v_month order by t.from_month desc, t.at desc limit 1;
    v_row := jsonb_build_object(
      'staff_id', s.id,
      'attendance', (select jsonb_build_object('present', a.present, 'half', a.half, 'away', a.away, 'late', a.late, 'notJoined', a.not_joined)
        from app.attendance(s.id, v_month, app.pay_until(s, v_month), v_terms.joined_on, v_rules) a),
      'punches', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'staff_id', p.staff_id, 'day', p.day, 'kind', p.kind, 'at', p.at)), '[]')
        from public.attendance_punches p where p.staff_id = s.id and p.day >= v_month and p.day < v_month + interval '1 month'),
      'corrections', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'staff_id', c.staff_id, 'day', c.day, 'status', c.status, 'late', c.late,
          'reason', c.reason, 'by', c.corrected_by, 'at', c.at)), '[]')
        from public.attendance_corrections c where c.staff_id = s.id and c.day >= v_month and c.day < v_month + interval '1 month'));
    if v_role in ('owner', 'manager') then
      v_row := v_row || (select jsonb_build_object('sales', o.sales, 'pairs', o.pairs, 'old_pairs', o.old_pairs) from app.own_sales(s.id, v_month, v_rules) o);
    end if;
    if v_role = 'owner' or (v_role = 'manager' and s.user_id = auth.uid()) then
      v_row := v_row || jsonb_build_object(
        'target', (select t.amount from public.staff_targets t where t.staff_id = s.id and t.month = v_month),
        'terms', case when v_terms.id is not null then jsonb_build_object('id', v_terms.id, 'monthly', v_terms.monthly, 'from_month', to_char(v_terms.from_month, 'YYYY-MM'),
          'joined_on', v_terms.joined_on, 'by', v_terms.set_by, 'at', v_terms.at) end,
        'pay', app.pay_sheet(s, v_month, app.pay_until(s, v_month)),
        'run', (select app.salary_json(r) from public.salary_runs r where r.staff_id = s.id and r.month = v_month and r.reversed_at is null));
    end if;
    v_out := v_out || jsonb_build_array(v_row);
  end loop;
  return v_out;
end;
$$;

-- Check in or out, always now and by the server's clock. A counter sends the person whose PIN is active.
create or replace function public.punch(p_id uuid, p_kind text, p_staff uuid default null)
returns timestamptz
language plpgsql security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  v_me public.staff%rowtype := app.actor(v_biz, p_staff);
  v_day date := public.ist_day(now());
  v_in public.attendance_punches%rowtype;
  v_at timestamptz;
begin
  perform 1 from public.staff where id = v_me.id for update;
  select at into v_at from public.attendance_punches where id = p_id and staff_id = v_me.id;
  if found then
    return v_at;
  end if;
  if p_kind = 'in' then
    if exists (select 1 from public.attendance_punches where staff_id = v_me.id and day = v_day) then
      raise exception 'You already checked in today. The owner or a manager can correct it.';
    end if;
  else
    -- A late evening can end after midnight.
    select * into v_in from public.attendance_punches where staff_id = v_me.id and kind = 'in' order by at desc limit 1;
    if not found or v_in.at <= now() - interval '18 hours'
       or exists (select 1 from public.attendance_punches where staff_id = v_me.id and kind = 'out' and day = v_in.day) then
      raise exception 'Check in first';
    end if;
    v_day := v_in.day;
  end if;
  insert into public.attendance_punches (id, business_id, staff_id, day, kind, at) values (p_id, v_biz, v_me.id, v_day, p_kind, now());
  return now();
end;
$$;

-- p: {id, staff_id, day, status, late, reason}.
create or replace function public.correct_attendance(p jsonb)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  v_me public.staff%rowtype := app.senior(v_biz, 'correct attendance');
begin
  if v_me.role = 'manager' and v_me.id = (p ->> 'staff_id')::uuid then
    raise exception 'The owner corrects your own attendance' using errcode = '42501';
  end if;
  if exists (select 1 from public.attendance_corrections where id = (p ->> 'id')::uuid and business_id = v_biz) then
    return;
  end if;
  insert into public.attendance_corrections (id, business_id, staff_id, day, status, late, reason)
  values ((p ->> 'id')::uuid, v_biz, (p ->> 'staff_id')::uuid, (p ->> 'day')::date, p ->> 'status',
          coalesce((p ->> 'late')::boolean, false) and p ->> 'status' <> 'absent', app.need_reason(p ->> 'reason'));
end;
$$;

-- For the months before check in was used: every day with no mark becomes present. Returns how many.
-- p: {id, staff_id, month, reason}.
create or replace function public.mark_rest_present(p jsonb)
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  v_me public.staff%rowtype := app.senior(v_biz, 'correct attendance');
  v_staff uuid := (p ->> 'staff_id')::uuid;
  v_month date := date_trunc('month', (p ->> 'month')::date::timestamp)::date;
  v_reason text := app.need_reason(p ->> 'reason');
  v_joined date;
  n integer;
begin
  if v_me.role = 'manager' and v_me.id = v_staff then
    raise exception 'The owner corrects your own attendance' using errcode = '42501';
  end if;
  perform 1 from public.staff where id = v_staff and business_id = v_biz for update;
  if not found or v_month is null then
    raise exception 'Choose the person and the month';
  end if;
  -- The id of each row is made from the id of the paper and the day, so sending it again finds them.
  select count(*) into n from public.attendance_corrections c where c.staff_id = v_staff and c.id = md5((p ->> 'id') || c.day)::uuid;
  if n > 0 then
    return n;
  end if;
  select t.joined_on into v_joined from public.staff_pay_terms t where t.staff_id = v_staff and t.from_month <= v_month order by t.from_month desc, t.at desc limit 1;
  insert into public.attendance_corrections (id, business_id, staff_id, day, status, late, reason)
  select md5((p ->> 'id') || d::date)::uuid, v_biz, v_staff, d::date, 'present', false, v_reason
  from generate_series(v_month::timestamp, least(v_month + interval '1 month' - interval '1 day', public.ist_day(now())::timestamp), interval '1 day') d
  where d::date >= coalesce(v_joined, v_month)
    and not exists (select 1 from public.attendance_punches x where x.staff_id = v_staff and x.day = d::date and x.kind = 'in')
    and not exists (select 1 from public.attendance_corrections x where x.staff_id = v_staff and x.day = d::date);
  get diagnostics n = row_count;
  if n = 0 then
    raise exception 'Every day is already marked';
  end if;
  return n;
end;
$$;

create or replace function public.set_staff_target(p_staff uuid, p_month date, p_amount bigint)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
begin
  perform app.owner(v_biz, 'set targets');
  if p_amount is null or p_amount < 0 then
    raise exception 'Enter the target';
  end if;
  insert into public.staff_targets (business_id, staff_id, month, amount) values (v_biz, p_staff, date_trunc('month', p_month::timestamp)::date, p_amount)
  on conflict (staff_id, month) do update set amount = excluded.amount where staff_targets.business_id = v_biz;
end;
$$;

-- The rules decide pay, so only whole and sensible numbers are taken. The same limits as saveRules().
create or replace function public.save_team_rules(p jsonb)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  k text;
begin
  perform app.owner(v_biz, 'change the rules');
  if coalesce(p ->> 'shiftStart', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
    raise exception 'Check the shift time';
  end if;
  foreach k in array array['graceMinutes', 'halfDayHours', 'paidDaysOff', 'latesPerHalfDay', 'incentiveBps', 'perPair', 'oldLotDays', 'oldLotPerPair'] loop
    if coalesce(p ->> k, '') !~ '^[0-9]{1,9}$' then
      raise exception 'Check the numbers in the rules';
    end if;
  end loop;
  if (p ->> 'incentiveBps')::integer > 5000 then
    raise exception 'The incentive cannot be more than 50%% of sales';
  end if;
  if (p ->> 'paidDaysOff')::integer > 15 then
    raise exception 'Paid days off can be 0 to 15';
  end if;
  insert into public.module_settings (business_id, module, value)
  values (v_biz, 'team', jsonb_build_object(
    'shiftStart', p -> 'shiftStart', 'graceMinutes', p -> 'graceMinutes', 'halfDayHours', p -> 'halfDayHours', 'paidDaysOff', p -> 'paidDaysOff',
    'latesPerHalfDay', p -> 'latesPerHalfDay', 'incentiveBps', p -> 'incentiveBps', 'perPair', p -> 'perPair', 'oldLotDays', p -> 'oldLotDays',
    'oldLotPerPair', p -> 'oldLotPerPair', 'allChannels', coalesce((p ->> 'allChannels')::boolean, false)))
  on conflict (business_id, module) do update set value = excluded.value;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Online orders
-- ---------------------------------------------------------------------------------------------

-- Every open order and those of the last 45 days. The counter always has it, because pairs kept for an
-- order are not for sale. bills: online bills made in the office whose cash went into this counter's drawer.
create or replace function public.live_online()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  v_device uuid := (select d.id from public.current_device() d);
begin
  if v_biz is null then
    raise exception 'Only the shop can open this' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'config', app.online_config(v_biz),
    'published', (select coalesce(jsonb_agg(d.id), '[]') from public.designs d where d.business_id = v_biz and d.online and d.active),
    'orders', (select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'no', o.no, 'at', o.placed_at, 'name', o.name, 'mobile', o.mobile, 'method', o.method,
        'address', o.address, 'note', o.note, 'consent', o.consent, 'total', o.total, 'status', o.status, 'hold_location', o.hold_location, 'hold_until', o.hold_until,
        'lines', (select coalesce(jsonb_agg(jsonb_build_object('variant_id', l.variant_id, 'qty', l.qty, 'price', l.price)), '[]') from public.online_order_lines l where l.order_id = o.id),
        'lots', (select coalesce(jsonb_agg(jsonb_build_object('batch_id', h.batch_id, 'qty', h.qty)), '[]') from public.online_order_holds h where h.order_id = o.id),
        'events', (select coalesce(jsonb_agg(jsonb_build_object('at', e.at, 'status', e.status, 'staff_id', e.staff_id, 'note', e.note) order by e.id), '[]')
          from public.online_order_events e where e.order_id = o.id),
        'bill', (select jsonb_build_object('id', b.id, 'no', b.bill_no, 'cancelled', b.status = 'cancelled') from public.bills b
          where b.online_order_id = o.id order by b.billed_at desc limit 1)) order by o.placed_at desc), '[]')
      from (select * from public.online_orders x where x.business_id = v_biz
              and (x.status in ('new', 'accepted', 'out') or x.placed_at > now() - interval '45 days')
            order by (x.status in ('new', 'accepted', 'out')) desc, x.placed_at desc limit 500) y
      join public.online_orders o on o.id = y.id),
    'bills', case when v_device is null then '[]'::jsonb else
      (select coalesce(jsonb_agg(app.bill_json(b) order by b.billed_at desc), '[]')
       from public.bills b join public.shifts s on s.id = b.shift_id
       where b.business_id = v_biz and b.channel = 'online' and s.device_id = v_device and b.device_id <> v_device
         and (s.closed_at is null or s.opened_at >= now() - interval '45 days')) end);
end;
$$;

create or replace function public.save_online_settings(p jsonb)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
begin
  perform app.senior(v_biz, 'change the catalog');
  if coalesce(p ->> 'holdHours', '') !~ '^[0-9]{1,3}$' or (p ->> 'holdHours')::integer not between 1 and 168 then
    raise exception 'Keep pairs aside for 1 to 168 hours';
  end if;
  insert into public.module_settings (business_id, module, value)
  values (v_biz, 'online', jsonb_build_object('takingOrders', coalesce((p ->> 'takingOrders')::boolean, false), 'delivery', coalesce((p ->> 'delivery')::boolean, false),
    'deliveryNote', left(trim(coalesce(p ->> 'deliveryNote', '')), 200), 'holdHours', (p ->> 'holdHours')::integer))
  on conflict (business_id, module) do update set value = excluded.value;
end;
$$;

create or replace function public.publish_all_designs()
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  n integer;
begin
  perform app.senior(v_biz, 'change the catalog');
  update public.designs d set online = true
  where d.business_id = v_biz and d.active and not d.online
    and exists (select 1 from public.variants v where v.design_id = d.id and v.active and v.made_for_item is null);
  select count(*) into n from public.designs d where d.business_id = v_biz and d.active and d.online;
  if n = 0 then
    raise exception 'No design has been received yet';
  end if;
  return n;
end;
$$;

-- The bill series of the office, for bills made from a person's own login. Made at the first use. A
-- counter's series is never taken: that counter also numbers bills offline.
create or replace function public.office_series()
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  v uuid;
  n integer := 1;
begin
  perform app.senior(v_biz, 'make bills in the office');
  perform pg_advisory_xact_lock(hashtextextended('office:' || v_biz, 0));
  select id into v from public.devices where business_id = v_biz and approved and auth_user_id is null and series_prefix ~ '^OF[0-9]$' order by series_prefix limit 1;
  if v is not null then
    return v;
  end if;
  while exists (select 1 from public.devices where business_id = v_biz and series_prefix = 'OF' || n) loop
    n := n + 1;
  end loop;
  insert into public.devices (business_id, location_id, name, series_prefix, approved)
  select v_biz, l.id, 'Office bills', 'OF' || n, true from public.locations l where l.business_id = v_biz order by l.created_at, l.id limit 1
  returning id into v;
  return v;
end;
$$;

-- Two small changes to functions for visitors: the catalog also gives the shop's phone, and an order
-- carries an id made on the customer's phone, so pressing again after a lost answer orders once.
do $patch$
declare
  r record;
  v_body text;
begin
  for r in select * from (values
    ('public.online_catalog(uuid)', '''name'', b.name,', '''name'', b.name, ''phone'', b.settings ->> ''phone'','),
    ('public.place_online_order(jsonb)', 'v_id uuid := gen_random_uuid();', 'v_id uuid := coalesce((p ->> ''id'')::uuid, gen_random_uuid());'),
    ('public.place_online_order(jsonb)', 'perform pg_advisory_xact_lock(hashtextextended(''online:'' || v_business, 0));',
     'perform pg_advisory_xact_lock(hashtextextended(''online:'' || v_business, 0));
  select no into v_no from public.online_orders where id = v_id and business_id = v_business and mobile = v_mobile;
  if v_no is not null then
    return jsonb_build_object(''no'', v_no);
  end if;')
  ) as x (fn, before, after) loop
    v_body := pg_get_functiondef(r.fn::regprocedure);
    if length(v_body) - length(replace(v_body, r.before, '')) <> length(r.before) then
      raise exception '% is not the version this migration expects', r.fn;
    end if;
    execute replace(v_body, r.before, r.after);
  end loop;
end;
$patch$;

-- ---------------------------------------------------------------------------------------------
-- A manager's own login
-- ---------------------------------------------------------------------------------------------

-- The code is 16 of 32 letters and digits, 80 bits, so guessing is useless and a plain hash is enough.
-- No login reads this table; the code is shown once, to the owner who made it.
create table public.staff_invites (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  staff_id uuid not null,
  code_hash text not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '3 days',
  cancelled_at timestamptz,
  used_at timestamptz,
  used_by uuid,
  foreign key (business_id, staff_id) references public.staff (business_id, id)
);
alter table public.staff_invites enable row level security;
revoke all on public.staff_invites from public, anon, authenticated;

create or replace function app.code_hash(p_code text)
returns text
language sql immutable
as $$
  select encode(sha256(convert_to(upper(regexp_replace(coalesce(p_code, ''), '[^0-9A-Za-z]', '', 'g')), 'UTF8')), 'hex');
$$;

create or replace function app.log_invite(p_business uuid, p_staff uuid, p_what text)
returns void
language sql
as $$
  insert into public.audit_events (business_id, table_name, record_id, action, new_data, actor)
  values (p_business, 'staff_invites', p_staff::text, 'insert', jsonb_build_object('what', p_what), auth.uid());
$$;

-- A new code takes the place of an older one. Returns {code, expires_at}.
create or replace function public.invite_staff(p_staff uuid)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  v_person public.staff%rowtype;
  v_bytes bytea := sha256(uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid()));
  v_code text;
  v_until timestamptz;
begin
  perform app.owner(v_biz, 'give a login');
  select * into v_person from public.staff where id = p_staff and business_id = v_biz for update;
  if not found or not v_person.active then
    raise exception 'This person is not in the staff list';
  end if;
  if v_person.role <> 'manager' then
    raise exception 'The app opens for the owner and managers only. Make this person a manager first.';
  end if;
  if v_person.user_id is not null then
    raise exception '% already has a login', v_person.name;
  end if;
  update public.staff_invites set cancelled_at = now() where staff_id = v_person.id and used_at is null and cancelled_at is null;
  select string_agg(substr('23456789ABCDEFGHJKLMNPQRSTUVWXYZ', get_byte(v_bytes, i) % 32 + 1, 1), '' order by i) into v_code from generate_series(0, 15) i;
  insert into public.staff_invites (business_id, staff_id, code_hash) values (v_biz, v_person.id, app.code_hash(v_code)) returning expires_at into v_until;
  perform app.log_invite(v_biz, v_person.id, 'code made');
  return jsonb_build_object('code', regexp_replace(v_code, '(.{4})(?=.)', '\1-', 'g'), 'expires_at', v_until);
end;
$$;

create or replace function public.open_invites()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
begin
  perform app.owner(v_biz, 'see the codes');
  return (select coalesce(jsonb_agg(jsonb_build_object('staff_id', i.staff_id, 'expires_at', i.expires_at)), '[]') from public.staff_invites i
          where i.business_id = v_biz and i.used_at is null and i.cancelled_at is null and i.expires_at > now());
end;
$$;

create or replace function public.cancel_invite(p_staff uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
begin
  perform app.owner(v_biz, 'take a code back');
  update public.staff_invites set cancelled_at = now() where business_id = v_biz and staff_id = p_staff and used_at is null and cancelled_at is null;
  if found then
    perform app.log_invite(v_biz, p_staff, 'code taken back');
  end if;
end;
$$;

-- The person who has the code, from their own new login. One answer for every wrong code, so nothing
-- is learned by trying.
create or replace function public.redeem_invite(p_code text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  i public.staff_invites%rowtype;
  v_person public.staff%rowtype;
begin
  if v_uid is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  if coalesce((nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'is_anonymous')::boolean, false)
     or exists (select 1 from public.devices where auth_user_id = v_uid) then
    raise exception 'Sign in with your own e-mail to use a code' using errcode = '42501';
  end if;
  select * into i from public.staff_invites where code_hash = app.code_hash(p_code) for update;
  -- The answer was lost and the person tries again.
  if i.used_by = v_uid and exists (select 1 from public.business_members where business_id = i.business_id and user_id = v_uid) then
    return;
  end if;
  if exists (select 1 from public.business_members where user_id = v_uid) then
    raise exception 'This login already belongs to a shop. Use another e-mail for this one.';
  end if;
  if i.id is not null then
    select * into v_person from public.staff where id = i.staff_id for update;
  end if;
  if i.id is null or i.used_at is not null or i.cancelled_at is not null or i.expires_at <= now()
     or not v_person.active or v_person.role <> 'manager' or v_person.user_id is not null then
    raise exception 'This code is wrong, used or too old. Ask the owner for a new one.';
  end if;
  update public.staff_invites set used_at = now(), used_by = v_uid where id = i.id;
  insert into public.business_members (business_id, user_id, role) values (i.business_id, v_uid, 'manager');
  update public.staff set user_id = v_uid where id = v_person.id;
  perform app.log_invite(i.business_id, v_person.id, 'code used');
end;
$$;

-- A manager who leaves, or is no longer a manager, or whose login is taken away, is out at once: being
-- a member is enough to read the shop. The owner's own login never ends this way.
create or replace function public.end_manager_login()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if old.user_id is not null
     and (not new.active or new.role not in ('owner', 'manager') or new.user_id is distinct from old.user_id) then
    delete from public.business_members where business_id = old.business_id and user_id = old.user_id and role = 'manager';
    if found and new.user_id is not distinct from old.user_id then
      new.user_id := null;
    end if;
  end if;
  if not new.active or new.role <> 'manager' then
    update public.staff_invites set cancelled_at = now() where staff_id = new.id and used_at is null and cancelled_at is null;
  end if;
  return new;
end;
$$;
create trigger staff_end_manager_login before update of active, role, user_id on public.staff
  for each row execute function public.end_manager_login();

create or replace function public.remove_staff_login(p_staff uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  v_user uuid;
begin
  perform app.owner(v_biz, 'take a login away');
  select user_id into v_user from public.staff where id = p_staff and business_id = v_biz for update;
  if exists (select 1 from public.business_members where business_id = v_biz and user_id = v_user and role = 'owner') then
    raise exception 'The owner''s login cannot be taken away here';
  end if;
  update public.staff set user_id = null where id = p_staff and business_id = v_biz;
end;
$$;

-- ---------------------------------------------------------------------------------------------

do $$
declare
  f regprocedure;
begin
  foreach f in array array[
    'public.live_points()', 'public.live_customers()', 'public.customer_profile(uuid)', 'public.save_customer(jsonb)', 'public.start_campaign(jsonb)',
    'public.send_campaign_message(uuid, uuid)', 'public.export_customer_data(uuid)', 'public.live_team()', 'public.team_month(date)',
    'public.punch(uuid, text, uuid)', 'public.correct_attendance(jsonb)', 'public.mark_rest_present(jsonb)', 'public.set_staff_target(uuid, date, bigint)',
    'public.save_team_rules(jsonb)', 'public.live_online()', 'public.save_online_settings(jsonb)', 'public.publish_all_designs()', 'public.office_series()',
    'public.invite_staff(uuid)', 'public.open_invites()', 'public.cancel_invite(uuid)', 'public.redeem_invite(text)', 'public.remove_staff_login(uuid)'
  ]::regprocedure[] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  revoke all on function public.end_manager_login() from public, anon, authenticated;
end;
$$;
