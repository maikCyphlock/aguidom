-- Conciliación automática de Binance. A cada familia le tocan unos céntimos
-- propios (15,07), y así se sabe de quién es un pago sin captura ni referencia:
-- Binance no entrega la nota, y su número de orden puede ser distinto para quien
-- paga y para quien cobra.

alter table representatives add column binance_cents smallint unique check (binance_cents between 1 and 99);

-- Los céntimos libres más bajos. Con más de 99 familias, las demás quedan sin ellos y mandan la captura.
create function set_binance_cents() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtext('binance_cents'));
  new.binance_cents := (
    select n from generate_series(1, 99) n
    where not exists (select 1 from public.representatives r where r.binance_cents = n) order by n limit 1);
  return new;
end $$;
create trigger set_binance_cents before insert on representatives
  for each row execute function set_binance_cents();
update representatives r set binance_cents = t.n
  from (select id, row_number() over (order by created_at, id) as n from representatives) t
  where t.id = r.id and t.n <= 99;

alter table payments drop constraint payments_source_check;
alter table payments add constraint payments_source_check check (source in ('portal', 'admin', 'binance'));

create table binance_received (
  id text primary key,
  amount numeric(18, 8) not null check (amount > 0),
  payer_name text,
  received_at timestamptz not null,
  -- El día en la zona horaria del club.
  received_on date not null,
  payment_id uuid unique references payments (id)
);

-- Una sola fila. Sin synced_at, Binance no está conectado y se paga con captura.
create table binance_sync (
  only_row boolean primary key default true check (only_row),
  tried_at timestamptz,
  synced_at timestamptz
);
insert into binance_sync default values;

create function private.approve_payment(p_payment_id uuid) returns void
language plpgsql set search_path = '' as $$
declare
  current_status public.payment_status;
  item record;
  new_end date;
begin

  select status into current_status from public.payments where id = p_payment_id for update;
  if not found then raise exception 'El pago no existe'; end if;
  if current_status <> 'pending' then raise exception 'Este pago ya fue revisado'; end if;

  for item in
    select i.id, i.subscription_id, i.months, s.next_due_on, s.status
    from public.payment_items i
    join public.subscriptions s on s.id = i.subscription_id
    where i.payment_id = p_payment_id
    order by i.subscription_id
    for update of s
  loop
    if item.status = 'cancelled' then
      raise exception 'La suscripción fue cancelada; rechaza el pago o crea una nueva';
    end if;
    new_end := public.subscription_add_months(item.subscription_id, item.months);
    update public.payment_items
      set period_start = item.next_due_on, period_end = new_end where id = item.id;
    update public.subscriptions set next_due_on = new_end where id = item.subscription_id;
  end loop;

  update public.payments
    set status = 'approved', reviewed_by = auth.uid(), reviewed_at = now()
    where id = p_payment_id;

  -- Si lo aprueba una persona, el pago de Binance que le corresponde queda usado.
  update public.binance_received b set payment_id = p_payment_id
    from public.payments p
    where p.id = p_payment_id and p.method_name ~* 'binance' and b.payment_id is null
      and not exists (select 1 from public.binance_received x where x.payment_id = p.id)
      and b.id = (
        select min(c.id) from public.binance_received c
        where c.payment_id is null and round(c.amount, 2) = p.paid_amount and abs(c.received_on - p.paid_on) <= 3
        having count(*) = 1);
end $$;

