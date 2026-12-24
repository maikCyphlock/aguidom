-- Portal del representante. El enlace personal lleva el id de access_links, que
-- es aleatorio (122 bits) y hace de llave: quien lo tiene ve y sube pagos de esa
-- familia y nada más. Por eso el navegador llama directo a las dos funciones de
-- abajo con la clave pública, sin sesión y sin servidor intermedio.

-- Cada representante tiene siempre un enlace vigente.
create function add_access_link() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.access_links (representative_id) values (new.id);
  return null;
end $$;
create trigger add_access_link after insert on representatives
  for each row execute function add_access_link();
insert into access_links (representative_id)
  select r.id from representatives r
  where not exists (select 1 from access_links l where l.representative_id = r.id and l.revoked_at is null);

-- Abrir el portal actualiza last_used_at; eso no es un cambio que auditar.
drop trigger audit on access_links;
create trigger audit after insert or delete or update of representative_id, revoked_at on access_links
  for each row execute function write_audit();

-- Anula el enlace vigente y crea otro.
create function renew_access_link(p_representative_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare new_id uuid;
begin
  if not public.is_admin() then raise exception 'No autorizado' using errcode = '42501'; end if;
  update public.access_links set revoked_at = now()
    where representative_id = p_representative_id and revoked_at is null;
  insert into public.access_links (representative_id) values (p_representative_id) returning id into new_id;
  return new_id;
end $$;

-- Todo lo que muestra el portal. Devuelve null si el enlace no existe o se anuló.
create function portal_view(p_link uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare rep uuid;
begin
  update public.access_links set last_used_at = now()
    where id = p_link and revoked_at is null returning representative_id into rep;
  if rep is null then return null; end if;

  return jsonb_build_object(
    'today', public.club_today(),
    'representative_name', (select full_name from public.representatives where id = rep),
    'subscriptions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', o.id, 'athlete_name', o.athlete_name, 'plan_name', o.plan_name,
        'status', o.status, 'next_due_on', o.next_due_on, 'currency', o.currency,
        'billing_state', o.billing_state, 'has_pending_payment', o.has_pending_payment,
        'interval_months', p.interval_months,
        -- Lo que toca por 1, 2... 6 períodos, con sus descuentos.
        'quotes', (select jsonb_agg(jsonb_build_object('amount_due', q.amount_due, 'discount_amount', q.discount_amount) order by n)
          from generate_series(1, 6) n cross join lateral public.quote_subscription(o.id, n) q)
      ) order by o.athlete_name, o.id)
      from public.subscription_overview o join public.plans p on p.id = o.plan_id
      where o.representative_id = rep and o.status <> 'cancelled'
    ), '[]'),
    'payments', coalesce((
      select jsonb_agg(to_jsonb(y) order by y.submitted_at desc)
      from (
        select y.id, y.status, y.paid_amount, y.paid_currency, y.paid_on, y.submitted_at,
          y.method_name, y.reference, y.rejection_reason,
          (select jsonb_agg(a.full_name order by a.full_name)
            from public.payment_items i
            join public.subscriptions s on s.id = i.subscription_id
            join public.athletes a on a.id = s.athlete_id
            where i.payment_id = y.id) as athletes
        from public.payments y where y.representative_id = rep
        order by y.submitted_at desc limit 24
      ) y
    ), '[]'),
    'methods', coalesce((
      select jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name, 'details', m.details,
        'requires_reference', m.requires_reference, 'requires_receipt', m.requires_receipt) order by m.name)
      from public.payment_methods m where m.active
    ), '[]')
  );
end $$;

create function portal_submit(
  p_link uuid, p_items jsonb, p_method_id uuid,
  p_paid_amount numeric, p_paid_currency text, p_paid_on date,
  p_reference text default null, p_receipt_type text default null, p_receipt_base64 text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare rep uuid;
begin
  select representative_id into rep from public.access_links where id = p_link and revoked_at is null;
  if rep is null then raise exception 'Este enlace ya no funciona. Pide uno nuevo al club.'; end if;
  if coalesce(p_paid_amount, 0) <= 0 then raise exception 'Escribe el monto que pagaste'; end if;
  if length(p_reference) > 60 then raise exception 'La referencia es demasiado larga'; end if;
  return public.submit_portal_payment(rep, p_items, p_method_id,
    p_paid_amount, p_paid_currency, p_paid_on, p_reference, p_receipt_type, p_receipt_base64);
end $$;

revoke execute on function add_access_link(), renew_access_link(uuid), portal_view(uuid),
  portal_submit(uuid, jsonb, uuid, numeric, text, date, text, text, text)
  from public, anon, authenticated, service_role;
grant execute on function renew_access_link(uuid) to authenticated;
-- También authenticated: el administrador puede abrir un enlace con su sesión.
grant execute on function portal_view(uuid),
  portal_submit(uuid, jsonb, uuid, numeric, text, date, text, text, text) to anon, authenticated;

create index on payments (method_id);
create index on payments (reviewed_by);
create index on subscriptions (plan_id);
