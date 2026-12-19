//! Row-aligned views used for cross-column analysis and display:
//! a preview of the first rows, a uniform row sample (for correlations and
//! scatter plots), and a bucketed missingness matrix.

use arrow::array::{Array, ArrayRef, AsArray, RecordBatch};
use arrow::compute::cast;
use arrow::datatypes::{DataType, Date32Type, Float64Type};
use serde::{Deserialize, Serialize};

use super::column::RowBits;
use super::numeric::SplitMix64;
use super::token::{self, Token};

pub const PREVIEW_ROWS: usize = 50;
pub const SAMPLE_ROWS: usize = 5_000;
pub const MISSING_BUCKETS: usize = 120;
/// Correlations are computed for at most this many numeric columns.
pub const MAX_CORR_COLUMNS: usize = 60;

/// Cell value as a number: numbers as-is, dates as days, booleans as 0/1,
/// anything else (and missing) as NaN.
pub fn cell_f64(arr: &ArrayRef, i: usize) -> f64 {
    if arr.is_null(i) {
        return f64::NAN;
    }
    match arr.data_type() {
        DataType::Utf8 => match token::classify(arr.as_string::<i32>().value(i).trim()) {
            Token::Integer(v) => v as f64,
            Token::Float(v) => v,
            Token::Date(d, _) => d as f64,
            Token::Bool(b) => b as u8 as f64,
            Token::Text => f64::NAN,
        },
        DataType::Boolean => arr.as_boolean().value(i) as u8 as f64,
        dt if dt.is_numeric() => cast(&arr.slice(i, 1), &DataType::Float64)
            .map(|a| a.as_primitive::<Float64Type>().value(0))
            .unwrap_or(f64::NAN),
        DataType::Date32 | DataType::Date64 | DataType::Timestamp(_, _) => {
            cast(&arr.slice(i, 1), &DataType::Date32)
                .map(|a| a.as_primitive::<Date32Type>().value(0) as f64)
                .unwrap_or(f64::NAN)
        }
        _ => f64::NAN,
    }
}

/// Hash of a cell's trimmed text, 0 for null or a missing-value marker.
/// Equal text gives equal hashes; used for grouping and dependencies.
pub fn cell_hash(arr: &ArrayRef, i: usize, m: &token::Markers) -> u64 {
    if arr.is_null(i) {
        return 0;
    }
    let h = |t: &str| text_hash(t, m);
    match arr.data_type() {
        DataType::Utf8 => h(arr.as_string::<i32>().value(i).trim()),
        _ => cell_text(arr, i).map(|t| h(t.trim())).unwrap_or(0),
    }
}

/// Hash of already-trimmed text, 0 for a missing-value marker.
pub fn text_hash(t: &str, m: &token::Markers) -> u64 {
    use std::hash::{Hash, Hasher};
    if m.is_missing(t) {
        return 0;
    }
    let mut s = std::hash::DefaultHasher::new();
    t.hash(&mut s);
    s.finish() | 1
}

pub fn cell_text(arr: &ArrayRef, i: usize) -> Option<String> {
    if arr.is_null(i) {
        return None;
    }
    cast(&arr.slice(i, 1), &DataType::Utf8)
        .ok()
        .map(|a| a.as_string::<i32>().value(0).to_string())
}

/// Deterministic reservoir of whole rows (Algorithm R).
#[derive(Debug)]
pub struct RowSampler {
    rng: SplitMix64,
    seen: u64,
    pub rows: Vec<u64>,
    /// values[col][slot]
    pub values: Vec<Vec<f64>>,
    /// hashes[col][slot]: trimmed-text hash, 0 when missing.
    pub hashes: Vec<Vec<u64>>,
    pub preview: Vec<Vec<Option<String>>>,
    markers: token::Markers,
}

impl RowSampler {
    pub fn new(cols: usize, markers: token::Markers) -> Self {
        Self {
            markers,
            rng: SplitMix64::new(0x5A4D_504C),
            seen: 0,
            rows: Vec::new(),
            values: vec![Vec::new(); cols],
            hashes: vec![Vec::new(); cols],
            preview: Vec::new(),
        }
    }

