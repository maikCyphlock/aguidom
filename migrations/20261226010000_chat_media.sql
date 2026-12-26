-- Fotos, audios, videos, documentos y stickers en la conversación.
-- La base guarda solo el id del archivo. El archivo vive en Meta, que conserva 7 días
-- lo que llega y 30 lo que se envía, y se pide al abrirlo. Así el chat no llena la base.
-- Solo se guarda aquí lo que el club decide conservar, de a 1 MB como máximo.

alter table messages
  add column kind text not null default 'text' check (kind in ('text', 'image', 'video', 'audio', 'document', 'sticker')),
  add column media_id text,
  add column mime text,
  add column file_name text,
  add column reaction text,
  add column kept boolean not null default false;

-- Lo que se ve en la lista de conversaciones.
create function private.message_preview(p_kind text, p_body text, p_file_name text) returns text
language sql immutable set search_path = '' as $$
  select concat_ws(': ',
    case p_kind when 'image' then 'Foto' when 'video' then 'Video' when 'audio' then 'Audio'
      when 'document' then 'Documento' when 'sticker' then 'Sticker' end,
    coalesce(nullif(btrim(p_body), ''), case when p_kind = 'document' then p_file_name end));
$$;

drop function receive_message(text, text, text, text, timestamptz);
create function receive_message(p_external_id text, p_phone text, p_name text, p_body text, p_at timestamptz,
  p_kind text default 'text', p_media_id text default null, p_mime text default null, p_file_name text default null) returns boolean
language plpgsql security definer set search_path = '' as $$
declare key text := public.phone_key(p_phone);
begin
  -- Dos avisos a la vez del mismo mensaje pasan de a uno.
  perform pg_advisory_xact_lock(hashtext(key));
  if exists (select 1 from public.messages where external_id = p_external_id) then return false; end if;
  perform private.touch_conversation(key, p_name, private.message_preview(p_kind, p_body, p_file_name), true, p_at);
  insert into public.messages (phone, inbound, body, status, external_id, at, kind, media_id, mime, file_name)
    values (key, true, p_body, 'received', p_external_id, p_at, p_kind, p_media_id, p_mime, p_file_name);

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

-- Reacción de la persona a un mensaje. Vacía: la quitó.
create function react_message(p_external_id text, p_emoji text) returns void
language sql security definer set search_path = '' as $$
  update public.messages set reaction = nullif(p_emoji, '') where external_id = p_external_id;
$$;

drop function queue_message(text, text, text, jsonb);
create function queue_message(p_phone text, p_body text, p_template text default null, p_params jsonb default '[]',
  p_kind text default 'text', p_mime text default null, p_file_name text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare key text := public.phone_key(p_phone); new_id uuid; meta text;
begin
  if not public.is_admin() then raise exception 'No autorizado' using errcode = '42501'; end if;
  if p_kind = 'text' and coalesce(btrim(p_body), '') = '' then raise exception 'El mensaje está vacío'; end if;
  if not exists (select 1 from public.conversations where phone = key and last_inbound_at > now() - interval '24 hours') then
    if p_kind <> 'text' then raise exception 'Pasaron más de 24 horas desde su último mensaje. Envía el archivo desde tu teléfono.'; end if;
    select meta_name into meta from public.message_templates where message_templates.key = p_template;
    if meta is null then raise exception 'Pasaron más de 24 horas desde su último mensaje. Envíalo a mano o usa un mensaje aprobado por Meta.'; end if;
  end if;
  perform private.touch_conversation(key, null, private.message_preview(p_kind, p_body, p_file_name), false, now());
  insert into public.messages (phone, inbound, body, status, template, params, kind, mime, file_name)
    values (key, false, btrim(coalesce(p_body, '')), 'queued', meta, p_params, p_kind, p_mime, p_file_name) returning id into new_id;
  return new_id;
end $$;

drop function claim_message(uuid);
create function claim_message(p_id uuid) returns table (phone text, body text, template text, params jsonb, kind text, mime text, file_name text)
language sql security definer set search_path = '' as $$
  update public.messages m set status = 'sending' where m.id = p_id and m.status = 'queued'
  returning m.phone, m.body, m.template, m.params, m.kind, m.mime, m.file_name;
$$;

drop function finish_message(uuid, text, text);
create function finish_message(p_id uuid, p_external_id text, p_error text default null, p_media_id text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare key text;
begin
  update public.messages set status = case when p_error is null then 'sent' else 'failed' end::public.message_status,
    external_id = p_external_id, error = p_error, media_id = p_media_id
    where id = p_id and status = 'sending' returning messages.phone into key;
  if key is not null and p_error is null then perform private.note_contact(key); end if;
end $$;

-- Permiso de 5 minutos para que el servidor traiga un archivo de Meta. Solo lo pide un administrador.
create table media_tickets (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references messages (id) on delete cascade,
  expires_at timestamptz not null default now() + interval '5 minutes'
);
alter table media_tickets enable row level security;
revoke all on media_tickets from anon, authenticated, service_role;

create function open_media(p_message_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare ticket uuid;
begin
  if not public.is_admin() then raise exception 'No autorizado' using errcode = '42501'; end if;
  delete from public.media_tickets where expires_at < now();
  insert into public.media_tickets (message_id)
    select id from public.messages where id = p_message_id and media_id is not null returning id into ticket;
  if ticket is null then raise exception 'Ese archivo ya no está disponible.'; end if;
  return ticket;
end $$;

create function read_media_ticket(p_ticket uuid) returns text
language sql stable security definer set search_path = '' as $$
  select m.media_id from public.media_tickets t join public.messages m on m.id = t.message_id
  where t.id = p_ticket and t.expires_at > now();
$$;

create table kept_media (
  message_id uuid primary key references messages (id) on delete cascade,
  data bytea not null check (octet_length(data) between 1 and 1048576)
);
alter table kept_media enable row level security;
revoke all on kept_media from anon, authenticated, service_role;

-- Conserva el archivo de un mensaje. Sin datos, deja de conservarlo.
create function keep_media(p_message_id uuid, p_base64 text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'No autorizado' using errcode = '42501'; end if;
  update public.messages set kept = p_base64 is not null where id = p_message_id and kind <> 'text';
  if not found then raise exception 'Ese mensaje no tiene archivo.'; end if;
  if p_base64 is null then
    delete from public.kept_media where message_id = p_message_id;
  else
    if length(p_base64) > 1400000 then raise exception 'Pesa más de 1 MB. Descárgalo a tu teléfono.'; end if;
    insert into public.kept_media (message_id, data) values (p_message_id, decode(p_base64, 'base64'))
      on conflict (message_id) do nothing;
  end if;
end $$;

create function read_kept_media(p_message_id uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'No autorizado' using errcode = '42501'; end if;
  return (select encode(data, 'base64') from public.kept_media where message_id = p_message_id);
end $$;

revoke execute on function private.message_preview(text, text, text),
  receive_message(text, text, text, text, timestamptz, text, text, text, text), react_message(text, text),
  queue_message(text, text, text, jsonb, text, text, text), claim_message(uuid), finish_message(uuid, text, text, text),
  open_media(uuid), read_media_ticket(uuid), keep_media(uuid, text), read_kept_media(uuid) from public, anon, authenticated, service_role;
grant execute on function queue_message(text, text, text, jsonb, text, text, text), open_media(uuid), keep_media(uuid, text), read_kept_media(uuid) to authenticated;
grant execute on function receive_message(text, text, text, text, timestamptz, text, text, text, text), react_message(text, text),
  claim_message(uuid), finish_message(uuid, text, text, text), read_media_ticket(uuid) to service_role;
