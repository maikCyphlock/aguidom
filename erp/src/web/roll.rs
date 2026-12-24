use super::*;
use axum::extract::{Path, State};
use rusqlite::params;

pub async fn list(State(shared): State<Shared>) -> Page {
    let db = shared.db();
    let today = ops::today(&db)?;
    let groups: Vec<(i64, String, i64, Option<i64>)> = db
        .prepare(
            "select g.id, g.name,
               (select count(*) from group_members m join people p on p.id = m.person_id where m.group_id = g.id and p.active),
               (select sum(present) from attendance where group_id = g.id and day = ?)
             from groups g where g.active order by g.id",
        )?
        .query_map([today], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?
        .collect::<rusqlite::Result<_>>()?;
    page(&db, "/asistencia", "Asistencia", html! {
        h1 { "Pasar lista" }
        @if groups.is_empty() { p.empty { "Primero crea un grupo, como «Mañana»." } }
        div.list {
            @for (id, name, members, done) in &groups {
                (row(&format!("/asistencia/{id}"), name, &format!("{members} en el grupo"), html! {
                    @match done { Some(n) => span.tag.tag--ok { "Hoy: " (n) }, None => span.tag { "Falta hoy" } }
                }))
            }
        }
        a.button href="/ajustes/listas/grupos" { (icon("people")) "Grupos" }
    })
}

pub async fn show(State(shared): State<Shared>, Path(group): Path<i64>, query: Query) -> Page {
    let db = shared.db();
    let day = Fields(query.0).day(&db)?;
    let today = ops::today(&db)?;
    let Some((_, name)) = pairs(&db, "select id, name from groups where id = ?", [group])?.pop() else { return not_found() };
    let people: Vec<(i64, String, bool)> = db
        .prepare(
            "select p.id, p.name, coalesce(a.present, 0) from group_members m join people p on p.id = m.person_id
             left join attendance a on a.group_id = m.group_id and a.person_id = p.id and a.day = ?
             where m.group_id = ? and p.active order by p.name collate nocase",
        )?
        .query_map(params![day, group], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
        .collect::<rusqlite::Result<_>>()?;
    page(&db, "/asistencia", &name, html! {
        (heading("/asistencia", &name))
        form.inline method="get" { input type="date" name="day" value=(day) max=(today) aria-label="Día" data-submit; noscript { button.button { "Ver" } } }
        @if people.is_empty() {
            p.empty { "Este grupo está vacío." }
            a.button.button--main href=(format!("/ajustes/grupos/{group}")) { "Elegir quiénes van" }
        } @else {
            form method="post" {
                input type="hidden" name="day" value=(day);
                p.hint { "Toca a quien vino." }
                div.roll {
                    @for (id, person, present) in &people {
                        label.roll__person { input type="checkbox" name=(format!("p_{id}")) checked[*present]; span { (person) } }
                    }
                }
                (submit("Guardar lista"))
            }
        }
    })
}

pub async fn save(State(shared): State<Shared>, Path(group): Path<i64>, form: Form) -> Done {
    let f = Fields(form.0);
    let mut db = shared.db();
    let day = f.day(&db)?;
    let today = ops::today(&db)?;
    ops::save_attendance(&mut db, today, group, day, &f.checked("p_"))?;
    Ok(Redirect::to("/asistencia"))
}
