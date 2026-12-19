//! Values that occur far more often than the column's own distribution
//! predicts: placeholders (-999, 0 among adults' weights), default dates,
//! heaping on round numbers.
//!
//! For each distinct value the expected count is estimated from the values
//! around it (a kernel window whose width comes from the data: Silverman's
//! rule, never narrower than two recording steps). The observed count is
//! compared with a Poisson model and kept when it is significant after a
//! Bonferroni correction over every distinct value tested in the dataset.
//! A spike
//! with no other values anywhere near it is a placeholder candidate; one
//! inside the bulk is heaping.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use super::{stats, Batch, Col, ALPHA};
use crate::findings::{Category, Finding, Status, Support};
use crate::profile::sample::RowSampler;
use crate::profile::DatasetProfile;

const PER_COLUMN: usize = 5;
const ROW_CAP: usize = 1_000;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Spike {
    pub column: String,
    #[serde(skip)]
    pub col: usize,
    pub value: f64,
    pub value_text: String,
    /// Exact count on every row.
    pub count: u64,
    /// Count in the data the model was fitted on.
    pub fitted_count: u64,
    pub expected: f64,
    pub p_value: f64,
    pub distinct_values: usize,
    /// No other values within the kernel window.
    pub isolated: bool,
    pub neighbours: u64,
    pub window: f64,
    pub resolution: f64,
    pub rows: Vec<u64>,
    pub fitted_on_sample: bool,
}

pub(crate) fn search(
    cols: &[Col],
    p: &DatasetProfile,
    s: &RowSampler,
    keys: &HashMap<usize, usize>,
) -> Vec<Spike> {
    let mut out = Vec::new();
    for c in cols.iter().filter(|c| c.quant && !c.index_like) {
        let (vc, sampled) = values_of(c, p, s, keys);
        out.extend(fit(c, &vc, sampled));
    }
    let tests: usize = cols
        .iter()
        .filter(|c| c.quant && !c.index_like)
        .map(|c| values_of(c, p, s, keys).0.len())
        .sum();
    let level = ALPHA / tests.max(1) as f64;
    out.retain(|s| s.p_value <= level);
    // Strongest few per column.
    out.sort_by(|a, b| a.p_value.total_cmp(&b.p_value));
    let mut per: HashMap<usize, usize> = Default::default();
    out.retain(|s| {
        let k = per.entry(s.col).or_default();
        *k += 1;
        *k <= PER_COLUMN
    });
    out
}

/// Distinct values and their counts. Exact counts over every row when
/// profiling kept them; one row per key when a repeating key determines
/// the column (its rows are not independent observations); otherwise the
/// row sample.
fn values_of(
    c: &Col,
    p: &DatasetProfile,
    s: &RowSampler,
    keys: &HashMap<usize, usize>,
) -> (Vec<(f64, u64)>, bool) {
    if let Some(&k) = keys.get(&c.idx) {
        let mut seen = std::collections::HashSet::new();
        let v: Vec<f64> = s.values[c.idx]
            .iter()
            .zip(&s.hashes[k])
            .filter(|(x, h)| x.is_finite() && **h != 0 && seen.insert(**h))
            .map(|(x, _)| *x)
            .collect();
        return (counts_from(&v), true);
    }
    match &p.columns[c.idx].numeric {
        Some(n) if !n.sorted_values.is_empty() => (n.sorted_values.clone(), false),
        _ => (counts_from(&s.values[c.idx]), true),
    }
}

fn counts_from(v: &[f64]) -> Vec<(f64, u64)> {
    let mut x: Vec<f64> = v.iter().copied().filter(|x| x.is_finite()).collect();
    x.sort_by(|a, b| a.total_cmp(b));
    let mut out: Vec<(f64, u64)> = Vec::new();
    for v in x {
        match out.last_mut() {
            Some((u, k)) if *u == v => *k += 1,
            _ => out.push((v, 1)),
        }
    }
    out
}

