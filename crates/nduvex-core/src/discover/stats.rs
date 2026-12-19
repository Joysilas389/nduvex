//! Small, dependency-free statistical functions used by discovery.

/// ln Γ(x) for x > 0 (Lanczos, g = 7, n = 9; ~15 significant digits).
pub fn ln_gamma(x: f64) -> f64 {
    const G: [f64; 9] = [
        0.999_999_999_999_809_9,
        676.520_368_121_885_1,
        -1_259.139_216_722_402_8,
        771.323_428_777_653_1,
        -176.615_029_162_140_6,
        12.507_343_278_686_905,
        -0.138_571_095_265_720_12,
        9.984_369_578_019_572e-6,
        1.505_632_735_149_311_6e-7,
    ];
    if x < 0.5 {
        let pi = std::f64::consts::PI;
        return (pi / (pi * x).sin()).ln() - ln_gamma(1.0 - x);
    }
    let x = x - 1.0;
    let mut a = G[0];
    let t = x + 7.5;
    for (i, g) in G.iter().enumerate().skip(1) {
        a += g / (x + i as f64);
    }
    0.5 * (2.0 * std::f64::consts::PI).ln() + (x + 0.5) * t.ln() - t + a.ln()
}

/// Regularized lower incomplete gamma P(a, x).
pub fn gamma_p(a: f64, x: f64) -> f64 {
    if x <= 0.0 {
        return 0.0;
    }
    if x < a + 1.0 {
        // Series.
        let mut sum = 1.0 / a;
        let mut term = sum;
        let mut n = a;
        for _ in 0..10_000 {
            n += 1.0;
            term *= x / n;
            sum += term;
            if term.abs() < sum.abs() * 1e-15 {
                break;
            }
        }
        (sum.ln() - x + a * x.ln() - ln_gamma(a)).exp().min(1.0)
    } else {
        1.0 - gamma_q_cf(a, x)
    }
}

/// Regularized upper incomplete gamma Q(a, x) = 1 - P(a, x).
pub fn gamma_q(a: f64, x: f64) -> f64 {
    if x <= 0.0 {
        return 1.0;
    }
    if x < a + 1.0 {
        1.0 - gamma_p(a, x)
    } else {
        gamma_q_cf(a, x)
    }
}

fn gamma_q_cf(a: f64, x: f64) -> f64 {
    // Lentz's continued fraction.
    let tiny = 1e-300;
    let mut b = x + 1.0 - a;
    let mut c = 1.0 / tiny;
    let mut d = 1.0 / b;
    let mut h = d;
    for i in 1..10_000 {
        let an = -(i as f64) * (i as f64 - a);
        b += 2.0;
        d = an * d + b;
        if d.abs() < tiny {
            d = tiny;
        }
        c = b + an / c;
        if c.abs() < tiny {
            c = tiny;
        }
        d = 1.0 / d;
        let del = d * c;
        h *= del;
        if (del - 1.0).abs() < 1e-15 {
            break;
        }
    }
    (-x + a * x.ln() - ln_gamma(a)).exp() * h
}

/// P(X >= k) for X ~ Poisson(lambda).
pub fn poisson_sf(k: u64, lambda: f64) -> f64 {
    if k == 0 {
        return 1.0;
    }
    gamma_p(k as f64, lambda)
}

/// Upper tail of the chi-square distribution.
pub fn chi2_sf(x: f64, df: f64) -> f64 {
    gamma_q(df / 2.0, x / 2.0)
}

/// Average ranks (1-based) with ties averaged; NaNs get NaN.
pub fn ranks(x: &[f64]) -> Vec<f64> {
    let mut idx: Vec<usize> = (0..x.len()).filter(|&i| x[i].is_finite()).collect();
    idx.sort_by(|&a, &b| x[a].total_cmp(&x[b]));
    let mut r = vec![f64::NAN; x.len()];
    let mut i = 0;
    while i < idx.len() {
        let mut j = i;
        while j + 1 < idx.len() && x[idx[j + 1]] == x[idx[i]] {
            j += 1;
        }
        let avg = (i + j) as f64 / 2.0 + 1.0;
        for k in i..=j {
            r[idx[k]] = avg;
        }
        i = j + 1;
    }
    r
}

pub fn median(v: &mut [f64]) -> f64 {
    if v.is_empty() {
        return f64::NAN;
    }
    v.sort_by(|a, b| a.total_cmp(b));
    let n = v.len();
    if n % 2 == 1 {
        v[n / 2]
    } else {
        (v[n / 2 - 1] + v[n / 2]) / 2.0
    }
}

/// Number of decimals needed to write `v` exactly (up to 9).
pub fn decimals(v: f64) -> u32 {
    let a = v.abs();
    for d in 0..10 {
        let s = a * 10f64.powi(d as i32);
        if (s - s.round()).abs() <= 1e-7 * s.max(1.0) {
            return d;
        }
    }
    9
}

