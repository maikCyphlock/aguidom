//! Base de datos: un solo archivo SQLite. Cada módulo trae sus tablas; aquí van las del programa.

use erp_kernel::{Result, migrate};
use rusqlite::{Connection, OptionalExtension, params};
use std::path::Path;

const SCHEMA: &[&str] = &["
create table settings (key text primary key, value text not null) strict;
create table owner (id integer primary key check (id = 1), password_hash text not null) strict;
create table sessions (token_hash text primary key, expires_at integer not null) strict;

create table roles (
  id integer primary key, name text not null unique, active integer not null default 1
) strict;
create table people (
  id integer primary key,
  name text not null check (trim(name) <> ''),
  phone text not null default '',
  role_id integer references roles (id),
  notes text not null default '',
  active integer not null default 1
) strict;
-- Datos propios de cada negocio: talla, cédula, categoría...
create table custom_fields (
  id integer primary key, name text not null unique, active integer not null default 1
) strict;
create table custom_values (
  field_id integer not null references custom_fields (id),
  person_id integer not null references people (id),
  value text not null,
  primary key (field_id, person_id)
) strict;

-- Lo que une a los módulos: qué anotó cada operación en cada uno.
create table operations (
  id integer primary key,
  -- Código del formulario: un doble toque no se guarda dos veces.
  form text not null unique,
  movement_id integer unique,
  stock_move_id integer unique,
  check (movement_id is not null or stock_move_id is not null)
) strict;
create table item_prices (
  item_id integer primary key, price integer not null check (price > 0)
) strict;
"];

pub fn open(path: &Path) -> Result<Connection> {
    prepare(Connection::open(path)?)
}

pub fn open_in_memory() -> Result<Connection> {
    prepare(Connection::open_in_memory()?)
}

fn prepare(mut db: Connection) -> Result<Connection> {
    db.execute_batch("pragma journal_mode = wal; pragma foreign_keys = on; pragma busy_timeout = 5000;")?;
    migrate(&mut db, "app", SCHEMA)?;
    erp_treasury::install(&mut db)?;
    erp_inventory::install(&mut db)?;
    erp_attendance::install(&mut db)?;
    Ok(db)
}

pub fn setting(db: &Connection, key: &str) -> Result<String> {
    let value = db.query_row("select value from settings where key = ?", [key], |r| r.get(0)).optional()?;
    Ok(value.unwrap_or_default())
}

pub fn set_setting(db: &Connection, key: &str, value: &str) -> Result<()> {
    db.execute(
        "insert into settings values (?, ?) on conflict (key) do update set value = excluded.value",
        params![key, value],
    )?;
    Ok(())
}

pub struct Preset {
    pub key: &'static str,
    pub label: &'static str,
    people_label: &'static str,
    roles: &'static [&'static str],
    income: &'static [&'static str],
    expense: &'static [&'static str],
    fields: &'static [&'static str],
    modules: &'static [&'static str],
}

/// Puntos de partida. Todo lo que cargan se cambia después en Ajustes.
pub const PRESETS: &[Preset] = &[
    Preset {
        key: "club",
        label: "Club deportivo",
        people_label: "Personas",
        roles: &["Atleta", "Representante", "Entrenador", "Proveedor"],
        income: &["Mensualidades", "Inscripciones", "Ventas", "Patrocinio", "Eventos", "Otros"],
        expense: &["Entrenadores", "Equipos", "Uniformes", "Viajes", "Pista", "Otros"],
        fields: &["Talla", "Categoría"],
        modules: &["money", "stock", "attendance"],
    },
    Preset {
        key: "general",
        label: "Otro negocio",
        people_label: "Contactos",
        roles: &["Cliente", "Proveedor", "Empleado"],
        income: &["Ventas", "Servicios", "Otros"],
        expense: &["Compras", "Sueldos", "Alquiler", "Servicios", "Otros"],
        fields: &[],
        modules: &["money", "stock"],
    },
];

pub fn seed(db: &Connection, preset: &Preset, business: &str) -> Result<()> {
    for (key, value) in [
        ("business", business),
        ("people_label", preset.people_label),
        ("base_symbol", "$"),
        ("alt_symbol", "Bs."),
        ("utc_offset", "-04:00"),
        ("rate_auto", "1"),
    ] {
        set_setting(db, key, value)?;
    }
    for module in preset.modules {
        set_setting(db, &format!("module_{module}"), "1")?;
    }
    for name in preset.roles {
        db.execute("insert into roles (name) values (?)", [name])?;
    }
    for name in preset.fields {
        db.execute("insert into custom_fields (name) values (?)", [name])?;
    }
    for (kind, names) in [("in", preset.income), ("out", preset.expense)] {
        for name in names {
            db.execute("insert into categories (name, kind) values (?, ?)", [name, &kind])?;
        }
    }
    db.execute_batch("insert into accounts (name, currency) values ('Efectivo', 'base'), ('Banco', 'alt')")?;
    Ok(())
}
