//! Módulo de dinero. Cumple `spec/Dinero.tla`: no sabe qué se vende ni de dónde viene un pago.
//! `person_id` es una referencia que guarda sin interpretar.

use chrono::{Days, NaiveDate};
use erp_kernel::money::{self, RATE_SCALE};
use erp_kernel::{Error, Result, check_day, fail, migrate};
use rusqlite::{Connection, OptionalExtension, Transaction, params};

const SCHEMA: &[&str] = &["
create table rates (
  day text not null,
  rate integer not null check (rate > 0),
  source text not null check (source in ('auto', 'manual')),
  primary key (day, source)
) strict;
create table accounts (
  id integer primary key,
  name text not null unique,
  currency text not null check (currency in ('base', 'alt'))
) strict;
create table categories (
  id integer primary key,
  name text not null,
  kind text not null check (kind in ('in', 'out')),
  active integer not null default 1,
  unique (kind, name)
) strict;
-- amount va en la moneda de la cuenta; base_amount, en la principal con la tasa de ese día.
-- Solo crece: nada se borra ni se edita, se anula. El orden de id es el orden en que se anotó.
create table movements (
  id integer primary key autoincrement,
  day text not null,
  kind text not null check (kind in ('in', 'out', 'transfer', 'count')),
  account_id integer not null references accounts (id),
  amount integer not null check (amount > 0 or kind = 'count'),
  rate integer,
  base_amount integer not null check (base_amount >= 0),
  to_account_id integer references accounts (id),
  to_amount integer check (to_amount > 0),
  category_id integer references categories (id),
  person_id integer,
  note text not null default '',
  created_at text not null default current_timestamp,
  voided_at text,
  check ((kind = 'transfer') = (to_account_id is not null)),
  check ((to_account_id is null) = (to_amount is null)),
  check ((kind in ('in', 'out')) = (category_id is not null)),
  check (kind <> 'count' or voided_at is null),
  check (to_account_id is null or to_account_id <> account_id)
) strict;
create index movements_day on movements (day);
create index movements_person on movements (person_id);
create index movements_account on movements (account_id);
create index movements_to_account on movements (to_account_id);
"];

pub fn install(db: &mut Connection) -> Result<()> {
    migrate(db, "treasury", SCHEMA)
}

// Tasa -------------------------------------------------------------------------

pub struct Rate {
    pub day: NaiveDate,
    pub rate: i64,
}

/// La que regía ese día. Fines de semana y feriados usan la anterior, hasta diez días atrás.
/// La escrita a mano manda sobre la automática del mismo día.
pub fn rate_on(db: &Connection, day: NaiveDate) -> Result<Option<Rate>> {
    Ok(db
        .query_row(
            "select day, rate from rates where day between ? and ? order by day desc, source desc limit 1",
            params![day - Days::new(10), day],
            |r| Ok(Rate { day: r.get(0)?, rate: r.get(1)? }),
        )
        .optional()?)
}

/// Vale para lo que se anote después: cada movimiento guarda la tasa con que se anotó.
pub fn save_rate(db: &Connection, day: NaiveDate, rate: i64, source: &str) -> Result<()> {
    if rate <= 0 {
        return fail("La tasa tiene que ser mayor que cero.");
    }
    db.execute(
        "insert into rates values (?, ?, ?) on conflict (day, source) do update set rate = excluded.rate",
        params![day, rate, source],
    )?;
    Ok(())
}

pub fn need_rate(db: &Connection, day: NaiveDate) -> Result<i64> {
    match rate_on(db, day)? {
        Some(r) => Ok(r.rate),
        None => fail("Falta la tasa de esa fecha. Escríbela en Ajustes, Tasa del día."),
    }
}

// Cuentas ----------------------------------------------------------------------

pub struct Account {
    pub id: i64,
    pub name: String,
    pub currency: String,
    pub balance: i64,
}

/// El saldo se calcula: lo último que se contó más lo anotado después.
/// Lo que tiene fecha anterior al conteo ya estaba en lo que se contó.
pub fn accounts(db: &Connection) -> Result<Vec<Account>> {
    let mut q = db.prepare(
        "with last as (
           select a.id, a.name, a.currency, c.id as count_id, c.day as count_day, coalesce(c.amount, 0) as counted
           from accounts a left join movements c on c.id =
             (select max(id) from movements where account_id = a.id and kind = 'count')
         )
         select l.id, l.name, l.currency, l.counted + coalesce(sum(
             case when m.to_account_id = l.id then m.to_amount when m.kind = 'in' then m.amount else -m.amount end), 0)
         from last l left join movements m on l.id in (m.account_id, m.to_account_id)
           and m.kind <> 'count' and m.voided_at is null
           and (l.count_id is null or (m.id > l.count_id and m.day >= l.count_day))
         group by l.id order by l.id",
    )?;
    let rows = q.query_map([], |r| Ok(Account { id: r.get(0)?, name: r.get(1)?, currency: r.get(2)?, balance: r.get(3)? }))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

pub fn currency(db: &Connection, account: i64) -> Result<String> {
    db.query_row("select currency from accounts where id = ?", [account], |r| r.get(0))
        .optional()?
        .ok_or_else(|| Error::User("Esa cuenta no está disponible.".into()))
}

/// Entradas y salidas entre dos fechas, en la moneda principal.
pub fn totals(db: &Connection, from: NaiveDate, to: NaiveDate) -> Result<(i64, i64)> {
    Ok(db.query_row(
        "select coalesce(sum(base_amount) filter (where kind = 'in'), 0),
                coalesce(sum(base_amount) filter (where kind = 'out'), 0)
         from movements where voided_at is null and day between ? and ?",
        params![from, to],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?)
}

// Acciones. Reciben la transacción de quien las une; devuelven lo que anotaron. ----

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Kind {
    In,
    Out,
}
impl Kind {
    pub fn key(self) -> &'static str {
        match self {
            Kind::In => "in",
            Kind::Out => "out",
        }
    }
}

pub struct Entry<'a> {
    pub day: NaiveDate,
    pub kind: Kind,
    pub account: i64,
    /// En la moneda de la cuenta.
    pub amount: i64,
    pub category: i64,
    pub person: Option<i64>,
    pub note: &'a str,
}

