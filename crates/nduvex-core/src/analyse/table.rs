//! Reading chosen columns as trimmed text, with missing values as `None`.
//! Shared by the analyses that work row by row on a few columns.

use std::collections::HashSet;

use super::compare::cell;
use crate::ingest::{self, IngestOptions, Source};
use crate::profile::token::{self, Token};
use crate::{NduError, Result};

/// The chosen columns, in the order asked, one entry per row.
pub struct Columns {
    pub values: Vec<Vec<Option<String>>>,
    pub rows: usize,
}

/// Read `names` from the source; a name may repeat or be absent from the
/// list. Fails when a column does not exist.
pub fn read(
    source: &Source,
    opts: &IngestOptions,
    names: &[&str],
    missing_tokens: &[String],
) -> Result<Columns> {
    let ing = ingest::peek(source, opts)?;
    let all: Vec<String> = ing
        .schema
        .fields()
        .iter()
        .map(|f| f.name().clone())
        .collect();
    let idx: Vec<usize> = names
        .iter()
        .map(|n| {
            all.iter()
                .position(|x| x == n)
                .ok_or_else(|| NduError::InvalidInput(format!("no column named '{n}'")))
        })
        .collect::<Result<_>>()?;
    let miss: HashSet<String> = missing_tokens.iter().cloned().collect();
    let mut values: Vec<Vec<Option<String>>> = vec![Vec::new(); names.len()];
    let mut rows = 0;
    let mut s = String::new();
    for batch in ing.batches {
        let batch = batch?;
        let cols = batch.columns();
        for i in 0..batch.num_rows() {
            for (k, &ci) in idx.iter().enumerate() {
                values[k].push(cell(&cols[ci], i, &mut s, &miss).map(str::to_string));
            }
            rows += 1;
        }
    }
    Ok(Columns { values, rows })
}

/// A cell as a number, when it is one.
pub fn number(v: &Option<String>) -> Option<f64> {
    match token::classify(v.as_deref()?) {
        Token::Integer(x) => Some(x as f64),
        Token::Float(x) if x.is_finite() => Some(x),
        _ => None,
    }
}

/// A cell as a day count since 1970-01-01, when it is a date or date-time.
pub fn day(v: &Option<String>) -> Option<f64> {
    let t = v.as_deref()?;
    let d = t.get(..10)?;
    let b = d.as_bytes();
    if b.len() != 10 || b[4] != b'-' || b[7] != b'-' {
        return None;
    }
    let y: i64 = d[..4].parse().ok()?;
    let m: i64 = d[5..7].parse().ok()?;
    let dd: i64 = d[8..10].parse().ok()?;
    if !(1..=12).contains(&m) || !(1..=31).contains(&dd) {
        return None;
    }
    // Days from civil (Howard Hinnant's algorithm).
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + dd - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    Some((era * 146_097 + doe - 719_468) as f64)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn days() {
        assert_eq!(day(&Some("1970-01-01".into())), Some(0.0));
        assert_eq!(day(&Some("2024-03-01T10:00".into())), Some(19783.0));
        assert!(day(&Some("2024-02-28x".into())).is_some());
        assert_eq!(day(&Some("01/02/2024".into())), None);
    }
}
