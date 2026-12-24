//! Módulo de asistencia. Cumple `spec/Asistencia.tla`.
//! `person_id` es una referencia que guarda sin interpretar.

use chrono::NaiveDate;
use erp_kernel::{Result, check_day, migrate};
use rusqlite::{Connection, Transaction, params};

const SCHEMA: &[&str] = &["
create table groups (
  id integer primary key, name text not null unique, active integer not null default 1
) strict;
create table group_members (
  group_id integer not null references groups (id),
  person_id integer not null,
  primary key (group_id, person_id)
) strict;
create table attendance (
  group_id integer not null references groups (id),
  day text not null,
  person_id integer not null,
  present integer not null,
  primary key (group_id, day, person_id)
) strict;
create index attendance_person on attendance (person_id, day);
"];

pub fn install(db: &mut Connection) -> Result<()> {
    migrate(db, "attendance", SCHEMA)
}

pub fn members(db: &Connection, group: i64) -> Result<Vec<i64>> {
    let mut q = db.prepare("select person_id from group_members where group_id = ? order by person_id")?;
    Ok(q.query_map([group], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?)
}

/// Quien sale del grupo conserva sus asistencias.
pub fn set_members(tx: &Transaction, group: i64, people: &[i64]) -> Result<()> {
    tx.execute("delete from group_members where group_id = ?", [group])?;
    for person in people {
        tx.execute("insert into group_members values (?, ?)", [group, *person])?;
    }
    Ok(())
}

/// Guarda la lista de un día para `expected`, que son del grupo. Guardarla otra vez la corrige.
pub fn save(tx: &Transaction, today: NaiveDate, group: i64, day: NaiveDate, expected: &[i64], present: &[i64]) -> Result<()> {
    check_day(day, today)?;
    for person in members(tx, group)?.into_iter().filter(|p| expected.contains(p)) {
        tx.execute(
            "insert into attendance values (?, ?, ?, ?)
             on conflict (group_id, day, person_id) do update set present = excluded.present",
            params![group, day, person, present.contains(&person)],
        )?;
    }
    Ok(())
}
