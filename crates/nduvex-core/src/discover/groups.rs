//! Columns that move together, found by clustering on rank correlation.
//!
//! Two columns are linked only when their Spearman correlation is beyond
//! what chance would give with this many rows and this many pairs
//! (Bonferroni-corrected normal approximation). Average-linkage clustering
//! then merges columns while their average link stays beyond that bound, so
//! the number and size of groups come from the data. When discovery has
//! already found a label that shifts most columns at once (a batch-like
//! effect), values are centred within each label first, so the groups
//! reflect co-movement rather than the shared shift.

use serde::{Deserialize, Serialize};

use super::{stats, Col};
use crate::findings::{Category, Finding, Status, Support};
use crate::profile::sample::RowSampler;

/// Family-wise false-alarm rate.
pub const ALPHA: f64 = 1e-3;
const WORK: f64 = 2e8;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ColumnGroup {
    pub columns: Vec<String>,
    pub mean_abs_rho: f64,
    pub min_abs_rho: f64,
    /// Correlation beyond which a link counts as real.
    pub critical_rho: f64,
}

fn spearman(a: &[f64], b: &[f64]) -> Option<f64> {
    let (x, y): (Vec<f64>, Vec<f64>) = a
        .iter()
        .zip(b)
        .filter(|(p, q)| p.is_finite() && q.is_finite())
        .map(|(p, q)| (*p, *q))
        .unzip();
    if x.len() < 10 {
        return None;
    }
    let (rx, ry) = (stats::ranks(&x), stats::ranks(&y));
    let n = rx.len() as f64;
    let m = (n + 1.0) / 2.0;
    let (mut sxy, mut sxx, mut syy) = (0.0, 0.0, 0.0);
    for (p, q) in rx.iter().zip(&ry) {
        sxy += (p - m) * (q - m);
        sxx += (p - m).powi(2);
        syy += (q - m).powi(2);
    }
    (sxx > 0.0 && syy > 0.0).then(|| sxy / (sxx * syy).sqrt())
}

pub(crate) fn search(cols: &[Col], s: &RowSampler, adjust_by: Option<usize>) -> Vec<ColumnGroup> {
    let n = s.rows.len();
    if n < 10 {
        return Vec::new();
    }
    let cap = ((2.0 * WORK / n as f64).sqrt() as usize).max(3);
    let q: Vec<&Col> = cols
        .iter()
        .filter(|c| c.quant && !c.index_like)
        .take(cap)
        .collect();
    let k = q.len();
    if k < 3 {
        return Vec::new();
    }
    let pairs = (k * (k - 1) / 2) as f64;
    let z = stats::norm_inv(1.0 - ALPHA / (2.0 * pairs));
    let crit = (z / ((n as f64) - 1.0).sqrt()).min(0.999);
    let values: Vec<std::borrow::Cow<[f64]>> = q
        .iter()
        .map(|c| match adjust_by {
            Some(g) => std::borrow::Cow::Owned(centre(&s.values[c.idx], &s.hashes[g])),
            None => std::borrow::Cow::Borrowed(&s.values[c.idx][..]),
        })
        .collect();
    let mut rho = vec![0.0f64; k * k];
    for i in 0..k {
        for j in i + 1..k {
            let r = spearman(&values[i], &values[j]).unwrap_or(0.0).abs();
            rho[i * k + j] = r;
            rho[j * k + i] = r;
        }
    }
    // Average linkage on similarity |rho|.
    let mut clusters: Vec<Vec<usize>> = (0..k).map(|i| vec![i]).collect();
    let mut sim: Vec<Vec<f64>> = (0..k)
        .map(|i| (0..k).map(|j| rho[i * k + j]).collect())
        .collect();
    loop {
        let mut best = (0, 0, -1.0);
        for i in 0..clusters.len() {
            for j in i + 1..clusters.len() {
                if sim[i][j] > best.2 {
                    best = (i, j, sim[i][j]);
                }
            }
        }
        let (i, j, v) = best;
        if v < crit || clusters.len() < 2 {
            break;
        }
        let (ni, nj) = (clusters[i].len() as f64, clusters[j].len() as f64);
        for t in 0..clusters.len() {
            if t != i && t != j {
                let merged = (sim[i][t] * ni + sim[j][t] * nj) / (ni + nj);
                sim[i][t] = merged;
                sim[t][i] = merged;
            }
        }
        let moved = clusters.remove(j);
        clusters[i].extend(moved);
        sim.remove(j);
        for row in sim.iter_mut() {
            row.remove(j);
        }
    }
    let mut out: Vec<ColumnGroup> = clusters
        .into_iter()
        .filter(|c| c.len() >= 2)
        .map(|c| {
            let mut vals = Vec::new();
            for a in 0..c.len() {
                for b in a + 1..c.len() {
                    vals.push(rho[c[a] * k + c[b]]);
                }
            }
            ColumnGroup {
                columns: c.iter().map(|&i| q[i].name.clone()).collect(),
                mean_abs_rho: vals.iter().sum::<f64>() / vals.len() as f64,
                min_abs_rho: vals.iter().copied().fold(f64::INFINITY, f64::min),
                critical_rho: crit,
            }
        })
        .collect();
    out.sort_by_key(|g| std::cmp::Reverse(g.columns.len()));
    out
}

/// Subtract each label's median.
fn centre(v: &[f64], g: &[u64]) -> Vec<f64> {
    let mut by: std::collections::HashMap<u64, Vec<f64>> = Default::default();
    for (x, h) in v.iter().zip(g) {
        if x.is_finite() {
            by.entry(*h).or_default().push(*x);
        }
    }
    let med: std::collections::HashMap<u64, f64> = by
        .into_iter()
        .map(|(h, mut xs)| (h, stats::median(&mut xs)))
        .collect();
    v.iter()
        .zip(g)
        .map(|(x, h)| x - med.get(h).copied().unwrap_or(0.0))
        .collect()
}

pub(crate) fn finding(g: &[ColumnGroup]) -> Option<Finding> {
    if g.is_empty() {
        return None;
    }
    let sizes: Vec<usize> = g.iter().map(|x| x.columns.len()).collect();
    Some(
        Finding::new("structure.column_groups", super::VERSION, "groups", Category::Relationship, Status::Observation,
            format!("{} groups of columns move together ({} columns in all)", g.len(), sizes.iter().sum::<usize>()))
            .vars(g.iter().flat_map(|x| x.columns.iter().cloned()))
            .param("measure", "Spearman rank correlation, average linkage")
            .param("alpha_family_wise", ALPHA)
            .param("link_threshold", "critical |rho| from a Bonferroni-corrected normal approximation")
            .evidence("group sizes", &sizes)
            .evidence("critical |rho|", g[0].critical_rho)
            .evidence("groups", g.iter().map(|x| (x.columns.clone(), x.mean_abs_rho)).collect::<Vec<_>>())
            .support(Support::Moderate, "Every link inside a group is stronger than chance allows for this many rows and pairs.")
            .alt("The columns measure one underlying quantity or process (a module, a scale, a panel).")
            .alt("A shared technical factor, such as batch or time, moves them together.")
            .next("Treat each group as a unit when modelling; check whether a shared technical factor explains it."),
    )
}
