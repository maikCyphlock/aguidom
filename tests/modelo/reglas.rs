//! Comprueba que la base real se comporta como spec/Suscripciones.tla.
mod base;
mod tla;

use base::{Base, admin, como, mensaje, uno};
use flate2::read::GzDecoder;
use postgres::Client;
use serde_json::{Value, json};
use std::{collections::HashMap, io::Read, sync::Barrier, thread};

/// El mes 0 del modelo es enero de 2026, y todo ocurre el día 15.
fn mes(n: i64) -> String {
    format!("{}-{:02}-15", 2026 + n / 12, n % 12 + 1)
}

fn preparar(c: &mut Client) {
    c.batch_execute(
        "insert into representatives (full_name, phone) values ('rep1', '1'), ('rep2', '2');
         insert into athletes (representative_id, full_name)
           select r.id, x.a from (values ('ana', 'rep1'), ('beto', 'rep1'), ('caro', 'rep2')) x(a, r)
           join representatives r on r.full_name = x.r;",
    )
    .unwrap();
}

fn sub(a: &str) -> String {
    format!("(select s.id from subscriptions s join athletes a on a.id = s.athlete_id where a.full_name = '{a}')")
}

fn enviar_sql(quien: &str, atletas: &[&str], periodos: i64, moneda: &str) -> String {
    let items: Vec<_> = atletas
        .iter()
        .map(|a| format!("jsonb_build_object('subscription_id', {}, 'periods', {periodos})", sub(a)))
        .collect();
    // Todos los pagos llevan la misma fecha, que es la de la tasa del modelo.
    format!(
        "select {quien}, jsonb_build_array({}), '{}', 800, '{moneda}', '{FECHA_PAGO}', '1234', 'image/jpeg', 'AAAA')",
        items.join(","),
        base::METODO
    )
}

const FECHA_PAGO: &str = "2026-01-01";

fn por_admin(rep: &str) -> String {
    format!("submit_admin_payment((select id from representatives where full_name = '{rep}')")
}

/// Lo que la base identifica con uuid y el modelo con números.
struct Ids {
    pagos: Vec<String>,
    enlaces: HashMap<String, Vec<String>>,
}

/// Envía desde el portal, como un navegador sin sesión. Las suscripciones se
/// buscan antes porque anon no puede leerlas.
fn enviar_por_enlace(c: &mut Client, enlace: &str, atletas: &[&str], periodos: i64, moneda: &str) -> Result<String, String> {
    let mut sql = enviar_sql(&format!("portal_submit('{enlace}'"), atletas, periodos, moneda);
    for a in atletas {
        let id = uno(c, &format!("select {}", sub(a))).unwrap();
        sql = sql.replace(&sub(a), &if id.is_empty() { "null".into() } else { format!("'{id}'") });
    }
    como(c, "anon", &sql)
}

