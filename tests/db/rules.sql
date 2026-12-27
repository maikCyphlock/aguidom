\set ON_ERROR_STOP on
\set QUIET on

create function pg_temp.eq(label text, got anyelement, want anyelement) returns void language plpgsql as $$
begin
  if got is distinct from want then raise exception 'FALLA %: % en vez de %', label, got, want; end if;
  raise notice 'ok  %', label;
end $$;
create function pg_temp.fails(label text, q text, pattern text) returns void language plpgsql as $$
begin
  begin execute q;
  exception when others then
    if sqlerrm !~* pattern then raise exception 'FALLA %: error inesperado: %', label, sqlerrm; end if;
    raise notice 'ok  %', label; return;
  end;
  raise exception 'FALLA %: debió dar error', label;
end $$;

insert into auth."user" (id, name, email, "emailVerified", "createdAt", "updatedAt") values
  ('00000000-0000-0000-0000-00000000000a', 'Admin', 'admin@example.com', true, now(), now()),
  ('00000000-0000-0000-0000-00000000000b', 'Otro', 'otro@example.com', true, now(), now());
insert into admins values ('00000000-0000-0000-0000-00000000000a');
insert into representatives (id, full_name, phone) values
  ('10000000-0000-0000-0000-000000000001', 'Rep Uno', '1'), ('10000000-0000-0000-0000-000000000002', 'Rep Dos', '2');
insert into athletes (id, representative_id, full_name) values
  ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'Ana'),
  ('20000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', 'Beto'),
  ('20000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000002', 'Caro');
select id as movil from payment_methods where name = 'Pago móvil' \gset
select id as efectivo from payment_methods where name = 'Efectivo' \gset
select id as plan from plans \gset

-- Fechas
select pg_temp.eq('31 ene + 1 = 28 feb', add_periods('2026-01-31', 1, 31), '2026-02-28'::date);
select pg_temp.eq('28 feb + 1 vuelve al 31', add_periods('2026-02-28', 1, 31), '2026-03-31'::date);
select pg_temp.eq('cambio de año', add_periods('2026-12-15', 1, 15), '2027-01-15'::date);

-- Administrador
set request.uid = '00000000-0000-0000-0000-00000000000a';
set role authenticated;
select create_subscription('20000000-0000-0000-0000-000000000001', :'plan', club_today() - 10) as ana \gset
select create_subscription('20000000-0000-0000-0000-000000000002', :'plan', club_today()) as beto \gset
select create_subscription('20000000-0000-0000-0000-000000000003', :'plan', club_today() + 20) as caro \gset
select pg_temp.fails('una suscripción abierta por atleta',
  format('select create_subscription(%L, %L, current_date)', '20000000-0000-0000-0000-000000000001', :'plan'), 'subscriptions_one_open');
select pg_temp.eq('vencida', (select billing_state from subscription_overview where id = :'ana'), 'overdue');
select pg_temp.eq('por vencer', (select billing_state from subscription_overview where id = :'beto'), 'due_soon');
select pg_temp.eq('al día', (select billing_state from subscription_overview where id = :'caro'), 'up_to_date');
update settings set grace_days = 15;
select pg_temp.eq('la gracia es editable', (select billing_state from subscription_overview where id = :'ana'), 'grace');

-- Descuentos
insert into discounts (subscription_id, kind, value, reason, starts_on, ends_on)
  values (:'beto', 'percent', 20, 'Un solo mes', club_today(), club_today());
select pg_temp.eq('descuento de un mes', (select amount_due from quote_subscription(:'beto', 1)), 12.00);
select pg_temp.eq('no se repite al adelantar 3', (select amount_due from quote_subscription(:'beto', 3)), 42.00);
insert into discounts (subscription_id, kind, value, reason, starts_on) values (:'caro', 'fixed', 99, 'Beca', '2020-01-01');
select pg_temp.eq('nunca baja de cero', (select amount_due from quote_subscription(:'caro', 1)), 0.00);
select pg_temp.fails('descuento exige motivo',
  format('insert into discounts (subscription_id, kind, value, reason, starts_on) values (%L, ''fixed'', 1, '' '', current_date)', :'ana'), 'check');
