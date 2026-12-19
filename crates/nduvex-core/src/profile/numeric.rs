//! Single-pass numeric statistics.
//!
//! * Moments use Welford/Terriberry updates (numerically stable, exact).
//! * Distinct values are counted exactly up to [`DISTINCT_CAP`]; beyond that
//!   the count is reported as a lower bound.
//! * Quantiles are exact while every value fits in the reservoir
//!   ([`RESERVOIR_CAP`]); beyond that they come from a deterministic uniform
//!   reservoir sample and are flagged as approximate.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};

pub const DISTINCT_CAP: usize = 10_000;
pub const RESERVOIR_CAP: usize = 16_384;

/// SplitMix64: tiny, deterministic, good enough for reservoir sampling.
#[derive(Debug, Clone)]
pub struct SplitMix64(u64);

impl SplitMix64 {
    pub fn new(seed: u64) -> Self {
        Self(seed)
    }
    pub fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }
    /// Uniform in `0..n` (Lemire's multiply-shift; bias negligible here).
    pub fn below(&mut self, n: u64) -> u64 {
        ((self.next_u64() as u128 * n as u128) >> 64) as u64
    }
}

#[derive(Debug, Clone)]
pub struct NumericAccumulator {
    n: u64,
    mean: f64,
    m2: f64,
    m3: f64,
    m4: f64,
    min: f64,
    max: f64,
    zeros: u64,
    negatives: u64,
    integer_valued: u64,
    counts: HashMap<u64, u64>,
    counts_overflow: bool,
    reservoir: Vec<f64>,
    rng: SplitMix64,
    prev: Option<f64>,
    strictly_increasing: bool,
}

impl NumericAccumulator {
    pub fn new(seed: u64) -> Self {
        Self {
            n: 0,
            mean: 0.0,
            m2: 0.0,
            m3: 0.0,
            m4: 0.0,
            min: f64::INFINITY,
            max: f64::NEG_INFINITY,
            zeros: 0,
            negatives: 0,
            integer_valued: 0,
            counts: HashMap::new(),
            counts_overflow: false,
            reservoir: Vec::new(),
            rng: SplitMix64::new(seed),
            prev: None,
            strictly_increasing: true,
        }
    }

    pub fn count(&self) -> u64 {
        self.n
    }

    #[inline]
    pub fn push(&mut self, x: f64) {
        debug_assert!(x.is_finite());
        let n1 = self.n as f64;
        self.n += 1;
        let n = self.n as f64;
        let delta = x - self.mean;
        let delta_n = delta / n;
        let delta_n2 = delta_n * delta_n;
        let term1 = delta * delta_n * n1;
        self.mean += delta_n;
        self.m4 += term1 * delta_n2 * (n * n - 3.0 * n + 3.0) + 6.0 * delta_n2 * self.m2
            - 4.0 * delta_n * self.m3;
        self.m3 += term1 * delta_n * (n - 2.0) - 3.0 * delta_n * self.m2;
        self.m2 += term1;

        self.min = self.min.min(x);
        self.max = self.max.max(x);
        if x == 0.0 {
            self.zeros += 1;
        }
        if x < 0.0 {
            self.negatives += 1;
        }
        if x.fract() == 0.0 {
            self.integer_valued += 1;
        }
        if let Some(p) = self.prev {
            if x <= p {
                self.strictly_increasing = false;
            }
        }
        self.prev = Some(x);

        if !self.counts_overflow {
            // Normalise -0.0 to 0.0 so they count as one value.
            let key = if x == 0.0 {
                0f64.to_bits()
            } else {
                x.to_bits()
            };
            let len = self.counts.len();
            match self.counts.get_mut(&key) {
                Some(c) => *c += 1,
                None if len < DISTINCT_CAP => {
                    self.counts.insert(key, 1);
                }
                None => {
                    self.counts_overflow = true;
                    self.counts = HashMap::new();
                }
            }
        }

        if self.reservoir.len() < RESERVOIR_CAP {
            self.reservoir.push(x);
        } else {
            let j = self.rng.below(self.n);
            if (j as usize) < RESERVOIR_CAP {
                self.reservoir[j as usize] = x;
            }
        }
    }