/// Repite en la base el paso que dio el modelo.
fn aplicar(c: &mut Client, paso: &Value, estado: &Value, ids: &mut Ids) -> Result<(), String> {
    let args = paso["args"].as_array().unwrap();
    let t = |i: usize| args[i].as_str().unwrap();
    let n = |i: usize| args[i].as_i64().unwrap();
    let pago = |i: usize| ids.pagos[n(i) as usize - 1].clone();
    let sql = match paso["op"].as_str().unwrap() {
        "PasarMes" => format!("set local prueba.hoy = '{}'", mes(estado["hoy"].as_i64().unwrap())),
        "CambiarPrecio" => format!("update plans set price = {}", n(0)),
        "CambiarIntervalo" => format!("update plans set interval_months = {}", n(0)),
        "CambiarDescuento" => {
            admin(c, &format!("delete from discounts where subscription_id = {}", sub(t(0))))?;
            if n(1) == 0 {
                return Ok(());
            }
            format!(
                "insert into discounts (subscription_id, kind, value, reason, starts_on)
                 values ({}, 'fixed', {}, 'prueba', '2000-01-01')",
                sub(t(0)),
                n(1)
            )
        }
        "RenovarEnlace" => {
            let id = admin(
                c,
                &format!("select renew_access_link((select id from representatives where full_name = '{}'))", t(0)),
            )?;
            ids.enlaces.get_mut(t(0)).unwrap().push(id);
            return Ok(());
        }
        "CambiarTasa" if n(0) == 0 => "delete from exchange_rates".into(),
        "CambiarTasa" => format!(
            "insert into exchange_rates (day, rate) values ('{FECHA_PAGO}', {})
             on conflict (day, source) do update set rate = excluded.rate",
            n(0)
        ),
        "Inscribir" => format!(
            "select create_subscription((select id from athletes where full_name = '{}'), (select id from plans), club_today())",
            t(0)
        ),
        "Pausar" => format!("select set_subscription_status({}, 'paused')", sub(t(0))),
        "Reanudar" => format!("select set_subscription_status({}, 'active')", sub(t(0))),
        "Cancelar" => format!("select set_subscription_status({}, 'cancelled')", sub(t(0))),
        "Enviar" => {
            let atletas: Vec<_> = args[1].as_array().unwrap().iter().map(|a| a.as_str().unwrap()).collect();
            let moneda = t(4).to_uppercase();
            let id = match n(3) {
                0 => admin(c, &enviar_sql(&por_admin(t(0)), &atletas, n(2), &moneda))?,
                k => {
                    let enlace = ids.enlaces[t(0)][k as usize - 1].clone();
                    enviar_por_enlace(c, &enlace, &atletas, n(2), &moneda)?
                }
            };
            ids.pagos.push(id);
            return Ok(());
        }
        "Aprobar" => format!("select approve_payment('{}')", pago(0)),
        "Rechazar" => format!("select reject_payment('{}', 'prueba')", pago(0)),
        "Reabrir" => format!("select reopen_payment('{}')", pago(0)),
        otro => panic!("paso desconocido: {otro}"),
    };
    admin(c, &sql).map(|_| ())
}

/// Lo que se puede ver del estado en la base.
fn estado_real(c: &mut Client, ids: &Ids) -> Value {
    let subs = uno(
        c,
        "select coalesce(jsonb_object_agg(a.full_name, jsonb_build_object('estado', s.status, 'vence', s.next_due_on)), '{}')
         from subscriptions s join athletes a on a.id = s.athlete_id",
    );
    let enlaces: serde_json::Map<_, _> = ids
        .enlaces
        .iter()
        .map(|(rep, todos)| {
            let sql = format!(
                "select l.id from access_links l join representatives r on r.id = l.representative_id
                 where r.full_name = '{rep}' and l.revoked_at is null"
            );
            let vigente = uno(c, &sql).unwrap();
            (rep.clone(), json!(todos.iter().position(|e| *e == vigente).map(|i| i + 1)))
        })
        .collect();
    let pagos = uno(
        c,
        "select coalesce(jsonb_object_agg(p.id, jsonb_build_object('estado', p.status, 'total', p.amount_due::int,
           'tasa', p.exchange_rate::int, 'abonado', p.credited_amount::int, 'items', (
           select jsonb_object_agg(a.full_name, jsonb_build_object(
             'periodos', i.periods, 'monto', i.amount_due::int, 'desde', i.period_start, 'hasta', i.period_end))
           from payment_items i join subscriptions s on s.id = i.subscription_id join athletes a on a.id = s.athlete_id
           where i.payment_id = p.id))), '{}')
         from payments p",
    );
    let j = |r: Result<String, postgres::Error>| -> Value { serde_json::from_str(&r.unwrap()).unwrap() };
    let pagos = j(pagos);
    json!({
        "sub": j(subs),
        "enlace": enlaces,
        "pagos": ids.pagos.iter().map(|id| pagos[id].clone()).collect::<Vec<_>>(),
    })
}

