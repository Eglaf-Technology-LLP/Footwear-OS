-- Footwear OS: server functions for returns, udhaar, points, offers and every movement of money.
--
-- Rules for all functions from here on:
--   * A public function is what a login may call. Everything shared sits in the schema "app", which
--     no client can reach.
--   * The caller decides nothing about identity: a person's login is that person, and a counter
--     device names the staff member whose PIN is active. Anything that needs the owner or a manager
--     needs their own login, not a counter with their PIN.
--   * The id of a new paper comes from the caller. Sending the same paper twice returns the first.
--   * Limits (udhaar, advance, points, drawer cash) are read while the party or shift row is locked,
--     so two people cannot both use the last of it.

create schema if not exists app;
revoke all on schema app from public;

-- ---------------------------------------------------------------------------------------------
-- Columns the functions need
-- ---------------------------------------------------------------------------------------------

alter table public.vouchers
  add column reverses uuid,
  -- Counter cash in or out that this entry puts under a heading.
  add column sorts_cash uuid,
  add foreign key (business_id, reverses) references public.vouchers (business_id, id),
  add foreign key (business_id, sorts_cash) references public.cash_movements (business_id, id);
create unique index vouchers_reversed_once on public.vouchers (reverses) where reverses is not null;
create index vouchers_sorts_cash on public.vouchers (sorts_cash) where sorts_cash is not null;

-- ---------------------------------------------------------------------------------------------
-- The books: every bill, return, lot, count and shift as debit and credit, with the stored entries.
-- The same rules as src/data/books.ts. A cancelled bill leaves no entry.
-- ---------------------------------------------------------------------------------------------

create view public.book_lines with (security_invoker = true) as
with bill_cost as (
  select l.bill_id, sum(l.landed_cost * l.qty)::bigint as cost from public.bill_lines l group by l.bill_id
), bill_paid as (
  select p.bill_id, sum(p.amount)::bigint as paid from public.payments p group by p.bill_id
), lot_value as (
  select b.purchase_id, sum(b.landed_cost * b.qty_received)::bigint as value from public.batches b group by b.purchase_id
), lots as (
  select p.business_id, p.id, p.created_at, p.gst, p.vendor_id, coalesce(v.value, 0) as value,
         least(coalesce(v.value, 0), p.freight + p.packing + p.other_charges) as charges,
         (p.kind = 'opening' or p.settled or p.vendor_id is null) as own
  from public.purchases p left join lot_value v on v.purchase_id = p.id
)
select x.business_id, x.at, x.kind, x.source_id, x.account, x.amount, x.party_id, x.staff_id
from (
  select v.business_id, v.at, v.kind, v.id as source_id, l.account, l.amount, l.party_id, l.staff_id
  from public.vouchers v join public.voucher_lines l on l.voucher_id = v.id
  -- Bills
  union all
  select b.business_id, b.billed_at, 'sale', b.id,
         case p.mode when 'cash' then 'cash' when 'credit_note' then 'credit_notes' when 'advance' then 'customer_advance'
                     when 'loyalty' then 'loyalty' else 'bank' end,
         p.amount, case when p.mode = 'advance' then b.customer_id end, null
  from public.bills b join public.payments p on p.bill_id = b.id where b.status <> 'cancelled'
  union all
  select b.business_id, b.billed_at, 'sale', b.id, e.account, e.amount, e.party_id, null
  from public.bills b
  join bill_cost c on c.bill_id = b.id
  left join bill_paid d on d.bill_id = b.id
  cross join lateral (values
    ('debtors', b.total - coalesce(d.paid, 0), b.customer_id), ('sales', -b.taxable, null::uuid), ('gst_output', -b.tax, null),
    ('round_off', -b.round_off, null), ('cogs', c.cost, null), ('stock', -c.cost, null)
  ) as e (account, amount, party_id)
  where b.status <> 'cancelled'
  -- Returns
  union all
  select r.business_id, r.returned_at, 'return', r.id, e.account, e.amount, e.party_id, null
  from public.sales_returns r
  join public.bills b on b.id = r.bill_id
  cross join lateral (values
    ('sales', r.taxable, null::uuid), ('gst_output', r.tax, null), ('round_off', r.total - r.taxable - r.tax, null),
    (case r.settle when 'cash' then 'cash' when 'upi' then 'bank' when 'credit' then 'debtors' else 'credit_notes' end,
     -r.total, case when r.settle = 'credit' then b.customer_id end)
  ) as e (account, amount, party_id)
  union all
  select r.business_id, r.returned_at, 'return', r.id, e.account, e.amount, null, null
  from public.sales_returns r
  join public.sales_return_lines l on l.return_id = r.id
  cross join lateral (values
    -- A damaged pair does not go back on the shelf, so its cost is a loss.
    (case when l.damaged then 'stock_loss' else 'stock' end, l.landed_cost * l.qty), ('cogs', -l.landed_cost * l.qty)
  ) as e (account, amount)
  -- Lots. Old stock and lots from before the books started are the owner's own capital.
  union all
  select p.business_id, p.created_at, 'purchase', p.id, e.account, e.amount, e.party_id, null
  from lots p
  cross join lateral (values
    ('stock', p.value, null::uuid), ('gst_input', p.gst, null),
    (case when p.own then 'capital' else 'creditors' end, -(p.value - case when p.own then 0 else p.charges end) - p.gst,
     case when p.own then null else p.vendor_id end),
    ('charges_payable', case when p.own then 0 else -p.charges end, null)
  ) as e (account, amount, party_id)
  -- Counts
  union all
  select c.business_id, c.counted_at, 'stock', c.id, e.account, e.amount, null, null
  from public.stock_counts c
  join public.stock_count_lines l on l.count_id = c.id
  cross join lateral (values ('stock', l.value), ('stock_loss', -l.value)) as e (account, amount)
  -- Shifts and counter cash
  union all
  select s.business_id, s.closed_at, 'shift', s.id, e.account, e.amount, null, null
  from public.shifts s
  cross join lateral (values ('cash', s.difference), ('cash_difference', -s.difference)) as e (account, amount)
  where s.closed_at is not null
  union all
  select c.business_id, c.created_at, 'journal', c.id, e.account, case c.kind when 'in' then e.amount else -e.amount end, null, null
  from public.cash_movements c
  cross join lateral (values ('cash', c.amount), ('counter_cash', -c.amount)) as e (account, amount)
  where c.voucher_id is null -- otherwise already in the books as a receipt, payment or expense
) x
where x.amount <> 0;

revoke all on public.book_lines from anon, authenticated;
grant select on public.book_lines to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Who is acting
-- ---------------------------------------------------------------------------------------------

create or replace function app.actor(p_business uuid, p_staff uuid default null)
returns public.staff
language plpgsql stable
as $$
declare
  v public.staff%rowtype;
  v_role text := public.member_role(p_business);
begin
  if v_role = 'device' then
    if (select d.business_id from public.current_device() d) is distinct from p_business then
      raise exception 'This counter is not approved' using errcode = '42501';
    end if;
    select * into v from public.staff where id = p_staff and business_id = p_business and active;
  elsif v_role in ('owner', 'manager') then
    select * into v from public.staff where user_id = auth.uid() and business_id = p_business and active;
  end if;
  if v.id is null then
    raise exception 'Unknown or inactive staff member' using errcode = '42501';
  end if;
  return v;
end;
$$;

-- The owner or a manager from their own login. The role is the lower of the login's and the person's.
create or replace function app.senior(p_business uuid, p_what text)
returns public.staff
language plpgsql stable
as $$
declare
  v public.staff%rowtype;
  v_role text := public.member_role(p_business);
