//! Quién puede entrar. Una sola persona dueña, con contraseña.

use super::*;
use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::Argon2;
use axum::extract::{Request, State};
use axum::http::{HeaderMap, Method};
use axum::middleware::Next;
use chrono::Utc;
use rusqlite::{OptionalExtension, params};
use sha2::{Digest, Sha256};
use std::time::{Duration, Instant};

const DAYS: i64 = 30;
const MIN_PASSWORD: usize = 8;

#[derive(Default)]
pub struct Attempts {
    failed: u32,
    until: Option<Instant>,
}

pub fn random_hex() -> String {
    rand::random::<[u8; 32]>().iter().map(|b| format!("{b:02x}")).collect()
}

fn digest(text: &str) -> String {
    Sha256::digest(text).iter().map(|b| format!("{b:02x}")).collect()
}

fn cookie(headers: &HeaderMap) -> Option<&str> {
    let all = headers.get(header::COOKIE)?.to_str().ok()?;
    all.split(';').find_map(|c| c.trim().strip_prefix("erp="))
}

fn owner_hash(db: &Connection) -> Result<Option<String>> {
    Ok(db.query_row("select password_hash from owner", [], |r| r.get(0)).optional()?)
}

pub fn set_password(db: &Connection, password: &str) -> Result<()> {
    if password.chars().count() < MIN_PASSWORD {
        return fail("La contraseña necesita al menos 8 letras o números.");
    }
    let salt = SaltString::encode_b64(&rand::random::<[u8; 16]>()).expect("16 bytes son una sal válida");
    let hash = Argon2::default().hash_password(password.as_bytes(), &salt).expect("parámetros por defecto").to_string();
    db.execute("insert into owner values (1, ?) on conflict (id) do update set password_hash = excluded.password_hash", [hash])?;
    // Cambiar la clave cierra las demás sesiones.
    db.execute("delete from sessions", [])?;
    Ok(())
}

pub fn password_is(db: &Connection, password: &str) -> Result<bool> {
    let Some(stored) = owner_hash(db)? else { return Ok(false) };
    Ok(PasswordHash::new(&stored).is_ok_and(|h| Argon2::default().verify_password(password.as_bytes(), &h).is_ok()))
}

pub fn open(db: &Connection) -> Result<Response> {
    let secret = random_hex();
    let now = Utc::now().timestamp();
    db.execute("delete from sessions where expires_at < ?", [now])?;
    db.execute("insert into sessions values (?, ?)", params![digest(&secret), now + DAYS * 86_400])?;
    let value = format!("erp={secret}; Path=/; HttpOnly; SameSite=Strict; Max-Age={}", DAYS * 86_400);
    Ok(([(header::SET_COOKIE, value)], Redirect::to("/")).into_response())
}

/// Sin sesión no se ve nada.
pub async fn guard(State(shared): State<Shared>, request: Request, next: Next) -> Response {
    let target = (|| -> Result<Option<&str>> {
        let db = shared.db();
        if owner_hash(&db)?.is_none() {
            return Ok(Some("/empezar"));
        }
        let Some(secret) = cookie(request.headers()) else { return Ok(Some("/entrar")) };
        let live: bool = db.query_row(
            "select exists (select 1 from sessions where token_hash = ? and expires_at > ?)",
            params![digest(secret), Utc::now().timestamp()],
            |r| r.get(0),
        )?;
        Ok((!live).then_some("/entrar"))
    })();
    match target {
        Ok(None) => next.run(request).await,
        Ok(Some(path)) => Redirect::to(path).into_response(),
        Err(e) => Failure(e).into_response(),
    }
}

