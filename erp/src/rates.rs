//! Tasa oficial del BCV, de la misma fuente que usa el portal de pagos.

use crate::{db, ops, web::Shared};
use chrono::NaiveDate;
use erp_kernel::money::RATE_SCALE;
use std::time::Duration;

const SOURCE: &str = "https://ve.dolarapi.com/v1/historicos/dolares/oficial";

pub fn read(json: &serde_json::Value) -> Vec<(NaiveDate, i64)> {
    json.as_array()
        .into_iter()
        .flatten()
        .filter_map(|q| {
            let day = q["fecha"].as_str()?.get(..10)?.parse().ok()?;
            let rate = q["promedio"].as_f64().or(q["venta"].as_f64())?;
            Some((day, (rate * RATE_SCALE as f64).round() as i64))
        })
        .filter(|(_, rate)| *rate > 0)
        .collect()
}

fn update(shared: &Shared) -> Result<(), Box<dyn std::error::Error>> {
    if db::setting(&shared.db(), "rate_auto")? != "1" || !ops::is_on(&shared.db(), "money")? {
        return Ok(());
    }
    let url = std::env::var("ERP_RATES_URL").unwrap_or_else(|_| SOURCE.into());
    let agent: ureq::Agent = ureq::Agent::config_builder().timeout_global(Some(Duration::from_secs(15))).build().into();
    let quotes = read(&agent.get(&url).call()?.body_mut().read_json()?);
    let mut db = shared.db();
    let tx = db.transaction()?;
    for (day, rate) in quotes {
        erp_treasury::save_rate(&tx, day, rate, "auto")?;
    }
    tx.commit()?;
    Ok(())
}

/// Actualiza al arrancar y cada tres horas. Sin internet, el ERP sigue con la última tasa.
pub fn keep_updated(shared: Shared) {
    std::thread::spawn(move || {
        loop {
            let wait = match update(&shared) {
                Ok(()) => 3 * 3600,
                Err(e) => {
                    eprintln!("No se pudo traer la tasa: {e}");
                    300
                }
            };
            std::thread::sleep(Duration::from_secs(wait));
        }
    });
}