begin
  if v_role in ('owner', 'manager') then
    select * into v from public.staff
    where user_id = auth.uid() and business_id = p_business and active and role in ('owner', 'manager');
  end if;
  if v.id is null then
    raise exception 'Only the owner or a manager can %, from their own login', p_what using errcode = '42501';
  end if;
  if v_role = 'manager' then
    v.role := 'manager';
  end if;
  return v;
end;
$$;

create or replace function app.owner(p_business uuid, p_what text)
returns public.staff
language plpgsql stable
as $$
declare
  v public.staff%rowtype;
begin
  if public.member_role(p_business) = 'owner' then
    select * into v from public.staff where user_id = auth.uid() and business_id = p_business and active and role = 'owner';
  end if;
  if v.id is null then
    raise exception 'Only the owner can %, from their own login', p_what using errcode = '42501';
  end if;
  return v;
end;
$$;

create or replace function app.need_reason(p_text text)
returns text
language plpgsql immutable
as $$
begin
  if length(trim(coalesce(p_text, ''))) < 3 then
    raise exception 'Give a reason';
  end if;
  return trim(p_text);
end;
$$;

-- Financial year in India: 1 Apr 2026 to 31 Mar 2027 is "2627".
create or replace function app.fy(p_at timestamptz)
returns text
language sql immutable
as $$
  select lpad((y % 100)::text, 2, '0') || lpad(((y + 1) % 100)::text, 2, '0')
  from (select extract(year from public.ist_day(p_at) - interval '3 months')::integer as y) x;
$$;

-- The next number of a series, for papers numbered by the server. Always 16 characters.
create or replace function app.next_number(p_business uuid, p_prefix text, p_at timestamptz)
returns text
language plpgsql
as $$
declare
  v_fy text := app.fy(p_at);
begin
  return p_prefix || '/' || v_fy || '/'
      || lpad(public.bump_counter(p_business, 'series:' || p_prefix || '/' || v_fy)::text, 10 - length(p_prefix), '0');
end;
$$;

-- An office series: a device row that no login uses, for invoices made by a manager's own login.
-- A counter numbers its own bills offline, so nobody else may use its series.
create or replace function app.office_device(p_business uuid, p_device uuid)
returns public.devices
language plpgsql stable
as $$
declare
  v public.devices%rowtype;
begin
  select * into v from public.devices
  where id = p_device and business_id = p_business and approved and auth_user_id is null;
  if not found then
    raise exception 'Choose an office invoice series; a counter''s own series is only for that counter';
  end if;
  return v;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Balances
-- ---------------------------------------------------------------------------------------------

-- Positive: they owe us. Negative: we owe them.
create or replace function app.balance(p_business uuid, p_account text, p_party uuid, p_staff uuid default null)
returns bigint
language sql stable
as $$
  select coalesce(sum(l.amount), 0)::bigint from public.book_lines l
  where l.business_id = p_business and l.account = p_account
    and l.party_id is not distinct from p_party and l.staff_id is not distinct from p_staff;
$$;

create or replace function app.lock_party(p_business uuid, p_party uuid, variadic p_kinds text[])
returns public.parties
language plpgsql
as $$
declare
  v public.parties%rowtype;
begin
  select * into v from public.parties
  where id = p_party and business_id = p_business and kind = any (p_kinds) and erased_at is null for update;
  if not found then
    raise exception 'Choose the %', array_to_string(p_kinds, ' or ');
  end if;
  return v;
end;
$$;

-- One point for every ₹100 paid at retail; one point is worth ₹1. The part paid with points earns none.
create or replace function app.points(p_business uuid, p_customer uuid)
returns bigint
language sql stable
as $$
  with b as (
    select b.total, coalesce((select sum(p.amount) from public.payments p where p.bill_id = b.id and p.mode = 'loyalty'), 0) as used
    from public.bills b
    where b.business_id = p_business and b.customer_id = p_customer and b.status <> 'cancelled' and b.channel <> 'wholesale'
  ), r as (
    select coalesce(sum(r.total), 0) as total from public.sales_returns r
    join public.bills b on b.id = r.bill_id
    where b.business_id = p_business and b.customer_id = p_customer
  )
  select greatest(0, greatest(0, floor((coalesce(sum(b.total - b.used), 0) - (select total from r)) / 10000)) - coalesce(sum(b.used), 0) / 100)::bigint
  from b;
$$;

-- What should be in the drawer now.
create or replace function app.drawer_cash(p_shift uuid)
returns bigint
language sql stable
as $$
  select (s.opening_float
    + coalesce((select sum(p.amount) from public.payments p join public.bills b on b.id = p.bill_id
                where b.shift_id = s.id and p.mode = 'cash' and b.status <> 'cancelled'), 0)
    - coalesce((select sum(r.total) from public.sales_returns r where r.shift_id = s.id and r.settle = 'cash'), 0)
    + coalesce((select sum(case c.kind when 'in' then c.amount else -c.amount end) from public.cash_movements c where c.shift_id = s.id), 0))::bigint
  from public.shifts s where s.id = p_shift;
$$;

-- An open shift, locked. A counter may use only its own.
create or replace function app.lock_shift(p_business uuid, p_shift uuid)
returns public.shifts
language plpgsql
as $$
declare
  v public.shifts%rowtype;
  v_device public.devices%rowtype := public.current_device();
begin
  select * into v from public.shifts where id = p_shift and business_id = p_business and closed_at is null for update;
  if not found or (v_device.id is not null and v.device_id <> v_device.id) then
    raise exception 'Open the shift first: this cash goes through the counter drawer';
  end if;
  return v;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Writing entries
-- ---------------------------------------------------------------------------------------------

-- lines: [{account, amount, party_id, staff_id}]. Zero lines are left out. Returns null when nothing is left.
create or replace function app.post_voucher(
  p_business uuid, p_staff uuid, p_kind text, p_note text, p_ref uuid, p_lines jsonb,
  p_id uuid default null, p_ref_no text default null
)
returns uuid
language plpgsql
as $$
declare
  v_id uuid := coalesce(p_id, gen_random_uuid());
begin
  if not exists (select 1 from jsonb_array_elements(p_lines) l where (l ->> 'amount')::bigint <> 0) then
    return null;
  end if;
  insert into public.vouchers (id, business_id, kind, note, ref_id, ref_no, staff_id)
  values (v_id, p_business, p_kind, p_note, p_ref, p_ref_no, p_staff);
  insert into public.voucher_lines (business_id, voucher_id, account, amount, party_id, staff_id)
  select p_business, v_id, l ->> 'account', (l ->> 'amount')::bigint, (l ->> 'party_id')::uuid, (l ->> 'staff_id')::uuid
  from jsonb_array_elements(p_lines) l
  where (l ->> 'amount')::bigint <> 0;
  return v_id;
end;
$$;

-- p_pay: {how, reference, shift_id}. how is cash (counter drawer), home (cash kept elsewhere), upi,
-- bank or card. Drawer cash is written into the shift as well.
create or replace function app.record_money(
  p_business uuid, p_staff uuid, p_direction text, p_amount bigint, p_pay jsonb, p_account text, p_party uuid,
  p_note text, p_ref uuid default null, p_id uuid default null, p_ref_no text default null, p_person uuid default null
)
returns uuid
language plpgsql
as $$
declare
  v_how text := p_pay ->> 'how';
  v_reference text := nullif(trim(p_pay ->> 'reference'), '');
  v_shift public.shifts%rowtype;
  v_sign integer := case p_direction when 'in' then 1 when 'out' then -1 end;
  v_id uuid;
  v_note text;