create or replace function approve_payment(p_payment_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'No autorizado' using errcode = '42501'; end if;
  perform private.approve_payment(p_payment_id);
end $$;

-- Lo que cada familia puede mandar: lo que toca por 1 a 6 períodos. Igual que
-- el portal: los atletas a los que ya les toca o, si todos están al día, todos.
create function private.binance_expected()
returns table (representative_id uuid, cents smallint, items jsonb, due numeric)
language sql stable set search_path = '' as $$
  with subs as (
    select o.id, o.representative_id, o.billing_state <> 'up_to_date' as due_now,
      bool_or(o.billing_state <> 'up_to_date') over (partition by o.representative_id) as any_due
    from public.subscription_overview o
    where o.status = 'active' and o.currency = 'USD' and not o.has_pending_payment
  )
  select s.representative_id, r.binance_cents,
    jsonb_agg(jsonb_build_object('subscription_id', s.id, 'periods', n)), sum(q.amount_due)
  from subs s
  join public.representatives r on r.id = s.representative_id
  cross join generate_series(1, 6) n
  cross join lateral public.quote_subscription(s.id, n) q
  where s.due_now or not s.any_due
  group by s.representative_id, r.binance_cents, n
  having sum(q.amount_due) > 0;
$$;

-- Turno para consultar a Binance: una vez cada 5 segundos entre todos. Devuelve
-- desde cuándo pedir, o null si no toca.
create function claim_binance_sync() returns timestamptz
language sql security definer set search_path = '' as $$
  update public.binance_sync set tried_at = clock_timestamp()
    where tried_at is null or tried_at < clock_timestamp() - interval '5 seconds'
    returning greatest(synced_at - interval '1 day', now() - interval '7 days');
$$;

-- La llama el servidor con lo recibido: [{"id", "amount", "at", "payer"}].
-- Aprueba solo cuando hay una única respuesta posible. Devuelve cuántos aprobó.
create function save_binance(p_received jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare
  got record;
  found_id uuid;
  matches int;
  family record;
  method uuid;
  approved int := 0;
begin
  -- Bloquea la fila: dos consultas a la vez no pueden usar el mismo pago.
  update public.binance_sync set synced_at = now();
  select id into method from public.payment_methods where active and name ~* 'binance' order by name limit 1;
  if method is null then return 0; end if;

  -- La cuenta puede ser personal: solo se guarda lo que se parece a una mensualidad.
  insert into public.binance_received (id, amount, payer_name, received_at, received_on)
    select x.id, x.amount, nullif(btrim(x.payer), ''), x.at, (x.at at time zone s.timezone)::date
    from jsonb_to_recordset(p_received) as x(id text, amount numeric, at timestamptz, payer text)
    cross join public.settings s
    where x.at > now() - interval '7 days' and (
      exists (select 1 from private.binance_expected() e where x.amount >= e.due and x.amount < e.due + 1)
      or exists (select 1 from public.payments p where p.status = 'pending' and p.method_name ~* 'binance'
        and (x.amount >= p.amount_due and x.amount < p.amount_due + 1 or round(x.amount, 2) = p.paid_amount)))
  on conflict (id) do nothing;

  for got in
    select * from public.binance_received
    where payment_id is null and received_at > now() - interval '7 days' order by received_at, id
  loop
    begin
      -- Primero, quien ya mandó la captura.
      select count(*), min(p.id::text)::uuid into matches, found_id
        from public.payments p join public.representatives r on r.id = p.representative_id
        where p.status = 'pending' and p.method_name ~* 'binance' and p.currency = 'USD'
          and got.amount = p.amount_due + r.binance_cents / 100.0
          and abs(got.received_on - p.paid_on) <= 3
          and not exists (select 1 from public.binance_received b where b.payment_id = p.id);
      -- Si los céntimos de otra familia dan el mismo total, lo decide una persona.
      select count(*) into family from (
        select 1 from private.binance_expected() e
        where got.amount = e.due + e.cents / 100.0) t;
      if matches + family.count <> 1 then continue; end if;

      if matches = 0 then
        select e.* into family from private.binance_expected() e where got.amount = e.due + e.cents / 100.0;
        found_id := private.submit_payment(true, family.representative_id, family.items, method,
          round(got.amount, 2), 'USD', got.received_on, got.id, null, null);
        update public.payments set source = 'binance' where id = found_id;
      end if;
      update public.binance_received set payment_id = found_id where id = got.id;
      perform private.approve_payment(found_id);
      approved := approved + 1;
    exception when others then
      -- Un pago que no se puede aprobar no frena a los demás: queda para revisar.
      raise warning 'binance %: %', got.id, sqlerrm;
    end;
  end loop;
  return approved;
end $$;

alter table binance_received enable row level security;
alter table binance_sync enable row level security;
revoke all on binance_received, binance_sync from anon, authenticated;
grant select on binance_received, binance_sync to authenticated;
create policy admin_read on binance_received for select to authenticated using ((select is_admin()));
create policy admin_read on binance_sync for select to authenticated using ((select is_admin()));

revoke execute on function set_binance_cents(), claim_binance_sync(), save_binance(jsonb)
  from public, anon, authenticated, service_role;
revoke execute on function private.approve_payment(uuid), private.binance_expected() from public;
grant execute on function claim_binance_sync(), save_binance(jsonb) to service_role;

-- El portal muestra los céntimos de la familia solo si Binance está conectado.
alter function portal_view(uuid) rename to portal_view_rates;
alter function portal_view_rates(uuid) set schema private;
create function portal_view(p_link uuid) returns jsonb
language sql security definer set search_path = '' as $$
  select private.portal_view_rates(p_link) || jsonb_build_object('binance_cents', (
    select r.binance_cents from public.access_links l
    join public.representatives r on r.id = l.representative_id
    join public.binance_sync s on s.synced_at > now() - interval '3 days'
    where l.id = p_link and l.revoked_at is null));
$$;
revoke execute on function private.portal_view_rates(uuid), portal_view(uuid) from public, anon, authenticated, service_role;
grant execute on function portal_view(uuid) to anon, authenticated;