pub fn record(tx: &Transaction, today: NaiveDate, e: &Entry) -> Result<i64> {
    check_day(e.day, today)?;
    if e.amount <= 0 {
        return fail("El monto tiene que ser mayor que cero.");
    }
    let fits: bool = tx.query_row(
        "select exists (select 1 from categories where id = ? and kind = ? and active)",
        params![e.category, e.kind.key()],
        |r| r.get(0),
    )?;
    if !fits {
        return fail("Elige de qué fue.");
    }
    let (rate, base) = if currency(tx, e.account)? == "alt" {
        let rate = need_rate(tx, e.day)?;
        (Some(rate), money::to_base(e.amount, rate))
    } else {
        (None, e.amount)
    };
    tx.execute(
        "insert into movements (day, kind, account_id, amount, rate, base_amount, category_id, person_id, note)
         values (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        params![e.day, e.kind.key(), e.account, e.amount, rate, base, e.category, e.person, e.note.trim()],
    )?;
    Ok(tx.last_insert_rowid())
}

pub struct Transfer {
    pub day: NaiveDate,
    pub from: i64,
    pub to: i64,
    pub amount: i64,
    /// Lo que llegó, si se cambió la moneda a otra tasa que la del día.
    pub received: Option<i64>,
}

/// Pasa dinero entre cuentas propias. No cuenta como ingreso ni como gasto.
pub fn transfer(tx: &Transaction, today: NaiveDate, t: &Transfer) -> Result<i64> {
    check_day(t.day, today)?;
    if t.from == t.to {
        return fail("Elige dos cuentas distintas.");
    }
    if t.amount <= 0 || t.received.is_some_and(|r| r <= 0) {
        return fail("El monto tiene que ser mayor que cero.");
    }
    let (source, target) = (currency(tx, t.from)?, currency(tx, t.to)?);
    let (rate, base, arrived) = match (source.as_str(), target.as_str()) {
        ("base", "base") => (None, t.amount, t.amount),
        ("alt", "alt") => {
            let rate = need_rate(tx, t.day)?;
            (Some(rate), money::to_base(t.amount, rate), t.amount)
        }
        (from, _) => {
            let selling_alt = from == "alt";
            let arrived = match t.received {
                Some(r) => r,
                None if selling_alt => money::to_base(t.amount, need_rate(tx, t.day)?),
                None => money::from_base(t.amount, need_rate(tx, t.day)?),
            };
            let (base, alt) = if selling_alt { (arrived, t.amount) } else { (t.amount, arrived) };
            if arrived == 0 {
                return fail("El monto es muy pequeño para cambiarlo.");
            }
            (Some((alt as i128 * RATE_SCALE as i128 / base as i128) as i64), base, arrived)
        }
    };
    tx.execute(
        "insert into movements (day, kind, account_id, amount, rate, base_amount, to_account_id, to_amount)
         values (?, 'transfer', ?, ?, ?, ?, ?, ?)",
        params![t.day, t.from, t.amount, rate, base, t.to, arrived],
    )?;
    Ok(tx.last_insert_rowid())
}

/// Fija el saldo en lo que se contó. No es un ingreso ni un gasto.
pub fn count(tx: &Transaction, today: NaiveDate, account: i64, amount: i64) -> Result<i64> {
    currency(tx, account)?;
    tx.execute(
        "insert into movements (day, kind, account_id, amount, base_amount) values (?, 'count', ?, ?, 0)",
        params![today, account, amount],
    )?;
    Ok(tx.last_insert_rowid())
}

pub fn void(tx: &Transaction, id: i64) -> Result<()> {
    let changed = tx.execute(
        "update movements set voided_at = current_timestamp where id = ? and voided_at is null and kind <> 'count'",
        [id],
    )?;
    if changed == 0 {
        return fail("Eso ya estaba anulado o no se puede anular.");
    }
    Ok(())
}
