//! Regression: linear (ordinary least squares, with classical or robust
//! HC1 standard errors) and logistic (maximum likelihood by iteratively
//! reweighted least squares). Labels become indicator columns against their
//! most common level. Rows with any missing value in the model are left out
//! and counted.

use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};

use super::compare::cell;
use super::dist;
use crate::ingest::{self, IngestOptions, Source};
use crate::profile::token::{self, Token};
use crate::{NduError, Result};

/// Labels with more levels than this are refused as predictors.
pub const MAX_LEVELS: usize = 30;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Model {
    Linear,
    Logistic,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Predictor {
    pub name: String,
    /// "number" or "label".
    pub kind: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RegressSpec {
    pub model: Model,
    pub outcome: String,
    pub predictors: Vec<Predictor>,
    /// Linear only: heteroskedasticity-robust (HC1) standard errors.
    #[serde(default)]
    pub robust: bool,
    /// Logistic only: the outcome value counted as the event. Defaults to
    /// the less common of the two values.
    #[serde(default)]
    pub event: Option<String>,
    #[serde(default)]
    pub missing_tokens: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Term {
    /// Column name, or "column: level" for an indicator.
    pub name: String,
    pub column: String,
    pub level: Option<String>,
    pub estimate: f64,
    pub se: f64,
    pub statistic: f64,
    pub p: f64,
    pub low: f64,
    pub high: f64,
    /// Logistic: exp(estimate) and its interval.
    pub odds_ratio: Option<[f64; 3]>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Regression {
    pub model: Model,
    pub outcome: String,
    pub event: Option<String>,
    pub reference: Vec<(String, String)>,
    pub n: u64,
    pub dropped: u64,
    pub terms: Vec<Term>,
    pub robust: bool,
    /// Linear: R², adjusted R², F, its df and p. Logistic: likelihood-ratio
    /// χ², df, p, McFadden's pseudo R², AIC.
    pub fit: Vec<(String, f64)>,
    pub iterations: u32,
    pub warnings: Vec<String>,
}

enum Raw {
    Num(f64),
    Lab(String),
}

pub fn regress(source: &Source, opts: &IngestOptions, spec: &RegressSpec) -> Result<Regression> {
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
    if spec.predictors.is_empty() {
        return Err(NduError::InvalidInput(
            "choose at least one predictor".into(),
        ));
    }
    let y_idx = find(&spec.outcome)?;
    let mut preds = Vec::new();
    for p in &spec.predictors {
        if p.name == spec.outcome {
            continue;
        }
        preds.push((find(&p.name)?, p.kind == "label", p.name.clone()));
    }
    let miss: HashSet<String> = spec.missing_tokens.iter().cloned().collect();
    let logistic = spec.model == Model::Logistic;

    // Pass: complete rows only.
    let mut ys: Vec<Raw> = Vec::new();
    let mut xs: Vec<Vec<Raw>> = Vec::new();
    xs.resize_with(preds.len(), Vec::new);
    let mut dropped = 0u64;
    let mut s1 = String::new();
    let mut s2 = String::new();
    for batch in ing.batches {
        let batch = batch?;
        let cols = batch.columns();
        'row: for i in 0..batch.num_rows() {
            let y = match cell(&cols[y_idx], i, &mut s1, &miss) {
                None => {
                    dropped += 1;
                    continue;
                }
                Some(t) => {
                    if logistic {
                        Raw::Lab(t.to_string())
                    } else {
                        match token::classify(t) {
                            Token::Integer(v) => Raw::Num(v as f64),
                            Token::Float(v) => Raw::Num(v),
                            _ => {
                                dropped += 1;
                                continue;
                            }
                        }
                    }
                }
            };
            let mut row = Vec::with_capacity(preds.len());
            for &(ci, is_lab, _) in &preds {
                match cell(&cols[ci], i, &mut s2, &miss) {
                    None => {
                        dropped += 1;
                        continue 'row;
                    }
                    Some(t) if is_lab => row.push(Raw::Lab(t.to_string())),
                    Some(t) => match token::classify(t) {
                        Token::Integer(v) => row.push(Raw::Num(v as f64)),
                        Token::Float(v) => row.push(Raw::Num(v)),
                        _ => {
                            dropped += 1;
                            continue 'row;
                        }
                    },
                }
            }
            ys.push(y);
            for (c, v) in row.into_iter().enumerate() {
                xs[c].push(v);
            }
        }
    }
    let n = ys.len();

    // Outcome.
    let mut event = None;
    let y: Vec<f64> = if logistic {
        let mut counts: HashMap<&str, usize> = HashMap::new();
        for v in &ys {
            if let Raw::Lab(s) = v {
                *counts.entry(s.as_str()).or_default() += 1;
            }
        }
        if counts.len() != 2 {
            return Err(NduError::InvalidInput(format!(
                "Logistic regression needs exactly two values of '{}' among the {} rows complete on every chosen column; there {}. A predictor recorded for only some rows can cause this: try removing the one with the most gaps.",
                spec.outcome,
                n,
                if counts.len() == 1 { "is only one".to_string() } else { format!("are {}", counts.len()) }
            )));
        }
        let mut lv: Vec<(&str, usize)> = counts.into_iter().collect();
        lv.sort_by(|a, b| a.1.cmp(&b.1).then(a.0.cmp(b.0)));
        let ev = match &spec.event {
            Some(e) if lv.iter().any(|x| x.0 == e) => e.clone(),
            _ => lv[0].0.to_string(),
        };
        event = Some(ev.clone());
        ys.iter()
            .map(|v| match v {
                Raw::Lab(s) if *s == ev => 1.0,
                _ => 0.0,
            })
            .collect()
    } else {
        ys.iter()
            .map(|v| match v {
                Raw::Num(x) => *x,
                Raw::Lab(_) => f64::NAN,
            })
            .collect()
    };

    // Design matrix: intercept, numbers, indicators against the most common level.
    let mut cols_x: Vec<Vec<f64>> = vec![vec![1.0; n]];
    let mut meta: Vec<(String, String, Option<String>)> =
        vec![("(Intercept)".into(), String::new(), None)];
    let mut reference = Vec::new();
    for (c, (_, is_lab, name)) in preds.iter().enumerate() {
        if !is_lab {
            cols_x.push(
                xs[c]
                    .iter()
                    .map(|v| match v {
                        Raw::Num(x) => *x,
                        Raw::Lab(_) => f64::NAN,
                    })
                    .collect(),
            );
            meta.push((name.clone(), name.clone(), None));
            continue;
        }
        let mut counts: HashMap<&str, usize> = HashMap::new();
        for v in &xs[c] {
            if let Raw::Lab(s) = v {
                *counts.entry(s.as_str()).or_default() += 1;
            }
        }
        if counts.len() > MAX_LEVELS {
            return Err(NduError::InvalidInput(format!(
                "'{name}' has {} different values; at most {MAX_LEVELS} can enter a model",
                counts.len()
            )));
        }
        let mut lv: Vec<(&str, usize)> = counts.into_iter().collect();
        lv.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(b.0)));
        if lv.len() < 2 {
            continue;
        }
        reference.push((name.clone(), lv[0].0.to_string()));
        for (level, _) in lv.iter().skip(1) {
            cols_x.push(
                xs[c]
                    .iter()
                    .map(|v| match v {
                        Raw::Lab(s) if s == level => 1.0,
                        _ => 0.0,
                    })
                    .collect(),
            );
            meta.push((
                format!("{name}: {level}"),
                name.clone(),
                Some(level.to_string()),
            ));
        }
    }
    let p = cols_x.len();
    if n <= p {
        return Err(NduError::InvalidInput(format!(
            "{n} complete rows are too few for {p} coefficients"
        )));
    }
    let mut warnings = Vec::new();
    let out = if logistic {
        logit(&cols_x, &y, &mut warnings)
    } else {
        ols(&cols_x, &y, spec.robust)
    };
    let Some((beta, se, fit, iterations)) = out else {
        return Err(NduError::InvalidInput(
            "the predictors are collinear (one is a combination of others); remove one and try again".into(),
        ));
    };
    let df_res = (n - p) as f64;
    let q = if logistic {
        1.959_963_984_540_054
    } else {
        dist::t_quantile(0.975, df_res)
    };
    let terms = meta
        .into_iter()
        .enumerate()
        .map(|(j, (name, column, level))| {
            let stat = beta[j] / se[j];
            let pv = if logistic {
                dist::z_two_sided(stat)
            } else {
                dist::t_two_sided(stat, df_res)
            };
            let (low, high) = (beta[j] - q * se[j], beta[j] + q * se[j]);
            Term {
                name,
                column,
                level,
                estimate: beta[j],
                se: se[j],
                statistic: stat,
                p: pv,
                low,
                high,
                odds_ratio: logistic.then(|| [beta[j].exp(), low.exp(), high.exp()]),
            }
        })
        .collect();
    Ok(Regression {
        model: spec.model,
        outcome: spec.outcome.clone(),
        event,
        reference,
        n: n as u64,
        dropped,
        terms,
        robust: spec.robust && !logistic,
        fit,
        iterations,
        warnings,
    })
}

/// X'WX and X'Wz for column-major X.
fn cross(x: &[Vec<f64>], w: Option<&[f64]>, z: &[f64]) -> (Vec<Vec<f64>>, Vec<f64>) {
    let p = x.len();
    let n = z.len();
    let mut a = vec![vec![0.0; p]; p];
    let mut b = vec![0.0; p];
    for i in 0..p {
        for j in 0..=i {
            let mut s = 0.0;
            for r in 0..n {
                s += x[i][r] * x[j][r] * w.map_or(1.0, |w| w[r]);
            }
            a[i][j] = s;
            a[j][i] = s;
        }
        b[i] = (0..n)
            .map(|r| x[i][r] * z[r] * w.map_or(1.0, |w| w[r]))
            .sum();
    }
    (a, b)
}

/// Inverse of a symmetric positive-definite matrix by Cholesky; None when singular.
fn inv_spd(a: &[Vec<f64>]) -> Option<Vec<Vec<f64>>> {
    let p = a.len();
    let mut l = vec![vec![0.0; p]; p];
    let scale = (0..p)
        .map(|i| a[i][i].abs())
        .fold(0.0, f64::max)
        .max(1e-300);
    for i in 0..p {
        for j in 0..=i {
            let mut s = a[i][j];
            for k in 0..j {
                s -= l[i][k] * l[j][k];
            }
            if i == j {
                if s <= 1e-10 * scale.max(a[i][i].abs()) {
                    return None;
                }
                l[i][i] = s.sqrt();
            } else {
                l[i][j] = s / l[j][j];
            }
        }
    }
    // Invert L, then A⁻¹ = L⁻ᵀ L⁻¹.
    let mut li = vec![vec![0.0; p]; p];
    for i in 0..p {
        li[i][i] = 1.0 / l[i][i];
        for j in 0..i {
            let mut s = 0.0;
            for k in j..i {
                s -= l[i][k] * li[k][j];
            }
            li[i][j] = s / l[i][i];
        }
    }
    let mut inv = vec![vec![0.0; p]; p];
    for i in 0..p {
        for j in 0..=i {
            let s: f64 = (i..p).map(|k| li[k][i] * li[k][j]).sum();
            inv[i][j] = s;
            inv[j][i] = s;
        }
    }
    Some(inv)
}

fn mul(a: &[Vec<f64>], b: &[f64]) -> Vec<f64> {
    a.iter()
        .map(|r| r.iter().zip(b).map(|(x, y)| x * y).sum())
        .collect()
}

type FitOut = (Vec<f64>, Vec<f64>, Vec<(String, f64)>, u32);

fn ols(x: &[Vec<f64>], y: &[f64], robust: bool) -> Option<FitOut> {
    let (n, p) = (y.len(), x.len());
    let (xtx, xty) = cross(x, None, y);
    let inv = inv_spd(&xtx)?;
    let beta = mul(&inv, &xty);
    let fitted: Vec<f64> = (0..n)
        .map(|r| (0..p).map(|j| x[j][r] * beta[j]).sum())
        .collect();
    let resid: Vec<f64> = y.iter().zip(&fitted).map(|(a, b)| a - b).collect();
    let rss: f64 = resid.iter().map(|e| e * e).sum();
    let ybar = y.iter().sum::<f64>() / n as f64;
    let tss: f64 = y.iter().map(|v| (v - ybar).powi(2)).sum();
    let df_res = (n - p) as f64;
    let s2 = rss / df_res;
    let se: Vec<f64> = if robust {
        // HC1: (X'X)⁻¹ X' diag(e²) X (X'X)⁻¹ × n / (n − p)
        let e2: Vec<f64> = resid.iter().map(|e| e * e).collect();
        let (meat, _) = cross(x, Some(&e2), &e2);
        let k = n as f64 / df_res;
        (0..p)
            .map(|j| {
                let mut s = 0.0;
                for a in 0..p {
                    for b in 0..p {
                        s += inv[j][a] * meat[a][b] * inv[b][j];
                    }
                }
                (s * k).sqrt()
            })
            .collect()
    } else {
        (0..p).map(|j| (inv[j][j] * s2).sqrt()).collect()
    };
    let r2 = if tss > 0.0 { 1.0 - rss / tss } else { f64::NAN };
    let adj = 1.0 - (1.0 - r2) * (n - 1) as f64 / df_res;
    let df_m = (p - 1) as f64;
    let f = if df_m > 0.0 {
        ((tss - rss) / df_m) / s2
    } else {
        f64::NAN
    };
    let fit = vec![
        ("R²".into(), r2),
        ("Adjusted R²".into(), adj),
        ("F".into(), f),
        ("F df (model)".into(), df_m),
        ("F df (residual)".into(), df_res),
        ("p (F test)".into(), dist::f_sf(f, df_m, df_res)),
        ("Residual SD".into(), s2.sqrt()),
    ];
    Some((beta, se, fit, 0))
}

fn loglik(y: &[f64], eta: &[f64]) -> f64 {
    y.iter()
        .zip(eta)
        .map(|(&yi, &e)| {
            // log(1 + exp(e)) computed stably
            let l1p = if e > 0.0 {
                e + (-e).exp().ln_1p()
            } else {
                e.exp().ln_1p()
            };
            yi * e - l1p
        })
        .sum()
}

fn logit(x: &[Vec<f64>], y: &[f64], warnings: &mut Vec<String>) -> Option<FitOut> {
    let (n, p) = (y.len(), x.len());
    let mut beta = vec![0.0; p];
    let ybar = y.iter().sum::<f64>() / n as f64;
    beta[0] = (ybar / (1.0 - ybar)).ln();
    let mut ll_old = f64::NEG_INFINITY;
    let mut it = 0;
    let mut inv = None;
    let mut converged = false;
    while it < 100 {
        it += 1;
        let eta: Vec<f64> = (0..n)
            .map(|r| (0..p).map(|j| x[j][r] * beta[j]).sum())
            .collect();
        let mu: Vec<f64> = eta.iter().map(|e| 1.0 / (1.0 + (-e).exp())).collect();
        let w: Vec<f64> = mu.iter().map(|m| (m * (1.0 - m)).max(1e-12)).collect();
        let z: Vec<f64> = (0..n).map(|r| eta[r] + (y[r] - mu[r]) / w[r]).collect();
        let (a, b) = cross(x, Some(&w), &z);
        let i = inv_spd(&a)?;
        let nb = mul(&i, &b);
        inv = Some(i);
        let eta2: Vec<f64> = (0..n)
            .map(|r| (0..p).map(|j| x[j][r] * nb[j]).sum())
            .collect();
        let ll = loglik(y, &eta2);
        beta = nb;
        if (ll - ll_old).abs() < 1e-10 * (ll.abs() + 1e-10) {
            converged = true;
            break;
        }
        ll_old = ll;
    }
    // Final information matrix at the estimate.
    let eta: Vec<f64> = (0..n)
        .map(|r| (0..p).map(|j| x[j][r] * beta[j]).sum())
        .collect();
    let w: Vec<f64> = eta
        .iter()
        .map(|e| {
            let m = 1.0 / (1.0 + (-e).exp());
            (m * (1.0 - m)).max(1e-12)
        })
        .collect();
    let (a, _) = cross(x, Some(&w), &eta);
    let inv = inv_spd(&a).or(inv)?;
    let se: Vec<f64> = (0..p).map(|j| inv[j][j].sqrt()).collect();
    if !converged {
        warnings.push(
            "The model did not converge in 100 iterations; treat the estimates with caution."
                .into(),
        );
    }
    if beta.iter().skip(1).any(|b| b.abs() > 10.0) {
        warnings.push("Some estimates are very large: an outcome may be perfectly predicted by a predictor (separation). Odds ratios for those terms are not reliable.".into());
    }
    let ll = loglik(y, &eta);
    let ll0 = n as f64 * (ybar * ybar.ln() + (1.0 - ybar) * (1.0 - ybar).ln());
    let lr = 2.0 * (ll - ll0);
    let df = (p - 1) as f64;
    let fit = vec![
        ("Likelihood-ratio χ²".into(), lr),
        ("df".into(), df),
        ("p (likelihood ratio)".into(), dist::chi2_sf(lr, df)),
        ("McFadden pseudo R²".into(), 1.0 - ll / ll0),
        ("Log-likelihood".into(), ll),
        ("AIC".into(), -2.0 * ll + 2.0 * p as f64),
    ];
    Some((beta, se, fit, it))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn src(csv: &str) -> Source {
        Source::bytes("t.csv", bytes::Bytes::from(csv.as_bytes().to_vec()))
    }

    // Reference values from statsmodels 0.15 (OLS, OLS cov_type="HC1", Logit).
    const DATA: &str = "y,x,g,b\n3.1,1,a,0\n4.9,2,b,0\n7.2,3,a,1\n8.8,4,c,0\n11.3,5,b,1\n12.9,6,a,1\n15.2,7,c,0\n16.8,8,b,1\n19.1,9,a,1\n21.2,10,c,1\n";

    #[test]
    fn linear_matches_statsmodels() {
        let spec = RegressSpec {
            model: Model::Linear,
            outcome: "y".into(),
            predictors: vec![
                Predictor {
                    name: "x".into(),
                    kind: "number".into(),
                },
                Predictor {
                    name: "g".into(),
                    kind: "label".into(),
                },
            ],
            robust: false,
            event: None,
            missing_tokens: vec![],
        };
        let r = regress(&src(DATA), &IngestOptions::default(), &spec).unwrap();
        let t = |n: &str| r.terms.iter().find(|t| t.name == n).unwrap().clone();
        assert!((t("x").estimate - REF_X).abs() < 1e-6, "{:?}", t("x"));
        assert!((t("x").se - REF_X_SE).abs() < 1e-6, "{:?}", t("x"));
        let spec = RegressSpec {
            robust: true,
            ..spec
        };
        let r = regress(&src(DATA), &IngestOptions::default(), &spec).unwrap();
        let x = r.terms.iter().find(|t| t.name == "x").unwrap();
        assert!((x.se - REF_X_HC1).abs() < 1e-6, "{x:?}");
    }

    #[test]
    fn logistic_matches_statsmodels() {
        let spec = RegressSpec {
            model: Model::Logistic,
            outcome: "b".into(),
            predictors: vec![Predictor {
                name: "x".into(),
                kind: "number".into(),
            }],
            robust: false,
            event: Some("1".into()),
            missing_tokens: vec![],
        };
        let r = regress(&src(DATA), &IngestOptions::default(), &spec).unwrap();
        let x = &r.terms[1];
        assert!((x.estimate - REF_L_X).abs() < 1e-5, "{x:?}");
        assert!((x.se - REF_L_SE).abs() < 1e-5, "{x:?}");
        let get = |k: &str| r.fit.iter().find(|f| f.0 == k).unwrap().1;
        assert!((get("Likelihood-ratio χ²") - 3.657_501_988).abs() < 1e-6);
        assert!((get("McFadden pseudo R²") - 0.271_726_492).abs() < 1e-6);
    }

    const REF_X: f64 = 2.006_529_209_621_993;
    const REF_X_SE: f64 = 0.025_822_785_435_408;
    const REF_X_HC1: f64 = 0.020_248_914_297_861;
    const REF_L_X: f64 = 0.527_860_191_496_384;
    const REF_L_SE: f64 = 0.337_711_682_521_289;
}