/// Rechaza formularios enviados desde otra página y fija las cabeceras de seguridad.
pub async fn protect(request: Request, next: Next) -> Response {
    let headers = request.headers();
    if request.method() != Method::GET && request.method() != Method::HEAD {
        let text = |name| headers.get(name).and_then(|v: &HeaderValue| v.to_str().ok());
        let origin = text(header::ORIGIN).and_then(|o| o.split_once("://")).map(|(_, host)| host);
        if origin.is_none() || origin != text(header::HOST) {
            return (StatusCode::FORBIDDEN, "Formulario rechazado: no viene de esta página.").into_response();
        }
    }
    let mut response = next.run(request).await;
    for (name, value) in [
        (header::CONTENT_SECURITY_POLICY, "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"),
        (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        (header::REFERRER_POLICY, "same-origin"),
        (header::CACHE_CONTROL, "no-cache, private"),
    ] {
        response.headers_mut().insert(name, HeaderValue::from_static(value));
    }
    response
}

pub async fn setup_form(State(shared): State<Shared>) -> Reply<Response> {
    let db = shared.db();
    if owner_hash(&db)?.is_some() {
        return Ok(Redirect::to("/").into_response());
    }
    let ready = !db::setting(&db, "business")?.is_empty();
    Ok(bare("Empezar", html! {
        form.welcome method="post" {
            h1 { "Empecemos" }
            @if !ready {
                (field("business", "¿Cómo se llama?", ""))
                fieldset.choices {
                    legend { "¿Qué es?" }
                    @for (i, p) in db::PRESETS.iter().enumerate() {
                        label.choice { input type="radio" name="preset" value=(p.key) checked[i == 0]; span { (p.label) } }
                    }
                }
            }
            label.field {
                span { "Crea tu contraseña" }
                input type="password" name="password" minlength=(MIN_PASSWORD) autocomplete="new-password" required;
                small { "8 o más letras o números" }
            }
            (submit("Empezar"))
        }
    }).into_response())
}

pub async fn setup(State(shared): State<Shared>, form: Form) -> Reply<Response> {
    let f = Fields(form.0);
    let mut db = shared.db();
    let tx = db.transaction()?;
    if owner_hash(&tx)?.is_some() {
        return Ok(Redirect::to("/entrar").into_response());
    }
    if db::setting(&tx, "business")?.is_empty() {
        let business = f.required("business", "Escribe el nombre.")?;
        let preset = db::PRESETS.iter().find(|p| p.key == f.text("preset")).unwrap_or(&db::PRESETS[0]);
        db::seed(&tx, preset, business)?;
    }
    set_password(&tx, f.0.get("password").map_or("", |p| p))?;
    let response = open(&tx)?;
    tx.commit()?;
    Ok(response)
}

pub async fn login_form(State(shared): State<Shared>) -> Reply<Response> {
    let db = shared.db();
    if owner_hash(&db)?.is_none() {
        return Ok(Redirect::to("/empezar").into_response());
    }
    Ok(bare("Entrar", html! {
        form.welcome method="post" {
            h1 { (db::setting(&db, "business")?) }
            label.field { span { "Contraseña" } input type="password" name="password" autocomplete="current-password" required autofocus; }
            (submit("Entrar"))
        }
    }).into_response())
}

pub async fn login(State(shared): State<Shared>, form: Form) -> Reply<Response> {
    let f = Fields(form.0);
    // El candado se mantiene durante la prueba: los intentos van de uno en uno.
    let mut attempts = shared.login.lock().unwrap_or_else(|e| e.into_inner());
    if attempts.until.is_some_and(|t| t > Instant::now()) {
        return fail("Demasiados intentos. Espera un minuto.");
    }
    let db = shared.db();
    if !password_is(&db, f.0.get("password").map_or("", |p| p))? {
        attempts.failed += 1;
        if attempts.failed >= 5 {
            *attempts = Attempts { failed: 0, until: Some(Instant::now() + Duration::from_secs(60)) };
        }
        return fail("Esa no es la contraseña.");
    }
    *attempts = Attempts::default();
    Ok(open(&db)?)
}

pub async fn logout(State(shared): State<Shared>, headers: HeaderMap) -> Reply<Response> {
    if let Some(secret) = cookie(&headers) {
        shared.db().execute("delete from sessions where token_hash = ?", [digest(secret)])?;
    }
    Ok(([(header::SET_COOKIE, "erp=; Path=/; Max-Age=0")], Redirect::to("/entrar")).into_response())
}