select pg_temp.fails('pagos no se editan a mano', 'update payments set status = ''approved''', 'permission denied');
select pg_temp.fails('vencimiento no se edita a mano', 'update subscriptions set next_due_on = ''2030-01-01''', 'permission denied');
reset role;

-- Portal (servidor)
set request.uid = '';
set role service_role;
select pg_temp.fails('portal exige foto', format('select submit_portal_payment(%L, %L, %L, 27, ''USD'', club_today(), ''123456'')',
  '10000000-0000-0000-0000-000000000001', json_build_array(json_build_object('subscription_id', :'ana')), :'movil'), 'foto');
select pg_temp.fails('no se paga por hijos ajenos', format('select submit_portal_payment(%L, %L, %L, 15, ''USD'', club_today(), ''1'', ''image/jpeg'', ''AAAA'')',
  '10000000-0000-0000-0000-000000000001', json_build_array(json_build_object('subscription_id', :'caro')), :'movil'), 'no es de este representante');
select submit_portal_payment('10000000-0000-0000-0000-000000000001',
  jsonb_build_array(jsonb_build_object('subscription_id', :'ana'), jsonb_build_object('subscription_id', :'beto')),
  :'movil', 5400, 'VES', club_today(), '123456', 'image/jpeg', 'AAAA') as pago \gset
select pg_temp.eq('un pago cubre a dos hermanos', (select amount_due from payments where id = :'pago'), 27.00);
select pg_temp.fails('sin envíos dobles', format('select submit_portal_payment(%L, %L, %L, 15, ''USD'', club_today(), ''9'', ''image/jpeg'', ''AAAA'')',
  '10000000-0000-0000-0000-000000000001', json_build_array(json_build_object('subscription_id', :'ana')), :'movil'), 'en revisión');
select pg_temp.fails('el portal no aprueba', format('select approve_payment(%L)', :'pago'), 'permission denied|No autorizado');
reset role;

select pg_temp.eq('la foto queda guardada', (select octet_length(data) from receipts where payment_id = :'pago'), 3);
select pg_temp.fails('foto de más de 500 KB', format('insert into receipts values (%L, ''image/png'', decode(repeat(''00'', 600000), ''hex''))', :'pago'), 'check');
-- Usuario con sesión que no es administrador
set request.uid = '00000000-0000-0000-0000-00000000000b';
set role authenticated;
select pg_temp.eq('no admin no ve pagos', (select count(*) from payments), 0::bigint);
select pg_temp.eq('no admin no ve fotos', (select count(*) from receipts), 0::bigint);
select pg_temp.fails('no admin no usa la entrada del portal', 'select submit_portal_payment(null, null, null, 1, ''USD'', current_date)', 'permission denied');
select pg_temp.eq('no admin no ve atletas', (select count(*) from subscription_overview), 0::bigint);
select pg_temp.fails('no admin no aprueba', format('select approve_payment(%L)', :'pago'), 'No autorizado');
select pg_temp.fails('no admin no se nombra admin', 'insert into admins values (auth.uid())', 'permission denied');
reset role;
set role anon;
select pg_temp.fails('anon no lee', 'select * from representatives', 'permission denied');
select pg_temp.fails('anon no cotiza', format('select quote_subscription(%L, 1)', :'ana'), 'permission denied');
reset role;

