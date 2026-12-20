//! Associations that explain the data rather than describe single columns:
//!
//! * what a column's missingness depends on (a label, or a high/low value
//!   of another column), including "structural" missingness where a value
//!   is absent exactly for some groups (not applicable rather than lost);
//! * labels whose groups differ in a numeric column (Kruskal–Wallis), and
//!   labels that shift most numeric columns at once (a batch-like effect).
//!
//! Fitted on the row sample with chi-square and rank tests, Bonferroni-
//! corrected over every pair tried; the same statistic with rows paired at
//! random is reported alongside as a null.

use std::collections::{BTreeMap, HashMap};

use super::{shifted, stats, Col, RelationKind, Relationship, ALPHA};
use crate::findings::{Category, Evidence, Finding, Status, Support};
use crate::profile::sample::{text_hash, RowSampler};
use crate::profile::DatasetProfile;

fn label_map(p: &DatasetProfile, c: usize) -> HashMap<u64, String> {
    p.columns[c]
        .label_counts
        .iter()
        .chain(p.columns[c].top_values.iter())
        .map(|(t, _)| (text_hash(t.trim(), &p.markers), t.clone()))
        .collect()
}

fn label(m: &HashMap<u64, String>, h: u64) -> String {
    if h == 0 {
        "(missing)".into()
    } else {
        m.get(&h).cloned().unwrap_or_else(|| "(other)".into())
    }
}

/// Cramér's V and p-value for a 2 × L table given per-level (missing, total).
fn cramer(levels: &[(u64, u64)]) -> (f64, f64) {
    let n: u64 = levels.iter().map(|l| l.1).sum();
    let m: u64 = levels.iter().map(|l| l.0).sum();
    if n == 0 || m == 0 || m == n || levels.len() < 2 {
        return (0.0, 1.0);
    }
    let (n, m) = (n as f64, m as f64);
    let mut chi = 0.0;
    for &(a, t) in levels {
        let t = t as f64;
        let e1 = t * m / n;
        let e0 = t * (n - m) / n;
        let a = a as f64;
        if e1 > 0.0 {
            chi += (a - e1).powi(2) / e1;
        }
        if e0 > 0.0 {
            chi += ((t - a) - e0).powi(2) / e0;
        }
    }
    (
        (chi / n).sqrt().min(1.0),
        stats::chi2_sf(chi, (levels.len() - 1) as f64),
    )
}

fn table(group: &[u64], miss: &[bool], null: bool) -> Vec<(u64, (u64, u64))> {
    let n = group.len();
    let mut t: HashMap<u64, (u64, u64)> = HashMap::new();
    for i in 0..n {
        let j = if null { shifted(i, n) } else { i };
        let e = t.entry(group[i]).or_default();
        e.0 += miss[j] as u64;
        e.1 += 1;
    }
    let mut v: Vec<_> = t.into_iter().collect();
    // Largest groups first; equal sizes by key, so runs repeat exactly.
    v.sort_by(|a, b| b.1 .1.cmp(&a.1 .1).then(a.0.cmp(&b.0)));
    v
}

/// Mann–Whitney AUC of `x` between rows where `miss` is true and false.
fn auc(x: &[f64], miss: &[bool], null: bool) -> Option<(f64, f64)> {
    let n = x.len();
    let pairs: Vec<(f64, bool)> = (0..n)
        .filter(|&i| x[i].is_finite())
        .map(|i| (x[i], miss[if null { shifted(i, n) } else { i }]))
        .collect();
    let n1 = pairs.iter().filter(|p| p.1).count() as f64;
    let n0 = pairs.len() as f64 - n1;
    if n1 < 5.0 || n0 < 5.0 {
        return None;
    }
    let r = stats::ranks(&pairs.iter().map(|p| p.0).collect::<Vec<_>>());
    let r1: f64 = pairs
        .iter()
        .zip(&r)
        .filter(|(p, _)| p.1)
        .map(|(_, r)| *r)
        .sum();
    let u = r1 - n1 * (n1 + 1.0) / 2.0;
    let a = u / (n1 * n0);
    let z = (u - n1 * n0 / 2.0) / (n1 * n0 * (n1 + n0 + 1.0) / 12.0).sqrt();
    let pv = stats::chi2_sf(z * z, 1.0);
    Some((a, pv))
}

