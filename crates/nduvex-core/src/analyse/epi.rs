//! Epidemiology on a 2×2 table. Association: risks, risk ratio, odds
//! ratio, risk difference and attributable fractions, with Mantel–Haenszel
//! estimates across strata. Diagnostic: sensitivity, specificity,
//! predictive values and likelihood ratios of a test against a reference.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use super::compare::fisher;
use super::paired::Test;
use super::survival::is_none_like;
use super::{dist, table};
use crate::ingest::{IngestOptions, Source};
use crate::{NduError, Result};

const Z: f64 = 1.959_963_984_540_054;
pub const MAX_STRATA: usize = 20;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Mode {
    Association,
    Diagnostic,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EpiSpec {
    pub mode: Mode,
    /// Exposure, or the index test in diagnostic mode.
    pub exposure: String,
    /// Values meaning exposed (or test positive). Empty: picked from the data.
    #[serde(default)]
    pub exposed: Vec<String>,
    /// Outcome, or the reference standard in diagnostic mode.
    pub outcome: String,
    /// Values meaning a case (or disease present). Empty: picked from the data.
    #[serde(default)]
    pub cases: Vec<String>,
    #[serde(default)]
    pub strata: Option<String>,
    #[serde(default)]
    pub missing_tokens: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Measure {
    pub key: String,
    pub name: String,
    pub value: f64,
    pub lo: f64,
    pub hi: f64,
    /// True for proportions shown as percentages.
    pub percent: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Stratum {
    pub name: String,
    /// [[a, b], [c, d]]: exposed cases, exposed non-cases, unexposed cases, unexposed non-cases.
    pub table: [[u64; 2]; 2],
    pub odds_ratio: Measure,
    pub risk_ratio: Measure,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Epi {
    pub mode: Mode,
    pub exposure: String,
    pub outcome: String,
    pub exposed: Vec<String>,
    pub cases: Vec<String>,
    pub exposure_levels: Vec<(String, u64)>,
    pub outcome_levels: Vec<(String, u64)>,
    pub table: [[u64; 2]; 2],
    pub n: u64,
    pub rows_left_out: u64,
    pub measures: Vec<Measure>,
    pub tests: Vec<Test>,
    pub strata_by: Option<String>,
    pub strata: Vec<Stratum>,
    /// Mantel–Haenszel estimates across strata.
    pub adjusted: Vec<Measure>,
    pub warnings: Vec<String>,
}

fn levels(v: &[Option<String>]) -> Vec<(String, u64)> {
    let mut m: BTreeMap<String, u64> = BTreeMap::new();
    for x in v.iter().flatten() {
        *m.entry(x.clone()).or_default() += 1;
    }
    m.into_iter().collect()
}

/// The "yes" side when none was chosen: the commonest value that does not read as "no".
fn default_yes(lv: &[(String, u64)], what: &str) -> Result<Vec<String>> {
    lv.iter()
        .filter(|(k, _)| !is_none_like(k))
        .max_by_key(|(_, n)| *n)
        .map(|(k, _)| vec![k.clone()])
        .ok_or_else(|| {
            NduError::InvalidInput(format!("choose which values of the {what} count as yes"))
        })
}

pub fn epi(source: &Source, opts: &IngestOptions, spec: &EpiSpec) -> Result<Epi> {
    if spec.exposure == spec.outcome {
        return Err(NduError::InvalidInput(
            "choose two different columns".into(),
        ));
    }
    let mut names = vec![spec.exposure.as_str(), spec.outcome.as_str()];
    if let Some(s) = &spec.strata {
        names.push(s);
    }
    let c = table::read(source, opts, &names, &spec.missing_tokens)?;
    let (ew, ow) = match spec.mode {
        Mode::Association => ("exposure", "outcome"),
        Mode::Diagnostic => ("test", "reference standard"),
    };
    let exposure_levels = levels(&c.values[0]);
    let outcome_levels = levels(&c.values[1]);
    let exposed = if spec.exposed.is_empty() {
        default_yes(&exposure_levels, ew)?
    } else {
        spec.exposed.clone()
    };
    let cases = if spec.cases.is_empty() {
        default_yes(&outcome_levels, ow)?
    } else {
        spec.cases.clone()
    };
    if exposure_levels.iter().all(|(k, _)| exposed.contains(k)) {
        return Err(NduError::InvalidInput(format!(
            "every value of {} is marked as yes; leave at least one as no",
            spec.exposure
        )));
    }
    if outcome_levels.iter().all(|(k, _)| cases.contains(k)) {
        return Err(NduError::InvalidInput(format!(
            "every value of {} is marked as yes; leave at least one as no",
            spec.outcome
        )));
    }

    let mut total = [[0u64; 2]; 2];
    let mut by: BTreeMap<String, [[u64; 2]; 2]> = BTreeMap::new();
    let mut n = 0u64;
    for i in 0..c.rows {
        let (Some(e), Some(o)) = (&c.values[0][i], &c.values[1][i]) else {
            continue;
        };
        let s = if spec.strata.is_some() {
            match &c.values[2][i] {
                Some(s) => Some(s),
                None => continue,
            }
        } else {
            None
        };
        let r = if exposed.contains(e) { 0 } else { 1 };
        let k = if cases.contains(o) { 0 } else { 1 };
        total[r][k] += 1;
        if let Some(s) = s {
            by.entry(s.clone()).or_default()[r][k] += 1;
        }
        n += 1;
    }
    if n == 0 {
        return Err(NduError::InvalidInput("no rows have both values".into()));
    }
    if by.len() > MAX_STRATA {
        return Err(NduError::InvalidInput(format!(
            "'{}' has {} values; stratify by a column with up to {MAX_STRATA}",
            spec.strata.as_deref().unwrap_or(""),
            by.len()
        )));
    }
    let [[a, b], [cc, d]] = total;
    let mut warnings = Vec::new();
    let mut measures = Vec::new();
    let mut tests = Vec::new();

    match spec.mode {
        Mode::Association => {
            measures.push(wilson("risk_exposed", "Risk in the exposed", a, a + b));
            measures.push(wilson(
                "risk_unexposed",
                "Risk in the unexposed",
                cc,
                cc + d,
            ));
            let rr = risk_ratio(total);
            let or = odds_ratio(total);
            if [a, b, cc, d].contains(&0) {
                warnings.push("A cell of the table is zero, so 0.5 was added to every cell for the odds ratio (Haldane).".into());
            }
            let n1 = (a + b) as f64;
            let n0 = (cc + d) as f64;
            let (r1, r0) = (a as f64 / n1, cc as f64 / n0);
            let rd = r1 - r0;
            let se = (r1 * (1.0 - r1) / n1 + r0 * (1.0 - r0) / n0).sqrt();
            measures.push(rr.clone());
            measures.push(or);
            measures.push(Measure {
                key: "risk_difference".into(),
                name: "Risk difference".into(),
                value: rd,
                lo: rd - Z * se,
                hi: rd + Z * se,
                percent: true,
            });
            if rr.value > 1.0 {
                let af = |x: f64| (x - 1.0) / x;
                measures.push(Measure {
                    key: "af_exposed".into(),
                    name: "Attributable fraction in the exposed".into(),
                    value: af(rr.value),
                    lo: af(rr.lo).max(0.0),
                    hi: af(rr.hi),
                    percent: true,
                });
                let rt = (a + cc) as f64 / n as f64;
                measures.push(Measure {
                    key: "paf".into(),
                    name: "Population attributable fraction".into(),
                    value: (rt - r0) / rt,
                    lo: f64::NAN,
                    hi: f64::NAN,
                    percent: true,
                });
            }
            tests.extend(two_by_two_tests(total));
            if by.len() > 1 {
                if let Some(adj) = mantel_haenszel(&by) {
                    let crude = odds_ratio(total).value;
                    let change = (adj[0].value / crude - 1.0).abs();
                    if change > 0.1 {
                        warnings.push(format!(
                            "The odds ratio changes by {:.0}% after adjusting for {}, a sign of confounding: report the adjusted estimate.",
                            change * 100.0,
                            spec.strata.as_deref().unwrap_or("")
                        ));
                    }
                    return Ok(build(
                        spec,
                        exposed,
                        cases,
                        exposure_levels,
                        outcome_levels,
                        total,
                        n,
                        c.rows,
                        measures,
                        tests,
                        &by,
                        adj.to_vec(),
                        warnings,
                    ));
                }
            }
        }
        Mode::Diagnostic => {
            measures.push(wilson("sensitivity", "Sensitivity", a, a + cc));
            measures.push(wilson("specificity", "Specificity", d, b + d));
            measures.push(wilson("ppv", "Positive predictive value", a, a + b));
            measures.push(wilson("npv", "Negative predictive value", d, cc + d));
            measures.push(wilson("accuracy", "Accuracy", a + d, n));
            measures.push(wilson("prevalence", "Prevalence", a + cc, n));
            let (se_, sp) = (a as f64 / (a + cc) as f64, d as f64 / (b + d) as f64);
            let lr = |key: &str, name: &str, v: f64, x1: u64, n1: u64, x0: u64, n0: u64| {
                let s =
                    (1.0 / x1 as f64 - 1.0 / n1 as f64 + 1.0 / x0 as f64 - 1.0 / n0 as f64).sqrt();
                Measure {
                    key: key.into(),
                    name: name.into(),
                    value: v,
                    lo: v * (-Z * s).exp(),
                    hi: v * (Z * s).exp(),
                    percent: false,
                }
            };
            measures.push(lr(
                "lr_pos",
                "Positive likelihood ratio",
                se_ / (1.0 - sp),
                a,
                a + cc,
                b,
                b + d,
            ));
            measures.push(lr(
                "lr_neg",
                "Negative likelihood ratio",
                (1.0 - se_) / sp,
                cc,
                a + cc,
                d,
                b + d,
            ));
            measures.push(Measure {
                key: "youden".into(),
                name: "Youden index".into(),
                value: se_ + sp - 1.0,
                lo: f64::NAN,
                hi: f64::NAN,
                percent: false,
            });
            if a + cc < 10 || b + d < 10 {
                warnings.push(
                    "Fewer than 10 people with or without the condition: the intervals are wide."
                        .into(),
                );
            }
        }
    }
    Ok(build(
        spec,
        exposed,
        cases,
        exposure_levels,
        outcome_levels,
        total,
        n,
        c.rows,
        measures,
        tests,
        &by,
        Vec::new(),
        warnings,
    ))
}

#[allow(clippy::too_many_arguments)]
fn build(
    spec: &EpiSpec,
    exposed: Vec<String>,
    cases: Vec<String>,
    exposure_levels: Vec<(String, u64)>,
    outcome_levels: Vec<(String, u64)>,
    table: [[u64; 2]; 2],
    n: u64,
    rows: usize,
    measures: Vec<Measure>,
    tests: Vec<Test>,
    by: &BTreeMap<String, [[u64; 2]; 2]>,
    adjusted: Vec<Measure>,
    warnings: Vec<String>,
) -> Epi {
    let strata = if spec.mode == Mode::Association {
        by.iter()
            .map(|(k, t)| Stratum {
                name: k.clone(),
                table: *t,
                odds_ratio: odds_ratio(*t),
                risk_ratio: risk_ratio(*t),
            })
            .collect()
    } else {
        Vec::new()
    };
    Epi {
        mode: spec.mode,
        exposure: spec.exposure.clone(),
        outcome: spec.outcome.clone(),
        exposed,
        cases,
        exposure_levels,
        outcome_levels,
        table,
        n,
        rows_left_out: rows as u64 - n,
        measures,
        tests,
        strata_by: spec.strata.clone(),
        strata,
        adjusted,
        warnings,
    }
}

/// A proportion with its Wilson score 95% interval.
pub fn wilson(key: &str, name: &str, x: u64, n: u64) -> Measure {
    let (lo, hi, p) = if n == 0 {
        (f64::NAN, f64::NAN, f64::NAN)
    } else {
        let (xf, nf) = (x as f64, n as f64);
        let p = xf / nf;
        let z2 = Z * Z;
        let den = 1.0 + z2 / nf;
        let mid = (p + z2 / (2.0 * nf)) / den;
        let half = Z * (p * (1.0 - p) / nf + z2 / (4.0 * nf * nf)).sqrt() / den;
        (mid - half, mid + half, p)
    };
    Measure {
        key: key.into(),
        name: name.into(),
        value: p,
        lo,
        hi,
        percent: true,
    }
}

fn cells(t: [[u64; 2]; 2]) -> [f64; 4] {
    let v = [t[0][0], t[0][1], t[1][0], t[1][1]];
    let add = if v.contains(&0) { 0.5 } else { 0.0 };
    v.map(|x| x as f64 + add)
}

/// Risk ratio with its log-scale 95% interval.
pub fn risk_ratio(t: [[u64; 2]; 2]) -> Measure {
    let [a, b, c, d] = cells(t);
    let rr = (a / (a + b)) / (c / (c + d));
    let se = (1.0 / a - 1.0 / (a + b) + 1.0 / c - 1.0 / (c + d)).sqrt();
    Measure {
        key: "risk_ratio".into(),
        name: "Risk ratio".into(),
        value: rr,
        lo: rr * (-Z * se).exp(),
        hi: rr * (Z * se).exp(),
        percent: false,
    }
}

/// Odds ratio with Woolf's 95% interval.
pub fn odds_ratio(t: [[u64; 2]; 2]) -> Measure {
    let [a, b, c, d] = cells(t);
    let or = a * d / (b * c);
    let se = (1.0 / a + 1.0 / b + 1.0 / c + 1.0 / d).sqrt();
    Measure {
        key: "odds_ratio".into(),
        name: "Odds ratio".into(),
        value: or,
        lo: or * (-Z * se).exp(),
        hi: or * (Z * se).exp(),
        percent: false,
    }
}

/// Pearson chi-square and Fisher's exact test; Fisher leads when an expected count is under 5.
fn two_by_two_tests(t: [[u64; 2]; 2]) -> Vec<Test> {
    let [[a, b], [c, d]] = t;
    let n = (a + b + c + d) as f64;
    let rows = [(a + b) as f64, (c + d) as f64];
    let cols = [(a + c) as f64, (b + d) as f64];
    let mut chi = 0.0;
    let mut small = false;
    for (i, r) in t.iter().enumerate() {
        for (j, o) in r.iter().enumerate() {
            let e = rows[i] * cols[j] / n;
            small |= e < 5.0;
            chi += (*o as f64 - e).powi(2) / e;
        }
    }
    let pearson = Test {
        name: "Pearson chi-square test".into(),
        statistic_name: "χ²".into(),
        statistic: chi,
        df: Some(1.0),
        p: dist::chi2_sf(chi, 1.0),
        note: "Large-sample test of no association.".into(),
    };
    let exact = Test {
        name: "Fisher's exact test".into(),
        statistic_name: "".into(),
        statistic: f64::NAN,
        df: None,
        p: fisher(a, b, c, d),
        note: if small {
            "Leads because an expected count is under 5."
        } else {
            "Exact test of no association."
        }
        .into(),
    };
    if small {
        vec![exact, pearson]
    } else {
        vec![pearson, exact]
    }
}

/// Mantel–Haenszel odds ratio (Robins–Breslow–Greenland interval) and risk
/// ratio (Greenland–Robins interval) across strata.
pub fn mantel_haenszel(by: &BTreeMap<String, [[u64; 2]; 2]>) -> Option<[Measure; 2]> {
    let (mut r, mut s, mut pr, mut ps_qr, mut qs) = (0.0, 0.0, 0.0, 0.0, 0.0);
    let (mut rr_num, mut rr_den, mut rr_var) = (0.0, 0.0, 0.0);
    for t in by.values() {
        let [[a, b], [c, d]] = t.map(|r| r.map(|x| x as f64));
        let n = a + b + c + d;
        if n < 2.0 {
            continue;
        }
        let (ri, si) = (a * d / n, b * c / n);
        let (pi, qi) = ((a + d) / n, (b + c) / n);
        r += ri;
        s += si;
        pr += pi * ri;
        ps_qr += pi * si + qi * ri;
        qs += qi * si;
        let (n1, n0, m1) = (a + b, c + d, a + c);
        rr_num += a * n0 / n;
        rr_den += c * n1 / n;
        rr_var += (n1 * n0 * m1 - a * c * n) / (n * n);
    }
    if r <= 0.0 || s <= 0.0 || rr_num <= 0.0 || rr_den <= 0.0 {
        return None;
    }
    let or = r / s;
    let v = pr / (2.0 * r * r) + ps_qr / (2.0 * r * s) + qs / (2.0 * s * s);
    let rr = rr_num / rr_den;
    let vr = rr_var / (rr_num * rr_den);
    Some([
        Measure {
            key: "odds_ratio_mh".into(),
            name: "Mantel–Haenszel odds ratio".into(),
            value: or,
            lo: or * (-Z * v.sqrt()).exp(),
            hi: or * (Z * v.sqrt()).exp(),
            percent: false,
        },
        Measure {
            key: "risk_ratio_mh".into(),
            name: "Mantel–Haenszel risk ratio".into(),
            value: rr,
            lo: rr * (-Z * vr.sqrt()).exp(),
            hi: rr * (Z * vr.sqrt()).exp(),
            percent: false,
        },
    ])
}

#[cfg(test)]
mod tests {
    use super::*;

    fn close(a: f64, b: f64, tol: f64) {
        assert!((a - b).abs() <= tol * b.abs().max(1e-300), "{a} vs {b}");
    }

    // Reference: statsmodels 0.15 Table2x2, StratifiedTable, proportion_confint(method="wilson").
    #[test]
    fn matches_statsmodels() {
        let t = [[30, 70], [15, 85]];
        let rr = risk_ratio(t);
        close(rr.value, 2.0, 1e-12);
        close(rr.lo, 1.1488778125918315, 1e-9);
        close(rr.hi, 3.481658324461962, 1e-9);
        let or = odds_ratio(t);
        close(or.value, 2.4285714285714284, 1e-12);
        close(or.lo, 1.2109992089276294, 1e-9);
        let w = wilson("x", "x", 30, 100);
        close(w.lo, 0.21894885294932756, 1e-9);
        close(w.hi, 0.39584854633346667, 1e-9);
        let tests = two_by_two_tests(t);
        close(tests[0].statistic, 6.451612903225805, 1e-9);
        let mut by = BTreeMap::new();
        by.insert("a".to_string(), [[20, 30], [10, 40]]);
        by.insert("b".to_string(), [[10, 40], [5, 45]]);
        by.insert("c".to_string(), [[6, 14], [9, 31]]);
        let [mor, mrr] = mantel_haenszel(&by).unwrap();
        close(mor.value, 2.1971830985915495, 1e-12);
        close(mor.lo, 1.1987055198103622, 1e-9);
        close(mor.hi, 4.027355750810342, 1e-9);
        close(mrr.value, 1.8095238095238095, 1e-12);
    }
}
