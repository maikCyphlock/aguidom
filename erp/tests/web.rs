//! El programa visto desde el navegador: acceso, formularios y pantallas.

use aguidom_erp::{db, demo, ops, web};
use axum::body::Body;
use axum::http::{Request, Response, StatusCode, header};
use http_body_util::BodyExt;
use rusqlite::Connection;
use tower::ServiceExt;

const HOST: &str = "erp.local";

struct Browser {
    shared: web::Shared,
    cookie: String,
}

impl Browser {
    fn new(db: Connection) -> Self {
        Self { shared: web::Shared::new(db), cookie: String::new() }
    }

    async fn send(&mut self, request: axum::http::request::Builder, body: String) -> Response<Body> {
        let request = request.header(header::HOST, HOST).header(header::COOKIE, &self.cookie).body(Body::from(body)).unwrap();
        let response = web::router(self.shared.clone()).oneshot(request).await.unwrap();
        if let Some(cookie) = response.headers().get(header::SET_COOKIE) {
            self.cookie = cookie.to_str().unwrap().split(';').next().unwrap().to_string();
        }
        response
    }

    async fn get(&mut self, path: &str) -> (StatusCode, String) {
        let response = self.send(Request::get(path), String::new()).await;
        let status = response.status();
        let body = response.into_body().collect().await.unwrap().to_bytes();
        (status, String::from_utf8_lossy(&body).into_owned())
    }

    async fn post(&mut self, path: &str, form: &str) -> StatusCode {
        let request = Request::post(path)
            .header(header::ORIGIN, format!("http://{HOST}"))
            .header(header::CONTENT_TYPE, "application/x-www-form-urlencoded");
        self.send(request, form.to_string()).await.status()
    }
}

async fn demo_browser() -> Browser {
    let mut db = db::open_in_memory().unwrap();
    demo::load(&mut db).unwrap();
    let mut b = Browser::new(db);
    assert_eq!(b.post("/empezar", "password=una-clave-larga").await, StatusCode::SEE_OTHER);
    b
}

#[tokio::test]
async fn nothing_is_visible_without_a_session() {
    let mut b = demo_browser().await;
    let session = std::mem::take(&mut b.cookie);
    for path in ["/", "/dinero", "/personas/1", "/ajustes/copia", "/dinero/exportar.csv?mes=2026-12"] {
        assert_eq!(b.get(path).await.0, StatusCode::SEE_OTHER, "{path}");
    }
    assert_eq!(b.post("/personas/nueva", "name=X").await, StatusCode::SEE_OTHER);
    assert_eq!(b.shared.db().query_row("select count(*) from people where name = 'X'", [], |r| r.get::<_, i64>(0)).unwrap(), 0);
    // Nadie puede volver a empezar y quedarse con el sistema.
    b.post("/empezar", "password=otra-clave-larga").await;
    assert!(b.cookie.is_empty());
    b.cookie = session;
    assert_eq!(b.get("/").await.0, StatusCode::OK);
    b.post("/salir", "").await;
    assert_eq!(b.get("/").await.0, StatusCode::SEE_OTHER);
}

#[tokio::test]
async fn wrong_passwords_are_slowed_down() {
    let mut b = demo_browser().await;
    b.cookie.clear();
    for _ in 0..5 {
        assert_eq!(b.post("/entrar", "password=mala").await, StatusCode::UNPROCESSABLE_ENTITY);
    }
    assert_eq!(b.post("/entrar", "password=una-clave-larga").await, StatusCode::UNPROCESSABLE_ENTITY);
    assert!(b.cookie.is_empty());
}

#[tokio::test]
async fn forms_from_other_sites_are_rejected() {
    let mut b = demo_browser().await;
    for origin in [Some("http://otro.sitio"), None] {
        let mut request = Request::post("/personas/nueva").header(header::CONTENT_TYPE, "application/x-www-form-urlencoded");
        if let Some(origin) = origin {
            request = request.header(header::ORIGIN, origin);
        }
        assert_eq!(b.send(request, "name=X".into()).await.status(), StatusCode::FORBIDDEN);
    }
}

