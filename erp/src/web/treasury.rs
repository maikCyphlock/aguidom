use super::*;
use erp_treasury::{Entry, Kind, Transfer};
use axum::extract::{Path, State};
use chrono::{Days, Months};
use rusqlite::{OptionalExtension, params};

const SELECT: &str = "select m.id, m.day, m.kind, m.amount, m.base_amount, m.note, m.voided_at is not null, m.rate,
    m.to_amount, a.name, a.currency, t.name, t.currency, c.name, p.name, p.id
  from movements m join accounts a on a.id = m.account_id left join accounts t on t.id = m.to_account_id
  left join categories c on c.id = m.category_id left join people p on p.id = m.person_id";

pub struct Movement {
    id: i64,
    day: NaiveDate,
    kind: String,
    amount: i64,
    base: i64,
    note: String,
    voided: bool,
    rate: Option<i64>,
    to_amount: Option<i64>,
    account: String,
    currency: String,
    to_account: Option<String>,
    to_currency: Option<String>,
    category: Option<String>,
    person: Option<String>,
    person_id: Option<i64>,
}

fn read(r: &rusqlite::Row) -> rusqlite::Result<Movement> {
    Ok(Movement {
        id: r.get(0)?, day: r.get(1)?, kind: r.get(2)?, amount: r.get(3)?, base: r.get(4)?, note: r.get(5)?,
        voided: r.get(6)?, rate: r.get(7)?, to_amount: r.get(8)?, account: r.get(9)?, currency: r.get(10)?,
        to_account: r.get(11)?, to_currency: r.get(12)?, category: r.get(13)?, person: r.get(14)?, person_id: r.get(15)?,
    })
}

impl Movement {
    fn title(&self) -> String {
        match (&self.category, &self.to_account) {
            (Some(c), _) => c.clone(),
            (None, Some(to)) => format!("{} → {to}", self.account),
            _ => format!("Conteo de {}", self.account),
        }
    }
    fn signed(&self, symbols: &Symbols) -> String {
        let sign = match self.kind.as_str() { "in" => "+", "out" => "−", _ => "" };
        format!("{sign}{}", symbols.write(self.amount, &self.currency))
    }
    fn tone(&self) -> &'static str {
        match (self.voided, self.kind.as_str()) { (true, _) => "amount amount--void", (_, "in") => "amount amount--in", _ => "amount" }
    }
}

fn rows(list: &[Movement], symbols: &Symbols, today: NaiveDate) -> Markup {
    html! {
        div.list {
            @for m in list {
                @let detail = [Some(day_text(m.day, today)), m.person.clone(), (!m.note.is_empty()).then(|| m.note.clone())]
                    .into_iter().flatten().collect::<Vec<_>>().join(" · ");
                (row(&format!("/dinero/{}", m.id), &m.title(), &detail, html! { span class=(m.tone()) { (m.signed(symbols)) } }))
            }
        }
    }
}

pub fn of_person(db: &Connection, person: i64) -> Result<Markup> {
    let list: Vec<Movement> = db
        .prepare(&format!("{SELECT} where m.person_id = ? order by m.day desc, m.id desc limit 20"))?
        .query_map([person], read)?
        .collect::<rusqlite::Result<_>>()?;
    Ok(html! { @if !list.is_empty() { h2 { "Dinero" } (rows(&list, &Symbols::load(db)?, ops::today(db)?)) } })
}

