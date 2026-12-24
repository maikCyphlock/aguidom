//! Un Postgres temporal con las migraciones aplicadas. Se borra al terminar.
use postgres::{Client, NoTls, SimpleQueryMessage};
use std::{
    fs,
    path::PathBuf,
    process::{Command, Stdio},
    sync::atomic::{AtomicU32, Ordering},
};

pub const ADMIN: &str = "admin";
pub const METODO: &str = "00000000-0000-0000-0000-000000000001";

pub struct Base {
    bin: PathBuf,
    dir: PathBuf,
}

impl Base {
    pub fn nueva() -> Self {
        static N: AtomicU32 = AtomicU32::new(0);
        let bin = std::env::var("PG_BIN").unwrap_or_else(|_| {
            let o = Command::new("pg_config").arg("--bindir").output().expect("falta pg_config o PG_BIN");
            String::from_utf8(o.stdout).unwrap().trim().to_string()
        });
        let dir = std::env::temp_dir().join(format!(
            "aguidom-{}-{}",
            std::process::id(),
            N.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&dir).unwrap();
        let base = Base { bin: bin.into(), dir };
        let datos = base.dir.join("db");
        let d = datos.to_str().unwrap();
        base.correr("initdb", &["-D", d, "-U", "postgres", "-E", "UTF8", "-A", "trust", "--no-sync"]);
        let opciones = format!("-c listen_addresses='' -c fsync=off -k {}", base.dir.display());
        let registro = base.dir.join("registro");
        base.correr("pg_ctl", &["-D", d, "-o", &opciones, "-l", registro.to_str().unwrap(), "-w", "start"]);

        let raiz = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..");
        let mut c = base.conectar("postgres");
        c.batch_execute(&fs::read_to_string(raiz.join("tests/db/stubs.sql")).unwrap()).unwrap();
        let mut migraciones: Vec<_> =
            fs::read_dir(raiz.join("migrations")).unwrap().map(|f| f.unwrap().path()).collect();
        migraciones.sort();
        for m in migraciones {
            let sql = fs::read_to_string(&m).unwrap();
            base.conectar("migrator").batch_execute(&sql).unwrap_or_else(|e| panic!("{}: {e}", m.display()));
        }
        // El modelo decide qué día es.
        c.batch_execute(
            "create or replace function club_today() returns date
               language sql stable security definer set search_path = '' as
               $$ select current_setting('prueba.hoy')::date $$;
             insert into auth.\"user\" values ('admin', 'Admin', 'admin@example.com', true, now(), now());
             insert into admins values ('admin');",
        )
        .unwrap();
        c.batch_execute(&format!("insert into payment_methods (id, name) values ('{METODO}', 'prueba')"))
        .unwrap();
        base
    }

    pub fn conectar(&self, usuario: &str) -> Client {
        let c = format!("host={} user={usuario} dbname=postgres", self.dir.display());
        Client::connect(&c, NoTls).unwrap()
    }

    fn correr(&self, programa: &str, args: &[&str]) {
        let s = Command::new(self.bin.join(programa)).args(args).stdout(Stdio::null()).status().unwrap();
        assert!(s.success(), "{programa} falló (Postgres no corre como root)");
    }
}

impl Drop for Base {
    fn drop(&mut self) {
        let d = self.dir.join("db");
        let _ = Command::new(self.bin.join("pg_ctl"))
            .args(["-D", d.to_str().unwrap(), "-m", "immediate", "stop"])
            .stdout(Stdio::null())
            .status();
        let _ = fs::remove_dir_all(&self.dir);
    }
}

/// Primera columna de la primera fila, como texto.
pub fn uno(c: &mut Client, sql: &str) -> Result<String, postgres::Error> {
    Ok(c.simple_query(sql)?
        .into_iter()
        .find_map(|m| match m {
            SimpleQueryMessage::Row(r) => Some(r.get(0).unwrap_or("").to_string()),
            _ => None,
        })
        .unwrap_or_default())
}

pub fn mensaje(e: &postgres::Error) -> String {
    e.as_db_error().map_or_else(|| e.to_string(), |d| d.message().to_string())
}

/// Ejecuta como el rol indicado, igual que lo haría la aplicación.
/// Si falla, no deja rastro. Exige una transacción abierta.
pub fn como(c: &mut Client, rol: &str, sql: &str) -> Result<String, String> {
    let uid = if rol == "authenticated" { ADMIN } else { "" };
    c.batch_execute(&format!("savepoint paso; set local request.uid = '{uid}'; set local role {rol}")).unwrap();
    match uno(c, sql) {
        Ok(v) => {
            c.batch_execute("reset role; release paso").unwrap();
            Ok(v)
        }
        Err(e) => {
            c.batch_execute("rollback to paso; release paso").unwrap();
            Err(mensaje(&e))
        }
    }
}

pub fn admin(c: &mut Client, sql: &str) -> Result<String, String> {
    como(c, "authenticated", sql)
}