pub(crate) fn missingness(cols: &[Col], s: &RowSampler, p: &DatasetProfile) -> Vec<Relationship> {
    let n = s.rows.len();
    let mut out = Vec::new();
    if n < 20 {
        return out;
    }
    let tests = (cols.len() * cols.len().saturating_sub(1)).max(1);
    let level = ALPHA / tests as f64;
    for b in cols {
        let miss: Vec<bool> = s.hashes[b.idx].iter().map(|h| *h == 0).collect();
        let k = miss.iter().filter(|m| **m).count();
        if k < 5 || n - k < 5 {
            continue;
        }
        let mut best: Option<(f64, Relationship)> = None;
        for a in cols.iter().filter(|a| a.idx != b.idx && !a.index_like) {
            if a.grouping {
                let t = table(&s.hashes[a.idx], &miss, false);
                let lv: Vec<(u64, u64)> = t.iter().map(|x| x.1).collect();
                let (v, pv) = cramer(&lv);
                if pv > level {
                    continue;
                }
                let tn = table(&s.hashes[a.idx], &miss, true);
                let (vn, _) = cramer(&tn.iter().map(|x| x.1).collect::<Vec<_>>());
                let names = label_map(p, a.idx);
                let sized: Vec<_> = t.iter().filter(|x| x.1 .1 >= 5).collect();
                let structural = !sized.is_empty()
                    && sized.iter().all(|x| {
                        let r = x.1 .0 as f64 / x.1 .1 as f64;
                        r == 0.0 || r == 1.0
                    })
                    && sized.iter().any(|x| x.1 .0 * 2 > x.1 .1)
                    && sized.iter().any(|x| x.1 .0 * 2 < x.1 .1);
                let always: Vec<String> = sized
                    .iter()
                    .filter(|x| x.1 .0 * 2 > x.1 .1)
                    .map(|x| label(&names, x.0))
                    .collect();
                let statement = if structural {
                    format!(
                        "'{}' is missing exactly when '{}' is {}",
                        b.name,
                        a.name,
                        always.join(" / ")
                    )
                } else {
                    let worst = t.iter().filter(|x| x.1 .1 >= 5).max_by(|x, y| {
                        (x.1 .0 as f64 / x.1 .1 as f64).total_cmp(&(y.1 .0 as f64 / y.1 .1 as f64))
                    });
                    match worst {
                        Some(w) => format!(
                            "'{}' is missing more often when '{}' is {} ({:.0}% vs {:.0}% overall)",
                            b.name,
                            a.name,
                            label(&names, w.0),
                            100.0 * w.1 .0 as f64 / w.1 .1 as f64,
                            100.0 * k as f64 / n as f64
                        ),
                        None => continue,
                    }
                };
                let rates: Vec<(String, String)> = t
                    .iter()
                    .take(12)
                    .map(|x| {
                        (
                            label(&names, x.0),
                            format!("{} of {} missing", x.1 .0, x.1 .1),
                        )
                    })
                    .collect();
                let rel = Relationship {
                    kind: RelationKind::MissingDependsOn,
                    statement,
                    columns: vec![b.name.clone(), a.name.clone()],
                    holds: v,
                    null_holds: vn,
                    measure: "Cramér's V between missingness and the label".into(),
                    checked_rows: n as u64,
                    violations: 0,
                    violation_rows: vec![],
                    evidence: vec![
                        Evidence::new("missing by label", rates),
                        Evidence::new("chi-square p-value", pv),
                        Evidence::new(
                            "structural (each label always or never missing)",
                            structural,
                        ),
                    ],
                    approximate: false,
                };
                let score = if structural { 2.0 + v } else { v };
                if best.as_ref().map(|b| score > b.0).unwrap_or(true) {
                    best = Some((score, rel));
                }
            } else if a.quant {
                let Some((ac, pv)) = auc(&s.values[a.idx], &miss, false) else {
                    continue;
                };
                let st = 2.0 * (ac - 0.5).abs();
                if pv > level {
                    continue;
                }
                let stn = auc(&s.values[a.idx], &miss, true)
                    .map(|x| 2.0 * (x.0 - 0.5).abs())
                    .unwrap_or(0.0);
                let rel = Relationship {
                    kind: RelationKind::MissingDependsOn,
                    statement: format!(
                        "'{}' is missing more often when '{}' is {}",
                        b.name,
                        a.name,
                        if ac > 0.5 { "high" } else { "low" }
                    ),
                    columns: vec![b.name.clone(), a.name.clone()],
                    holds: st,
                    null_holds: stn,
                    measure: "2 × |AUC − 0.5| of the other column between missing and present rows"
                        .into(),
                    checked_rows: n as u64,
                    violations: 0,
                    violation_rows: vec![],
                    evidence: vec![
                        Evidence::new("AUC", ac),
                        Evidence::new("Mann–Whitney p-value", pv),
                    ],
                    approximate: false,
                };
                if best.as_ref().map(|b| st > b.0).unwrap_or(true) {
                    best = Some((st, rel));
                }
            }
        }
        if let Some((_, r)) = best {
            out.push(r);
        }
    }
    out
}

