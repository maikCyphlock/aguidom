-- CRM: la conversación y las notas de cada persona, antes y después de inscribirse.
-- La persona se reconoce por su WhatsApp, así la historia de un interesado sigue
-- siendo la misma cuando pasa a ser representante.

-- Mismo criterio que whatsappNumber() en el panel: 0412 1234567 -> 584121234567.
create function phone_key(p_phone text) returns text
language sql immutable set search_path = '' as $$
  select case
    when d like '0%' then '58' || substr(d, 2)
    when length(d) = 10 and d like '4%' then '58' || d
    else d end
  from (select regexp_replace(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), '^00', '') as d) t;
$$;

-- Quien escriba al número del club sin estar en la lista entra solo como interesado.
alter table settings add column auto_prospects boolean not null default true;

-- Nombre de la plantilla aprobada en Meta. Hace falta para escribir a quien no ha
-- respondido en 24 horas; vacío: ese mensaje se envía a mano.
alter table message_templates add column meta_name text check (meta_name ~ '^[a-z0-9_]{1,255}$');

create type message_status as enum ('received', 'queued', 'sending', 'sent', 'delivered', 'read', 'failed');

create table conversations (
  phone text primary key check (phone ~ '^[0-9]{7,15}$'),
  name text,
  unread int not null default 0 check (unread >= 0),
  last_body text,
  last_message_at timestamptz not null default now(),
  -- Meta deja responder con texto libre durante las 24 horas siguientes.
  last_inbound_at timestamptz
);
create index on conversations (last_message_at desc);

create table messages (
  id uuid primary key default gen_random_uuid(),
  phone text not null references conversations (phone) on delete cascade,
  inbound boolean not null,
  body text not null,
  status message_status not null,
  -- El id de WhatsApp: si avisa dos veces del mismo mensaje, se guarda una.
  external_id text unique,
  template text,
  params jsonb not null default '[]',
  error text,
  at timestamptz not null default now(),
  check (inbound = (status = 'received'))
);
create index on messages (phone, at desc);

create table person_notes (
  id uuid primary key default gen_random_uuid(),
  phone text not null check (phone ~ '^[0-9]{7,15}$'),
  body text not null check (btrim(body) <> ''),
  at timestamptz not null default now()
);
create index on person_notes (phone, at desc);

create function private.touch_conversation(p_phone text, p_name text, p_body text, p_inbound boolean, p_at timestamptz) returns void
language sql set search_path = '' as $$
  insert into public.conversations as c (phone, name, unread, last_body, last_message_at, last_inbound_at)
    values (p_phone, nullif(btrim(p_name), ''), p_inbound::int, left(p_body, 200), p_at, case when p_inbound then p_at end)
  on conflict (phone) do update set
    name = coalesce(excluded.name, c.name),
    unread = case when p_inbound then c.unread + 1 else 0 end,
    last_body = case when excluded.last_message_at >= c.last_message_at then excluded.last_body else c.last_body end,
    last_message_at = greatest(c.last_message_at, excluded.last_message_at),
    last_inbound_at = greatest(c.last_inbound_at, excluded.last_inbound_at);
$$;

-- Escribirle a alguien mueve su próximo seguimiento, venga de donde venga el mensaje.
create function private.note_contact(p_phone text) returns void
language sql set search_path = '' as $$
  update public.prospects p set contacted_on = public.club_today(),
    follow_up_on = case when p.trial_on >= public.club_today() then p.trial_on + 1
      else public.club_today() + (select follow_up_days from public.settings) end
  where p.status = 'open' and public.phone_key(p.phone) = p_phone;
$$;

-- Mensaje que llega de WhatsApp. Devuelve false si ya se había guardado.
create function receive_message(p_external_id text, p_phone text, p_name text, p_body text, p_at timestamptz) returns boolean
language plpgsql security definer set search_path = '' as $$
declare key text := public.phone_key(p_phone);
begin
  -- Dos avisos a la vez del mismo mensaje pasan de a uno.
  perform pg_advisory_xact_lock(hashtext(key));
  if exists (select 1 from public.messages where external_id = p_external_id) then return false; end if;
  perform private.touch_conversation(key, p_name, p_body, true, p_at);
  insert into public.messages (phone, inbound, body, status, external_id, at)
    values (key, true, p_body, 'received', p_external_id, p_at);

  update public.prospects set follow_up_on = public.club_today()
    where status = 'open' and public.phone_key(phone) = key;
  if not found and (select auto_prospects from public.settings)
    and not exists (select 1 from public.representatives where public.phone_key(phone) = key)
    and not exists (select 1 from public.prospects where public.phone_key(phone) = key) then
    insert into public.prospects (full_name, phone, source_id)
      values (coalesce(nullif(btrim(p_name), ''), '+' || key), '+' || key,
        (select id from public.lead_sources where label = 'WhatsApp'));
  end if;
  return true;
end $$;

