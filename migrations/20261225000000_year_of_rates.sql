-- Un año de tasas: una captura vieja también se convierte a la de su fecha.

create or replace function save_rates(p_rates jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare changed int;
begin
  insert into public.exchange_rates as r (day, rate, source)
    select distinct on (x.day) x.day, round(x.rate, 4), 'bcv'
    from jsonb_to_recordset(p_rates) as x(day date, rate numeric)
    where x.rate > 0 and x.day between public.club_today() - 400 and public.club_today() + 10
    order by x.day
  on conflict (day, source) do update set rate = excluded.rate, updated_at = now()
    where r.rate <> excluded.rate;
  get diagnostics changed = row_count;
  return changed;
end $$;

create or replace function portal_view(p_link uuid) returns jsonb
language sql security definer set search_path = '' as $$
  -- Con un enlace que no sirve, la base es null y todo queda en null.
  select private.portal_view_base(p_link) || jsonb_build_object('rates', coalesce((
    select jsonb_agg(jsonb_build_object('day', r.day, 'rate', r.rate) order by r.day desc)
    from (
      select distinct on (day) day, rate from public.exchange_rates
      where day between public.club_today() - 400 and public.club_today() order by day, source desc
    ) r
  ), '[]'));
$$;