-- Revisión
set request.uid = '00000000-0000-0000-0000-00000000000a';
set role authenticated;
update plans set price = 20;
select pg_temp.eq('cambiar precio no toca lo enviado', (select amount_due from payments where id = :'pago'), 27.00);
select next_due_on as antes from subscriptions where id = :'ana' \gset
select pg_temp.fails('sin tasa no se aprueba un pago en bolívares', format('select approve_payment(%L)', :'pago'), 'Falta la tasa');
insert into exchange_rates (day, rate) values (club_today() - 3, 180);
select pg_temp.eq('usa la última tasa publicada', (select credited_amount from payments where id = :'pago'), 30.00);
reset role;
set role service_role;
select pg_temp.eq('la carga automática no pisa la manual', save_rates(jsonb_build_array(
  jsonb_build_object('day', club_today() - 3, 'rate', 999), jsonb_build_object('day', club_today(), 'rate', 200))), 2);
reset role;
select pg_temp.eq('la tasa escrita a mano manda', (rate_on(club_today() - 3)).rate, 180.0000);
set role authenticated;
select pg_temp.eq('la tasa del día corrige lo pendiente', (select credited_amount from payments where id = :'pago'), 27.00);
select approve_payment(:'pago');
insert into exchange_rates (day, rate) values (club_today(), 100);
select pg_temp.eq('lo aprobado conserva su tasa', (select exchange_rate from payments where id = :'pago'), 200.0000);
select pg_temp.fails('la carga automática es solo del servidor', 'select save_rates(''[]'')', 'permission denied');
select pg_temp.eq('aprobar mueve un mes', (select next_due_on from subscriptions where id = :'ana'),
  add_months) from (select (:'antes'::date + interval '1 month')::date as add_months) t;
select pg_temp.fails('no se aprueba dos veces', format('select approve_payment(%L)', :'pago'), 'ya fue revisado');
select reopen_payment(:'pago');
select pg_temp.eq('reabrir usa la tasa corregida', (select exchange_rate from payments where id = :'pago'), 100.0000);
select pg_temp.eq('deshacer devuelve el pago a la cola', (select status from payments where id = :'pago'), 'pending'::payment_status);
select pg_temp.eq('deshacer devuelve la fecha', (select next_due_on from subscriptions where id = :'ana'), :'antes'::date);

select reject_payment(:'pago', 'Me equivoqué');
select submit_admin_payment('10000000-0000-0000-0000-000000000001', jsonb_build_array(jsonb_build_object('subscription_id', :'ana')),
  :'efectivo', 20, 'USD', club_today()) as pago2 \gset
select pg_temp.eq('admin carga efectivo sin foto', (select source from payments where id = :'pago2'), 'admin');
select pg_temp.fails('rechazar exige motivo', format('select reject_payment(%L, '' '')', :'pago2'), 'motivo');
select reject_payment(:'pago2', 'El monto no coincide');
select pg_temp.eq('rechazar no mueve la fecha', (select next_due_on from subscriptions where id = :'ana'), :'antes'::date);