/// The step between neighbouring distinct values around value `i`,
/// learned from the column: the median spacing among its nearby distinct
/// values, leaving out the two gaps that touch `i` itself (those are what
/// isolation is judged on). A column recorded on a grid such as
/// 0, 0.05, 0.1, 0.2 gets a step of 0.05 there, not its decimal resolution.
fn local_step(vc: &[(f64, u64)], i: usize, res: f64) -> f64 {
    const K: usize = 6;
    let d = vc.len();
    let lo = i.saturating_sub(K);
    let hi = (i + K).min(d - 1);
    let mut sp: Vec<f64> = (lo..hi)
        .filter(|&j| j + 1 != i && j != i)
        .map(|j| vc[j + 1].0 - vc[j].0)
        .collect();
    if sp.is_empty() {
        return res;
    }
    sp.sort_by(|a, b| a.total_cmp(b));
    sp[sp.len() / 2].max(res)
}

fn fit(c: &Col, vc: &[(f64, u64)], sampled: bool) -> Vec<Spike> {
    let d = vc.len();
    if d < 3 {
        return Vec::new();
    }
    let n: u64 = vc.iter().map(|x| x.1).sum();
    // Robust spread from the weighted values.
    let q = |p: f64| {
        let target = (p * (n - 1) as f64).round() as u64;
        let mut acc = 0;
        for (v, k) in vc {
            acc += k;
            if acc > target {
                return *v;
            }
        }
        vc[d - 1].0
    };
    let mean = vc.iter().map(|(v, k)| v * *k as f64).sum::<f64>() / n as f64;
    let sd = (vc
        .iter()
        .map(|(v, k)| (v - mean).powi(2) * *k as f64)
        .sum::<f64>()
        / n as f64)
        .sqrt();
    let iqr = q(0.75) - q(0.25);
    let spread = if iqr > 0.0 { sd.min(iqr / 1.34) } else { sd };
    let bw = 0.9 * spread * (n as f64).powf(-0.2);
    let (vmin, vmax) = (vc[0].0, vc[d - 1].0);
    let mut found = Vec::new();
    for i in 0..d {
        let (v, k) = vc[i];
        if k < 2 {
            continue;
        }
        let res = local_step(vc, i, c.res);
        let w = bw.max(2.0 * res);
        let (mut lo, mut hi) = (i, i + 1);
        while lo > 0 && vc[lo - 1].0 >= v - w {
            lo -= 1;
        }
        while hi < d && vc[hi].0 <= v + w {
            hi += 1;
        }
        let window_sum: u64 = vc[lo..hi].iter().map(|x| x.1).sum();
        // Only the part of the window inside the column's range can hold
        // values; at the edge of the range the window is cut.
        let span = (v + w).min(vmax) - (v - w).max(vmin);
        let grid = (span / res + 1.0).max(2.0);
        let m = window_sum - k;
        let others = hi - lo - 1;
        // The local density needs neighbours to be estimated; a value with
        // none at all is judged as isolated instead.
        if m > 0 && others < 2 {
            continue;
        }
        let lambda = if m == 0 {
            0.5 / (grid - 1.0).max(1.0)
        } else {
            expected_linear(vc, lo, hi, i, v, res, w, vmin, vmax)
        };
        if (k as f64) <= lambda {
            continue;
        }
        let pv = stats::poisson_sf(k, lambda);
        found.push(Spike {
            column: c.name.clone(),
            col: c.idx,
            value: v,
            value_text: if c.dated {
                crate::profile::token::civil_from_days(v as i64)
            } else {
                format!("{v}")
            },
            count: 0,
            fitted_count: k,
            expected: lambda,
            p_value: pv,
            distinct_values: d,
            isolated: m == 0,
            neighbours: m,
            window: w,
            resolution: res,
            rows: Vec::new(),
            fitted_on_sample: sampled,
        });
    }
    found
}

