-- Base del portal en D1 (SQLite). Aquí van las tablas y lo que nunca puede ser
-- cierto; las reglas de pago están en src/server/rules.ts, porque D1 no tiene
-- funciones. Montos en REAL: se comparan y suman en céntimos desde el código.
-- Fechas 'AAAA-MM-DD' y momentos en ISO 8601 (UTC).

-- Una sola fila. D1 no deja leer y escribir en una misma transacción, así que
-- cada cambio exige que nadie haya escrito desde que leyó; si no, se repite.
create table lock (
  id integer primary key check (id = 1),
  version integer not null,
  actor text
) strict;
insert into lock values (1, 0, null);

-- El panel entra con una clave larga generada, de la que aquí solo queda la huella.
create table admins (
  id text primary key,
  name text not null,
  key_hash text not null unique
) strict;
create table sessions (
  token_hash text primary key,
  admin_id text not null references admins (id) on delete cascade,
  expires_at text not null
) strict;

create table representatives (
  id text primary key,
  full_name text not null check (trim(full_name) <> ''),
  phone text not null check (trim(phone) <> ''),
  phone_key text not null,
  -- Céntimos con los que se reconoce su pago de Binance.
  binance_cents integer unique check (binance_cents between 1 and 99),
  created_at text not null
) strict;
create index representatives_phone on representatives (phone_key);

create table athletes (
  id text primary key,
  representative_id text not null references representatives (id),
  full_name text not null check (trim(full_name) <> ''),
  birth_date text,
  created_at text not null
) strict;
create index athletes_representative on athletes (representative_id);

create table access_links (
  id text primary key,
  representative_id text not null references representatives (id) on delete cascade,
  created_at text not null,
  last_used_at text,
  revoked_at text
) strict;
create unique index access_links_one_live on access_links (representative_id) where revoked_at is null;

create table settings (
  id integer primary key check (id = 1),
  timezone text not null default 'America/Caracas',
  -- null: cada atleta vence el día en que empezó.
  cutoff_day integer check (cutoff_day between 1 and 31),
  grace_days integer not null default 5 check (grace_days >= 0),
  due_soon_days integer not null default 5 check (due_soon_days >= 0),
  underpaid_tolerance real not null default 1 check (underpaid_tolerance between 0 and 100),
  follow_up_days integer not null default 3 check (follow_up_days between 1 and 60),
  auto_prospects integer not null default 1 check (auto_prospects in (0, 1)),
  updated_at text not null
) strict;

create table plans (
  id text primary key,
  name text not null unique check (trim(name) <> ''),
  price real not null check (price >= 0),
  currency text not null default 'USD' check (currency in ('USD', 'VES')),
  interval_months integer not null default 1 check (interval_months between 1 and 12),
  active integer not null default 1 check (active in (0, 1))
) strict;

create table payment_methods (
  id text primary key,
  name text not null unique check (trim(name) <> ''),
  details text not null default '',
  requires_reference integer not null default 1 check (requires_reference in (0, 1)),
  requires_receipt integer not null default 1 check (requires_receipt in (0, 1)),
  active integer not null default 1 check (active in (0, 1))
) strict;

create table rejection_reasons (id text primary key, label text not null unique check (trim(label) <> ''), active integer not null default 1 check (active in (0, 1))) strict;
create table lead_sources (id text primary key, label text not null unique check (trim(label) <> ''), active integer not null default 1 check (active in (0, 1))) strict;
create table lost_reasons (id text primary key, label text not null unique check (trim(label) <> ''), active integer not null default 1 check (active in (0, 1))) strict;

create table message_templates (
  key text primary key,
  body text not null,
  meta_name text check (meta_name is null or (length(meta_name) <= 255 and meta_name <> '' and meta_name not glob '*[^a-z0-9_]*')),
  updated_at text not null
) strict;

create table exchange_rates (
  day text not null,
  rate real not null check (rate > 0),
  source text not null default 'manual' check (source in ('bcv', 'manual')),
  updated_at text not null,
  primary key (day, source)
) strict;

