//! Columns whose values fall into separate groups with empty space between
//! them, such as a measurement recorded in g/dL for most rows and in g/L
//! for some.
//!
//! Distinct values are sorted (on a log scale when all are positive, so a
//! change of unit is a shift). Under any smooth distribution the gap
//! between neighbouring values, divided by the average of the gaps on both
//! sides of it, follows a known law (one exponential spacing over the mean
//! of 2k others). The most extreme gap in a column is tested against that
//! law, corrected for the number of gaps and columns. A significant gap splits the column into groups;
//! their medians and the ratio between them are reported.

use serde::{Deserialize, Serialize};

use super::{Batch, Col, ALPHA};
use crate::findings::{Category, Finding, Status, Support};
use crate::profile::sample::RowSampler;

/// Spacings on each side used to estimate the local average spacing.
const LOCAL: usize = 20;
/// Distinct values needed on each side of a gap to estimate the spacing
/// there; fewer than this on one side is a handful of outliers, which the
/// anomaly and spike models judge instead.
const MIN_SIDE: usize = 5;
const ROW_CAP: usize = 1_000;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Separation {
    pub column: String,
    #[serde(skip)]
    pub col: usize,
    pub log_scale: bool,
    /// Values below `cut` form the lower group.
    pub cut: f64,
    pub lower_median: f64,
    pub upper_median: f64,
    /// upper median / lower median (log scale only).
    pub ratio: Option<f64>,
    pub normalised_gap: f64,
    pub p_value: f64,
    /// Rows in the smaller group, counted on every row.
    pub minority_upper: bool,
    pub minority_count: u64,
    pub majority_count: u64,
    pub rows: Vec<u64>,
}

pub(crate) fn search(cols: &[Col], s: &RowSampler) -> Vec<Separation> {
    let cand: Vec<&Col> = cols
        .iter()
        .filter(|c| c.quant && !c.index_like && !c.dated)
        .collect();
    let level = ALPHA / cand.len().max(1) as f64;
    let mut out = Vec::new();
    for c in cand {
        let mut v: Vec<f64> = s.values[c.idx]
            .iter()
            .copied()
            .filter(|x| x.is_finite())
            .collect();
        if v.len() < 2 * MIN_SIDE + 2 {
            continue;
        }
        let log = v.iter().all(|x| *x > 0.0);
        if log {
            v.iter_mut().for_each(|x| *x = x.log10());
        }
        v.sort_by(|a, b| a.total_cmp(b));
        let n = v.len();
        // Spacings between distinct values: ties from rounding carry no
        // information about gaps, and would make the local spacing zero.
        let mut u = v.clone();
        u.dedup();
        if u.len() < 2 * MIN_SIDE + 2 {
            continue;
        }
        let sp: Vec<f64> = u.windows(2).map(|w| w[1] - w[0]).collect();
        let mut pre = vec![0.0; sp.len() + 1];
        for (i, x) in sp.iter().enumerate() {
            pre[i + 1] = pre[i] + x;
        }
        // The window is symmetric (equal spacings on both sides), so a
        // density that thins out steadily, as in a skewed tail, is matched
        // on average and does not look like a gap.
        let mut best: Option<(usize, f64, f64)> = None;
        for i in 0..sp.len() {
            let k = LOCAL.min(i).min(sp.len() - 1 - i);
            if k < MIN_SIDE {
                continue;
            }
            let around = (pre[i] - pre[i - k]) + (pre[i + 1 + k] - pre[i + 1]);
            let mean = around / (2 * k) as f64;
            if mean <= 0.0 {
                continue;
            }
            let g = sp[i] / mean;
            // One spacing against the mean of 2k others, all Exp under a
            // smooth density: P(ratio >= g) = (1 + g/2k)^(-2k).
            let pv = (1.0 + g / (2 * k) as f64).powf(-((2 * k) as f64));
            if best.map(|b| pv < b.2).unwrap_or(true) {
                best = Some((i, g, pv));
            }
        }
        let Some((gi, g, pv)) = best else { continue };
        let tested = sp.len().saturating_sub(2 * MIN_SIDE).max(1);
        let p = (pv * tested as f64).min(1.0);
        if p > level {
            continue;
        }
        let cut_v = (u[gi] + u[gi + 1]) / 2.0;
        let i = v.partition_point(|x| *x < cut_v) - 1;
        let _ = n;
        let (lower, upper) = (&v[..=i], &v[i + 1..]);
        let med = |x: &[f64]| {
            let m = x[x.len() / 2];
            if log {
                10f64.powf(m)
            } else {
                m
            }
        };
        let cut_t = (v[i] + v[i + 1]) / 2.0;
        let cut = if log { 10f64.powf(cut_t) } else { cut_t };
        let (lm, um) = (med(lower), med(upper));
        out.push(Separation {
            column: c.name.clone(),
            col: c.idx,
            log_scale: log,
            cut,
            lower_median: lm,
            upper_median: um,
            ratio: (log && lm > 0.0).then_some(um / lm),
            normalised_gap: g,
            p_value: p,
            minority_upper: upper.len() <= lower.len(),
            minority_count: 0,
            majority_count: 0,
            rows: Vec::new(),
        });
    }
    out
}

