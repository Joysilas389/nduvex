//! Sample size for the common designs in clinical, epidemiological and
//! public health studies. Each result carries the formula and every input,
//! so a protocol can quote it as it stands.

use serde::{Deserialize, Serialize};

use crate::discover::stats::norm_inv;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "design", rename_all = "snake_case")]
pub enum Design {
    /// Estimate a proportion (e.g. prevalence) within ± `margin`.
    OneProportion {
        p: f64,
        margin: f64,
        confidence: f64,
        population: Option<f64>,
    },
    /// Estimate a mean within ± `margin`.
    OneMean {
        sd: f64,
        margin: f64,
        confidence: f64,
        population: Option<f64>,
    },
    /// Compare two proportions (e.g. exposed vs unexposed, trial arms).
    TwoProportions {
        p1: f64,
        p2: f64,
        alpha: f64,
        power: f64,
        ratio: f64,
    },
    /// Compare two means.
    TwoMeans {
        sd: f64,
        difference: f64,
        alpha: f64,
        power: f64,
        ratio: f64,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SampleSizeSpec {
    #[serde(flatten)]
    pub design: Design,
    /// Design effect for cluster sampling (1 = simple random sampling).
    #[serde(default = "one")]
    pub design_effect: f64,
    /// Expected share who will not respond or will drop out.
    #[serde(default)]
    pub non_response: f64,
}

fn one() -> f64 {
    1.0
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SampleSize {
    /// Before design effect and non-response, per group (or in all for one group).
    pub base: f64,
    /// Final number to recruit in each group (one entry for one-group designs).
    pub groups: Vec<u64>,
    pub total: u64,
    pub formula: String,
    /// Each step from inputs to the final number, as a readable line.
    pub steps: Vec<String>,
}

fn z(p: f64) -> f64 {
    norm_inv(p)
}

pub fn sample_size(spec: &SampleSizeSpec) -> Result<SampleSize, String> {
    let deff = spec.design_effect;
    let nr = spec.non_response;
    if !(deff >= 1.0) {
        return Err("The design effect must be 1 or more.".into());
    }
    if !(0.0..1.0).contains(&nr) {
        return Err("Non-response must be between 0% and 100%.".into());
    }
    let mut steps = Vec::new();
    let check = |ok: bool, msg: &str| if ok { Ok(()) } else { Err(msg.to_string()) };
    let (base, ratio, formula) = match &spec.design {
        Design::OneProportion {
            p,
            margin,
            confidence,
            population,
        } => {
            check(
                *p > 0.0 && *p < 1.0,
                "The expected proportion must be between 0 and 1.",
            )?;
            check(
                *margin > 0.0 && *margin < 1.0,
                "The margin of error must be between 0 and 1.",
            )?;
            check(
                *confidence > 0.5 && *confidence < 1.0,
                "Confidence must be between 50% and 100%.",
            )?;
            let zc = z(1.0 - (1.0 - confidence) / 2.0);
            let mut n = zc * zc * p * (1.0 - p) / (margin * margin);
            steps.push(format!(
                "z = {zc:.3} for {:.0}% confidence",
                confidence * 100.0
            ));
            steps.push(format!(
                "n = z² × p(1 − p) / d² = {zc:.3}² × {p} × {:.3} / {margin}² = {n:.1}",
                1.0 - p
            ));
            if let Some(nn) = population {
                n /= 1.0 + (n - 1.0) / nn;
                steps.push(format!(
                    "Finite population of {nn:.0}: n / (1 + (n − 1) / N) = {n:.1}"
                ));
            }
            (n, None, "n = z² p(1 − p) / d²".to_string())
        }
        Design::OneMean {
            sd,
            margin,
            confidence,
            population,
        } => {
            check(
                *sd > 0.0 && *margin > 0.0,
                "The SD and margin must be positive.",
            )?;
            check(
                *confidence > 0.5 && *confidence < 1.0,
                "Confidence must be between 50% and 100%.",
            )?;
            let zc = z(1.0 - (1.0 - confidence) / 2.0);
            let mut n = (zc * sd / margin).powi(2);
            steps.push(format!(
                "n = (z × σ / d)² = ({zc:.3} × {sd} / {margin})² = {n:.1}"
            ));
            if let Some(nn) = population {
                n /= 1.0 + (n - 1.0) / nn;
                steps.push(format!(
                    "Finite population of {nn:.0}: n / (1 + (n − 1) / N) = {n:.1}"
                ));
            }
            (n, None, "n = (z σ / d)²".to_string())
        }
        Design::TwoProportions {
            p1,
            p2,
            alpha,
            power,
            ratio,
        } => {
            check(
                *p1 > 0.0 && *p1 < 1.0 && *p2 > 0.0 && *p2 < 1.0,
                "Both proportions must be between 0 and 1.",
            )?;
            check(p1 != p2, "The two proportions must differ.")?;
            check(*ratio > 0.0, "The allocation ratio must be positive.")?;
            let (za, zb) = (z(1.0 - alpha / 2.0), z(*power));
            let k = *ratio;
            let pbar = (p1 + k * p2) / (1.0 + k);
            let n = (za * ((1.0 + 1.0 / k) * pbar * (1.0 - pbar)).sqrt()
                + zb * (p1 * (1.0 - p1) + p2 * (1.0 - p2) / k).sqrt())
            .powi(2)
                / (p1 - p2).powi(2);
            steps.push(format!(
                "z(α/2) = {za:.3}, z(β) = {zb:.3} for α = {alpha}, power = {:.0}%",
                power * 100.0
            ));
            steps.push(format!("Pooled p̄ = {pbar:.3}; n in group 1 = {n:.1}"));
            (
                n,
                Some(k),
                "n₁ = [z(α/2)√((1 + 1/k) p̄ q̄) + z(β)√(p₁q₁ + p₂q₂/k)]² / (p₁ − p₂)²".to_string(),
            )
        }
        Design::TwoMeans {
            sd,
            difference,
            alpha,
            power,
            ratio,
        } => {
            check(
                *sd > 0.0 && *difference != 0.0,
                "The SD must be positive and the difference not zero.",
            )?;
            check(*ratio > 0.0, "The allocation ratio must be positive.")?;
            let (za, zb) = (z(1.0 - alpha / 2.0), z(*power));
            let k = *ratio;
            let n = (1.0 + 1.0 / k) * (za + zb).powi(2) * sd * sd / (difference * difference);
            steps.push(format!(
                "z(α/2) = {za:.3}, z(β) = {zb:.3} for α = {alpha}, power = {:.0}%",
                power * 100.0
            ));
            steps.push(format!(
                "n in group 1 = (1 + 1/k)(z(α/2) + z(β))² σ² / Δ² = {n:.1}"
            ));
            (
                n,
                Some(k),
                "n₁ = (1 + 1/k)(z(α/2) + z(β))² σ² / Δ²".to_string(),
            )
        }
    };
    let mut n = base;
    if deff > 1.0 {
        n *= deff;
        steps.push(format!("× design effect {deff} = {n:.1}"));
    }
    if nr > 0.0 {
        n /= 1.0 - nr;
        steps.push(format!("÷ (1 − {:.0}% non-response) = {n:.1}", nr * 100.0));
    }
    let n1 = n.ceil() as u64;
    let groups = match ratio {
        Some(k) => vec![n1, (n * k).ceil() as u64],
        None => vec![n1],
    };
    let total = groups.iter().sum();
    steps.push(match groups.len() {
        1 => format!("Recruit {total}"),
        _ => format!("Recruit {} and {} ({total} in all)", groups[0], groups[1]),
    });
    Ok(SampleSize {
        base,
        groups,
        total,
        formula,
        steps,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(d: Design) -> SampleSize {
        sample_size(&SampleSizeSpec {
            design: d,
            design_effect: 1.0,
            non_response: 0.0,
        })
        .unwrap()
    }

    #[test]
    fn matches_textbook_values() {
        // Prevalence 50% ± 5% at 95%: 384.1, so 385.
        let s = run(Design::OneProportion {
            p: 0.5,
            margin: 0.05,
            confidence: 0.95,
            population: None,
        });
        assert!((s.base - 384.1459).abs() < 1e-2);
        assert_eq!(s.total, 385);
        // 50% vs 40%, α 0.05, 80% power: 387.3 per group (Fleiss, no correction).
        let s = run(Design::TwoProportions {
            p1: 0.5,
            p2: 0.4,
            alpha: 0.05,
            power: 0.8,
            ratio: 1.0,
        });
        assert!((s.base - 387.3385).abs() < 1e-2);
        assert_eq!(s.groups, vec![388, 388]);
        // Δ = 5, σ = 10: 62.8 per group.
        let s = run(Design::TwoMeans {
            sd: 10.0,
            difference: 5.0,
            alpha: 0.05,
            power: 0.8,
            ratio: 1.0,
        });
        assert!((s.base - 62.791).abs() < 1e-2);
        assert_eq!(s.total, 126);
    }

    #[test]
    fn design_effect_and_non_response() {
        let s = sample_size(&SampleSizeSpec {
            design: Design::OneProportion {
                p: 0.5,
                margin: 0.05,
                confidence: 0.95,
                population: None,
            },
            design_effect: 2.0,
            non_response: 0.1,
        })
        .unwrap();
        // 384.15 × 2 / 0.9 = 853.7
        assert_eq!(s.total, 854);
    }
}