/// Expected count at value `i` from a straight line fitted to the counts of
/// the other recording steps in its window (empty steps count as zero).
/// Inside the bulk this is the local average; at the edge of the range,
/// where the window is one-sided, it follows the trend of the density
/// instead of averaging it away (so a decaying distribution's first value
/// is not mistaken for a heap).
#[allow(clippy::too_many_arguments)]
fn expected_linear(
    vc: &[(f64, u64)],
    lo: usize,
    hi: usize,
    i: usize,
    v: f64,
    res: f64,
    w: f64,
    vmin: f64,
    vmax: f64,
) -> f64 {
    let l = ((v - (v - w).max(vmin)) / res + 1e-9).floor();
    let r = (((v + w).min(vmax) - v) / res + 1e-9).floor();
    // Sums over the integer steps t in [-l, r] without 0.
    let sum1 = |a: f64| a * (a + 1.0) / 2.0;
    let sum2 = |a: f64| a * (a + 1.0) * (2.0 * a + 1.0) / 6.0;
    let n = l + r;
    if n < 1.0 {
        return 0.5;
    }
    let st = sum1(r) - sum1(l);
    let stt = sum2(r) + sum2(l);
    let (mut sy, mut sty) = (0.0, 0.0);
    for (j, &(x, c)) in vc.iter().enumerate().take(hi).skip(lo) {
        if j == i {
            continue;
        }
        let t = ((x - v) / res).round();
        sy += c as f64;
        sty += t * c as f64;
    }
    let mean = (sy + 0.5) / n;
    let den = n * stt - st * st;
    if den <= 0.0 {
        return mean;
    }
    let b = (n * sty - st * sy) / den;
    let a = (sy - b * st) / n;
    a.max(mean.min(0.5)).max(0.5 / n)
}

impl Spike {
    pub(crate) fn apply(&mut self, b: &Batch) {
        for (i, &x) in b.num[self.col].iter().enumerate() {
            if x == self.value {
                self.count += 1;
                if self.rows.len() < ROW_CAP {
                    self.rows.push(b.row0 + i as u64);
                }
            }
        }
    }

    pub(crate) fn finding(&self, _cols: &[Col]) -> Option<Finding> {
        let name = &self.column;
        let v = &self.value_text;
        let base = |method: &str, cat, status, title: String| {
            Finding::new(
                method,
                super::VERSION,
                &format!("{name}\u{1f}{v}"),
                cat,
                status,
                title,
            )
            .vars([name.as_str()])
            .rows(self.rows.iter().copied(), self.count)
            .approximate(self.fitted_on_sample)
            .param(
                "model",
                "local kernel density of the column's own values, Poisson count test",
            )
            .param(
                "window",
                "Silverman bandwidth, at least two recording steps",
            )
            .param("alpha_family_wise", ALPHA)
            .param(
                "correction",
                "Bonferroni over every distinct value tested in the dataset",
            )
            .evidence("value", self.value)
            .evidence("occurrences", self.count)
            .evidence("expected from neighbouring values", self.expected)
            .evidence("p-value", self.p_value)
            .evidence("distinct values in column", self.distinct_values)
            .evidence("other values within the window", self.neighbours)
            .evidence("window (± value units)", self.window)
            .evidence("recording resolution", self.resolution)
        };
        Some(if self.isolated {
            base(
                "integrity.placeholder_candidate",
                Category::PlaceholderValue,
                Status::Suspicious,
                format!("Value {v} in '{name}' occurs {} times with no other values anywhere near it", self.count),
            )
            .support(Support::Moderate, format!("The column's own distribution predicts about {:.2} occurrences of a value there; {} is far beyond chance (p = {:.1e}).", self.expected, self.count, self.p_value))
            .alt("A code for 'not recorded' or 'not applicable' (a placeholder).")
            .alt("A genuine value at an extreme that recurs for a real reason (e.g. a device limit).")
            .alt("A subgroup recorded in different units or on a different scale.")
            .next("Check these rows against related columns before treating the value as missing.")
        } else {
            base(
                "distribution.value_heaping",
                Category::Distribution,
                Status::Unusual,
                format!("Value {v} in '{name}' occurs {} times, about {:.0}× what neighbouring values suggest", self.count, self.count as f64 / self.expected.max(1e-9)),
            )
            .support(Support::Moderate, format!("Significant against the column's local density (p = {:.1e}), but heaping often has an innocent cause.", self.p_value))
            .alt("Rounding or a preference for round numbers when values were recorded.")
            .alt("A default value filled in by a form or device.")
            .alt("A genuine common value (e.g. a standard dose or a policy threshold).")
            .next("Find out whether this value was entered by default; if so, consider treating it as unknown.")
        })
    }
}
