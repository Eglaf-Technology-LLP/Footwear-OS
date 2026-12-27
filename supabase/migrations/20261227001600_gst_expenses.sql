-- Footwear OS: GST of each number by itself, expense bills with GST, GSTR-2B, and closing a month.
--
--   * expense_bills: bills for rent, power, freight and so on. Each writes one balanced entry with the
--     same id. A wrong one is reversed, never deleted.
--   * month_closings: the owner closes a month after filing. The server then refuses entries, returns,
--     lots, counts and cancellations dated in it or before it. A counter's bill that arrives late is
--     still taken, on its own day, because that sale happened; gst_papers() lists it under "late".
--   * gst_openings, gst_returns: the credit at the start, and each return as it was filed.
--   * gst_2b_files, gst_2b_lines: what was read from the GSTR-2B file of the GST portal.
--   * gst_papers(from, until): output by month and firm, every bill that carries GST credit, transfers
--     between two GST numbers, late papers. gstr_files(from, until): the GSTR-2B files.
-- All of it is the owner's. Nothing in the existing functions and views changes.

do $$
begin
  if to_regclass('public.expense_bills') is not null then
    raise exception 'This file was already run. There is nothing more to do.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- The GST number a lot came in under. It stays when a place later moves to another firm, as on bills.
-- ---------------------------------------------------------------------------------------------

alter table public.purchases add column firm_id uuid;
update public.purchases p set firm_id = l.firm_id from public.locations l where l.id = p.location_id;
alter table public.purchases add foreign key (business_id, firm_id) references public.firms (business_id, id);

-- ---------------------------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------------------------

-- Closing a month also closes every month before it. Opening it again is kept here too.
create table public.month_closings (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  closed_at timestamptz not null default now(),
  closed_by uuid not null,
  reopened_at timestamptz,
  reopened_by uuid,
  reopen_reason text,
  check ((reopened_at is null) = (reopened_by is null)),
  check (reopened_at is null or length(trim(reopen_reason)) >= 3),
  foreign key (business_id, closed_by) references public.staff (business_id, id),
  foreign key (business_id, reopened_by) references public.staff (business_id, id)
);
create unique index month_closings_once on public.month_closings (business_id, month) where reopened_at is null;

create table public.expense_bills (
  id uuid primary key, -- also the id of its entry in the books
  business_id uuid not null references public.businesses (id) on delete cascade,
  firm_id uuid not null,
  party_id uuid not null,
  bill_no text check (length(bill_no) between 1 and 40),
  bill_date date not null,
  account text not null check (account in ('rent', 'electricity', 'transport', 'other_expense')),
  note text,
  taxable bigint not null check (taxable > 0),
  -- Null: several rates on one bill.
  rate numeric(5, 2) check (rate between 0 and 40),
  cgst bigint not null check (cgst >= 0),
  sgst bigint not null check (sgst >= 0),
  igst bigint not null check (igst >= 0),
  round_off bigint not null default 0 check (abs(round_off) <= 100),
  -- The GST is taken as credit. Otherwise it is part of the expense.
  claim boolean not null,
  -- We owe this GST to the government and not to the vendor.
  reverse_charge boolean not null,
  staff_id uuid not null,
  created_at timestamptz not null default now(),
  unique (business_id, id),
  check (igst = 0 or cgst + sgst = 0),
  check (bill_no is not null or not (claim or reverse_charge)),
  foreign key (business_id, id) references public.vouchers (business_id, id),
  foreign key (business_id, firm_id) references public.firms (business_id, id),
  foreign key (business_id, party_id) references public.parties (business_id, id),
  foreign key (business_id, staff_id) references public.staff (business_id, id)
);
create index expense_bills_party on public.expense_bills (party_id);

-- Credit in the credit ledger of the portal at the start of this month, typed once.
create table public.gst_openings (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  firm_id uuid not null unique,
  month date not null check (extract(day from month) = 1),
  igst bigint not null check (igst >= 0),
  cgst bigint not null check (cgst >= 0),
  sgst bigint not null check (sgst >= 0),
  staff_id uuid not null,
  foreign key (business_id, firm_id) references public.firms (business_id, id),
  foreign key (business_id, staff_id) references public.staff (business_id, id)
);

-- GSTR-3B as filed. figures has the shape the app uses; its "left" is the credit of the next month.
create table public.gst_returns (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  firm_id uuid not null,
  month date not null check (extract(day from month) = 1),
  figures jsonb not null check (jsonb_typeof(figures) = 'object'),
  staff_id uuid not null,
  saved_at timestamptz not null default now(),
  unique (firm_id, month),
  foreign key (business_id, firm_id) references public.firms (business_id, id),
  foreign key (business_id, staff_id) references public.staff (business_id, id)
);

