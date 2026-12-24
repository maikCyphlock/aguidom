//! Dinero en enteros: nunca se usa coma flotante para guardar ni sumar.

/// Decimales con que se guarda la tasa (948,9700 -> 9_489_700).
pub const RATE_SCALE: i64 = 10_000;

/// Lee un número como lo escribe la gente: `14.234,50`, `14234,5`, `15.5`, `1.500`.
/// Devuelve el valor multiplicado por 10^`decimals`, o `None` si es ambiguo o inválido.
pub fn parse_decimal(text: &str, decimals: usize) -> Option<i64> {
    let clean: String = text.chars().filter(|c| !c.is_whitespace()).collect();
    if clean.is_empty() || !clean.chars().all(|c| c.is_ascii_digit() || c == '.' || c == ',') {
        return None;
    }
    let decimal_at = match (clean.rfind('.'), clean.rfind(',')) {
        (Some(dot), Some(comma)) => Some(dot.max(comma)),
        (None, Some(comma)) => Some(comma),
        // Un punto seguido de tres cifras separa miles: 1.500 son mil quinientos.
        (Some(dot), None) if clean.len() - dot - 1 == 3 => None,
        (Some(dot), None) => Some(dot),
        (None, None) => None,
    };
    let (whole, fraction) = match decimal_at {
        Some(at) => (&clean[..at], &clean[at + 1..]),
        None => (&clean[..], ""),
    };
    let separator = if decimal_at.is_some_and(|at| clean.as_bytes()[at] == b'.') { ',' } else { '.' };
    let mut groups = whole.split(separator);
    let first = groups.next()?;
    let rest: Vec<&str> = groups.collect();
    let digits = |s: &str| s.chars().all(|c| c.is_ascii_digit());
    if first.is_empty() || !digits(first) || fraction.len() > decimals {
        return None;
    }
    if !rest.is_empty() && (first.len() > 3 || first == "0" || rest.iter().any(|g| g.len() != 3 || !digits(g))) {
        return None;
    }
    format!("{first}{}{fraction:0<decimals$}", rest.concat()).parse().ok()
}

/// Escribe un valor guardado con `decimals` decimales, sin los decimales si son cero.
pub fn format_decimal(value: i64, decimals: u32) -> String {
    let scale = 10u64.pow(decimals);
    let (whole, fraction) = (value.unsigned_abs() / scale, value.unsigned_abs() % scale);
    let digits = whole.to_string();
    let mut out = String::new();
    if value < 0 {
        out.push('-');
    }
    for (i, c) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i) % 3 == 0 {
            out.push('.');
        }
        out.push(c);
    }
    if fraction > 0 {
        out.push_str(&format!(",{fraction:0width$}", width = decimals as usize));
    }
    out
}

fn divide(n: i128, d: i128) -> i64 {
    let half = if n < 0 { -d / 2 } else { d / 2 };
    i64::try_from((n + half) / d).unwrap_or(i64::MAX)
}

/// De la segunda moneda (bolívares) a la principal (dólares).
pub fn to_base(amount: i64, rate: i64) -> i64 {
    divide(amount as i128 * RATE_SCALE as i128, rate as i128)
}

/// De la moneda principal (dólares) a la segunda (bolívares).
pub fn from_base(amount: i64, rate: i64) -> i64 {
    divide(amount as i128 * rate as i128, RATE_SCALE as i128)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_numbers_the_way_people_write_them() {
        for (text, cents) in [
            ("15", 1500), ("15,5", 1550), ("15.50", 1550), ("14.234,50", 1_423_450), ("14,234.50", 1_423_450),
            ("1.500", 150_000), ("1.234.567", 123_456_700), (" 7 680 ", 768_000), ("0,05", 5),
        ] {
            assert_eq!(parse_decimal(text, 2), Some(cents), "{text}");
        }
        for text in ["", "abc", "-5", "1,234", "0.500", "1.23.456", ",5", "1,2,3", "12.3456,7", "99999999999999999999"] {
            assert_eq!(parse_decimal(text, 2), None, "{text}");
        }
        assert_eq!(parse_decimal("948,97", 4), Some(9_489_700));
    }

    #[test]
    fn formats_and_converts() {
        assert_eq!(format_decimal(1_423_450, 2), "14.234,50");
        assert_eq!(format_decimal(-1500, 2), "-15");
        assert_eq!(format_decimal(9_489_700, 4), "948,9700");
        assert_eq!(from_base(1500, 9_489_700), 1_423_455);
        assert_eq!(to_base(1_423_455, 9_489_700), 1500);
    }
}
