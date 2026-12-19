//! HyperLogLog distinct-count sketch (Flajolet et al. 2007) with linear
//! counting for small cardinalities. Precision 12: 4 KiB per column,
//! standard error about 1.04/sqrt(4096) ≈ 1.6%.
//!
//! Used only when exact distinct counting overflows its cap; results are
//! marked approximate wherever they are reported.

pub const P: u32 = 12;
const M: usize = 1 << P;

#[derive(Debug, Clone)]
pub struct HyperLogLog {
    regs: Box<[u8; M]>,
}

impl Default for HyperLogLog {
    fn default() -> Self {
        Self {
            regs: Box::new([0u8; M]),
        }
    }
}

impl HyperLogLog {
    /// Insert a 64-bit hash (must already be well mixed).
    #[inline]
    pub fn insert_hash(&mut self, h: u64) {
        let idx = (h >> (64 - P)) as usize;
        let rest = (h << P) | (1 << (P - 1));
        let rank = rest.leading_zeros() as u8 + 1;
        if rank > self.regs[idx] {
            self.regs[idx] = rank;
        }
    }

    pub fn estimate(&self) -> f64 {
        let m = M as f64;
        let alpha = 0.7213 / (1.0 + 1.079 / m);
        let (mut sum, mut zeros) = (0.0f64, 0usize);
        for &r in self.regs.iter() {
            sum += 2f64.powi(-(r as i32));
            zeros += (r == 0) as usize;
        }
        let raw = alpha * m * m / sum;
        if raw <= 2.5 * m && zeros > 0 {
            m * (m / zeros as f64).ln()
        } else {
            raw
        }
    }

    pub fn relative_std_error() -> f64 {
        1.04 / (M as f64).sqrt()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::hash::{Hash, Hasher};

    #[test]
    fn estimate_within_error() {
        for n in [1_000u64, 50_000, 1_000_000] {
            let mut h = HyperLogLog::default();
            for i in 0..n {
                let mut s = std::hash::DefaultHasher::new();
                i.hash(&mut s);
                h.insert_hash(s.finish());
            }
            let e = h.estimate();
            let err = (e - n as f64).abs() / n as f64;
            assert!(
                err < 4.0 * HyperLogLog::relative_std_error(),
                "n={n} est={e}"
            );
        }
    }
}