create table subscriptions (
  id text primary key,
  athlete_id text not null references athletes (id),
  plan_id text not null references plans (id),
  starts_on text not null,
  -- Fecha en que toca el próximo pago. Solo la mueven las reglas.
  next_due_on text not null,
  status text not null default 'active' check (status in ('active', 'paused', 'cancelled')),
  -- Día del mes en que paga, si settings.cutoff_day es null.
  anchor_day integer not null check (anchor_day between 1 and 31),
  paused_on text,
  created_at text not null,
  check (next_due_on >= starts_on),
  check ((status = 'paused') = (paused_on is not null))
) strict;
create unique index subscriptions_one_open on subscriptions (athlete_id) where status <> 'cancelled';

create table discounts (
  id text primary key,
  subscription_id text not null references subscriptions (id),
  kind text not null check (kind in ('percent', 'fixed')),
  value real not null check (value > 0),
  reason text not null check (trim(reason) <> ''),
  starts_on text not null,
  ends_on text,
  check (ends_on is null or ends_on >= starts_on),
  check (kind <> 'percent' or value <= 100)
) strict;
create index discounts_subscription on discounts (subscription_id);

create table payments (
  id text primary key,
  representative_id text not null references representatives (id),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  source text not null check (source in ('portal', 'admin', 'binance')),
  method_id text not null references payment_methods (id),
  method_name text not null,
  reference text,
  amount_due real not null check (amount_due >= 0),
  currency text not null,
  paid_amount real not null check (paid_amount >= 0),
  paid_currency text not null check (paid_currency in ('USD', 'VES')),
  paid_on text not null,
  submitted_at text not null,
  exchange_rate real,
  rate_day text,
  credited_amount real,
  reviewed_by text references admins (id),
  reviewed_at text,
  rejection_reason text,
  check ((status = 'pending') = (reviewed_at is null)),
  check (status <> 'rejected' or trim(coalesce(rejection_reason, '')) <> ''),
  check (status <> 'approved' or credited_amount is not null)
) strict;
create index payments_status on payments (status, submitted_at);
create index payments_representative on payments (representative_id);
create index payments_reference on payments (reference);