/// El estado del modelo, escrito como lo guarda la base.
fn estado_esperado(e: &Value) -> Value {
    let nombre = |v: &Value| {
        let n = match v.as_str().unwrap() {
            "activa" => "active",
            "pausada" => "paused",
            "cancelada" => "cancelled",
            "pendiente" => "pending",
            "aprobado" => "approved",
            "rechazado" => "rejected",
            otro => panic!("estado desconocido: {otro}"),
        };
        n.to_string()
    };
    let fecha = |v: &Value| mes(v.as_i64().unwrap());
    let sub: serde_json::Map<_, _> = e["sub"]
        .as_object()
        .unwrap()
        .iter()
        .filter(|(_, s)| s["estado"] != "ninguna")
        .map(|(a, s)| (a.clone(), json!({"estado": nombre(&s["estado"]), "vence": fecha(&s["vence"])})))
        .collect();
    let pagos: Vec<_> = e["pagos"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| {
            let items = p["items"].as_object().unwrap();
            let total: i64 = items.values().map(|i| i["monto"].as_i64().unwrap()).sum();
            let items: serde_json::Map<_, _> = items
                .iter()
                .map(|(a, i)| {
                    let cubierto = p["estado"] == "aprobado";
                    let f = |k: &str| if cubierto { json!(fecha(&i[k])) } else { Value::Null };
                    let v = json!({"periodos": i["periodos"], "monto": i["monto"], "desde": f("desde"), "hasta": f("hasta")});
                    (a.clone(), v)
                })
                .collect();
            // Se pagan 800: en dólares abonan 800; en bolívares, 800 entre la tasa.
            let tasa = p["tasa"].as_i64().filter(|t| *t != 0);
            let abonado = if p["moneda"] == "ves" { tasa.map(|t| 800 / t) } else { Some(800) };
            json!({"estado": nombre(&p["estado"]), "total": total, "tasa": tasa, "abonado": abonado, "items": items})
        })
        .collect();
    json!({"sub": sub, "enlace": e["enlace"], "pagos": pagos})
}

/// La base debe aceptar lo que el modelo permite y rechazar todo lo demás.
fn comparar_permisos(c: &mut Client, permite: &Value, ids: &Ids) -> Result<(), String> {
    let mut intentos = vec![];
    for (id, p) in ids.pagos.iter().zip(permite["pagos"].as_array().unwrap()) {
        intentos.push(("aprobar", format!("select approve_payment('{id}')"), &p["aprobar"]));
        intentos.push(("rechazar", format!("select reject_payment('{id}', 'prueba')"), &p["rechazar"]));
        intentos.push(("reabrir", format!("select reopen_payment('{id}')"), &p["reabrir"]));
    }
    for (a, p) in permite["enviar"].as_object().unwrap() {
        let rep = if a == "caro" { "rep2" } else { "rep1" };
        intentos.push(("enviar", enviar_sql(&por_admin(rep), &[a], 1, "USD"), p));
    }
    for (que, sql, permitido) in intentos {
        c.batch_execute("savepoint intento").unwrap();
        let r = admin(c, &sql);
        c.batch_execute("rollback to intento; release intento").unwrap();
        if r.is_ok() != *permitido {
            return Err(format!("{que}: el modelo dice {permitido} y la base responde {r:?}"));
        }
    }
    // Un enlace anulado no muestra ni envía nada.
    for (rep, enlaces) in &ids.enlaces {
        let atleta = if rep == "rep2" { "caro" } else { "ana" };
        for viejo in &enlaces[..enlaces.len() - 1] {
            let ve = como(c, "anon", &format!("select portal_view('{viejo}')"))?;
            let envia = enviar_por_enlace(c, viejo, &[atleta], 1, "USD");
            if !ve.is_empty() || !envia.as_ref().is_err_and(|m| m.contains("ya no funciona")) {
                return Err(format!("un enlace anulado de {rep} sigue sirviendo: ve {ve:?}, envía {envia:?}"));
            }
        }
    }
    Ok(())
}