select pg_temp.eq('un rechazo se puede reabrir', (select status from payments, reopen_payment(:'pago2') where id = :'pago2'), 'rejected'::payment_status);
select pg_temp.fails('no se reabre si hay otro en revisión', format('select reopen_payment(%L)', :'pago'), 'otro pago en revisión');
select register_athlete('Dani', :'plan', club_today(), null, 'Rep Tres', '3') as dani \gset
select pg_temp.eq('alta completa', (select representative_name from subscription_overview where id = :'dani'), 'Rep Tres');
select pg_temp.fails('alta sin teléfono no deja restos', format('select register_athlete(''X'', %L, current_date, null, ''Rep X'', '''')', :'plan'), 'check');

select set_subscription_status(:'ana', 'paused');
select set_subscription_status(:'ana', 'active', club_today() + 3);
select pg_temp.eq('reactivar no cobra la pausa', (select next_due_on from subscriptions where id = :'ana'), club_today() + 3);
select pg_temp.eq('queda auditoría', (select count(*) > 5 from audit_log where actor = auth.uid()), true);
reset role;

-- Portal: el enlace personal es la única llave
select id as enlace from access_links where representative_id = '10000000-0000-0000-0000-000000000001' and revoked_at is null \gset
select count(*) as auditados from audit_log where table_name = 'access_links' \gset
set request.uid = '';
set role anon;
select portal_view(:'enlace') as vista \gset
select pg_temp.eq('el portal muestra solo su familia', (select string_agg(s->>'athlete_name', ',') from jsonb_array_elements(:'vista'::jsonb->'subscriptions') s), 'Ana,Beto');
select pg_temp.eq('el portal muestra sus pagos', jsonb_array_length(:'vista'::jsonb->'payments') > 0, true);
select pg_temp.eq('un enlace inventado no muestra nada', portal_view(gen_random_uuid()), null::jsonb);
select pg_temp.fails('un enlace inventado no envía', format('select portal_submit(gen_random_uuid(), ''[]'', %L, 15, ''USD'', current_date)', :'movil'), 'ya no funciona');
select pg_temp.fails('un enlace no paga por otra familia', format('select portal_submit(%L, %L, %L, 15, ''USD'', current_date - 1, ''9'', ''image/jpeg'', ''AAAA'')',
  :'enlace', json_build_array(json_build_object('subscription_id', :'caro')), :'movil'), 'no es de este');
select pg_temp.fails('anon no lee los enlaces', 'select * from access_links', 'permission denied');
select pg_temp.fails('anon no cambia enlaces', 'select renew_access_link(gen_random_uuid())', 'permission denied');
reset role;
select pg_temp.eq('abrir el portal no llena la auditoría', (select count(*) from audit_log where table_name = 'access_links'), :'auditados'::bigint);

set request.uid = '00000000-0000-0000-0000-00000000000a';
set role authenticated;
select renew_access_link('10000000-0000-0000-0000-000000000001') as nuevo \gset
set role anon;
select pg_temp.eq('el enlace anulado deja de abrir', portal_view(:'enlace'), null::jsonb);
select pg_temp.eq('el enlace nuevo abre', portal_view(:'nuevo') is not null, true);
reset role;

set request.uid = '';
set role anon;
select pg_temp.eq('el portal muestra las tasas', jsonb_array_length(portal_view(:'nuevo')->'rates'), 2);
select pg_temp.fails('anon no lee tasas', 'select * from exchange_rates', 'permission denied');
reset role;

-- Interesados
set request.uid = '00000000-0000-0000-0000-00000000000a';
set role authenticated;
insert into prospects (full_name, phone) values ('Luis Mora', '0412 0000001') returning id as luis \gset
insert into prospects (full_name, phone) values ('Eva Paz', '0412 0000002') returning id as eva \gset
select pg_temp.eq('a un interesado nuevo toca escribirle hoy', (select follow_up_on from prospects where id = :'luis'), club_today());
select mark_contacted(:'luis');
select pg_temp.eq('después de escribirle toca en unos días', (select follow_up_on from prospects where id = :'luis'), club_today() + 3);
select pg_temp.fails('la prueba no puede ser en el pasado', format('select schedule_trial(%L, club_today() - 1)', :'luis'), 'hoy o después');
select schedule_trial(:'luis', club_today() + 5);
select pg_temp.eq('la prueba se recuerda la víspera', (select follow_up_on from prospects where id = :'luis'), club_today() + 4);
select mark_contacted(:'luis');
select pg_temp.eq('recordada, toca escribir después de la prueba', (select follow_up_on from prospects where id = :'luis'), club_today() + 6);
select schedule_trial(:'eva', club_today());
select pg_temp.eq('una prueba de hoy se recuerda hoy', (select follow_up_on from prospects where id = :'eva'), club_today());
select pg_temp.fails('el estado no se cambia a mano', format('update prospects set status = ''enrolled'' where id = %L', :'luis'), 'permission denied');
select pg_temp.fails('inscribir con un plan inválido', format('select enroll_prospect(%L, ''Leo'', gen_random_uuid(), club_today())', :'luis'), 'plan no está disponible');
select pg_temp.eq('si la inscripción falla no queda nada a medias', (select count(*) from representatives where full_name = 'Luis Mora'), 0::bigint);
select enroll_prospect(:'luis', 'Leo Mora', :'plan', club_today()) as leo \gset
select pg_temp.eq('inscribir crea al representante con su teléfono', (select representative_name || phone from subscription_overview where id = :'leo'), 'Luis Mora0412 0000001');
select pg_temp.eq('inscribir cierra al interesado', (select status::text from prospects where id = :'luis'), 'enrolled');
select pg_temp.fails('no se inscribe dos veces', format('select enroll_prospect(%L, ''Leo'', %L, club_today())', :'luis', :'plan'), 'ya no está abierto');
select pg_temp.fails('un inscrito no se retoma', format('select reopen_prospect(%L)', :'luis'), 'no se inscribió');
select pg_temp.fails('cerrar pide motivo', format('select close_prospect(%L, '' '')', :'eva'), 'por qué');
select close_prospect(:'eva', 'El precio');
select pg_temp.fails('a un cerrado no se le agenda', format('select schedule_trial(%L, club_today())', :'eva'), 'ya no está abierto');
select reopen_prospect(:'eva');
select pg_temp.eq('retomar lo vuelve a abrir', (select status::text || coalesce(lost_reason, '') from prospects where id = :'eva'), 'open');
insert into prospects (full_name, phone) values ('Rep Uno', '1') returning id as hermano \gset
select enroll_prospect(:'hermano', 'Dani', :'plan', club_today(), '10000000-0000-0000-0000-000000000001');
select pg_temp.eq('un hermano no duplica al representante', (select count(*) from representatives where full_name = 'Rep Uno'), 1::bigint);
set request.uid = '00000000-0000-0000-0000-00000000000b';
select pg_temp.eq('quien no es administrador no ve interesados', (select count(*) from prospects), 0::bigint);
select pg_temp.fails('quien no es administrador no inscribe', format('select enroll_prospect(%L, ''X'', %L, club_today())', :'eva', :'plan'), 'No autorizado');
set request.uid = '';
set role anon;
select pg_temp.fails('anon no lee interesados', 'select * from prospects', 'permission denied');
reset role;

-- CRM: conversaciones
select pg_temp.eq('un teléfono local y uno internacional son la misma persona', phone_key('0412 555-0101'), phone_key('+58 (412) 5550101'));
select pg_temp.eq('sin el cero también', phone_key('4125550101'), '584125550101');
set role service_role;
select pg_temp.eq('entra un mensaje', receive_message('wa1', '584125550101', 'Nora', 'Hola, ¿precio?', now()), true);
select pg_temp.eq('el mismo aviso no se guarda dos veces', receive_message('wa1', '584125550101', 'Nora', 'Hola, ¿precio?', now()), false);
reset role;
select pg_temp.eq('quien escribe sin estar en la lista entra como interesado', (select full_name from prospects where phone = '+584125550101'), 'Nora');
select pg_temp.eq('cuenta un mensaje sin leer', (select unread from conversations where phone = '584125550101'), 1);
set role service_role;
select receive_message('wa2', '584125550101', 'Nora', 'Aló', now());
select receive_message('wa3', '1234567', 'Rep', 'x', now() - interval '2 days');
reset role;
select pg_temp.eq('escribir otra vez no duplica al interesado', (select count(*) from prospects where phone_key(phone) = '584125550101'), 1::bigint);
set request.uid = '00000000-0000-0000-0000-00000000000a';
set role authenticated;
select queue_message('0412 5550101', 'Son $15 al mes') as msg \gset
select pg_temp.fails('sin plantilla no se escribe pasadas 24 horas', 'select queue_message(''1234567'', ''Hola'')', '24 horas');
update message_templates set meta_name = 'recordatorio' where key = 'payment_reminder';
select queue_message('1234567', 'Hola', 'payment_reminder', '["Ana"]') as plantilla \gset
select pg_temp.fails('el panel no marca enviados', format('select finish_message(%L, ''x'')', :'msg'), 'permission denied');
select pg_temp.fails('el panel no inventa mensajes recibidos', 'select receive_message(''x'', ''1234567'', '''', ''x'', now())', 'permission denied');
reset role;
set role service_role;
select pg_temp.eq('el servidor toma el mensaje', (select body from claim_message(:'msg')), 'Son $15 al mes');
select pg_temp.eq('no lo toma dos veces', (select count(*) from claim_message(:'msg')), 0::bigint);
select pg_temp.eq('lleva la plantilla y sus datos', (select template || params::text from claim_message(:'plantilla')), 'recordatorio["Ana"]');
select finish_message(:'msg', 'out1');
select update_message_status('out1', 'read');
select update_message_status('out1', 'delivered');
reset role;
select pg_temp.eq('un aviso atrasado no retrocede el estado', (select status::text from messages where id = :'msg'), 'read');
select pg_temp.eq('responder deja la conversación al día', (select unread from conversations where phone = '584125550101'), 0);
select pg_temp.eq('responder mueve el seguimiento', (select follow_up_on from prospects where phone = '+584125550101'), club_today() + 3);
set role service_role;
select add_web_prospect('Nora', '04125550101', 'Quiero inscribir a mi hija');
select add_web_prospect('Web Nueva', '0424 5550102', 'Información');
reset role;
select pg_temp.eq('la web no duplica a quien ya está', (select count(*) from prospects where phone_key(phone) = '584125550101'), 1::bigint);
select pg_temp.eq('la web agrega a quien no está', (select s.label from prospects p join lead_sources s on s.id = p.source_id where p.full_name = 'Web Nueva'), 'Página web');
set role authenticated;
select log_manual_message('0424 5550102', 'Hola');
select pg_temp.eq('un envío a mano queda en la historia', (select status::text from messages where phone = '584245550102'), 'sent');
set request.uid = '00000000-0000-0000-0000-00000000000b';
select pg_temp.eq('quien no es administrador no lee mensajes', (select count(*) from messages), 0::bigint);
select pg_temp.fails('quien no es administrador no escribe', 'select queue_message(''584125550101'', ''x'')', 'No autorizado');
set request.uid = '';
set role anon;
select pg_temp.fails('anon no lee mensajes', 'select * from messages', 'permission denied');
reset role;

-- CRM: archivos
set role service_role;
select receive_message('f1', '584125550101', 'Nora', '', now(), 'image', 'meta1', 'image/jpeg');
select receive_message('f2', '584125550101', 'Nora', '', now(), 'document', 'meta2', 'application/pdf', 'cedula.pdf');
select react_message('f1', '👍');
reset role;
select id as foto from messages where external_id = 'f1' \gset
select id as texto from messages where external_id = 'wa1' \gset
select pg_temp.eq('la lista dice qué archivo llegó', (select last_body from conversations where phone = '584125550101'), 'Documento: cedula.pdf');
select pg_temp.eq('la reacción se pega al mensaje', (select reaction from messages where id = :'foto'), '👍');
set request.uid = '00000000-0000-0000-0000-00000000000a';
set role authenticated;
select open_media(:'foto') as permiso \gset
select pg_temp.fails('un texto no se abre como archivo', format('select open_media(%L)', :'texto'), 'ya no está');
select pg_temp.fails('solo el servidor cambia un permiso por el archivo', format('select read_media_ticket(%L)', :'permiso'), 'permission denied');
select pg_temp.fails('un archivo no sale pasadas 24 horas', 'select queue_message(''1234567'', '''', p_kind => ''image'', p_mime => ''image/jpeg'')', '24 horas');
select queue_message('584125550101', '', p_kind => 'audio', p_mime => 'audio/ogg') as voz \gset
select keep_media(:'foto', encode('hola', 'base64'));
select pg_temp.eq('lo guardado se lee igual', convert_from(decode(read_kept_media(:'foto'), 'base64'), 'UTF8'), 'hola');
select pg_temp.eq('queda marcado como guardado', (select kept from messages where id = :'foto'), true);
select pg_temp.fails('no se guarda algo de más de 1 MB', format('select keep_media(%L, repeat(''A'', 1400004))', :'foto'), '1 MB');
select pg_temp.fails('un texto no se guarda como archivo', format('select keep_media(%L, ''aG9sYQ=='')', :'texto'), 'no tiene archivo');
select keep_media(:'foto');
select pg_temp.eq('se puede dejar de conservar', (select kept from messages where id = :'foto'), false);
select pg_temp.eq('y se borra de la base', read_kept_media(:'foto'), null::text);
set request.uid = '00000000-0000-0000-0000-00000000000b';
select pg_temp.fails('quien no es administrador no abre archivos', format('select open_media(%L)', :'foto'), 'No autorizado');
select pg_temp.fails('ni los guarda', format('select keep_media(%L, ''aG9sYQ=='')', :'foto'), 'No autorizado');
select pg_temp.fails('ni lee lo guardado', format('select read_kept_media(%L)', :'foto'), 'No autorizado');
reset role;
set request.uid = '';
set role service_role;
select pg_temp.eq('el servidor cambia el permiso por el archivo', read_media_ticket(:'permiso'), 'meta1');
select pg_temp.eq('la nota de voz lleva su tipo', (select kind || ' ' || mime from claim_message(:'voz')), 'audio audio/ogg');
select finish_message(:'voz', 'outv', null, 'meta3');
reset role;
update media_tickets set expires_at = now() - interval '1 second';
set role service_role;
select pg_temp.eq('un permiso vencido no sirve', read_media_ticket(:'permiso'), null::text);
reset role;

-- Conciliación de Binance
insert into payment_methods (name) values ('Binance') returning id as binance \gset
insert into representatives (id, full_name, phone) values
  ('10000000-0000-0000-0000-0000000000b1', 'Bin Uno', '91'), ('10000000-0000-0000-0000-0000000000b2', 'Bin Dos', '92');
insert into athletes (id, representative_id, full_name) values
  ('20000000-0000-0000-0000-0000000000b1', '10000000-0000-0000-0000-0000000000b1', 'Uno A'),
  ('20000000-0000-0000-0000-0000000000b2', '10000000-0000-0000-0000-0000000000b2', 'Dos A');
set request.uid = '00000000-0000-0000-0000-00000000000a';
set role authenticated;
select create_subscription('20000000-0000-0000-0000-0000000000b1', :'plan', club_today()) as s1 \gset
select create_subscription('20000000-0000-0000-0000-0000000000b2', :'plan', club_today()) as s2 \gset
select binance_cents as c1 from representatives where full_name = 'Bin Uno' \gset
select binance_cents as c2 from representatives where full_name = 'Bin Dos' \gset
select pg_temp.eq('cada familia tiene céntimos distintos', :c1 <> :c2, true);
select pg_temp.fails('el panel no puede inventar pagos de Binance', 'select save_binance(''[]'')', 'permission denied');
reset role;
set request.uid = '';
select id as l1 from access_links where representative_id = '10000000-0000-0000-0000-0000000000b1' \gset
set role anon;
select pg_temp.fails('anon no puede inventar pagos de Binance', 'select save_binance(''[]'')', 'permission denied');
select pg_temp.fails('anon no lee lo recibido', 'select * from binance_received', 'permission denied');
select pg_temp.eq('sin conexión no se muestran céntimos', portal_view(:'l1')->'binance_cents', 'null'::jsonb);
reset role;
create function pg_temp.got(id text, amount numeric, at timestamptz default now()) returns jsonb language sql as
  $$ select jsonb_build_array(jsonb_build_object('id', id, 'amount', amount, 'at', at, 'payer', 'P')) $$;
set role service_role;
select pg_temp.eq('la primera consulta pide 7 días', claim_binance_sync() < now() - interval '6 days', true);
select pg_temp.eq('no se consulta dos veces seguidas', claim_binance_sync(), null::timestamptz);
select pg_temp.eq('un pago con céntimos se aprueba solo', save_binance(pg_temp.got('t1', 20 + :c1 / 100.0)), 1);
select pg_temp.eq('el mismo pago no cuenta dos veces', save_binance(pg_temp.got('t1', 20 + :c1 / 100.0)), 0);
select pg_temp.eq('sin céntimos no se aprueba', save_binance(pg_temp.got('t2', 20)), 0);
select pg_temp.eq('un pago ajeno al club no se guarda', save_binance(pg_temp.got('t3', 7.77)), 0);
select pg_temp.eq('un pago viejo no cuenta', save_binance(pg_temp.got('t4', 20 + :c2 / 100.0, now() - interval '8 days')), 0);
reset role;
select pg_temp.eq('se guarda solo lo parecido a una mensualidad', (select string_agg(id, ',' order by id) from binance_received), 't1,t2');
select pg_temp.eq('mueve la fecha de esa familia', (select next_due_on from subscriptions where id = :'s1'), (club_today() + interval '1 month')::date);
select pg_temp.eq('y no la de otra', (select next_due_on from subscriptions where id = :'s2'), club_today());
select pg_temp.eq('queda como conciliado', (select source || status::text || coalesce(reviewed_by, '-') from payments where id = (select payment_id from binance_received where id = 't1')), 'binanceapproved-');
set role anon;
select pg_temp.eq('conectado, el portal muestra los céntimos', (portal_view(:'l1')->>'binance_cents')::int, :c1);
reset role;
set role service_role;
select submit_portal_payment('10000000-0000-0000-0000-0000000000b2', jsonb_build_array(jsonb_build_object('subscription_id', :'s2')),
  :'binance', 20 + :c2 / 100.0, 'USD', club_today(), '999', 'image/jpeg', 'AAAA') as pb \gset
select pg_temp.eq('una captura sola no aprueba nada', save_binance('[]'), 0);
select pg_temp.eq('la captura se aprueba cuando llega el dinero', save_binance(pg_temp.got('t5', 20 + :c2 / 100.0)), 1);
reset role;
select pg_temp.eq('aprueba esa captura, no crea otro pago', (select payment_id from binance_received where id = 't5'), :'pb'::uuid);
set request.uid = '00000000-0000-0000-0000-00000000000a';
set role authenticated;
select reopen_payment(:'pb');
reset role;
set role service_role;
select pg_temp.eq('lo que reabres no se vuelve a aprobar solo', save_binance(pg_temp.got('t5', 20 + :c2 / 100.0)), 0);
reset role;
set role authenticated;
select reject_payment(:'pb', 'Prueba');
reset role;
set role service_role;
select pg_temp.eq('dos meses de una vez', save_binance(pg_temp.got('t6', 40 + :c2 / 100.0)), 1);
reset role;
select pg_temp.eq('cubre los dos meses', (select next_due_on from subscriptions where id = :'s2'), (club_today() + interval '2 months')::date);
-- Dos familias cuyo total coincide: 20 + 0,c1 contra un descuento que lo iguala.
insert into discounts (subscription_id, kind, value, reason, starts_on) values (:'s2', 'fixed', (:c2 - :c1) / 100.0, 'Empate', '2020-01-01');
set role service_role;
select pg_temp.eq('si puede ser de dos familias no se aprueba', save_binance(pg_temp.got('t7', 20 + :c1 / 100.0)), 0);
reset role;
