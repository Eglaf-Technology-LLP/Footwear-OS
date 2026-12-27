-- Footwear OS: item history, stock on any day, stock adjustments, price changes, stock from a file,
-- numbered vendor orders and shelves.
--
--   * stock_history(), stock_period(): read from stock_movements. A sale counts on the day of its bill, not
--     on the day a counter without internet sent it. A lot counts from the day it was entered, as in the books.
--   * save_adjustment(), reverse_adjustment(): pairs damaged, lost, found, given away or used, without a count.
--   * change_prices(): selling price, MRP and floor of many sizes at once. Owner only.
--   * import_stock(), import_parties(): a whole file or nothing.
--   * save_vendor_order(), vendor_order_list(): orders with a number and a day they are expected.
--   * save_shelf(), stock_shelves(): where a design stands in a store.
-- No older function changes, and no figure of the shop.

do $$
begin
  if to_regclass('public.stock_adjustments') is not null then
    raise exception 'This file was already run. There is nothing more to do.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------------------------

create table public.stock_adjustments (
  id uuid primary key,
  business_id uuid not null references public.businesses (id) on delete cascade,
  no integer not null,
  location_id uuid not null,
  adjusted_at timestamptz not null default now(),
  staff_id uuid not null,
  reason text not null check (reason in ('damaged', 'lost', 'found', 'sample', 'own_use', 'single_shoe')),
  note text,
  -- A small picture made by the app.
  photo text check (photo is null or (length(photo) <= 200000 and photo like 'data:image/%')),
  -- The adjustment this one takes back.
  reverses uuid,
  unique (business_id, id),
  unique (business_id, no),
  check (reverses is null or length(trim(note)) >= 3),
  foreign key (business_id, location_id) references public.locations (business_id, id),
  foreign key (business_id, staff_id) references public.staff (business_id, id),
  foreign key (business_id, reverses) references public.stock_adjustments (business_id, id)
);
create unique index stock_adjustments_reversed_once on public.stock_adjustments (reverses) where reverses is not null;

create trigger stock_adjustments_assign_no before insert on public.stock_adjustments
  for each row execute function public.assign_number('stock_adjustment');

create table public.stock_adjustment_lines (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  adjustment_id uuid not null,
  batch_id uuid not null,
  qty integer not null check (qty <> 0), -- less than 0: pairs left the stock
  landed_cost bigint not null,
  unique (adjustment_id, batch_id),
  foreign key (business_id, adjustment_id) references public.stock_adjustments (business_id, id),
  foreign key (business_id, batch_id) references public.batches (business_id, id)
);

create or replace function public.stock_adjustment_line_stock()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  insert into public.stock_movements (business_id, location_id, batch_id, qty, reason, ref_id, staff_id)
  select new.business_id, a.location_id, new.batch_id, new.qty,
         case when a.reason in ('damaged', 'single_shoe') then 'damage' else 'adjustment' end, a.id, a.staff_id
  from public.stock_adjustments a where a.id = new.adjustment_id;
  return null;
end;
$$;
create trigger stock_adjustment_lines_stock after insert on public.stock_adjustment_lines
  for each row execute function public.stock_adjustment_line_stock();

create table public.price_changes (
  id uuid primary key,
  business_id uuid not null references public.businesses (id) on delete cascade,
  changed_at timestamptz not null default now(),
  staff_id uuid not null,
  -- What was typed: "Raise by 10%, ending in 9".
  note text not null check (length(trim(note)) > 0),
  -- [{variant_id, list: [old, new], mrp: [old, new], floor: [old, new]}]
  lines jsonb not null check (jsonb_typeof(lines) = 'array'),
  unique (business_id, id),
  foreign key (business_id, staff_id) references public.staff (business_id, id)
);

create table public.design_shelves (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  design_id uuid not null,
  location_id uuid not null,
  shelf text not null check (length(trim(shelf)) between 1 and 20),
  unique (business_id, design_id, location_id),
  foreign key (business_id, design_id) references public.designs (business_id, id) on delete cascade,
  foreign key (business_id, location_id) references public.locations (business_id, id) on delete cascade
);

do $$
declare
  t text;
begin
  foreach t in array array['stock_adjustments', 'stock_adjustment_lines', 'price_changes', 'design_shelves'] loop
    execute format('alter table public.%I enable row level security', t);
    -- Only the functions below write.
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.audit_row()', 'audit_' || t, t);
    if t <> 'design_shelves' then
      execute format('create trigger %I before update or delete on public.%I for each row execute function public.forbid_change()', t || '_frozen', t);
      execute format('create trigger %I before truncate on public.%I for each statement execute function public.forbid_change()', t || '_no_truncate', t);
    end if;
  end loop;
end;
$$;
create policy stock_adjustments_read on public.stock_adjustments for select to authenticated
  using (business_id in (select public.my_businesses_as(array['owner', 'manager'])));
-- These carry the cost.
create policy stock_adjustment_lines_read on public.stock_adjustment_lines for select to authenticated
  using (business_id in (select public.my_businesses_as(array['owner'])));
create policy price_changes_read on public.price_changes for select to authenticated
  using (business_id in (select public.my_businesses_as(array['owner'])));