begin
  if p_amount is null or p_amount <= 0 then
    raise exception 'Enter an amount';
  end if;
  if v_how is null or v_how not in ('cash', 'home', 'upi', 'bank', 'card') then
    raise exception 'Choose how the money moved';
  end if;
  if v_how = 'bank' and v_reference is null then
    raise exception 'Enter the bank reference or cheque number';
  end if;
  if v_how = 'cash' then
    v_shift := app.lock_shift(p_business, (p_pay ->> 'shift_id')::uuid);
    if v_sign < 0 and p_amount > app.drawer_cash(v_shift.id) then
      raise exception 'The counter drawer has only %', app.drawer_cash(v_shift.id);
    end if;
  end if;
  v_note := p_note || coalesce(' (ref ' || v_reference || ')', '');
  v_id := app.post_voucher(
    p_business, p_staff,
    case when v_sign > 0 then 'receipt'
         when p_account in ('creditors', 'debtors', 'customer_advance', 'charges_payable', 'karigar_advance', 'staff_advance') then 'payment'
         else 'expense' end,
    v_note, p_ref,
    jsonb_build_array(
      jsonb_build_object('account', case when v_how in ('cash', 'home') then 'cash' else 'bank' end, 'amount', v_sign * p_amount),
      jsonb_build_object('account', p_account, 'amount', -v_sign * p_amount, 'party_id', p_party, 'staff_id', p_person)
    ),
    p_id, p_ref_no
  );
  if v_how = 'cash' then
    insert into public.cash_movements (business_id, shift_id, kind, amount, reason, staff_id, voucher_id)
    values (p_business, v_shift.id, p_direction, p_amount, v_note, p_staff, v_id);
  end if;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Broker commission: on goods value without GST, less pairs that came back, nothing on a cancelled
-- invoice. Called after every dispatch, return and cancellation, so it is never out of step.
-- ---------------------------------------------------------------------------------------------
create or replace function app.sync_commission(p_bill uuid, p_staff uuid)
returns void
language plpgsql
as $$
declare
  r record;
  v_due bigint;
  v_posted bigint;
begin
  select b.business_id, b.bill_no, b.status, b.taxable, o.broker_id, o.broker_bps, d.id as dispatch_id into r
  from public.bills b
  join public.dispatches d on d.bill_id = b.id
  join public.sales_orders o on o.id = d.order_id
  where b.id = p_bill and o.broker_id is not null;
  if not found then
    return;
  end if;
  v_due := case when r.status = 'cancelled' then 0 else
    round((r.taxable - coalesce((select sum(x.taxable) from public.sales_returns x where x.bill_id = p_bill), 0)) * r.broker_bps / 10000.0) end;
  select coalesce(sum(l.amount), 0) into v_posted
  from public.vouchers v join public.voucher_lines l on l.voucher_id = v.id
  where v.ref_id = r.dispatch_id and l.account = 'commission';
  perform app.post_voucher(
    r.business_id, p_staff, 'journal',
    'Commission on ' || r.bill_no || case when v_posted = 0 then '' else ' corrected' end, r.dispatch_id,
    jsonb_build_array(
      jsonb_build_object('account', 'commission', 'amount', v_due - v_posted),
      jsonb_build_object('account', 'creditors', 'amount', v_posted - v_due, 'party_id', r.broker_id)
    ));
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- save_bill: works out GST and totals, checks how it is paid and writes the bill, its lines, stock
-- and payments. Price rules are the caller's: the counter, a wholesale order, a wedding order and an
-- online order each have their own.
--
-- lines: [{batch_id, qty, list_price, unit_price, share, salesperson_id, approval_id}]
-- payments: [{mode, amount, reference}]. What is not paid is udhaar.
-- ---------------------------------------------------------------------------------------------
create or replace function app.save_bill(p jsonb)
returns uuid
language plpgsql
as $$
declare
  v_id uuid := (p ->> 'id')::uuid;
  v_business uuid := (p ->> 'business_id')::uuid;
  v_location uuid := (p ->> 'location_id')::uuid;
  v_shift uuid := (p ->> 'shift_id')::uuid;
  v_customer uuid := (p ->> 'customer_id')::uuid;
  v_order uuid := (p ->> 'custom_order_id')::uuid;
  v_channel text := coalesce(p ->> 'channel', 'retail');
  v_mode text := p ->> 'price_mode';
  v_inter boolean := coalesce((p ->> 'inter_state')::boolean, false);
  v_at timestamptz := (p ->> 'billed_at')::timestamptz;
  v_settings jsonb;
  v_firm public.firms%rowtype;
  v_party public.parties%rowtype;
  v_line jsonb;
  v_n integer := 0;
  v_batch public.batches%rowtype;
  v_class text;
  v_rule jsonb;
  v_tax record;
  v_qty integer;
  v_unit bigint;
  v_share bigint;
  v_rows jsonb := '[]'::jsonb;
  v_list_total bigint := 0;
  v_line_discount bigint := 0;
  v_shares bigint := 0;
  v_taxable bigint := 0;
  v_tax_total bigint := 0;
  v_gross bigint := 0;
  v_cgst bigint := 0;
  v_sgst bigint := 0;
  v_igst bigint := 0;
  v_total bigint;
  v_paid bigint := 0;
  v_pay jsonb;
  v_amount bigint;
  v_note uuid;
  v_left bigint;
  r record;
