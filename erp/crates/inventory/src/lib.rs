//! Módulo de inventario. Cumple `spec/Inventario.tla`: no sabe de precios ni de cuentas.
//! `person_id` es una referencia que guarda sin interpretar.

use chrono::NaiveDate;
use erp_kernel::{Result, check_day, fail, migrate};
use rusqlite::{Connection, OptionalExtension, Transaction, params};

const SCHEMA: &[&str] = &["
create table items (
  id integer primary key,
  name text not null unique check (trim(name) <> ''),
  min_stock integer not null default 0 check (min_stock >= 0),
  active integer not null default 1
) strict;
-- Solo crece: nada se borra ni se edita, se anula. El orden de id es el orden en que se anotó.
create table stock_moves (
  id integer primary key autoincrement,
  item_id integer not null references items (id),
  day text not null,
  kind text not null check (kind in ('in', 'out', 'lend', 'return', 'count')),
  quantity integer not null check (quantity > 0 or (kind = 'count' and quantity = 0)),
  person_id integer,
  created_at text not null default current_timestamp,
  voided_at text,
  check (kind not in ('lend', 'return') or person_id is not null),
  check (voided_at is null or kind in ('in', 'out'))
) strict;
create index stock_moves_item on stock_moves (item_id);
create index stock_moves_person on stock_moves (person_id);
-- Existencias: lo último que se contó más lo anotado después.
create view stock as
  with last as (
    select i.id, c.id as count_id, c.day as count_day, coalesce(c.quantity, 0) as counted
    from items i left join stock_moves c on c.id =
      (select max(id) from stock_moves where item_id = i.id and kind = 'count')
  )
  select l.id as item_id, l.counted + coalesce(sum(
      case when s.kind in ('in', 'return') then s.quantity else -s.quantity end), 0) as quantity
  from last l left join stock_moves s on s.item_id = l.id and s.kind <> 'count' and s.voided_at is null
    and (l.count_id is null or (s.id > l.count_id and s.day >= l.count_day))
  group by l.id;
create view loans as
  select item_id, person_id, min(day) as since, sum(case kind when 'lend' then quantity else -quantity end) as quantity
  from stock_moves where kind in ('lend', 'return') group by item_id, person_id
  having sum(case kind when 'lend' then quantity else -quantity end) <> 0;
"];

pub fn install(db: &mut Connection) -> Result<()> {
    migrate(db, "inventory", SCHEMA)
}

pub fn stock(db: &Connection, item: i64) -> Result<i64> {
    Ok(db.query_row("select quantity from stock where item_id = ?", [item], |r| r.get(0)).optional()?.unwrap_or(0))
}

/// Cuántos de este artículo tiene prestados una persona.
pub fn lent_to(db: &Connection, item: i64, person: i64) -> Result<i64> {
    let found = db.query_row("select quantity from loans where item_id = ? and person_id = ?", [item, person], |r| r.get(0));
    Ok(found.optional()?.unwrap_or(0))
}

// Acciones. Reciben la transacción de quien las une; devuelven lo que anotaron. ----

struct Move<'a> {
    item: i64,
    day: NaiveDate,
    kind: &'a str,
    quantity: i64,
    person: Option<i64>,
}

fn add(tx: &Transaction, today: NaiveDate, m: Move) -> Result<i64> {
    check_day(m.day, today)?;
    let least = if m.kind == "count" { 0 } else { 1 };
    if !(least..=1_000_000).contains(&m.quantity) {
        return fail("Esa cantidad no es válida.");
    }
    let active: bool = tx.query_row("select exists (select 1 from items where id = ? and active)", [m.item], |r| r.get(0))?;
    if !active {
        return fail("Ese artículo ya no está disponible.");
    }
    let before = stock(tx, m.item)?;
    tx.execute(
        "insert into stock_moves (item_id, day, kind, quantity, person_id) values (?, ?, ?, ?, ?)",
        params![m.item, m.day, m.kind, m.quantity, m.person],
    )?;
    let id = tx.last_insert_rowid();
    if stock(tx, m.item)? < 0 {
        return fail(match before {
            0 => "No queda ninguno.".to_string(),
            1 => "Solo queda 1.".to_string(),
            n => format!("Solo quedan {n}."),
        });
    }
    Ok(id)
}

pub fn receive(tx: &Transaction, today: NaiveDate, day: NaiveDate, item: i64, quantity: i64) -> Result<i64> {
    add(tx, today, Move { item, day, kind: "in", quantity, person: None })
}

pub fn issue(tx: &Transaction, today: NaiveDate, day: NaiveDate, item: i64, quantity: i64) -> Result<i64> {
    add(tx, today, Move { item, day, kind: "out", quantity, person: None })
}

pub fn lend(tx: &Transaction, today: NaiveDate, item: i64, person: i64, quantity: i64) -> Result<i64> {
    add(tx, today, Move { item, day: today, kind: "lend", quantity, person: Some(person) })
}

pub fn give_back(tx: &Transaction, today: NaiveDate, item: i64, person: i64, quantity: i64) -> Result<i64> {
    if quantity > lent_to(tx, item, person)? {
        return fail("Esa persona no tiene tantos prestados.");
    }
    add(tx, today, Move { item, day: today, kind: "return", quantity, person: Some(person) })
}

/// Fija la existencia en lo que se contó a mano.
pub fn count(tx: &Transaction, today: NaiveDate, item: i64, quantity: i64) -> Result<i64> {
    add(tx, today, Move { item, day: today, kind: "count", quantity, person: None })
}

pub fn void(tx: &Transaction, id: i64) -> Result<()> {
    let item: Option<i64> = tx
        .query_row(
            "update stock_moves set voided_at = current_timestamp
             where id = ? and voided_at is null and kind in ('in', 'out') returning item_id",
            [id],
            |r| r.get(0),
        )
        .optional()?;
    let Some(item) = item else { return fail("Eso ya estaba anulado o no se puede anular.") };
    if stock(tx, item)? < 0 {
        return fail("No se puede anular: parte de eso ya salió del inventario.");
    }
    Ok(())
}