create table public.gst_2b_files (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  firm_id uuid not null,
  gstin text not null,
  month date not null check (extract(day from month) = 1),
  file_name text not null,
  made_on text,
  warnings jsonb not null default '[]'::jsonb,
  -- Said by the owner: this line of the file is that bill of ours. {line key: id of our bill}
  links jsonb not null default '{}'::jsonb check (jsonb_typeof(links) = 'object'),
  staff_id uuid not null,
  saved_at timestamptz not null default now(),
  unique (business_id, id),
  unique (business_id, gstin, month),
  foreign key (business_id, firm_id) references public.firms (business_id, id),
  foreign key (business_id, staff_id) references public.staff (business_id, id)
);

-- Not in the audit log: the lines come from the file and are replaced with it, and the file itself is there.
create table public.gst_2b_lines (
  business_id uuid not null references public.businesses (id) on delete cascade,
  file_id uuid not null,
  n integer not null,
  line jsonb not null check (jsonb_typeof(line) = 'object'),
  primary key (file_id, n),
  foreign key (business_id, file_id) references public.gst_2b_files (business_id, id) on delete cascade
);

do $$
declare
  t text;
begin
  foreach t in array array['month_closings', 'expense_bills', 'gst_openings', 'gst_returns', 'gst_2b_files', 'gst_2b_lines'] loop
    execute format('alter table public.%I enable row level security', t);
    -- Written only by the functions below.
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format($p$create policy %I on public.%I for select to authenticated
      using (business_id in (select public.my_businesses_as(array['owner', 'accountant', 'ca'])))$p$, t || '_read', t);
    if t <> 'gst_2b_lines' then
      execute format('create trigger %I after insert or update or delete on public.%I
                      for each row execute function public.audit_row()', 'audit_' || t, t);
    end if;
  end loop;
end;
$$;
create trigger expense_bills_frozen before update or delete on public.expense_bills
  for each row execute function public.forbid_change();
create trigger expense_bills_no_truncate before truncate on public.expense_bills
  for each statement execute function public.forbid_change();

-- ---------------------------------------------------------------------------------------------
-- A closed month
-- ---------------------------------------------------------------------------------------------

-- The last closed month, as its first day. Everything up to its end is closed.
create or replace function app.closed_month(p_business uuid)
returns date
language sql stable
as $$
  select max(c.month) from public.month_closings c where c.business_id = p_business and c.reopened_at is null;
$$;

create or replace function app.is_closed(p_business uuid, p_day date)
returns boolean
language sql stable
as $$
  select coalesce(p_day < (app.closed_month(p_business) + interval '1 month')::date, false);
$$;

create or replace function app.need_open(p_business uuid, p_at timestamptz, p_what text)
returns void
language plpgsql stable
as $$
begin
  if app.is_closed(p_business, public.ist_day(p_at)) then
    raise exception '% is dated %, and that month is closed. Use a later date, or let the owner open the month again in Accounts.',
      p_what, to_char(public.ist_day(p_at), 'FMDD Mon YYYY');
  end if;
end;
$$;

-- An entry is dated now, unless one of the functions below says another day for this transaction.
create or replace function app.voucher_day()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  new.at := coalesce(nullif(current_setting('fos.voucher_at', true), '')::timestamptz, new.at);
  perform app.need_open(new.business_id, new.at, 'This entry');
  return new;
end;
$$;
create trigger vouchers_day before insert on public.vouchers
  for each row execute function app.voucher_day();

create or replace function app.return_day()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  perform app.need_open(new.business_id, new.returned_at, 'This return');
  return new;
end;
$$;
create trigger sales_returns_day before insert on public.sales_returns
  for each row execute function app.return_day();

create or replace function app.count_day()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  perform app.need_open(new.business_id, new.counted_at, 'This count');
  return new;
end;
$$;
create trigger stock_counts_day before insert on public.stock_counts
  for each row execute function app.count_day();

-- A cancelled bill leaves the books of its own day, so its month would change.
create or replace function app.cancel_day()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if app.is_closed(new.business_id, public.ist_day(old.billed_at)) then
    raise exception 'Bill % is dated %, and that month is closed. Take the pairs back as a return instead.',
      old.bill_no, to_char(public.ist_day(old.billed_at), 'FMDD Mon YYYY');
  end if;
  return new;
end;
$$;
create trigger bills_cancel_day before update on public.bills
  for each row when (new.status = 'cancelled' and old.status <> 'cancelled') execute function app.cancel_day();

create or replace function app.purchase_day()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    new.firm_id := (select l.firm_id from public.locations l where l.id = new.location_id and l.business_id = new.business_id);
  end if;
  perform app.need_open(new.business_id, new.created_at, 'This lot');
  return new;
end;
$$;
create trigger purchases_day before insert or update on public.purchases
  for each row execute function app.purchase_day();

-- The value of a lot is an entry on the day the lot was saved.
create or replace function app.batch_day()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if tg_op = 'INSERT' or (new.landed_cost, new.qty_received, new.purchase_id) is distinct from (old.landed_cost, old.qty_received, old.purchase_id) then
    perform app.need_open(new.business_id, (select p.created_at from public.purchases p where p.id = new.purchase_id), 'This lot');
  end if;
  return new;
end;
$$;
create trigger batches_day before insert or update on public.batches
  for each row execute function app.batch_day();

create or replace function public.close_month(p_month date)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  v_me public.staff%rowtype := app.owner(v_biz, 'close a month');
  v_month date := date_trunc('month', p_month)::date;
begin
  if v_month is null or (v_month + interval '1 month')::date > public.ist_day(now()) then
    raise exception 'A month can be closed only when it is over';
  end if;
  if app.is_closed(v_biz, v_month) then
    raise exception 'This month is already closed';
  end if;
  insert into public.month_closings (business_id, month, closed_by) values (v_biz, v_month, v_me.id);
end;
$$;

create or replace function public.reopen_month(p_month date, p_reason text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  v_me public.staff%rowtype := app.owner(v_biz, 'open a month again');
  v_month date := date_trunc('month', p_month)::date;
begin
  if v_month is distinct from app.closed_month(v_biz) then
    raise exception 'Only the last closed month can be opened again';
  end if;
  update public.month_closings
  set reopened_at = now(), reopened_by = v_me.id, reopen_reason = app.need_reason(p_reason)
  where business_id = v_biz and month = v_month and reopened_at is null;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Entries of another day
-- ---------------------------------------------------------------------------------------------

-- Makes every entry of this transaction one of that day. Today's entries keep their time.
create or replace function app.use_day(p_day date, p_pay jsonb)
returns void
language plpgsql
as $$
begin
  if p_day is null or p_day > public.ist_day(now()) then
    raise exception 'The date is in the future';
  end if;
  if p_day = public.ist_day(now()) then
    return;
  end if;
  if p_pay ->> 'how' = 'cash' then
    raise exception 'Cash of the counter drawer moves today. For an older day choose another way of paying.';
  end if;
  perform set_config('fos.voucher_at', ((p_day + time '12:00') at time zone 'Asia/Kolkata')::text, true);
end;
$$;

-- save_money() for another day than today: rent, drawings, GST paid and the like.
create or replace function public.save_money_on(p jsonb, p_day date)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid;
begin
  perform app.owner((p ->> 'business_id')::uuid, 'change the accounts');
  if p ->> 'kind' is null or p ->> 'kind' not in ('rent', 'electricity', 'transport', 'other_expense', 'drawings', 'capital', 'deposit', 'withdraw', 'gst_payment', 'other_income') then
    raise exception 'This is saved on its own page';
  end if;
  perform app.use_day(p_day, p -> 'pay');
  v_id := public.save_money(p);
  perform set_config('fos.voucher_at', '', true);
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Expense bills
-- ---------------------------------------------------------------------------------------------

-- A bill number as people type it: capitals, no signs, no zeros in front of a number.
create or replace function app.plain_no(p_no text)
returns text
language sql immutable
as $$
  select replace(regexp_replace(regexp_replace(upper(coalesce(p_no, '')), '[^A-Z0-9]+', ' ', 'g'), '(^|[^0-9])0+(?=[0-9])', '\1', 'g'), ' ', '');
$$;

-- p: {id, business_id, firm_id, party_id, bill_no, bill_date, day, account, note, taxable, rate, tax,
--     inter_state, round_off, claim, reverse_charge, pay}. day: when it goes into the books. pay is null
-- when it is paid later.
create or replace function public.save_expense_bill(p jsonb)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid := (p ->> 'id')::uuid;
  v_business uuid := (p ->> 'business_id')::uuid;
  v_me public.staff%rowtype := app.owner(v_business, 'enter expense bills');
  v_firm public.firms%rowtype;
  v_party public.parties%rowtype;
  v_no text := nullif(trim(p ->> 'bill_no'), '');
  v_date date := (p ->> 'bill_date')::date;
  v_day date := (p ->> 'day')::date;
  v_account text := p ->> 'account';
  v_note text := nullif(trim(p ->> 'note'), '');
  v_taxable bigint := (p ->> 'taxable')::bigint;
  v_rate numeric := (p ->> 'rate')::numeric;
  v_tax bigint := coalesce((p ->> 'tax')::bigint, 0);
  v_inter boolean := coalesce((p ->> 'inter_state')::boolean, false);
  v_round bigint := coalesce((p ->> 'round_off')::bigint, 0);
  v_claim boolean := coalesce((p ->> 'claim')::boolean, false);
  v_reverse boolean := coalesce((p ->> 'reverse_charge')::boolean, false);
  v_pay jsonb := case when jsonb_typeof(p -> 'pay') = 'object' then p -> 'pay' end;
  v_half bigint;
  v_owed bigint;
begin
  if exists (select 1 from public.expense_bills where id = v_id and business_id = v_business) then
    return v_id;
  end if;
  select * into v_firm from public.firms where id = (p ->> 'firm_id')::uuid and business_id = v_business;
  if not found then
    raise exception 'Choose the firm this bill is for';
  end if;
  v_party := app.lock_party(v_business, (p ->> 'party_id')::uuid, 'vendor', 'transporter', 'broker', 'karigar');
  if v_account is null or v_account not in ('rent', 'electricity', 'transport', 'other_expense') then
    raise exception 'Choose what the bill is for';
  end if;
  if v_account = 'other_expense' and length(coalesce(v_note, '')) < 3 then
    raise exception 'Write what it was for';
  end if;
  if v_date is null or v_day is null then
    raise exception 'Enter the bill date';
  end if;
  if v_day < v_date then
    raise exception 'The bill is dated after the day it goes into the books';
  end if;
  if v_taxable is null or v_taxable <= 0 or v_tax < 0 then
    raise exception 'Enter the amount without GST, and the GST';
  end if;
  if abs(v_round) > 100 then
    raise exception 'The round off can be at most 1 rupee';
  end if;
  if (v_rate is not null and (v_rate not between 0 and 40 or abs(v_tax - round(v_taxable * v_rate / 100)) > 100)) or v_tax > v_taxable * 0.4 + 100 then
    raise exception 'The GST does not fit the amount and the rate';
  end if;
  if v_no is null and (v_claim or v_reverse or v_tax > 0) then
    raise exception 'Enter the bill number';
  end if;
  if v_reverse and v_tax = 0 then
    raise exception 'Enter the GST to be paid to the government';
  end if;
  if v_claim then
    if v_tax = 0 then
      raise exception 'There is no GST on this bill to claim';
    end if;
    if v_firm.is_composition then
      raise exception 'A composition shop cannot claim GST back';
    end if;
    if v_party.gstin is null and not v_reverse then
      raise exception 'GST can be claimed only on the bill of a vendor with a GSTIN';
    end if;
    if not v_inter and coalesce(left(v_party.gstin, 2), v_party.state_code, v_firm.state_code) <> v_firm.state_code then
      raise exception 'CGST and SGST of another state cannot be claimed';
    end if;
  end if;
  if v_no is not null and exists (
    select 1 from public.expense_bills e
    where e.business_id = v_business and e.party_id = v_party.id and app.plain_no(e.bill_no) = app.plain_no(v_no)
      and app.fy(e.bill_date::timestamp at time zone 'Asia/Kolkata') = app.fy(v_date::timestamp at time zone 'Asia/Kolkata')
      and not exists (select 1 from public.vouchers x where x.reverses = e.id)
  ) then
    raise exception 'Bill % of % is already entered', v_no, v_party.name;
  end if;

  perform app.use_day(v_day, v_pay);
  v_half := round(v_tax / 2.0);
  v_owed := v_taxable + v_round + case when v_reverse then 0 else v_tax end;
  perform app.post_voucher(v_business, v_me.id, 'journal',
    'Expense bill' || coalesce(' ' || v_no, '') || ' of ' || v_party.name || coalesce(': ' || v_note, ''), null,
    jsonb_build_array(
      jsonb_build_object('account', v_account, 'amount', v_taxable + case when v_claim then 0 else v_tax end),
      jsonb_build_object('account', 'gst_input', 'amount', case when v_claim then v_tax else 0 end),
      jsonb_build_object('account', 'round_off', 'amount', v_round),
      jsonb_build_object('account', 'gst_output', 'amount', case when v_reverse then -v_tax else 0 end),
      jsonb_build_object('account', 'creditors', 'amount', -v_owed, 'party_id', v_party.id)),
    v_id);
  insert into public.expense_bills (id, business_id, firm_id, party_id, bill_no, bill_date, account, note, taxable, rate, cgst, sgst, igst, round_off, claim, reverse_charge, staff_id)
  values (v_id, v_business, v_firm.id, v_party.id, v_no, v_date, v_account, v_note, v_taxable, v_rate,
          case when v_inter then 0 else v_half end, case when v_inter then 0 else v_tax - v_half end, case when v_inter then v_tax else 0 end,
          v_round, v_claim, v_reverse, v_me.id);
  if v_pay is not null then
    perform app.record_money(v_business, v_me.id, 'out', v_owed, v_pay, 'creditors', v_party.id, 'Paid to ' || v_party.name || coalesce(' for bill ' || v_no, ''), v_id);
  end if;
  perform set_config('fos.voucher_at', '', true);
  return v_id;
end;
$$;

-- The opposite entry goes on the same day, or on today when that month is closed. Money that was paid
-- stays paid: the vendor then owes it to us.
create or replace function public.cancel_expense_bill(p_bill uuid, p_reason text)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v public.vouchers%rowtype;
  v_me public.staff%rowtype;
  v_new uuid := gen_random_uuid();
begin
  select x.* into v from public.vouchers x join public.expense_bills e on e.id = x.id where x.id = p_bill for update of x;
  if not found or not public.is_member(v.business_id) then
    raise exception 'Expense bill not found';
  end if;
  v_me := app.owner(v.business_id, 'change the accounts');
  if exists (select 1 from public.vouchers x where x.reverses = v.id) then
    raise exception 'This bill is already reversed';
  end if;
  insert into public.vouchers (id, business_id, kind, at, note, ref_id, staff_id, reverses)
  values (v_new, v.business_id, 'journal', case when app.is_closed(v.business_id, public.ist_day(v.at)) then now() else v.at end,
          'Reversed "' || v.note || '": ' || app.need_reason(p_reason), v.id, v_me.id, v.id);
  insert into public.voucher_lines (business_id, voucher_id, account, amount, party_id, staff_id)
  select business_id, v_new, account, -amount, party_id, staff_id from public.voucher_lines where voucher_id = v.id;
  return v_new;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- What the owner says about GST
-- ---------------------------------------------------------------------------------------------

create or replace function app.firm(p_business uuid, p_firm uuid)
returns public.firms
language plpgsql stable
as $$
declare
  v public.firms%rowtype;
begin
  select * into v from public.firms where id = p_firm and business_id = p_business;
  if not found then
    raise exception 'Choose the GST number';
  end if;
  return v;
end;
$$;

-- p: {firm_id, month, igst, cgst, sgst}
create or replace function public.save_gst_opening(p jsonb)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  v_me public.staff%rowtype := app.owner(v_biz, 'change the GST credit');
  v_firm public.firms%rowtype := app.firm(v_biz, (p ->> 'firm_id')::uuid);
  v_month date := date_trunc('month', (p ->> 'month')::date)::date;
begin
  if v_month is null or v_month > public.ist_day(now()) then
    raise exception 'Choose the month';
  end if;
  if exists (select 1 from public.gst_returns r where r.firm_id = v_firm.id) then
    raise exception 'A return was already kept with this credit, so it cannot be changed';
  end if;
  insert into public.gst_openings (business_id, firm_id, month, igst, cgst, sgst, staff_id)
  values (v_biz, v_firm.id, v_month, (p ->> 'igst')::bigint, (p ->> 'cgst')::bigint, (p ->> 'sgst')::bigint, v_me.id)
  on conflict (firm_id) do update set month = excluded.month, igst = excluded.igst, cgst = excluded.cgst, sgst = excluded.sgst, staff_id = excluded.staff_id;
end;
$$;

-- p: {firm_id, month, figures}
create or replace function public.save_gst_return(p jsonb)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  v_me public.staff%rowtype := app.owner(v_biz, 'keep a GST return');
  v_firm public.firms%rowtype := app.firm(v_biz, (p ->> 'firm_id')::uuid);
  v_month date := date_trunc('month', (p ->> 'month')::date)::date;
  v_head text;
begin
  if v_month is null or (v_month + interval '1 month')::date > public.ist_day(now()) then
    raise exception 'A return can be kept only when the month is over';
  end if;
  if octet_length((p -> 'figures')::text) > 20000 then
    raise exception 'This return is too large';
  end if;
  foreach v_head in array array['igst', 'cgst', 'sgst'] loop
    if coalesce(p #>> array['figures', 'left', v_head], '') !~ '^[0-9]{1,15}$' then
      raise exception 'The credit left is missing in this return';
    end if;
  end loop;
  if app.is_closed(v_biz, v_month) and exists (select 1 from public.gst_returns r where r.firm_id = v_firm.id and r.month = v_month) then
    raise exception 'This month is closed, so its return cannot be changed';
  end if;
  insert into public.gst_returns (business_id, firm_id, month, figures, staff_id) values (v_biz, v_firm.id, v_month, p -> 'figures', v_me.id)
  on conflict (firm_id, month) do update set figures = excluded.figures, staff_id = excluded.staff_id, saved_at = now();
end;
$$;

-- p: {firm_id, month, file_name, made_on, warnings, lines: [{key, ...}]}. A newer file of a month takes
-- the place of the first; what the owner said about a line stays while the line is there.
create or replace function public.save_gstr_file(p jsonb)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  v_me public.staff%rowtype := app.owner(v_biz, 'save a GSTR-2B file');
  v_firm public.firms%rowtype := app.firm(v_biz, (p ->> 'firm_id')::uuid);
  v_month date := date_trunc('month', (p ->> 'month')::date)::date;
  v_id uuid;
begin
  if v_firm.gstin is null or p ->> 'gstin' is distinct from v_firm.gstin then
    raise exception 'This file is of another GST number';
  end if;
  if v_month is null or jsonb_typeof(p -> 'lines') is distinct from 'array' or jsonb_array_length(p -> 'lines') > 20000 then
    raise exception 'This file cannot be used';
  end if;
  insert into public.gst_2b_files (business_id, firm_id, gstin, month, file_name, made_on, warnings, staff_id)
  values (v_biz, v_firm.id, v_firm.gstin, v_month, coalesce(nullif(trim(p ->> 'file_name'), ''), 'GSTR-2B'), p ->> 'made_on', coalesce(p -> 'warnings', '[]'), v_me.id)
  on conflict (business_id, gstin, month) do update
  set file_name = excluded.file_name, made_on = excluded.made_on, warnings = excluded.warnings, staff_id = excluded.staff_id, saved_at = now(),
      links = (select coalesce(jsonb_object_agg(e.key, e.value), '{}') from jsonb_each(gst_2b_files.links) e
               where exists (select 1 from jsonb_array_elements(p -> 'lines') l where l ->> 'key' = e.key))
  returning id into v_id;
  delete from public.gst_2b_lines where file_id = v_id;
  insert into public.gst_2b_lines (business_id, file_id, n, line)
  select v_biz, v_id, l.n, l.x from jsonb_array_elements(p -> 'lines') with ordinality as l (x, n);
  return v_id;
end;
$$;

-- p_bill null: takes back what was said.
create or replace function public.link_gstr_line(p_file uuid, p_key text, p_bill text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
begin
  perform app.owner(v_biz, 'match GSTR-2B');
  update public.gst_2b_files
  set links = case when p_bill is null then links - p_key else links || jsonb_build_object(p_key, p_bill) end
  where id = p_file and business_id = v_biz
    and exists (select 1 from public.gst_2b_lines l where l.file_id = p_file and l.line ->> 'key' = p_key);
  if not found then
    raise exception 'This line is not in the file any more';
  end if;
end;
$$;

-- A second GST number. p: {id, legal_name, gstin, is_composition, places: [location]}. Only places with
-- no bills and no stock can be put under it: papers never move from one number to another.
create or replace function public.add_firm(p jsonb)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid := (p ->> 'id')::uuid;
  v_biz uuid := app.my_shop();
  v_gstin text := upper(trim(p ->> 'gstin'));
  v_place record;
begin
  perform app.owner(v_biz, 'add a GST number');
  if exists (select 1 from public.firms where id = v_id and business_id = v_biz) then
    return v_id;
  end if;
  if length(trim(coalesce(p ->> 'legal_name', ''))) < 2 then
    raise exception 'Enter the name on the GST certificate';
  end if;
  if v_gstin is null or v_gstin !~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$' then
    raise exception 'Enter a valid GSTIN';
  end if;
  if exists (select 1 from public.firms where business_id = v_biz and gstin = v_gstin) then
    raise exception 'This GST number is already here';
  end if;
  if coalesce(jsonb_array_length(p -> 'places'), 0) = 0 then
    raise exception 'Choose the place that works under this number';
  end if;
  insert into public.firms (id, business_id, legal_name, gstin, state_code, is_composition)
  values (v_id, v_biz, trim(p ->> 'legal_name'), v_gstin, left(v_gstin, 2), coalesce((p ->> 'is_composition')::boolean, false));
  for v_place in select l.* from public.locations l where l.business_id = v_biz and p -> 'places' ? l.id::text for update loop
    if exists (select 1 from public.bills b where b.location_id = v_place.id) or exists (select 1 from public.purchases x where x.location_id = v_place.id)
       or exists (select 1 from public.stock_movements m where m.location_id = v_place.id) then
      raise exception '% already has bills or stock under its GST number. Add a new place in Settings first.', v_place.name;
    end if;
    update public.locations set firm_id = v_id where id = v_place.id;
  end loop;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- What the GST page reads
-- ---------------------------------------------------------------------------------------------

-- tax splits of one return, by rate, as they are printed on the credit note.
create or replace function app.return_heads(p_return uuid, p_inter boolean)
returns table (cgst bigint, sgst bigint, igst bigint, nil bigint)
language sql stable
as $$
  select (case when p_inter then 0 else coalesce(sum(round(r.tax / 2.0)), 0) end)::bigint,
         (case when p_inter then 0 else coalesce(sum(r.tax - round(r.tax / 2.0)), 0) end)::bigint,
         (case when p_inter then coalesce(sum(r.tax), 0) else 0 end)::bigint,
         coalesce(sum(r.taxable) filter (where r.gst_rate = 0), 0)::bigint
  from (select l.gst_rate, sum(l.tax) as tax, sum(l.taxable) as taxable from public.sales_return_lines l where l.return_id = p_return group by 1) r;
$$;

create or replace function public.gst_papers(p_from timestamptz, p_until timestamptz)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
begin
  perform app.owner(v_biz, 'see the GST papers');
  perform app.check_period(p_from, p_until);
  return jsonb_build_object(
    'stamp', app.shop_stamp(v_biz),
    'closed', to_char(app.closed_month(v_biz), 'YYYY-MM'),
    'closings', (select coalesce(jsonb_agg(jsonb_build_object('month', to_char(c.month, 'YYYY-MM'), 'closed_at', c.closed_at, 'closed_by', c.closed_by,
        'reopened_at', c.reopened_at, 'reason', c.reopen_reason) order by c.closed_at desc), '[]') from public.month_closings c where c.business_id = v_biz),
    'openings', (select coalesce(jsonb_agg(jsonb_build_object('firm_id', o.firm_id, 'month', to_char(o.month, 'YYYY-MM'), 'igst', o.igst, 'cgst', o.cgst, 'sgst', o.sgst)), '[]')
      from public.gst_openings o where o.business_id = v_biz),
    'returns', (select coalesce(jsonb_agg(jsonb_build_object('firm_id', r.firm_id, 'month', to_char(r.month, 'YYYY-MM'), 'figures', r.figures, 'saved_at', r.saved_at) order by r.month), '[]')
      from public.gst_returns r where r.business_id = v_biz),
    -- Bills made before their place moved to another firm.
    'bill_firms', (select coalesce(jsonb_object_agg(b.id, b.firm_id), '{}') from public.bills b join public.locations l on l.id = b.location_id
      where b.business_id = v_biz and b.firm_id <> l.firm_id),
    'output', (
      with x as (
        select 'sale' as kind, public.ist_day(b.billed_at) as day, b.firm_id, b.doc_type, b.taxable, b.total, b.cgst, b.sgst, b.igst,
               coalesce((select sum(l.taxable) from public.bill_lines l where l.bill_id = b.id and l.gst_rate = 0), 0) as nil
        from public.bills b where b.business_id = v_biz and b.status <> 'cancelled' and b.billed_at >= p_from and b.billed_at < p_until
        union all
        select 'return', public.ist_day(r.returned_at), b.firm_id, b.doc_type, r.taxable, r.total, h.cgst, h.sgst, h.igst, h.nil
        from public.sales_returns r join public.bills b on b.id = r.bill_id cross join lateral app.return_heads(r.id, b.inter_state) h
        where r.business_id = v_biz and r.returned_at >= p_from and r.returned_at < p_until
      )
      select coalesce(jsonb_agg(to_jsonb(y)), '[]') from (
        select x.kind, to_char(x.day, 'YYYY-MM') as month, x.firm_id, x.doc_type, count(*) as papers, sum(x.taxable)::bigint as taxable, sum(x.total)::bigint as total,
               sum(x.cgst)::bigint as cgst, sum(x.sgst)::bigint as sgst, sum(x.igst)::bigint as igst, sum(x.nil)::bigint as nil
        from x group by 1, 2, 3, 4 order by 2, 1) y),
    -- Every paper that brings or takes back GST credit, and every purchase and expense bill without it.
    'inward', (
      with x as (
        select p.id, 'lot' as kind, p.created_at as at, p.firm_id, p.vendor_id as party_id, p.vendor_bill_no as doc_no, p.bill_date as doc_day,
               'Lot ' || p.lot_no as text, v.value - least(v.value, p.freight + p.packing + p.other_charges) as taxable, p.gst as tax,
               null::bigint as cgst, null::bigint as sgst, null::bigint as igst, true as claim, false as reverse_charge, null::uuid as reverses,
               null::text as account, null::numeric as rate, null::text as note
        from public.purchases p
        cross join lateral (select coalesce(sum(b.landed_cost * b.qty_received), 0)::bigint as value from public.batches b where b.purchase_id = p.id) v
        where p.business_id = v_biz and (p.gst > 0 or (p.kind = 'purchase' and p.vendor_id is not null))
        union all
        select n.id, 'debit_note', n.noted_at, p.firm_id, n.vendor_id, 'DN-' || lpad(n.no::text, 4, '0'), public.ist_day(n.noted_at),
               'Sent back from lot ' || p.lot_no || coalesce(', bill ' || p.vendor_bill_no, ''), -n.goods, -n.gst, null, null, null, true, false, null, null, null, n.reason
        from public.debit_notes n join public.purchases p on p.id = n.purchase_id where n.business_id = v_biz
        union all
        select v.id, 'expense', v.at, e.firm_id, e.party_id, e.bill_no, e.bill_date, v.note, s.x * e.taxable, s.x * (e.cgst + e.sgst + e.igst),
               s.x * e.cgst, s.x * e.sgst, s.x * e.igst, e.claim, e.reverse_charge, v.reverses, e.account, e.rate, e.note
        from public.expense_bills e join public.vouchers v on e.id in (v.id, v.reverses)
        cross join lateral (select case when v.reverses is null then 1 else -1 end as x) s
        where e.business_id = v_biz
        union all
        -- Material for karigars, and any other entry with GST credit. These have no place, so no firm.
        select v.id, 'other', v.at, null, (select l.party_id from public.voucher_lines l where l.voucher_id = v.id and l.party_id is not null limit 1),
               substring(v.note from ', bill (.*)$'), public.ist_day(v.at), v.note,
               (select coalesce(sum(l.amount), 0) from public.voucher_lines l where l.voucher_id = v.id and l.account not in ('gst_input', 'creditors', 'cash', 'bank'))::bigint,
               g.tax, null, null, null, true, false, v.reverses, null, null, null
        from public.vouchers v
        cross join lateral (select sum(l.amount)::bigint as tax from public.voucher_lines l where l.voucher_id = v.id and l.account = 'gst_input') g
        where v.business_id = v_biz and g.tax <> 0
          and not exists (select 1 from public.expense_bills e where e.id in (v.id, v.reverses))
          and not exists (select 1 from public.debit_notes n where n.business_id = v_biz and n.purchase_id = v.ref_id and v.note like 'Debit note DN-' || lpad(n.no::text, 4, '0') || ' %')
      )
      select coalesce(jsonb_agg(to_jsonb(x) order by x.at, x.id), '[]') from x where x.at >= p_from and x.at < p_until),
    'transfers', (select coalesce(jsonb_agg(jsonb_build_object('no', t.no, 'day', public.ist_day(t.dispatched_at), 'from', a.name, 'to', b.name,
        'from_firm', a.firm_id, 'to_firm', b.firm_id, 'pairs', s.pairs, 'cost', s.cost) order by t.no), '[]')
      from public.transfers t
      join public.locations a on a.id = t.from_location join public.locations b on b.id = t.to_location
      join public.firms fa on fa.id = a.firm_id join public.firms fb on fb.id = b.firm_id
      cross join lateral (select sum(l.qty)::integer as pairs, sum(l.qty * x.landed_cost)::bigint as cost
        from public.transfer_lots l join public.batches x on x.id = l.batch_id where l.transfer_id = t.id and l.step = 'sent') s
      where t.business_id = v_biz and t.dispatched_at >= p_from and t.dispatched_at < p_until
        and coalesce(fa.gstin, fa.id::text) <> coalesce(fb.gstin, fb.id::text)),
    -- Papers of a counter that reached the server after their month was closed.
    'late', (
      with x as (
        select 'bill' as kind, b.id, b.bill_no as text, b.billed_at as at, b.synced_at as came_at, b.firm_id, b.taxable, b.cgst, b.sgst, b.igst, b.total
        from public.bills b where b.business_id = v_biz
        union all
        select 'cash', c.id, c.reason, c.created_at, (select min(a.at) from public.audit_events a
                 where a.business_id = v_biz and a.table_name = 'cash_movements' and a.record_id = c.id::text and a.at > c.created_at), null, 0, 0, 0, 0, c.amount
        from public.cash_movements c where c.business_id = v_biz and c.voucher_id is null and c.created_at < (app.closed_month(v_biz) + interval '1 month')::timestamp at time zone 'Asia/Kolkata'
          and c.created_at >= (app.closed_month(v_biz) - interval '1 month')::timestamp at time zone 'Asia/Kolkata'
      )
      select coalesce(jsonb_agg(to_jsonb(x) order by x.at), '[]') from x
      where x.came_at > (select min(c.closed_at) from public.month_closings c
        where c.business_id = v_biz and c.reopened_at is null and c.month >= date_trunc('month', public.ist_day(x.at))::date))
  );
end;
$$;

-- The GSTR-2B files whose month starts in this time.
create or replace function public.gstr_files(p_from timestamptz, p_until timestamptz)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
begin
  perform app.owner(v_biz, 'see the GST papers');
  perform app.check_period(p_from, p_until);
  return jsonb_build_object('stamp', app.shop_stamp(v_biz), 'files', (
    select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'gstin', f.gstin, 'month', to_char(f.month, 'YYYY-MM'), 'file_name', f.file_name, 'made_on', f.made_on,
        'warnings', f.warnings, 'links', f.links, 'saved_at', f.saved_at,
        'lines', (select coalesce(jsonb_agg(l.line order by l.n), '[]') from public.gst_2b_lines l where l.file_id = f.id)) order by f.month), '[]')
    from public.gst_2b_files f
    where f.business_id = v_biz and f.month >= public.ist_day(p_from) and f.month < public.ist_day(p_until)));
end;
$$;

revoke all on function public.close_month(date), public.reopen_month(date, text), public.save_money_on(jsonb, date), public.save_expense_bill(jsonb),
  public.cancel_expense_bill(uuid, text), public.save_gst_opening(jsonb), public.save_gst_return(jsonb), public.save_gstr_file(jsonb),
  public.link_gstr_line(uuid, text, text), public.add_firm(jsonb), public.gst_papers(timestamptz, timestamptz), public.gstr_files(timestamptz, timestamptz)
  from public, anon;
grant execute on function public.close_month(date), public.reopen_month(date, text), public.save_money_on(jsonb, date), public.save_expense_bill(jsonb),
  public.cancel_expense_bill(uuid, text), public.save_gst_opening(jsonb), public.save_gst_return(jsonb), public.save_gstr_file(jsonb),
  public.link_gstr_line(uuid, text, text), public.add_firm(jsonb), public.gst_papers(timestamptz, timestamptz), public.gstr_files(timestamptz, timestamptz)
  to authenticated;
