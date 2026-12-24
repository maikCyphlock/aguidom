-- Portal de suscripciones de Club Aguidom.
-- Lo que cambia en el día a día es dato editable (settings, plans, discounts,
-- payment_methods, rejection_reasons, message_templates). Los estados del pago
-- y el historial son fijos a propósito.

create type subscription_status as enum ('active', 'paused', 'cancelled');
create type payment_status as enum ('pending', 'approved', 'rejected');
create type discount_kind as enum ('percent', 'fixed');

-- Personas ------------------------------------------------------------------

create table admins (
  user_id text primary key references auth."user" (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table representatives (
  id uuid primary key default gen_random_uuid(),
  full_name text not null check (btrim(full_name) <> ''),
  phone text not null check (btrim(phone) <> ''),
  notes text,
  created_at timestamptz not null default now()
);

create table athletes (
  id uuid primary key default gen_random_uuid(),
  representative_id uuid not null references representatives (id),
  full_name text not null check (btrim(full_name) <> ''),
  birth_date date,
  created_at timestamptz not null default now()
);
create index on athletes (representative_id);

-- Enlace personal del portal. El servidor firma el id; aquí no se guarda el
-- enlace completo. Anularlo es poner revoked_at.
create table access_links (
  id uuid primary key default gen_random_uuid(),
  representative_id uuid not null references representatives (id) on delete cascade,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
create unique index access_links_one_live on access_links (representative_id)
  where revoked_at is null;

-- Parámetros ----------------------------------------------------------------

create table settings (
  id boolean primary key default true check (id),
  timezone text not null default 'America/Caracas',
  -- null: cada atleta vence el día en que empezó.
  cutoff_day smallint check (cutoff_day between 1 and 31),
  grace_days smallint not null default 5 check (grace_days >= 0),
  due_soon_days smallint not null default 5 check (due_soon_days >= 0),
  updated_at timestamptz not null default now()
);

create table plans (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  price numeric(12, 2) not null check (price >= 0),
  currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  interval_months smallint not null default 1 check (interval_months between 1 and 12),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table payment_methods (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  -- Lo que ve el representante: banco, teléfono, cédula, etc.
  details text not null default '',
  requires_reference boolean not null default true,
  requires_receipt boolean not null default true,
  active boolean not null default true
);

create table rejection_reasons (
  id uuid primary key default gen_random_uuid(),
  label text not null unique,
  active boolean not null default true
);

create table message_templates (
  key text primary key,
  body text not null,
  updated_at timestamptz not null default now()
);

-- Suscripciones -------------------------------------------------------------

create table subscriptions (
  id uuid primary key default gen_random_uuid(),
  athlete_id uuid not null references athletes (id),
  plan_id uuid not null references plans (id),
  starts_on date not null,
  -- Fecha en que toca el próximo pago. Solo la mueven las funciones de abajo.
  next_due_on date not null,
  -- Día del mes en que paga, si settings.cutoff_day es null.
  anchor_day smallint not null check (anchor_day between 1 and 31),
  status subscription_status not null default 'active',
  paused_on date,
  created_at timestamptz not null default now(),
  check (next_due_on >= starts_on),
  check ((status = 'paused') = (paused_on is not null))
);
create unique index subscriptions_one_open on subscriptions (athlete_id)
  where status <> 'cancelled';

create table discounts (
  id uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references subscriptions (id),
  kind discount_kind not null,
  value numeric(12, 2) not null check (value > 0),
  reason text not null check (btrim(reason) <> ''),
  -- Se aplica a los períodos cuyo vencimiento cae en este rango.
  starts_on date not null,
  ends_on date,
  created_at timestamptz not null default now(),
  check (ends_on is null or ends_on >= starts_on),
  check (kind <> 'percent' or value <= 100)
);
create index on discounts (subscription_id);

-- Pagos ---------------------------------------------------------------------
-- Una transferencia puede cubrir a varios hermanos: payments es la
-- transferencia y payment_items lo que cubre de cada atleta.

create table payments (
  id uuid primary key default gen_random_uuid(),
  representative_id uuid not null references representatives (id),
  status payment_status not null default 'pending',
  source text not null check (source in ('portal', 'admin')),
  method_id uuid not null references payment_methods (id),
  method_name text not null,
  reference text,
  amount_due numeric(12, 2) not null check (amount_due >= 0),
  currency text not null,
  -- Lo que se transfirió, que puede ser en bolívares.
  paid_amount numeric(16, 2) not null check (paid_amount >= 0),
  paid_currency text not null check (paid_currency ~ '^[A-Z]{3}$'),
  paid_on date not null,
  submitted_at timestamptz not null default now(),
  reviewed_by text references auth."user" (id) on delete set null,
  reviewed_at timestamptz,
  rejection_reason text,
  check ((status = 'pending') = (reviewed_at is null)),
  check (status <> 'rejected' or btrim(rejection_reason) <> '')
);
create index on payments (status, submitted_at);
create index on payments (representative_id);
create index on payments (reference);

-- Fotos en la base y no en S3, para no salir del plan gratis. Van aparte para
-- que listar pagos no las cargue. El navegador las comprime antes de subirlas.
create table receipts (
  payment_id uuid primary key references payments (id) on delete cascade,
  content_type text not null check (content_type in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  data bytea not null check (octet_length(data) between 1 and 512000)
);

create table payment_items (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references payments (id),
  subscription_id uuid not null references subscriptions (id),
  periods smallint not null check (periods between 1 and 12),
  -- Copias del momento del envío: cambiar el plan no altera lo ya cobrado.
  months smallint not null check (months > 0),
  plan_name text not null,
  list_amount numeric(12, 2) not null,
  discount_amount numeric(12, 2) not null,
  amount_due numeric(12, 2) not null,
  -- Se llenan al aprobar.
  period_start date,
  period_end date,
  unique (payment_id, subscription_id)
);
create index on payment_items (subscription_id);

create table audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor text,
  table_name text not null,
  action text not null,
  old_row jsonb,
  new_row jsonb
);

-- Funciones -----------------------------------------------------------------

create function is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;

create function club_today() returns date
language sql stable security definer set search_path = '' as $$
  select (now() at time zone s.timezone)::date from public.settings s;
$$;

-- Suma meses conservando el día de corte: 31 ene -> 28 feb -> 31 mar.
create function add_periods(from_date date, months int, anchor_day int) returns date
language sql immutable set search_path = '' as $$
  select m + least(
    anchor_day,
    extract(day from (m + interval '1 month' - interval '1 day'))::int
  ) - 1
  from (select (date_trunc('month', from_date::timestamp) + make_interval(months => months))::date as m) t;
$$;

-- Mueve el próximo pago: meses negativos lo devuelven.
create function subscription_add_months(sub_id uuid, months int) returns date
language sql stable security definer set search_path = '' as $$
  select public.add_periods(s.next_due_on, months, coalesce(c.cutoff_day, s.anchor_day)::int)
  from public.subscriptions s cross join public.settings c
  where s.id = sub_id;
$$;

create function subscription_period_end(sub_id uuid, periods int) returns date
language sql stable security definer set search_path = '' as $$
  select public.subscription_add_months(s.id, periods * p.interval_months)
  from public.subscriptions s join public.plans p on p.id = s.plan_id
  where s.id = sub_id;
$$;

-- Próximo pago si se reactiva en esa fecha. La pausa congela el saldo: quien
-- debía sigue debiendo lo mismo y quien pagó por adelantado no pierde meses.
create function subscription_resume_date(sub_id uuid, resume_on date) returns date
language sql stable security definer set search_path = '' as $$
  select case when extract(day from pause) = 0
    then public.subscription_add_months(s.id, (extract(year from pause) * 12 + extract(month from pause))::int)
    else (s.next_due_on + pause)::date end
  from public.subscriptions s
  cross join lateral (select age(greatest(resume_on, s.paused_on)::timestamp, s.paused_on::timestamp) as pause) t
  where s.id = sub_id;
$$;

-- Cuánto toca pagar. Los descuentos se evalúan período por período, así uno de
-- un solo mes no se cuela en los meses adelantados.
create function quote_subscription(sub_id uuid, periods int default 1)
returns table (list_amount numeric, discount_amount numeric, amount_due numeric, currency text)
language sql stable security definer set search_path = '' as $$
  with due as (
    select s.id, p.price, p.currency,
      case when n = 0 then s.next_due_on
           else public.subscription_period_end(s.id, n) end as due_on
    from public.subscriptions s
    join public.plans p on p.id = s.plan_id
    cross join generate_series(0, periods - 1) n
    where s.id = sub_id
  ), priced as (
    select due.price, due.currency, least(due.price, coalesce((
      select sum(case d.kind when 'percent' then round(due.price * d.value / 100, 2) else d.value end)
      from public.discounts d
      where d.subscription_id = due.id
        and due.due_on >= d.starts_on
        and (d.ends_on is null or due.due_on <= d.ends_on)
    ), 0)) as discount
    from due
  )
  select sum(price), sum(discount), sum(price - discount), min(priced.currency) from priced;
$$;

-- Núcleo común del portal y del panel. No se llama directo: cada entrada de
-- abajo decide quién puede usarla.
-- items: [{"subscription_id": "...", "periods": 1}]
create schema private;
create function private.submit_payment(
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

-- Portal: solo el servidor (service_role), después de validar el enlace.
create function submit_portal_payment(
  p_representative_id uuid, p_items jsonb, p_method_id uuid,
  p_paid_amount numeric, p_paid_currency text, p_paid_on date,
  p_reference text default null, p_receipt_type text default null, p_receipt_base64 text default null
) returns uuid
language sql security definer set search_path = '' as $$
  select private.submit_payment(false, p_representative_id, p_items, p_method_id,
    p_paid_amount, p_paid_currency, p_paid_on, p_reference, p_receipt_type, p_receipt_base64);
$$;

create function submit_admin_payment(
  p_representative_id uuid, p_items jsonb, p_method_id uuid,
  p_paid_amount numeric, p_paid_currency text, p_paid_on date,
  p_reference text default null, p_receipt_type text default null, p_receipt_base64 text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'No autorizado' using errcode = '42501'; end if;
  return private.submit_payment(true, p_representative_id, p_items, p_method_id,
    p_paid_amount, p_paid_currency, p_paid_on, p_reference, p_receipt_type, p_receipt_base64);
end $$;

create function approve_payment(p_payment_id uuid) returns void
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

create function reject_payment(p_payment_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'No autorizado' using errcode = '42501'; end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'Indica el motivo del rechazo'; end if;

  update public.payments
    set status = 'rejected', rejection_reason = btrim(p_reason),
        reviewed_by = auth.uid(), reviewed_at = now()
    where id = p_payment_id and status = 'pending';
  if not found then raise exception 'El pago no existe o ya fue revisado'; end if;
end $$;

-- Devuelve a la cola un pago ya revisado. Si estaba aprobado, el vencimiento
-- retrocede lo que avanzó. Primero va el pago aprobado más reciente.
create function reopen_payment(p_payment_id uuid) returns void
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

create function create_subscription(p_athlete_id uuid, p_plan_id uuid, p_starts_on date) returns uuid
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

-- Alta completa en un solo paso. Sin p_representative_id crea al representante.
create function register_athlete(
  p_athlete_name text, p_plan_id uuid, p_starts_on date,
  p_representative_id uuid default null,
  p_representative_name text default null, p_phone text default null,
  p_birth_date date default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  rep_id uuid := p_representative_id;
  new_athlete uuid;
begin
  if not public.is_admin() then raise exception 'No autorizado' using errcode = '42501'; end if;
  if rep_id is null then
    insert into public.representatives (full_name, phone)
      values (btrim(p_representative_name), btrim(p_phone)) returning id into rep_id;
  end if;
  insert into public.athletes (representative_id, full_name, birth_date)
    values (rep_id, btrim(p_athlete_name), p_birth_date) returning id into new_athlete;
  return public.create_subscription(new_athlete, p_plan_id, p_starts_on);
end $$;

-- Pausar, cancelar o reactivar. Al reactivar, el próximo pago toca en
-- p_resume_on; si no se indica, la pausa congela el saldo.
create function set_subscription_status(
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

create function write_audit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.audit_log (actor, table_name, action, old_row, new_row)
  values (auth.uid(), tg_table_name, tg_op,
    case when tg_op <> 'INSERT' then to_jsonb(old) end,
    case when tg_op <> 'DELETE' then to_jsonb(new) end);
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['settings', 'plans', 'payment_methods', 'subscriptions', 'discounts', 'payments', 'access_links'] loop
    execute format('create trigger audit after insert or update or delete on %I for each row execute function write_audit()', t);
  end loop;
end $$;

-- Vistas del panel ----------------------------------------------------------

create view subscription_overview with (security_invoker = true) as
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
  -- Fecha que propone el panel al reactivar.
  case when s.status = 'paused' then subscription_resume_date(s.id, club_today()) end as resume_due_on,
  exists (
    select 1 from payment_items i join payments y on y.id = i.payment_id
    where i.subscription_id = s.id and y.status = 'pending'
  ) as has_pending_payment
from subscriptions s
join athletes a on a.id = s.athlete_id
join representatives r on r.id = a.representative_id
join plans p on p.id = s.plan_id
cross join settings c
cross join lateral quote_subscription(s.id, 1) q;

-- Las referencias suelen llegar como últimos 4 o 6 dígitos, así que una
-- repetida es un aviso para revisar, no un error.
create view payment_queue with (security_invoker = true) as
select y.*, r.full_name as representative_name, r.phone,
  exists (
    select 1 from payments o
    where o.id <> y.id and o.reference = y.reference
      and o.method_id = y.method_id and o.status <> 'rejected'
  ) as reference_repeated
from payments y
join representatives r on r.id = y.representative_id
where y.status = 'pending';

-- Permisos ------------------------------------------------------------------
-- anon no toca nada. El portal pasa siempre por el servidor (service_role).

do $$
declare t text;
begin
  foreach t in array array['admins', 'representatives', 'athletes', 'access_links', 'settings', 'plans',
    'payment_methods', 'rejection_reasons', 'message_templates', 'subscriptions', 'discounts',
    'payments', 'payment_items', 'receipts', 'audit_log'] loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on %I from anon, authenticated', t);
    execute format('grant select on %I to authenticated', t);
    execute format('create policy admin_read on %I for select to authenticated using ((select is_admin()))', t);
  end loop;

  -- Suscripciones, pagos y auditoría solo cambian mediante las funciones.
  foreach t in array array['representatives', 'athletes', 'access_links', 'settings', 'plans',
    'payment_methods', 'rejection_reasons', 'message_templates', 'discounts'] loop
    execute format('grant insert, update, delete on %I to authenticated', t);
    execute format('create policy admin_write on %I for all to authenticated using ((select is_admin())) with check ((select is_admin()))', t);
  end loop;
end $$;

revoke all on subscription_overview, payment_queue from anon, authenticated;
grant select on subscription_overview, payment_queue to authenticated;

revoke execute on all functions in schema public from public, anon, authenticated, service_role;
grant execute on function is_admin(), club_today() to authenticated, service_role;
grant execute on function quote_subscription(uuid, int), subscription_resume_date(uuid, date) to authenticated, service_role;
grant execute on function submit_portal_payment(uuid, jsonb, uuid, numeric, text, date, text, text, text) to service_role;
grant execute on function submit_admin_payment(uuid, jsonb, uuid, numeric, text, date, text, text, text) to authenticated;
revoke all on schema private from public;
grant execute on function approve_payment(uuid), reject_payment(uuid, text), reopen_payment(uuid),
  create_subscription(uuid, uuid, date),
  register_athlete(text, uuid, date, uuid, text, text, date),
  set_subscription_status(uuid, subscription_status, date) to authenticated;
grant select, insert, update, delete on all tables in schema public to service_role;

-- Valores iniciales, todos editables desde el panel. Los datos bancarios se
-- cargan ahí y no en el repositorio, que es público.
insert into settings default values;
insert into plans (name, price) values ('Mensualidad', 15);
insert into payment_methods (name, requires_reference, requires_receipt) values
  ('Pago móvil', true, true),
  ('Efectivo', false, false);
insert into rejection_reasons (label) values
  ('No se lee el comprobante'),
  ('El monto no coincide'),
  ('No encontramos la referencia en el banco'),
  ('Comprobante repetido');
insert into message_templates (key, body) values
  ('portal_link', 'Hola {representante}, este es tu enlace para subir los pagos del Club Aguidom: {enlace}'),
  ('payment_approved', 'Listo, {representante}. Aprobamos tu pago. Próximo vencimiento: {vence}.'),
  ('payment_rejected', 'Hola {representante}, no pudimos aprobar tu pago: {motivo}. Súbelo de nuevo aquí: {enlace}'),
  ('payment_reminder', 'Hola {representante}, la mensualidad de {atleta} vence el {vence}. Sube tu comprobante aquí: {enlace}');