begin
  select f.* into v_firm from public.firms f join public.locations l on l.firm_id = f.id
  where l.id = v_location and l.business_id = v_business;
  select b.settings into v_settings from public.businesses b where b.id = v_business;

  for v_line in select * from jsonb_array_elements(coalesce(p -> 'lines', '[]'::jsonb)) loop
    v_n := v_n + 1;
    v_qty := (v_line ->> 'qty')::integer;
    v_unit := (v_line ->> 'unit_price')::bigint;
    v_share := coalesce((v_line ->> 'share')::bigint, 0);
    select * into v_batch from public.batches where id = (v_line ->> 'batch_id')::uuid and business_id = v_business;
    if not found or v_qty is null or v_qty < 1 then
      raise exception 'Line %: unknown batch or quantity', v_n;
    end if;
    select d.tax_class into v_class from public.variants v join public.designs d on d.id = v.design_id where v.id = v_batch.variant_id;
    v_rule := null; -- a composition firm charges no tax
    if not v_firm.is_composition then
      v_rule := v_settings -> 'tax_classes' -> v_class;
      if v_rule is null then
        raise exception 'Line %: tax class % is not set up', v_n, v_class;
      end if;
    end if;
    select * into v_tax from public.line_tax(v_rule, v_unit * v_qty - v_share, v_qty, v_mode);
    v_list_total := v_list_total + (v_line ->> 'list_price')::bigint * v_qty;
    v_line_discount := v_line_discount + greatest(0, (v_line ->> 'list_price')::bigint - v_unit) * v_qty;
    v_shares := v_shares + v_share;
    v_taxable := v_taxable + v_tax.taxable;
    v_tax_total := v_tax_total + v_tax.tax;
    v_gross := v_gross + v_tax.gross;
    v_rows := v_rows || jsonb_build_array(v_line || jsonb_build_object(
      'line_no', v_n, 'mrp', v_batch.mrp, 'share', v_share, 'rate', v_tax.rate, 'taxable', v_tax.taxable, 'tax', v_tax.tax,
      'gross', v_tax.gross, 'cost', v_batch.landed_cost));
  end loop;
  if v_n = 0 then
    raise exception 'A bill needs at least one line';
  end if;

  -- Half of each rate's tax is CGST, rounded per rate as it is printed on the bill.
  for r in select sum((l ->> 'tax')::bigint) as tax from jsonb_array_elements(v_rows) l group by (l ->> 'rate')::numeric loop
    if v_inter then
      v_igst := v_igst + r.tax;
    else
      v_cgst := v_cgst + round(r.tax / 2.0);
      v_sgst := v_sgst + (r.tax - round(r.tax / 2.0));
    end if;
  end loop;
  v_total := ((v_gross + 50) / 100) * 100;

  for v_pay in select * from jsonb_array_elements(coalesce(p -> 'payments', '[]'::jsonb)) loop
    if v_pay ->> 'mode' is null or v_pay ->> 'mode' not in ('cash', 'upi', 'card', 'credit_note', 'advance', 'loyalty') then
      raise exception 'Payment by % is not accepted', coalesce(v_pay ->> 'mode', 'an unknown mode');
    end if;
    if coalesce((v_pay ->> 'amount')::bigint, 0) <= 0 then
      raise exception 'Payment amounts must be positive';
    end if;
    if v_pay ->> 'mode' = 'cash' and v_shift is null then
      raise exception 'Open the shift first: this cash goes through the counter drawer';
    end if;
    v_paid := v_paid + (v_pay ->> 'amount')::bigint;
  end loop;
  if v_paid > v_total then
    raise exception 'Payments are more than the bill';
  end if;
  if coalesce(p ->> 'status', 'credit') = 'paid' and v_paid <> v_total then
    raise exception 'Payments % do not add up to the bill total %', v_paid, v_total;
  end if;

  if v_customer is not null then
    v_party := app.lock_party(v_business, v_customer, 'customer', 'retailer');
  end if;
  if v_paid < v_total then
    if v_customer is null then
      raise exception 'A credit (udhaar) bill needs a customer';
    end if;
    v_left := app.balance(v_business, 'debtors', v_customer) + v_total - v_paid;
    if v_left > v_party.credit_limit then
      raise exception 'Credit limit exceeded: % would be owed, limit %', v_left, v_party.credit_limit;
    end if;
  end if;
  select coalesce(sum((x ->> 'amount')::bigint) filter (where x ->> 'mode' = 'loyalty'), 0) as points,
         coalesce(sum((x ->> 'amount')::bigint) filter (where x ->> 'mode' = 'advance'), 0) as advance into r
  from jsonb_array_elements(coalesce(p -> 'payments', '[]'::jsonb)) x;
  if r.points > 0 and (v_customer is null or r.points % 100 <> 0 or r.points / 100 > app.points(v_business, v_customer)) then
    raise exception 'The customer does not have that many points';
  end if;
  if r.advance > 0 and (v_order is null or r.advance > app.order_advance(v_order)) then
    raise exception 'There is less advance than this';
  end if;

  insert into public.bills (
    id, business_id, firm_id, location_id, device_id, shift_id, bill_no, fy, billed_at, customer_id, customer_mobile,
    channel, sales_order_id, custom_order_id, online_order_id, offer_id, doc_type, price_mode, inter_state,
    list_total, line_discount, bill_discount, taxable, tax, cgst, sgst, igst, round_off, total, approval_id, status, created_by
  ) values (
    v_id, v_business, v_firm.id, v_location, (p ->> 'device_id')::uuid, v_shift, p ->> 'bill_no', app.fy(v_at), v_at,
    v_customer, coalesce(p ->> 'customer_mobile', v_party.mobile),
    v_channel, (p ->> 'sales_order_id')::uuid, v_order, (p ->> 'online_order_id')::uuid, (p ->> 'offer_id')::uuid,
    case when v_firm.is_composition then 'bill_of_supply' else 'tax_invoice' end, v_mode, v_inter,
    v_list_total, v_line_discount, v_shares, v_taxable, v_tax_total, v_cgst, v_sgst, v_igst, v_total - v_gross, v_total,
    (p ->> 'approval_id')::uuid, case when v_paid < v_total then 'credit' else 'paid' end, (p ->> 'created_by')::uuid
  );
  insert into public.bill_lines (
    business_id, bill_id, line_no, batch_id, qty, mrp, list_price, unit_price, bill_discount_share, gst_rate, taxable, tax,
    gross, landed_cost, salesperson_id, approval_id
  )
  select v_business, v_id, (l ->> 'line_no')::smallint, (l ->> 'batch_id')::uuid, (l ->> 'qty')::integer, (l ->> 'mrp')::bigint,
         (l ->> 'list_price')::bigint, (l ->> 'unit_price')::bigint, (l ->> 'share')::bigint, (l ->> 'rate')::numeric,
         (l ->> 'taxable')::bigint, (l ->> 'tax')::bigint, (l ->> 'gross')::bigint, (l ->> 'cost')::bigint,
         (l ->> 'salesperson_id')::uuid, (l ->> 'approval_id')::uuid
  from jsonb_array_elements(v_rows) l;
  insert into public.stock_movements (business_id, location_id, batch_id, qty, reason, ref_id, staff_id)
  select v_business, v_location, (l ->> 'batch_id')::uuid, -(l ->> 'qty')::integer, 'sale', v_id, (l ->> 'salesperson_id')::uuid
  from jsonb_array_elements(v_rows) l;

  for v_pay in select * from jsonb_array_elements(coalesce(p -> 'payments', '[]'::jsonb)) loop
    v_amount := (v_pay ->> 'amount')::bigint;
    if v_pay ->> 'mode' = 'credit_note' then
      select n.id into v_note from public.credit_notes n join public.sales_returns s on s.id = n.return_id
      where n.business_id = v_business and s.return_no = v_pay ->> 'reference';
      if v_note is null then
        raise exception 'Credit note not found';
      end if;
      insert into public.credit_note_uses (business_id, credit_note_id, bill_id, amount) values (v_business, v_note, v_id, v_amount);
    end if;
    insert into public.payments (business_id, bill_id, party_id, shift_id, mode, amount, reference)
    values (v_business, v_id, v_customer, v_shift, v_pay ->> 'mode', v_amount, v_pay ->> 'reference');
  end loop;
  return v_id;
end;
$$;

-- Advance of one wedding order not yet used, given back or kept.
create or replace function app.order_advance(p_order uuid)
returns bigint
language sql stable
as $$
  select (coalesce((select -sum(l.amount) from public.vouchers v join public.voucher_lines l on l.voucher_id = v.id
                    where v.ref_id = p_order and l.account = 'customer_advance'), 0)
        - coalesce((select sum(p.amount) from public.payments p join public.bills b on b.id = p.bill_id
                    where b.custom_order_id = p_order and b.status <> 'cancelled' and p.mode = 'advance'), 0))::bigint;
$$;

-- ---------------------------------------------------------------------------------------------
-- Offers: rupees off for these pairs, the same rules as src/domain/offers.ts.
-- pairs: [{category, qty, list_price, unit_price}]
-- ---------------------------------------------------------------------------------------------
create or replace function app.offer_discount(o public.offers, p_pairs jsonb, p_day date)
returns bigint
language sql stable
as $$
  with pairs as (
    select (x ->> 'unit_price')::bigint as price,
           row_number() over (order by (x ->> 'unit_price')::bigint desc) - 1 as i,
           count(*) over () as n
    from jsonb_array_elements(p_pairs) x
    cross join lateral generate_series(1, (x ->> 'qty')::integer)
    where (x ->> 'unit_price')::bigint >= (x ->> 'list_price')::bigint
      and (cardinality(o.categories) = 0 or x ->> 'category' = any (o.categories))
  ), sums as (
    select coalesce(sum(price), 0) as total,
           case o.kind
             when 'percent' then coalesce(sum(price), 0) * o.percent / 100
             when 'flat' then o.amount
             -- Dearest first: in every full group the cheapest pairs are free.
             when 'buy_get' then coalesce(sum(price) filter (where i % (o.buy + o.get) >= o.buy and (i / (o.buy + o.get) + 1) * (o.buy + o.get) <= n), 0)
             else coalesce(sum(price) filter (where i % 2 = 1), 0) * o.percent / 100
           end as off
    from pairs
  )
  select case when not o.active or p_day not between o.starts_on and o.ends_on or total = 0 or total < o.min_bill then 0
              else least(total, floor(off / 100) * 100) end::bigint
  from sums;
$$;

