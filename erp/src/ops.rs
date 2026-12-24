//! La unión de los módulos. Cumple `spec/ERP.tla`: aquí vive solo lo que cruza de uno a otro.
//! Cada operación es una transacción: si un módulo se niega, no anota ninguno.

use crate::db;
use chrono::{FixedOffset, NaiveDate, Utc};
use erp_kernel::{Error, Result, fail, money};
use erp_treasury::{self as treasury, Entry, Kind, Transfer};
use erp_inventory as inventory;
use rusqlite::{Connection, OptionalExtension, Transaction, params};

pub const MODULES: [(&str, &str); 3] = [("money", "Dinero"), ("stock", "Inventario"), ("attendance", "Asistencia")];

pub fn today(db: &Connection) -> Result<NaiveDate> {
    let offset: FixedOffset = db::setting(db, "utc_offset")?.parse().unwrap_or(FixedOffset::west_opt(4 * 3600).unwrap());
    Ok(Utc::now().with_timezone(&offset).date_naive())
}

pub fn is_on(db: &Connection, module: &str) -> Result<bool> {
    Ok(db::setting(db, &format!("module_{module}"))? == "1")
}

/// Un módulo apagado no recibe nada nuevo.
fn uses(db: &Connection, modules: &[&str]) -> Result<()> {
    for module in modules {
        if !is_on(db, module)? {
            return fail("Esa sección está apagada. Enciéndela en Ajustes, Nombre y secciones.");
        }
    }
    Ok(())
}

/// Lo que una operación anotó en cada módulo.
struct Done {
    movement: Option<i64>,
    stock_move: Option<i64>,
}

/// `form`: código único del formulario. Si ya se usó, es un doble toque y no se repite nada.
fn run(db: &mut Connection, form: &str, modules: &[&str], action: impl FnOnce(&Transaction) -> Result<Done>) -> Result<()> {
    if form.is_empty() {
        return fail("Vuelve a abrir la pantalla e inténtalo de nuevo.");
    }
    let tx = db.transaction()?;
    uses(&tx, modules)?;
    if tx.query_row("select exists (select 1 from operations where form = ?)", [form], |r| r.get(0))? {
        return Ok(());
    }
    let done = action(&tx)?;
    tx.execute(
        "insert into operations (form, movement_id, stock_move_id) values (?, ?, ?)",
        params![form, done.movement, done.stock_move],
    )?;
    tx.commit()?;
    Ok(())
}

fn money_only(movement: i64) -> Result<Done> {
    Ok(Done { movement: Some(movement), stock_move: None })
}
fn stock_only(stock_move: i64) -> Result<Done> {
    Ok(Done { movement: None, stock_move: Some(stock_move) })
}

// Dinero -----------------------------------------------------------------------

pub fn record(db: &mut Connection, form: &str, today: NaiveDate, entry: &Entry) -> Result<()> {
    run(db, form, &["money"], |tx| money_only(treasury::record(tx, today, entry)?))
}

pub fn transfer(db: &mut Connection, form: &str, today: NaiveDate, t: &Transfer) -> Result<()> {
    run(db, form, &["money"], |tx| money_only(treasury::transfer(tx, today, t)?))
}

pub fn count_money(db: &mut Connection, form: &str, today: NaiveDate, account: i64, amount: i64) -> Result<()> {
    run(db, form, &["money"], |tx| money_only(treasury::count(tx, today, account, amount)?))
}

pub fn save_rate(db: &Connection, day: NaiveDate, rate: i64, source: &str) -> Result<()> {
    uses(db, &["money"])?;
    treasury::save_rate(db, day, rate, source)
}

// Inventario -------------------------------------------------------------------

pub fn receive(db: &mut Connection, form: &str, today: NaiveDate, day: NaiveDate, item: i64, quantity: i64) -> Result<()> {
    run(db, form, &["stock"], |tx| stock_only(inventory::receive(tx, today, day, item, quantity)?))
}

pub fn issue(db: &mut Connection, form: &str, today: NaiveDate, day: NaiveDate, item: i64, quantity: i64) -> Result<()> {
    run(db, form, &["stock"], |tx| stock_only(inventory::issue(tx, today, day, item, quantity)?))
}

pub fn lend(db: &mut Connection, form: &str, today: NaiveDate, item: i64, person: i64, quantity: i64) -> Result<()> {
    run(db, form, &["stock"], |tx| stock_only(inventory::lend(tx, today, item, person, quantity)?))
}