-- Fotos en base64, como llegan y como se muestran: convertirlas gastaría procesador.
create table receipts (
  payment_id text primary key references payments (id) on delete cascade,
  content_type text not null check (content_type in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  data text not null check (length(data) between 1 and 682668)
) strict;

create table payment_items (
  id text primary key,
  payment_id text not null references payments (id),
  subscription_id text not null references subscriptions (id),
  periods integer not null check (periods between 1 and 12),
  months integer not null check (months > 0),
  plan_name text not null,
  list_amount real not null,
  discount_amount real not null,
  amount_due real not null,
  period_start text,
  period_end text,
  unique (payment_id, subscription_id)
) strict;
create index payment_items_subscription on payment_items (subscription_id);

-- Un atleta no puede tener dos pagos en revisión.
create trigger one_pending_insert before insert on payment_items
when (select status from payments where id = new.payment_id) = 'pending' and exists (
  select 1 from payment_items i join payments p on p.id = i.payment_id
  where i.subscription_id = new.subscription_id and p.status = 'pending')
begin select raise(abort, 'CHECK constraint failed: one_pending'); end;

create table binance_received (
  id text primary key,
  amount real not null check (amount > 0),
  payer_name text,
  received_at text not null,
  received_on text not null,
  payment_id text unique references payments (id)
) strict;
-- Sin synced_at, Binance no está conectado y se paga con captura.
create table binance_sync (id integer primary key check (id = 1), tried_at text, synced_at text) strict;
insert into binance_sync (id) values (1);

create table prospects (
  id text primary key,
  full_name text not null check (trim(full_name) <> ''),
  phone text not null check (trim(phone) <> ''),
  phone_key text not null,
  athlete_name text,
  source_id text references lead_sources (id),
  notes text,
  status text not null default 'open' check (status in ('open', 'enrolled', 'lost')),
  trial_on text,
  contacted_on text,
  follow_up_on text not null,
  lost_reason text,
  athlete_id text references athletes (id),
  created_at text not null,
  closed_at text,
  check ((status = 'enrolled') = (athlete_id is not null)),
  check ((status = 'lost') = (lost_reason is not null)),
  check ((status = 'open') = (closed_at is null))
) strict;
create index prospects_status on prospects (status, follow_up_on);
create index prospects_phone on prospects (phone_key);

create table conversations (
  phone text primary key check (length(phone) between 7 and 15 and phone not glob '*[^0-9]*'),
  name text,
  unread integer not null default 0 check (unread >= 0),
  last_body text,
  last_message_at text not null,
  last_inbound_at text
) strict;
create index conversations_last on conversations (last_message_at desc);

create table messages (
  id text primary key,
  phone text not null references conversations (phone) on delete cascade,
  inbound integer not null check (inbound in (0, 1)),
  body text not null,
  status text not null check (status in ('received', 'queued', 'sending', 'sent', 'delivered', 'read', 'failed')),
  external_id text unique,
  template text,
  params text not null default '[]' check (json_valid(params)),
  error text,
  at text not null,
  kind text not null default 'text' check (kind in ('text', 'image', 'video', 'audio', 'document', 'sticker')),
  media_id text,
  mime text,
  file_name text,
  reaction text,
  kept integer not null default 0 check (kept in (0, 1)),
  check (inbound = (status = 'received'))
) strict;
create index messages_phone on messages (phone, at desc);

create table person_notes (
  id text primary key,
  phone text not null check (length(phone) between 7 and 15 and phone not glob '*[^0-9]*'),
  body text not null check (trim(body) <> ''),
  at text not null
) strict;
create index person_notes_phone on person_notes (phone, at desc);

create table media_tickets (
  id text primary key,
  message_id text not null references messages (id) on delete cascade,
  expires_at text not null
) strict;
create table kept_media (
  message_id text primary key references messages (id) on delete cascade,
  data text not null check (length(data) between 1 and 1400000)
) strict;

create view payment_queue as
select y.id, exists (
  select 1 from payments o
  where o.id <> y.id and o.reference = y.reference and o.method_id = y.method_id and o.status <> 'rejected'
) as reference_repeated
from payments y where y.status = 'pending';

-- Historial de cambios. Quién lo hizo queda en lock.actor al empezar cada cambio.
create table audit_log (
  id integer primary key,
  at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  actor text,
  table_name text not null,
  action text not null,
  old_row text,
  new_row text
) strict;
create trigger audit_settings_insert after insert on settings begin
  insert into audit_log (actor, table_name, action, old_row, new_row) values ((select actor from lock), 'settings', 'INSERT', null, json_object('id', new.id, 'timezone', new.timezone, 'cutoff_day', new.cutoff_day, 'grace_days', new.grace_days, 'due_soon_days', new.due_soon_days, 'underpaid_tolerance', new.underpaid_tolerance, 'follow_up_days', new.follow_up_days, 'auto_prospects', new.auto_prospects, 'updated_at', new.updated_at));
end;
create trigger audit_settings_update after update on settings begin
  insert into audit_log (actor, table_name, action, old_row, new_row) values ((select actor from lock), 'settings', 'UPDATE', json_object('id', old.id, 'timezone', old.timezone, 'cutoff_day', old.cutoff_day, 'grace_days', old.grace_days, 'due_soon_days', old.due_soon_days, 'underpaid_tolerance', old.underpaid_tolerance, 'follow_up_days', old.follow_up_days, 'auto_prospects', old.auto_prospects, 'updated_at', old.updated_at), json_object('id', new.id, 'timezone', new.timezone, 'cutoff_day', new.cutoff_day, 'grace_days', new.grace_days, 'due_soon_days', new.due_soon_days, 'underpaid_tolerance', new.underpaid_tolerance, 'follow_up_days', new.follow_up_days, 'auto_prospects', new.auto_prospects, 'updated_at', new.updated_at));
end;
create trigger audit_settings_delete after delete on settings begin
  insert into audit_log (actor, table_name, action, old_row, new_row) values ((select actor from lock), 'settings', 'DELETE', json_object('id', old.id, 'timezone', old.timezone, 'cutoff_day', old.cutoff_day, 'grace_days', old.grace_days, 'due_soon_days', old.due_soon_days, 'underpaid_tolerance', old.underpaid_tolerance, 'follow_up_days', old.follow_up_days, 'auto_prospects', old.auto_prospects, 'updated_at', old.updated_at), null);
end;
create trigger audit_plans_insert after insert on plans begin
  insert into audit_log (actor, table_name, action, old_row, new_row) values ((select actor from lock), 'plans', 'INSERT', null, json_object('id', new.id, 'name', new.name, 'price', new.price, 'currency', new.currency, 'interval_months', new.interval_months, 'active', new.active));
end;
create trigger audit_plans_update after update on plans begin
  insert into audit_log (actor, table_name, action, old_row, new_row) values ((select actor from lock), 'plans', 'UPDATE', json_object('id', old.id, 'name', old.name, 'price', old.price, 'currency', old.currency, 'interval_months', old.interval_months, 'active', old.active), json_object('id', new.id, 'name', new.name, 'price', new.price, 'currency', new.currency, 'interval_months', new.interval_months, 'active', new.active));
end;
create trigger audit_plans_delete after delete on plans begin
  insert into audit_log (actor, table_name, action, old_row, new_row) values ((select actor from lock), 'plans', 'DELETE', json_object('id', old.id, 'name', old.name, 'price', old.price, 'currency', old.currency, 'interval_months', old.interval_months, 'active', old.active), null);
end;
create trigger audit_payment_methods_insert after insert on payment_methods begin
  insert into audit_log (actor, table_name, action, old_row, new_row) values ((select actor from lock), 'payment_methods', 'INSERT', null, json_object('id', new.id, 'name', new.name, 'details', new.details, 'requires_reference', new.requires_reference, 'requires_receipt', new.requires_receipt, 'active', new.active));
end;
create trigger audit_payment_methods_update after update on payment_methods begin
  insert into audit_log (actor, table_name, action, old_row, new_row) values ((select actor from lock), 'payment_methods', 'UPDATE', json_object('id', old.id, 'name', old.name, 'details', old.details, 'requires_reference', old.requires_reference, 'requires_receipt', old.requires_receipt, 'active', old.active), json_object('id', new.id, 'name', new.name, 'details', new.details, 'requires_reference', new.requires_reference, 'requires_receipt', new.requires_receipt, 'active', new.active));
end;
create trigger audit_payment_methods_delete after delete on payment_methods begin
  insert into audit_log (actor, table_name, action, old_row, new_row) values ((select actor from lock), 'payment_methods', 'DELETE', json_object('id', old.id, 'name', old.name, 'details', old.details, 'requires_reference', old.requires_reference, 'requires_receipt', old.requires_receipt, 'active', old.active), null);
end;
create trigger audit_subscriptions_insert after insert on subscriptions begin
  insert into audit_log (actor, table_name, action, old_row, new_row) values ((select actor from lock), 'subscriptions', 'INSERT', null, json_object('id', new.id, 'athlete_id', new.athlete_id, 'plan_id', new.plan_id, 'starts_on', new.starts_on, 'next_due_on', new.next_due_on, 'status', new.status, 'anchor_day', new.anchor_day, 'paused_on', new.paused_on, 'created_at', new.created_at));
end;
create trigger audit_subscriptions_update after update on subscriptions begin
  insert into audit_log (actor, table_name, action, old_row, new_row) values ((select actor from lock), 'subscriptions', 'UPDATE', json_object('id', old.id, 'athlete_id', old.athlete_id, 'plan_id', old.plan_id, 'starts_on', old.starts_on, 'next_due_on', old.next_due_on, 'status', old.status, 'anchor_day', old.anchor_day, 'paused_on', old.paused_on, 'created_at', old.created_at), json_object('id', new.id, 'athlete_id', new.athlete_id, 'plan_id', new.plan_id, 'starts_on', new.starts_on, 'next_due_on', new.next_due_on, 'status', new.status, 'anchor_day', new.anchor_day, 'paused_on', new.paused_on, 'created_at', new.created_at));
end;
create trigger audit_subscriptions_delete after delete on subscriptions begin
  insert into audit_log (actor, table_name, action, old_row, new_row) values ((select actor from lock), 'subscriptions', 'DELETE', json_object('id', old.id, 'athlete_id', old.athlete_id, 'plan_id', old.plan_id, 'starts_on', old.starts_on, 'next_due_on', old.next_due_on, 'status', old.status, 'anchor_day', old.anchor_day, 'paused_on', old.paused_on, 'created_at', old.created_at), null);
end;
create trigger audit_discounts_insert after insert on discounts begin
  insert into audit_log (actor, table_name, action, old_row, new_row) values ((select actor from lock), 'discounts', 'INSERT', null, json_object('id', new.id, 'subscription_id', new.subscription_id, 'kind', new.kind, 'value', new.value, 'reason', new.reason, 'starts_on', new.starts_on, 'ends_on', new.ends_on));
end;
create trigger audit_discounts_update after update on discounts begin
  insert into audit_log (actor, table_name, action, old_row, new_row) values ((select actor from lock), 'discounts', 'UPDATE', json_object('id', old.id, 'subscription_id', old.subscription_id, 'kind', old.kind, 'value', old.value, 'reason', old.reason, 'starts_on', old.starts_on, 'ends_on', old.ends_on), json_object('id', new.id, 'subscription_id', new.subscription_id, 'kind', new.kind, 'value', new.value, 'reason', new.reason, 'starts_on', new.starts_on, 'ends_on', new.ends_on));
end;
create trigger audit_discounts_delete after delete on discounts begin
  insert into audit_log (actor, table_name, action, old_row, new_row) values ((select actor from lock), 'discounts', 'DELETE', json_object('id', old.id, 'subscription_id', old.subscription_id, 'kind', old.kind, 'value', old.value, 'reason', old.reason, 'starts_on', old.starts_on, 'ends_on', old.ends_on), null);
end;
create trigger audit_payments_insert after insert on payments begin
  insert into audit_log (actor, table_name, action, old_row, new_row) values ((select actor from lock), 'payments', 'INSERT', null, json_object('id', new.id, 'representative_id', new.representative_id, 'status', new.status, 'source', new.source, 'method_id', new.method_id, 'method_name', new.method_name, 'reference', new.reference, 'amount_due', new.amount_due, 'currency', new.currency, 'paid_amount', new.paid_amount, 'paid_currency', new.paid_currency, 'paid_on', new.paid_on, 'submitted_at', new.submitted_at, 'exchange_rate', new.exchange_rate, 'rate_day', new.rate_day, 'credited_amount', new.credited_amount, 'reviewed_by', new.reviewed_by, 'reviewed_at', new.reviewed_at, 'rejection_reason', new.rejection_reason));
end;
create trigger audit_payments_update after update on payments begin
  insert into audit_log (actor, table_name, action, old_row, new_row) values ((select actor from lock), 'payments', 'UPDATE', json_object('id', old.id, 'representative_id', old.representative_id, 'status', old.status, 'source', old.source, 'method_id', old.method_id, 'method_name', old.method_name, 'reference', old.reference, 'amount_due', old.amount_due, 'currency', old.currency, 'paid_amount', old.paid_amount, 'paid_currency', old.paid_currency, 'paid_on', old.paid_on, 'submitted_at', old.submitted_at, 'exchange_rate', old.exchange_rate, 'rate_day', old.rate_day, 'credited_amount', old.credited_amount, 'reviewed_by', old.reviewed_by, 'reviewed_at', old.reviewed_at, 'rejection_reason', old.rejection_reason), json_object('id', new.id, 'representative_id', new.representative_id, 'status', new.status, 'source', new.source, 'method_id', new.method_id, 'method_name', new.method_name, 'reference', new.reference, 'amount_due', new.amount_due, 'currency', new.currency, 'paid_amount', new.paid_amount, 'paid_currency', new.paid_currency, 'paid_on', new.paid_on, 'submitted_at', new.submitted_at, 'exchange_rate', new.exchange_rate, 'rate_day', new.rate_day, 'credited_amount', new.credited_amount, 'reviewed_by', new.reviewed_by, 'reviewed_at', new.reviewed_at, 'rejection_reason', new.rejection_reason));
end;
create trigger audit_payments_delete after delete on payments begin
  insert into audit_log (actor, table_name, action, old_row, new_row) values ((select actor from lock), 'payments', 'DELETE', json_object('id', old.id, 'representative_id', old.representative_id, 'status', old.status, 'source', old.source, 'method_id', old.method_id, 'method_name', old.method_name, 'reference', old.reference, 'amount_due', old.amount_due, 'currency', old.currency, 'paid_amount', old.paid_amount, 'paid_currency', old.paid_currency, 'paid_on', old.paid_on, 'submitted_at', old.submitted_at, 'exchange_rate', old.exchange_rate, 'rate_day', old.rate_day, 'credited_amount', old.credited_amount, 'reviewed_by', old.reviewed_by, 'reviewed_at', old.reviewed_at, 'rejection_reason', old.rejection_reason), null);
end;
create trigger audit_prospects_insert after insert on prospects begin
  insert into audit_log (actor, table_name, action, old_row, new_row) values ((select actor from lock), 'prospects', 'INSERT', null, json_object('id', new.id, 'full_name', new.full_name, 'phone', new.phone, 'phone_key', new.phone_key, 'athlete_name', new.athlete_name, 'source_id', new.source_id, 'notes', new.notes, 'status', new.status, 'trial_on', new.trial_on, 'contacted_on', new.contacted_on, 'follow_up_on', new.follow_up_on, 'lost_reason', new.lost_reason, 'athlete_id', new.athlete_id, 'created_at', new.created_at, 'closed_at', new.closed_at));
end;
create trigger audit_prospects_update after update on prospects begin
  insert into audit_log (actor, table_name, action, old_row, new_row) values ((select actor from lock), 'prospects', 'UPDATE', json_object('id', old.id, 'full_name', old.full_name, 'phone', old.phone, 'phone_key', old.phone_key, 'athlete_name', old.athlete_name, 'source_id', old.source_id, 'notes', old.notes, 'status', old.status, 'trial_on', old.trial_on, 'contacted_on', old.contacted_on, 'follow_up_on', old.follow_up_on, 'lost_reason', old.lost_reason, 'athlete_id', old.athlete_id, 'created_at', old.created_at, 'closed_at', old.closed_at), json_object('id', new.id, 'full_name', new.full_name, 'phone', new.phone, 'phone_key', new.phone_key, 'athlete_name', new.athlete_name, 'source_id', new.source_id, 'notes', new.notes, 'status', new.status, 'trial_on', new.trial_on, 'contacted_on', new.contacted_on, 'follow_up_on', new.follow_up_on, 'lost_reason', new.lost_reason, 'athlete_id', new.athlete_id, 'created_at', new.created_at, 'closed_at', new.closed_at));
end;
create trigger audit_prospects_delete after delete on prospects begin
  insert into audit_log (actor, table_name, action, old_row, new_row) values ((select actor from lock), 'prospects', 'DELETE', json_object('id', old.id, 'full_name', old.full_name, 'phone', old.phone, 'phone_key', old.phone_key, 'athlete_name', old.athlete_name, 'source_id', old.source_id, 'notes', old.notes, 'status', old.status, 'trial_on', old.trial_on, 'contacted_on', old.contacted_on, 'follow_up_on', old.follow_up_on, 'lost_reason', old.lost_reason, 'athlete_id', old.athlete_id, 'created_at', old.created_at, 'closed_at', old.closed_at), null);
end;
create trigger audit_exchange_rates_update after update on exchange_rates begin
  insert into audit_log (actor, table_name, action, old_row, new_row) values ((select actor from lock), 'exchange_rates', 'UPDATE', json_object('day', old.day, 'rate', old.rate, 'source', old.source, 'updated_at', old.updated_at), json_object('day', new.day, 'rate', new.rate, 'source', new.source, 'updated_at', new.updated_at));
end;
create trigger audit_exchange_rates_delete after delete on exchange_rates begin
  insert into audit_log (actor, table_name, action, old_row, new_row) values ((select actor from lock), 'exchange_rates', 'DELETE', json_object('day', old.day, 'rate', old.rate, 'source', old.source, 'updated_at', old.updated_at), null);
end;
create trigger audit_access_links_insert after insert on access_links begin
  insert into audit_log (actor, table_name, action, old_row, new_row) values ((select actor from lock), 'access_links', 'INSERT', null, json_object('id', new.id, 'representative_id', new.representative_id, 'created_at', new.created_at, 'last_used_at', new.last_used_at, 'revoked_at', new.revoked_at));
end;
create trigger audit_access_links_update after update of representative_id, revoked_at on access_links begin
  insert into audit_log (actor, table_name, action, old_row, new_row) values ((select actor from lock), 'access_links', 'UPDATE', json_object('id', old.id, 'representative_id', old.representative_id, 'created_at', old.created_at, 'last_used_at', old.last_used_at, 'revoked_at', old.revoked_at), json_object('id', new.id, 'representative_id', new.representative_id, 'created_at', new.created_at, 'last_used_at', new.last_used_at, 'revoked_at', new.revoked_at));
end;
create trigger audit_access_links_delete after delete on access_links begin
  insert into audit_log (actor, table_name, action, old_row, new_row) values ((select actor from lock), 'access_links', 'DELETE', json_object('id', old.id, 'representative_id', old.representative_id, 'created_at', old.created_at, 'last_used_at', old.last_used_at, 'revoked_at', old.revoked_at), null);
end;

-- Valores iniciales, todos editables desde el panel. Los datos bancarios se
-- cargan ahí y no en el repositorio, que es público.
insert into settings (id, updated_at) values (1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
insert into plans (id, name, price) values (lower(hex(randomblob(16))), 'Mensualidad', 15);
insert into payment_methods (id, name, requires_reference, requires_receipt) values
  (lower(hex(randomblob(16))), 'Pago móvil', 1, 1), (lower(hex(randomblob(16))), 'Efectivo', 0, 0);
insert into rejection_reasons (id, label) values
  (lower(hex(randomblob(16))), 'No se lee el comprobante'), (lower(hex(randomblob(16))), 'El monto no coincide'), (lower(hex(randomblob(16))), 'No encontramos la referencia en el banco'), (lower(hex(randomblob(16))), 'Comprobante repetido');
insert into lead_sources (id, label) values
  (lower(hex(randomblob(16))), 'WhatsApp'), (lower(hex(randomblob(16))), 'Instagram'), (lower(hex(randomblob(16))), 'Recomendación'), (lower(hex(randomblob(16))), 'Página web'), (lower(hex(randomblob(16))), 'Pasó por la pista');
insert into lost_reasons (id, label) values
  (lower(hex(randomblob(16))), 'No respondió'), (lower(hex(randomblob(16))), 'El horario no le sirve'), (lower(hex(randomblob(16))), 'El precio'), (lower(hex(randomblob(16))), 'Le queda lejos'), (lower(hex(randomblob(16))), 'Eligió otra actividad');
insert into message_templates (key, body, updated_at) values
  ('portal_link', 'Hola {representante}, este es tu enlace para subir los pagos del Club Aguidom: {enlace}', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('payment_approved', 'Listo, {representante}. Aprobamos tu pago. Próximo vencimiento: {vence}.', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('payment_rejected', 'Hola {representante}, no pudimos aprobar tu pago: {motivo}. Súbelo de nuevo aquí: {enlace}', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('payment_reminder', 'Hola {representante}, la mensualidad de {atleta} vence el {vence}. Sube tu comprobante aquí: {enlace}', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('prospect_first', 'Hola {nombre}, gracias por escribir al Club Aguidom. ¿Qué día te queda bien para una clase de prueba?', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('prospect_follow_up', 'Hola {nombre}, ¿sigues interesado en el Club Aguidom? Si quieres, acordamos una clase de prueba.', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('trial_reminder', 'Hola {nombre}, te esperamos en la clase de prueba del Club Aguidom el {prueba}. ¿Nos confirmas?', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('trial_after', 'Hola {nombre}, ¿qué tal la clase de prueba en el Club Aguidom? Si quieres seguir, te ayudo con la inscripción.', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
