use super::*;
use axum::extract::{Path, State};
use rusqlite::{OptionalExtension, params};

struct Person {
    name: String,
    phone: String,
    role: Option<i64>,
    role_name: Option<String>,
    notes: String,
    active: bool,
}

fn find(db: &Connection, id: i64) -> Result<Person> {
    let found = db.query_row(
        "select p.name, p.phone, p.role_id, r.name, p.notes, p.active from people p left join roles r on r.id = p.role_id where p.id = ?",
        [id],
        |r| Ok(Person { name: r.get(0)?, phone: r.get(1)?, role: r.get(2)?, role_name: r.get(3)?, notes: r.get(4)?, active: r.get(5)? }),
    ).optional()?;
    found.map_or_else(not_found, Ok)
}

/// Enlace de WhatsApp. Un número local venezolano (0412...) lleva el 58.
fn whatsapp(phone: &str) -> Option<String> {
    let digits: String = phone.chars().filter(char::is_ascii_digit).collect();
    let full = match digits.strip_prefix('0') {
        Some(local) if local.len() == 10 => format!("58{local}"),
        _ => digits,
    };
    (full.len() >= 11).then(|| format!("https://wa.me/{full}"))
}

pub async fn list(State(shared): State<Shared>, query: Query) -> Page {
    let db = shared.db();
    let q = Fields(query.0);
    let role: Option<i64> = q.number("tipo");
    let archived = q.on("archivados");
    let label = db::setting(&db, "people_label")?;
    let roles = pairs(&db, "select id, name from roles where active order by id", [])?;
    let people: Vec<(i64, String, Option<String>)> = db
        .prepare(
            "select p.id, p.name, r.name from people p left join roles r on r.id = p.role_id
             where p.active = ?2 and (?1 is null or p.role_id = ?1) order by p.name collate nocase",
        )?
        .query_map(params![role, !archived], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
        .collect::<rusqlite::Result<_>>()?;
    page(&db, "/personas", &label, html! {
        div.title { h1 { (label) } a.button.button--main href="/personas/nueva" { (icon("plus")) "Agregar" } }
        div.filters {
            a href="/personas" aria-current=[(role.is_none() && !archived).then_some("true")] { "Todos" }
            @for (id, name) in &roles { a href=(format!("/personas?tipo={id}")) aria-current=[(role == Some(*id)).then_some("true")] { (name) } }
            a href="/personas?archivados=1" aria-current=[archived.then_some("true")] { "Archivados" }
        }
        @if people.len() > 8 { label.field { span { "Buscar" } input type="search" data-filter autocomplete="off"; } }
        @if people.is_empty() { p.empty { "Todavía no hay nadie aquí." } }
        div.list { @for (id, name, role) in &people { (row(&format!("/personas/{id}"), name, role.as_deref().unwrap_or(""), icon("next"))) } }
    })
}

pub async fn show(State(shared): State<Shared>, Path(id): Path<i64>) -> Page {
    let db = shared.db();
    let p = find(&db, id)?;
    let values: Vec<(String, String)> = db
        .prepare("select f.name, v.value from custom_values v join custom_fields f on f.id = v.field_id where v.person_id = ? and f.active order by f.id")?
        .query_map([id], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<_>>()?;
    // Las últimas diez listas, de la más vieja a la más nueva.
    let mut roll: Vec<bool> = db
        .prepare("select present from attendance where person_id = ? order by day desc limit 10")?
        .query_map([id], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
    roll.reverse();
    let came = roll.iter().filter(|x| **x).count();
    let lent = stock::loans(&db, Some(id))?;
    page(&db, "/personas", &p.name, html! {
        (heading("/personas", &p.name))
        div.card {
            dl.facts {
                @if let Some(role) = &p.role_name { dt { "Es" } dd { (role) } }
                @if !p.phone.is_empty() { dt { "Teléfono" } dd { (p.phone) } }
                @for (name, value) in &values { dt { (name) } dd { (value) } }
                @if !p.notes.is_empty() { dt { "Nota" } dd { (p.notes) } }
                @if !p.active { dt { "Estado" } dd { "Archivada" } }
            }
        }
        div.actions {
            @if let Some(link) = whatsapp(&p.phone) { a.action href=(link) target="_blank" rel="noopener" { (icon("chat")) "WhatsApp" } }
            @if p.active && ops::is_on(&db, "money")? { a.action.action--in href=(format!("/dinero/nuevo/entro?persona={id}")) { (icon("in")) "Pagó" } }
        }
        @if !roll.is_empty() {
            h2 { "Asistencia" }
            div.card.dots role="img" aria-label=(format!("Vino {came} de las últimas {} veces", roll.len())) {
                @for present in &roll { span.dot.dot--on[*present] {} }
                b { (came) " de " (roll.len()) }
            }
        }
        @if !lent.is_empty() {
            h2 { "Tiene prestado" }
            div.list { @for l in &lent { (stock::loan_row(l, &l.item_name, &format!("/personas/{id}"))) } }
        }
        (treasury::of_person(&db, id)?)
        a.button href=(format!("/personas/{id}/editar")) { (icon("edit")) "Editar" }
    })
}

fn form(db: &Connection, id: Option<i64>, p: &Person) -> Result<Markup> {
    let roles = pairs(db, "select id, name from roles where active or id = ? order by id", [p.role])?;
    let custom: Vec<(i64, String, String)> = db
        .prepare(
            "select f.id, f.name, coalesce(v.value, '') from custom_fields f
             left join custom_values v on v.field_id = f.id and v.person_id = ? where f.active order by f.id",
        )?
        .query_map([id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?.collect::<rusqlite::Result<_>>()?;
    Ok(html! {
        (field("name", "Nombre", &p.name))
        label.field { span { "WhatsApp" } input type="tel" name="phone" value=(p.phone) maxlength="30" autocomplete="off" placeholder="0412 000 0000"; }
        @if !roles.is_empty() { (choices("role", "¿Quién es?", &roles, p.role.or(roles.first().map(|r| r.0)))) }
        details.more open[id.is_some()] {
            summary { "Agregar detalles" }
            @for (field_id, name, value) in &custom { (field(&format!("f_{field_id}"), name, value)) }
            (field("notes", "Nota", &p.notes))
        }
        @if id.is_some() { (switch("active", "Sigue activo", p.active)) }
        (submit("Guardar"))
    })
}

pub async fn new(State(shared): State<Shared>) -> Page {
    let db = shared.db();
    let blank = Person { name: String::new(), phone: String::new(), role: None, role_name: None, notes: String::new(), active: true };
    page(&db, "/personas", "Agregar", html! { (heading("/personas", "Agregar")) form method="post" { (form(&db, None, &blank)?) } })
}

pub async fn edit(State(shared): State<Shared>, Path(id): Path<i64>) -> Page {
    let db = shared.db();
    let person = find(&db, id)?;
    page(&db, "/personas", "Editar", html! {
        (heading(&format!("/personas/{id}"), "Editar"))
        form method="post" action=(format!("/personas/{id}")) { (form(&db, Some(id), &person)?) }
    })
}

fn save(shared: &Shared, id: Option<i64>, f: &Fields) -> Done {
    let mut db = shared.db();
    let tx = db.transaction()?;
    let name = f.required("name", "Escribe el nombre.")?;
    let role: Option<i64> = f.number("role");
    let id = match id {
        Some(id) => {
            tx.execute(
                "update people set name = ?, phone = ?, role_id = ?, notes = ?, active = ? where id = ?",
                params![name, f.text("phone"), role, f.text("notes"), f.on("active"), id],
            )?;
            id
        }
        None => {
            tx.execute(
                "insert into people (name, phone, role_id, notes) values (?, ?, ?, ?)",
                params![name, f.text("phone"), role, f.text("notes")],
            )?;
            tx.last_insert_rowid()
        }
    };
    for field in f.checked("f_") {
        let value = f.text(&format!("f_{field}"));
        tx.execute("delete from custom_values where field_id = ? and person_id = ?", [field, id])?;
        if !value.is_empty() {
            tx.execute("insert into custom_values values (?, ?, ?)", params![field, id, value])?;
        }
    }
    tx.commit()?;
    Ok(Redirect::to(&format!("/personas/{id}")))
}

pub async fn create(State(shared): State<Shared>, form: Form) -> Done {
    save(&shared, None, &Fields(form.0))
}

pub async fn update(State(shared): State<Shared>, Path(id): Path<i64>, form: Form) -> Done {
    save(&shared, Some(id), &Fields(form.0))
}

#[cfg(test)]
mod tests {
    #[test]
    fn whatsapp_links() {
        assert_eq!(super::whatsapp("0412-000 0001").as_deref(), Some("https://wa.me/584120000001"));
        assert_eq!(super::whatsapp("+58 412 0000001").as_deref(), Some("https://wa.me/584120000001"));
        assert_eq!(super::whatsapp("123"), None);
    }
}