-- ---------------------------------------------------------------------------------------------
-- post_bill: as before, and now with credit notes, points, offers and udhaar that counts returns and
-- money received. A pair kept for someone is not refused here: the counter may have sold it while
-- offline, and a sale that happened must be recorded. The view stock_short shows such pairs.
-- ---------------------------------------------------------------------------------------------
create or replace function public.post_bill(p_bill jsonb)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid := (p_bill ->> 'id')::uuid;
  v_device public.devices%rowtype := public.current_device();
  v_business uuid := v_device.business_id;
  v_shift public.shifts%rowtype;
  v_creator public.staff%rowtype;
  v_mode text := p_bill ->> 'price_mode';
  v_bill_discount bigint := coalesce((p_bill ->> 'bill_discount')::bigint, 0);
  v_billed_at timestamptz := (p_bill ->> 'billed_at')::timestamptz;
  v_line jsonb;
  v_n integer := 0;
  v_batch public.batches%rowtype;
  v_variant public.variants%rowtype;
  v_sp public.staff%rowtype;
  v_qty integer;
  v_unit bigint;
  v_list bigint;
  v_share bigint;
  v_net bigint;
  v_unit_below boolean;
  v_bill_below boolean := false;
  v_over boolean;
  v_appr record;
  v_line_appr uuid;
  v_used uuid[] := '{}';
  v_lines jsonb := '[]'::jsonb;
  v_pairs jsonb := '[]'::jsonb;
  v_list_total bigint := 0;
  v_line_discount bigint := 0;
  v_share_total bigint := 0;
  v_pct numeric;
  v_offer public.offers%rowtype;
  v_bill_appr uuid;
  b public.bills%rowtype;
  l public.bill_lines%rowtype;
begin
  if v_device.id is null then
    raise exception 'Only an approved counter device can save bills' using errcode = '42501';
  end if;
  if v_id is null then
    raise exception 'Bill id is required';
  end if;
  if (p_bill ->> 'business_id')::uuid is distinct from v_business
     or (p_bill ->> 'device_id')::uuid is distinct from v_device.id then
    raise exception 'This bill belongs to another counter';
  end if;
  -- A retried sync of the same bill returns the bill already saved.
  select * into b from public.bills where id = v_id;
  if found then
    if b.device_id = v_device.id then
      return v_id;
    end if;
    raise exception 'Bill id belongs to another counter';
  end if;
  if coalesce(p_bill ->> 'channel', 'retail') <> 'retail' then
    raise exception 'Bills of an order are made from the order';
  end if;
  if split_part(p_bill ->> 'bill_no', '/', 1) <> v_device.series_prefix then
    raise exception 'Bill number % is not in this counter''s series %', p_bill ->> 'bill_no', v_device.series_prefix;
  end if;
  if v_mode is null or v_mode not in ('inclusive', 'exclusive') then
    raise exception 'Price mode must be inclusive or exclusive';
  end if;
  if coalesce(p_bill ->> 'status', 'paid') not in ('paid', 'credit') then
    raise exception 'A new bill must be paid or on credit';
  end if;

  select * into v_shift from public.shifts
  where id = (p_bill ->> 'shift_id')::uuid and device_id = v_device.id and closed_at is null for update;
  if not found then
    raise exception 'Open the shift on this counter before billing';
  end if;
  if v_billed_at is null or v_billed_at < v_shift.opened_at - interval '1 minute' or v_billed_at > now() + interval '5 minutes' then
    raise exception 'Bill time must fall inside the open shift';
  end if;
  if p_bill ->> 'fy' is distinct from app.fy(v_billed_at) or split_part(p_bill ->> 'bill_no', '/', 2) <> app.fy(v_billed_at) then
    raise exception 'Bill number % is not in financial year %', p_bill ->> 'bill_no', app.fy(v_billed_at);
  end if;
  select * into v_creator from public.staff
  where id = (p_bill ->> 'created_by')::uuid and business_id = v_business and active;
  if not found then
    raise exception 'Unknown or inactive staff member';
  end if;

  -- 1. Price rules of every line. Nobody is exempt at a counter: the PIN only says who is selling.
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
    select * into v_batch from public.batches where id = (v_line ->> 'batch_id')::uuid and business_id = v_business;
    if not found then
      raise exception 'Line %: unknown batch', v_n;
    end if;
    select * into v_variant from public.variants where id = v_batch.variant_id;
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

    v_over := case when v_list > 0 then (v_list - v_unit) * 100.0 / v_list else 0 end > v_sp.max_discount_percent;
    v_unit_below := v_unit < v_batch.floor_price;
    v_bill_below := v_bill_below or (not v_unit_below and v_net < v_batch.floor_price * v_qty);
    v_line_appr := null;
    if v_over or v_unit_below then
      select a.id, a.decided_price, a.qty, s.role into v_appr
      from public.approval_requests a
      join public.staff s on s.id = a.decided_by
      where a.id = (v_line ->> 'approval_id')::uuid and a.business_id = v_business and a.batch_id = v_batch.id
        and a.reason in ('over_limit', 'below_floor') and a.status in ('approved', 'countered')
      for update of a;
      if not found then
        raise exception 'Line %: this price needs approval from the owner or a manager', v_n;
      end if;
      if v_appr.id = any (v_used) or exists (select 1 from public.bill_lines x where x.approval_id = v_appr.id) then
        raise exception 'Line %: that approval was already used', v_n;
      end if;
      if v_appr.decided_price > v_unit then
        raise exception 'Line %: price is lower than the approved price', v_n;
      end if;
      if v_qty > v_appr.qty then
        raise exception 'Line %: the approval covers % pair(s), not %', v_n, v_appr.qty, v_qty;
      end if;
      if v_unit_below and v_appr.role <> 'owner' then
        raise exception 'Line %: only the owner can approve a price below the floor', v_n;
      end if;
      v_line_appr := v_appr.id;
      v_used := v_used || v_line_appr;
    end if;
    v_list_total := v_list_total + v_list * v_qty;
    v_line_discount := v_line_discount + greatest(0, v_list - v_unit) * v_qty;
    v_share_total := v_share_total + v_share;
    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'batch_id', v_batch.id, 'qty', v_qty, 'list_price', v_list, 'unit_price', v_unit, 'share', v_share,
      'salesperson_id', v_sp.id, 'approval_id', v_line_appr));
    v_pairs := v_pairs || jsonb_build_array(jsonb_build_object(
      'category', (select d.category from public.designs d where d.id = v_variant.design_id),
      'qty', v_qty, 'list_price', v_list, 'unit_price', v_unit));
  end loop;
  if v_n = 0 then
    raise exception 'A bill needs at least one line';
  end if;
  if v_share_total <> v_bill_discount then
    raise exception 'The bill discount (%) does not match its shares on the lines (%)', v_bill_discount, v_share_total;
  end if;

  -- 2. Bill discount: an offer is the owner's approval in advance. Otherwise within the bill-maker's
  --    limit, or approved once; below a floor needs the owner.
  if p_bill ->> 'offer_id' is not null then
    select * into v_offer from public.offers where id = (p_bill ->> 'offer_id')::uuid and business_id = v_business;
    if not found or v_bill_discount <= 0 or v_bill_discount > app.offer_discount(v_offer, v_pairs, public.ist_day(v_billed_at)) then
      raise exception 'The discount is more than this offer gives';
    end if;
    if v_bill_below and not v_offer.below_floor then
      raise exception 'This offer may not take a pair below its floor price';
    end if;
  elsif v_bill_discount > 0 then
    v_pct := case when v_list_total > 0 then (v_line_discount + v_bill_discount) * 100.0 / v_list_total else 100 end;
    if v_bill_below or v_pct > v_creator.max_discount_percent then
      select a.id, a.decided_price, s.role into v_appr
      from public.approval_requests a
      join public.staff s on s.id = a.decided_by
      where a.id = (p_bill ->> 'approval_id')::uuid and a.business_id = v_business
        and a.reason = 'bill_discount' and a.status in ('approved', 'countered')
      for update of a;
      if not found then
        raise exception 'This bill discount needs approval from the owner or a manager';
      end if;
      if exists (select 1 from public.bills x where x.approval_id = v_appr.id) then
        raise exception 'That bill discount approval was already used';
      end if;
      if v_bill_discount > v_appr.decided_price then
        raise exception 'The bill discount is more than was approved';
      end if;
      if v_bill_below and v_appr.role <> 'owner' then
        raise exception 'Only the owner can approve a bill discount that takes a pair below its floor price';
      end if;
      v_bill_appr := v_appr.id;
    end if;
  end if;
  if exists (select 1 from jsonb_array_elements(coalesce(p_bill -> 'payments', '[]'::jsonb)) x where x ->> 'mode' = 'advance') then
    raise exception 'Payment by advance is not accepted at the counter';
  end if;

  -- 3. Save with the server's own figures, then compare them with the counter's.
  perform app.save_bill(jsonb_build_object(
    'id', v_id, 'business_id', v_business, 'location_id', v_device.location_id, 'device_id', v_device.id, 'shift_id', v_shift.id,
    'bill_no', p_bill ->> 'bill_no', 'billed_at', v_billed_at, 'customer_id', p_bill ->> 'customer_id',
    'customer_mobile', p_bill ->> 'customer_mobile', 'price_mode', v_mode, 'inter_state', coalesce((p_bill ->> 'inter_state')::boolean, false),
    'offer_id', p_bill ->> 'offer_id', 'approval_id', v_bill_appr, 'status', coalesce(p_bill ->> 'status', 'paid'), 'created_by', v_creator.id,
    'lines', v_lines, 'payments', coalesce(p_bill -> 'payments', '[]'::jsonb)));
  for l in select * from public.bill_lines where bill_id = v_id order by line_no loop
    v_line := p_bill -> 'lines' -> (l.line_no - 1);
    if (v_line ->> 'gst_rate')::numeric is distinct from l.gst_rate or (v_line ->> 'taxable')::bigint is distinct from l.taxable
       or (v_line ->> 'tax')::bigint is distinct from l.tax or (v_line ->> 'gross')::bigint is distinct from l.gross then
      raise exception 'Line %: GST does not match the server (rate %, taxable %, tax %)', l.line_no, l.gst_rate, l.taxable, l.tax;
    end if;
  end loop;
  select * into b from public.bills where id = v_id;
  if (p_bill ->> 'total')::bigint is distinct from b.total or (p_bill ->> 'round_off')::bigint is distinct from b.round_off
     or (p_bill ->> 'taxable')::bigint is distinct from b.taxable or (p_bill ->> 'tax')::bigint is distinct from b.tax
     or (p_bill ->> 'cgst')::bigint is distinct from b.cgst or (p_bill ->> 'sgst')::bigint is distinct from b.sgst
     or (p_bill ->> 'igst')::bigint is distinct from b.igst or (p_bill ->> 'list_total')::bigint is distinct from b.list_total
     or (p_bill ->> 'line_discount')::bigint is distinct from b.line_discount then
    raise exception 'Bill totals do not match the server (total %, tax %)', b.total, b.tax;
  end if;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- post_return: pairs coming back on a bill. A counter gives only a credit note or takes it off the
