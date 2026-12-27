-- Footwear OS: the brand of each design, for every screen. The column has been there from the start; the
-- shop's snapshot does not carry it, so it comes as a small list of its own.
do $$
begin
  if to_regprocedure('public.live_brands()') is not null then
    raise exception 'This file was already run. There is nothing more to do.';
  end if;
end;
$$;

create function public.live_brands()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_biz uuid := app.my_shop();
begin
  if v_biz is null then
    raise exception 'Only the shop can open this' using errcode = '42501';
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'brand', trim(d.brand))), '[]')
          from public.designs d where d.business_id = v_biz and trim(d.brand) <> '');
end;
$$;
revoke all on function public.live_brands() from public, anon;
grant execute on function public.live_brands() to authenticated;