create policy design_shelves_read on public.design_shelves for select to authenticated
  using (business_id in (select public.my_businesses_as(array['owner', 'manager', 'device'])));

-- Vendor orders get a number, the older ones in the order they were placed.
alter table public.vendor_orders
  add column no integer,
  add column due_on date,
  add column note text;
alter table public.vendor_orders disable trigger vendor_orders_kept;
alter table public.vendor_orders disable trigger audit_vendor_orders;
update public.vendor_orders o set no = x.n
from (select id, row_number() over (partition by business_id order by placed_at, id) as n from public.vendor_orders) x where x.id = o.id;
alter table public.vendor_orders enable trigger vendor_orders_kept;
alter table public.vendor_orders enable trigger audit_vendor_orders;
insert into public.business_counters (business_id, name, value)
select business_id, 'vendor_order', max(no) from public.vendor_orders group by business_id;
alter table public.vendor_orders alter column no set not null;
alter table public.vendor_orders add constraint vendor_orders_no_once unique (business_id, no);
create trigger vendor_orders_assign_no before insert on public.vendor_orders
  for each row execute function public.assign_number('vendor_order');

-- ---------------------------------------------------------------------------------------------
-- Reading the movements
-- ---------------------------------------------------------------------------------------------

create index stock_movements_ref on public.stock_movements (ref_id) where ref_id is not null;

-- Every movement with its day and what it was. kind: opening, purchase, sale, cancel (a bill cancelled),
-- return, purchase_return, transfer_out, transfer_in, count, correct (a lot corrected), adjust.
create view app.stock_moves as
select m.id, m.business_id, m.location_id, m.batch_id, m.qty, m.ref_id, m.staff_id,
       case when m.reason = 'sale' then coalesce(b.billed_at, m.created_at) else m.created_at end as at,
       case
         when m.reason = 'sale_return' then case when b.id is null then 'return' else 'cancel' end
         when m.reason in ('adjustment', 'damage') then
           case when exists (select 1 from public.stock_adjustments a where a.id = m.ref_id) then 'adjust'
                when exists (select 1 from public.lot_corrections c where c.id = m.ref_id) then 'correct'
                else 'count' end
         else m.reason
       end as kind,
       coalesce(b.status = 'cancelled', false) as bill_cancelled
from public.stock_movements m
left join public.bills b on b.id = m.ref_id and m.reason in ('sale', 'sale_return');

-- One item: a design, a size or a lot of it. A counter may see it too: there are pairs and papers in it, no
-- cost, no vendor. p_location null: all places added up.
create or replace function public.stock_history(
  p_from timestamptz, p_until timestamptz, p_design uuid default null, p_variant uuid default null, p_batch uuid default null, p_location uuid default null
)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  v_senior boolean := coalesce(public.member_role(v_biz) in ('owner', 'manager'), false);
  v_batches uuid[];
  v_count bigint;
begin
  if v_biz is null then
    raise exception 'Only the shop can see its stock' using errcode = '42501';
  end if;
  perform app.check_period(p_from, p_until);
  if num_nonnulls(p_design, p_variant, p_batch) = 0 then
    raise exception 'Choose a design';
  end if;
  select coalesce(array_agg(y.id), '{}') into v_batches
  from public.batches y join public.variants v on v.id = y.variant_id
  where y.business_id = v_biz and (p_design is null or v.design_id = p_design) and (p_variant is null or v.id = p_variant) and (p_batch is null or y.id = p_batch);
  select count(*) into v_count from app.stock_moves m
  where m.batch_id = any (v_batches) and (p_location is null or m.location_id = p_location) and m.at >= p_from and m.at < p_until;
  if v_count > 5000 then
    raise exception 'There are % entries in these days. Choose fewer days.', v_count;
  end if;
  return jsonb_build_object(
    'stamp', app.shop_stamp(v_biz),
    'opening', (select coalesce(sum(m.qty), 0) from app.stock_moves m
      where m.batch_id = any (v_batches) and (p_location is null or m.location_id = p_location) and m.at < p_from),
    'moves', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'at', m.at, 'location_id', m.location_id, 'batch_id', m.batch_id, 'kind', m.kind, 'qty', m.qty,
        'staff_id', m.staff_id,
        'paper', case
          when m.kind in ('sale', 'cancel') then (select b.bill_no from public.bills b where b.id = m.ref_id)
          when m.kind = 'return' then (select r.return_no from public.sales_returns r where r.id = m.ref_id)
          when m.kind in ('opening', 'purchase') then (select 'Lot ' || p.lot_no || case when v_senior then coalesce(', bill ' || p.vendor_bill_no, '') else '' end
            from public.purchases p where p.id = m.ref_id)
          when m.kind in ('transfer_out', 'transfer_in') then (select 'TR-' || t.no from public.transfers t where t.id = m.ref_id)
          when m.kind = 'purchase_return' then (select 'DN-' || lpad(n.no::text, 4, '0') from public.debit_notes n where n.id = m.ref_id)
          when m.kind = 'correct' then (select 'Lot ' || p.lot_no from public.lot_corrections c join public.purchases p on p.id = c.purchase_id where c.id = m.ref_id)
          when m.kind = 'adjust' then (select 'SA-' || a.no from public.stock_adjustments a where a.id = m.ref_id)
        end,
        'reason', case when m.kind = 'adjust' then (select case when a.reverses is null then a.reason else 'reversed' end from public.stock_adjustments a where a.id = m.ref_id)
          when m.kind = 'count' then (select l.reason from public.stock_count_lines l join public.batches y on y.variant_id = l.variant_id where l.count_id = m.ref_id and y.id = m.batch_id)
        end,
        'note', case
          when m.kind = 'cancel' then (select b.cancel_reason from public.bills b where b.id = m.ref_id)
          when m.kind = 'return' then (select r.reason from public.sales_returns r where r.id = m.ref_id)
          when m.kind = 'correct' then (select c.reason from public.lot_corrections c where c.id = m.ref_id)
          when m.kind = 'count' then (select c.note from public.stock_counts c where c.id = m.ref_id)
          when m.kind = 'adjust' then (select a.note from public.stock_adjustments a where a.id = m.ref_id)
        end) order by m.at, m.id), '[]')
      from app.stock_moves m
      where m.batch_id = any (v_batches) and (p_location is null or m.location_id = p_location) and m.at >= p_from and m.at < p_until));
