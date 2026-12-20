//! Remediation (Phase 4): apply a plan of cleaning steps that the researcher
//! approved, and return a new CSV plus a report of what each step changed.
//!
//! The source is never modified. Every step is explicit, runs in the order
//! given, and reports how many cells or rows it changed with examples, so a
//! preview can be checked before the cleaned copy is used. The same plan on
//! the same file gives the same output, so the plan itself is the record.

use std::collections::{BTreeMap, HashSet};

use arrow::array::{Array, AsArray};
use arrow::datatypes::DataType;
use serde::{Deserialize, Serialize};

use crate::ingest::{self, IngestOptions, Source};
use crate::{NduError, Result};

/// One cleaning step. Column names refer to the names as they are at that
/// point in the plan (after any earlier rename).
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum Step {
    /// Remove spaces at the start and end of values, and repeated inner spaces.
    /// No columns means every column.
    Trim {
        #[serde(default)]
        columns: Vec<String>,
    },
    /// Make these exact values missing (empty), e.g. -999, 'NA', '.'.
    SetMissing { column: String, values: Vec<String> },
    /// Replace exact values with others, e.g. 'female' and 'F' with 'Female'.
    Recode {
        column: String,
        map: BTreeMap<String, String>,
    },
    /// Write dates as YYYY-MM-DD. `order` settles dates that read both ways;
    /// a date that can only be read one way keeps that reading.
    Dates { column: String, order: DateOrder },
    /// Multiply numbers by `factor`, only those above `above` and/or below
    /// `below` when given (e.g. haemoglobin in g/L above 30 times 0.1).
    Scale {
        column: String,
        factor: f64,
        #[serde(default)]
        above: Option<f64>,
        #[serde(default)]
        below: Option<f64>,
    },
    /// Values such as '<20' or '>5000': keep the limit, half of a lower
    /// limit, or make them missing.
    Censored { column: String, rule: CensorRule },
    /// Remove rows that exactly repeat an earlier row (the first is kept).
    DropDuplicates {},
    /// Remove a column.
    DropColumn { column: String },
    /// Rename a column.
    Rename { column: String, to: String },
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum DateOrder {
    DayFirst,
    MonthFirst,
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CensorRule {
    Limit,
    HalfLimit,
    Missing,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CleanSpec {
    pub steps: Vec<Step>,
    /// When true, only the report is returned (no CSV), for a quick preview.
    #[serde(default)]
    pub preview: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct StepReport {
    pub step: Step,
    pub summary: String,
    /// Cells changed, or rows removed for `drop_duplicates`.
    pub changed: u64,
    /// Up to eight distinct before → after pairs.
    pub examples: Vec<(String, String)>,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Cleaned {
    pub rows_in: u64,
    pub rows_out: u64,
    pub columns: Vec<String>,
    pub steps: Vec<StepReport>,
    /// The cleaned table as comma-separated text with a header row.
    pub csv: Option<String>,
}

const MAX_STEPS: usize = 200;

/// Read the whole table as raw text (missing as empty).
fn read_all(source: &Source, opts: &IngestOptions) -> Result<(Vec<String>, Vec<Vec<String>>)> {
    let ing = ingest::open(source, opts)?;
    let names: Vec<String> = ing
        .schema
        .fields()
        .iter()
        .map(|f| f.name().clone())
        .collect();
    let mut rows = Vec::new();
    for batch in ing.batches {
        let batch = batch?;
        let cols = batch.columns();
        for i in 0..batch.num_rows() {
            let mut r = Vec::with_capacity(cols.len());
            for a in cols {
                r.push(if a.is_null(i) {
                    String::new()
                } else if let DataType::Utf8 = a.data_type() {
                    a.as_string::<i32>().value(i).to_string()
                } else {
                    crate::profile::sample::cell_text(a, i).unwrap_or_default()
                });
            }
            rows.push(r);
        }
    }
    Ok((names, rows))
}

fn col(names: &[String], c: &str) -> Result<usize> {
    names
        .iter()
        .position(|n| n == c)
        .ok_or_else(|| NduError::InvalidInput(format!("no column named '{c}' at this step")))
}

struct Tally {
    changed: u64,
    examples: Vec<(String, String)>,
    seen: HashSet<String>,
}
impl Tally {
    fn new() -> Self {
        Self {
            changed: 0,
            examples: Vec::new(),
            seen: HashSet::new(),
        }
    }
    fn note(&mut self, before: &str, after: &str) {
        self.changed += 1;
        if self.examples.len() < 8 && self.seen.insert(before.to_string()) {
            self.examples.push((before.to_string(), after.to_string()));
        }
    }
}

/// Apply `f` to every cell of column `c`, counting changes.
fn map_col(
    rows: &mut [Vec<String>],
    c: usize,
    t: &mut Tally,
    mut f: impl FnMut(&str) -> Option<String>,
) {
    for r in rows.iter_mut() {
        if let Some(new) = f(&r[c]) {
            if new != r[c] {
                t.note(&r[c], &new);
                r[c] = new;
            }
        }
    }
}

fn squash(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// A number written plainly: 12 significant digits, which removes float
/// noise from arithmetic (11.400000000000002 becomes 11.4) without cutting
/// the precision of recorded values.
pub fn fmt_num(x: f64) -> String {
    let r: f64 = format!("{x:.11e}").parse().unwrap_or(x);
    if r == 0.0 {
        "0".into()
    } else {
        r.to_string()
    }
}

fn number(s: &str) -> Option<f64> {
    let t = s.trim();
    if t.is_empty() {
        return None;
    }
    t.parse::<f64>().ok().filter(|x| x.is_finite())
}

fn valid(y: u32, m: u32, d: u32) -> bool {
    if !(1..=12).contains(&m) || d == 0 || y < 1000 {
        return false;
    }
    let leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
    let dim = [
        31,
        if leap { 29 } else { 28 },
        31,
        30,
        31,
        30,
        31,
        31,
        30,
        31,
        30,
        31,
    ];
    d <= dim[(m - 1) as usize]
}

/// The outcome of reading one date.
enum DateRead {
    Done(String),
    Ambiguous(String),
    Unreadable,
}

fn read_date(s: &str, order: DateOrder) -> DateRead {
    let t = s.trim();
    if t.is_empty() {
        return DateRead::Done(String::new());
    }
    // Split off a time part, if any (after a space or 'T').
    let (d, time) = match t.find([' ', 'T']) {
        Some(i) if i >= 8 => (&t[..i], &t[i..]),
        _ => (t, ""),
    };
    let parts: Vec<&str> = d.split(['/', '-', '.']).collect();
    if parts.len() != 3
        || parts
            .iter()
            .any(|p| p.is_empty() || !p.bytes().all(|b| b.is_ascii_digit()))
    {
        return DateRead::Unreadable;
    }
    let n: Vec<u32> = parts.iter().map(|p| p.parse().unwrap_or(0)).collect();
    let out = |y: u32, m: u32, dd: u32| format!("{y:04}-{m:02}-{dd:02}{time}");
    if parts[0].len() == 4 {
        return if valid(n[0], n[1], n[2]) {
            DateRead::Done(out(n[0], n[1], n[2]))
        } else {
            DateRead::Unreadable
        };
    }
    if parts[2].len() != 4 {
        return DateRead::Unreadable;
    }
    let (a, b, y) = (n[0], n[1], n[2]);
    match (valid(y, b, a), valid(y, a, b)) {
        (true, true) if a == b => DateRead::Done(out(y, a, a)),
        (true, true) => DateRead::Ambiguous(match order {
            DateOrder::DayFirst => out(y, b, a),
            DateOrder::MonthFirst => out(y, a, b),
        }),
        (true, false) => DateRead::Done(out(y, b, a)),
        (false, true) => DateRead::Done(out(y, a, b)),
        _ => DateRead::Unreadable,
    }
}

fn censored(s: &str) -> Option<(bool, f64)> {
    let t = s.trim();
    let (lower, rest) = if let Some(r) = t.strip_prefix("<=").or_else(|| t.strip_prefix('≤')) {
        (true, r)
    } else if let Some(r) = t.strip_prefix(">=").or_else(|| t.strip_prefix('≥')) {
        (false, r)
    } else if let Some(r) = t.strip_prefix('<') {
        (true, r)
    } else {
        (false, t.strip_prefix('>')?)
    };
    number(rest).map(|x| (lower, x))
}

fn apply(step: &Step, names: &mut Vec<String>, rows: &mut Vec<Vec<String>>) -> Result<StepReport> {
    let mut t = Tally::new();
    let mut warnings = Vec::new();
    let summary = match step {
        Step::Trim { columns } => {
            let idx: Vec<usize> = if columns.is_empty() {
                (0..names.len()).collect()
            } else {
                columns
                    .iter()
                    .map(|c| col(names, c))
                    .collect::<Result<_>>()?
            };
            for &c in &idx {
                map_col(rows, c, &mut t, |v| Some(squash(v)));
            }
            if columns.is_empty() {
                "Trim spaces in every column".to_string()
            } else {
                format!("Trim spaces in {}", columns.join(", "))
            }
        }
        Step::SetMissing { column, values } => {
            let c = col(names, column)?;
            let set: HashSet<&str> = values.iter().map(|v| v.trim()).collect();
            // Numbers match by value, so '-999' also catches '-999.0'.
            let nums: Vec<f64> = values.iter().filter_map(|v| number(v)).collect();
            map_col(rows, c, &mut t, |v| {
                let hit = set.contains(v.trim()) || number(v).is_some_and(|x| nums.contains(&x));
                (hit && !v.is_empty()).then(String::new)
            });
            format!(
                "Make {} missing in '{column}'",
                values
                    .iter()
                    .map(|v| format!("'{v}'"))
                    .collect::<Vec<_>>()
                    .join(", ")
            )
        }
        Step::Recode { column, map } => {
            let c = col(names, column)?;
            let m: BTreeMap<&str, &str> = map.iter().map(|(k, v)| (k.trim(), v.as_str())).collect();
            map_col(rows, c, &mut t, |v| m.get(v.trim()).map(|x| x.to_string()));
            format!("Recode {} value(s) in '{column}'", map.len())
        }
        Step::Dates { column, order } => {
            let c = col(names, column)?;
            let (mut amb, mut bad) = (0u64, 0u64);
            let mut bad_ex = Vec::new();
            map_col(rows, c, &mut t, |v| match read_date(v, *order) {
                DateRead::Done(s) => Some(s),
                DateRead::Ambiguous(s) => {
                    amb += 1;
                    Some(s)
                }
                DateRead::Unreadable => {
                    bad += 1;
                    if bad_ex.len() < 5 {
                        bad_ex.push(v.to_string());
                    }
                    None
                }
            });
            if amb > 0 {
                warnings.push(format!(
                    "{amb} date(s) could be read either way and were read {}.",
                    if *order == DateOrder::DayFirst {
                        "day-first"
                    } else {
                        "month-first"
                    }
                ));
            }
            if bad > 0 {
                warnings.push(format!(
                    "{bad} value(s) are not dates and were left as they were, e.g. {}.",
                    bad_ex.join(", ")
                ));
            }
            format!("Write dates in '{column}' as YYYY-MM-DD")
        }
        Step::Scale {
            column,
            factor,
            above,
            below,
        } => {
            let c = col(names, column)?;
            if !factor.is_finite() || *factor == 0.0 {
                return Err(NduError::InvalidInput(
                    "the scale factor must be a non-zero number".into(),
                ));
            }
            map_col(rows, c, &mut t, |v| {
                let x = number(v)?;
                let ok = above.is_none_or(|a| x > a) && below.is_none_or(|b| x < b);
                ok.then(|| fmt_num(x * factor))
            });
            let mut s = format!("Multiply '{column}' by {}", fmt_num(*factor));
            if let Some(a) = above {
                s += &format!(" where above {}", fmt_num(*a));
            }
            if let Some(b) = below {
                s += &format!(
                    "{} below {}",
                    if above.is_some() { " and" } else { " where" },
                    fmt_num(*b)
                );
            }
            s
        }
        Step::Censored { column, rule } => {
            let c = col(names, column)?;
            map_col(rows, c, &mut t, |v| {
                let (lower, x) = censored(v)?;
                Some(match rule {
                    CensorRule::Limit => fmt_num(x),
                    CensorRule::HalfLimit => fmt_num(if lower { x / 2.0 } else { x }),
                    CensorRule::Missing => String::new(),
                })
            });
            if *rule == CensorRule::HalfLimit {
                warnings
                    .push("Values above a limit (such as '>5000') keep the limit itself.".into());
            }
            format!(
                "Replace values such as '<20' in '{column}' with {}",
                match rule {
                    CensorRule::Limit => "the limit",
                    CensorRule::HalfLimit => "half the lower limit",
                    CensorRule::Missing => "a missing value",
                }
            )
        }
        Step::DropDuplicates {} => {
            let mut seen = HashSet::new();
            let before = rows.len();
            rows.retain(|r| seen.insert(r.join("\u{1f}")));
            t.changed = (before - rows.len()) as u64;
            "Remove rows that exactly repeat an earlier row".to_string()
        }
        Step::DropColumn { column } => {
            let c = col(names, column)?;
            names.remove(c);
            for r in rows.iter_mut() {
                r.remove(c);
            }
            t.changed = 1;
            format!("Remove column '{column}'")
        }
        Step::Rename { column, to } => {
            let c = col(names, column)?;
            let to = to.trim();
            if to.is_empty() {
                return Err(NduError::InvalidInput(
                    "a new column name cannot be empty".into(),
                ));
            }
            if names.iter().enumerate().any(|(i, n)| i != c && n == to) {
                return Err(NduError::InvalidInput(format!(
                    "a column named '{to}' already exists"
                )));
            }
            names[c] = to.to_string();
            t.changed = 1;
            format!("Rename '{column}' to '{to}'")
        }
    };
    Ok(StepReport {
        step: step.clone(),
        summary,
        changed: t.changed,
        examples: t.examples,
        warnings,
    })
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

fn to_csv(names: &[String], rows: &[Vec<String>]) -> String {
    let mut out = String::new();
    for line in std::iter::once(names).chain(rows.iter().map(|r| r.as_slice())) {
        for (i, v) in line.iter().enumerate() {
            if i > 0 {
                out.push(',');
            }
            csv_field(v, &mut out);
        }
        out.push('\n');
    }
    out
}

/// Run a cleaning plan on a source.
pub fn clean(source: &Source, opts: &IngestOptions, spec: &CleanSpec) -> Result<Cleaned> {
    if spec.steps.len() > MAX_STEPS {
        return Err(NduError::InvalidInput(format!(
            "a plan can have at most {MAX_STEPS} steps"
        )));
    }
    let (mut names, mut rows) = read_all(source, opts)?;
    let rows_in = rows.len() as u64;
    let mut steps = Vec::with_capacity(spec.steps.len());
    for (i, s) in spec.steps.iter().enumerate() {
        steps.push(
            apply(s, &mut names, &mut rows)
                .map_err(|e| NduError::InvalidInput(format!("step {}: {e}", i + 1)))?,
        );
    }
    Ok(Cleaned {
        rows_in,
        rows_out: rows.len() as u64,
        csv: (!spec.preview).then(|| to_csv(&names, &rows)),
        columns: names,
        steps,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(csv: &str, steps: serde_json::Value) -> Cleaned {
        let spec: CleanSpec =
            serde_json::from_value(serde_json::json!({ "steps": steps })).unwrap();
        clean(
            &Source::bytes("t.csv", csv.as_bytes().to_vec()),
            &IngestOptions::default(),
            &spec,
        )
        .unwrap()
    }

    #[test]
    fn plan_runs_in_order_and_reports() {
        let c = run(
            "id,sex,hb,dob,crp\n1, female ,12.1,03/04/2020,<5\n2,F,121,25/12/2019,10\n3,Male,-999.0,2020-01-02,>200\n3,Male,-999.0,2020-01-02,>200\n",
            serde_json::json!([
                {"op": "trim"},
                {"op": "recode", "column": "sex", "map": {"female": "Female", "F": "Female"}},
                {"op": "set_missing", "column": "hb", "values": ["-999"]},
                {"op": "scale", "column": "hb", "factor": 0.1, "above": 30},
                {"op": "dates", "column": "dob", "order": "day_first"},
                {"op": "censored", "column": "crp", "rule": "half_limit"},
                {"op": "drop_duplicates"},
                {"op": "rename", "column": "hb", "to": "hb_g_dl"}
            ]),
        );
        assert_eq!((c.rows_in, c.rows_out), (4, 3));
        assert_eq!(c.steps[1].changed, 2);
        assert_eq!(c.steps[3].changed, 1);
        assert_eq!(c.steps[4].warnings.len(), 1); // 03/04/2020 read both ways
        assert_eq!(c.steps[6].changed, 1);
        let csv = c.csv.unwrap();
        assert_eq!(
            csv,
            "id,sex,hb_g_dl,dob,crp\n1,Female,12.1,2020-04-03,2.5\n2,Female,12.1,2019-12-25,10\n3,Male,,2020-01-02,200\n"
        );
    }

    #[test]
    fn bad_column_names_the_step() {
        let spec: CleanSpec = serde_json::from_value(
            serde_json::json!({"steps": [{"op": "drop_column", "column": "nope"}]}),
        )
        .unwrap();
        let e = clean(
            &Source::bytes("t.csv", b"a\n1\n".to_vec()),
            &IngestOptions::default(),
            &spec,
        )
        .unwrap_err();
        assert!(e.to_string().contains("step 1"));
    }
}
