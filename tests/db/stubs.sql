-- Imita lo que la documentación de Amplify Gen 3 dice de su base: roles, tabla
-- auth."user" con id de texto, y tablas y funciones nuevas sin permisos.
create role anon; create role authenticated; create role service_role bypassrls;
create role migrator login; -- las migraciones no corren como superusuario
grant anon, authenticated, service_role to migrator;
create schema auth;
create table auth."user" (
  id text primary key, name text not null, email text not null unique,
  "emailVerified" boolean not null, "createdAt" timestamptz not null, "updatedAt" timestamptz not null
);
create function auth.uid() returns text language sql stable as
  $$ select nullif(current_setting('request.uid', true), '') $$;
grant usage on schema auth to migrator, anon, authenticated, service_role;
grant references on auth."user" to migrator;
grant execute on function auth.uid() to migrator, anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;
grant create, usage on schema public to migrator;
do $$ begin execute format('grant create on database %I to migrator', current_database()); end $$;
alter default privileges for role migrator revoke execute on functions from public;