pub(crate) fn shifts(cols: &[Col], s: &RowSampler, p: &DatasetProfile) -> Vec<Relationship> {
    let quant: Vec<&Col> = cols.iter().filter(|c| c.quant && !c.index_like).collect();
    let groups: Vec<&Col> = cols
        .iter()
        .filter(|c| c.grouping && !c.quant && !c.index_like)
        .collect();
    let ranks: Vec<Vec<f64>> = quant
        .iter()
        .map(|c| stats::ranks(&s.values[c.idx]))
        .collect();
    let mut out = Vec::new();
    let level = ALPHA / (groups.len() * quant.len()).max(1) as f64;
    for a in groups {
        let names = label_map(p, a.idx);
        let g = &s.hashes[a.idx];
        let mut hits: Vec<(String, f64, Vec<(String, f64)>)> = Vec::new();
        for (qi, b) in quant.iter().enumerate() {
            let r = &ranks[qi];
            // Ordered maps: sums over them then run in the same order every time.
            let mut sums: BTreeMap<u64, (f64, f64, Vec<f64>)> = BTreeMap::new();
            let mut n = 0.0;
            for i in 0..r.len() {
                if r[i].is_finite() && g[i] != 0 {
                    let e = sums.entry(g[i]).or_default();
                    e.0 += r[i];
                    e.1 += 1.0;
                    e.2.push(s.values[b.idx][i]);
                    n += 1.0;
                }
            }
            let k = sums.len();
            if k < 2 || n < 20.0 {
                continue;
            }
            // Ranks were computed over all finite values; re-rank within the
            // rows that have a label so the statistic is exact.
            let sub: Vec<f64> = (0..r.len())
                .filter(|&i| r[i].is_finite() && g[i] != 0)
                .map(|i| s.values[b.idx][i])
                .collect();
            let sr = stats::ranks(&sub);
            let mut rs: BTreeMap<u64, (f64, f64)> = BTreeMap::new();
            for (j, i) in (0..r.len())
                .filter(|&i| r[i].is_finite() && g[i] != 0)
                .enumerate()
            {
                let e = rs.entry(g[i]).or_default();
                e.0 += sr[j];
                e.1 += 1.0;
            }
            let h = 12.0 / (n * (n + 1.0)) * rs.values().map(|(s, c)| s * s / c).sum::<f64>()
                - 3.0 * (n + 1.0);
            let eps2 = h / (n - 1.0);
            let pv = stats::chi2_sf(h, (k - 1) as f64);
            if pv > level {
                continue;
            }
            let mut med: Vec<(String, f64)> = sums
                .iter_mut()
                .filter(|(_, v)| v.1 >= 3.0)
                .map(|(h, v)| (label(&names, *h), stats::median(&mut v.2)))
                .collect();
            med.sort_by(|x, y| x.0.cmp(&y.0));
            hits.push((b.name.clone(), eps2, med));
        }
        if hits.is_empty() {
            continue;
        }
        // A label that shifts most numeric columns at once is one effect.
        let pervasive = quant.len() >= 3 && hits.len() * 2 > quant.len();
        if pervasive {
            hits.sort_by(|x, y| y.1.total_cmp(&x.1));
            out.push(Relationship {
                kind: RelationKind::ShiftsWith,
                statement: format!(
                    "'{}' shifts {} of {} numeric columns at once",
                    a.name,
                    hits.len(),
                    quant.len()
                ),
                columns: std::iter::once(a.name.clone())
                    .chain(hits.iter().map(|h| h.0.clone()))
                    .collect(),
                holds: hits.iter().map(|h| h.1).sum::<f64>() / hits.len() as f64,
                null_holds: 0.0,
                measure: "mean Kruskal–Wallis ε² across affected columns".into(),
                checked_rows: s.rows.len() as u64,
                violations: 0,
                violation_rows: vec![],
                evidence: vec![
                    Evidence::new("pervasive", true),
                    Evidence::new(
                        "strongest",
                        hits.iter()
                            .take(5)
                            .map(|h| (h.0.clone(), h.1))
                            .collect::<Vec<_>>(),
                    ),
                    Evidence::new("medians in the strongest column", hits[0].2.clone()),
                ],
                approximate: false,
            });
        } else {
            for (b, e, med) in hits {
                let shown: Vec<String> = med
                    .iter()
                    .take(6)
                    .map(|(l, m)| format!("{l} {}", fmt(*m)))
                    .collect();
                out.push(Relationship {
                    kind: RelationKind::ShiftsWith,
                    statement: format!(
                        "'{b}' differs by '{}' (medians: {})",
                        a.name,
                        shown.join(", ")
                    ),
                    columns: vec![b.clone(), a.name.clone()],
                    holds: e,
                    null_holds: 0.0,
                    measure: "Kruskal–Wallis ε²".into(),
                    checked_rows: s.rows.len() as u64,
                    violations: 0,
                    violation_rows: vec![],
                    evidence: vec![
                        Evidence::new("medians by label", med),
                        Evidence::new("pervasive", false),
                    ],
                    approximate: false,
                });
            }
        }
    }
    out
}