end;
$$;

-- Stock by the movements beside stock by the books, both before p_until. Pairs are valued at the cost of
-- their lot as it is now. The two agree today; on an older day these make them differ, and each is counted:
--   cancelled  a bill cancelled later: its pairs were out that day, but the books keep no entry for it
--   lots       pairs of a lot corrected later: the books show the right number from the first day
--   costs      the cost of a lot corrected after some of its pairs had already left at the old cost
--   other      anything else. It should always be 0.
create or replace function app.stock_check(p_business uuid, p_until timestamptz)
returns jsonb
language plpgsql stable
as $$
declare
  v_shelf bigint;
  v_way bigint;
  v_books bigint;
  v_cancelled bigint;
  v_lots bigint;
  v_costs bigint;
begin
  select coalesce(sum(m.qty * b.landed_cost), 0), coalesce(sum(m.qty * b.landed_cost) filter (where m.bill_cancelled), 0),
         coalesce(sum(m.qty * b.landed_cost) filter (where m.kind in ('opening', 'purchase', 'correct')), 0)
  into v_shelf, v_cancelled, v_lots
  from app.stock_moves m join public.batches b on b.id = m.batch_id where m.business_id = p_business and m.at < p_until;
  select coalesce(sum(case when l.step = 'sent' then l.qty else -l.qty end * b.landed_cost), 0) into v_way
  from public.transfer_lots l join public.batches b on b.id = l.batch_id where l.business_id = p_business and l.at < p_until;
  select coalesce(sum(l.amount), 0), v_lots - coalesce(sum(l.amount) filter (where l.kind = 'purchase'), 0) into v_books, v_lots
  from public.book_lines l where l.business_id = p_business and l.account = 'stock' and l.at < p_until;
  select coalesce(sum(x.d), 0) into v_costs from (
    select sum(l.qty * (l.landed_cost - y.landed_cost)) as d
    from public.bills b join public.bill_lines l on l.bill_id = b.id join public.batches y on y.id = l.batch_id
    where b.business_id = p_business and b.status <> 'cancelled' and b.billed_at < p_until
    union all
    select sum(l.qty * (y.landed_cost - l.landed_cost))
    from public.sales_returns r join public.sales_return_lines l on l.return_id = r.id join public.batches y on y.id = l.batch_id
    where r.business_id = p_business and not l.damaged and r.returned_at < p_until
    union all
    select sum(t.qty * y.landed_cost) from public.stock_counts c join public.stock_count_lots t on t.count_id = c.id join public.batches y on y.id = t.batch_id
    where c.business_id = p_business and c.counted_at < p_until
    union all
    select -sum(l.value) from public.stock_counts c join public.stock_count_lines l on l.count_id = c.id where c.business_id = p_business and c.counted_at < p_until
    union all
    select sum(l.qty * (l.landed_cost - y.landed_cost))
    from public.debit_notes n join public.debit_note_lines l on l.note_id = n.id join public.batches y on y.id = l.batch_id
    where n.business_id = p_business and n.noted_at < p_until
    union all
    select sum(l.qty * (y.landed_cost - l.landed_cost))
    from public.stock_adjustments a join public.stock_adjustment_lines l on l.adjustment_id = a.id join public.batches y on y.id = l.batch_id
    where a.business_id = p_business and a.adjusted_at < p_until
    union all
    select -sum(l.qty * y.landed_cost) from public.transfer_lots l join public.batches y on y.id = l.batch_id
    where l.business_id = p_business and l.step = 'written_off' and l.at < p_until
    union all
    select -sum(l.amount) from public.vouchers v join public.voucher_lines l on l.voucher_id = v.id join public.transfers t on t.id = v.ref_id
    where v.business_id = p_business and v.kind = 'stock' and l.account = 'stock' and v.at < p_until
  ) x;
  return jsonb_build_object('stock', v_shelf + v_way, 'books', v_books, 'cancelled', v_cancelled, 'lots', v_lots, 'costs', v_costs,
    'other', v_shelf + v_way - v_books - v_cancelled - v_lots - v_costs);
