//! The typed view (Phase 2): each column cast to the type the researcher
//! accepted, as real typed columns. Cells that do not parse are never
//! dropped silently: they become missing in the typed column and their raw
//! text is kept beside it in `<column>__raw`, and the report counts them.
//! The view is a pure function of the file and the accepted types.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::Arc;

use arrow::array::{ArrayRef, BooleanArray, Date32Array, Float64Array, Int64Array, StringArray};
use arrow::datatypes::{DataType, Field, Schema};
use arrow::record_batch::RecordBatch;
use serde::{Deserialize, Serialize};

use crate::ingest::{IngestOptions, Source};
use crate::profile::token::{self, civil_from_days, Token};
use crate::{NduError, Result};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    Number,
    Integer,
    Date,
    Boolean,
    Category,
    Text,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Output {
    #[default]
    Report,
    Csv,
    Parquet,
}

#[derive(Debug, Clone, Deserialize)]
pub struct TypedSpec {
    /// Accepted type per column; columns not named stay text.
    pub types: BTreeMap<String, Kind>,
    /// Tokens that mean missing, besides an empty cell.
    #[serde(default)]
    pub missing: Vec<String>,
    #[serde(default)]
    pub output: Output,
}

#[derive(Debug, Clone, Serialize)]
pub struct ColumnCast {
    pub column: String,
    pub kind: Kind,
    pub present: u64,
    pub parsed: u64,
    pub failed: u64,
    /// Dates read as day-first that could also be read month-first.
    pub ambiguous: u64,
    /// The most common raw values that did not parse, with counts.
    pub failures: Vec<(String, u64)>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Typed {
    pub rows: u64,
    pub columns: Vec<ColumnCast>,
    /// CSV text, or Parquet bytes in base64, when asked for.
    pub data: Option<String>,
}

#[derive(Debug, Clone)]
enum Val {
    Null,
    F(f64),
    I(i64),
    D(i64),
    B(bool),
    S(String),
}

/// present, parsed, failed, ambiguous, failing values.
type Stats = (u64, u64, u64, u64, HashMap<String, u64>);

fn boolean(t: &str) -> Option<bool> {
    match t.to_ascii_lowercase().as_str() {
        "true" | "yes" | "y" | "1" | "t" => Some(true),
        "false" | "no" | "n" | "0" | "f" => Some(false),
        _ => None,
    }
}

/// Cast one trimmed, present cell; None when it does not parse.
fn cast(t: &str, k: Kind) -> Option<(Val, bool)> {
    match k {
        Kind::Text | Kind::Category => Some((Val::S(t.to_string()), false)),
        Kind::Boolean => boolean(t).map(|b| (Val::B(b), false)),
        Kind::Number => match token::classify(t) {
            Token::Integer(i) => Some((Val::F(i as f64), false)),
            Token::Float(f) => Some((Val::F(f), false)),
            _ => None,
        },
        Kind::Integer => match token::classify(t) {
            Token::Integer(i) => Some((Val::I(i), false)),
            Token::Float(f) if f.fract() == 0.0 && f.abs() < 9.0e15 => {
                Some((Val::I(f as i64), false))
            }
            _ => None,
        },
        Kind::Date => {
            token::parse_date(t).map(|(d, l)| (Val::D(d), l == token::DateLayout::AmbiguousDmyMdy))
        }
    }
}

fn arrow_type(k: Kind) -> DataType {
    match k {
        Kind::Number => DataType::Float64,
        Kind::Integer => DataType::Int64,
        Kind::Date => DataType::Date32,
        Kind::Boolean => DataType::Boolean,
        Kind::Category | Kind::Text => DataType::Utf8,
    }
}

fn base64(b: &[u8]) -> String {
    const A: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(b.len().div_ceil(3) * 4);
    for c in b.chunks(3) {
        let n = (c[0] as u32) << 16
            | (*c.get(1).unwrap_or(&0) as u32) << 8
            | *c.get(2).unwrap_or(&0) as u32;
        for k in 0..4 {
            if k <= c.len() {
                out.push(A[(n >> (18 - 6 * k) & 63) as usize] as char);
            } else {
                out.push('=');
            }
        }
    }
    out
}

fn csv_field(s: &str, out: &mut String) {
    if s.contains([',', '"', '\n', '\r']) {
        out.push('"');
        out.push_str(&s.replace('"', "\"\""));
        out.push('"');
    } else {
        out.push_str(s);
    }
}

/// Build the typed view of a source.
pub fn typed(source: &Source, opts: &IngestOptions, spec: &TypedSpec) -> Result<Typed> {
    let missing: HashSet<&str> = spec.missing.iter().map(|s| s.trim()).collect();
    let ing = crate::ingest::open(source, opts)?;
    let names: Vec<String> = ing
        .schema
        .fields()
        .iter()
        .map(|f| f.name().clone())
        .collect();
    for c in spec.types.keys() {
        if !names.contains(c) {
            return Err(NduError::InvalidInput(format!("no column named '{c}'")));
        }
    }
    let kinds: Vec<Kind> = names
        .iter()
        .map(|n| spec.types.get(n).copied().unwrap_or(Kind::Text))
        .collect();
    let mut vals: Vec<Vec<Val>> = vec![Vec::new(); names.len()];
    let mut raw: Vec<Vec<Option<String>>> = vec![Vec::new(); names.len()];
    let mut stats: Vec<Stats> = vec![(0, 0, 0, 0, HashMap::new()); names.len()];
    let mut rows = 0u64;
    let mut owned = String::new();
    for batch in ing.batches {
        let batch = batch?;
        for i in 0..batch.num_rows() {
            for (c, a) in batch.columns().iter().enumerate() {
                let t =
                    crate::analyse::compare::cell(a, i, &mut owned, &HashSet::new()).unwrap_or("");
                let st = &mut stats[c];
                if t.is_empty() || missing.contains(t) {
                    vals[c].push(Val::Null);
                    raw[c].push(None);
                    continue;
                }
                st.0 += 1;
                match cast(t, kinds[c]) {
                    Some((v, amb)) => {
                        st.1 += 1;
                        st.3 += u64::from(amb);
                        vals[c].push(v);
                        raw[c].push(None);
                    }
                    None => {
                        st.2 += 1;
                        *st.4.entry(t.to_string()).or_default() += 1;
                        vals[c].push(Val::Null);
                        raw[c].push(Some(t.to_string()));
                    }
                }
            }
            rows += 1;
        }
    }
    let columns: Vec<ColumnCast> = names
        .iter()
        .zip(&kinds)
        .zip(stats)
        .map(|((n, &k), (present, parsed, failed, ambiguous, f))| {
            let mut failures: Vec<(String, u64)> = f.into_iter().collect();
            failures.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
            failures.truncate(20);
            ColumnCast {
                column: n.clone(),
                kind: k,
                present,
                parsed,
                failed,
                ambiguous,
                failures,
            }
        })
        .collect();
    let with_raw: Vec<usize> = (0..names.len())
        .filter(|&c| columns[c].failed > 0)
        .collect();

    let data = match spec.output {
        Output::Report => None,
        Output::Csv => {
            let mut out = String::new();
            let mut head: Vec<String> = names.clone();
            head.extend(with_raw.iter().map(|&c| format!("{}__raw", names[c])));
            for (i, h) in head.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                csv_field(h, &mut out);
            }
            out.push('\n');
            for r in 0..rows as usize {
                #[allow(clippy::needless_range_loop)]
                for c in 0..names.len() {
                    if c > 0 {
                        out.push(',');
                    }
                    match &vals[c][r] {
                        Val::Null => {}
                        // Shortest text that reads back as the same number: no precision lost.
                        Val::F(x) => out.push_str(&x.to_string()),
                        Val::I(x) => out.push_str(&x.to_string()),
                        Val::D(d) => out.push_str(&civil_from_days(*d)),
                        Val::B(b) => out.push_str(if *b { "true" } else { "false" }),
                        Val::S(s) => csv_field(s, &mut out),
                    }
                }
                for &c in &with_raw {
                    out.push(',');
                    if let Some(s) = &raw[c][r] {
                        csv_field(s, &mut out);
                    }
                }
                out.push('\n');
            }
            Some(out)
        }
        Output::Parquet => {
            let mut fields = Vec::new();
            let mut arrays: Vec<ArrayRef> = Vec::new();
            for (c, n) in names.iter().enumerate() {
                fields.push(Field::new(n, arrow_type(kinds[c]), true));
                let v = &vals[c];
                arrays.push(match kinds[c] {
                    Kind::Number => Arc::new(
                        v.iter()
                            .map(|x| if let Val::F(f) = x { Some(*f) } else { None })
                            .collect::<Float64Array>(),
                    ),
                    Kind::Integer => Arc::new(
                        v.iter()
                            .map(|x| if let Val::I(i) = x { Some(*i) } else { None })
                            .collect::<Int64Array>(),
                    ),
                    Kind::Date => Arc::new(
                        v.iter()
                            .map(|x| {
                                if let Val::D(d) = x {
                                    i32::try_from(*d).ok()
                                } else {
                                    None
                                }
                            })
                            .collect::<Date32Array>(),
                    ),
                    Kind::Boolean => Arc::new(
                        v.iter()
                            .map(|x| if let Val::B(b) = x { Some(*b) } else { None })
                            .collect::<BooleanArray>(),
                    ),
                    Kind::Category | Kind::Text => Arc::new(
                        v.iter()
                            .map(|x| {
                                if let Val::S(s) = x {
                                    Some(s.as_str())
                                } else {
                                    None
                                }
                            })
                            .collect::<StringArray>(),
                    ),
                });
            }
            for &c in &with_raw {
                fields.push(Field::new(
                    format!("{}__raw", names[c]),
                    DataType::Utf8,
                    true,
                ));
                arrays.push(Arc::new(
                    raw[c].iter().map(|x| x.as_deref()).collect::<StringArray>(),
                ));
            }
            let schema = Arc::new(Schema::new(fields));
            let batch = RecordBatch::try_new(schema.clone(), arrays)
                .map_err(|e| NduError::InvalidInput(e.to_string()))?;
            let mut buf = Vec::new();
            {
                let mut w = parquet::arrow::ArrowWriter::try_new(&mut buf, schema, None)
                    .map_err(|e| NduError::InvalidInput(e.to_string()))?;
                w.write(&batch)
                    .map_err(|e| NduError::InvalidInput(e.to_string()))?;
                w.close()
                    .map_err(|e| NduError::InvalidInput(e.to_string()))?;
            }
            Some(base64(&buf))
        }
    };
    Ok(Typed {
        rows,
        columns,
        data,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn spec(out: &str) -> TypedSpec {
        serde_json::from_value(serde_json::json!({
            "types": {"age": "integer", "hb": "number", "dob": "date", "alive": "boolean", "sex": "category"},
            "missing": ["NA"], "output": out
        }))
        .unwrap()
    }
    const CSV: &str = "id,age,hb,dob,alive,sex\n1,34,12.5,2020-01-02,yes,F\n2,NA,<5,03/04/2020,no,M\n3,4.0,abc,31/12/2019,maybe,F\n";

    #[test]
    fn casts_and_keeps_raw_tokens() {
        let t = typed(
            &Source::bytes("t.csv", CSV.as_bytes().to_vec()),
            &IngestOptions::default(),
            &spec("csv"),
        )
        .unwrap();
        let hb = t.columns.iter().find(|c| c.column == "hb").unwrap();
        assert_eq!((hb.present, hb.parsed, hb.failed), (3, 1, 2));
        let dob = t.columns.iter().find(|c| c.column == "dob").unwrap();
        assert_eq!(dob.ambiguous, 1);
        assert_eq!(
            t.data.unwrap(),
            "id,age,hb,dob,alive,sex,hb__raw,alive__raw\n1,34,12.5,2020-01-02,true,F,,\n2,,,2020-04-03,false,M,<5,\n3,4,,2019-12-31,,F,abc,maybe\n"
        );
    }

    #[test]
    fn writes_parquet() {
        let t = typed(
            &Source::bytes("t.csv", CSV.as_bytes().to_vec()),
            &IngestOptions::default(),
            &spec("parquet"),
        )
        .unwrap();
        let d = t.data.unwrap();
        assert!(d.starts_with("UEFS")); // "PAR1"
        assert_eq!(base64(b"Ma"), "TWE=");
    }
}
