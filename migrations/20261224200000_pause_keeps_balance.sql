-- La pausa congela el saldo: quien debía sigue debiendo lo mismo y quien pagó
-- por adelantado no pierde meses. Además, los meses de un pago quedan fijos al
-- enviarlo, aunque luego cambie el plan.

alter table subscriptions
  -- Día del mes en que paga, si settings.cutoff_day es null.
  add column anchor_day smallint check (anchor_day between 1 and 31),
  add column paused_on date;
update subscriptions set
  anchor_day = extract(day from starts_on),
  paused_on = case when status = 'paused' then club_today() end;
alter table subscriptions
  alter column anchor_day set not null,
  add check ((status = 'paused') = (paused_on is not null));

alter table payment_items add column months smallint check (months > 0);
update payment_items i set months = i.periods * p.interval_months
  from subscriptions s join plans p on p.id = s.plan_id where s.id = i.subscription_id;
alter table payment_items alter column months set not null;

-- Mueve el próximo pago: meses negativos lo devuelven.
create or replace function subscription_add_months(sub_id uuid, months int) returns date
language sql stable security definer set search_path = '' as $$
  select public.add_periods(s.next_due_on, months, coalesce(c.cutoff_day, s.anchor_day)::int)
  from public.subscriptions s cross join public.settings c
  where s.id = sub_id;
$$;

create or replace function subscription_period_end(sub_id uuid, periods int) returns date
language sql stable security definer set search_path = '' as $$
  select public.subscription_add_months(s.id, periods * p.interval_months)
  from public.subscriptions s join public.plans p on p.id = s.plan_id
  where s.id = sub_id;
$$;

-- Próximo pago si se reactiva en esa fecha. La pausa congela el saldo: quien
-- debía sigue debiendo lo mismo y quien pagó por adelantado no pierde meses.
create or replace function subscription_resume_date(sub_id uuid, resume_on date) returns date
language sql stable security definer set search_path = '' as $$
  select case when extract(day from pause) = 0
    then public.subscription_add_months(s.id, (extract(year from pause) * 12 + extract(month from pause))::int)
    else (s.next_due_on + pause)::date end
  from public.subscriptions s
  cross join lateral (select age(greatest(resume_on, s.paused_on)::timestamp, s.paused_on::timestamp) as pause) t
  where s.id = sub_id;
$$;

create or replace function private.submit_payment(
  by_admin boolean,
  p_representative_id uuid,
  p_items jsonb,
  p_method_id uuid,
  p_paid_amount numeric,
  p_paid_currency text,
  p_paid_on date,
  p_reference text,
  p_receipt_type text,
  p_receipt_base64 text
) returns uuid
language plpgsql set search_path = '' as $$
declare
  method public.payment_methods;
  sub record;
  quote record;
  item record;
  new_id uuid;
  total numeric := 0;
  cur text;
begin
  select * into method from public.payment_methods where id = p_method_id and active;
  if not found then raise exception 'Método de pago no disponible'; end if;
  if method.requires_reference and coalesce(btrim(p_reference), '') = '' then
    raise exception 'Falta la referencia del pago';
  end if;
  -- El administrador puede cargar un pago sin foto (por ejemplo, efectivo).
  if method.requires_receipt and not by_admin and coalesce(p_receipt_base64, '') = '' then
    raise exception 'Falta la foto del comprobante';
  end if;
  if p_paid_on is null or p_paid_on > public.club_today() then
    raise exception 'La fecha del pago no es válida';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'El pago no indica a qué atleta corresponde';
  end if;

  insert into public.payments (
    representative_id, source, method_id, method_name, reference,
    amount_due, currency, paid_amount, paid_currency, paid_on
  ) values (
    p_representative_id, case when by_admin then 'admin' else 'portal' end,
    method.id, method.name, nullif(btrim(p_reference), ''),
    0, 'USD', p_paid_amount, p_paid_currency, p_paid_on
  ) returning id into new_id;

  if coalesce(p_receipt_base64, '') <> '' then
    insert into public.receipts (payment_id, content_type, data)
    values (new_id, p_receipt_type, decode(p_receipt_base64, 'base64'));
  end if;

  for item in
    select x.subscription_id, coalesce(x.periods, 1) as periods
    from jsonb_to_recordset(p_items) as x(subscription_id uuid, periods int)
    order by x.subscription_id
  loop
    if item.periods not between 1 and 12 then
      raise exception 'Cantidad de períodos no válida';
    end if;

    select s.id, p.name as plan_name, p.interval_months into sub
    from public.subscriptions s
    join public.athletes a on a.id = s.athlete_id
    join public.plans p on p.id = s.plan_id
    where s.id = item.subscription_id
      and a.representative_id = p_representative_id
      and s.status = 'active'
    for update of s;
    if not found then raise exception 'La suscripción no está activa o no es de este representante'; end if;

    if exists (
      select 1 from public.payment_items i
      join public.payments p on p.id = i.payment_id
      where i.subscription_id = sub.id and p.status = 'pending'
    ) then
      raise exception 'Ya hay un pago en revisión para este atleta';
    end if;

    select * into quote from public.quote_subscription(sub.id, item.periods);
    if cur is not null and cur <> quote.currency then
      raise exception 'No se pueden mezclar monedas en un mismo pago';
    end if;
    cur := quote.currency;
    total := total + quote.amount_due;

    insert into public.payment_items (
      payment_id, subscription_id, periods, months, plan_name, list_amount, discount_amount, amount_due
    ) values (
      new_id, sub.id, item.periods, item.periods * sub.interval_months, sub.plan_name,
      quote.list_amount, quote.discount_amount, quote.amount_due
    );
  end loop;

  update public.payments set amount_due = total, currency = cur where id = new_id;
  return new_id;