end;
$$;

-- Pairs of every lot and place at the start and the end of some days, and the pairs in and out in between by kind.
-- Costs and the check against the books are for the owner only.
create or replace function public.stock_period(p_from timestamptz, p_until timestamptz)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  v_owner boolean;
begin
  perform app.senior(v_biz, 'see the stock of another day');
  perform app.check_period(p_from, p_until);
  v_owner := public.member_role(v_biz) = 'owner';
  return jsonb_build_object(
    'stamp', app.shop_stamp(v_biz),
    'rows', (select coalesce(jsonb_agg(jsonb_build_object('location_id', x.location_id, 'batch_id', x.batch_id, 'opening', x.opening, 'closing', x.opening + coalesce(x.net, 0),
          'moved', coalesce(x.moved, '{}'))), '[]')
      from (
        select k.location_id, k.batch_id, sum(k.opening) as opening, sum(k.came - k.went) as net,
               jsonb_object_agg(k.kind, jsonb_build_array(k.came, k.went)) filter (where k.came <> 0 or k.went <> 0) as moved
        from (select m.location_id, m.batch_id, m.kind, coalesce(sum(m.qty) filter (where m.at < p_from), 0) as opening, 
                     coalesce(sum(m.qty) filter (where m.at >= p_from and m.qty > 0), 0) as came, coalesce(-sum(m.qty) filter (where m.at >= p_from and m.qty < 0), 0) as went
              from app.stock_moves m where m.business_id = v_biz and m.at < p_until group by 1, 2, 3) k
        group by 1, 2) x
      where x.opening <> 0 or x.moved is not null),
    'way', (select coalesce(jsonb_agg(jsonb_build_object('batch_id', w.batch_id, 'opening', w.opening, 'closing', w.closing)), '[]')
      from (select l.batch_id, coalesce(sum(case when l.step = 'sent' then l.qty else -l.qty end) filter (where l.at < p_from), 0) as opening,
                   sum(case when l.step = 'sent' then l.qty else -l.qty end) as closing
            from public.transfer_lots l where l.business_id = v_biz and l.at < p_until group by 1) w
      where w.opening <> 0 or w.closing <> 0))
    || case when v_owner then jsonb_build_object(
      'costs', (select coalesce(jsonb_object_agg(b.id, b.landed_cost), '{}') from public.batches b where b.business_id = v_biz),
      'checks', jsonb_build_object('opening', app.stock_check(v_biz, p_from), 'closing', app.stock_check(v_biz, p_until))) else '{}' end;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Stock adjustments
-- ---------------------------------------------------------------------------------------------

-- Lines, movements and the entry in the books. p_sign -1: the pairs leave.
-- Damaged, lost, found, single shoe: stock loss. A sample or gift is an expense. Own use is the owner's drawing.
create or replace function app.post_adjustment(p_id uuid, p_lots jsonb)
returns void
language plpgsql
as $$
declare
  a public.stock_adjustments%rowtype;
  v_value bigint;
  v_words text;
begin
  select * into a from public.stock_adjustments where id = p_id;
  insert into public.stock_adjustment_lines (business_id, adjustment_id, batch_id, qty, landed_cost)
  select a.business_id, a.id, (x ->> 'batch_id')::uuid, (x ->> 'qty')::integer, coalesce((x ->> 'cost')::bigint, b.landed_cost)
  from jsonb_array_elements(p_lots) x join public.batches b on b.id = (x ->> 'batch_id')::uuid;
  select sum(l.qty * l.landed_cost) into v_value from public.stock_adjustment_lines l where l.adjustment_id = a.id;
  v_words := case a.reason when 'damaged' then 'damaged' when 'lost' then 'lost' when 'found' then 'found' when 'sample' then 'given as sample or gift'
    when 'own_use' then 'taken for own use' else 'one shoe missing' end;
  perform app.post_voucher(a.business_id, a.staff_id, 'stock',
    'Stock adjustment SA-' || a.no || case when a.reverses is null then ', ' || v_words else ', takes back SA-' || (select o.no from public.stock_adjustments o where o.id = a.reverses) end
      || coalesce(': ' || a.note, ''),
    a.id, jsonb_build_array(
      jsonb_build_object('account', 'stock', 'amount', v_value),
      jsonb_build_object('account', case a.reason when 'sample' then 'other_expense' when 'own_use' then 'capital' else 'stock_loss' end, 'amount', -v_value)));
end;
$$;

-- p: {id, business_id, location_id, reason, note, photo, lots: [{batch_id, qty}]}. qty is always more than 0.
-- Returns its number.
create or replace function public.save_adjustment(p jsonb)
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid := (p ->> 'id')::uuid;
  v_biz uuid := (p ->> 'business_id')::uuid;
  v_place uuid := (p ->> 'location_id')::uuid;
  v_reason text := p ->> 'reason';
  v_me public.staff%rowtype := app.senior(v_biz, 'adjust stock');
  v_no integer;
