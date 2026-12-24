use super::*;
use axum::extract::{Path, State};
use rusqlite::params;

pub async fn menu(State(shared): State<Shared>) -> Page {
    let db = shared.db();
    page(&db, "", "Ajustes", html! {
        h1 { "Ajustes" }
        div.list {
            (row("/ajustes/tasa", "Tasa del día", "", icon("next")))
            (row("/ajustes/negocio", "Nombre y secciones", "", icon("next")))
            (row("/ajustes/cuentas", "Cuentas", "Efectivo, bancos", icon("next")))
        }
        h2 { "Tus listas" }
        div.list { @for l in LISTS { (row(&format!("/ajustes/listas/{}", l.path), l.title, l.hint, icon("next"))) } }
        h2 { "Seguridad" }
        div.list {
            (row("/ajustes/copia", "Descargar copia", "Guárdala fuera de esta computadora", icon("in")))
            (row("/ajustes/clave", "Cambiar contraseña", "", icon("next")))
        }
        form method="post" action="/salir" { button.button { "Salir" } }
    })
}

pub async fn business(State(shared): State<Shared>) -> Page {
    let db = shared.db();
    let get = |k: &str| db::setting(&db, k);
    page(&db, "", "Nombre y secciones", html! {
        (heading("/ajustes", "Nombre y secciones"))
        form method="post" {
            (field("business", "Nombre", &get("business")?))
            (field("people_label", "¿Cómo llamas a la gente?", &get("people_label")?))
            @for (key, label) in ops::MODULES { (switch(&format!("module_{key}"), label, ops::is_on(&db, key)?)) }
            details.more {
                summary { "Monedas" }
                (field("base_symbol", "Moneda principal", &get("base_symbol")?))
                (field("alt_symbol", "Segunda moneda", &get("alt_symbol")?))
            }
            (submit("Guardar"))
        }
    })
}

pub async fn save_business(State(shared): State<Shared>, form: Form) -> Done {
    let f = Fields(form.0);
    let mut db = shared.db();
    let tx = db.transaction()?;
    for key in ["business", "people_label", "base_symbol", "alt_symbol"] {
        db::set_setting(&tx, key, f.required(key, "No dejes nada vacío.")?)?;
    }
    for (key, _) in ops::MODULES {
        let key = format!("module_{key}");
        db::set_setting(&tx, &key, if f.on(&key) { "1" } else { "0" })?;
    }
    tx.commit()?;
    Ok(Redirect::to("/ajustes"))
}

pub async fn rate(State(shared): State<Shared>) -> Page {
    let db = shared.db();
    let symbols = Symbols::load(&db)?;
    let today = ops::today(&db)?;
    let recent: Vec<(NaiveDate, i64, String)> = db
        .prepare("select day, rate, source from rates order by day desc, source desc limit 10")?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?.collect::<rusqlite::Result<_>>()?;
    page(&db, "", "Tasa del día", html! {
        (heading("/ajustes", "Tasa del día"))
        section.widget {
            span.widget__label { (symbols.base) "1 son" }
            @match erp_treasury::rate_on(&db, today)? {
                Some(r) => { strong.widget__total { (symbols.alt) " " (money::format_decimal(r.rate, 4)) } span.widget__label { (day_text(r.day, today)) } }
                None => strong.widget__total { "Sin tasa" },
            }
        }
        form method="post" {
            (money_field("rate", "Escribir otra", "", false))
            (day_field(today, today))
            (switch("rate_auto", "Traer la del BCV sola", db::setting(&db, "rate_auto")? == "1"))
            (submit("Guardar"))
        }
        @if !recent.is_empty() {
            h2 { "Anteriores" }
            div.list { @for (day, rate, source) in &recent {
                div.row { span.row__text { strong { (day_text(*day, today)) } small { @if source == "auto" { "BCV" } @else { "Escrita por ti" } } } span.amount { (money::format_decimal(*rate, 4)) } }
            } }
        }
    })
}

pub async fn save_rate(State(shared): State<Shared>, form: Form) -> Done {
    let f = Fields(form.0);
    let db = shared.db();
    db::set_setting(&db, "rate_auto", if f.on("rate_auto") { "1" } else { "0" })?;
    if !f.text("rate").is_empty() {
        let day = f.day(&db)?;
        match money::parse_decimal(f.text("rate"), 4) {
            Some(rate) if rate < 100_000_000_000 => ops::save_rate(&db, day, rate, "manual")?,
            _ => return fail("No entendí la tasa. Escríbela así: 948,97"),
        }
    }
    Ok(Redirect::to("/ajustes/tasa"))
}

