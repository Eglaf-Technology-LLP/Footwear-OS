-- Footwear OS: vendor payments, accounts, GST, reports and the full download on the live screens.
--
-- A device holds only recent papers, so these functions give the papers or the book entries of any
-- period, complete. The app adds nothing to them. All refuse a counter.
--   * shop_books(from, until): the accounts, straight from book_lines. Owner only.
--   * shop_papers(from, until): bills, returns and shifts. A manager gets them without cost.
--   * vendor_accounts(), accounts_desk(), gst_places(), reports_desk(), backup_info(): what the screens
--     need besides a period.
--   * save_bank_lines(), clear_bank_lines(): the bank statement.
--   * shop_backup(): every table of the shop. Owner only.
-- Periods are [from, until). The app sends the start of the first day and of the day after the last.

-- What an entry of the books is called on the screen, the same words as src/data/books.ts.
create or replace function app.entry_text(p_source uuid, p_kind text)
returns text
language sql stable
as $$
  select case p_kind
    when 'sale' then (select 'Bill ' || b.bill_no from public.bills b where b.id = p_source)
    when 'return' then (select 'Return ' || r.return_no || ' on bill ' || b.bill_no from public.sales_returns r join public.bills b on b.id = r.bill_id where r.id = p_source)
    when 'shift' then 'Cash difference at shift close'
    else coalesce(
      (select v.note from public.vouchers v where v.id = p_source),
      (select 'Lot ' || p.lot_no || coalesce(', bill ' || p.vendor_bill_no, '') from public.purchases p where p.id = p_source),
      (select 'Counter cash ' || c.kind || ': ' || c.reason from public.cash_movements c where c.id = p_source),
      case p_kind when 'stock' then 'Stock count' else p_kind end)
  end;
$$;

-- May "Reverse" be pressed on this entry? The same rules as reverse_entry().
create or replace function app.reversal_state(v public.vouchers)
returns text
language sql stable
as $$
  select case
    when v.id is null then 'not_here'
    when v.reverses is not null then 'is_reversal'
    when exists (select 1 from public.vouchers x where x.reverses = v.id) then 'reversed'
    when v.kind in ('stock', 'purchase') or (v.kind = 'journal' and v.sorts_cash is null)
      or exists (select 1 from public.voucher_lines l where l.voucher_id = v.id
        and l.account in ('salary', 'staff_advance', 'stock', 'karigar_advance', 'customer_advance', 'commission', 'stock_loss')) then 'not_here'
    else 'open'
  end;
$$;

create or replace function app.check_period(p_from timestamptz, p_until timestamptz)
returns void
language plpgsql immutable
as $$
begin
  if p_from is null or p_until is null or p_from >= p_until then
    raise exception 'Choose both dates';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Accounts
-- ---------------------------------------------------------------------------------------------

-- opening: what stood in every account, by person, before the period. entries: all of the period.
create or replace function public.shop_books(p_from timestamptz, p_until timestamptz)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
begin
  perform app.owner(v_biz, 'see the accounts');
  perform app.check_period(p_from, p_until);
  return jsonb_build_object(
    'stamp', app.shop_stamp(v_biz),
    'opening', (select coalesce(jsonb_agg(jsonb_build_object('account', x.account, 'party_id', x.party, 'amount', x.amount)), '[]')
      from (select l.account, coalesce(l.party_id, l.staff_id) as party, sum(l.amount)::bigint as amount
            from public.book_lines l where l.business_id = v_biz and l.at < p_from group by 1, 2 having sum(l.amount) <> 0) x),
    'entries', (
      with e as (
        select l.source_id, l.kind, min(l.at) as at,
               jsonb_agg(jsonb_build_object('account', l.account, 'amount', l.amount, 'party_id', coalesce(l.party_id, l.staff_id)) order by l.amount < 0, l.account) as lines
        from public.book_lines l where l.business_id = v_biz and l.at >= p_from and l.at < p_until
        group by 1, 2
      )
      select coalesce(jsonb_agg(jsonb_build_object('id', e.source_id, 'at', e.at, 'kind', e.kind, 'text', app.entry_text(e.source_id, e.kind),
          'ref_id', case when v.id is null then e.source_id else v.ref_id end, 'staff_id', v.staff_id, 'state', app.reversal_state(v),
          'drawer', exists (select 1 from public.cash_movements c where c.voucher_id = v.id),
          'references', case when e.kind = 'sale' then
            (select jsonb_agg(y.reference) from public.payments y where y.bill_id = e.source_id and y.reference is not null) end,
          'lines', e.lines) order by e.at, e.source_id), '[]')
      from e left join public.vouchers v on v.id = e.source_id)
  );
end;
$$;