-- Deja un mensaje listo para que el servidor lo envíe.
create function queue_message(p_phone text, p_body text, p_template text default null, p_params jsonb default '[]') returns uuid
language plpgsql security definer set search_path = '' as $$
declare key text := public.phone_key(p_phone); new_id uuid; meta text;
begin
  if not public.is_admin() then raise exception 'No autorizado' using errcode = '42501'; end if;
  if coalesce(btrim(p_body), '') = '' then raise exception 'El mensaje está vacío'; end if;
  if not exists (select 1 from public.conversations where phone = key and last_inbound_at > now() - interval '24 hours') then
    select meta_name into meta from public.message_templates where message_templates.key = p_template;
    if meta is null then raise exception 'Pasaron más de 24 horas desde su último mensaje. Envíalo a mano o usa un mensaje aprobado por Meta.'; end if;
  end if;
  perform private.touch_conversation(key, null, p_body, false, now());
  insert into public.messages (phone, inbound, body, status, template, params)
    values (key, false, btrim(p_body), 'queued', meta, p_params) returning id into new_id;
  return new_id;
end $$;

-- El servidor toma el mensaje una sola vez: repetir el pedido no lo envía dos veces.
create function claim_message(p_id uuid) returns table (phone text, body text, template text, params jsonb)
language sql security definer set search_path = '' as $$
  update public.messages m set status = 'sending' where m.id = p_id and m.status = 'queued'
  returning m.phone, m.body, m.template, m.params;
$$;

create function finish_message(p_id uuid, p_external_id text, p_error text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare key text;
begin
  update public.messages set status = case when p_error is null then 'sent' else 'failed' end::public.message_status,
    external_id = p_external_id, error = p_error
    where id = p_id and status = 'sending' returning messages.phone into key;
  if key is not null and p_error is null then perform private.note_contact(key); end if;
end $$;

-- Entregado, leído o fallido. Los avisos pueden llegar desordenados: nunca retrocede.
create function update_message_status(p_external_id text, p_status message_status, p_error text default null) returns void
language sql security definer set search_path = '' as $$
  update public.messages set status = p_status, error = p_error
  where external_id = p_external_id and not inbound and p_status in ('sent', 'delivered', 'read', 'failed')
    and p_status > status and status <> 'failed' and not (p_status = 'failed' and status in ('delivered', 'read'));
$$;

-- Mensaje que se envió a mano desde WhatsApp y que alguien confirma en el panel.
create function log_manual_message(p_phone text, p_body text) returns void
language plpgsql security definer set search_path = '' as $$
declare key text := public.phone_key(p_phone);
begin
  if not public.is_admin() then raise exception 'No autorizado' using errcode = '42501'; end if;
  if coalesce(btrim(p_body), '') = '' then raise exception 'El mensaje está vacío'; end if;
  perform private.touch_conversation(key, null, p_body, false, now());
  insert into public.messages (phone, inbound, body, status) values (key, false, btrim(p_body), 'sent');
  perform private.note_contact(key);
end $$;

create function mark_read(p_phone text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'No autorizado' using errcode = '42501'; end if;
  update public.conversations set unread = 0 where phone = public.phone_key(p_phone);
end $$;

-- Formulario de la web. Quien ya está en la lista suma una nota y vuelve a tocar escribirle.
create function add_web_prospect(p_name text, p_phone text, p_message text) returns void
language plpgsql security definer set search_path = '' as $$
declare key text := public.phone_key(p_phone);
begin
  if key !~ '^[0-9]{7,15}$' then return; end if;
  perform pg_advisory_xact_lock(hashtext(key));
  update public.prospects set follow_up_on = public.club_today()
    where status = 'open' and public.phone_key(phone) = key;
  if not found and not exists (select 1 from public.representatives where public.phone_key(phone) = key) then
    insert into public.prospects (full_name, phone, source_id)
      values (btrim(p_name), btrim(p_phone), (select id from public.lead_sources where label = 'Página web'));
  end if;
  insert into public.person_notes (phone, body) values (key, 'Desde la web: ' || p_message);
end $$;

-- Permisos ------------------------------------------------------------------

do $$
declare t text;
begin
  foreach t in array array['conversations', 'messages', 'person_notes'] loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on %I from anon, authenticated', t);
    execute format('grant select on %I to authenticated', t);
    execute format('create policy admin_all on %I for all to authenticated using ((select is_admin())) with check ((select is_admin()))', t);
    execute format('grant select, insert, update, delete on %I to service_role', t);
  end loop;
end $$;
grant insert (phone, body), delete on person_notes to authenticated;

revoke execute on function phone_key(text), receive_message(text, text, text, text, timestamptz),
  queue_message(text, text, text, jsonb), claim_message(uuid), finish_message(uuid, text, text),
  update_message_status(text, message_status, text), log_manual_message(text, text), mark_read(text),
  add_web_prospect(text, text, text), private.touch_conversation(text, text, text, boolean, timestamptz),
  private.note_contact(text) from public, anon, authenticated, service_role;
grant execute on function queue_message(text, text, text, jsonb), log_manual_message(text, text), mark_read(text) to authenticated;
grant execute on function receive_message(text, text, text, text, timestamptz), claim_message(uuid),
  finish_message(uuid, text, text), update_message_status(text, message_status, text),
  add_web_prospect(text, text, text) to service_role;
