-- Copa Trueno: temporada de competencias. Las marcas son enteros: centésimas de
-- segundo en las pruebas de tiempo y centímetros en las de distancia.

-- Una sola fila, con las reglas de puntos.
create table copa_config (
  id integer primary key check (id = 1),
  name text not null check (trim(name) <> ''),
  year integer not null check (year between 2020 and 2100),
  -- Puntos del 1.º, 2.º, 3.º... separados por comas.
  points text not null,
  participation_points integer not null default 1 check (participation_points between 0 and 100),
  improvement_points integer not null default 1 check (improvement_points between 0 and 100)
) strict;
insert into copa_config values (1, 'Copa Trueno', 2027, '10,8,6,5,4,3,2', 1, 1);

create table copa_rounds (
  id text primary key,
  name text not null check (trim(name) <> ''),
  day text,
  venue text not null default '',
  position integer not null default 1
) strict;
insert into copa_rounds (id, name, position) values ('f1', 'Fecha 1', 1), ('f2', 'Fecha 2', 2), ('final', 'Gran final', 3);

create table copa_categories (
  id text primary key,
  name text not null unique check (trim(name) <> ''),
  min_age integer not null check (min_age between 3 and 99),
  max_age integer not null check (max_age between 3 and 99)
) strict;
insert into copa_categories values
  ('chispas', 'Chispas', 5, 6), ('relampagos', 'Relámpagos', 7, 8), ('centellas', 'Centellas', 9, 10),
  ('rayos', 'Rayos', 11, 12), ('truenos', 'Truenos', 13, 15), ('tormenta', 'Tormenta', 16, 99);

create table copa_events (
  id text primary key,
  name text not null unique check (trim(name) <> ''),
  kind text not null check (kind in ('time', 'distance')),
  position integer not null default 1,
  active integer not null default 1 check (active in (0, 1))
) strict;
insert into copa_events (id, name, kind, position) values
  ('velocidad', 'Velocidad 50 m', 'time', 1), ('salto', 'Salto largo', 'distance', 2), ('pelota', 'Lanzamiento de pelota', 'distance', 3);

create table copa_clubs (
  id text primary key,
  name text not null unique check (trim(name) <> ''),
  color text not null default '#9ecc30',
  active integer not null default 1 check (active in (0, 1))
) strict;

create table copa_athletes (
  id text primary key,
  club_id text not null references copa_clubs (id),
  full_name text not null check (trim(full_name) <> ''),
  birth_year integer not null check (birth_year between 1940 and 2100),
  sex text not null check (sex in ('F', 'M')),
  -- Permiso firmado para publicar nombre y marcas. Sin él no sale el nombre.
  consent integer not null default 0 check (consent in (0, 1)),
  created_at text not null
) strict;
create index copa_athletes_club on copa_athletes (club_id);

create table copa_results (
  round_id text not null references copa_rounds (id),
  event_id text not null references copa_events (id),
  athlete_id text not null references copa_athletes (id) on delete cascade,
  value integer not null check (value > 0),
  primary key (round_id, event_id, athlete_id)
) strict;

create table copa_sponsors (
  id text primary key,
  name text not null check (trim(name) <> ''),
  tier text not null default 'fecha' check (tier in ('temporada', 'fecha', 'beca')),
  active integer not null default 1 check (active in (0, 1))
) strict;

-- Lo que llega desde la web: un club que quiere entrar o un comercio que quiere patrocinar.
create table copa_requests (
  id text primary key,
  kind text not null check (kind in ('club', 'sponsor')),
  name text not null,
  contact text not null,
  phone text not null,
  message text not null default '',
  created_at text not null,
  handled integer not null default 0 check (handled in (0, 1))
) strict;