-- The cash each open drawer should have now.
create or replace function app.drawers(p_business uuid)
returns jsonb
language sql stable
as $$
  select coalesce(jsonb_agg(jsonb_build_object('device_id', s.device_id, 'name', d.name, 'cash', app.drawer_cash(s.id)) order by d.name), '[]')
  from public.shifts s join public.devices d on d.id = s.device_id
  where s.business_id = p_business and s.closed_at is null;
$$;

create or replace function public.accounts_desk()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
begin
  perform app.owner(v_biz, 'see the accounts');
  return jsonb_build_object(
    'drawers', app.drawers(v_biz),
    -- Counter cash that no entry has put under a heading yet, however old.
    'unsorted', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'shift_id', c.shift_id, 'kind', c.kind, 'amount', c.amount, 'reason', c.reason,
        'staff_id', c.staff_id, 'at', c.created_at) order by c.created_at desc), '[]')
      from public.cash_movements c
      where c.business_id = v_biz and c.voucher_id is null and not exists (
        select 1 from public.vouchers v where v.sorts_cash = c.id and not exists (select 1 from public.vouchers x where x.reverses = v.id))),
    'bank', (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'day', b.day, 'text', b.description, 'amount', b.amount) order by b.day, b.id), '[]')
      from public.bank_statement_lines b where b.business_id = v_biz)
  );
end;
$$;

-- p_lines: [{id, day, text, amount}]. Overlapping files add only what is new. Returns how many were new.
create or replace function public.save_bank_lines(p_lines jsonb)
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  v_new integer;
begin
  perform app.owner(v_biz, 'add bank lines');
  insert into public.bank_statement_lines (business_id, id, day, description, amount)
  select v_biz, l ->> 'id', (l ->> 'day')::date, l ->> 'text', (l ->> 'amount')::bigint from jsonb_array_elements(p_lines) l
  on conflict (business_id, id) do nothing;
  get diagnostics v_new = row_count;
  return v_new;
end;
$$;

create or replace function public.clear_bank_lines()
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
begin
  perform app.owner(v_biz, 'remove bank lines');
  delete from public.bank_statement_lines where business_id = v_biz;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Papers of a period, for GST, reports and lists
-- ---------------------------------------------------------------------------------------------

create or replace function app.without_cost(p jsonb)
returns jsonb
language sql immutable
as $$
  select p || jsonb_build_object('lines', (select jsonb_agg(l - 'landed_cost' order by n) from jsonb_array_elements(p -> 'lines') with ordinality as x (l, n)));
$$;

-- bills: made or cancelled in the period, and the older ones of its returns. money: expenses and GST paid,
-- by account. debts: what each buyer owes today and the age of the oldest part, by the rule of
-- src/domain/ageing.ts.
create or replace function public.shop_papers(p_from timestamptz, p_until timestamptz)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  v_me public.staff%rowtype := app.senior(v_biz, 'see the reports');
  v_cost boolean := v_me.role = 'owner';
