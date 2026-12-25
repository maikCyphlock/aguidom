-- Interesados: quien preguntó por el club y todavía no está inscrito.
-- Al inscribirlo pasa a athletes, así que no hay una segunda lista de personas.

create type prospect_status as enum ('open', 'enrolled', 'lost');

create table lead_sources (
  id uuid primary key default gen_random_uuid(),
  label text not null unique check (btrim(label) <> ''),
  active boolean not null default true
);

create table lost_reasons (
  id uuid primary key default gen_random_uuid(),
  label text not null unique check (btrim(label) <> ''),
  active boolean not null default true
);

-- Cada cuántos días volver a escribirle a quien no ha respondido.
alter table settings add column follow_up_days smallint not null default 3 check (follow_up_days between 1 and 60);

create table prospects (
  id uuid primary key default gen_random_uuid(),
  full_name text not null check (btrim(full_name) <> ''),
  phone text not null check (btrim(phone) <> ''),
  athlete_name text,
  source_id uuid references lead_sources (id),
  notes text,
  status prospect_status not null default 'open',
  -- Clase de prueba. Null: aún no se ha acordado.
  trial_on date,
  -- Último mensaje y día en que toca el siguiente.
  contacted_on date,
  follow_up_on date not null default club_today(),
  lost_reason text,
  -- Solo la llena enroll_prospect.
  athlete_id uuid references athletes (id),
  created_at timestamptz not null default now(),
  closed_at timestamptz,
  check ((status = 'enrolled') = (athlete_id is not null)),
  check ((status = 'lost') = (lost_reason is not null)),
  check ((status = 'open') = (closed_at is null))
);
create index on prospects (status, follow_up_on);
create index on prospects (source_id);
create trigger audit after insert or update or delete on prospects
  for each row execute function write_audit();

-- Acordar la clase de prueba también decide cuándo escribir: la víspera, para recordarla.
create function schedule_trial(p_prospect_id uuid, p_trial_on date) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'No autorizado' using errcode = '42501'; end if;
  if p_trial_on is null or p_trial_on < public.club_today() then
    raise exception 'La clase de prueba tiene que ser hoy o después';
  end if;
  update public.prospects
    set trial_on = p_trial_on, follow_up_on = greatest(p_trial_on - 1, public.club_today())
    where id = p_prospect_id and status = 'open';
  if not found then raise exception 'Este interesado ya no está abierto'; end if;
end $$;

-- Ya se le escribió: el siguiente mensaje toca después de la prueba o en unos días.
create function mark_contacted(p_prospect_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'No autorizado' using errcode = '42501'; end if;
  update public.prospects p set
    contacted_on = public.club_today(),
    follow_up_on = case when p.trial_on >= public.club_today() then p.trial_on + 1
      else public.club_today() + (select follow_up_days from public.settings) end
    where p.id = p_prospect_id and p.status = 'open';
  if not found then raise exception 'Este interesado ya no está abierto'; end if;
end $$;

-- Crea atleta, representante y suscripción, y cierra al interesado, todo o nada.
create function enroll_prospect(
  p_prospect_id uuid, p_athlete_name text, p_plan_id uuid, p_starts_on date,
  p_representative_id uuid default null, p_birth_date date default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  person public.prospects;
  sub_id uuid;
begin
  if not public.is_admin() then raise exception 'No autorizado' using errcode = '42501'; end if;
  select * into person from public.prospects where id = p_prospect_id for update;
  if not found or person.status <> 'open' then raise exception 'Este interesado ya no está abierto'; end if;

  sub_id := public.register_athlete(p_athlete_name, p_plan_id, p_starts_on,
    p_representative_id, person.full_name, person.phone, p_birth_date);
  update public.prospects set status = 'enrolled', closed_at = now(), athlete_name = btrim(p_athlete_name),
    athlete_id = (select athlete_id from public.subscriptions where id = sub_id)
    where id = p_prospect_id;
  return sub_id;
end $$;

create function close_prospect(p_prospect_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'No autorizado' using errcode = '42501'; end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'Indica por qué no se inscribió'; end if;
  update public.prospects set status = 'lost', lost_reason = btrim(p_reason), closed_at = now()
    where id = p_prospect_id and status = 'open';
  if not found then raise exception 'Este interesado ya no está abierto'; end if;
end $$;

create function reopen_prospect(p_prospect_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'No autorizado' using errcode = '42501'; end if;
  update public.prospects set status = 'open', lost_reason = null, closed_at = null,
    trial_on = case when trial_on >= public.club_today() then trial_on end,
    follow_up_on = public.club_today()
    where id = p_prospect_id and status = 'lost';
  if not found then raise exception 'Solo se puede retomar a quien no se inscribió'; end if;
end $$;

-- Permisos ------------------------------------------------------------------

do $$
declare t text;
begin
  foreach t in array array['prospects', 'lead_sources', 'lost_reasons'] loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on %I from anon, authenticated', t);
    execute format('grant select, delete on %I to authenticated', t);
    execute format('create policy admin_all on %I for all to authenticated using ((select is_admin())) with check ((select is_admin()))', t);
    execute format('grant select, insert, update, delete on %I to service_role', t);
  end loop;
end $$;
grant insert, update on lead_sources, lost_reasons to authenticated;
-- El estado, la prueba y las fechas solo cambian mediante las funciones.
grant insert (full_name, phone, athlete_name, source_id, notes),
  update (full_name, phone, athlete_name, source_id, notes) on prospects to authenticated;

revoke execute on function schedule_trial(uuid, date), mark_contacted(uuid),
  enroll_prospect(uuid, text, uuid, date, uuid, date), close_prospect(uuid, text), reopen_prospect(uuid)
  from public, anon, authenticated, service_role;
grant execute on function schedule_trial(uuid, date), mark_contacted(uuid),
  enroll_prospect(uuid, text, uuid, date, uuid, date), close_prospect(uuid, text), reopen_prospect(uuid)
  to authenticated;

-- Valores iniciales, editables en Ajustes.
insert into lead_sources (label) values ('WhatsApp'), ('Instagram'), ('Recomendación'), ('Página web'), ('Pasó por la pista');
insert into lost_reasons (label) values ('No respondió'), ('El horario no le sirve'), ('El precio'), ('Le queda lejos'), ('Eligió otra actividad');
insert into message_templates (key, body) values
  ('prospect_first', 'Hola {nombre}, gracias por escribir al Club Aguidom. ¿Qué día te queda bien para una clase de prueba?'),
  ('prospect_follow_up', 'Hola {nombre}, ¿sigues interesado en el Club Aguidom? Si quieres, acordamos una clase de prueba.'),
  ('trial_reminder', 'Hola {nombre}, te esperamos en la clase de prueba del Club Aguidom el {prueba}. ¿Nos confirmas?'),
  ('trial_after', 'Hola {nombre}, ¿qué tal la clase de prueba en el Club Aguidom? Si quieres seguir, te ayudo con la inscripción.');
