use super::*;
use crate::ops::Trade;
use axum::extract::{Path, State};
use rusqlite::{OptionalExtension, params};

pub struct Loan {
    pub item: i64,
    pub item_name: String,
    pub person: i64,
    pub person_name: String,
    pub quantity: i64,
}

/// Lo que sigue prestado, de todos o de una persona.
pub fn loans(db: &Connection, person: Option<i64>) -> Result<Vec<Loan>> {
    let mut q = db.prepare(
        "select i.id, i.name, p.id, p.name, l.quantity from loans l
         join items i on i.id = l.item_id join people p on p.id = l.person_id
         where ?1 is null or p.id = ?1 order by l.since",
    )?;
    let rows = q.query_map([person], |r| {
        Ok(Loan { item: r.get(0)?, item_name: r.get(1)?, person: r.get(2)?, person_name: r.get(3)?, quantity: r.get(4)? })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

pub fn low(db: &Connection) -> Result<Vec<(i64, String, i64)>> {
    let mut q = db.prepare(
        "select i.id, i.name, s.quantity from items i join stock s on s.item_id = i.id
         where i.active and s.quantity < i.min_stock order by s.quantity",
    )?;
    let rows = q.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

struct Item {
    id: i64,
    name: String,
    price: i64,
    min_stock: i64,
    have: i64,
    active: bool,
}

fn read(r: &rusqlite::Row) -> rusqlite::Result<Item> {
    Ok(Item { id: r.get(0)?, name: r.get(1)?, price: r.get(2)?, min_stock: r.get(3)?, have: r.get(4)?, active: r.get(5)? })
}

const SELECT: &str = "select i.id, i.name, coalesce(p.price, 0), i.min_stock, s.quantity, i.active
    from items i join stock s on s.item_id = i.id left join item_prices p on p.item_id = i.id";

fn find(db: &Connection, id: i64) -> Result<Item> {
    match db.query_row(&format!("{SELECT} where i.id = ?"), [id], read).optional()? {
        Some(item) => Ok(item),
        None => not_found(),
    }
}

pub async fn list(State(shared): State<Shared>) -> Page {
    let db = shared.db();
    let symbols = Symbols::load(&db)?;
    let items: Vec<Item> = db.prepare(&format!("{SELECT} order by i.active desc, i.name collate nocase"))?
        .query_map([], read)?.collect::<rusqlite::Result<_>>()?;
    page(&db, "/inventario", "Inventario", html! {
        div.title { h1 { "Inventario" } a.button.button--main href="/inventario/nuevo" { (icon("plus")) "Agregar" } }
        @if items.is_empty() { p.empty { "Agrega lo primero que vendas o prestes." } }
        div.list {
            @for i in &items {
                @if !i.active { (row(&format!("/inventario/{}/editar", i.id), &i.name, "Archivado", icon("edit"))) }
                @else {
                @let price = if i.price > 0 { symbols.base(i.price) } else { String::new() };
                (row(&format!("/inventario/{}", i.id), &i.name, &price, html! {
                    span.count.count--low[i.have < i.min_stock] { (i.have) }
                }))
                }
            }
        }
    })
}

pub async fn show(State(shared): State<Shared>, Path(id): Path<i64>) -> Page {
    let db = shared.db();
    let item = find(&db, id)?;
    let symbols = Symbols::load(&db)?;
    let today = ops::today(&db)?;
    let has_money = ops::is_on(&db, "money")?;
    let lent: Vec<Loan> = loans(&db, None)?.into_iter().filter(|l| l.item == id).collect();
    let history: Vec<(NaiveDate, String, i64, Option<String>, bool)> = db
        .prepare(
            "select s.day, s.kind, s.quantity, p.name, s.voided_at is not null from stock_moves s
             left join people p on p.id = s.person_id where s.item_id = ? order by s.id desc limit 15",
        )?
        .query_map([id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)))?
        .collect::<rusqlite::Result<_>>()?;
    page(&db, "/inventario", &item.name, html! {
        (heading("/inventario", &item.name))
        section.widget.widget--three {
            div { span.widget__label { "Hay" } b.is-out[item.have < item.min_stock] { (item.have) } }
            div { span.widget__label { "Prestados" } b { (lent.iter().map(|l| l.quantity).sum::<i64>()) } }
            div { span.widget__label { "Precio" } b { @if item.price > 0 { (symbols.base(item.price)) } @else { "—" } } }
        }
        div.actions {
            @if has_money { a.action.action--in href=(format!("/inventario/{id}/vender")) { (icon("cart")) "Vender" } }
            @else { a.action href=(format!("/inventario/{id}/mover/sacar")) { (icon("out")) "Sacar" } }
            a.action href=(format!("/inventario/{id}/prestar")) { (icon("hand")) "Prestar" }
            @if has_money { a.action href=(format!("/inventario/{id}/comprar")) { (icon("plus")) "Comprar" } }
            @else { a.action href=(format!("/inventario/{id}/mover/meter")) { (icon("in")) "Meter" } }
            a.action href=(format!("/inventario/{id}/contar")) { (icon("check")) "Contar" }
        }
        @if !lent.is_empty() {
            h2 { "Lo tienen" }
            div.list { @for l in &lent { (loan_row(l, &l.person_name, &format!("/inventario/{id}"))) } }
        }
        @if !history.is_empty() {
            h2 { "Historial" }
            div.list {
                @for (day, kind, quantity, person, voided) in &history {
                    @let label = match kind.as_str() { "in" => "Entró", "out" => "Salió", "lend" => "Préstamo", "return" => "Devolución", _ => "Conteo" };
                    div.row {
                        span.row__text { strong { (label) } small { (day_text(*day, today)) @if let Some(p) = person { " · " (p) } } }
                        span.amount.amount--void[*voided] { @match kind.as_str() { "in" | "return" => "+", "count" => "= ", _ => "−" } (quantity) }
                    }
                }
            }
        }
        a.button href=(format!("/inventario/{id}/editar")) { (icon("edit")) "Editar" }
    })
}

/// Un préstamo con su botón para devolverlo. `back`: a dónde volver.
pub fn loan_row(l: &Loan, title: &str, back: &str) -> Markup {
    html! {
        form.row method="post" action=(format!("/inventario/{}/devolver", l.item)) {
            (form_token())
            input type="hidden" name="person" value=(l.person);
            input type="hidden" name="back" value=(back);
            span.row__text { strong { (title) } }
            input.row__number type="number" name="quantity" value=(l.quantity) min="1" max=(l.quantity) aria-label="Cuántos devuelve";
            button.button { "Devolvió" }
        }
    }
}

fn item_form(item: Option<&Item>) -> Markup {
    let price = item.filter(|i| i.price > 0).map(|i| money::format_decimal(i.price, 2)).unwrap_or_default();
    html! {
        (field("name", "¿Qué es?", item.map_or("", |i| &i.name)))
        (money_field("price", "Precio de venta (vacío si no se vende)", &price, false))
        (number_field("min_stock", "Avisar cuando queden menos de", &item.map_or(0, |i| i.min_stock).to_string()))
    }
}

fn set_price(db: &Connection, item: i64, price: i64) -> Result<()> {
    db.execute("delete from item_prices where item_id = ?", [item])?;
    if price > 0 {
        db.execute("insert into item_prices values (?, ?)", [item, price])?;
    }
    Ok(())
}

pub async fn new(State(shared): State<Shared>) -> Page {
    let db = shared.db();
    page(&db, "/inventario", "Agregar", html! {
        (heading("/inventario", "Agregar"))
        form method="post" { (form_token()) (item_form(None)) (number_field("have", "¿Cuántos hay ahora?", "0")) (submit("Guardar")) }
    })
}

pub async fn create(State(shared): State<Shared>, form: Form) -> Done {
    let f = Fields(form.0);
    let mut db = shared.db();
    let (name, price) = (f.required("name", "Escribe qué es.")?, f.money("price")?.unwrap_or(0));
    let min: u32 = f.number("min_stock").unwrap_or(0);
    let have = f.need("have", "Escribe cuántos hay, sin decimales.")?;
    if !(0..=1_000_000).contains(&have) {
        return fail("Escribe cuántos hay, sin decimales.");
    }
    db.execute("insert into items (name, min_stock) values (?, ?)", params![name, min]).map_err(duplicate)?;
    let id = db.last_insert_rowid();
    set_price(&db, id, price)?;
    let today = ops::today(&db)?;
    ops::count_stock(&mut db, f.text("token"), today, id, have)?;
    Ok(Redirect::to(&format!("/inventario/{id}")))
}

pub async fn edit(State(shared): State<Shared>, Path(id): Path<i64>) -> Page {
    let db = shared.db();
    let item = find(&db, id)?;
    page(&db, "/inventario", "Editar", html! {
        (heading(&format!("/inventario/{id}"), "Editar"))
        form method="post" action=(format!("/inventario/{id}")) {
            (item_form(Some(&item)))
            (switch("active", "Se usa", item.active))
            (submit("Guardar"))
        }
    })
}

pub async fn update(State(shared): State<Shared>, Path(id): Path<i64>, form: Form) -> Done {
    let f = Fields(form.0);
    let db = shared.db();
    let min: u32 = f.number("min_stock").unwrap_or(0);
    if !f.on("active") && loans(&db, None)?.iter().any(|l| l.item == id) {
        return fail("Todavía hay prestados. Espera a que los devuelvan.");
    }
    let price = f.money("price")?.unwrap_or(0);
    db.execute(
        "update items set name = ?, min_stock = ?, active = ? where id = ?",
        params![f.required("name", "Escribe qué es.")?, min, f.on("active"), id],
    ).map_err(duplicate)?;
    set_price(&db, id, price)?;
    Ok(Redirect::to("/inventario"))
}

pub async fn count_form(State(shared): State<Shared>, Path(id): Path<i64>) -> Page {
    let db = shared.db();
    let item = find(&db, id)?;
    page(&db, "/inventario", "Contar", html! {
        (heading(&format!("/inventario/{id}"), &format!("Contar {}", item.name)))
        form method="post" { (form_token()) (number_field("have", "¿Cuántos hay de verdad?", &item.have.to_string())) (submit("Guardar")) }
    })
}

pub async fn count(State(shared): State<Shared>, Path(id): Path<i64>, form: Form) -> Done {
    let f = Fields(form.0);
    let mut db = shared.db();
    let today = ops::today(&db)?;
    ops::count_stock(&mut db, f.text("token"), today, id, f.need("have", "Escribe cuántos hay.")?)?;
    Ok(Redirect::to(&format!("/inventario/{id}")))
}

pub async fn lend_form(State(shared): State<Shared>, Path(id): Path<i64>) -> Page {
    let db = shared.db();
    let item = find(&db, id)?;
    page(&db, "/inventario", "Prestar", html! {
        (heading(&format!("/inventario/{id}"), &format!("Prestar {}", item.name)))
        form method="post" {
            (form_token())
            (person_select(&active_people(&db)?, "¿A quién?", None, true))
            (quantity_field("¿Cuántos?", Some(item.have)))
            (submit("Prestar"))
        }
    })
}

pub async fn lend(State(shared): State<Shared>, Path(id): Path<i64>, form: Form) -> Done {
    let f = Fields(form.0);
    let (person, quantity) = (f.need("person", "Elige a quién.")?, f.need("quantity", "Escribe cuántos.")?);
    let mut db = shared.db();
    let today = ops::today(&db)?;
    ops::lend(&mut db, f.text("token"), today, id, person, quantity)?;
    Ok(Redirect::to(&format!("/inventario/{id}")))
}

pub async fn give_back(State(shared): State<Shared>, Path(id): Path<i64>, form: Form) -> Done {
    let f = Fields(form.0);
    let (person, quantity) = (f.need("person", "Elige quién.")?, f.need("quantity", "Escribe cuántos.")?);
    let mut db = shared.db();
    let today = ops::today(&db)?;
    ops::give_back(&mut db, f.text("token"), today, id, person, quantity)?;
    // Solo rutas propias: nunca una dirección de fuera.
    let to_person = f.text("back").starts_with("/personas/");
    Ok(Redirect::to(&if to_person { format!("/personas/{person}") } else { format!("/inventario/{id}") }))
}

/// Con el dinero apagado, el inventario se mueve solo: sin cuentas ni precios.
pub async fn move_form(State(shared): State<Shared>, Path((id, kind)): Path<(i64, String)>) -> Page {
    let db = shared.db();
    let item = find(&db, id)?;
    let (verb, max) = match kind.as_str() {
        "meter" => ("Meter", None),
        "sacar" => ("Sacar", Some(item.have)),
        _ => return not_found(),
    };
    let today = ops::today(&db)?;
    page(&db, "/inventario", verb, html! {
        (heading(&format!("/inventario/{id}"), &format!("{verb} {}", item.name)))
        form method="post" { (form_token()) (quantity_field("¿Cuántos?", max)) (day_field(today, today)) (submit(verb)) }
    })
}

pub async fn move_stock(State(shared): State<Shared>, Path((id, kind)): Path<(i64, String)>, form: Form) -> Done {
    let f = Fields(form.0);
    let mut db = shared.db();
    let (today, day, quantity) = (ops::today(&db)?, f.day(&db)?, f.need("quantity", "Escribe cuántos.")?);
    match kind.as_str() {
        "meter" => ops::receive(&mut db, f.text("token"), today, day, id, quantity)?,
        "sacar" => ops::issue(&mut db, f.text("token"), today, day, id, quantity)?,
        _ => return not_found(),
    }
    Ok(Redirect::to(&format!("/inventario/{id}")))
}

fn kind_of(path: &str) -> Result<Kind> {
    match path {
        "vender" => Ok(Kind::In),
        "comprar" => Ok(Kind::Out),
        _ => not_found(),
    }
}

pub async fn trade_form(State(shared): State<Shared>, Path((id, kind)): Path<(i64, String)>) -> Page {
    let db = shared.db();
    let kind = kind_of(&kind)?;
    let item = find(&db, id)?;
    let selling = kind == Kind::In;
    let symbols = Symbols::load(&db)?;
    let accounts = treasury::account_options(&db, &symbols)?;
    let categories = categories(&db, kind)?;
    let likely = categories.iter().find(|c| c.1 == if selling { "Ventas" } else { "Compras" }).or(categories.first()).map(|c| c.0);
    let today = ops::today(&db)?;
    let title = format!("{} {}", if selling { "Vender" } else { "Comprar" }, item.name);
    page(&db, "/inventario", &title, html! {
        (heading(&format!("/inventario/{id}"), &title))
        form method="post" {
            (form_token())
            (quantity_field("¿Cuántos?", selling.then_some(item.have)))
            @if selling && item.price > 0 { p.price data-price=(item.price) data-symbol=(symbols.base) { (symbols.base(item.price)) } }
            @if !selling { (money_field("total", "¿Cuánto pagaste en total?", "", true)) }
            (choices("account", if selling { "¿A dónde llegó?" } else { "¿De dónde salió?" }, &accounts, accounts.first().map(|a| a.0)))
            @if selling && item.price == 0 { (money_field("total", &format!("¿Cuánto cobraste? ({})", symbols.base), "", true)) }
            details.more {
                summary { "Agregar detalles" }
                @if selling && item.price > 0 { (money_field("total", &format!("Cobré otro total ({})", symbols.base), "", false)) }
                (choices("category", "¿De qué fue?", &categories, likely))
                (person_select(&active_people(&db)?, if selling { "¿A quién?" } else { "¿A quién le compraste?" }, None, false))
                (day_field(today, today))
            }
            (submit(if selling { "Vender" } else { "Guardar compra" }))
        }
    })
}

pub async fn trade(State(shared): State<Shared>, Path((id, kind)): Path<(i64, String)>, form: Form) -> Done {
    let f = Fields(form.0);
    let mut db = shared.db();
    let trade = Trade {
        item: id,
        quantity: f.need("quantity", "Escribe cuántos.")?,
        day: f.day(&db)?,
        account: f.need("account", "Elige la cuenta.")?,
        category: f.need("category", "Elige de qué fue.")?,
        person: f.number("person"),
        total: f.money("total")?,
    };
    let today = ops::today(&db)?;
    ops::trade(&mut db, f.text("token"), today, kind_of(&kind)?, &trade)?;
    Ok(Redirect::to(&format!("/inventario/{id}")))
}