begin
  perform app.check_period(p_from, p_until);
  return jsonb_build_object(
    'stamp', app.shop_stamp(v_biz),
    'bills', (select coalesce(jsonb_agg(case when v_cost then app.bill_json(b) else app.without_cost(app.bill_json(b)) end order by b.billed_at desc, b.id), '[]')
      from public.bills b
      where b.business_id = v_biz
        and ((b.billed_at >= p_from and b.billed_at < p_until) or (b.cancelled_at >= p_from and b.cancelled_at < p_until)
             or b.id in (select r.bill_id from public.sales_returns r where r.business_id = v_biz and r.returned_at >= p_from and r.returned_at < p_until))),
    'returns', (select coalesce(jsonb_agg(case when v_cost then app.return_json(r) else app.without_cost(app.return_json(r)) end order by r.returned_at desc, r.id), '[]')
      from public.sales_returns r where r.business_id = v_biz and r.returned_at >= p_from and r.returned_at < p_until),
    'shifts', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'device_id', s.device_id, 'opened_by', s.opened_by, 'opened_at', s.opened_at,
        'opening_float', s.opening_float, 'closed_by', s.closed_by, 'closed_at', s.closed_at, 'note_counts', s.note_counts, 'coins', s.coins,
        'expected', s.expected, 'counted', s.counted, 'difference', s.difference) order by s.opened_at desc), '[]')
      from public.shifts s where s.business_id = v_biz and (s.closed_at is null or (s.closed_at >= p_from and s.closed_at < p_until))),
    'money', (select coalesce(jsonb_agg(jsonb_build_object('id', l.source_id, 'at', l.at, 'kind', l.kind, 'account', l.account, 'amount', l.amount,
        -- The vendor stands on another line of the same entry; a lot paid before the books started has it only on the lot.
        'party_id', case when l.account = 'gst_input' then coalesce(
          (select p.vendor_id from public.purchases p where p.id = l.source_id),
          (select x.party_id from public.voucher_lines x where x.voucher_id = l.source_id and x.party_id is not null limit 1)) end)
        order by l.at, l.source_id), '[]')
      from public.book_lines l
      where l.business_id = v_biz and l.at >= p_from and l.at < p_until
        and l.account in ('gst_input', 'rent', 'electricity', 'transport', 'other_expense', 'salary', 'commission')),
    'debts', (
      with entries as (
        select l.party_id, l.source_id, min(l.at) as at, sum(l.amount) as net
        from public.book_lines l where l.business_id = v_biz and l.account = 'debtors' group by 1, 2
      ), runs as (
        select e.party_id, e.at, greatest(e.net, 0) as debit, sum(greatest(e.net, 0)) over (partition by e.party_id order by e.at, e.source_id) as upto,
               sum(greatest(-e.net, 0)) over (partition by e.party_id) as paid, sum(e.net) over (partition by e.party_id) as owed
        from entries e
      )
      select coalesce(jsonb_agg(jsonb_build_object('party_id', x.party_id, 'owed', x.owed, 'days', x.days)), '[]')
      from (select r.party_id, max(r.owed)::bigint as owed,
                   coalesce(max(greatest(0, floor(extract(epoch from now() - r.at) / 86400))) filter (where r.debit > 0 and r.upto > r.paid), 0)::integer as days
            from runs r group by 1 having max(r.owed) <> 0) x),
    'drawers', app.drawers(v_biz),
    -- Customers deleted on request are not in the shop's list, but their bills still need the state.
    'erased', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'kind', p.kind, 'name', p.name, 'state_code', p.state_code)), '[]')
      from public.parties p where p.business_id = v_biz and p.erased_at is not null)
  );
end;
$$;

create or replace function public.reports_desk()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  v_me public.staff%rowtype := app.senior(v_biz, 'see the reports');
begin
  return (
    select jsonb_build_object('pairs', coalesce(sum(w.qty), 0)) || case when v_me.role = 'owner' then
      jsonb_build_object('cost', coalesce(sum(w.qty * b.landed_cost), 0)) else '{}' end
    from public.stock_on_the_way w join public.batches b on b.id = w.batch_id where w.business_id = v_biz);
end;
$$;

-- Address, town and PIN code for e-invoices, of our firms and of buyers with a GSTIN.
create or replace function public.gst_places()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
begin
  perform app.owner(v_biz, 'see the GST papers');
  return jsonb_build_object(
    'firms', (select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'address', f.address, 'city', f.city, 'pin', f.pin_code)), '[]')
      from public.firms f where f.business_id = v_biz),
    'parties', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'address', p.address, 'city', p.city, 'pin', p.pin_code)), '[]')
      from public.parties p where p.business_id = v_biz and p.gstin is not null));
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Vendor payments
-- ---------------------------------------------------------------------------------------------

-- Every entry in the accounts of vendors and karigars since the start, but only their own lines of it.
create or replace function public.vendor_accounts()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
begin
  perform app.senior(v_biz, 'see vendor payments');
  return jsonb_build_object(
    'entries', (
      with e as (
        select l.source_id, l.kind, min(l.at) as at, jsonb_agg(jsonb_build_object('account', l.account, 'amount', l.amount, 'party_id', l.party_id)) as lines
        from public.book_lines l
        where l.business_id = v_biz and (l.account in ('creditors', 'charges_payable') or (l.account = 'karigar_advance' and l.party_id is not null))
        group by 1, 2
      )
      select coalesce(jsonb_agg(jsonb_build_object('id', e.source_id, 'at', e.at, 'kind', e.kind, 'text', app.entry_text(e.source_id, e.kind),
          'ref_id', case when v.id is null then e.source_id else v.ref_id end, 'lines', e.lines) order by e.at, e.source_id), '[]')
      from e left join public.vouchers v on v.id = e.source_id),
    -- Entries that only take our own material out of a karigar's lot.
    'corrections', (select coalesce(jsonb_agg(r.voucher_id), '[]') from public.karigar_receipts r
      where r.business_id = v_biz and r.voucher_id is not null and r.purchase_id is not null),
    -- The wage of one pair, for lots a karigar made: that is what goes back when a pair is returned.
    'wages', (select coalesce(jsonb_object_agg(b.id, least(b.landed_cost, coalesce((
          select min(l.rate) from public.karigar_job_lines l join public.variants v on v.id = b.variant_id
          where l.job_id = r.job_id and l.design_id = v.design_id and lower(l.size) = lower(v.size) and lower(l.colour) = lower(v.colour)), b.landed_cost))), '{}')
      from public.karigar_receipts r join public.batches b on b.purchase_id = r.purchase_id where r.business_id = v_biz),
    'terms', (select coalesce(jsonb_object_agg(p.id, jsonb_build_object('msme', p.msme, 'agreement', p.written_agreement)), '{}')
      from public.parties p where p.business_id = v_biz and p.msme),
    'notes', (select coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'no', n.no, 'at', n.noted_at, 'by', n.staff_id, 'vendor_id', n.vendor_id,
        'purchase_id', n.purchase_id, 'lot_no', p.lot_no, 'goods', n.goods, 'gst', n.gst, 'total', n.total, 'lost', n.lost, 'reason', n.reason,
        'lines', (select jsonb_agg(jsonb_build_object('batch_id', l.batch_id, 'qty', l.qty, 'landed_cost', l.landed_cost) order by l.batch_id)
          from public.debit_note_lines l where l.note_id = n.id)) order by n.no desc), '[]')
      from public.debit_notes n join public.purchases p on p.id = n.purchase_id where n.business_id = v_biz)
  );
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- The full download
-- ---------------------------------------------------------------------------------------------