fn repetir(c: &mut Client, estados: &[Value]) -> Result<(), String> {
    let inicial = &estados[0];
    c.batch_execute(&format!(
        "set local prueba.hoy = '{}'; update plans set price = {}, interval_months = {}",
        mes(0),
        inicial["precio"],
        inicial["intervalo"]
    ))
    .unwrap();
    preparar(c);
    let enlaces = ["rep1", "rep2"].map(|r| {
        let sql = format!("select l.id from access_links l join representatives r on r.id = l.representative_id where r.full_name = '{r}'");
        (r.to_string(), vec![uno(c, &sql).unwrap()])
    });
    let mut ids = Ids { pagos: vec![], enlaces: enlaces.into() };
    let mut camino = vec![];
    for e in &estados[1..] {
        let paso = &e["paso"];
        camino.push(format!("{}{}", paso["op"].as_str().unwrap(), paso["args"]));
        let r = aplicar(c, paso, e, &mut ids).and_then(|()| {
            let (real, esperado) = (estado_real(c, &ids), estado_esperado(e));
            if real != esperado {
                return Err(format!("modelo: {esperado}\n  base:   {real}"));
            }
            comparar_permisos(c, &paso["permite"], &ids)
        });
        r.map_err(|m| format!("{}\n  {m}", camino.join(" ")))?;
    }
    Ok(())
}

#[test]
fn la_base_sigue_los_recorridos_del_modelo() {
    let mut texto = String::new();
    GzDecoder::new(&include_bytes!("trazas.txt.gz")[..]).read_to_string(&mut texto).unwrap();
    let recorridos: Vec<Vec<Value>> = texto
        .split("\n\n")
        .filter(|t| !t.trim().is_empty())
        .map(|t| t.trim().lines().map(tla::estado).collect())
        .collect();
    assert!(recorridos.len() >= 60, "solo hay {} recorridos", recorridos.len());

    // Cada hilo usa su propia base: los recorridos cambian los mismos parámetros.
    let fallos: Vec<String> = thread::scope(|s| {
        let hilos: Vec<_> = recorridos
            .chunks(recorridos.len().div_ceil(4))
            .map(|grupo| {
                s.spawn(move || {
                    let base = Base::nueva();
                    let mut c = base.conectar("postgres");
                    let mut fallos = vec![];
                    for r in grupo {
                        c.batch_execute("begin").unwrap();
                        fallos.extend(repetir(&mut c, r).err());
                        c.batch_execute("rollback").unwrap();
                    }
                    fallos
                })
            })
            .collect();
        hilos.into_iter().flat_map(|h| h.join().unwrap()).collect()
    });
    if let Some(corto) = fallos.iter().min_by_key(|f| f.len()) {
        panic!("{} de {} recorridos no coinciden. El más corto:\n{corto}", fallos.len(), recorridos.len());
    }
}

// El modelo cuenta meses enteros. Los días se prueban aquí.

fn escenario(base: &Base, hoy: &str) -> Client {
    let mut c = base.conectar("postgres");
    c.batch_execute(&format!("begin; set local prueba.hoy = '{hoy}'")).unwrap();
    preparar(&mut c);
    inscribir(&mut c, "ana");
    c
}

fn inscribir(c: &mut Client, a: &str) {
    admin(
        c,
        &format!("select create_subscription((select id from athletes where full_name = '{a}'), (select id from plans), club_today())"),
    )
    .unwrap();
}

fn dia(c: &mut Client, hoy: &str) {
    c.batch_execute(&format!("set local prueba.hoy = '{hoy}'")).unwrap();
}

fn vence(c: &mut Client) -> String {
    uno(c, &format!("select next_due_on from subscriptions where id = {}", sub("ana"))).unwrap()
}

fn estado(c: &mut Client, s: &str, desde: &str) {
    admin(c, &format!("select set_subscription_status({}, '{s}', {desde})", sub("ana"))).unwrap();
}

fn pagar(c: &mut Client, periodos: i64) -> String {
    let id = admin(c, &enviar_sql(&por_admin("rep1"), &["ana"], periodos, "USD")).unwrap();
    admin(c, &format!("select approve_payment('{id}')")).unwrap();
    id
}

