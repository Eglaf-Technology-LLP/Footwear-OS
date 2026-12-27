-- Footwear OS: the stamp of the shop now also changes with the tables that have no audit trail, so that
-- every connected module hears of a change the same way.
create or replace function app.shop_stamp(p_business uuid)
returns text
language plpgsql stable
as $$
declare
  t text;
  v_part text;
  v_all text;
begin
  select concat_ws('|',
    (select max(a.id) from public.audit_events a where a.business_id = p_business and a.at >= now() - interval '2 days' and a.table_name <> 'approval_requests'),
    (select count(*) from public.audit_events a where a.business_id = p_business and a.at >= public.ist_day(now())::timestamp at time zone 'Asia/Kolkata' and a.table_name <> 'approval_requests'),
    (select max(m.id) from public.stock_movements m where m.business_id = p_business),
    (select count(*) from public.purchases p where p.business_id = p_business)) into v_all;
  foreach t in array array[
    'designs', 'offers', 'locations', 'firms', 'reorder_minimums', 'vendor_orders', 'materials', 'karigar_jobs', 'custom_orders', 'custom_order_items',
    'custom_order_events', 'online_orders', 'online_order_holds', 'online_order_events', 'attendance_punches', 'customer_consents', 'campaigns',
    'campaign_customers', 'bank_statement_lines'
  ] loop
    execute format('select sum(hashtext(x.ctid::text || x.xmin::text))::text from public.%I x where x.business_id = $1', t) into v_part using p_business;
    v_all := v_all || '|' || coalesce(v_part, '');
  end loop;
  return md5(v_all);
end;
$$;