    pub fn push_batch(&mut self, batch: &RecordBatch, row0: u64) {
        let cols = batch.columns();
        for i in 0..batch.num_rows() {
            if self.preview.len() < PREVIEW_ROWS {
                self.preview
                    .push(cols.iter().map(|c| cell_text(c, i)).collect());
            }
            self.seen += 1;
            let slot = if self.rows.len() < SAMPLE_ROWS {
                self.rows.push(row0 + i as u64);
                for v in self.values.iter_mut() {
                    v.push(f64::NAN);
                }
                for h in self.hashes.iter_mut() {
                    h.push(0);
                }
                Some(self.rows.len() - 1)
            } else {
                let j = self.rng.below(self.seen) as usize;
                (j < SAMPLE_ROWS).then(|| {
                    self.rows[j] = row0 + i as u64;
                    j
                })
            };
            if let Some(s) = slot {
                for (c, arr) in cols.iter().enumerate() {
                    self.values[c][s] = cell_f64(arr, i);
                    self.hashes[c][s] = cell_hash(arr, i, &self.markers);
                }
            }
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct RowSampleInfo {
    pub rows: usize,
    pub of: u64,
    pub exact: bool,
}

/// Pairwise-complete Pearson and Spearman correlations on the row sample.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Correlations {
    pub columns: Vec<String>,
    /// Row-major, `columns.len()²`; NaN (serialised as null) when undefined.
    pub pearson: Vec<Option<f64>>,
    pub spearman: Vec<Option<f64>>,
    /// Complete pairs behind each coefficient.
    pub n: Vec<u32>,
    pub sample: RowSampleInfo,
}

fn ranks(x: &[f64]) -> Vec<f64> {
    let mut idx: Vec<usize> = (0..x.len()).collect();
    idx.sort_by(|&a, &b| x[a].total_cmp(&x[b]));
    let mut r = vec![0.0; x.len()];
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

fn pearson(x: &[f64], y: &[f64]) -> Option<f64> {
    let n = x.len() as f64;
    if x.len() < 3 {
        return None;
    }
    let (mx, my) = (x.iter().sum::<f64>() / n, y.iter().sum::<f64>() / n);
    let (mut sxy, mut sxx, mut syy) = (0.0, 0.0, 0.0);
    for (a, b) in x.iter().zip(y) {
        sxy += (a - mx) * (b - my);
        sxx += (a - mx).powi(2);
        syy += (b - my).powi(2);
    }
    (sxx > 0.0 && syy > 0.0).then(|| (sxy / (sxx * syy).sqrt()).clamp(-1.0, 1.0))
}

pub fn correlations(
    names: &[String],
    sampler: &RowSampler,
    eligible: &[usize],
    total_rows: u64,
) -> Correlations {
    let cols: Vec<usize> = eligible.iter().copied().take(MAX_CORR_COLUMNS).collect();
    let k = cols.len();
    let mut pear = vec![None; k * k];
    let mut spear = vec![None; k * k];
    let mut nn = vec![0u32; k * k];
    for a in 0..k {
        for b in a..k {
            let (va, vb) = (&sampler.values[cols[a]], &sampler.values[cols[b]]);
            let (x, y): (Vec<f64>, Vec<f64>) = va
                .iter()
                .zip(vb)
                .filter(|(p, q)| p.is_finite() && q.is_finite())
                .map(|(p, q)| (*p, *q))
                .unzip();
            let p = if a == b {
                (x.len() >= 3).then_some(1.0)
            } else {
                pearson(&x, &y)
            };
            let s = if a == b {
                p
            } else {
                pearson(&ranks(&x), &ranks(&y))
            };
            for (i, j) in [(a, b), (b, a)] {
                pear[i * k + j] = p;
                spear[i * k + j] = s;
                nn[i * k + j] = x.len() as u32;
            }
        }
    }
    Correlations {
        columns: cols.iter().map(|&c| names[c].clone()).collect(),
        pearson: pear,
        spearman: spear,
        n: nn,
        sample: RowSampleInfo {
            rows: sampler.rows.len(),
            of: total_rows,
            exact: sampler.rows.len() as u64 == total_rows,
        },
    }
}

/// Fraction missing per (row bucket, column): rows are cut into at most
/// [`MISSING_BUCKETS`] contiguous buckets in source order.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MissingMatrix {
    pub bucket_rows: u64,
    pub buckets: usize,
    /// `fractions[column][bucket]`
    pub fractions: Vec<Vec<f32>>,
}

pub fn missing_matrix(maps: &[RowBits], rows: u64) -> MissingMatrix {
    let buckets = (rows as usize).clamp(1, MISSING_BUCKETS);
    let size = rows.div_ceil(buckets as u64).max(1);
    let buckets = rows.div_ceil(size).max(1) as usize;
    let fractions = maps
        .iter()
        .map(|m| {
            let mut c = vec![0u64; buckets];
            for r in m.iter_ones() {
                c[(r / size) as usize] += 1;
            }
            c.iter()
                .enumerate()
                .map(|(b, &k)| {
                    let len = size.min(rows - b as u64 * size).max(1);
                    k as f32 / len as f32
                })
                .collect()
        })
        .collect();
    MissingMatrix {
        bucket_rows: size,
        buckets,
        fractions,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ranks_handle_ties() {
        assert_eq!(ranks(&[10.0, 20.0, 20.0, 5.0]), vec![2.0, 3.5, 3.5, 1.0]);
    }

    #[test]
    fn pearson_basic() {
        let x = [1.0, 2.0, 3.0, 4.0];
        assert!((pearson(&x, &[2.0, 4.0, 6.0, 8.0]).unwrap() - 1.0).abs() < 1e-12);
        assert!((pearson(&x, &[8.0, 6.0, 4.0, 2.0]).unwrap() + 1.0).abs() < 1e-12);
        assert_eq!(pearson(&x, &[1.0, 1.0, 1.0, 1.0]), None);
    }
}
