//! Servidor web: rutas, acceso y piezas comunes de las pantallas.

mod home;
mod people;
mod roll;
mod session;
mod settings;
mod stock;
mod treasury;

use crate::{db, ops};
use erp_kernel::{Error, Result, money};
use erp_treasury::Kind;
use axum::extract::DefaultBodyLimit;
use axum::http::{HeaderValue, StatusCode, header};
use axum::response::{Html, IntoResponse, Redirect, Response};
use axum::routing::{get, post};
use axum::{Router, middleware};
use chrono::{Datelike, NaiveDate};
use maud::{DOCTYPE, Markup, html};
use rusqlite::{Connection, Params};
use std::collections::HashMap;
use std::str::FromStr;
use std::sync::{Arc, Mutex, MutexGuard};

#[derive(Clone)]
pub struct Shared {
    db: Arc<Mutex<Connection>>,
    login: Arc<Mutex<session::Attempts>>,
}
impl Shared {
    pub fn new(db: Connection) -> Self {
        Self { db: Arc::new(Mutex::new(db)), login: Default::default() }
    }
    /// Un pánico a media operación deshace su transacción, así que la conexión sigue sirviendo.
    pub fn db(&self) -> MutexGuard<'_, Connection> {
        self.db.lock().unwrap_or_else(|e| e.into_inner())
    }
}

pub fn router(shared: Shared) -> Router {
    Router::new()
        .route("/", get(home::show))
        .route("/dinero", get(treasury::list))
        .route("/dinero/nuevo/{kind}", get(treasury::new).post(treasury::create))
        .route("/dinero/pasar", get(treasury::transfer_form).post(treasury::transfer))
        .route("/dinero/exportar.csv", get(treasury::export))
        .route("/dinero/{id}", get(treasury::show))
        .route("/dinero/{id}/anular", post(treasury::void))
        .route("/inventario", get(stock::list))
        .route("/inventario/nuevo", get(stock::new).post(stock::create))
        .route("/inventario/{id}", get(stock::show).post(stock::update))
        .route("/inventario/{id}/editar", get(stock::edit))
        .route("/inventario/{id}/contar", get(stock::count_form).post(stock::count))
        .route("/inventario/{id}/prestar", get(stock::lend_form).post(stock::lend))
        .route("/inventario/{id}/devolver", post(stock::give_back))
        .route("/inventario/{id}/mover/{kind}", get(stock::move_form).post(stock::move_stock))
        .route("/inventario/{id}/{kind}", get(stock::trade_form).post(stock::trade))
        .route("/personas", get(people::list))
        .route("/personas/nueva", get(people::new).post(people::create))
        .route("/personas/{id}", get(people::show).post(people::update))
        .route("/personas/{id}/editar", get(people::edit))
        .route("/asistencia", get(roll::list))
        .route("/asistencia/{group}", get(roll::show).post(roll::save))
        .route("/ajustes", get(settings::menu))
        .route("/ajustes/negocio", get(settings::business).post(settings::save_business))
        .route("/ajustes/tasa", get(settings::rate).post(settings::save_rate))
        .route("/ajustes/clave", get(settings::password).post(settings::save_password))
        .route("/ajustes/copia", get(settings::backup))
        .route("/ajustes/cuentas", get(settings::accounts).post(settings::save_account))
        .route("/ajustes/grupos/{id}", get(settings::members).post(settings::save_members))
        .route("/ajustes/listas/{list}", get(settings::list).post(settings::save_list))
        .route("/salir", post(session::logout))
        .route_layer(middleware::from_fn_with_state(shared.clone(), session::guard))
        .route("/entrar", get(session::login_form).post(session::login))
        .route("/empezar", get(session::setup_form).post(session::setup))
        .route("/app.css", get(|| asset("text/css", include_bytes!("../../assets/app.css"))))
        .route("/app.js", get(|| asset("text/javascript", include_bytes!("../../assets/app.js"))))
        .route("/archivo.woff2", get(|| asset("font/woff2", include_bytes!("../../assets/archivo.woff2"))))
        .layer(middleware::from_fn(session::protect))
        .layer(DefaultBodyLimit::max(256 * 1024))
        .with_state(shared)
}