-- udhaar of that bill, within 7 days. Money back, or a later return, needs the owner's or a manager's
-- own login: cash back on a made-up return is the easiest theft at a counter.
--
-- p: {id, business_id, bill_id, reason, settle, staff_id, shift_id, device_id,
--     lines: [{line_no, qty, damaged}]}. Returns the return number.
-- ---------------------------------------------------------------------------------------------
create or replace function public.post_return(p jsonb)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid := (p ->> 'id')::uuid;
  v_business uuid := (p ->> 'business_id')::uuid;
  v_settle text := p ->> 'settle';
  v_device public.devices%rowtype := public.current_device();
  v_counter boolean := v_device.id is not null;
  v_me public.staff%rowtype;
  v_shift public.shifts%rowtype;
  v_bill public.bills%rowtype;
  v_line public.bill_lines%rowtype;
  v_x jsonb;
  v_qty integer;
  v_before bigint;
  v_part record;
  v_rows jsonb := '[]'::jsonb;
  v_seen smallint[] := '{}';
  v_total bigint;
  v_no text;
begin
  select return_no into v_no from public.sales_returns where id = v_id and business_id = v_business;
  if v_counter then
    v_me := app.actor(v_business, (p ->> 'staff_id')::uuid);
  else
    v_me := app.senior(v_business, 'take a return this way');
  end if;
  if v_no is not null then
    return v_no;
  end if;
  if v_settle is null or v_settle not in ('cash', 'upi', 'credit_note', 'credit') then
    raise exception 'Choose how the return is settled';
  end if;
  select * into v_bill from public.bills where id = (p ->> 'bill_id')::uuid and business_id = v_business for update;
  if not found or v_bill.status = 'cancelled' then
    raise exception 'This bill cannot be returned';
  end if;
  if v_counter and v_settle in ('cash', 'upi') then
    raise exception 'Money back needs the owner or a manager. Give a credit note instead.' using errcode = '42501';
  end if;
  if v_counter and now() - v_bill.billed_at > interval '7 days' then
    raise exception 'The return period is over. The owner or a manager can still accept it.' using errcode = '42501';
  end if;
  if v_settle = 'cash' or p ->> 'shift_id' is not null then
    v_shift := app.lock_shift(v_business, (p ->> 'shift_id')::uuid);
  end if;
  if not v_counter then
    select * into v_device from public.devices
    where id = coalesce(v_shift.device_id, (p ->> 'device_id')::uuid) and business_id = v_business and approved;
    if not found then
      raise exception 'Choose the counter or office that takes the return';
    end if;
  end if;

  for v_x in select * from jsonb_array_elements(coalesce(p -> 'lines', '[]'::jsonb)) loop
    select * into v_line from public.bill_lines where bill_id = v_bill.id and line_no = (v_x ->> 'line_no')::smallint;
    if not found or v_line.line_no = any (v_seen) then
      raise exception 'This item is not on the bill';
    end if;
    v_seen := v_seen || v_line.line_no;
    v_qty := (v_x ->> 'qty')::integer;
    select coalesce(sum(r.qty), 0) into v_before from public.sales_return_lines r where r.bill_line_id = v_line.id;
    if v_qty is null or v_qty < 1 or v_before + v_qty > v_line.qty then
      raise exception 'More pairs than the bill has left to return';
    end if;
    -- The share of what was paid. One by one it never adds up to more than the line.
    select round(v_line.gross * (v_before + v_qty)::numeric / v_line.qty) - round(v_line.gross * v_before::numeric / v_line.qty) as gross,
           round(v_line.taxable * (v_before + v_qty)::numeric / v_line.qty) - round(v_line.taxable * v_before::numeric / v_line.qty) as taxable
    into v_part;
    v_rows := v_rows || jsonb_build_array(jsonb_build_object(
      'line', v_line.id, 'batch', v_line.batch_id, 'rate', v_line.gst_rate, 'cost', v_line.landed_cost, 'qty', v_qty,
      'gross', v_part.gross, 'taxable', v_part.taxable, 'damaged', coalesce((v_x ->> 'damaged')::boolean, false)));
  end loop;
  if jsonb_array_length(v_rows) = 0 then
    raise exception 'Choose what is coming back';
  end if;
  select ((sum((x ->> 'gross')::bigint)::bigint + 50) / 100) * 100 into v_total from jsonb_array_elements(v_rows) x;
  select least(v_total, v_bill.total - coalesce(sum(r.total), 0)) into v_total from public.sales_returns r where r.bill_id = v_bill.id;
  if v_settle = 'credit' and v_total > v_bill.total
      - coalesce((select sum(y.amount) from public.payments y where y.bill_id = v_bill.id), 0)
      - coalesce((select sum(r.total) from public.sales_returns r where r.bill_id = v_bill.id and r.settle = 'credit'), 0) then
    raise exception 'This is more than the udhaar on the bill. Give a credit note instead.';
  end if;
  if v_settle = 'cash' and v_total > app.drawer_cash(v_shift.id) then
    raise exception 'The counter drawer has only %', app.drawer_cash(v_shift.id);
  end if;

  v_no := app.next_number(v_business, left('R' || v_device.series_prefix, 5), now());
  insert into public.sales_returns (id, business_id, location_id, device_id, shift_id, return_no, fy, bill_id, taxable, tax, total, reason, settle, created_by)
  select v_id, v_business, v_device.location_id, v_device.id, v_shift.id, v_no, app.fy(now()), v_bill.id,
         sum((x ->> 'taxable')::bigint), sum((x ->> 'gross')::bigint - (x ->> 'taxable')::bigint), v_total, app.need_reason(p ->> 'reason'), v_settle, v_me.id
  from jsonb_array_elements(v_rows) x;
  insert into public.sales_return_lines (business_id, return_id, bill_line_id, qty, taxable, tax, gross, damaged, batch_id, gst_rate, landed_cost)
  select v_business, v_id, (x ->> 'line')::uuid, (x ->> 'qty')::integer, (x ->> 'taxable')::bigint, (x ->> 'gross')::bigint - (x ->> 'taxable')::bigint,
         (x ->> 'gross')::bigint, (x ->> 'damaged')::boolean, (x ->> 'batch')::uuid, (x ->> 'rate')::numeric, (x ->> 'cost')::bigint
  from jsonb_array_elements(v_rows) x;
  if v_settle = 'credit_note' then
    insert into public.credit_notes (id, business_id, return_id, customer_id, customer_mobile, amount, expires_at)
    values (gen_random_uuid(), v_business, v_id, v_bill.customer_id, v_bill.customer_mobile, v_total, now() + interval '180 days');
  end if;
  perform app.sync_commission(v_bill.id, v_me.id);
  return v_no;