begin
  select no into v_no from public.stock_adjustments where id = v_id and business_id = v_biz;
  if v_no is not null then
    return v_no;
  end if;
  if v_reason is null or v_reason not in ('damaged', 'lost', 'found', 'sample', 'own_use', 'single_shoe') then
    raise exception 'Choose the reason';
  end if;
  perform app.lock_stock(v_biz, v_place);
  if v_reason = 'found' then
    if coalesce(jsonb_array_length(p -> 'lots'), 0) = 0 or exists (
      select 1 from jsonb_array_elements(p -> 'lots') x
      where coalesce((x ->> 'qty')::integer, 0) not between 1 and 999
        or not exists (select 1 from public.batches b where b.id = (x ->> 'batch_id')::uuid and b.business_id = v_biz)
    ) then
      raise exception 'Enter the pairs that were found';
    end if;
  else
    perform app.check_lots(v_biz, v_place, p -> 'lots'); -- pairs kept for an order are not free
  end if;
  insert into public.stock_adjustments (id, business_id, location_id, staff_id, reason, note, photo)
  values (v_id, v_biz, v_place, v_me.id, v_reason, nullif(trim(p ->> 'note'), ''), nullif(p ->> 'photo', '')) returning no into v_no;
  perform app.post_adjustment(v_id, (select jsonb_agg(jsonb_build_object('batch_id', x ->> 'batch_id', 'qty', (x ->> 'qty')::integer * case v_reason when 'found' then 1 else -1 end))
    from jsonb_array_elements(p -> 'lots') x));
  return v_no;
end;
$$;

-- p: {id, adjustment_id, reason}. Once only, at the cost it was saved with.
create or replace function public.reverse_adjustment(p jsonb)
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid := (p ->> 'id')::uuid;
  a public.stock_adjustments%rowtype;
  v_me public.staff%rowtype;
  v_no integer;
begin
  select * into a from public.stock_adjustments where id = (p ->> 'adjustment_id')::uuid;
  if not found or not public.is_member(a.business_id) then
    raise exception 'Adjustment not found';
  end if;
  v_me := app.senior(a.business_id, 'take back an adjustment');
  perform app.lock_stock(a.business_id, a.location_id);
  select no into v_no from public.stock_adjustments where id = v_id and business_id = a.business_id;
  if v_no is not null then
    return v_no;
  end if;
  if a.reverses is not null then
    raise exception 'This one takes back another. Make a new adjustment instead.';
  end if;
  if exists (select 1 from public.stock_adjustments x where x.reverses = a.id) then
    raise exception 'SA-% was already taken back', a.no;
  end if;
  if a.reason = 'found' then
    perform app.check_lots(a.business_id, a.location_id,
      (select jsonb_agg(jsonb_build_object('batch_id', l.batch_id, 'qty', l.qty)) from public.stock_adjustment_lines l where l.adjustment_id = a.id));
  end if;
  insert into public.stock_adjustments (id, business_id, location_id, staff_id, reason, note, reverses)
  values (v_id, a.business_id, a.location_id, v_me.id, a.reason, app.need_reason(p ->> 'reason'), a.id) returning no into v_no;
  perform app.post_adjustment(v_id, (select jsonb_agg(jsonb_build_object('batch_id', l.batch_id, 'qty', -l.qty, 'cost', l.landed_cost))
    from public.stock_adjustment_lines l where l.adjustment_id = a.id));
  return v_no;
end;
$$;

-- The value is a cost, so only the owner gets it.
create or replace function public.adjustment_list(p_from timestamptz, p_until timestamptz)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  v_owner boolean;
begin
  perform app.senior(v_biz, 'see stock adjustments');
  perform app.check_period(p_from, p_until);
  v_owner := public.member_role(v_biz) = 'owner';
  return jsonb_build_object('stamp', app.shop_stamp(v_biz), 'rows', (select coalesce(jsonb_agg(jsonb_build_object(
      'id', a.id, 'no', a.no, 'at', a.adjusted_at, 'location_id', a.location_id, 'staff_id', a.staff_id, 'reason', a.reason, 'note', a.note, 'photo', a.photo is not null,
      'reverses', (select o.no from public.stock_adjustments o where o.id = a.reverses), 'reversed_by', (select o.no from public.stock_adjustments o where o.reverses = a.id),
      'lots', (select jsonb_agg(jsonb_build_object('batch_id', l.batch_id, 'qty', l.qty)) from public.stock_adjustment_lines l where l.adjustment_id = a.id),
      'value', case when v_owner then (select sum(l.qty * l.landed_cost) from public.stock_adjustment_lines l where l.adjustment_id = a.id) end) order by a.no desc), '[]')
    from public.stock_adjustments a where a.business_id = v_biz and a.adjusted_at >= p_from and a.adjusted_at < p_until));
end;
$$;

create or replace function public.adjustment_photo(p_id uuid)
returns text
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
begin
  perform app.senior(v_biz, 'see stock adjustments');
  return (select a.photo from public.stock_adjustments a where a.id = p_id and a.business_id = v_biz);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Prices of many sizes at once