end $$;

create or replace function approve_payment(p_payment_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  current_status public.payment_status;
  item record;
  new_end date;
begin
  if not public.is_admin() then raise exception 'No autorizado' using errcode = '42501'; end if;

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
end $$;

-- Devuelve a la cola un pago ya revisado. Si estaba aprobado, el vencimiento
-- retrocede lo que avanzó. Primero va el pago aprobado más reciente.
create or replace function reopen_payment(p_payment_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  previous public.payment_status;
  item record;
begin
  if not public.is_admin() then raise exception 'No autorizado' using errcode = '42501'; end if;

  select status into previous from public.payments where id = p_payment_id for update;
  if not found then raise exception 'El pago no existe'; end if;
  if previous = 'pending' then raise exception 'Este pago ya está en revisión'; end if;

  for item in
    select i.id, i.subscription_id, i.months, i.period_start, i.period_end, s.next_due_on
    from public.payment_items i
    join public.subscriptions s on s.id = i.subscription_id
    where i.payment_id = p_payment_id
    order by i.subscription_id
    for update of s
  loop
    if exists (
      select 1 from public.payment_items i
      join public.payments p on p.id = i.payment_id
      where i.subscription_id = item.subscription_id and p.status = 'pending'
    ) then
      raise exception 'Este atleta ya tiene otro pago en revisión';
    end if;
    if previous = 'approved' then
      if exists (
        select 1 from public.payment_items i
        join public.payments p on p.id = i.payment_id
        where i.subscription_id = item.subscription_id and p.status = 'approved'
          and i.period_start > item.period_start
      ) then
        raise exception 'Hay un pago aprobado posterior; reábrelo primero';
      end if;
      -- Si hubo una pausa después, el vencimiento ya no es period_end.
      update public.subscriptions
        set next_due_on = case when next_due_on = item.period_end then item.period_start
          else greatest(starts_on, public.subscription_add_months(id, -item.months)) end
        where id = item.subscription_id;
      update public.payment_items set period_start = null, period_end = null where id = item.id;
    end if;
  end loop;

  update public.payments
    set status = 'pending', rejection_reason = null, reviewed_by = null, reviewed_at = null
    where id = p_payment_id;
end $$;

create or replace function create_subscription(p_athlete_id uuid, p_plan_id uuid, p_starts_on date) returns uuid
language plpgsql security definer set search_path = '' as $$
declare new_id uuid;
begin
  if not public.is_admin() then raise exception 'No autorizado' using errcode = '42501'; end if;
  insert into public.subscriptions (athlete_id, plan_id, starts_on, next_due_on, anchor_day)
    select p_athlete_id, id, p_starts_on, p_starts_on, extract(day from p_starts_on) from public.plans where id = p_plan_id and active
    returning id into new_id;
  if new_id is null then raise exception 'El plan no está disponible'; end if;
  return new_id;
end $$;

-- Pausar, cancelar o reactivar. Al reactivar, el próximo pago toca en
-- p_resume_on; si no se indica, la pausa congela el saldo.
create or replace function set_subscription_status(
  p_subscription_id uuid, p_status public.subscription_status, p_resume_on date default null
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  sub public.subscriptions;
  new_due date;
begin
  if not public.is_admin() then raise exception 'No autorizado' using errcode = '42501'; end if;
  select * into sub from public.subscriptions where id = p_subscription_id for update;
  if not found then raise exception 'La suscripción no existe'; end if;
  if sub.status = 'cancelled' then raise exception 'Una suscripción cancelada no se reactiva; crea una nueva'; end if;

  new_due := sub.next_due_on;
  if sub.status = 'paused' and p_status = 'active' then
    new_due := greatest(sub.next_due_on,
      coalesce(p_resume_on, public.subscription_resume_date(sub.id, public.club_today())));
  end if;

  update public.subscriptions set
    status = p_status,
    paused_on = case when p_status = 'paused' then coalesce(sub.paused_on, public.club_today()) end,
    next_due_on = new_due,
    -- Conserva el día de pago (31 aunque pase por febrero) salvo que cambie.
    anchor_day = case when new_due = public.add_periods(new_due, 0, sub.anchor_day)
      then sub.anchor_day else extract(day from new_due) end
  where id = p_subscription_id;
end $$;

create or replace view subscription_overview with (security_invoker = true) as
select s.id, s.athlete_id, a.full_name as athlete_name,
  a.representative_id, r.full_name as representative_name, r.phone,
  s.plan_id, p.name as plan_name, s.status, s.next_due_on,
  q.list_amount, q.discount_amount, q.amount_due, q.currency,
  case
    when s.status <> 'active' then s.status::text
    when club_today() > s.next_due_on + c.grace_days then 'overdue'
    when club_today() > s.next_due_on then 'grace'
    when club_today() >= s.next_due_on - c.due_soon_days then 'due_soon'
    else 'up_to_date'
  end as billing_state,
  exists (
    select 1 from payment_items i join payments y on y.id = i.payment_id
    where i.subscription_id = s.id and y.status = 'pending'
  ) as has_pending_payment,
  -- Fecha que propone el panel al reactivar.
  case when s.status = 'paused' then subscription_resume_date(s.id, club_today()) end as resume_due_on
from subscriptions s
join athletes a on a.id = s.athlete_id
join representatives r on r.id = a.representative_id
join plans p on p.id = s.plan_id
cross join settings c
cross join lateral quote_subscription(s.id, 1) q;

revoke execute on function subscription_add_months(uuid, int), subscription_resume_date(uuid, date)
  from public, anon, authenticated, service_role;
grant execute on function subscription_resume_date(uuid, date) to authenticated, service_role;