#[test]
fn fechas_al_pausar_y_reactivar() {
    let base = Base::nueva();

    // Se inscribió el 5 y volvió el 20: desde ahí paga los 20, meses completos.
    let mut c = escenario(&base, "2026-01-05");
    estado(&mut c, "paused", "null");
    dia(&mut c, "2026-01-20");
    estado(&mut c, "active", "'2026-01-20'");
    pagar(&mut c, 1);
    assert_eq!(vence(&mut c), "2026-02-20", "tras reactivar, un mes pagado debe durar un mes");

    // Una pausa de 1 mes y 15 días corre el vencimiento lo mismo.
    let mut c = escenario(&base, "2026-01-05");
    pagar(&mut c, 2);
    dia(&mut c, "2026-01-10");
    estado(&mut c, "paused", "null");
    dia(&mut c, "2026-02-25");
    estado(&mut c, "active", "null");
    assert_eq!(vence(&mut c), "2026-04-20", "los meses adelantados se conservan");

    // Quien paga los 31 vuelve al 31 aunque pase por febrero.
    let mut c = escenario(&base, "2026-01-31");
    let pago = pagar(&mut c, 1);
    assert_eq!(vence(&mut c), "2026-02-28");
    estado(&mut c, "paused", "null");
    estado(&mut c, "active", "null");
    pagar(&mut c, 1);
    assert_eq!(vence(&mut c), "2026-03-31");
    assert!(admin(&mut c, &format!("select reopen_payment('{pago}')")).is_err(), "primero va el pago más reciente");
}

// TLA+ supone que cada acción ocurre de una sola vez. Aquí se comprueba con
// conexiones que compiten de verdad.

fn competir(base: &Base, veces: usize, sql: &[String]) -> Vec<Result<String, String>> {
    let barrera = Barrier::new(veces);
    thread::scope(|s| {
        let hilos: Vec<_> = (0..veces)
            .map(|i| {
                let (barrera, sql) = (&barrera, &sql[i % sql.len()]);
                s.spawn(move || {
                    let mut c = base.conectar("postgres");
                    c.batch_execute("set prueba.hoy = '2026-01-15'; set request.uid = 'admin'; set role authenticated").unwrap();
                    barrera.wait();
                    uno(&mut c, sql).map_err(|e| mensaje(&e))
                })
            })
            .collect();
        hilos.into_iter().map(|h| h.join().unwrap()).collect()
    })
}

#[test]
fn acciones_simultaneas_no_se_pisan() {
    let base = Base::nueva();
    let mut c = escenario(&base, "2026-01-15");
    inscribir(&mut c, "beto");
    c.batch_execute("commit; set prueba.hoy = '2026-01-15'").unwrap();
    let exitos = |r: &[Result<String, String>]| r.iter().filter(|x| x.is_ok()).count();

    for ronda in 0..15 {
        // Los hermanos van en orden contrario para provocar esperas cruzadas.
        let envios = [
            enviar_sql(&por_admin("rep1"), &["ana", "beto"], 1, "USD"),
            enviar_sql(&por_admin("rep1"), &["beto", "ana"], 1, "USD"),
        ];
        let r = competir(&base, 6, &envios);
        assert_eq!(exitos(&r), 1, "ronda {ronda}: un solo pago en revisión: {r:?}");
        assert!(r.iter().flat_map(|x| x.as_ref().err()).all(|m| m.contains("en revisión")), "{r:?}");
        let id = r.into_iter().find_map(Result::ok).unwrap();

        let antes = vence(&mut c);
        let r = competir(&base, 6, &[
            format!("select approve_payment('{id}')"),
            format!("select reject_payment('{id}', 'prueba')"),
        ]);
        assert_eq!(exitos(&r), 1, "ronda {ronda}: una sola revisión: {r:?}");

        let ok = uno(&mut c, &format!(
            "select s.next_due_on = case p.status when 'approved' then add_periods('{antes}', 1, 15) else '{antes}' end
             from subscriptions s, payments p where s.id = {} and p.id = '{id}'", sub("ana"))).unwrap();
        assert_eq!(ok, "t", "ronda {ronda}: el vencimiento no corresponde a lo que se decidió");

        // Reabrir varias veces a la vez devuelve la fecha una sola vez.
        let r = competir(&base, 4, &[format!("select reopen_payment('{id}')")]);
        assert_eq!(exitos(&r), 1, "ronda {ronda}: {r:?}");
        assert_eq!(vence(&mut c), antes);
        uno(&mut c, &format!("set request.uid = 'admin'; select approve_payment('{id}')")).unwrap();
    }
}
