//! Repite recorridos de `spec/ERP.tla` contra el código real y compara el estado tras cada paso.
//! También intenta, en una copia, lo que el modelo prohíbe en ese momento.

#[path = "support/tla.rs"]
mod tla;

use aguidom_erp::{db, ops, ops::Trade};
use chrono::{Days, NaiveDate};
use erp_kernel::Result;
use erp_treasury::{Entry, Kind, Transfer};
use rusqlite::Connection;
use serde_json::Value;
use std::io::Read;

const ACCOUNTS: [&str; 2] = ["caja", "banco"];
const ITEMS: [&str; 2] = ["camisa", "vallas"];
const PEOPLE: [&str; 2] = ["ana", "luis"];

fn id(names: &[&str], name: &Value) -> i64 {
    names.iter().position(|n| name == n).unwrap() as i64 + 1
}
fn int(v: &Value) -> i64 {
    v.as_i64().unwrap()
}
fn list(v: &Value) -> &Vec<Value> {
    v.as_array().unwrap()
}
fn day(n: i64) -> NaiveDate {
    NaiveDate::from_ymd_opt(2026, 1, 1).unwrap() + Days::new(n as u64)
}

fn start() -> Connection {
    let mut db = db::open_in_memory().unwrap();
    db.execute_batch(
        "insert into settings values ('module_money', '1'), ('module_stock', '1'), ('module_attendance', '1');
         insert into accounts (name, currency) values ('caja', 'base'), ('banco', 'alt');
         insert into categories (name, kind) values ('in', 'in'), ('out', 'out');
         insert into people (name) values ('ana'), ('luis');
         insert into items (name) values ('camisa'), ('vallas');
         insert into groups (name) values ('grupo');",
    ).unwrap();
    ops::set_members(&mut db, 1, &[]).unwrap();
    db
}

fn copy(db: &Connection) -> Connection {
    let mut other = Connection::open_in_memory().unwrap();
    rusqlite::backup::Backup::new(db, &mut other).unwrap().run_to_completion(1000, Default::default(), None).unwrap();
    other
}

/// Repite la operación `o` del estado `to`, que todavía no está en `db`.
fn replay(db: &mut Connection, to: &Value, o: &Value) -> Result<()> {
    let today = day(int(&to["hoy"]));
    let form = o["form"].to_string();
    let record = |name: &str, at: &str| match int(&o[at]) {
        0 => None,
        i => Some(to[name][i as usize - 1].clone()),
    };
    match (record("movs", "mov"), record("inv", "inv")) {
        (Some(m), stock) => {
            let (account, amount, on) = (id(&ACCOUNTS, &m["cuenta"]), int(&m["monto"]) * 100, day(int(&m["dia"])));
            let kind = if m["tipo"] == "entra" { Kind::In } else { Kind::Out };
            let category = if kind == Kind::In { 1 } else { 2 };
            if let Some(s) = stock {
                // La venta se escribe en dólares; el modelo la da en la moneda de la cuenta.
                let total = if kind == Kind::In { int(&m["base"]) * 100 } else { amount };
                let trade = Trade {
                    item: id(&ITEMS, &s["articulo"]), quantity: int(&s["cantidad"]), day: on, account, category, person: None, total: Some(total),
                };
                return ops::trade(db, &form, today, kind, &trade);
            }
            match m["tipo"].as_str().unwrap() {
                "cuenta" => ops::count_money(db, &form, today, account, amount),
                "pasa" => ops::transfer(db, &form, today, &Transfer { day: on, from: account, to: id(&ACCOUNTS, &m["destino"]), amount, received: None }),
                _ => ops::record(db, &form, today, &Entry { day: on, kind, account, amount, category, person: None, note: "" }),
            }
        }
        (None, Some(s)) => {
            let (item, n, on) = (id(&ITEMS, &s["articulo"]), int(&s["cantidad"]), day(int(&s["dia"])));
            match s["tipo"].as_str().unwrap() {
                "entra" => ops::receive(db, &form, today, on, item, n),
                "sale" => ops::issue(db, &form, today, on, item, n),
                "presta" => ops::lend(db, &form, today, item, id(&PEOPLE, &s["persona"]), n),
                "devuelve" => ops::give_back(db, &form, today, item, id(&PEOPLE, &s["persona"]), n),
                _ => ops::count_stock(db, &form, today, item, n),
            }
        }
        _ => unreachable!(),
    }
}

fn voided(state: &Value, o: &Value) -> bool {
    let is = |name: &str, at: &str| int(&o[at]) > 0 && state[name][int(&o[at]) as usize - 1]["anulado"] == true;
    is("movs", "mov") || is("inv", "inv")
}

