//! Paired comparisons: two measurements on the same people (before and
//! after, left and right eye, two raters). Numbers get the paired t-test
//! and the Wilcoxon signed-rank test; labels get McNemar's test and
//! Cohen's kappa. Only rows with both values count.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use super::compare::skew_p;
use super::{dist, table};
use crate::ingest::{IngestOptions, Source};
use crate::{NduError, Result};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PairedSpec {
    /// "number" or "label".
    pub kind: String,
    pub first: String,
    pub second: String,
    #[serde(default)]
    pub missing_tokens: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Test {
    pub name: String,
    pub statistic_name: String,
    pub statistic: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub df: Option<f64>,
    pub p: f64,
    /// Why this test, in a sentence.
    pub note: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum PairedResult {
    Numbers {
        first_mean: f64,
        second_mean: f64,
        first_sd: f64,
        second_sd: f64,
        /// Second minus first.
        mean_diff: f64,
        sd_diff: f64,
        ci: [f64; 2],
        median_diff: f64,
        /// Cohen's d for paired data: mean difference over its SD.
        dz: f64,
        /// Differences: for the chart (at most 3,000, evenly sampled).
        pairs: Vec<[f64; 2]>,
        t: Test,
        wilcoxon: Test,
        /// "t" when the differences look symmetric, else "wilcoxon".
        lead: String,
    },
    Labels {
        levels: Vec<String>,
        /// counts[first level][second level]
        counts: Vec<Vec<u64>>,
        agreement: f64,
        kappa: f64,
        kappa_ci: [f64; 2],
        #[serde(default, skip_serializing_if = "Option::is_none")]
        mcnemar: Option<Test>,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Paired {
    pub first: String,
    pub second: String,
    pub n: u64,
    pub rows_left_out: u64,
    pub result: PairedResult,
    pub warnings: Vec<String>,
}

pub fn paired(source: &Source, opts: &IngestOptions, spec: &PairedSpec) -> Result<Paired> {
    if spec.first == spec.second {
        return Err(NduError::InvalidInput(
            "choose two different columns".into(),
        ));
    }
    let c = table::read(
        source,
        opts,
        &[&spec.first, &spec.second],
        &spec.missing_tokens,
    )?;
    let mut warnings = Vec::new();
    let (n, result) = if spec.kind == "label" {
        let mut tab: BTreeMap<(String, String), u64> = BTreeMap::new();
        let mut levels: Vec<String> = Vec::new();
        for (a, b) in c.values[0].iter().zip(&c.values[1]) {
            if let (Some(a), Some(b)) = (a, b) {
                *tab.entry((a.clone(), b.clone())).or_default() += 1;
                for v in [a, b] {
                    if !levels.contains(v) {
                        levels.push(v.clone());
                    }
                }
            }
        }
        levels.sort();
        if levels.len() > 20 {
            return Err(NduError::InvalidInput(format!(
                "the two columns share {} different values; paired labels need 20 or fewer",
                levels.len()
            )));
        }
        let k = levels.len();
        let mut counts = vec![vec![0u64; k]; k];
        for ((a, b), v) in &tab {
            let i = levels.iter().position(|x| x == a).unwrap();
            let j = levels.iter().position(|x| x == b).unwrap();
            counts[i][j] = *v;
        }
        let n: u64 = tab.values().sum();
        if n == 0 {
            return Err(NduError::InvalidInput("no rows have both values".into()));
        }
        let (agreement, kappa, kappa_ci) = kappa(&counts);
        let mcnemar = (k == 2).then(|| mcnemar(counts[0][1], counts[1][0]));
        if k > 2 {
            warnings.push(
                "McNemar's test needs two values; with more, agreement and kappa are reported."
                    .into(),
            );
        }
        (
            n,
            PairedResult::Labels {
                levels,
                counts,
                agreement,
                kappa,
                kappa_ci,
                mcnemar,
            },
        )
    } else {
        let mut a = Vec::new();
        let mut b = Vec::new();
        for (x, y) in c.values[0].iter().zip(&c.values[1]) {
            if let (Some(x), Some(y)) = (table::number(x), table::number(y)) {
                a.push(x);
                b.push(y);
            }
        }
        let n = a.len();
        if n < 3 {
            return Err(NduError::InvalidInput(format!(
                "paired tests need at least 3 rows with both numbers; there are {n}"
            )));
        }
        let d: Vec<f64> = a.iter().zip(&b).map(|(x, y)| y - x).collect();
        let (ma, sa) = mean_sd(&a);
        let (mb, sb) = mean_sd(&b);
        let (md, sd) = mean_sd(&d);
        let nf = n as f64;
        let se = sd / nf.sqrt();
        let q = dist::t_quantile(0.975, nf - 1.0);
        let tstat = md / se;
        let t = Test {
            name: "Paired t-test".into(),
            statistic_name: "t".into(),
            statistic: tstat,
            df: Some(nf - 1.0),
            p: if se > 0.0 { dist::t_two_sided(tstat, nf - 1.0) } else { f64::NAN },
            note: "Compares the mean of the differences with zero; assumes the differences are roughly symmetric.".into(),
        };
        let wilcoxon = signed_rank(&d);
        let skewed = skew_p(&d).is_some_and(|p| p < 0.001);
        let mut sorted = d.clone();
        sorted.sort_by(|x, y| x.total_cmp(y));
        let median_diff = if n % 2 == 1 {
            sorted[n / 2]
        } else {
            0.5 * (sorted[n / 2 - 1] + sorted[n / 2])
        };
        let step = n.div_ceil(3000).max(1);
        let pairs = a
            .iter()
            .zip(&b)
            .step_by(step)
            .map(|(x, y)| [*x, *y])
            .collect();
        let (big, small) = (ma.abs().max(mb.abs()), ma.abs().min(mb.abs()));
        if big > 0.0 && small < big / 10.0 {
            warnings.push(format!(
                "The two columns differ about {:.0}-fold in their means; paired tests assume the same measurement taken twice, so check that '{}' and '{}' measure the same thing.",
                big / small.max(f64::MIN_POSITIVE),
                spec.first,
                spec.second
            ));
        }
        if skewed {
            warnings.push("The differences are skewed (D'Agostino p < 0.001), so the Wilcoxon signed-rank test leads.".into());
        }
        (
            n as u64,
            PairedResult::Numbers {
                first_mean: ma,
                second_mean: mb,
                first_sd: sa,
                second_sd: sb,
                mean_diff: md,
                sd_diff: sd,
                ci: [md - q * se, md + q * se],
                median_diff,
                dz: if sd > 0.0 { md / sd } else { f64::NAN },
                pairs,
                t,
                wilcoxon,
                lead: if skewed { "wilcoxon" } else { "t" }.into(),
            },
        )
    };
    Ok(Paired {
        first: spec.first.clone(),
        second: spec.second.clone(),
        n,
        rows_left_out: c.rows as u64 - n,
        result,
        warnings,
    })
}

fn mean_sd(v: &[f64]) -> (f64, f64) {
    let n = v.len() as f64;
    let m = v.iter().sum::<f64>() / n;
    let ss: f64 = v.iter().map(|x| (x - m).powi(2)).sum();
    (m, (ss / (n - 1.0)).sqrt())
}

/// Wilcoxon signed-rank test, zero differences dropped (Wilcoxon's method).
/// As SciPy: exact when there are at most 50 non-zero differences and no
/// ties or zeros; with ties or zeros, every sign assignment when there are at
/// most 13; otherwise the normal approximation with the tie correction.
pub fn signed_rank(d: &[f64]) -> Test {
    let mut nz: Vec<f64> = d.iter().copied().filter(|x| *x != 0.0).collect();
    let zeros = d.len() - nz.len();
    nz.sort_by(|a, b| a.abs().total_cmp(&b.abs()));
    let n = nz.len();
    let mut ranks = vec![0.0; n];
    let mut tie_term = 0.0;
    let mut i = 0;
    while i < n {
        let mut j = i;
        while j + 1 < n && nz[j + 1].abs() == nz[i].abs() {
            j += 1;
        }
        let r = (i + j) as f64 / 2.0 + 1.0;
        for x in ranks.iter_mut().take(j + 1).skip(i) {
            *x = r;
        }
        let t = (j - i + 1) as f64;
        tie_term += t * t * t - t;
        i = j + 1;
    }
    let rplus: f64 = nz
        .iter()
        .zip(&ranks)
        .filter(|(x, _)| **x > 0.0)
        .map(|(_, r)| r)
        .sum();
    let total = (n * (n + 1)) as f64 / 2.0;
    let w = rplus.min(total - rplus);
    let ties = tie_term > 0.0;
    let mut note =
        "Ranks the sizes of the differences; makes no assumption about their shape.".to_string();
    if zeros > 0 {
        note.push_str(&format!(" {zeros} pairs with no difference were left out."));
    }
    let p = if n == 0 {
        f64::NAN
    } else if n <= 50 && !ties && zeros == 0 {
        // Exact null distribution of the rank sum.
        let max = n * (n + 1) / 2;
        let mut c = vec![0f64; max + 1];
        c[0] = 1.0;
        for k in 1..=n {
            for s in (k..=max).rev() {
                c[s] += c[s - k];
            }
        }
        let all: f64 = c.iter().sum();
        let tail: f64 = c.iter().take(w as usize + 1).sum();
        (2.0 * tail / all).min(1.0)
    } else if n <= 13 {
        // Ties or zeros with few pairs: every sign assignment of the ranks
        // (2^n at most 8,192), as SciPy's permutation test does.
        let mut hit = 0u64;
        for m in 0u32..(1 << n) {
            let s: f64 = (0..n).filter(|i| m >> i & 1 == 1).map(|i| ranks[i]).sum();
            if s.min(total - s) <= w + 1e-9 {
                hit += 1;
            }
        }
        hit as f64 / (1u64 << n) as f64
    } else {
        let nf = n as f64;
        let mean = nf * (nf + 1.0) / 4.0;
        let var = nf * (nf + 1.0) * (2.0 * nf + 1.0) / 24.0 - tie_term / 48.0;
        dist::z_two_sided((w - mean) / var.sqrt())
    };
    Test {
        name: "Wilcoxon signed-rank test".into(),
        statistic_name: "W".into(),
        statistic: w,
        df: None,
        p,
        note,
    }
}

/// McNemar's test on the two discordant counts: exact binomial when they
/// are few, else chi-square with continuity correction.
pub fn mcnemar(b: u64, c: u64) -> Test {
    let n = b + c;
    if n < 25 {
        let k = b.min(c);
        let cdf = if k >= n {
            1.0
        } else {
            dist::beta_inc((n - k) as f64, k as f64 + 1.0, 0.5)
        };
        Test {
            name: "McNemar's exact test".into(),
            statistic_name: "discordant pairs".into(),
            statistic: n as f64,
            df: None,
            p: (2.0 * cdf).min(1.0),
            note: format!("Compares the {b} and {c} pairs that changed in each direction; exact because they are few."),
        }
    } else {
        let x = ((b as f64 - c as f64).abs() - 1.0).max(0.0).powi(2) / n as f64;
        Test {
            name: "McNemar's test".into(),
            statistic_name: "χ²".into(),
            statistic: x,
            df: Some(1.0),
            p: dist::chi2_sf(x, 1.0),
            note: format!("Compares the {b} and {c} pairs that changed in each direction, with continuity correction."),
        }
    }
}

/// Observed agreement, Cohen's kappa and its 95% CI (large-sample SE of
/// Fleiss, Cohen and Everitt).
pub fn kappa(t: &[Vec<u64>]) -> (f64, f64, [f64; 2]) {
    let k = t.len();
    let n: f64 = t.iter().flatten().sum::<u64>() as f64;
    let p: Vec<Vec<f64>> = t
        .iter()
        .map(|r| r.iter().map(|x| *x as f64 / n).collect())
        .collect();
    let row: Vec<f64> = p.iter().map(|r| r.iter().sum()).collect();
    let col: Vec<f64> = (0..k).map(|j| p.iter().map(|r| r[j]).sum()).collect();
    let po: f64 = (0..k).map(|i| p[i][i]).sum();
    let pe: f64 = (0..k).map(|i| row[i] * col[i]).sum();
    let kap = (po - pe) / (1.0 - pe);
    let mut a = 0.0;
    for i in 0..k {
        a += p[i][i] * (1.0 - (row[i] + col[i]) * (1.0 - kap)).powi(2);
    }
    let mut b = 0.0;
    for i in 0..k {
        for j in 0..k {
            if i != j {
                b += p[i][j] * (col[i] + row[j]).powi(2);
            }
        }
    }
    b *= (1.0 - kap).powi(2);
    let c = (kap - pe * (1.0 - kap)).powi(2);
    let se = ((a + b - c).max(0.0) / n).sqrt() / (1.0 - pe);
    (
        po,
        kap,
        [
            kap - 1.959_963_984_540_054 * se,
            kap + 1.959_963_984_540_054 * se,
        ],
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn close(a: f64, b: f64, tol: f64) {
        assert!((a - b).abs() <= tol * b.abs().max(1e-300), "{a} vs {b}");
    }

    // Reference: scipy 1.18 stats.ttest_rel, stats.wilcoxon,
    // statsmodels 0.15 mcnemar and cohens_kappa.
    #[test]
    fn matches_scipy() {
        let a = [
            12.1, 14.3, 11.8, 15.2, 13.9, 12.5, 16.1, 14.8, 13.3, 12.9, 15.7, 14.1,
        ];
        let b = [
            13.0, 15.1, 11.2, 16.8, 14.6, 13.9, 16.0, 16.2, 14.1, 13.0, 17.3, 15.2,
        ];
        let d: Vec<f64> = a.iter().zip(&b).map(|(x, y)| y - x).collect();
        let (md, sd) = mean_sd(&d);
        let t = md / (sd / 12f64.sqrt());
        close(t, 4.007965838160722, 1e-9);
        close(dist::t_two_sided(t, 11.0), 0.0020579826580444716, 1e-6);
        let w = signed_rank(&d);
        close(w.statistic, 5.0, 1e-12);
        close(w.p, 0.00439453125, 1e-9);
        let m = mcnemar(9, 21);
        close(m.statistic, 4.033333333333333, 1e-9);
        close(m.p, 0.04460971802493953, 1e-6);
        let m = mcnemar(3, 11);
        close(m.p, 0.057373046875, 1e-9);
        let (_, k, ci) = kappa(&[vec![40, 9], vec![21, 30]]);
        close(k, 0.4026284348864993, 1e-9);
        close(ci[0], 0.22878905912954575, 1e-6);
        // Ties and a zero: all sign assignments.
        let w = signed_rank(&[1.0, 1.0, -2.0, 3.0, 3.0, 3.0, 4.0, -1.0, 5.0, 2.0, 0.0]);
        close(w.p, 0.03125, 1e-9);
        // Many pairs with ties and zeros: normal approximation (scipy method='approx').
        let x = [
            0.6, 1.1, 0.6, -1.0, 1.2, 0.7, -0.2, 0.9, 0.7, 0.6, 0.3, 0.8, -0.4, 0.1, -0.2, 0.9,
            0.3, 0.0, -0.5, 0.0, 0.3, 0.0, 1.6, 1.3, -2.4, -1.6, 0.1, -0.1, 0.5, 0.5, 2.4, -0.8,
            -0.1, 2.3, 0.9, 1.0, -0.2, -1.3, 0.5, 0.4,
        ];
        let w = signed_rank(&x);
        close(w.statistic, 200.5, 1e-12);
        close(w.p, 0.02264188405867039, 1e-9);
    }
}
