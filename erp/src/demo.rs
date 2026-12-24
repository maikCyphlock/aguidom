//! Datos inventados para probar sin miedo. Solo se cargan en una base vacía.

use crate::db::{self, PRESETS};
use crate::ops::{self, Trade};
use chrono::{Datelike, Days, Weekday};
use erp_kernel::{Result, fail};
use erp_treasury::{Entry, Kind};
use rusqlite::{Connection, params};

pub fn load(db: &mut Connection) -> Result<()> {
    if !db::setting(db, "business")?.is_empty() {
        return fail("Esta base ya tiene datos. Usa otro archivo para la demostración.");
    }
    db::seed(db, &PRESETS[0], "Club Aguidom (prueba)")?;
    let today = ops::today(db)?;
    let ago = |n| today - Days::new(n);
    for n in (0..=60).step_by(5) {
        ops::save_rate(db, ago(n), 9_400_000 - n as i64 * 10_000, "manual")?;
    }
    db.execute_batch(
        "insert into people (name, phone, role_id) values
           ('Ana Prueba', '0412 000 0001', 1), ('Bruno Ejemplo', '0412 000 0002', 1),
           ('Carla Demo', '0412 000 0003', 1), ('Diego Muestra', '', 1),
           ('Elena Ficticia', '0412 000 0005', 1), ('Profe Inventado', '0412 000 0006', 3);
         insert into items (name, min_stock) values ('Camiseta', 5), ('Short', 5), ('Vallas', 0), ('Balón medicinal', 2);
         insert into item_prices values (1, 1200), (2, 1000);
         insert into groups (name) values ('Mañana'), ('Tarde');
         insert into group_members values (1, 1), (1, 2), (1, 3), (2, 4), (2, 5);
         insert into custom_values values (1, 1, 'S'), (1, 2, 'M');",
    )?;
    for (item, quantity) in [(1, 20), (2, 7), (3, 12), (4, 4)] {
        ops::count_stock(db, &format!("demo-item-{item}"), ago(30), item, quantity)?;
    }
    ops::count_money(db, "demo-cash", ago(30), 1, 12_000)?;
    ops::count_money(db, "demo-bank", ago(30), 2, 4_500_000)?;
    let category = |db: &Connection, kind: &str, name: &str| -> Result<i64> {
        Ok(db.query_row("select id from categories where kind = ? and name = ?", params![kind, name], |r| r.get(0))?)
    };
    for (i, (n, kind, account, amount, name, person)) in [
        (20, Kind::In, 2, 1_380_000, "Mensualidades", Some(1)),
        (12, Kind::In, 1, 1500, "Mensualidades", Some(2)),
        (9, Kind::Out, 1, 4000, "Entrenadores", Some(6)),
        (3, Kind::Out, 2, 850_000, "Pista", None),
        (0, Kind::In, 1, 1500, "Mensualidades", Some(3)),
    ].into_iter().enumerate() {
        let category = category(db, kind.key(), name)?;
        ops::record(db, &format!("demo-{i}"), today, &Entry { day: ago(n), kind, account, amount, category, person, note: "" })?;
    }
    let sales = category(db, "in", "Ventas")?;
    ops::trade(db, "demo-sale", today, Kind::In, &Trade {
        item: 2, quantity: 3, day: today, account: 1, category: sales, person: Some(5), total: None,
    })?;
    ops::lend(db, "demo-lend", today, 3, 6, 6)?;
    for n in 1..=28 {
        let day = ago(n);
        if matches!(day.weekday(), Weekday::Mon | Weekday::Tue | Weekday::Thu) {
            let present: &[i64] = if n % 3 == 0 { &[1, 3] } else { &[1, 2, 3] };
            ops::save_attendance(db, today, 1, day, present)?;
        }
    }
    Ok(())
}