async fn asset(kind: &'static str, body: &'static [u8]) -> Response {
    ([(header::CONTENT_TYPE, HeaderValue::from_static(kind))], body).into_response()
}

/// El error de una pantalla, ya convertido en página.
pub struct Failure(Error);
impl From<Error> for Failure {
    fn from(e: Error) -> Self {
        Failure(e)
    }
}
impl From<rusqlite::Error> for Failure {
    fn from(e: rusqlite::Error) -> Self {
        Failure(e.into())
    }
}

impl IntoResponse for Failure {
    fn into_response(self) -> Response {
        let (status, message) = match self.0 {
            Error::User(message) => (StatusCode::UNPROCESSABLE_ENTITY, message),
            Error::Db(e) => {
                eprintln!("Error de la base: {e}");
                (StatusCode::INTERNAL_SERVER_ERROR, "Algo falló y no se guardó nada. Inténtalo otra vez.".into())
            }
        };
        let body = bare("Un momento", html! {
            section.notice {
                span.notice__mark aria-hidden="true" { "!" }
                h1 { (message) }
                button.button.button--main type="button" data-back { "Volver" }
                a.button href="/" { "Ir al inicio" }
            }
        });
        (status, body).into_response()
    }
}

type Reply<T> = std::result::Result<T, Failure>;
type Page = Reply<Html<String>>;
type Done = Reply<Redirect>;

fn fail<T, E: From<Error>>(message: impl Into<String>) -> std::result::Result<T, E> {
    Err(Error::User(message.into()).into())
}

fn not_found<T, E: From<Error>>() -> std::result::Result<T, E> {
    fail("Eso ya no existe.")
}

/// Un nombre repetido es un error de la persona, no del sistema.
fn duplicate(e: rusqlite::Error) -> Error {
    match e.sqlite_error_code() {
        Some(rusqlite::ErrorCode::ConstraintViolation) => Error::User("Ya hay uno con ese nombre.".into()),
        _ => Error::Db(e),
    }
}

// Formularios ------------------------------------------------------------------

/// Lo que llegó de un formulario o de la dirección.
struct Fields(HashMap<String, String>);
type Form = axum::extract::Form<HashMap<String, String>>;
type Query = axum::extract::Query<HashMap<String, String>>;

impl Fields {
    fn text(&self, name: &str) -> &str {
        self.0.get(name).map_or("", |v| v.trim())
    }
    fn on(&self, name: &str) -> bool {
        self.0.contains_key(name)
    }
    fn number<T: FromStr>(&self, name: &str) -> Option<T> {
        self.text(name).parse().ok()
    }
    fn need(&self, name: &str, message: &str) -> Result<i64> {
        self.number(name).map_or_else(|| fail(message), Ok)
    }
    fn required(&self, name: &str, message: &str) -> Result<&str> {
        match self.text(name) {
            "" => fail(message),
            text => Ok(text),
        }
    }
    /// Vacío es `None`; mal escrito es un error, nunca un cero silencioso.
    fn money(&self, name: &str) -> Result<Option<i64>> {
        match self.text(name) {
            "" => Ok(None),
            text => match money::parse_decimal(text, 2) {
                Some(v) if v < 100_000_000_000_000 => Ok(Some(v)),
                _ => fail(format!("No entendí el monto «{text}». Escríbelo así: 1.500,50")),
            },
        }
    }
    fn day(&self, db: &Connection) -> Result<NaiveDate> {
        match self.text("day") {
            "" => ops::today(db),
            text => text.parse().or_else(|_| fail("Esa fecha no es válida.")),
        }
    }
    /// Los números de los campos marcados que empiezan por `prefix`.
    fn checked(&self, prefix: &str) -> Vec<i64> {
        self.0.keys().filter_map(|k| k.strip_prefix(prefix)?.parse().ok()).collect()
    }
}

fn token() -> String {
    session::random_hex()
}

// Consultas cortas -------------------------------------------------------------