end;
$$;

-- What the counter may know about one customer before it gives udhaar or takes points.
create or replace function public.customer_account(p_customer uuid)
returns table (owed bigint, credit_limit bigint, advance bigint, points bigint)
language plpgsql stable security definer set search_path = public
as $$
declare
  v public.parties%rowtype;
begin
  select * into v from public.parties where id = p_customer and kind in ('customer', 'retailer');
  if not found or not public.is_operator(v.business_id) then
    raise exception 'Customer not found';
  end if;
  return query select app.balance(v.business_id, 'debtors', v.id), v.credit_limit,
                      -app.balance(v.business_id, 'customer_advance', v.id), app.points(v.business_id, v.id);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- save_money: every receipt, payment and expense.
-- p: {id, business_id, kind, amount, pay: {how, reference, shift_id}, note,
--     party_id, person_id, ref_id, staff_id, advance}
-- ---------------------------------------------------------------------------------------------
create or replace function public.save_money(p jsonb)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid := (p ->> 'id')::uuid;
  v_business uuid := (p ->> 'business_id')::uuid;
  v_kind text := p ->> 'kind';
  v_amount bigint := (p ->> 'amount')::bigint;
  v_pay jsonb := p -> 'pay';
  v_note text := nullif(trim(p ->> 'note'), '');
  v_ref uuid := (p ->> 'ref_id')::uuid;
  v_me public.staff%rowtype;
  v_party public.parties%rowtype;
  v_person public.staff%rowtype;
  v_owed bigint;
  v_advance bigint;
  v_account text;
  v_direction text;
  v_label text;
  v_no text;
begin
  -- Udhaar paid back is the only money a counter takes in here.
  if v_kind = 'customer_payment' then
    v_me := app.actor(v_business, (p ->> 'staff_id')::uuid);
  elsif v_kind in ('vendor_payment', 'vendor_refund', 'charges', 'karigar_advance', 'staff_advance', 'staff_advance_back') then
    v_me := app.senior(v_business, 'record this');
  else
    v_me := app.owner(v_business, 'change the accounts');
  end if;
  if exists (select 1 from public.vouchers where id = v_id and business_id = v_business) then
    return v_id;
  end if;

  if v_kind = 'customer_payment' then
    v_party := app.lock_party(v_business, (p ->> 'party_id')::uuid, 'customer', 'retailer');
    v_owed := app.balance(v_business, 'debtors', v_party.id);
    if v_amount > v_owed then
      raise exception '% owes only %', v_party.name, greatest(0, v_owed);
    end if;
    return app.record_money(v_business, v_me.id, 'in', v_amount, v_pay, 'debtors', v_party.id, 'Received from ' || v_party.name, v_ref, v_id);

  elsif v_kind = 'vendor_payment' then
    v_party := app.lock_party(v_business, (p ->> 'party_id')::uuid, 'vendor', 'karigar', 'broker', 'transporter');
    v_owed := greatest(0, -app.balance(v_business, 'creditors', v_party.id));
    if v_party.kind = 'karigar' then
      v_advance := app.balance(v_business, 'karigar_advance', v_party.id);
      if coalesce((p ->> 'advance')::boolean, false) then
        raise exception 'Give a karigar an advance as an advance';
      end if;
      if v_advance > 0 and v_amount > v_owed - v_advance then
        raise exception '% already has % of advance. Settle with the karigar, so that it is cut first.', v_party.name, v_advance;
      end if;
    end if;
    if v_amount > v_owed and not coalesce((p ->> 'advance')::boolean, false) then
      raise exception 'We owe % only %', v_party.name, v_owed;
    end if;
    if v_ref is not null and not exists (select 1 from public.purchases x where x.id = v_ref and x.vendor_id = v_party.id)
       and not exists (select 1 from public.vouchers x join public.voucher_lines l on l.voucher_id = x.id
                       where v_ref in (x.id, x.ref_id) and x.business_id = v_business and l.party_id = v_party.id) then
      raise exception 'This bill is not of %', v_party.name;
    end if;
    return app.record_money(v_business, v_me.id, 'out', v_amount, v_pay, 'creditors', v_party.id,
                            case when v_amount > v_owed then 'Advance to ' else 'Paid to ' end || v_party.name, v_ref, v_id);

  elsif v_kind = 'vendor_refund' then
    v_party := app.lock_party(v_business, (p ->> 'party_id')::uuid, 'vendor', 'karigar', 'broker', 'transporter');
    v_owed := greatest(0, app.balance(v_business, 'creditors', v_party.id));
    if v_amount > v_owed then
      raise exception '% owes us only %', v_party.name, v_owed;
    end if;
    return app.record_money(v_business, v_me.id, 'in', v_amount, v_pay, 'creditors', v_party.id, 'Money back from ' || v_party.name, null, v_id);

  elsif v_kind = 'charges' then
    -- Freight and packing of one lot. No party: the charge was not booked against one.
    perform 1 from public.purchases where id = v_ref and business_id = v_business for update;
    select -coalesce(sum(l.amount), 0) into v_owed
    from public.book_lines l left join public.vouchers x on x.id = l.source_id
    where l.business_id = v_business and l.account = 'charges_payable' and v_ref in (l.source_id, x.ref_id);
    if v_amount > v_owed then
      raise exception 'Only % is left to pay', v_owed;
    end if;
    if length(coalesce(v_note, '')) < 2 then
      raise exception 'Enter who is paid';
    end if;
    return app.record_money(v_business, v_me.id, 'out', v_amount, v_pay, 'charges_payable', null, 'Freight and packing paid to ' || v_note, v_ref, v_id);

  elsif v_kind = 'karigar_advance' then
    v_party := app.lock_party(v_business, (p ->> 'party_id')::uuid, 'karigar');
    return app.record_money(v_business, v_me.id, 'out', v_amount, v_pay, 'karigar_advance', v_party.id, 'Advance to ' || v_party.name, null, v_id);

  elsif v_kind in ('staff_advance', 'staff_advance_back') then
    select * into v_person from public.staff where id = (p ->> 'person_id')::uuid and business_id = v_business for update;
    if not found then
      raise exception 'Choose the person';
    end if;
    if v_me.role = 'manager' and v_person.id = v_me.id then
      raise exception 'Only the owner can give you an advance' using errcode = '42501';
    end if;
    v_direction := case v_kind when 'staff_advance' then 'out' else 'in' end;
    if v_direction = 'in' and v_amount > app.balance(v_business, 'staff_advance', null, v_person.id) then
      raise exception 'This is more than % has to give back', v_person.name;
    end if;
    -- No name in the text: the drawer list is seen by everyone.
    v_no := 'P' || lpad(public.bump_counter(v_business, 'staff_payment')::text, 4, '0');
    return app.record_money(v_business, v_me.id, v_direction, v_amount, v_pay, 'staff_advance', null,
                            'Staff advance ' || v_no || case v_direction when 'in' then ' given back' else '' end, null, v_id, v_no, v_person.id);
  end if;

  select e.account, e.direction, e.label into v_account, v_direction, v_label
  from (values
    ('rent', 'rent', 'out', 'Rent'), ('electricity', 'electricity', 'out', 'Electricity'), ('transport', 'transport', 'out', 'Transport'),
    ('other_expense', 'other_expense', 'out', 'Other expense'), ('drawings', 'capital', 'out', 'Owner took money'),
    ('capital', 'capital', 'in', 'Owner put money in'), ('deposit', 'bank', 'out', 'Cash deposited in bank'),
    ('withdraw', 'bank', 'in', 'Cash taken from bank'), ('gst_payment', 'gst_output', 'out', 'GST paid to government'),
    ('other_income', 'other_income', 'in', 'Other income')
  ) as e (kind, account, direction, label)
  where e.kind = v_kind;
  if v_account is null then
    raise exception 'Unknown entry %', v_kind;
  end if;
  if v_kind in ('other_expense', 'other_income') and length(coalesce(v_note, '')) < 3 then
    raise exception 'Write what it was for';
  end if;
  if v_kind in ('deposit', 'withdraw') and v_pay ->> 'how' not in ('cash', 'home') then
    raise exception 'Choose which cash went to or came from the bank';
  end if;
  return app.record_money(v_business, v_me.id, v_direction, v_amount, v_pay, v_account, null, v_label || coalesce(': ' || v_note, ''), null, v_id);
