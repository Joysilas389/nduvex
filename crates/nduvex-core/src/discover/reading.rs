//! A plain-language reading of the dataset, written on the device from
//! what the engines measured. Every sentence states only what a finding
//! established and links to those findings, so each claim can be opened
//! and checked. Nothing here detects anything: it only puts measured
//! results into words.

use serde::{Deserialize, Serialize};

use super::RelationKind;
use crate::findings::{Finding, Status};
use crate::profile::DatasetProfile;

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Sentence {
    pub text: String,
    /// Ids of the findings this sentence rests on.
    pub findings: Vec<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Paragraph {
    pub heading: String,
    pub sentences: Vec<Sentence>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Reading {
    pub paragraphs: Vec<Paragraph>,
}

fn ids<'a>(fs: impl Iterator<Item = &'a Finding>) -> Vec<String> {
    fs.map(|f| f.id.clone()).collect()
}

fn list(items: &[String]) -> String {
    match items.len() {
        0 => String::new(),
        1 => items[0].clone(),
        2 => format!("{} and {}", items[0], items[1]),
        n => format!("{}, and {}", items[..n - 1].join(", "), items[n - 1]),
    }
}

fn q(s: &str) -> String {
    format!("'{s}'")
}

fn num(n: u64) -> String {
    let s = n.to_string();
    let mut out = String::new();
    for (i, c) in s.chars().enumerate() {
        if i > 0 && (s.len() - i) % 3 == 0 {
            out.push(',');
        }
        out.push(c);
    }
    out
}

fn rows(n: u64) -> String {
    format!("{} {}", num(n), if n == 1 { "row" } else { "rows" })
}

fn pct(x: f64) -> String {
    let p = x * 100.0;
    if p >= 99.95 {
        "every".into()
    } else if p >= 10.0 {
        format!("{p:.0}%")
    } else {
        format!("{p:.1}%")
    }
}

pub fn read(p: &DatasetProfile) -> Reading {
    let d = &p.discovery;
    let by = |method: &'static str| p.findings.iter().filter(move |f| f.method.id == method);
    let with = |method: &'static str, vars: Vec<String>| {
        let v = vars;
        ids(p
            .findings
            .iter()
            .filter(move |f| f.method.id == method && v.iter().all(|x| f.variables.contains(x))))
    };
    let mut paras = Vec::new();

    // What the data is.
    let mut s = Vec::new();
    let b = &d.behaviour;
    let dated: Vec<String> = b.iter().filter(|c| c.dated).map(|c| q(&c.column)).collect();
    let numbers: Vec<String> = b
        .iter()
        .filter(|c| !c.dated && c.quantitative_share >= super::QUANT_SHARE)
        .map(|c| q(&c.column))
        .collect();
    let groups: Vec<String> = b
        .iter()
        .filter(|c| c.grouping && c.quantitative_share < super::QUANT_SHARE)
        .map(|c| q(&c.column))
        .collect();
    s.push(Sentence {
        text: format!(
            "The data has {} rows and {} columns.",
            num(p.rows),
            p.columns.len()
        ),
        findings: vec![],
    });
    let mut parts = Vec::new();
    if !numbers.is_empty() {
        parts.push(format!(
            "{} {} numbers",
            numbers.len(),
            if numbers.len() == 1 { "holds" } else { "hold" }
        ));
    }
    if !dated.is_empty() {
        parts.push(format!(
            "{} {} dates",
            dated.len(),
            if dated.len() == 1 { "holds" } else { "hold" }
        ));
    }
    if !groups.is_empty() {
        parts.push(format!(
            "{} {} a few repeating labels that sort rows into groups ({})",
            groups.len(),
            if groups.len() == 1 { "holds" } else { "hold" },
            list(&groups[..groups.len().min(4)])
        ));
    }
    if !parts.is_empty() {
        s.push(Sentence {
            text: format!("Measured from the values themselves, {}.", list(&parts)),
            findings: vec![],
        });
    }
    // Entities: a repeating column that fixes others exactly.
    let fds: Vec<_> = d
        .relationships
        .iter()
        .filter(|r| r.kind == RelationKind::Determines)
        .collect();
    let mut keys: Vec<&str> = Vec::new();
    for r in &fds {
        if r.violations == 0 && !keys.contains(&r.columns[0].as_str()) {
            keys.push(&r.columns[0]);
        }
    }
    for k in keys {
        let fixed: Vec<String> = fds
            .iter()
            .filter(|r| r.columns[0] == k && r.violations == 0)
            .map(|r| q(&r.columns[1]))
            .collect();
        let distinct = p.column(k).map(|c| c.distinct).unwrap_or(0);
        let present = p.column(k).map(|c| c.present).unwrap_or(0);
        if distinct == 0 || present <= distinct {
            continue;
        }
        let mut f = Vec::new();
        for r in fds
            .iter()
            .filter(|r| r.columns[0] == k && r.violations == 0)
        {
            f.extend(with("relationship.dependency", r.columns.clone()));
        }
        s.push(Sentence {
            text: format!(
                "{} repeats: {} values over {} (about {:.1} rows each), and {} never {} within one {}, so the rows are repeated records of the same {}.",
                q(k), num(distinct), rows(present), present as f64 / distinct as f64, list(&fixed), if fixed.len() == 1 { "changes" } else { "change" }, q(k), q(k)
            ),
            findings: f,
        });
    }
    paras.push(Paragraph {
        heading: "What the data is".into(),
        sentences: s,
    });

    // How the columns fit together.
    let mut s = Vec::new();
    for r in d.relationships.iter().filter(|r| {
        matches!(
            r.kind,
            RelationKind::Copy | RelationKind::Identity | RelationKind::Order
        )
    }) {
        let method = match r.kind {
            RelationKind::Copy => "relationship.copy",
            RelationKind::Order => "relationship.order",
            _ => "relationship.identity",
        };
        let f = with(method, r.columns.clone());
        let text = match (r.kind, r.violations) {
            (RelationKind::Copy, 0) => format!(
                "{} is an exact copy of {} on every row.",
                q(&r.columns[0]),
                q(&r.columns[1])
            ),
            (RelationKind::Order, 0) => format!("{} holds on every row.", r.statement),
            (_, 0) => format!(
                "{} holds on every row: the data computes one column from the others.",
                r.statement
            ),
            (_, v) => format!(
                "{} holds on {} of rows, against {} when rows are paired at random; {} {} it.",
                r.statement,
                pct(r.holds),
                pct(r.null_holds),
                rows(v),
                if v == 1 { "breaks" } else { "break" }
            ),
        };
        s.push(Sentence { text, findings: f });
    }
    for r in fds.iter().filter(|r| r.violations > 0) {
        s.push(Sentence {
            text: format!(
                "Each {} almost always goes with one {} ({} of rows); {} {} that.",
                q(&r.columns[0]),
                q(&r.columns[1]),
                pct(r.holds),
                rows(r.violations),
                if r.violations == 1 { "breaks" } else { "break" }
            ),
            findings: with("relationship.dependency", r.columns.clone()),
        });
    }
    if !s.is_empty() {
        paras.push(Paragraph {
            heading: "How the columns fit together".into(),
            sentences: s,
        });
    }

    // Gaps and differences.
    let mut s = Vec::new();
    for r in d
        .relationships
        .iter()
        .filter(|r| r.kind == RelationKind::MissingDependsOn)
    {
        s.push(Sentence {
            text: format!("{}.", capitalise(&r.statement)),
            findings: with("missingness.depends_on", r.columns.clone()),
        });
    }
    for r in d
        .relationships
        .iter()
        .filter(|r| r.kind == RelationKind::ShiftsWith)
    {
        let f = with(
            if r.statement.contains(" shifts ") {
                "distribution.pervasive_shift"
            } else {
                "distribution.shift"
            },
            r.columns.clone(),
        );
        s.push(Sentence {
            text: format!("{}.", capitalise(&r.statement)),
            findings: f,
        });
    }
    // Columns already tied by an exact relation move together trivially.
    let tied: Vec<&String> = d
        .relationships
        .iter()
        .filter(|r| {
            matches!(
                r.kind,
                RelationKind::Copy | RelationKind::Identity | RelationKind::Order
            )
        })
        .flat_map(|r| r.columns.iter())
        .collect();
    let shown: Vec<_> = d
        .groups
        .iter()
        .filter(|g| g.columns.len() >= 3 && !g.columns.iter().all(|c| tied.contains(&c)))
        .collect();
    if shown.len() > 3 {
        let sizes: Vec<usize> = shown.iter().map(|g| g.columns.len()).collect();
        let (lo, hi) = (*sizes.iter().min().unwrap(), *sizes.iter().max().unwrap());
        let size = if lo == hi {
            format!("{lo}")
        } else {
            format!("{lo} to {hi}")
        };
        let total: usize = sizes.iter().sum();
        let rho = shown.iter().map(|g| g.mean_abs_rho).sum::<f64>() / shown.len() as f64;
        s.push(Sentence {
            text: format!("{total} columns fall into {} groups of {size} that rise and fall together (average rank correlation {rho:.2} within a group).", shown.len()),
            findings: ids(by("structure.column_groups")),
        });
    }
    for m in d
        .models
        .iter()
        .filter(|m| m.missing_cells > 0 && m.gaps_by_design.is_none())
    {
        let feats: Vec<String> = m.features.iter().take(3).map(|f| q(&f.0)).collect();
        s.push(Sentence {
            text: format!(
                "The {} missing {} of {} can be estimated from {}; suggestions come with a range and are never written into the data.",
                num(m.missing_cells),
                if m.missing_cells == 1 { "cell" } else { "cells" },
                q(&m.column),
                list(&feats)
            ),
            findings: vec![],
        });
    }
    for g in shown.iter().filter(|_| shown.len() <= 3) {
        {
            let names: Vec<String> = g.columns.iter().take(5).map(|c| q(c)).collect();
            let more = if g.columns.len() > 5 {
                format!(" and {} more", g.columns.len() - 5)
            } else {
                String::new()
            };
            s.push(Sentence {
                text: format!(
                    "{}{} rise and fall together (average rank correlation {:.2}).",
                    list(&names),
                    more,
                    g.mean_abs_rho
                ),
                findings: ids(by("structure.column_groups")),
            });
        }
    }
    if !s.is_empty() {
        paras.push(Paragraph {
            heading: "Gaps and differences".into(),
            sentences: s,
        });
    }

    // What needs a closer look.
    let mut s = Vec::new();
    for sp in d.spikes.iter().filter(|x| x.isolated) {
        s.push(Sentence {
            text: format!(
                "{} appears {} times in {}, far from every other value; it behaves like a code, not a measurement.",
                sp.value_text, num(sp.count), q(&sp.column)
            ),
            findings: ids(by("integrity.placeholder_candidate").filter(|f| f.variables.contains(&sp.column))),
        });
    }
    for m in &d.separations {
        let unit = m
            .ratio
            .map(|r| {
                let near = 10f64.powf(r.log10().round());
                if (r / near - 1.0).abs() < 0.15 && near > 1.0 {
                    format!(", about {near}× apart, as a different unit would be")
                } else {
                    format!(", about {r:.1}× apart")
                }
            })
            .unwrap_or_default();
        s.push(Sentence {
            text: format!(
                "{} holds two separate groups of values{}: {} {} in the smaller group.",
                q(&m.column),
                unit,
                rows(m.minority_count),
                if m.minority_count == 1 { "sits" } else { "sit" }
            ),
            findings: ids(
                by("distribution.separated_groups").filter(|f| f.variables.contains(&m.column))
            ),
        });
    }
    for o in &d.outside {
        let toks: Vec<String> = o.tokens.iter().take(3).map(|(t, _)| q(t)).collect();
        s.push(Sentence {
            text: format!("{} cells of {} are not numbers like the rest ({}); they are kept as written and left out of numeric summaries.", num(o.outside), q(&o.column), list(&toks)),
            findings: ids(by("structure.outside_values").filter(|f| f.variables.contains(&o.column))),
        });
    }
    for m in d.models.iter().filter(|m| m.significant) {
        let feats: Vec<String> = m.features.iter().take(3).map(|f| q(&f.0)).collect();
        s.push(Sentence {
            text: format!(
                "{} {} of {} cannot be explained by the rest of {} row (predicted from {}), beyond anything chance produces.",
                num(m.beyond),
                if m.beyond == 1 { "value" } else { "values" },
                q(&m.column),
                if m.beyond == 1 { "its" } else { "their" },
                list(&feats)
            ),
            findings: ids(by("consistency.row_model").filter(|f| f.variables.contains(&m.column))),
        });
    }
    if let Some(a) = &d.anomalies {
        if a.above > 0 {
            s.push(Sentence {
                text: format!(
                    "{} {} easier to isolate from the rest than anything in a shuffled copy of the data; they are listed with the columns that set them apart.",
                    rows(a.above), if a.above == 1 { "is" } else { "are" }
                ),
                findings: ids(by("anomaly.isolation_forest")),
            });
        }
    }
    let variants = ids(by("harmonize.label_variants"));
    if !variants.is_empty() {
        let cols: Vec<String> = p
            .findings
            .iter()
            .filter(|f| f.method.id == "harmonize.label_variants")
            .flat_map(|f| f.variables.iter().map(|v| q(v)))
            .collect();
        s.push(Sentence {
            text: format!(
                "Some labels in {} are written in more than one way.",
                list(&cols)
            ),
            findings: variants,
        });
    }
    if p.duplicates.duplicate_rows > 0 {
        s.push(Sentence {
            text: format!(
                "{} {} an earlier row exactly.",
                rows(p.duplicates.duplicate_rows),
                if p.duplicates.duplicate_rows == 1 {
                    "repeats"
                } else {
                    "repeat"
                }
            ),
            findings: ids(by("integrity.exact_duplicate_rows")),
        });
    }
    if s.is_empty() {
        s.push(Sentence {
            text: "Nothing in the data stood out beyond what chance would produce.".into(),
            findings: vec![],
        });
    }
    paras.push(Paragraph {
        heading: "What needs a closer look".into(),
        sentences: s,
    });

    let open = p
        .findings
        .iter()
        .filter(|f| matches!(f.status, Status::Suspicious | Status::ConfirmedProblem))
        .count();
    if let Some(last) = paras.last_mut() {
        last.sentences.push(Sentence {
            text: if open == 0 {
                "Nothing has been changed.".into()
            } else {
                format!("Nothing has been changed: {open} {} waiting for a decision, each with its evidence and the rows involved.", if open == 1 { "finding is" } else { "findings are" })
            },
            findings: vec![],
        });
    }
    if !p.markers.learned.is_empty() {
        let t: Vec<String> = p.markers.learned.iter().map(|m| q(&m.token)).collect();
        if let Some(first) = paras.first_mut() {
            first.sentences.push(Sentence {
                text: format!(
                    "{} stands for a missing value in this file: it appears in place of numbers in up to {} columns.",
                    list(&t),
                    p.markers.learned.iter().map(|m| m.columns.len()).max().unwrap_or(0)
                ),
                findings: vec![],
            });
        }
    }
    Reading { paragraphs: paras }
}

fn capitalise(s: &str) -> String {
    let mut c = s.chars();
    match c.next() {
        Some(f) => f.to_uppercase().collect::<String>() + c.as_str(),
        None => String::new(),
    }
}