/// (id, nombre) para listas y opciones.
fn pairs(db: &Connection, sql: &str, params: impl Params) -> Result<Vec<(i64, String)>> {
    let mut q = db.prepare(sql)?;
    let rows = q.query_map(params, |r| Ok((r.get(0)?, r.get(1)?)))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

fn active_people(db: &Connection) -> Result<Vec<(i64, String)>> {
    pairs(db, "select id, name from people where active order by name collate nocase", [])
}

fn categories(db: &Connection, kind: Kind) -> Result<Vec<(i64, String)>> {
    pairs(db, "select id, name from categories where active and kind = ? order by id", [kind.key()])
}

// Textos -----------------------------------------------------------------------

struct Symbols {
    base: String,
    alt: String,
}
impl Symbols {
    fn load(db: &Connection) -> Result<Self> {
        Ok(Self { base: db::setting(db, "base_symbol")?, alt: db::setting(db, "alt_symbol")? })
    }
    fn of(&self, currency: &str) -> &str {
        if currency == "alt" { &self.alt } else { &self.base }
    }
    fn write(&self, amount: i64, currency: &str) -> String {
        let symbol = self.of(currency);
        let space = if symbol.chars().count() > 1 { "\u{a0}" } else { "" };
        let sign = if amount < 0 { "−" } else { "" };
        format!("{sign}{symbol}{space}{}", money::format_decimal(amount.saturating_abs(), 2))
    }
    fn base(&self, amount: i64) -> String {
        self.write(amount, "base")
    }
}

const MONTHS: [&str; 12] = [
    "enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre",
    "diciembre",
];

fn day_text(day: NaiveDate, today: NaiveDate) -> String {
    match (today - day).num_days() {
        0 => "Hoy".into(),
        1 => "Ayer".into(),
        _ => {
            let month = &MONTHS[day.month0() as usize][..3];
            if day.year() == today.year() {
                format!("{} {month}", day.day())
            } else {
                format!("{} {month} {}", day.day(), day.year())
            }
        }
    }
}

// Piezas -----------------------------------------------------------------------

fn icon(name: &str) -> Markup {
    let path = match name {
        "home" => "M3 11 12 4l9 7M5.5 9.5V20h13V9.5",
        "money" => "M3 7h18v11H3zM12 10v5M7 7V5h10v2",
        "box" => "M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8",
        "people" => "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM2.5 20c0-4 3-6 6.500-6s6.500 2 6.500 6M16 4.500a3.500 3.500 0 0 1 0 6.500M18 14.500c2 .8 3.500 2.500 3.500 5.500",
        "check" => "M5 12.500 10 17.500 19.500 7",
        "next" => "M9 5l7 7-7 7",
        "gear" => "M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4",
        "in" => "M12 4v15M6 13l6 6 6-6",
        "out" => "M12 20V5M6 11l6-6 6 6",
        "swap" => "M4 8h15M15 4l4 4-4 4M20 16H5M9 12l-4 4 4 4",
        "plus" => "M12 5v14M5 12h14",
        "cart" => "M3 4h3l2 11h10l2-8H7M9 20h.01M17 20h.01",
        "hand" => "M4 12h12M12 7l5 5-5 5M20 5v14",
        "chat" => "M4 5h16v11H9l-5 4z",
        "edit" => "M4 20h4L19 9l-4-4L4 16z",
        "back" => "M15 5l-7 7 7 7",
        _ => "",
    };
    html! { svg.icon viewBox="0 0 24 24" aria-hidden="true" { path d=(path) {} } }
}

fn bare(title: &str, body: Markup) -> Html<String> {
    let page = html! {
        (DOCTYPE)
        html lang="es" {
            head {
                meta charset="utf-8";
                meta name="viewport" content="width=device-width, initial-scale=1";
                title { (title) }
                link rel="stylesheet" href="/app.css";
                link rel="icon" href="data:,";
                script src="/app.js" defer {}
            }
            body { (body) }
        }
    };
    Html(page.into_string())
}

/// Pantalla completa con el menú. `section`: la parte del menú que queda marcada.
fn page(db: &Connection, section: &str, title: &str, body: Markup) -> Page {
    let people = db::setting(db, "people_label")?;
    let links = [
        ("/", "home", "Inicio", true),
        ("/dinero", "money", "Dinero", ops::is_on(db, "money")?),
        ("/inventario", "box", "Inventario", ops::is_on(db, "stock")?),
        ("/personas", "people", people.as_str(), true),
        ("/asistencia", "check", "Asistencia", ops::is_on(db, "attendance")?),
    ];
    Ok(bare(title, html! {
        header.top {
            a.top__name href="/" { (db::setting(db, "business")?) }
            a.top__gear href="/ajustes" aria-label="Ajustes" { (icon("gear")) }
        }
        nav.nav aria-label="Secciones" {
            @for (href, glyph, label, _) in links.iter().filter(|l| l.3) {
                a.nav__link href=(href) aria-current=[(section == *href).then_some("page")] { (icon(glyph)) span { (label) } }
            }
        }
        main { (body) }
    }))
}

/// Encabezado de una pantalla interior, con la flecha para volver.
fn heading(back: &str, title: &str) -> Markup {
    html! {
        div.heading {
            a.heading__back href=(back) aria-label="Volver" { (icon("back")) }
            h1 { (title) }
        }
    }
}

fn row(href: &str, title: &str, detail: &str, end: Markup) -> Markup {
    html! {
        a.row href=(href) {
            span.row__text { strong { (title) } @if !detail.is_empty() { small { (detail) } } }
            span.row__end { (end) }
        }
    }
}

fn field(name: &str, label: &str, value: &str) -> Markup {
    html! { label.field { span { (label) } input name=(name) value=(value) autocomplete="off" maxlength="200"; } }
}

fn number_field(name: &str, label: &str, value: &str) -> Markup {
    html! { label.field { span { (label) } input name=(name) value=(value) inputmode="numeric" autocomplete="off" maxlength="9"; } }
}

fn money_field(name: &str, label: &str, value: &str, required: bool) -> Markup {
    html! {
        label.field.field--big {
            span { (label) }
            input name=(name) value=(value) inputmode="decimal" autocomplete="off" placeholder="0" maxlength="24" required[required];
        }
    }
}

fn quantity_field(label: &str, max: Option<i64>) -> Markup {
    html! {
        div.field {
            span id="quantity-label" { (label) }
            div.stepper {
                button type="button" data-step="-1" aria-label="Uno menos" { "−" }
                input name="quantity" value="1" type="number" min="1" max=[max] inputmode="numeric" aria-labelledby="quantity-label" required;
                button type="button" data-step="1" aria-label="Uno más" { "+" }
            }
        }
    }
}

/// Opciones grandes para tocar, en vez de una lista desplegable.
fn choices(name: &str, label: &str, options: &[(i64, String)], selected: Option<i64>) -> Markup {
    html! {
        fieldset.choices {
            legend { (label) }
            @for (id, text) in options {
                label.choice { input type="radio" name=(name) value=(id) checked[selected == Some(*id)] required; span { (text) } }
            }
        }
    }
}

fn person_select(people: &[(i64, String)], label: &str, selected: Option<i64>, required: bool) -> Markup {
    html! {
        label.field {
            span { (label) }
            select name="person" required[required] {
                option value="" { @if required { "Elige" } @else { "Nadie en particular" } }
                @for (id, name) in people { option value=(id) selected[selected == Some(*id)] { (name) } }
            }
        }
    }
}

fn day_field(value: NaiveDate, max: NaiveDate) -> Markup {
    html! { label.field { span { "¿Qué día?" } input type="date" name="day" value=(value) max=(max) required; } }
}

fn switch(name: &str, label: &str, on: bool) -> Markup {
    html! { label.switch { span { (label) } input type="checkbox" name=(name) checked[on]; } }
}

fn submit(label: &str) -> Markup {
    html! { button.button.button--main type="submit" { (label) } }
}

fn form_token() -> Markup {
    html! { input type="hidden" name="token" value=(token()); }
}
