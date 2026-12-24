use super::*;
use axum::extract::State;

pub async fn show(State(shared): State<Shared>) -> Page {
    let db = shared.db();
    let symbols = Symbols::load(&db)?;
    let today = ops::today(&db)?;
    let accounts = erp_treasury::accounts(&db)?;
    let rate = erp_treasury::rate_on(&db, today)?;
    // Sin tasa, los bolívares se ven en su cuenta pero no se suman: se avisa.
    let mut total = 0;
    let mut missing = false;
    for a in &accounts {
        match (a.currency.as_str(), &rate) {
            ("alt", Some(r)) => total += money::to_base(a.balance, r.rate),
            ("alt", None) => missing |= a.balance != 0,
            _ => total += a.balance,
        }
    }
    let (income, expense) = erp_treasury::totals(&db, today.with_day(1).unwrap(), today)?;
    let largest = income.max(expense).max(1);
    let has_money = ops::is_on(&db, "money")?;
    let has_stock = ops::is_on(&db, "stock")?;
    let has_roll = ops::is_on(&db, "attendance")?;
    let (low, lent) = if has_stock { (stock::low(&db)?, stock::loans(&db, None)?) } else { Default::default() };

    page(&db, "/", "Inicio", html! {
        @if has_money {
        section.widget {
            span.widget__label { "Tienes" }
            strong.widget__total { (symbols.base(total)) }
            @if missing { a.widget__warn href="/ajustes/tasa" { "Falta la tasa para sumar los " (symbols.alt) } }
            ul.widget__accounts {
                @for a in &accounts { li { span { (a.name) } b { (symbols.write(a.balance, &a.currency)) } } }
            }
        }
        section.widget {
            span.widget__label { (MONTHS[today.month0() as usize]) }
            div.bars {
                span { "Entró" } meter.bar.bar--in min="0" max=(largest) value=(income) {} b { (symbols.base(income)) }
                span { "Salió" } meter.bar.bar--out min="0" max=(largest) value=(expense) {} b { (symbols.base(expense)) }
            }
        }
        }
        div.actions {
            @if has_money {
                a.action.action--in href="/dinero/nuevo/entro" { (icon("in")) "Entró dinero" }
                a.action.action--out href="/dinero/nuevo/salio" { (icon("out")) "Salió dinero" }
            }
            @if has_stock { a.action href="/inventario" { (icon("box")) "Inventario" } }
            @if has_roll { a.action href="/asistencia" { (icon("check")) "Pasar lista" } }
        }
        @if !low.is_empty() || !lent.is_empty() {
            h2 { "Pendiente" }
            div.list {
                @for (id, name, quantity) in &low {
                    (row(&format!("/inventario/{id}"), name, "Hay que reponer", html! { span.tag.tag--warn { "Quedan " (quantity) } }))
                }
                @for l in &lent {
                    (row(&format!("/inventario/{}", l.item), &l.person_name, &l.item_name, html! { span.tag { "Prestado: " (l.quantity) } }))
                }
            }
        }
    })
}