/// Smallest step between distinct values, estimated from the decimals the
/// values are written with (the recording resolution, e.g. 0.1 or 1 day).
pub fn resolution(values: &[f64]) -> f64 {
    let mut d = 0;
    for v in values.iter().filter(|v| v.is_finite()).take(20_000) {
        d = d.max(decimals(*v));
    }
    10f64.powi(-(d as i32))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gamma_and_tails() {
        assert!((ln_gamma(5.0) - 24f64.ln()).abs() < 1e-10);
        // Poisson(2): P(X >= 1) = 1 - e^-2
        assert!((poisson_sf(1, 2.0) - (1.0 - (-2f64).exp())).abs() < 1e-10);
        // Poisson(2): P(X >= 5) = 0.05265...
        assert!((poisson_sf(5, 2.0) - 0.052_653_017_343_711_1).abs() < 1e-9);
        // chi2(1) at 3.841 ~ 0.05
        assert!((chi2_sf(3.841_458_820_694_124, 1.0) - 0.05).abs() < 1e-6);
        assert!((chi2_sf(10.0, 4.0) - 0.040_427_681_994_512_8).abs() < 1e-9);
    }

    #[test]
    fn resolution_from_decimals() {
        assert_eq!(resolution(&[1.0, 2.0, 30.0]), 1.0);
        assert!((resolution(&[1.25, 2.1]) - 0.01).abs() < 1e-12);
    }
}

/// Inverse of the standard normal CDF (Acklam's rational approximation,
/// relative error < 1.2e-9).
pub fn norm_inv(p: f64) -> f64 {
    let p = p.clamp(1e-300, 1.0 - 1e-16);
    const A: [f64; 6] = [
        -3.969_683_028_665_376e1,
        2.209_460_984_245_205e2,
        -2.759_285_104_469_687e2,
        1.383_577_518_672_69e2,
        -3.066_479_806_614_716e1,
        2.506_628_277_459_239,
    ];
    const B: [f64; 5] = [
        -5.447_609_879_822_406e1,
        1.615_858_368_580_409e2,
        -1.556_989_798_598_866e2,
        6.680_131_188_771_972e1,
        -1.328_068_155_288_572e1,
    ];
    const C: [f64; 6] = [
        -7.784_894_002_430_293e-3,
        -3.223_964_580_411_365e-1,
        -2.400_758_277_161_838,
        -2.549_732_539_343_734,
        4.374_664_141_464_968,
        2.938_163_982_698_783,
    ];
    const D: [f64; 4] = [
        7.784_695_709_041_462e-3,
        3.224_671_290_700_398e-1,
        2.445_134_137_142_996,
        3.754_408_661_907_416,
    ];
    let pl = 0.024_25;
    if p < pl {
        let q = (-2.0 * p.ln()).sqrt();
        (((((C[0] * q + C[1]) * q + C[2]) * q + C[3]) * q + C[4]) * q + C[5])
            / ((((D[0] * q + D[1]) * q + D[2]) * q + D[3]) * q + 1.0)
    } else if p <= 1.0 - pl {
        let q = p - 0.5;
        let r = q * q;
        (((((A[0] * r + A[1]) * r + A[2]) * r + A[3]) * r + A[4]) * r + A[5]) * q
            / (((((B[0] * r + B[1]) * r + B[2]) * r + B[3]) * r + B[4]) * r + 1.0)
    } else {
        -norm_inv(1.0 - p)
    }
}

/// P(X >= k) for X ~ Binomial(n, p) (regularized incomplete beta via the
/// normal approximation with continuity correction when n p (1-p) > 25,
/// exact summation in log space otherwise).
pub fn binom_sf(k: u64, n: u64, p: f64) -> f64 {
    if k == 0 {
        return 1.0;
    }
    if k > n {
        return 0.0;
    }
    if p <= 0.0 {
        return 0.0;
    }
    if p >= 1.0 {
        return 1.0;
    }
    let (nf, kf) = (n as f64, k as f64);
    let var = nf * p * (1.0 - p);
    if var > 25.0 {
        let z = (kf - 0.5 - nf * p) / var.sqrt();
        let half = 0.5 * chi2_sf(z * z, 1.0).min(1.0);
        return if z > 0.0 { half } else { 1.0 - half };
    }
    let lnc = |i: u64| {
        ln_gamma(nf + 1.0) - ln_gamma(i as f64 + 1.0) - ln_gamma(nf - i as f64 + 1.0)
            + i as f64 * p.ln()
            + (nf - i as f64) * (1.0 - p).ln()
    };
    let mut s = 0.0;
    for i in k..=n {
        let t = lnc(i).exp();
        s += t;
        if t < s * 1e-17 && i as f64 > nf * p {
            break;
        }
    }
    s.min(1.0)
}

#[cfg(test)]
mod more_tests {
    use super::*;
    #[test]
    fn normal_and_binomial() {
        assert!((norm_inv(0.975) - 1.959_963_985).abs() < 1e-6);
        assert!((norm_inv(0.5)).abs() < 1e-12);
        // Binomial(10, 0.5): P(X >= 8) = 56/1024
        assert!((binom_sf(8, 10, 0.5) - 56.0 / 1024.0).abs() < 1e-12);
        // Normal branch sanity: Binomial(1000, 0.5) P(X >= 500) ~ 0.5126
        assert!((binom_sf(500, 1000, 0.5) - 0.512_6).abs() < 2e-3);
    }
}
