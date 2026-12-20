//! Compare groups: the "Table 1" of a clinical or epidemiological paper.
//!
//! One pass over the file collects, for every chosen column, its values per
//! group. Numbers are summarised as mean (SD) or median [IQR] and tested with
//! Welch's t-test or ANOVA, or Mann–Whitney U or Kruskal–Wallis; labels are
//! counted and tested with the chi-square test, or Fisher's exact test for a
//! small 2×2 table. Every test reports its statistic, degrees of freedom and
//! p-value, the alternative test is reported beside it, and p-values are also
//! given after Holm's correction for the number of rows compared.

use std::collections::{HashMap, HashSet};

use arrow::array::{Array, ArrayRef, AsArray};
use arrow::datatypes::DataType;
use serde::{Deserialize, Serialize};

use super::dist;
use crate::discover::stats::{ln_gamma, ranks};
use crate::ingest::{self, IngestOptions, Source};
use crate::profile::token::{self, Token};
use crate::{NduError, Result};

/// At most this many groups; a column with more is not a grouping.
pub const MAX_GROUPS: usize = 12;
/// Labels beyond this many levels are folded into "Other".
pub const MAX_LEVELS: usize = 24;
/// Bins of the shared histogram drawn per numeric row.
pub const BINS: usize = 24;
/// Whole numbers spanning fewer values than this get one bin per value.
pub const MAX_UNIT_BINS: usize = 48;
/// Level of the skewness test that decides mean (SD) or median [IQR].
pub const SKEW_LEVEL: f64 = 0.05;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct CompareSpec {
    /// Column whose values define the groups.
    pub group: String,
    /// Columns to summarise as numbers.
    #[serde(default)]
    pub numbers: Vec<String>,
    /// Columns to summarise as labels.
    #[serde(default)]
    pub labels: Vec<String>,
    /// Tokens that mean "missing" in this file (learned by the profile).
    #[serde(default)]
    pub missing_tokens: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Group {
    pub label: String,
    pub n: u64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct NumStats {
    pub n: u64,
    pub missing: u64,
    /// Present but not a number.
    pub unreadable: u64,
    pub mean: f64,
    pub sd: f64,
    pub median: f64,
    pub q1: f64,
    pub q3: f64,
    pub min: f64,
    pub max: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Test {
    pub name: String,
    pub statistic: f64,
    pub df: Vec<f64>,
    pub p: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Effect {
    pub name: String,
    pub estimate: f64,
    pub low: Option<f64>,
    pub high: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Row {
    Number {
        column: String,
        /// "mean_sd" or "median_iqr".
        display: String,
        skewed: bool,
        overall: NumStats,
        groups: Vec<NumStats>,
        /// Shared bin edges and counts per group, for the drawing.
        edges: Vec<f64>,
        counts: Vec<Vec<u32>>,
        test: Option<Test>,
        other: Option<Test>,
        effect: Option<Effect>,
        p_holm: Option<f64>,
        warning: Option<String>,
    },
    Label {
        column: String,
        levels: Vec<String>,
        /// counts[level][group]
        counts: Vec<Vec<u64>>,
        missing: Vec<u64>,
        test: Option<Test>,
        effect: Option<Effect>,
        p_holm: Option<f64>,
        warning: Option<String>,
    },
}

impl Row {
    fn p(&self) -> Option<f64> {
        match self {
            Row::Number { test, .. } | Row::Label { test, .. } => test.as_ref().map(|t| t.p),
        }
    }
    fn set_holm(&mut self, v: f64) {
        match self {
            Row::Number { p_holm, .. } | Row::Label { p_holm, .. } => *p_holm = Some(v),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Comparison {
    pub group: String,
    pub groups: Vec<Group>,
    /// Rows left out because the group value is missing.
    pub missing_group: u64,
    pub rows_read: u64,
    pub rows: Vec<Row>,
}

/// Text of one cell, trimmed; None when empty, null or a missing marker.
pub(crate) fn cell<'a>(
    arr: &'a ArrayRef,
    i: usize,
    owned: &'a mut String,
    miss: &HashSet<String>,
) -> Option<&'a str> {
    if arr.is_null(i) {
        return None;
    }
    let t: &str = if let DataType::Utf8 = arr.data_type() {
        arr.as_string::<i32>().value(i)
    } else {
        *owned = crate::profile::sample::cell_text(arr, i)?;
        owned.as_str()
    };
    let t = t.trim();
    if t.is_empty() || miss.contains(t) {
        None
    } else {
        Some(t)
    }
}

/// Read the file once and compare the chosen columns across groups.
pub fn compare(source: &Source, opts: &IngestOptions, spec: &CompareSpec) -> Result<Comparison> {
    let ing = ingest::peek(source, opts)?;
    let names: Vec<String> = ing
        .schema
        .fields()
        .iter()
        .map(|f| f.name().clone())
        .collect();
    let find = |n: &str| {
        names
            .iter()
            .position(|x| x == n)
            .ok_or_else(|| NduError::InvalidInput(format!("no column named '{n}'")))
    };
    let g_idx = find(&spec.group)?;
    let num_idx: Vec<usize> = spec
        .numbers
        .iter()
        .filter(|c| **c != spec.group)
        .map(|c| find(c))
        .collect::<Result<_>>()?;
    let lab_idx: Vec<usize> = spec
        .labels
        .iter()
        .filter(|c| **c != spec.group)
        .map(|c| find(c))
        .collect::<Result<_>>()?;
    let miss: HashSet<String> = spec.missing_tokens.iter().cloned().collect();

    let mut levels: Vec<String> = Vec::new();
    let mut level_of: HashMap<String, usize> = HashMap::new();
    let mut group_n: Vec<u64> = Vec::new();
    let mut missing_group = 0u64;
    // values[col][group]
    let mut nums: Vec<Vec<Vec<f64>>> = vec![Vec::new(); num_idx.len()];
    let mut num_missing: Vec<Vec<u64>> = vec![Vec::new(); num_idx.len()];
    let mut num_bad: Vec<Vec<u64>> = vec![Vec::new(); num_idx.len()];
    // counts[col]: level text -> per-group counts
    let mut labs: Vec<HashMap<String, Vec<u64>>> = vec![HashMap::new(); lab_idx.len()];
    let mut lab_missing: Vec<Vec<u64>> = vec![Vec::new(); lab_idx.len()];
    let mut rows_read = 0u64;
    let mut scratch = String::new();
    let mut scratch2 = String::new();

    for batch in ing.batches {
        let batch = batch?;
        let n = batch.num_rows();
        rows_read += n as u64;
        let cols = batch.columns();
        let garr = &cols[g_idx];
        for i in 0..n {
            let g = match cell(garr, i, &mut scratch, &miss) {
                Some(t) => {
                    if let Some(&k) = level_of.get(t) {
                        k
                    } else {
                        if levels.len() == MAX_GROUPS {
                            return Err(NduError::InvalidInput(format!(
                                "'{}' has more than {MAX_GROUPS} different values, so it does not split the rows into groups",
                                spec.group
                            )));
                        }
                        level_of.insert(t.to_string(), levels.len());
                        levels.push(t.to_string());
                        group_n.push(0);
                        for c in 0..num_idx.len() {
                            nums[c].push(Vec::new());
                            num_missing[c].push(0);
                            num_bad[c].push(0);
                        }
                        for c in 0..lab_idx.len() {
                            lab_missing[c].push(0);
                            for v in labs[c].values_mut() {
                                v.push(0);
                            }
                        }
                        levels.len() - 1
                    }
                }
                None => {
                    missing_group += 1;
                    continue;
                }
            };
            group_n[g] += 1;
            for (c, &ci) in num_idx.iter().enumerate() {
                match cell(&cols[ci], i, &mut scratch2, &miss) {
                    None => num_missing[c][g] += 1,
                    Some(t) => match token::classify(t) {
                        Token::Integer(v) => nums[c][g].push(v as f64),
                        Token::Float(v) => nums[c][g].push(v),
                        _ => num_bad[c][g] += 1,
                    },
                }
            }
            for (c, &ci) in lab_idx.iter().enumerate() {
                match cell(&cols[ci], i, &mut scratch2, &miss) {
                    None => lab_missing[c][g] += 1,
                    Some(t) => {
                        let k = levels.len();
                        let e = labs[c].entry(t.to_string()).or_insert_with(|| vec![0; k]);
                        e[g] += 1;
                    }
                }
            }
        }
    }
    if levels.len() < 2 {
        return Err(NduError::InvalidInput(format!(
            "'{}' has fewer than two groups with values",
            spec.group
        )));
    }

    let mut rows = Vec::new();
    for (c, &ci) in num_idx.iter().enumerate() {
        rows.push(number_row(
            &names[ci],
            &mut nums[c],
            &num_missing[c],
            &num_bad[c],
        ));
    }
    for (c, &ci) in lab_idx.iter().enumerate() {
        rows.push(label_row(
            &names[ci],
            std::mem::take(&mut labs[c]),
            &lab_missing[c],
        ));
    }
    holm(&mut rows);
    Ok(Comparison {
        group: spec.group.clone(),
        groups: levels
            .into_iter()
            .zip(group_n)
            .map(|(label, n)| Group { label, n })
            .collect(),
        missing_group,
        rows_read,
        rows,
    })
}

/// Holm's step-down correction across the rows that have a test.
fn holm(rows: &mut [Row]) {
    let mut ps: Vec<(usize, f64)> = rows
        .iter()
        .enumerate()
        .filter_map(|(i, r)| r.p().filter(|p| p.is_finite()).map(|p| (i, p)))
        .collect();
    ps.sort_by(|a, b| a.1.total_cmp(&b.1));
    let m = ps.len();
    let mut run = 0.0f64;
    for (k, (i, p)) in ps.into_iter().enumerate() {
        run = run.max(((m - k) as f64 * p).min(1.0));
        rows[i].set_holm(run);
    }
}

fn quantile(sorted: &[f64], q: f64) -> f64 {
    if sorted.is_empty() {
        return f64::NAN;
    }
    let h = (sorted.len() - 1) as f64 * q;
    let lo = h.floor() as usize;
    let hi = h.ceil() as usize;
    sorted[lo] + (h - lo as f64) * (sorted[hi] - sorted[lo])
}

fn summarise(v: &mut [f64], missing: u64, bad: u64) -> NumStats {
    v.sort_by(|a, b| a.total_cmp(b));
    let n = v.len();
    let mean = if n > 0 {
        v.iter().sum::<f64>() / n as f64
    } else {
        f64::NAN
    };
    let sd = if n > 1 {
        (v.iter().map(|x| (x - mean).powi(2)).sum::<f64>() / (n - 1) as f64).sqrt()
    } else {
        f64::NAN
    };
    NumStats {
        n: n as u64,
        missing,
        unreadable: bad,
        mean,
        sd,
        median: quantile(v, 0.5),
        q1: quantile(v, 0.25),
        q3: quantile(v, 0.75),
        min: v.first().copied().unwrap_or(f64::NAN),
        max: v.last().copied().unwrap_or(f64::NAN),
    }
}

/// D'Agostino's test of skewness: two-sided p-value (needs n >= 8).
pub fn skew_p(v: &[f64]) -> Option<f64> {
    let n = v.len() as f64;
    if v.len() < 8 {
        return None;
    }
    let m = v.iter().sum::<f64>() / n;
    let m2 = v.iter().map(|x| (x - m).powi(2)).sum::<f64>() / n;
    if m2 <= 0.0 {
        return None;
    }
    let m3 = v.iter().map(|x| (x - m).powi(3)).sum::<f64>() / n;
    let g1 = m3 / m2.powf(1.5);
    let y = g1 * ((n + 1.0) * (n + 3.0) / (6.0 * (n - 2.0))).sqrt();
    let b2 = 3.0 * (n * n + 27.0 * n - 70.0) * (n + 1.0) * (n + 3.0)
        / ((n - 2.0) * (n + 5.0) * (n + 7.0) * (n + 9.0));
    let w2 = -1.0 + (2.0 * (b2 - 1.0)).sqrt();
    let delta = 1.0 / w2.sqrt().ln().sqrt();
    let alpha = (2.0 / (w2 - 1.0)).sqrt();
    let ya = y / alpha;
    let z = delta * (ya + (ya * ya + 1.0).sqrt()).ln();
    Some(dist::z_two_sided(z))
}

fn welch_t(a: &NumStats, b: &NumStats) -> Option<(Test, Effect)> {
    if a.n < 2 || b.n < 2 {
        return None;
    }
    let (va, vb) = (a.sd * a.sd / a.n as f64, b.sd * b.sd / b.n as f64);
    let se = (va + vb).sqrt();
    if !(se > 0.0) {
        return None;
    }
    let t = (a.mean - b.mean) / se;
    let df = (va + vb).powi(2) / (va * va / (a.n - 1) as f64 + vb * vb / (b.n - 1) as f64);
    let q = dist::t_quantile(0.975, df);
    let d = a.mean - b.mean;
    Some((
        Test {
            name: "Welch's t-test".into(),
            statistic: t,
            df: vec![df],
            p: dist::t_two_sided(t, df),
        },
        Effect {
            name: "Difference in means (95% CI)".into(),
            estimate: d,
            low: Some(d - q * se),
            high: Some(d + q * se),
        },
    ))
}

fn welch_anova(g: &[NumStats]) -> Option<Test> {
    let use_: Vec<&NumStats> = g.iter().filter(|s| s.n >= 2 && s.sd > 0.0).collect();
    let k = use_.len() as f64;
    if use_.len() < 2 || use_.len() != g.iter().filter(|s| s.n > 0).count() {
        return None;
    }
    let w: Vec<f64> = use_.iter().map(|s| s.n as f64 / (s.sd * s.sd)).collect();
    let sw: f64 = w.iter().sum();
    let mw = use_.iter().zip(&w).map(|(s, w)| w * s.mean).sum::<f64>() / sw;
    let a = use_
        .iter()
        .zip(&w)
        .map(|(s, w)| w * (s.mean - mw).powi(2))
        .sum::<f64>()
        / (k - 1.0);
    let tmp = use_
        .iter()
        .zip(&w)
        .map(|(s, w)| (1.0 - w / sw).powi(2) / (s.n - 1) as f64)
        .sum::<f64>();
    let b = 1.0 + 2.0 * (k - 2.0) / (k * k - 1.0) * tmp;
    let f = a / b;
    let df2 = (k * k - 1.0) / (3.0 * tmp);
    Some(Test {
        name: "Welch's ANOVA".into(),
        statistic: f,
        df: vec![k - 1.0, df2],
        p: dist::f_sf(f, k - 1.0, df2),
    })
}

/// Rank tests: Mann–Whitney U for two groups, Kruskal–Wallis for more.
fn rank_test(groups: &[Vec<f64>]) -> Option<Test> {
    let live: Vec<&Vec<f64>> = groups.iter().filter(|g| !g.is_empty()).collect();
    if live.len() < 2 {
        return None;
    }
    let all: Vec<f64> = live.iter().flat_map(|g| g.iter().copied()).collect();
    let nn = all.len() as f64;
    let r = ranks(&all);
    let mut sorted = all.clone();
    sorted.sort_by(|a, b| a.total_cmp(b));
    let mut ties = 0.0;
    let mut i = 0;
    while i < sorted.len() {
        let mut j = i;
        while j + 1 < sorted.len() && sorted[j + 1] == sorted[i] {
            j += 1;
        }
        let t = (j - i + 1) as f64;
        ties += t * t * t - t;
        i = j + 1;
    }
    let mut off = 0;
    let mut sums = Vec::new();
    for g in &live {
        sums.push(r[off..off + g.len()].iter().sum::<f64>());
        off += g.len();
    }
    if live.len() == 2 {
        let (n1, n2) = (live[0].len() as f64, live[1].len() as f64);
        let u = sums[0] - n1 * (n1 + 1.0) / 2.0;
        let mu = n1 * n2 / 2.0;
        let var = n1 * n2 / 12.0 * ((nn + 1.0) - ties / (nn * (nn - 1.0)));
        if !(var > 0.0) {
            return None;
        }
        let z = ((u - mu).abs() - 0.5).max(0.0) / var.sqrt();
        Some(Test {
            name: "Mann–Whitney U test".into(),
            statistic: u,
            df: vec![],
            p: dist::z_two_sided(z),
        })
    } else {
        let h = 12.0 / (nn * (nn + 1.0))
            * live
                .iter()
                .zip(&sums)
                .map(|(g, s)| s * s / g.len() as f64)
                .sum::<f64>()
            - 3.0 * (nn + 1.0);
        let c = 1.0 - ties / (nn * nn * nn - nn);
        if !(c > 0.0) {
            return None;
        }
        let h = h / c;
        let df = (live.len() - 1) as f64;
        Some(Test {
            name: "Kruskal–Wallis test".into(),
            statistic: h,
            df: vec![df],
            p: dist::chi2_sf(h, df),
        })
    }
}

fn number_row(column: &str, per: &mut [Vec<f64>], missing: &[u64], bad: &[u64]) -> Row {
    let mut all: Vec<f64> = per.iter().flat_map(|g| g.iter().copied()).collect();
    let overall = summarise(&mut all, missing.iter().sum(), bad.iter().sum());
    let skewed = per
        .iter()
        .any(|g| skew_p(g).is_some_and(|p| p < SKEW_LEVEL));
    let groups: Vec<NumStats> = per
        .iter_mut()
        .zip(missing.iter().zip(bad))
        .map(|(g, (m, b))| summarise(g, *m, *b))
        .collect();
    // Shared histogram over the 1st to 99th percentile, so one extreme
    // value does not flatten the drawing. Whole numbers over a short range
    // get one bin per value, so the shape has no empty teeth.
    let (q_lo, q_hi) = (quantile(&all, 0.01), quantile(&all, 0.99));
    let whole = all.iter().all(|x| x.fract() == 0.0);
    let (lo, hi, bins) = if whole && q_hi - q_lo < MAX_UNIT_BINS as f64 {
        let n = (q_hi - q_lo) as usize + 1;
        (q_lo - 0.5, q_hi + 0.5, n)
    } else if q_hi > q_lo {
        (q_lo, q_hi, BINS)
    } else {
        (overall.min, overall.max.max(overall.min + 1.0), BINS)
    };
    let w = (hi - lo) / bins as f64;
    let edges: Vec<f64> = (0..=bins).map(|i| lo + w * i as f64).collect();
    let counts: Vec<Vec<u32>> = per
        .iter()
        .map(|g| {
            let mut c = vec![0u32; bins];
            for &x in g.iter() {
                if x >= lo && x <= hi {
                    c[(((x - lo) / w) as usize).min(bins - 1)] += 1;
                }
            }
            c
        })
        .collect();
    let live = groups.iter().filter(|s| s.n > 0).count();
    let param = if live == 2 && groups.len() == 2 {
        welch_t(&groups[0], &groups[1])
    } else {
        welch_anova(&groups).map(|t| {
            (
                t,
                Effect {
                    name: String::new(),
                    estimate: f64::NAN,
                    low: None,
                    high: None,
                },
            )
        })
    };
    let rank = rank_test(per);
    let (test, other, effect) = if skewed {
        let eff = (groups.len() == 2 && groups.iter().all(|s| s.n > 0)).then(|| Effect {
            name: "Difference in medians".into(),
            estimate: groups[0].median - groups[1].median,
            low: None,
            high: None,
        });
        (rank, param.map(|p| p.0), eff)
    } else {
        let (t, e) = match param {
            Some((t, e)) => (Some(t), (!e.name.is_empty()).then_some(e)),
            None => (None, None),
        };
        (t, rank, e)
    };
    let small = groups.iter().any(|s| s.n > 0 && s.n < 5);
    let unread: u64 = bad.iter().sum();
    let warning = if small {
        Some("A group has fewer than 5 values; treat the test with caution.".into())
    } else if unread > 0 {
        Some(format!(
            "{unread} present values are not numbers and were left out."
        ))
    } else {
        None
    };
    Row::Number {
        column: column.to_string(),
        display: if skewed { "median_iqr" } else { "mean_sd" }.into(),
        skewed,
        overall,
        groups,
        edges,
        counts,
        test,
        other,
        effect,
        p_holm: None,
        warning,
    }
}

/// ln of the probability of a 2×2 table with fixed margins.
fn ln_table(a: u64, b: u64, c: u64, d: u64) -> f64 {
    let f = |x: u64| ln_gamma(x as f64 + 1.0);
    f(a + b) + f(c + d) + f(a + c) + f(b + d) - f(a + b + c + d) - f(a) - f(b) - f(c) - f(d)
}

/// Two-sided Fisher exact test on [[a, b], [c, d]].
pub fn fisher(a: u64, b: u64, c: u64, d: u64) -> f64 {
    let (r1, c1, n) = (a + b, a + c, a + b + c + d);
    let lo = c1.saturating_sub(n - r1);
    let hi = r1.min(c1);
    let obs = ln_table(a, b, c, d);
    let mut p = 0.0;
    for x in lo..=hi {
        let l = ln_table(x, r1 - x, c1 - x, n - r1 - c1 + x);
        if l <= obs + 1e-7 {
            p += l.exp();
        }
    }
    p.min(1.0)
}

fn label_row(column: &str, counts: HashMap<String, Vec<u64>>, missing: &[u64]) -> Row {
    let k = missing.len();
    let mut lv: Vec<(String, Vec<u64>)> = counts
        .into_iter()
        .map(|(l, mut v)| {
            v.resize(k, 0);
            (l, v)
        })
        .collect();
    lv.sort_by(|a, b| {
        b.1.iter()
            .sum::<u64>()
            .cmp(&a.1.iter().sum())
            .then(a.0.cmp(&b.0))
    });
    if lv.len() > MAX_LEVELS {
        let rest = lv.split_off(MAX_LEVELS - 1);
        let mut other = vec![0u64; k];
        for (_, v) in rest {
            for (o, x) in other.iter_mut().zip(v) {
                *o += x;
            }
        }
        lv.push(("Other".into(), other));
    }
    let levels: Vec<String> = lv.iter().map(|x| x.0.clone()).collect();
    let table: Vec<Vec<u64>> = lv.into_iter().map(|x| x.1).collect();
    // Only rows and columns with any count enter the test.
    let rs: Vec<usize> = (0..table.len())
        .filter(|&i| table[i].iter().sum::<u64>() > 0)
        .collect();
    let cs: Vec<usize> = (0..k)
        .filter(|&j| rs.iter().map(|&i| table[i][j]).sum::<u64>() > 0)
        .collect();
    let mut test = None;
    let mut effect = None;
    let mut warning = None;
    if rs.len() >= 2 && cs.len() >= 2 {
        let n: f64 = rs
            .iter()
            .flat_map(|&i| cs.iter().map(move |&j| (i, j)))
            .map(|(i, j)| table[i][j] as f64)
            .sum();
        let rt: Vec<f64> = rs
            .iter()
            .map(|&i| cs.iter().map(|&j| table[i][j] as f64).sum())
            .collect();
        let ct: Vec<f64> = cs
            .iter()
            .map(|&j| rs.iter().map(|&i| table[i][j] as f64).sum())
            .collect();
        let mut x2 = 0.0;
        let mut small = 0usize;
        for (a, &i) in rs.iter().enumerate() {
            for (b, &j) in cs.iter().enumerate() {
                let e = rt[a] * ct[b] / n;
                if e < 5.0 {
                    small += 1;
                }
                x2 += (table[i][j] as f64 - e).powi(2) / e;
            }
        }
        let cells = rs.len() * cs.len();
        if rs.len() == 2 && cs.len() == 2 {
            let (a, b, c, d) = (
                table[rs[0]][cs[0]],
                table[rs[0]][cs[1]],
                table[rs[1]][cs[0]],
                table[rs[1]][cs[1]],
            );
            if small > 0 {
                test = Some(Test {
                    name: "Fisher's exact test".into(),
                    statistic: f64::NAN,
                    df: vec![],
                    p: fisher(a, b, c, d),
                });
            }
            // Odds of the first level in the first group against the second group.
            let z = [a, b, c, d].contains(&0);
            let h = if z { 0.5 } else { 0.0 };
            let (af, bf, cf, df) = (a as f64 + h, b as f64 + h, c as f64 + h, d as f64 + h);
            let lor = (af * df / (bf * cf)).ln();
            let se = (1.0 / af + 1.0 / bf + 1.0 / cf + 1.0 / df).sqrt();
            effect = Some(Effect {
                name: format!("Odds ratio for '{}' (95% CI)", levels[rs[0]]),
                estimate: lor.exp(),
                low: Some((lor - 1.96 * se).exp()),
                high: Some((lor + 1.96 * se).exp()),
            });
        }
        if test.is_none() {
            let df = ((rs.len() - 1) * (cs.len() - 1)) as f64;
            test = Some(Test {
                name: "Chi-square test".into(),
                statistic: x2,
                df: vec![df],
                p: dist::chi2_sf(x2, df),
            });
            if small * 5 > cells {
                warning = Some(format!("{small} of {cells} cells expect fewer than 5 rows; the chi-square p-value is approximate."));
            }
        }
    }
    Row::Label {
        column: column.to_string(),
        levels,
        counts: table,
        missing: missing.to_vec(),
        test,
        effect,
        p_holm: None,
        warning,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fisher_matches_reference() {
        // Fisher's tea-tasting table: two-sided p = 0.4857.
        assert!((fisher(3, 1, 1, 3) - 0.4857).abs() < 1e-4);
    }

    #[test]
    fn welch_matches_reference() {
        // Reference values from scipy.stats.ttest_ind(equal_var=False).
        let mut a = vec![19.1, 21.3, 18.4, 20.2, 22.0, 19.8, 20.5, 21.1];
        let mut b = vec![22.5, 23.1, 21.9, 24.4, 22.8, 20.9, 23.6, 22.2];
        let (sa, sb) = (summarise(&mut a, 0, 0), summarise(&mut b, 0, 0));
        let (t, e) = welch_t(&sa, &sb).unwrap();
        assert!((t.statistic + 4.199032).abs() < 1e-5, "{t:?}");
        assert!((t.df[0] - 13.853072).abs() < 1e-5);
        assert!((t.p - 0.000911939).abs() < 1e-8);
        assert!(e.low.unwrap() < e.estimate && e.estimate < e.high.unwrap());
    }

    #[test]
    fn mann_whitney_and_skewness_match_scipy() {
        let a = vec![19.1, 21.3, 18.4, 20.2, 22.0, 19.8, 20.5, 21.1];
        let b = vec![22.5, 23.1, 21.9, 24.4, 22.8, 20.9, 23.6, 22.2];
        let t = rank_test(&[a, b]).unwrap();
        assert_eq!(t.statistic, 4.0);
        assert!((t.p - 0.003876041).abs() < 1e-8, "{t:?}");
        let s = skew_p(&[1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0, 9.0, 30.0]).unwrap();
        assert!((s - 0.00059975).abs() < 1e-7, "{s}");
    }

    #[test]
    fn kruskal_on_separated_groups() {
        let g = vec![
            vec![1.0, 2.0, 3.0, 4.0, 5.0],
            vec![6.0, 7.0, 8.0, 9.0, 10.0],
            vec![11.0, 12.0, 13.0, 14.0, 15.0],
        ];
        let t = rank_test(&g).unwrap();
        // H = 12.5 with 2 df.
        assert!((t.statistic - 12.5).abs() < 1e-9);
        assert!((t.p - dist::chi2_sf(12.5, 2.0)).abs() < 1e-12);
    }
}