pub fn give_back(db: &mut Connection, form: &str, today: NaiveDate, item: i64, person: i64, quantity: i64) -> Result<()> {
    run(db, form, &["stock"], |tx| stock_only(inventory::give_back(tx, today, item, person, quantity)?))
}

pub fn count_stock(db: &mut Connection, form: &str, today: NaiveDate, item: i64, quantity: i64) -> Result<()> {
    run(db, form, &["stock"], |tx| stock_only(inventory::count(tx, today, item, quantity)?))
}

// Vender y comprar -------------------------------------------------------------

pub struct Trade {
    pub item: i64,
    pub quantity: i64,
    pub day: NaiveDate,
    pub account: i64,
    pub category: i64,
    pub person: Option<i64>,
    /// Venta: en la moneda principal; sin él, es precio por cantidad.
    /// Compra: lo pagado, en la moneda de la cuenta.
    pub total: Option<i64>,
}

/// El precio no es del inventario: es de la venta.
pub fn price(db: &Connection, item: i64) -> Result<i64> {
    Ok(db.query_row("select price from item_prices where item_id = ?", [item], |r| r.get(0)).optional()?.unwrap_or(0))
}

pub fn trade(db: &mut Connection, form: &str, today: NaiveDate, kind: Kind, t: &Trade) -> Result<()> {
    run(db, form, &["money", "stock"], |tx| {
        let amount = match (kind, t.total) {
            (Kind::Out, Some(total)) => total,
            (Kind::Out, None) => return fail("Escribe cuánto pagaste."),
            (Kind::In, total) => {
                let base = total.unwrap_or(price(tx, t.item)?.saturating_mul(t.quantity));
                if base == 0 {
                    return fail("Este artículo no tiene precio. Escribe cuánto cobraste.");
                }
                match treasury::currency(tx, t.account)?.as_str() {
                    "alt" => money::from_base(base, treasury::need_rate(tx, t.day)?),
                    _ => base,
                }
            }
        };
        let stock_move = match kind {
            Kind::In => inventory::issue(tx, today, t.day, t.item, t.quantity)?,
            Kind::Out => inventory::receive(tx, today, t.day, t.item, t.quantity)?,
        };
        let name: String = tx.query_row("select name from items where id = ?", [t.item], |r| r.get(0))?;
        let note = format!("{} × {name}", t.quantity);
        let entry = Entry { day: t.day, kind, account: t.account, amount, category: t.category, person: t.person, note: &note };
        Ok(Done { movement: Some(treasury::record(tx, today, &entry)?), stock_move: Some(stock_move) })
    })
}

// Anular -----------------------------------------------------------------------

/// Anula una operación en todos los módulos que tocó, o en ninguno.
/// Funciona aunque el módulo esté apagado: apagarlo lo esconde, no congela los errores.
pub fn void(db: &mut Connection, operation: i64) -> Result<()> {
    let tx = db.transaction()?;
    let (movement, stock_move): (Option<i64>, Option<i64>) = tx
        .query_row("select movement_id, stock_move_id from operations where id = ?", [operation], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()?
        .ok_or_else(|| Error::User("Eso ya no existe.".into()))?;
    if let Some(id) = movement {
        treasury::void(&tx, id)?;
    }
    if let Some(id) = stock_move {
        inventory::void(&tx, id)?;
    }
    tx.commit()?;
    Ok(())
}

pub fn operation_of_movement(db: &Connection, movement: i64) -> Result<i64> {
    Ok(db.query_row("select id from operations where movement_id = ?", [movement], |r| r.get(0))?)
}

// Asistencia -------------------------------------------------------------------

/// Pasa lista a los del grupo que siguen activos.
pub fn save_attendance(db: &mut Connection, today: NaiveDate, group: i64, day: NaiveDate, present: &[i64]) -> Result<()> {
    let tx = db.transaction()?;
    uses(&tx, &["attendance"])?;
    let active: Vec<i64> = tx
        .prepare("select id from people where active")?
        .query_map([], |r| r.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    erp_attendance::save(&tx, today, group, day, &active, present)?;
    tx.commit()?;
    Ok(())
}

pub fn set_members(db: &mut Connection, group: i64, people: &[i64]) -> Result<()> {
    let tx = db.transaction()?;
    uses(&tx, &["attendance"])?;
    erp_attendance::set_members(&tx, group, people)?;
    tx.commit()?;
    Ok(())
}