-- Tables of the shop: every one with a business_id, so a later one is not forgotten. Left out: who may
-- log in.
create or replace function app.shop_tables()
returns setof text
language sql stable
as $$
  select c.relname::text from pg_class c
  join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
  join pg_attribute a on a.attrelid = c.oid and a.attname = 'business_id' and not a.attisdropped
  where c.relkind = 'r' and c.relname <> 'business_members'
  order by 1;
$$;

create or replace function public.backup_info()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
begin
  perform app.owner(v_biz, 'take a copy of the shop');
  return jsonb_build_object(
    'bills', (select count(*) from public.bills where business_id = v_biz),
    'returns', (select count(*) from public.sales_returns where business_id = v_biz),
    'designs', (select count(*) from public.designs where business_id = v_biz),
    'lots', (select count(*) from public.purchases where business_id = v_biz),
    'parties', (select count(*) from public.parties where business_id = v_biz and erased_at is null),
    'entries', (select count(*) from public.vouchers where business_id = v_biz));
end;
$$;

-- All rows of all tables, from one moment. PIN hashes and login ids are never in it, also not in the
-- change history. Photos are large, so the app asks for them with design_photos() and adds them.
create or replace function public.shop_backup()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  v_hide constant text[] := array['pin_salt', 'pin_hash', 'user_id', 'auth_user_id', 'actor'];
  v_tables jsonb := '{}';
  v_rows jsonb;
  t text;
begin
  perform app.owner(v_biz, 'take a copy of the shop');
  for t in select app.shop_tables() loop
    execute format('select coalesce(jsonb_agg(to_jsonb(x) - $2), ''[]'') from public.%I x where x.business_id = $1 %s', t,
      -- The history of a customer deleted on request stays out as well.
      case when t = 'audit_events' then 'and x.table_name <> ''business_members'' and not (x.table_name = ''parties'' and exists (
        select 1 from public.parties p where p.id::text = x.record_id and p.erased_at is not null))' else '' end)
    into v_rows using v_biz, v_hide || case when t = 'designs' then array['photos'] else '{}'::text[] end;
    if t = 'audit_events' then
      select coalesce(jsonb_agg(r || jsonb_build_object(
          'old_data', case when jsonb_typeof(r -> 'old_data') = 'object' then (r -> 'old_data') - v_hide end,
          'new_data', case when jsonb_typeof(r -> 'new_data') = 'object' then (r -> 'new_data') - v_hide end)), '[]')
      into v_rows from jsonb_array_elements(v_rows) r;
    end if;
    v_tables := v_tables || jsonb_build_object(t, v_rows);
  end loop;
  return jsonb_build_object(
    'made_at', now(),
    'business', (select to_jsonb(b) from public.businesses b where b.id = v_biz),
    'tables', v_tables);
end;
$$;

revoke all on function public.shop_books(timestamptz, timestamptz), public.accounts_desk(), public.save_bank_lines(jsonb), public.clear_bank_lines(),
  public.shop_papers(timestamptz, timestamptz), public.reports_desk(), public.gst_places(), public.vendor_accounts(), public.backup_info(),
  public.shop_backup() from public, anon;
grant execute on function public.shop_books(timestamptz, timestamptz), public.accounts_desk(), public.save_bank_lines(jsonb), public.clear_bank_lines(),
  public.shop_papers(timestamptz, timestamptz), public.reports_desk(), public.gst_places(), public.vendor_accounts(), public.backup_info(),
  public.shop_backup() to authenticated;