-- p: {id, business_id, note, lines: [{variant_id, old_list, old_mrp, list, mrp, floor}]}. floor null: the
-- floor of each lot stays. Returns the number of sizes changed.
--
-- The new MRP and floor go to the lots that still have pairs, and to the newest lot. Every change is in the
-- audit log through the triggers of variants and batches, so post_bill() goes on accepting a selling price
-- that was right in the last 3 days. It does not do so for a floor or an MRP: a bill made just before would be
-- refused after the customer has left. So a higher floor or another MRP waits until all shifts are closed.
-- ---------------------------------------------------------------------------------------------
create or replace function public.change_prices(p jsonb)
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid := (p ->> 'id')::uuid;
  v_biz uuid := (p ->> 'business_id')::uuid;
  v_me public.staff%rowtype := app.owner(v_biz, 'change prices');
  v_rows jsonb;
  v_done jsonb;
  r record;
begin
  select lines into v_done from public.price_changes where id = v_id and business_id = v_biz;
  if v_done is not null then
    return jsonb_array_length(v_done);
  end if;
  if coalesce(jsonb_array_length(p -> 'lines'), 0) not between 1 and 5000 then
    raise exception 'Choose 1 to 5000 sizes';
  end if;
  if (select count(distinct x ->> 'variant_id') from jsonb_array_elements(p -> 'lines') x) <> jsonb_array_length(p -> 'lines') then
    raise exception 'A size is entered twice';
  end if;
  perform 1 from public.variants v where v.business_id = v_biz and v.id in (select (x ->> 'variant_id')::uuid from jsonb_array_elements(p -> 'lines') x) order by v.id for update;

  with asked as (
    select (x ->> 'variant_id')::uuid as id, (x ->> 'old_list')::bigint as old_list, (x ->> 'old_mrp')::bigint as old_mrp,
           (x ->> 'list')::bigint as list, (x ->> 'mrp')::bigint as mrp, (x ->> 'floor')::bigint as floor
    from jsonb_array_elements(p -> 'lines') x
  ), pairs as (
    select s.batch_id, sum(s.qty) as qty from (
      select m.batch_id, m.location_id, greatest(0, sum(m.qty)) as qty from public.stock_movements m where m.business_id = v_biz group by 1, 2
      union all
      select w.batch_id, null, w.qty from public.stock_on_the_way w where w.business_id = v_biz) s group by 1
  ), lots as (
    select b.id, b.variant_id, b.mrp, b.floor_price from public.batches b
    where b.business_id = v_biz and b.variant_id in (select a.id from asked a)
      and (exists (select 1 from pairs q where q.batch_id = b.id and q.qty > 0) or not exists (select 1 from public.batches n where n.variant_id = b.variant_id and n.lot_no > b.lot_no))
  )
  select jsonb_agg(jsonb_build_object('id', a.id, 'name', coalesce(d.name || ' ' || d.design_no || ', size ' || v.size || case when v.colour = '' then '' else ' ' || v.colour end, 'This size'),
      'ok', v.id is not null and v.made_for_item is null, 'was_list', v.list_price, 'was_mrp', v.mrp, 'old_list', a.old_list, 'old_mrp', a.old_mrp, 'list', a.list, 'mrp', a.mrp, 'floor', a.floor,
      'was_floor', l.top, 'low_floor', l.low, 'lots', coalesce(l.ids, '[]')))
  into v_rows
  from asked a
  left join public.variants v on v.id = a.id and v.business_id = v_biz
  left join public.designs d on d.id = v.design_id
  left join (select lots.variant_id, max(floor_price) as top, min(floor_price) as low, jsonb_agg(lots.id) as ids from lots group by 1) l on l.variant_id = a.id;

  for r in select * from jsonb_to_recordset(v_rows) as x (name text, ok boolean, was_list bigint, was_mrp bigint, was_floor bigint, low_floor bigint, old_list bigint, old_mrp bigint, list bigint, mrp bigint, floor bigint) loop
    if not r.ok then
      raise exception '%: its price cannot be changed here', r.name;
    end if;
    if r.was_list is distinct from r.old_list or r.was_mrp is distinct from r.old_mrp then
      raise exception '%: the price was changed meanwhile. Look at the list again.', r.name;
    end if;
    if coalesce(r.list, 0) <= 0 or coalesce(r.mrp, 0) <= 0 or r.floor < 0 then
      raise exception '%: enter valid prices', r.name;
    end if;
    if r.list > r.mrp then
      raise exception '%: the selling price is above the MRP', r.name;
    end if;
    if coalesce(r.floor, r.was_floor, 0) > r.list then
      raise exception '%: the selling price is below the floor price', r.name;
    end if;
    if (r.mrp <> r.was_mrp or r.floor > r.low_floor) and exists (select 1 from public.shifts s where s.business_id = v_biz and s.closed_at is null) then
      raise exception 'Close the shift on every counter first. A bill made just before a new MRP or a higher floor price would be refused.';
    end if;
  end loop;

  update public.variants v set list_price = x.list, mrp = x.mrp
  from jsonb_to_recordset(v_rows) as x (id uuid, list bigint, mrp bigint)
  where v.id = x.id and (v.list_price <> x.list or v.mrp <> x.mrp);
  -- An old lot may keep a lower MRP of its own; its floor cannot be above that.
  update public.batches b set mrp = case when x.mrp <> x.was_mrp then x.mrp else b.mrp end,
    floor_price = least(coalesce(x.floor, b.floor_price), case when x.mrp <> x.was_mrp then x.mrp else b.mrp end)
  from jsonb_to_recordset(v_rows) as x (id uuid, mrp bigint, was_mrp bigint, floor bigint, lots jsonb)
  where b.variant_id = x.id and x.lots ? b.id::text
    and ((x.mrp <> x.was_mrp and b.mrp <> x.mrp) or b.floor_price <> coalesce(x.floor, b.floor_price));
  insert into public.price_changes (id, business_id, staff_id, note, lines)
  select v_id, v_biz, v_me.id, coalesce(nullif(trim(p ->> 'note'), ''), 'Prices changed'),
         jsonb_agg(jsonb_build_object('variant_id', x.id, 'list', jsonb_build_array(x.was_list, x.list), 'mrp', jsonb_build_array(x.was_mrp, x.mrp),
           'floor', jsonb_build_array(x.was_floor, coalesce(x.floor, x.was_floor))))
  from jsonb_to_recordset(v_rows) as x (id uuid, was_list bigint, list bigint, was_mrp bigint, mrp bigint, was_floor bigint, low_floor bigint, floor bigint)
  where x.list <> x.was_list or x.mrp <> x.was_mrp or x.floor <> x.was_floor or x.floor <> x.low_floor
  having count(*) > 0
  returning lines into v_done;
  if v_done is null then
    raise exception 'Nothing is changed';
  end if;
  return jsonb_array_length(v_done);
