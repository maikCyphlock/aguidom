-- Tasa del BCV por día. Cada pago en otra moneda guarda la tasa de su fecha y lo
-- que abona en la moneda del plan, así un cambio posterior no altera lo cobrado.

create table exchange_rates (
  -- Fecha valor: desde cuándo rige. Fines de semana y feriados usan la anterior.
  day date not null,
  -- Bolívares por dólar.
  rate numeric(16, 4) not null check (rate > 0),
  source text not null default 'manual' check (source in ('bcv', 'manual')),
  updated_at timestamptz not null default now(),
  -- Conviven: la escrita por el administrador manda, y al quitarla vuelve la del BCV.
  primary key (day, source)
);

alter table settings add column underpaid_tolerance numeric(5, 2) not null default 1
  check (underpaid_tolerance between 0 and 100);

alter table payments
  add column exchange_rate numeric(16, 4),
  add column rate_day date,
  -- Lo pagado, en la moneda del plan. Null: falta la tasa de esa fecha.
  add column credited_amount numeric(16, 2);

-- Diez días cubren los feriados más largos; más atrás sería una tasa vieja.
create function rate_on(p_day date) returns exchange_rates
language sql stable security definer set search_path = '' as $$
  select r from public.exchange_rates r
  where r.day between p_day - 10 and p_day order by r.day desc, r.source desc limit 1;
$$;

create function apply_exchange_rate() returns trigger
language plpgsql security definer set search_path = '' as $$
declare found_rate public.exchange_rates;
begin
  if new.paid_currency = new.currency then
    new.exchange_rate := null;
    new.rate_day := null;
    new.credited_amount := new.paid_amount;
    return new;
  end if;

  if new.exchange_rate is null then
    found_rate := public.rate_on(new.paid_on);
    new.exchange_rate := found_rate.rate;
    new.rate_day := found_rate.day;
  end if;
  new.credited_amount := case
    when new.currency = 'USD' and new.paid_currency = 'VES' then round(new.paid_amount / new.exchange_rate, 2)
    when new.currency = 'VES' and new.paid_currency = 'USD' then round(new.paid_amount * new.exchange_rate, 2)
  end;

  if tg_op = 'UPDATE' and new.status = 'approved' and old.status <> 'approved' and new.credited_amount is null then
    raise exception 'Falta la tasa del %. Cárgala en Ajustes y vuelve a aprobar', to_char(new.paid_on, 'DD/MM/YYYY');
  end if;
  return new;
end $$;
create trigger apply_exchange_rate before insert or update on payments
  for each row execute function apply_exchange_rate();
update payments set credited_amount = null;

-- Una tasa nueva o corregida recalcula solo lo que sigue en revisión.
create function refresh_pending_rates() returns trigger
language plpgsql security definer set search_path = '' as $$
declare changed date := case when tg_op = 'DELETE' then old.day else new.day end;
begin
  update public.payments set exchange_rate = null
    where status = 'pending' and paid_currency <> currency
      and paid_on between changed and changed + 10;
  return null;
end $$;
create trigger refresh_pending_rates after insert or update or delete on exchange_rates
  for each row execute function refresh_pending_rates();

create trigger audit after update or delete on exchange_rates
  for each row execute function write_audit();

-- La llama el servidor con lo que publica la fuente: [{"day": "...", "rate": 1.23}].
-- Devuelve cuántas tasas cambiaron.
create function save_rates(p_rates jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare changed int;
begin
  insert into public.exchange_rates as r (day, rate, source)
    select distinct on (x.day) x.day, round(x.rate, 4), 'bcv'
    from jsonb_to_recordset(p_rates) as x(day date, rate numeric)
    where x.rate > 0 and x.day between public.club_today() - 60 and public.club_today() + 10
    order by x.day
  on conflict (day, source) do update set rate = excluded.rate, updated_at = now()
    where r.rate <> excluded.rate;
  get diagnostics changed = row_count;
  return changed;
end $$;

alter table exchange_rates enable row level security;
revoke all on exchange_rates from anon, authenticated;
grant select, insert, update, delete on exchange_rates to authenticated;
create policy admin_all on exchange_rates for all to authenticated
  using ((select is_admin())) with check ((select is_admin()));

revoke execute on function rate_on(date), apply_exchange_rate(), refresh_pending_rates(), save_rates(jsonb)
  from public, anon, authenticated, service_role;
grant execute on function save_rates(jsonb) to service_role;

-- El portal suma las tasas recientes a lo que ya mostraba.
alter function portal_view(uuid) rename to portal_view_base;
alter function portal_view_base(uuid) set schema private;
create function portal_view(p_link uuid) returns jsonb
language sql security definer set search_path = '' as $$
  -- Con un enlace que no sirve, la base es null y todo queda en null.
  select private.portal_view_base(p_link) || jsonb_build_object('rates', coalesce((
    select jsonb_agg(jsonb_build_object('day', r.day, 'rate', r.rate) order by r.day desc)
    from (
      select distinct on (day) day, rate from public.exchange_rates
      where day between public.club_today() - 60 and public.club_today() order by day, source desc
    ) r
  ), '[]'));
$$;
revoke execute on function private.portal_view_base(uuid), portal_view(uuid) from public, anon, authenticated, service_role;
grant execute on function portal_view(uuid) to anon, authenticated;