pub async fn list(State(shared): State<Shared>, query: Query) -> Page {
    let db = shared.db();
    let q = Fields(query.0);
    let symbols = Symbols::load(&db)?;
    let today = ops::today(&db)?;
    let current = today.with_day(1).unwrap();
    let start = format!("{}-01", q.text("mes")).parse::<NaiveDate>().ok()
        .filter(|d| (2000..=2100).contains(&d.year()) && *d <= current)
        .unwrap_or(current);
    let end = start + Months::new(1) - Days::new(1);
    let (income, expense) = erp_treasury::totals(&db, start, end)?;
    let list: Vec<Movement> = db
        .prepare(&format!("{SELECT} where m.day between ? and ? order by m.day desc, m.id desc"))?
        .query_map([start, end], read)?
        .collect::<rusqlite::Result<_>>()?;
    let by_category: Vec<(String, i64)> = db
        .prepare(
            "select c.name, sum(m.base_amount) from movements m join categories c on c.id = m.category_id
             where m.kind = 'out' and m.voided_at is null and m.day between ? and ? group by c.id order by 2 desc",
        )?
        .query_map([start, end], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<rusqlite::Result<_>>()?;
    let month = |d: NaiveDate| format!("/dinero?mes={}", d.format("%Y-%m"));

    page(&db, "/dinero", "Dinero", html! {
        div.month {
            a href=(month(start - Months::new(1))) aria-label="Mes anterior" { (icon("back")) }
            h1 { (MONTHS[start.month0() as usize]) " " (start.year()) }
            @if start < current { a href=(month(start + Months::new(1))) aria-label="Mes siguiente" { (icon("next")) } } @else { span {} }
        }
        section.widget.widget--three {
            div { span.widget__label { "Entró" } b.is-in { (symbols.base(income)) } }
            div { span.widget__label { "Salió" } b.is-out { (symbols.base(expense)) } }
            div { span.widget__label { "Quedó" } b { (symbols.base(income - expense)) } }
        }
        div.actions.actions--three {
            a.action.action--in href="/dinero/nuevo/entro" { (icon("in")) "Entró" }
            a.action.action--out href="/dinero/nuevo/salio" { (icon("out")) "Salió" }
            a.action href="/dinero/pasar" { (icon("swap")) "Pasar" }
        }
        @if let Some((_, largest)) = by_category.first() {
            h2 { "En qué se fue" }
            div.card.bars.bars--light {
                @for (name, amount) in &by_category {
                    span { (name) } meter.bar.bar--out min="0" max=(largest) value=(amount) {} b { (symbols.base(*amount)) }
                }
            }
        }
        @if list.is_empty() { p.empty { "Nada anotado este mes." } }
        @else {
            h2 { "Movimientos" }
            (rows(&list, &symbols, today))
            a.button href=(format!("/dinero/exportar.csv?mes={}", start.format("%Y-%m"))) { "Descargar para Excel" }
        }
    })
}

fn kind_of(path: &str) -> Result<Kind> {
    match path {
        "entro" => Ok(Kind::In),
        "salio" => Ok(Kind::Out),
        _ => not_found(),
    }
}

/// Cuentas con su moneda, para que se sepa en qué se escribe el monto.
pub fn account_options(db: &Connection, symbols: &Symbols) -> Result<Vec<(i64, String)>> {
    Ok(erp_treasury::accounts(db)?.into_iter().map(|a| (a.id, format!("{} {}", a.name, symbols.of(&a.currency)))).collect())
}

pub async fn new(State(shared): State<Shared>, Path(kind): Path<String>, query: Query) -> Page {
    let db = shared.db();
    let kind = kind_of(&kind)?;
    let accounts = account_options(&db, &Symbols::load(&db)?)?;
    let today = ops::today(&db)?;
    let title = if kind == Kind::In { "Entró dinero" } else { "Salió dinero" };
    page(&db, "/dinero", title, html! {
        (heading("/dinero", title))
        form method="post" {
            (form_token())
            (money_field("amount", "¿Cuánto?", "", true))
            (choices("account", if kind == Kind::In { "¿A dónde llegó?" } else { "¿De dónde salió?" }, &accounts, accounts.first().map(|a| a.0)))
            (choices("category", "¿De qué fue?", &categories(&db, kind)?, None))
            details.more {
                summary { "Agregar detalles" }
                (person_select(&active_people(&db)?, "¿De quién?", Fields(query.0).number("persona"), false))
                (day_field(today, today))
                (field("note", "Nota", ""))
            }
            (submit("Guardar"))
        }
    })
}

pub async fn create(State(shared): State<Shared>, Path(kind): Path<String>, form: Form) -> Done {
    let f = Fields(form.0);
    let mut db = shared.db();
    let entry = Entry {
        day: f.day(&db)?,
        kind: kind_of(&kind)?,
        account: f.need("account", "Elige la cuenta.")?,
        amount: f.money("amount")?.unwrap_or(0),
        category: f.need("category", "Elige de qué fue.")?,
        person: f.number("person"),
        note: f.text("note"),
    };
    let today = ops::today(&db)?;
    ops::record(&mut db, f.text("token"), today, &entry)?;
    Ok(Redirect::to("/dinero"))
}

pub async fn transfer_form(State(shared): State<Shared>) -> Page {
    let db = shared.db();
    let accounts = account_options(&db, &Symbols::load(&db)?)?;
    let today = ops::today(&db)?;
    page(&db, "/dinero", "Pasar dinero", html! {
        (heading("/dinero", "Pasar dinero"))
        form method="post" {
            (form_token())
            (money_field("amount", "¿Cuánto sale?", "", true))
            (choices("from", "Desde", &accounts, accounts.first().map(|a| a.0)))
            (choices("to", "Hacia", &accounts, accounts.get(1).map(|a| a.0)))
            details.more {
                summary { "Agregar detalles" }
                (money_field("received", "¿Cuánto llegó? (vacío: a la tasa del día)", "", false))
                (day_field(today, today))
            }
            (submit("Pasar"))
        }
    })
}

pub async fn transfer(State(shared): State<Shared>, form: Form) -> Done {
    let f = Fields(form.0);
    let mut db = shared.db();
    let day = f.day(&db)?;
    let (from, to) = (f.need("from", "Elige de dónde sale.")?, f.need("to", "Elige a dónde va.")?);
    let transfer = Transfer { day, from, to, amount: f.money("amount")?.unwrap_or(0), received: f.money("received")? };
    let today = ops::today(&db)?;
    ops::transfer(&mut db, f.text("token"), today, &transfer)?;
    Ok(Redirect::to("/dinero"))
}

pub async fn show(State(shared): State<Shared>, Path(id): Path<i64>) -> Page {
    let db = shared.db();
    let Some(m) = db.query_row(&format!("{SELECT} where m.id = ?"), [id], read).optional()? else { return not_found() };
    let symbols = Symbols::load(&db)?;
    let today = ops::today(&db)?;
    page(&db, "/dinero", "Movimiento", html! {
        (heading("/dinero", &m.title()))
        div.card {
            p.total class=(m.tone()) { (m.signed(&symbols)) }
            dl.facts {
                dt { "Día" } dd { (day_text(m.day, today)) }
                dt { "Cuenta" } dd { (m.account) }
                @if let (Some(name), Some(amount), Some(currency)) = (&m.to_account, m.to_amount, &m.to_currency) {
                    dt { "Llegó a" } dd { (name) ": " (symbols.write(amount, currency)) }
                }
                @if let Some(rate) = m.rate {
                    @if m.currency == "alt" { dt { "Equivale a" } dd { (symbols.base(m.base)) } }
                    dt { "Tasa" } dd { (symbols.alt) " " (money::format_decimal(rate, 4)) }
                }
                @if let (Some(name), Some(person)) = (&m.person, m.person_id) { dt { "Persona" } dd { a href=(format!("/personas/{person}")) { (name) } } }
                @if !m.note.is_empty() { dt { "Nota" } dd { (m.note) } }
            }
        }
        @if m.voided { p.empty { "Anulado: no cuenta en los totales." } }
        @else if m.kind == "count" { p.empty { "¿Mal contado? Cuenta otra vez en Ajustes, Cuentas." } }
        @else {
            details.more {
                summary { "¿Fue un error?" }
                form method="post" action=(format!("/dinero/{id}/anular")) { button.button.button--danger { "Anular" } }
            }
        }
    })
}

pub async fn void(State(shared): State<Shared>, Path(id): Path<i64>) -> Done {
    let mut db = shared.db();
    let operation = ops::operation_of_movement(&db, id)?;
    ops::void(&mut db, operation)?;
    Ok(Redirect::to(&format!("/dinero/{id}")))
}

/// Un texto que empieza como fórmula se escapa para que Excel no la ejecute.
fn csv(text: &str) -> String {
    let guard = if text.starts_with(['=', '+', '-', '@', '\t', '\r']) { "'" } else { "" };
    format!("\"{guard}{}\"", text.replace('"', "\"\""))
}

pub async fn export(State(shared): State<Shared>, query: Query) -> Reply<Response> {
    let db = shared.db();
    let q = Fields(query.0);
    let Ok(start) = format!("{}-01", q.text("mes")).parse::<NaiveDate>() else { return not_found() };
    if !(2000..=2100).contains(&start.year()) {
        return not_found();
    }
    let symbols = Symbols::load(&db)?;
    let mut out = String::from("\u{feff}Día;Tipo;De qué;Cuenta;Moneda;Monto;Tasa;Monto en moneda principal;Persona;Nota\r\n");
    let mut q = db.prepare(&format!("{SELECT} where m.voided_at is null and m.day between ? and ? order by m.day, m.id"))?;
    let plain = |v: i64, d| money::format_decimal(v, d).replace('.', "");
    for m in q.query_map(params![start, start + Months::new(1) - Days::new(1)], read)? {
        let m = m?;
        let kind = match m.kind.as_str() { "in" => "Entró", "out" => "Salió", "count" => "Contó", _ => "Pasó" };
        let cells = [
            m.day.to_string(), kind.into(), csv(&m.title()), csv(&m.account), csv(symbols.of(&m.currency)), plain(m.amount, 2),
            m.rate.map(|r| plain(r, 4)).unwrap_or_default(), plain(m.base, 2), csv(m.person.as_deref().unwrap_or("")), csv(&m.note),
        ];
        out.push_str(&(cells.join(";") + "\r\n"));
    }
    let name = format!("attachment; filename=\"dinero-{}.csv\"", start.format("%Y-%m"));
    Ok(([(header::CONTENT_TYPE, "text/csv; charset=utf-8".to_string()), (header::CONTENT_DISPOSITION, name)], out).into_response())
}
