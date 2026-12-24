use aguidom_erp::{db, demo, rates, web};
use std::path::PathBuf;

const HELP: &str = "aguidom-erp [--db ARCHIVO] [--direccion IP:PUERTO] [--demo]

  --db         archivo de datos (por defecto: erp.db)
  --direccion  dónde escucha (por defecto: 127.0.0.1:4600, solo esta computadora)
  --demo       carga datos inventados en una base vacía (por defecto: demo.db)";

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let (mut path, mut address, mut with_demo) = (None, "127.0.0.1:4600".to_string(), false);
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--db" => path = Some(PathBuf::from(args.next().ok_or(HELP)?)),
            "--direccion" => address = args.next().ok_or(HELP)?,
            "--demo" => with_demo = true,
            _ => {
                println!("{HELP}");
                return Ok(());
            }
        }
    }
    let path = path.unwrap_or_else(|| if with_demo { "demo.db" } else { "erp.db" }.into());
    let mut db = db::open(&path)?;
    if with_demo && db::setting(&db, "business")?.is_empty() {
        demo::load(&mut db)?;
    }
    let shared = web::Shared::new(db);
    rates::keep_updated(shared.clone());
    let listener = tokio::net::TcpListener::bind(&address).await?;
    println!("Listo. Abre http://{address} (datos en {})", path.display());
    axum::serve(listener, web::router(shared))
        .with_graceful_shutdown(async { drop(tokio::signal::ctrl_c().await) })
        .await?;
    Ok(())
}