pub async fn password(State(shared): State<Shared>) -> Page {
    let db = shared.db();
    page(&db, "", "Cambiar contraseña", html! {
        (heading("/ajustes", "Cambiar contraseña"))
        form method="post" {
            label.field { span { "La de ahora" } input type="password" name="current" autocomplete="current-password" required; }
            label.field { span { "La nueva" } input type="password" name="password" minlength="8" autocomplete="new-password" required; }
            (submit("Cambiar"))
        }
    })
}

pub async fn save_password(State(shared): State<Shared>, form: Form) -> Reply<Response> {
    let f = Fields(form.0);
    let raw = |k: &str| f.0.get(k).map_or("", |v| v.as_str());
    let db = shared.db();
    if !session::password_is(&db, raw("current"))? {
        return fail("La contraseña de ahora no es esa.");
    }
    session::set_password(&db, raw("password"))?;
    Ok(session::open(&db)?)
}

/// Una copia completa y consistente, aunque se esté usando el sistema.
/// Sin la contraseña ni las sesiones: el archivo suele terminar en correos y nubes.
pub async fn backup(State(shared): State<Shared>) -> Reply<Response> {
    let db = shared.db();
    let mut copy = Connection::open_in_memory()?;
    rusqlite::backup::Backup::new(&db, &mut copy)?.run_to_completion(1000, std::time::Duration::ZERO, None)?;
    copy.execute_batch("delete from owner; delete from sessions; pragma journal_mode = delete; vacuum;")?;
    let data = copy.serialize("main")?.to_vec();
    let name = format!("attachment; filename=\"copia-{}.db\"", ops::today(&db)?);
    Ok(([(header::CONTENT_TYPE, "application/vnd.sqlite3".to_string()), (header::CONTENT_DISPOSITION, name)], data).into_response())
}

pub async fn accounts(State(shared): State<Shared>) -> Page {
    let db = shared.db();
    let symbols = Symbols::load(&db)?;
    let accounts = erp_treasury::accounts(&db)?;
    page(&db, "", "Cuentas", html! {
        (heading("/ajustes", "Cuentas"))
        div.list { @for a in &accounts {
            form.row method="post" {
                input type="hidden" name="id" value=(a.id);
                input.row__input name="name" value=(a.name) aria-label="Nombre" maxlength="60" required;
                span.row__end { (symbols.write(a.balance, &a.currency)) }
                button.button { "Guardar" }
            }
        } }
        h2 { "Agregar otra" }
        form method="post" {
            (form_token())
            (field("name", "Nombre", ""))
            fieldset.choices {
                legend { "Moneda" }
                label.choice { input type="radio" name="currency" value="base" checked; span { (symbols.base) } }
                label.choice { input type="radio" name="currency" value="alt"; span { (symbols.alt) } }
            }
            (money_field("opening", "¿Cuánto hay hoy?", "", false))
            (submit("Agregar"))
        }
        h2 { "Contar el dinero" }
        form method="post" {
            (form_token())
            input type="hidden" name="correct" value="1";
            (choices("id", "Cuenta", &treasury::account_options(&db, &symbols)?, accounts.first().map(|a| a.id)))
            (money_field("balance", "¿Cuánto hay de verdad?", "", true))
            (submit("Guardar conteo"))
        }
    })
}

pub async fn save_account(State(shared): State<Shared>, form: Form) -> Done {
    let f = Fields(form.0);
    let mut db = shared.db();
    let today = ops::today(&db)?;
    if f.on("correct") {
        let id = f.need("id", "Elige la cuenta.")?;
        let Some(target) = f.money("balance")? else { return fail("Escribe cuánto hay.") };
        ops::count_money(&mut db, f.text("token"), today, id, target)?;
    } else {
        let name = f.required("name", "Escribe el nombre.")?;
        match f.number::<i64>("id") {
            Some(id) => {
                db.execute("update accounts set name = ? where id = ?", params![name, id]).map_err(duplicate)?;
            }
            None => {
                let currency = if f.text("currency") == "alt" { "alt" } else { "base" };
                let opening = f.money("opening")?;
                db.execute("insert into accounts (name, currency) values (?, ?)", params![name, currency]).map_err(duplicate)?;
                if let Some(amount) = opening {
                    let account = db.last_insert_rowid();
                    ops::count_money(&mut db, f.text("token"), today, account, amount)?;
                }
            }
        }
    }
    Ok(Redirect::to("/ajustes/cuentas"))
}