end;
$$;

create or replace function public.price_change_list()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
begin
  perform app.owner(v_biz, 'see price changes');
  return jsonb_build_object('stamp', app.shop_stamp(v_biz), 'rows', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'at', c.changed_at, 'staff_id', c.staff_id, 'note', c.note, 'lines', c.lines)
      order by c.changed_at desc), '[]') from (select * from public.price_changes x where x.business_id = v_biz order by x.changed_at desc limit 20) c));
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- From a file
-- ---------------------------------------------------------------------------------------------

-- p: as receive_purchase(), with designs: [{id, design_no, name, brand, category, style, colour_hex, hsn, tax_class}] that are
-- made first. The whole file is one lot. Returns the lot number.
create or replace function public.import_stock(p jsonb)
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid := (p ->> 'id')::uuid;
  v_biz uuid := (p ->> 'business_id')::uuid;
  v_me public.staff%rowtype := app.senior(v_biz, 'receive stock');
  v_bill text := nullif(trim(p ->> 'vendor_bill_no'), '');
  v_text text;
begin
  if not exists (select 1 from public.purchases where id = v_id and business_id = v_biz) then
    if coalesce(jsonb_array_length(p -> 'lines'), 0) not between 1 and 3000 then
      raise exception 'A file may have 1 to 3000 rows';
    end if;
    if exists (select 1 from jsonb_array_elements(p -> 'lines') x where x ->> 'made_for_item' is not null) then
      raise exception 'Receive the pairs of an order from the order';
    end if;
    if v_bill is not null and exists (select 1 from public.purchases x where x.business_id = v_biz and x.vendor_id = (p ->> 'vendor_id')::uuid and lower(x.vendor_bill_no) = lower(v_bill)) then
      raise exception 'Bill % of this vendor is already entered', v_bill;
    end if;
    select x ->> 'design_no' into v_text from jsonb_array_elements(coalesce(p -> 'designs', '[]')) x
    where exists (select 1 from public.designs d where d.business_id = v_biz and lower(d.design_no) = lower(trim(x ->> 'design_no'))) limit 1;
    if found then
      raise exception 'Design number % is already used', v_text;
    end if;
    insert into public.designs (id, business_id, design_no, name, brand, category, style, colour_hex, hsn, tax_class)
    select (x ->> 'id')::uuid, v_biz, trim(x ->> 'design_no'), trim(x ->> 'name'), nullif(trim(x ->> 'brand'), ''), x ->> 'category', x ->> 'style', x ->> 'colour_hex', x ->> 'hsn', x ->> 'tax_class'
    from jsonb_array_elements(coalesce(p -> 'designs', '[]')) x;
    perform app.receive(v_biz, p, v_me.id);
  end if;
  return (select lot_no from public.purchases where id = v_id);
end;
$$;

-- p: {id, business_id, kind: vendor | customer | retailer, rows: [{name, mobile, gstin, state_code, address, credit_limit, credit_days}]}.
-- Returns the number added.
create or replace function public.import_parties(p jsonb)
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid := (p ->> 'id')::uuid;
  v_biz uuid := (p ->> 'business_id')::uuid;
  v_rows jsonb := coalesce(p -> 'rows', '[]');
  v_text text;