fn is_on(state: &Value, module: &str) -> bool {
    list(&state["activos"]).iter().any(|m| m == module)
}

/// Da el paso de `from` a `to`.
fn step(db: &mut Connection, from: &Value, to: &Value) {
    let (before, after) = (list(&from["ops"]), list(&to["ops"]));
    if after.len() > before.len() {
        return replay(db, to, after.last().unwrap()).unwrap();
    }
    for (k, o) in after.iter().enumerate() {
        if voided(to, o) && !voided(from, o) {
            return ops::void(db, k as i64 + 1).unwrap();
        }
    }
    for (d, (old, new)) in list(&from["tasa"]).iter().zip(list(&to["tasa"])).enumerate() {
        if old != new {
            return ops::save_rate(db, day(d as i64 + 1), int(new) * 10_000, "manual").unwrap();
        }
    }
    let today = day(int(&to["hoy"]));
    if from["grupo"] != to["grupo"] {
        let members: Vec<i64> = list(&to["grupo"]).iter().map(|p| id(&PEOPLE, p)).collect();
        return ops::set_members(db, 1, &members).unwrap();
    }
    if from["lista"] != to["lista"] {
        let present: Vec<i64> = PEOPLE.iter().filter(|p| to["lista"][**p] == "vino").map(|p| id(&PEOPLE, &(*p).into())).collect();
        return ops::save_attendance(db, today, 1, day(1), &present).unwrap();
    }
    for (module, key) in [("dinero", "module_money"), ("inventario", "module_stock"), ("asistencia", "module_attendance")] {
        db::set_setting(db, key, if is_on(to, module) { "1" } else { "0" }).unwrap();
    }
}

// Lo que dice el modelo, escrito igual que en los .tla ------------------------------

fn counted(log: &[Value], i: usize, count: Option<usize>) -> bool {
    count.is_some_and(|k| i < k || int(&log[i]["dia"]) < int(&log[k]["dia"]))
}

fn balance(log: &[Value], account: &str) -> i64 {
    let count = log.iter().rposition(|m| m["tipo"] == "cuenta" && m["cuenta"] == account);
    let mut total = count.map_or(0, |k| int(&log[k]["monto"]));
    for (i, m) in log.iter().enumerate() {
        if m["tipo"] == "cuenta" || m["anulado"] == true || counted(log, i, count) {
            continue;
        }
        if m["cuenta"] == account {
            total += if m["tipo"] == "entra" { int(&m["monto"]) } else { -int(&m["monto"]) };
        }
        if m["destino"] == account {
            total += int(&m["llega"]);
        }
    }
    total
}

fn effect(m: &Value) -> i64 {
    if m["tipo"] == "entra" || m["tipo"] == "devuelve" { int(&m["cantidad"]) } else { -int(&m["cantidad"]) }
}

fn existence(log: &[Value], item: &str) -> i64 {
    let count = log.iter().rposition(|m| m["tipo"] == "cuenta" && m["articulo"] == item);
    let moves = log.iter().enumerate().filter(|(i, m)| {
        m["articulo"] == item && m["tipo"] != "cuenta" && m["anulado"] == false && !counted(log, *i, count)
    });
    count.map_or(0, |k| int(&log[k]["cantidad"])) + moves.map(|(_, m)| effect(m)).sum::<i64>()
}

fn lent(log: &[Value], item: &str, person: &str) -> i64 {
    -log.iter().filter(|m| m["articulo"] == item && m["persona"] == person).map(effect).sum::<i64>()
}

fn compare(db: &Connection, state: &Value) {
    let (movs, inv) = (list(&state["movs"]), list(&state["inv"]));
    for a in erp_treasury::accounts(db).unwrap() {
        assert_eq!(a.balance, balance(movs, &a.name) * 100, "saldo de {}", a.name);
    }
    let result: i64 = movs.iter().filter(|m| m["anulado"] == false).map(|m| match m["tipo"].as_str().unwrap() {
        "entra" => int(&m["base"]),
        "sale" => -int(&m["base"]),
        _ => 0,
    }).sum();
    let (income, expense) = erp_treasury::totals(db, day(0), day(9)).unwrap();
    assert_eq!(income - expense, result * 100, "entró menos salió");
    let rates: Vec<Option<i64>> = db.prepare("select rate from movements order by id").unwrap()
        .query_map([], |r| r.get(0)).unwrap().collect::<rusqlite::Result<_>>().unwrap();
    let expected: Vec<Option<i64>> = movs.iter().map(|m| Some(int(&m["tasa"]) * 10_000).filter(|r| *r > 0)).collect();
    // Al pasar de dólares a bolívares el código guarda además la tasa usada; el modelo no la anota.
    for ((rate, expected), m) in rates.iter().zip(expected).zip(movs) {
        assert!(*rate == expected || m["destino"] == "banco", "tasa guardada: {rate:?} en {m}");
    }
    for item in ITEMS {
        assert_eq!(erp_inventory::stock(db, id(&ITEMS, &item.into())).unwrap(), existence(inv, item), "existencia de {item}");
        for person in PEOPLE {
            let found = erp_inventory::lent_to(db, id(&ITEMS, &item.into()), id(&PEOPLE, &person.into())).unwrap();
            assert_eq!(found, lent(inv, item, person), "prestado de {item} a {person}");
        }
    }
    for person in PEOPLE {
        let present: Option<bool> = db.query_row("select max(present) from attendance where person_id = ?", [id(&PEOPLE, &person.into())], |r| r.get(0)).unwrap();
        let expected = match state["lista"][person].as_str().unwrap() { "vino" => Some(true), "falto" => Some(false), _ => None };
        assert_eq!(present, expected, "asistencia de {person}");
    }
}