    pub fn finish(mut self) -> Option<NumericSummary> {
        if self.n == 0 {
            return None;
        }
        let n = self.n as f64;
        self.reservoir.sort_unstable_by(f64::total_cmp);
        let exact = self.n as usize <= RESERVOIR_CAP;
        let q = |p: f64| quantile_sorted(&self.reservoir, p);
        let median = q(0.5);
        let mut dev: Vec<f64> = self.reservoir.iter().map(|v| (v - median).abs()).collect();
        dev.sort_unstable_by(f64::total_cmp);
        let mad = quantile_sorted(&dev, 0.5);
        let var = if self.n > 1 { self.m2 / (n - 1.0) } else { 0.0 };
        let (skewness, excess_kurtosis) = if self.m2 > 0.0 && self.n > 2 {
            (
                n.sqrt() * self.m3 / self.m2.powf(1.5),
                n * self.m4 / (self.m2 * self.m2) - 3.0,
            )
        } else {
            (0.0, 0.0)
        };

        let (distinct, distinct_is_exact, value_counts) = if self.counts_overflow {
            (DISTINCT_CAP as u64, false, Vec::new())
        } else {
            let mut vc: Vec<(f64, u64)> = self
                .counts
                .iter()
                .map(|(&k, &c)| (f64::from_bits(k), c))
                .collect();
            vc.sort_unstable_by(|a, b| a.0.total_cmp(&b.0));
            (vc.len() as u64, true, vc)
        };

        Some(NumericSummary {
            count: self.n,
            mean: self.mean,
            std_dev: var.sqrt(),
            min: self.min,
            max: self.max,
            p01: q(0.01),
            p05: q(0.05),
            q1: q(0.25),
            median,
            q3: q(0.75),
            p95: q(0.95),
            p99: q(0.99),
            mad,
            skewness,
            excess_kurtosis,
            zeros: self.zeros,
            negatives: self.negatives,
            integer_valued: self.integer_valued,
            distinct,
            distinct_is_exact,
            quantiles_exact: exact,
            histogram: {
                // Display range: Tukey's far fences (3 × IQR beyond the
                // quartiles), so a few extreme or placeholder values do not
                // flatten the distribution. Values outside are counted, not hidden.
                let (q1, q3) = (q(0.25), q(0.75));
                let iqr = q3 - q1;
                let (lo, hi) = if iqr > 0.0 {
                    let (f_lo, f_hi) = (q1 - 3.0 * iqr, q3 + 3.0 * iqr);
                    // Tighten to the most extreme values inside the fences.
                    let r = &self.reservoir;
                    let lo = if self.min >= f_lo {
                        self.min
                    } else {
                        r.iter().copied().find(|&v| v >= f_lo).unwrap_or(f_lo)
                    };
                    let hi = if self.max <= f_hi {
                        self.max
                    } else {
                        r.iter().rev().copied().find(|&v| v <= f_hi).unwrap_or(f_hi)
                    };
                    (lo, hi)
                } else {
                    (self.min, self.max)
                };
                histogram(
                    &value_counts,
                    &self.reservoir,
                    self.n,
                    lo,
                    hi,
                    self.integer_valued == self.n,
                    (self.min, self.max),
                )
            },
            strictly_increasing: self.strictly_increasing && self.n > 1,
            sorted_values: value_counts,
        })
    }
}

/// Equal-width histogram. Exact when built from exact value counts,
/// otherwise scaled from the reservoir sample (`exact = false`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Histogram {
    /// Bin edges, `counts.len() + 1` values; bins are [lo, hi) except the last.
    pub edges: Vec<f64>,
    pub counts: Vec<u64>,
    pub exact: bool,
    /// Values below the first edge / above the last edge (outside the
    /// display range), reported separately.
    pub below: u64,
    pub above: u64,
}

pub const HIST_BINS: usize = 30;

