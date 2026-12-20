//! Survival: Kaplan–Meier curves with Greenwood log-log 95% bands, median
//! survival with its Brookmeyer–Crowley interval, and the log-rank test
//! across groups. Time comes from a number column or from two date columns.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use super::paired::Test;
use super::{dist, table};
use crate::ingest::{IngestOptions, Source};
use crate::{NduError, Result};

pub const MAX_GROUPS: usize = 8;
const Z: f64 = 1.959_963_984_540_054;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SurvivalSpec {
    /// A number column holding follow-up time; or give `start` and `end`.
    #[serde(default)]
    pub time: Option<String>,
    #[serde(default)]
    pub start: Option<String>,
    #[serde(default)]
    pub end: Option<String>,
    pub event: String,
    /// Values of `event` that mean the event happened; others are censored.
    /// Empty: the most common value other than "0", "no" and the like.
    #[serde(default)]
    pub event_values: Vec<String>,
    #[serde(default)]
    pub group: Option<String>,
    #[serde(default)]
    pub missing_tokens: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Step {
    pub t: f64,
    pub at_risk: u64,
    pub events: u64,
    pub censored: u64,
    pub s: f64,
    pub lo: f64,
    pub hi: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Curve {
    pub group: String,
    pub n: u64,
    pub events: u64,
    /// Expected events under the log-rank null (all groups alike).
    pub expected: f64,
    pub median: Option<f64>,
    pub median_ci: [Option<f64>; 2],
    pub steps: Vec<Step>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Survival {
    pub time_label: String,
    pub event: String,
    pub event_values: Vec<String>,
    /// Every value seen in the event column, with its count.
    pub event_levels: Vec<(String, u64)>,
    pub group_by: Option<String>,
    pub curves: Vec<Curve>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub logrank: Option<Test>,
    pub n: u64,
    pub rows_left_out: u64,
    pub warnings: Vec<String>,
}

pub(crate) fn is_none_like(v: &str) -> bool {
    matches!(
        v.to_ascii_lowercase().as_str(),
        "0" | "no" | "n" | "false" | "censored" | "alive" | "none" | "negative"
    )
}

pub fn survival(source: &Source, opts: &IngestOptions, spec: &SurvivalSpec) -> Result<Survival> {
    let mut names: Vec<&str> = Vec::new();
    let dates = match (&spec.time, &spec.start, &spec.end) {
        (Some(t), _, _) => {
            names.push(t);
            false
        }
        (None, Some(s), Some(e)) => {
            names.push(s);
            names.push(e);
            true
        }
        _ => {
            return Err(NduError::InvalidInput(
                "give a time column, or a start date and an end date".into(),
            ))
        }
    };
    names.push(&spec.event);
    if let Some(g) = &spec.group {
        names.push(g);
    }
    let c = table::read(source, opts, &names, &spec.missing_tokens)?;
    let ev_col = if dates { 2 } else { 1 };

    let mut levels: BTreeMap<String, u64> = BTreeMap::new();
    for v in c.values[ev_col].iter().flatten() {
        *levels.entry(v.clone()).or_default() += 1;
    }
    let mut event_values = spec.event_values.clone();
    if event_values.is_empty() {
        let pick = levels
            .iter()
            .filter(|(k, _)| !is_none_like(k))
            .max_by_key(|(_, n)| **n)
            .map(|(k, _)| k.clone());
        match pick {
            Some(k) => event_values.push(k),
            None => {
                return Err(NduError::InvalidInput(
                    "choose which value of the event column means the event happened".into(),
                ))
            }
        }
    }

    // (time, event, group)
    let mut rows: Vec<(f64, bool, String)> = Vec::new();
    let mut negative = 0u64;
    for i in 0..c.rows {
        let t = if dates {
            match (table::day(&c.values[0][i]), table::day(&c.values[1][i])) {
                (Some(a), Some(b)) => b - a,
                _ => continue,
            }
        } else {
            match table::number(&c.values[0][i]) {
                Some(t) => t,
                None => continue,
            }
        };
        if t < 0.0 {
            negative += 1;
            continue;
        }
        let Some(e) = &c.values[ev_col][i] else {
            continue;
        };
        let g = if spec.group.is_some() {
            match &c.values[ev_col + 1][i] {
                Some(g) => g.clone(),
                None => continue,
            }
        } else {
            "All".into()
        };
        rows.push((t, event_values.contains(e), g));
    }
    let n = rows.len() as u64;
    if n < 2 {
        return Err(NduError::InvalidInput(
            "fewer than 2 rows have a time and an event value".into(),
        ));
    }
    let mut warnings = Vec::new();
    if negative > 0 {
        warnings.push(format!(
            "{negative} rows with a negative time were left out; check the dates."
        ));
    }
    let mut counts: BTreeMap<String, u64> = BTreeMap::new();
    for r in &rows {
        *counts.entry(r.2.clone()).or_default() += 1;
    }
    if counts.len() > MAX_GROUPS {
        return Err(NduError::InvalidInput(format!(
            "'{}' has {} values; survival curves compare up to {MAX_GROUPS} groups",
            spec.group.as_deref().unwrap_or(""),
            counts.len()
        )));
    }
    let groups: Vec<String> = counts.keys().cloned().collect();
    let k = groups.len();
    let gi = |g: &str| groups.iter().position(|x| x == g).unwrap();

    rows.sort_by(|a, b| a.0.total_cmp(&b.0));
    // Distinct times with events and censorings per group.
    let mut times: Vec<(f64, Vec<u64>, Vec<u64>)> = Vec::new();
    for (t, e, g) in &rows {
        if times.last().is_none_or(|x| x.0 != *t) {
            times.push((*t, vec![0; k], vec![0; k]));
        }
        let last = times.last_mut().unwrap();
        if *e {
            last.1[gi(g)] += 1;
        } else {
            last.2[gi(g)] += 1;
        }
    }

    let mut at_risk: Vec<u64> = groups.iter().map(|g| counts[g]).collect();
    let mut curves: Vec<Curve> = groups
        .iter()
        .enumerate()
        .map(|(j, g)| Curve {
            group: g.clone(),
            n: at_risk[j],
            events: 0,
            expected: 0.0,
            median: None,
            median_ci: [None, None],
            steps: Vec::new(),
        })
        .collect();
    let mut s = vec![1.0f64; k];
    let mut gw = vec![0.0f64; k];
    let mut o_minus_e = vec![0.0f64; k];
    let mut v = vec![vec![0.0f64; k]; k];
    for (t, d, cen) in &times {
        let nt: u64 = at_risk.iter().sum();
        let dt: u64 = d.iter().sum();
        if dt > 0 && nt > 0 {
            let (nf, df) = (nt as f64, dt as f64);
            for j in 0..k {
                let e = at_risk[j] as f64 * df / nf;
                curves[j].expected += e;
                o_minus_e[j] += d[j] as f64 - e;
            }
            if nt > 1 {
                let f = df * (nf - df) / (nf - 1.0);
                for j in 0..k {
                    let pj = at_risk[j] as f64 / nf;
                    for l in 0..k {
                        let pl = at_risk[l] as f64 / nf;
                        v[j][l] += f * pj * (if j == l { 1.0 } else { 0.0 } - pl);
                    }
                }
            }
        }
        for j in 0..k {
            if d[j] == 0 && cen[j] == 0 {
                continue;
            }
            let r = at_risk[j];
            if d[j] > 0 {
                let (rf, df) = (r as f64, d[j] as f64);
                s[j] *= 1.0 - df / rf;
                if r > d[j] {
                    gw[j] += df / (rf * (rf - df));
                }
                curves[j].events += d[j];
            }
            let (lo, hi) = band(s[j], gw[j]);
            curves[j].steps.push(Step {
                t: *t,
                at_risk: r,
                events: d[j],
                censored: cen[j],
                s: s[j],
                lo,
                hi,
            });
            at_risk[j] -= d[j] + cen[j];
        }
    }
    for c in &mut curves {
        let first = |f: &dyn Fn(&Step) -> f64| {
            c.steps
                .iter()
                .find(|st| st.events > 0 && f(st) <= 0.5)
                .map(|st| st.t)
        };
        c.median = first(&|st| st.s);
        // The lower band reaches 50% first, so it gives the lower limit.
        c.median_ci = [first(&|st| st.lo), first(&|st| st.hi)];
    }

    let logrank = (k > 1).then(|| {
        let m = k - 1;
        let a: Vec<Vec<f64>> = (0..m).map(|i| v[i][..m].to_vec()).collect();
        let x = solve(a, o_minus_e[..m].to_vec());
        let chi: f64 = x.iter().zip(&o_minus_e[..m]).map(|(a, b)| a * b).sum();
        Test {
            name: "Log-rank test".into(),
            statistic_name: "χ²".into(),
            statistic: chi,
            df: Some(m as f64),
            p: dist::chi2_sf(chi, m as f64),
            note:
                "Compares observed with expected events in each group across the whole follow-up."
                    .into(),
        }
    });
    if curves.iter().any(|c| c.events == 0) {
        warnings.push("A group has no events; its curve stays at 100%.".into());
    }

    let time_label = match (&spec.time, &spec.start, &spec.end) {
        (Some(t), _, _) => t.clone(),
        (_, Some(a), Some(b)) => format!("Days from {a} to {b}"),
        _ => String::new(),
    };
    Ok(Survival {
        time_label,
        event: spec.event.clone(),
        event_values,
        event_levels: levels.into_iter().collect(),
        group_by: spec.group.clone(),
        curves,
        logrank,
        n,
        rows_left_out: c.rows as u64 - n,
        warnings,
    })
}

/// Greenwood log-log 95% band, as Stata's sts and SciPy's ecdf.
fn band(s: f64, gw: f64) -> (f64, f64) {
    if s <= 0.0 || s >= 1.0 || gw <= 0.0 {
        return (s, s);
    }
    let se = gw.sqrt() / s.ln().abs();
    (s.powf((Z * se).exp()), s.powf((-Z * se).exp()))
}

/// Solve a small linear system by Gaussian elimination with pivoting.
fn solve(mut a: Vec<Vec<f64>>, mut b: Vec<f64>) -> Vec<f64> {
    let n = b.len();
    for c in 0..n {
        let p = (c..n)
            .max_by(|&i, &j| a[i][c].abs().total_cmp(&a[j][c].abs()))
            .unwrap();
        a.swap(c, p);
        b.swap(c, p);
        if a[c][c].abs() < 1e-300 {
            return vec![0.0; n];
        }
        for r in c + 1..n {
            let f = a[r][c] / a[c][c];
            for j in c..n {
                a[r][j] -= f * a[c][j];
            }
            b[r] -= f * b[c];
        }
    }
    let mut x = vec![0.0; n];
    for r in (0..n).rev() {
        let s: f64 = (r + 1..n).map(|j| a[r][j] * x[j]).sum();
        x[r] = (b[r] - s) / a[r][r];
    }
    x
}

#[cfg(test)]
mod tests {
    use super::*;

    fn close(a: f64, b: f64, tol: f64) {
        assert!((a - b).abs() <= tol * b.abs().max(1e-300), "{a} vs {b}");
    }

    fn csv(rows: &[(f64, u8, &str)]) -> Source {
        let mut s = String::from("t,e,g\n");
        for (t, e, g) in rows {
            s.push_str(&format!("{t},{e},{g}\n"));
        }
        Source::bytes("s.csv", s.into_bytes())
    }

    #[test]
    fn matches_scipy() {
        let a = [
            (6.0, 1),
            (6.0, 1),
            (6.0, 1),
            (6.0, 0),
            (7.0, 1),
            (9.0, 0),
            (10.0, 1),
            (10.0, 0),
            (11.0, 0),
            (13.0, 1),
            (16.0, 1),
            (17.0, 0),
            (19.0, 0),
            (20.0, 0),
            (22.0, 1),
            (23.0, 1),
            (25.0, 0),
            (32.0, 0),
            (32.0, 0),
            (34.0, 0),
            (35.0, 0),
        ];
        let b = [
            (1.0, 1),
            (1.0, 1),
            (2.0, 1),
            (2.0, 1),
            (3.0, 1),
            (4.0, 1),
            (4.0, 1),
            (5.0, 1),
            (5.0, 1),
            (8.0, 1),
            (8.0, 1),
            (8.0, 1),
            (8.0, 1),
            (11.0, 1),
            (11.0, 1),
            (12.0, 1),
            (12.0, 1),
            (15.0, 1),
            (17.0, 1),
            (22.0, 1),
            (23.0, 1),
        ];
        let mut rows: Vec<(f64, u8, &str)> = a.iter().map(|(t, e)| (*t, *e, "drug")).collect();
        rows.extend(b.iter().map(|(t, e)| (*t, *e, "placebo")));
        let spec = SurvivalSpec {
            time: Some("t".into()),
            start: None,
            end: None,
            event: "e".into(),
            event_values: vec![],
            group: Some("g".into()),
            missing_tokens: vec![],
        };
        let r = survival(&csv(&rows), &IngestOptions::default(), &spec).unwrap();
        assert_eq!(r.event_values, vec!["1".to_string()]);
        let lr = r.logrank.unwrap();
        close(lr.statistic, 16.792940989216536, 1e-9);
        close(lr.p, 4.168809109334529e-05, 1e-6);
        let d = &r.curves[0];
        assert_eq!(d.median, Some(23.0));
        let last = d.steps.iter().rfind(|s| s.events > 0).unwrap();
        close(last.s, 0.4481792717086834, 1e-12);
        close(last.lo, 0.18805200595923235, 1e-9);
        close(last.hi, 0.6801426284952414, 1e-9);
        assert_eq!(r.curves[1].median, Some(8.0));
        let [lo, hi] = r.curves[1].median_ci;
        assert!(lo.unwrap() <= 8.0 && hi.unwrap() >= 8.0, "{lo:?} {hi:?}");
    }
}