/// Prueba en una copia lo que podría hacerse ahora: tiene que aceptarse justo lo que admite el modelo.
fn attempts(db: &Connection, state: &Value) {
    let inv = list(&state["inv"]);
    let today = day(int(&state["hoy"]));
    let stock_on = is_on(state, "inventario");
    let both_on = stock_on && is_on(state, "dinero");
    for item in ITEMS {
        let n = id(&ITEMS, &item.into());
        let have = existence(inv, item);
        for quantity in [1, 2] {
            let mut c = copy(db);
            let sell = Trade { item: n, quantity, day: today, account: 1, category: 1, person: None, total: Some(100) };
            assert_eq!(ops::trade(&mut c, "x", today, Kind::In, &sell).is_ok(), both_on && have >= quantity, "vender {quantity} {item}");
            // Si no se vendió, el dinero tampoco se anotó.
            compare_unless_changed(&c, state, both_on && have >= quantity);
            assert_eq!(ops::lend(&mut copy(db), "x", today, n, 1, quantity).is_ok(), stock_on && have >= quantity, "prestar {quantity} {item}");
            let back = ops::give_back(&mut copy(db), "x", today, n, 1, quantity);
            assert_eq!(back.is_ok(), stock_on && lent(inv, item, "ana") >= quantity, "devolver {quantity} {item}");
        }
    }
    for (k, o) in list(&state["ops"]).iter().enumerate() {
        let (m, i) = (int(&o["mov"]) as usize, int(&o["inv"]) as usize);
        let kind_ok = (m == 0 || state["movs"][m - 1]["tipo"] != "cuenta")
            && (i == 0 || ["entra", "sale"].iter().any(|t| inv[i - 1]["tipo"] == *t));
        let stock_ok = i == 0 || {
            let mut log = inv.clone();
            log[i - 1]["anulado"] = true.into();
            existence(&log, log[i - 1]["articulo"].as_str().unwrap()) >= 0
        };
        let allowed = kind_ok && stock_ok && !voided(state, o);
        let mut c = copy(db);
        assert_eq!(ops::void(&mut c, k as i64 + 1).is_ok(), allowed, "anular {o}");
        compare_unless_changed(&c, state, allowed);
    }
    // Un doble toque no cambia nada.
    if let Some(o) = list(&state["ops"]).last() {
        let mut c = copy(db);
        let _ = replay(&mut c, state, o);
        compare(&c, state);
    }
}

fn compare_unless_changed(db: &Connection, state: &Value, changed: bool) {
    if !changed {
        compare(db, state);
    }
}

#[test]
fn follows_the_specification() {
    let mut text = String::new();
    flate2::read::GzDecoder::new(&include_bytes!("traces.txt.gz")[..]).read_to_string(&mut text).unwrap();
    let traces: Vec<Vec<Value>> =
        text.split("\n\n").map(|t| t.lines().filter(|l| !l.trim().is_empty()).map(tla::state).collect()).filter(|t: &Vec<_>| !t.is_empty()).collect();
    assert!(traces.len() >= 80, "faltan recorridos: {}", traces.len());
    let next = std::sync::atomic::AtomicUsize::new(0);
    let steps = std::sync::atomic::AtomicUsize::new(0);
    std::thread::scope(|scope| {
        for _ in 0..4 {
            scope.spawn(|| {
                while let Some(trace) = traces.get(next.fetch_add(1, std::sync::atomic::Ordering::Relaxed)) {
                    let mut db = start();
                    for pair in trace.windows(2) {
                        step(&mut db, &pair[0], &pair[1]);
                        compare(&db, &pair[1]);
                        attempts(&db, &pair[1]);
                        steps.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                    }
                }
            });
        }
    });
    println!("{} recorridos, {} pasos", traces.len(), steps.into_inner());
}
