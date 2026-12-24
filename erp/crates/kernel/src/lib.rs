//! Lo que comparten los módulos: errores, números y esquema. Sin reglas de negocio.

pub mod money;

use chrono::NaiveDate;
use rusqlite::Connection;

#[derive(Debug)]
pub enum Error {
    /// Algo que la persona puede corregir. El texto se le muestra tal cual.
    User(String),
    Db(rusqlite::Error),
}
impl From<rusqlite::Error> for Error {
    fn from(e: rusqlite::Error) -> Self {
        Error::Db(e)
    }
}
impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        match self {
            Error::User(message) => f.write_str(message),
            Error::Db(e) => e.fmt(f),
        }
    }
}
impl std::error::Error for Error {}
pub type Result<T> = std::result::Result<T, Error>;

pub fn fail<T>(message: impl Into<String>) -> Result<T> {
    Err(Error::User(message.into()))
}

pub fn check_day(day: NaiveDate, today: NaiveDate) -> Result<()> {
    if day > today {
        return fail("Esa fecha todavía no ha llegado.");
    }
    Ok(())
}

/// Lleva las tablas de un módulo a su última versión. Cada módulo tiene la suya.
/// No editar una entrada ya publicada: agregar otra al final.
pub fn migrate(db: &mut Connection, module: &str, steps: &[&str]) -> Result<()> {
    let tx = db.transaction()?;
    tx.execute_batch("create table if not exists module_versions (module text primary key, version integer not null) strict")?;
    tx.execute("insert or ignore into module_versions values (?, 0)", [module])?;
    let done: usize = tx.query_row("select version from module_versions where module = ?", [module], |r| r.get(0))?;
    for sql in steps.iter().skip(done) {
        tx.execute_batch(sql)?;
    }
    tx.execute("update module_versions set version = max(version, ?) where module = ?", rusqlite::params![steps.len(), module])?;
    tx.commit()?;
    Ok(())
}