impl Separation {
    pub(crate) fn apply(&mut self, b: &Batch) {
        for (i, &x) in b.num[self.col].iter().enumerate() {
            if !x.is_finite() {
                continue;
            }
            let upper = x > self.cut;
            if upper == self.minority_upper {
                self.minority_count += 1;
                if self.rows.len() < ROW_CAP {
                    self.rows.push(b.row0 + i as u64);
                }
            } else {
                self.majority_count += 1;
            }
        }
    }

    pub(crate) fn finding(&self) -> Finding {
        let side = if self.minority_upper {
            "upper"
        } else {
            "lower"
        };
        let ratio = self
            .ratio
            .map(|r| format!(", the upper group about {r:.1}× the lower"))
            .unwrap_or_default();
        let mut f = Finding::new("distribution.separated_groups", super::VERSION, &self.column, Category::Distribution, Status::Suspicious,
            format!("'{}' splits into two separate groups of values{ratio}; {} rows are in the smaller ({side}) group", self.column, self.minority_count))
            .vars([self.column.as_str()])
            .rows(self.rows.iter().copied(), self.minority_count)
            .param("model", "spacing between distinct sorted values against the mean of the spacings on both sides, exponential under a smooth distribution")
            .param("scale", if self.log_scale { "log (all values positive)" } else { "linear" })
            .param("local_window", LOCAL)
            .param("alpha_family_wise", ALPHA)
            .evidence("lower group median", self.lower_median)
            .evidence("upper group median", self.upper_median)
            .evidence("boundary between groups", self.cut)
            .evidence("largest normalised gap", self.normalised_gap)
            .evidence("p-value of that gap", self.p_value)
            .evidence("rows in smaller group", self.minority_count)
            .evidence("rows in larger group", self.majority_count)
            .support(Support::Moderate, "The empty space between the groups is far wider than the spacing of the values around it allows for a single smooth distribution.")
            .alt("Two recording conventions or units for the same quantity.")
            .alt("Two genuinely different populations mixed in one column.")
            .alt("A data-entry or scaling error in the smaller group.")
            .next("Compare the smaller group with other columns (site, date, device) to see where it comes from before rescaling or removing anything.");
        if let Some(r) = self.ratio {
            f = f.evidence("ratio of group medians", r);
            let nearest = 10f64.powf(r.log10().round());
            if (r / nearest - 1.0).abs() < 0.15 && nearest > 1.0 {
                f = f.alt(format!("The ratio is close to {nearest}, which is how a unit with a different power of ten would appear."));
            }
        }
        f
    }
}