begin
  perform app.senior(v_biz, 'add people from a file');
  if v_id is null or p ->> 'kind' is null or p ->> 'kind' not in ('vendor', 'customer', 'retailer') then
    raise exception 'Choose vendors, customers or retailers';
  end if;
  if jsonb_array_length(v_rows) not between 1 and 3000 then
    raise exception 'A file may have 1 to 3000 rows';
  end if;
  -- The ids come from the id of the file, so sending it again adds nobody twice.
  if exists (select 1 from public.parties where id = md5(v_id || ':1')::uuid and business_id = v_biz) then
    return jsonb_array_length(v_rows);
  end if;
  select x ->> 'mobile' into v_text from jsonb_array_elements(v_rows) x
  where exists (select 1 from public.parties y where y.business_id = v_biz and y.kind = p ->> 'kind' and y.mobile = x ->> 'mobile') limit 1;
  if found then
    raise exception 'Mobile % is already in the list', v_text;
  end if;
  insert into public.parties (id, business_id, kind, name, mobile, gstin, state_code, address, credit_limit, credit_days)
  select md5(v_id || ':' || o.n)::uuid, v_biz, p ->> 'kind', trim(o.x ->> 'name'), nullif(o.x ->> 'mobile', ''), nullif(o.x ->> 'gstin', ''),
         coalesce(left(nullif(o.x ->> 'gstin', ''), 2), nullif(o.x ->> 'state_code', '')), nullif(trim(o.x ->> 'address'), ''),
         coalesce((o.x ->> 'credit_limit')::bigint, 0), coalesce((o.x ->> 'credit_days')::integer, 0)
  from jsonb_array_elements(v_rows) with ordinality as o (x, n);
  return jsonb_array_length(v_rows);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Vendor orders
-- ---------------------------------------------------------------------------------------------

-- p: {id, business_id, vendor_id, due_on, note, lines: [{variant_id, qty}]}. Returns its number.
create or replace function public.save_vendor_order(p jsonb)
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid := (p ->> 'id')::uuid;
  v_biz uuid := (p ->> 'business_id')::uuid;
  v_me public.staff%rowtype := app.senior(v_biz, 'plan buying');
  v_due date := (p ->> 'due_on')::date;
begin
  if not exists (select 1 from public.vendor_orders where id = v_id and business_id = v_biz) then
    if coalesce(jsonb_array_length(p -> 'lines'), 0) = 0 then
      raise exception 'Nothing to order';
    end if;
    if v_due < public.ist_day(now()) then
      raise exception 'The day it is expected is over';
    end if;
    insert into public.vendor_orders (id, business_id, vendor_id, placed_by, due_on, note)
    values (v_id, v_biz, (p ->> 'vendor_id')::uuid, v_me.id, v_due, nullif(trim(p ->> 'note'), ''));
    insert into public.vendor_order_lines (business_id, order_id, variant_id, qty)
    select v_biz, v_id, (x ->> 'variant_id')::uuid, (x ->> 'qty')::integer from jsonb_array_elements(p -> 'lines') x;
  end if;
  return (select no from public.vendor_orders where id = v_id);
end;
$$;

-- All orders, the closed ones too: they used up their part of the deliveries.
create or replace function public.vendor_order_list()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
begin
  perform app.senior(v_biz, 'plan buying');
  return jsonb_build_object('stamp', app.shop_stamp(v_biz), 'orders', (select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'no', o.no, 'at', o.placed_at, 'by', o.placed_by,
      'vendor_id', o.vendor_id, 'vendor', v.name, 'due_on', o.due_on, 'note', o.note, 'closed_at', o.closed_at, 'closed_by', o.closed_by,
      'lines', (select coalesce(jsonb_agg(jsonb_build_object('variant_id', l.variant_id, 'qty', l.qty)), '[]') from public.vendor_order_lines l where l.order_id = o.id)) order by o.no desc), '[]')
    from public.vendor_orders o join public.parties v on v.id = o.vendor_id where o.business_id = v_biz));
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Shelves
-- ---------------------------------------------------------------------------------------------

-- An empty shelf takes the entry away.
create or replace function public.save_shelf(p_design uuid, p_location uuid, p_shelf text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
  v_shelf text := nullif(trim(p_shelf), '');
begin
  perform app.senior(v_biz, 'write down shelves');
  if v_shelf is null then
    delete from public.design_shelves where business_id = v_biz and design_id = p_design and location_id = p_location;
  else
    if length(v_shelf) > 20 then
      raise exception 'A shelf has at most 20 letters';
    end if;
    insert into public.design_shelves (business_id, design_id, location_id, shelf) values (v_biz, p_design, p_location, v_shelf)
    on conflict (business_id, design_id, location_id) do update set shelf = excluded.shelf where design_shelves.shelf <> excluded.shelf;
  end if;
end;
$$;

create or replace function public.stock_shelves()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
begin
  if v_biz is null then
    raise exception 'Only the shop can see its shelves' using errcode = '42501';
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('design_id', s.design_id, 'location_id', s.location_id, 'shelf', s.shelf)), '[]') from public.design_shelves s where s.business_id = v_biz);
end;
$$;

do $$
declare
  f text;
begin
  execute 'revoke all on function public.stock_adjustment_line_stock() from public, anon, authenticated';
  foreach f in array array[
    'stock_history(timestamptz, timestamptz, uuid, uuid, uuid, uuid)', 'stock_period(timestamptz, timestamptz)', 'save_adjustment(jsonb)', 'reverse_adjustment(jsonb)',
    'adjustment_list(timestamptz, timestamptz)', 'adjustment_photo(uuid)', 'change_prices(jsonb)', 'price_change_list()', 'import_stock(jsonb)', 'import_parties(jsonb)',
    'save_vendor_order(jsonb)', 'vendor_order_list()', 'save_shelf(uuid, uuid, text)', 'stock_shelves()'
  ] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end;
$$;