#[tokio::test]
async fn every_screen_opens() {
    let mut b = demo_browser().await;
    for path in [
        "/", "/dinero", "/dinero?mes=2020-01", "/dinero?mes=nada", "/dinero/nuevo/entro", "/dinero/nuevo/salio?persona=1", "/dinero/pasar", "/dinero/3",
        "/inventario", "/inventario/nuevo", "/inventario/1", "/inventario/1/editar", "/inventario/1/contar", "/inventario/1/prestar",
        "/inventario/1/vender", "/inventario/3/vender", "/inventario/1/comprar", "/inventario/1/mover/meter", "/inventario/1/mover/sacar",
        "/personas", "/personas?tipo=1", "/personas?archivados=1", "/personas/nueva", "/personas/1", "/personas/6", "/personas/1/editar",
        "/asistencia", "/asistencia/1", "/ajustes", "/ajustes/negocio", "/ajustes/tasa", "/ajustes/clave", "/ajustes/cuentas",
        "/ajustes/grupos/1", "/ajustes/listas/ingresos", "/ajustes/listas/gastos", "/ajustes/listas/tipos", "/ajustes/listas/datos",
        "/ajustes/listas/grupos", "/ajustes/copia", "/dinero/exportar.csv?mes=2026-12", "/app.css", "/app.js", "/archivo.woff2",
    ] {
        assert_eq!(b.get(path).await.0, StatusCode::OK, "{path}");
    }
    assert_eq!(b.get("/personas/999").await.0, StatusCode::UNPROCESSABLE_ENTITY);
}

#[tokio::test]
async fn sells_once_even_with_a_double_tap_and_voids_both_sides() {
    let mut b = demo_browser().await;
    let look = |b: &Browser| {
        let db = b.shared.db();
        (erp_inventory::stock(&db, 1).unwrap(), erp_treasury::accounts(&db).unwrap()[0].balance)
    };
    let (stock, cash) = look(&b);
    let form = "token=abc&quantity=2&account=1&category=3";
    for _ in 0..2 {
        assert_eq!(b.post("/inventario/1/vender", form).await, StatusCode::SEE_OTHER);
    }
    assert_eq!(look(&b), (stock - 2, cash + 2400));
    let id: i64 = b.shared.db().query_row("select max(id) from movements", [], |r| r.get(0)).unwrap();
    assert_eq!(b.post(&format!("/dinero/{id}/anular"), "").await, StatusCode::SEE_OTHER);
    assert_eq!(look(&b), (stock, cash));
    // Un monto que no se entiende no se guarda como cero.
    assert_eq!(b.post("/dinero/nuevo/entro", "token=d&amount=12x&account=1&category=1").await, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(look(&b), (stock, cash));
}

#[tokio::test]
async fn text_is_escaped_and_the_backup_has_no_password() {
    let mut b = demo_browser().await;
    b.post("/personas/nueva", "name=%3Cscript%3Ealert(1)%3C%2Fscript%3E").await;
    let (_, page) = b.get("/personas").await;
    assert!(!page.contains("<script>alert") && page.contains("&lt;script&gt;alert"));
    let hash: String = b.shared.db().query_row("select password_hash from owner", [], |r| r.get(0)).unwrap();
    let (_, copy) = b.get("/ajustes/copia").await;
    assert!(copy.starts_with("SQLite format 3") && copy.contains("Camiseta") && !copy.contains(&hash));
}

#[tokio::test]
async fn a_module_can_be_turned_off() {
    let mut b = demo_browser().await;
    let settings = "business=Club&people_label=Personas&base_symbol=%24&alt_symbol=Bs.&module_stock=1";
    assert_eq!(b.post("/ajustes/negocio", settings).await, StatusCode::SEE_OTHER);
    let (_, home) = b.get("/").await;
    assert!(!home.contains("/dinero") && home.contains("/inventario"));
    assert_eq!(b.post("/dinero/nuevo/entro", "token=e&amount=5&account=1&category=1").await, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(b.post("/inventario/1/mover/sacar", "token=f&quantity=1").await, StatusCode::SEE_OTHER);
    assert_eq!(erp_inventory::stock(&b.shared.db(), 1).unwrap(), 19);
}

#[test]
fn rates_come_from_the_official_source_and_yours_wins() {
    let json = serde_json::json!([{ "fecha": "2026-12-23T00:00:00", "promedio": 948.97 }, { "fecha": "x" }, { "fecha": "2026-12-22", "promedio": null, "venta": 940.5 }]);
    let read = aguidom_erp::rates::read(&json);
    assert_eq!(read.iter().map(|r| r.1).collect::<Vec<_>>(), [9_489_700, 9_405_000]);
    let mut db = db::open_in_memory().unwrap();
    demo::load(&mut db).unwrap();
    let day = "2020-05-01".parse().unwrap();
    ops::save_rate(&db, day, 30_000, "manual").unwrap();
    ops::save_rate(&db, day, 20_000, "auto").unwrap();
    assert_eq!(erp_treasury::rate_on(&db, day).unwrap().unwrap().rate, 30_000);
    assert!(erp_treasury::rate_on(&db, "2020-05-20".parse().unwrap()).unwrap().is_none());
}