fn histogram(
    exact_counts: &[(f64, u64)],
    sample: &[f64],
    n: u64,
    min: f64,
    max: f64,
    integral: bool,
    full: (f64, f64),
) -> Histogram {
    let clipped = min > full.0 || max < full.1;
    if max.partial_cmp(&min) != Some(std::cmp::Ordering::Greater) {
        return Histogram {
            edges: vec![min, max],
            counts: vec![n],
            exact: true,
            below: 0,
            above: 0,
        };
    }
    // Integer data with a short range gets one bin per integer.
    let (lo, width, bins) = if integral && max - min < 60.0 {
        (
            min.floor() - 0.5,
            1.0,
            (max.floor() - min.floor()) as usize + 1,
        )
    } else {
        (min, (max - min) / HIST_BINS as f64, HIST_BINS)
    };
    let hi = lo + width * bins as f64;
    let mut counts = vec![0u64; bins];
    let (mut below, mut above) = (0u64, 0u64);
    let mut add = |v: f64, c: u64| {
        if clipped && v < lo {
            below += c;
        } else if clipped && v > hi {
            above += c;
        } else {
            let i = (((v - lo) / width).max(0.0) as usize).min(bins - 1);
            counts[i] += c;
        }
    };
    let exact = !exact_counts.is_empty();
    if exact {
        for &(v, c) in exact_counts {
            add(v, c);
        }
    } else {
        for &v in sample {
            add(v, 1);
        }
        let scale = n as f64 / sample.len().max(1) as f64;
        counts
            .iter_mut()
            .for_each(|c| *c = (*c as f64 * scale).round() as u64);
        below = (below as f64 * scale).round() as u64;
        above = (above as f64 * scale).round() as u64;
    }
    let edges = (0..=bins).map(|i| lo + width * i as f64).collect();
    Histogram {
        edges,
        counts,
        exact,
        below,
        above,
    }
}

/// Linear-interpolated quantile (Hyndman & Fan type 7) on sorted data.
pub fn quantile_sorted(v: &[f64], p: f64) -> f64 {
    if v.is_empty() {
        return f64::NAN;
    }
    let h = (v.len() - 1) as f64 * p;
    let lo = h.floor() as usize;
    let hi = h.ceil() as usize;
    v[lo] + (h - lo as f64) * (v[hi] - v[lo])
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NumericSummary {
    pub count: u64,
    pub mean: f64,
    pub std_dev: f64,
    pub min: f64,
    pub max: f64,
    pub p01: f64,
    pub p05: f64,
    pub q1: f64,
    pub median: f64,
    pub q3: f64,
    pub p95: f64,
    pub p99: f64,
    /// Median absolute deviation (unscaled).
    pub mad: f64,
    pub skewness: f64,
    pub excess_kurtosis: f64,
    pub zeros: u64,
    pub negatives: u64,
    pub integer_valued: u64,
    pub distinct: u64,
    pub distinct_is_exact: bool,
    pub quantiles_exact: bool,
    pub strictly_increasing: bool,
    pub histogram: Histogram,
    /// Every distinct value with its count, ascending (empty if over the cap).
    #[serde(skip)]
    pub sorted_values: Vec<(f64, u64)>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn moments_match_two_pass() {
        let xs: Vec<f64> = (0..1000)
            .map(|i| ((i * 37) % 101) as f64 * 0.5 - 3.0)
            .collect();
        let mut a = NumericAccumulator::new(1);
        xs.iter().for_each(|&x| a.push(x));
        let s = a.finish().unwrap();
        let n = xs.len() as f64;
        let mean = xs.iter().sum::<f64>() / n;
        let var = xs.iter().map(|x| (x - mean).powi(2)).sum::<f64>() / (n - 1.0);
        let m2: f64 = xs.iter().map(|x| (x - mean).powi(2)).sum::<f64>() / n;
        let m3: f64 = xs.iter().map(|x| (x - mean).powi(3)).sum::<f64>() / n;
        assert!((s.mean - mean).abs() < 1e-9);
        assert!((s.std_dev - var.sqrt()).abs() < 1e-9);
        assert!((s.skewness - m3 / m2.powf(1.5)).abs() < 1e-9);
        assert!(s.quantiles_exact && s.distinct_is_exact);
        assert_eq!(s.distinct, 101);
    }

    #[test]
    fn quantiles() {
        let v = [1.0, 2.0, 3.0, 4.0];
        assert_eq!(quantile_sorted(&v, 0.5), 2.5);
        assert_eq!(quantile_sorted(&v, 0.0), 1.0);
        assert_eq!(quantile_sorted(&v, 1.0), 4.0);
    }

    #[test]
    fn reservoir_is_deterministic_and_bounded() {
        let run = || {
            let mut a = NumericAccumulator::new(7);
            (0..100_000).for_each(|i| a.push(i as f64));
            a.finish().unwrap()
        };
        let (a, b) = (run(), run());
        assert_eq!(a.median, b.median);
        assert!(!a.quantiles_exact);
        assert!(!a.distinct_is_exact);
        assert!((a.median - 50_000.0).abs() < 2_000.0, "median {}", a.median);
    }
}