/// Listas que la persona cambia a su gusto. `table` es fijo: nunca llega de fuera.
struct List {
    path: &'static str,
    title: &'static str,
    hint: &'static str,
    table: &'static str,
    kind: Option<&'static str>,
}
const LISTS: &[List] = &[
    List { path: "ingresos", title: "De qué entra", hint: "Mensualidades, ventas", table: "categories", kind: Some("in") },
    List { path: "gastos", title: "En qué sale", hint: "Entrenadores, equipos", table: "categories", kind: Some("out") },
    List { path: "tipos", title: "Tipos de persona", hint: "Atleta, proveedor", table: "roles", kind: None },
    List { path: "datos", title: "Datos de cada persona", hint: "Talla, categoría", table: "custom_fields", kind: None },
    List { path: "grupos", title: "Grupos", hint: "Para pasar lista", table: "groups", kind: None },
];

fn find_list(path: &str) -> Result<&'static List> {
    LISTS.iter().find(|l| l.path == path).map_or_else(not_found, Ok)
}

pub async fn list(State(shared): State<Shared>, Path(path): Path<String>) -> Page {
    let db = shared.db();
    let list = find_list(&path)?;
    let filter = if list.kind.is_some() { "kind = ?1" } else { "?1 is null" };
    let entries: Vec<(i64, String, bool)> = db
        .prepare(&format!("select id, name, active from {} where {filter} order by active desc, id", list.table))?
        .query_map([list.kind], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?.collect::<rusqlite::Result<_>>()?;
    page(&db, "", list.title, html! {
        (heading("/ajustes", list.title))
        div.list { @for (id, name, active) in &entries {
            form.row method="post" {
                input type="hidden" name="id" value=(id);
                input.row__input name="name" value=(name) aria-label="Nombre" maxlength="60" required;
                @if list.table == "groups" && *active { a.button href=(format!("/ajustes/grupos/{id}")) { "Quiénes" } }
                label.mini { input type="checkbox" name="active" checked[*active]; "Se usa" }
                button.button { "Guardar" }
            }
        } }
        h2 { "Agregar" }
        form method="post" { (field("name", "Nombre", "")) (submit("Agregar")) }
    })
}

pub async fn save_list(State(shared): State<Shared>, Path(path): Path<String>, form: Form) -> Done {
    let f = Fields(form.0);
    let list = find_list(&path)?;
    let name = f.required("name", "Escribe el nombre.")?;
    let db = shared.db();
    match (f.number::<i64>("id"), list.kind) {
        (Some(id), _) => db.execute(&format!("update {} set name = ?, active = ? where id = ?", list.table), params![name, f.on("active"), id]),
        (None, Some(kind)) => db.execute(&format!("insert into {} (name, kind) values (?, ?)", list.table), params![name, kind]),
        (None, None) => db.execute(&format!("insert into {} (name) values (?)", list.table), [name]),
    }
    .map_err(duplicate)?;
    Ok(Redirect::to(&format!("/ajustes/listas/{path}")))
}

pub async fn members(State(shared): State<Shared>, Path(id): Path<i64>) -> Page {
    let db = shared.db();
    let Some((_, name)) = pairs(&db, "select id, name from groups where id = ?", [id])?.pop() else { return not_found() };
    let current = erp_attendance::members(&db, id)?;
    let people = active_people(&db)?;
    page(&db, "/asistencia", &name, html! {
        (heading("/ajustes/listas/grupos", &format!("Quiénes van a {name}")))
        @if people.is_empty() { p.empty { "Primero agrega personas." } }
        @else {
            form method="post" {
                div.roll { @for (person, name) in &people {
                    label.roll__person { input type="checkbox" name=(format!("m_{person}")) checked[current.contains(person)]; span { (name) } }
                } }
                (submit("Guardar"))
            }
        }
    })
}

pub async fn save_members(State(shared): State<Shared>, Path(id): Path<i64>, form: Form) -> Done {
    let mut db = shared.db();
    ops::set_members(&mut db, id, &Fields(form.0).checked("m_"))?;
    Ok(Redirect::to("/asistencia"))
}