end;
$$;

-- A wrong entry is cancelled with its opposite; the first stays in the books. Entries that belong to
-- another page (salary, stock, material, commission, order advance) are put right there.
create or replace function public.reverse_entry(p_voucher uuid, p_reason text, p_shift uuid default null)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v public.vouchers%rowtype;
  v_me public.staff%rowtype;
  v_cash public.cash_movements%rowtype;
  v_shift public.shifts%rowtype;
  v_new uuid := gen_random_uuid();
  v_note text;
begin
  select * into v from public.vouchers where id = p_voucher for update;
  if not found or not public.is_member(v.business_id) then
    raise exception 'Entry not found';
  end if;
  v_me := app.owner(v.business_id, 'change the accounts');
  if v.reverses is not null then
    raise exception 'This is a reversal. Make the entry again instead.';
  end if;
  if exists (select 1 from public.vouchers x where x.reverses = v.id) then
    raise exception 'This entry is already reversed';
  end if;
  if v.kind in ('stock', 'purchase') or exists (
    select 1 from public.voucher_lines l where l.voucher_id = v.id
      and l.account in ('salary', 'staff_advance', 'stock', 'karigar_advance', 'customer_advance', 'commission', 'stock_loss')
  ) or (v.kind = 'journal' and v.sorts_cash is null) then
    raise exception 'Correct this on the page it came from, not here';
  end if;
  v_note := 'Reversed "' || v.note || '": ' || app.need_reason(p_reason);
  insert into public.vouchers (id, business_id, kind, note, ref_id, ref_no, staff_id, reverses)
  values (v_new, v.business_id, 'journal', v_note, v.ref_id, v.ref_no, v_me.id, v.id);
  insert into public.voucher_lines (business_id, voucher_id, account, amount, party_id, staff_id)
  select business_id, v_new, account, -amount, party_id, staff_id from public.voucher_lines where voucher_id = v.id;
  -- Money that went through a drawer goes back through the drawer that is open now.
  select * into v_cash from public.cash_movements where voucher_id = v.id;
  if found then
    v_shift := app.lock_shift(v.business_id, p_shift);
    if v_cash.kind = 'in' and v_cash.amount > app.drawer_cash(v_shift.id) then
      raise exception 'The counter drawer has only %', app.drawer_cash(v_shift.id);
    end if;
    insert into public.cash_movements (business_id, shift_id, kind, amount, reason, staff_id, voucher_id)
    values (v.business_id, v_shift.id, case v_cash.kind when 'in' then 'out' else 'in' end, v_cash.amount, v_note, v_me.id, v_new);
  end if;
  return v_new;
end;
$$;

-- Counter cash in or out (tea, owner pickup) put under a heading.
create or replace function public.sort_cash(p_movement uuid, p_account text)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  m public.cash_movements%rowtype;
  v_me public.staff%rowtype;
  v_id uuid;
  v_amount bigint;
begin
  select * into m from public.cash_movements where id = p_movement for update;
  if not found or not public.is_member(m.business_id) then
    raise exception 'Cash entry not found';
  end if;
  v_me := app.owner(m.business_id, 'change the accounts');
  if m.voucher_id is not null or exists (
    select 1 from public.vouchers v where v.sorts_cash = m.id and not exists (select 1 from public.vouchers x where x.reverses = v.id)
  ) then
    raise exception 'This cash is already sorted';
  end if;
  if p_account is null or p_account not in ('rent', 'electricity', 'transport', 'other_expense', 'other_income', 'capital', 'bank') then
    raise exception 'This cash cannot go under that heading';
  end if;
  v_amount := case m.kind when 'out' then m.amount else -m.amount end;
  v_id := gen_random_uuid();
  insert into public.vouchers (id, business_id, kind, note, staff_id, sorts_cash)
  values (v_id, m.business_id, 'journal', 'Counter cash sorted: ' || m.reason, v_me.id, m.id);
  insert into public.voucher_lines (business_id, voucher_id, account, amount)
  values (m.business_id, v_id, p_account, v_amount), (m.business_id, v_id, 'counter_cash', -v_amount);
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Existing functions that now have to know about returns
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
  perform app.sync_commission(p_bill, p_staff);
end;
$$;

create or replace function public.close_shift(p_shift uuid, p_staff uuid, p_note_counts jsonb, p_coins bigint)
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
  v_expected := app.drawer_cash(p_shift);
  update public.shifts
  set closed_by = v_staff.id, closed_at = now(), note_counts = p_note_counts, coins = p_coins,
      counted = v_counted, expected = v_expected, difference = v_counted - v_expected
  where id = p_shift;
  return query select v_expected, v_counted, v_counted - v_expected;
end;
$$;

revoke all on function public.post_return(jsonb), public.customer_account(uuid), public.save_money(jsonb),
  public.reverse_entry(uuid, text, uuid), public.sort_cash(uuid, text) from public, anon;
grant execute on function public.post_return(jsonb), public.customer_account(uuid), public.save_money(jsonb),
  public.reverse_entry(uuid, text, uuid), public.sort_cash(uuid, text) to authenticated;