fn fmt(v: f64) -> String {
    let d = stats::decimals(v).min(3) as usize;
    format!("{v:.d$}")
}

pub(crate) fn finding(r: &Relationship) -> Option<Finding> {
    match r.kind {
        RelationKind::MissingDependsOn => {
            let structural = r.evidence.iter().any(|e| {
                e.label.starts_with("structural") && e.value == serde_json::Value::Bool(true)
            });
            let mut f = Finding::new("missingness.depends_on", super::VERSION, &r.statement, Category::Missingness, Status::Observation, r.statement.clone())
                .vars(r.columns.clone())
                .approximate(r.approximate)
                .param("alpha_family_wise", ALPHA)
                .param("tests", "chi-square (labels) or Mann–Whitney (numbers), Bonferroni-corrected")
                .param("structural", "every group with 5+ rows is always or never missing")
                .evidence(&r.measure, r.holds)
                .evidence("same measure with rows paired at random", r.null_holds)
                .support(if structural { Support::Strong } else { Support::Moderate }, if structural { "Every sizeable group is either always or never missing, which is how a not-applicable field behaves." } else { "The association is far beyond chance, but missingness can also depend on things not in the data." })
                .alt(if structural { "The field does not apply to those groups (not applicable, not lost)." } else { "Values are missing at random given this column (MAR), so analyses should condition on it." })
                .alt("Both columns depend on a third factor, such as the site or the form version.")
                .next(if structural { "Do not impute these cells; record them as not applicable." } else { "Account for this column when handling the missing values; avoid simple mean imputation." });
            f.evidence.extend(r.evidence.iter().cloned());
            Some(f)
        }
        RelationKind::ShiftsWith => {
            let pervasive = r
                .evidence
                .iter()
                .any(|e| e.label == "pervasive" && e.value == serde_json::Value::Bool(true));
            if !pervasive {
                let mut f = Finding::new("distribution.shift", super::VERSION, &r.statement, Category::Distribution, Status::Observation, r.statement.clone())
                    .vars(r.columns.clone())
                    .approximate(r.approximate)
                    .param("test", "Kruskal–Wallis")
                    .param("alpha_family_wise", ALPHA)
                    .evidence(&r.measure, r.holds)
                    .evidence("same measure with rows paired at random", r.null_holds)
                    .support(Support::Moderate, "The difference between groups is far beyond what random grouping produces.")
                    .alt("A genuine difference between the groups.")
                    .alt("A recording, unit or source difference between the groups.")
                    .next("Keep this grouping in mind when comparing or filling values: summaries that ignore it will mix different groups.");
                f.evidence.extend(r.evidence.iter().cloned());
                return Some(f);
            }
            let mut f = Finding::new("distribution.pervasive_shift", super::VERSION, &r.statement, Category::Distribution, Status::Unusual, format!("{} (possible batch or source effect)", r.statement))
                .vars(r.columns.clone())
                .param("test", "Kruskal–Wallis per numeric column")
                .param("alpha_family_wise", ALPHA)
                .param("pervasive", "shifts more than half of the numeric columns")
                .support(Support::Moderate, "Many unrelated measurements shifting together with one label is the signature of a batch, device or source effect.")
                .alt("A genuine difference between groups (e.g. a treatment that changes everything).")
                .alt("Different units or calibration between groups.")
                .next("Compare groups on control measurements; if the shift is technical, correct it before comparing groups.");
            f.evidence.extend(r.evidence.iter().cloned());
            Some(f)
        }
        _ => None,
    }
}
