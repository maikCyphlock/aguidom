-- Comunidad: avisos y actividades que publica el club. Las familias leen y
-- responden si van; no escriben texto ni suben fotos.

create table community_posts (
  id text primary key,
  title text not null check (trim(title) <> '' and length(title) <= 80),
  body text not null default '' check (length(body) <= 1000),
  -- Con fecha es una actividad y se puede responder; sin fecha, un aviso.
  day text,
  created_at text not null
) strict;

create table community_answers (
  post_id text not null references community_posts (id) on delete cascade,
  representative_id text not null references representatives (id) on delete cascade,
  going integer not null check (going in (0, 1)),
  primary key (post_id, representative_id)
) strict;
