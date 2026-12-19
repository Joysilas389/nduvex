//! Per-column single-pass accumulator and the resulting column profile.

use std::collections::{BTreeMap, HashMap};
use std::hash::{Hash, Hasher};

use arrow::array::{Array, ArrayRef, AsArray};
use arrow::compute::cast;
use arrow::datatypes::{DataType, Date32Type, Float64Type};
use serde::{Deserialize, Serialize};

use super::numeric::{NumericAccumulator, NumericSummary, DISTINCT_CAP};
use super::token::{self, civil_from_days, DateLayout, Token};
use crate::error::Result;

const SHAPE_CAP: usize = 256;
const EXAMPLE_CAP: usize = 8;
pub const LABEL_CAP: usize = 1_000;
pub(crate) const ROW_CAP: usize = crate::findings::MAX_ROWS_PER_FINDING;
/// Label used for empty delimited fields and native nulls.
pub const EMPTY_LABEL: &str = "<empty>";

/// Growable bitset of row indices.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct RowBits {
    words: Vec<u64>,
    len: u64,
}

impl RowBits {
    #[inline]
    pub fn set(&mut self, row: u64) {
        let w = (row / 64) as usize;
        if w >= self.words.len() {
            self.words.resize(w + 1, 0);
        }
        self.words[w] |= 1 << (row % 64);
    }
    pub fn grow_to(&mut self, rows: u64) {
        self.len = self.len.max(rows);
        self.words.resize(rows.div_ceil(64) as usize, 0);
    }
    #[inline]
    pub fn get(&self, row: u64) -> bool {
        self.words
            .get((row / 64) as usize)
            .is_some_and(|w| w & (1 << (row % 64)) != 0)
    }
    pub fn and_assign(&mut self, other: &RowBits) {
        for (i, w) in self.words.iter_mut().enumerate() {
            *w &= other.words.get(i).copied().unwrap_or(0);
        }
    }
    pub fn count(&self) -> u64 {
        self.words.iter().map(|w| w.count_ones() as u64).sum()
    }
    pub fn intersection_count(&self, other: &RowBits) -> u64 {
        self.words
            .iter()
            .zip(&other.words)
            .map(|(a, b)| (a & b).count_ones() as u64)
            .sum()
    }
    pub fn iter_ones(&self) -> impl Iterator<Item = u64> + '_ {
        self.words.iter().enumerate().flat_map(|(i, &w)| {
            let mut w = w;
            std::iter::from_fn(move || {
                if w == 0 {
                    return None;
                }
                let t = w.trailing_zeros();
                w &= w - 1;
                Some(i as u64 * 64 + t as u64)
            })
        })
    }
}

#[derive(Debug)]
pub struct ColumnAccumulator {
    pub index: usize,
    pub name: String,
    physical: DataType,
    rows: u64,
    missing_tokens: BTreeMap<String, u64>,
    pub missing: RowBits,
    n_integer: u64,
    n_float: u64,
    n_bool_true: u64,
    n_bool_false: u64,
    n_date: u64,
    n_text: u64,
    leading_zero: u64,
    whitespace_padded: u64,
    date_layouts: BTreeMap<DateLayout, u64>,
    numeric: NumericAccumulator,
    dates: NumericAccumulator,
    strings: HashMap<String, u64>,
    strings_overflow: bool,
    shapes: HashMap<String, u64>,
    len_min: usize,
    len_max: usize,
    /// Rows holding a text token in a column that also holds numbers/dates.
    text_rows: Vec<u64>,
    text_examples: Vec<RowValue>,
    shape_buf: String,
    hll: super::hll::HyperLogLog,
    /// Missing-value markers learned from this dataset.
    markers: token::Markers,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RowValue {
    pub row: u64,
    pub value: String,
}

impl ColumnAccumulator {
    pub fn new(index: usize, name: String, physical: DataType, markers: token::Markers) -> Self {
        Self {
            markers,
            index,
            name,
            physical,
            rows: 0,
            missing_tokens: BTreeMap::new(),
            missing: RowBits::default(),
            n_integer: 0,
            n_float: 0,
            n_bool_true: 0,
            n_bool_false: 0,
            n_date: 0,
            n_text: 0,
            leading_zero: 0,
            whitespace_padded: 0,
            date_layouts: BTreeMap::new(),
            numeric: NumericAccumulator::new(0x4E44_5556 ^ index as u64),
            dates: NumericAccumulator::new(0x4441_5445 ^ index as u64),
            strings: HashMap::new(),
            strings_overflow: false,
            shapes: HashMap::new(),
            len_min: usize::MAX,
            len_max: 0,
            text_rows: Vec::new(),
            text_examples: Vec::new(),
            shape_buf: String::new(),
            hll: Default::default(),
        }
    }

    fn mark_missing(&mut self, row: u64, label: &str) {
        self.missing.set(row);
        match self.missing_tokens.get_mut(label) {
            Some(c) => *c += 1,
            None => {
                self.missing_tokens.insert(label.to_string(), 1);
            }
        }
    }

    /// Consume one array (a column slice of a batch) starting at `row0`, and
    /// write a hash of each cell into `hashes` (combined into row hashes by
    /// the caller for duplicate detection).
    pub fn push_array(&mut self, arr: &ArrayRef, row0: u64, hashes: &mut Vec<u64>) -> Result<()> {
        let n = arr.len();
        hashes.clear();
        hashes.reserve(n);
        match arr.data_type() {
            DataType::Utf8 | DataType::LargeUtf8 | DataType::Utf8View => {
                let a = cast(arr, &DataType::Utf8)?;
                let s = a.as_string::<i32>();
                for i in 0..n {
                    let row = row0 + i as u64;
                    if s.is_null(i) {
                        hashes.push(0);
                        self.mark_missing(row, EMPTY_LABEL);
                    } else {
                        let v = s.value(i);
                        hashes.push(hash_str(v));
                        self.push_token(row, v);
                    }
                }
            }
            DataType::Boolean => {
                let b = arr.as_boolean();
                for i in 0..n {
                    let row = row0 + i as u64;
                    if b.is_null(i) {
                        hashes.push(0);
                        self.mark_missing(row, EMPTY_LABEL);
                    } else if b.value(i) {
                        hashes.push(hash_u64(1));
                        self.n_bool_true += 1;
                    } else {
                        hashes.push(hash_u64(2));
                        self.n_bool_false += 1;
                    }
                }
            }
            DataType::Date32 | DataType::Date64 | DataType::Timestamp(_, _) => {
                let a = cast(arr, &DataType::Date32)?;
                let d = a.as_primitive::<Date32Type>();
                for i in 0..n {
                    let row = row0 + i as u64;
                    if d.is_null(i) {
                        hashes.push(0);
                        self.mark_missing(row, EMPTY_LABEL);
                    } else {
                        let v = d.value(i);
                        hashes.push(hash_u64(v as u64 ^ 0xD47E));
                        self.n_date += 1;
                        self.dates.push(v as f64);
                    }
                }
            }
            dt if dt.is_numeric() => {
                let integer = dt.is_integer();
                let a = cast(arr, &DataType::Float64)?;
                let f = a.as_primitive::<Float64Type>();
                for i in 0..n {
                    let row = row0 + i as u64;
                    if f.is_null(i) {
                        hashes.push(0);
                        self.mark_missing(row, EMPTY_LABEL);
                        continue;
                    }
                    let v = f.value(i);
                    hashes.push(hash_u64(v.to_bits()));
                    if v.is_nan() {
                        self.mark_missing(row, "NaN");
                    } else if v.is_infinite() {
                        self.n_text += 1;
                        self.note_text(row, if v > 0.0 { "inf" } else { "-inf" });
                    } else {
                        if integer {
                            self.n_integer += 1;
                        } else {
                            self.n_float += 1;
                        }
                        self.numeric.push(v);
                    }
                }
            }
            _ => {
                // Nested or exotic types: profile their display form.
                let a = cast(arr, &DataType::Utf8)?;
                let s = a.as_string::<i32>();
                for i in 0..n {
                    let row = row0 + i as u64;
                    if s.is_null(i) {
                        hashes.push(0);
                        self.mark_missing(row, EMPTY_LABEL);
                    } else {
                        let v = s.value(i);
                        hashes.push(hash_str(v));
                        self.push_token(row, v);
                    }
                }
            }
        }
        // Feed the distinct-count sketch with present cells only (missing
        // cells hash to 0, and so do missing tokens via the missing map).
        for (i, &h) in hashes.iter().enumerate() {
            if h != 0 && !self.missing.get(row0 + i as u64) {
                self.hll.insert_hash(h);
            }
        }
        self.rows += n as u64;
        self.missing.grow_to(self.rows);
        Ok(())
    }

    fn note_text(&mut self, row: u64, v: &str) {
        if self.text_rows.len() < ROW_CAP {
            self.text_rows.push(row);
        }
        if self.text_examples.len() < EXAMPLE_CAP
            && !self.text_examples.iter().any(|e| e.value == v)
        {
            self.text_examples.push(RowValue {
                row,
                value: v.to_string(),
            });
        }
    }

    #[inline]
    fn push_token(&mut self, row: u64, raw: &str) {
        let t = raw.trim();
        if t.len() != raw.len() {
            self.whitespace_padded += 1;
        }
        if self.markers.is_missing(t) {
            self.mark_missing(row, if t.is_empty() { EMPTY_LABEL } else { t });
            return;
        }
        let chars = if t.is_ascii() {
            t.len()
        } else {
            t.chars().count()
        };
        self.len_min = self.len_min.min(chars);
        self.len_max = self.len_max.max(chars);
        if !self.strings_overflow {
            if let Some(c) = self.strings.get_mut(t) {
                *c += 1;
            } else if self.strings.len() < DISTINCT_CAP {
                self.strings.insert(t.to_string(), 1);
            } else {
                self.strings_overflow = true;
                self.strings = HashMap::new();
            }
        }
        token::shape_into(t, &mut self.shape_buf);
        if let Some(c) = self.shapes.get_mut(self.shape_buf.as_str()) {
            *c += 1;
        } else if self.shapes.len() < SHAPE_CAP {
            self.shapes.insert(self.shape_buf.clone(), 1);
        }
        match token::classify(t) {
            Token::Integer(i) => {
                self.n_integer += 1;
                if token::has_leading_zero(t) {
                    self.leading_zero += 1;
                }
                self.numeric.push(i as f64);
            }
            Token::Float(f) => {
                self.n_float += 1;
                self.numeric.push(f);
            }
            Token::Bool(b) => {
                if b {
                    self.n_bool_true += 1
                } else {
                    self.n_bool_false += 1
                }
            }
            Token::Date(d, layout) => {
                self.n_date += 1;
                *self.date_layouts.entry(layout).or_insert(0) += 1;
                self.dates.push(d as f64);
            }
            Token::Text => {
                self.n_text += 1;
                self.note_text(row, t);
            }
        }
    }

    pub fn finish(self) -> ColumnProfile {
        let missing: u64 = self.missing_tokens.values().sum();
        let present = self.rows - missing;
        let numeric = self.numeric.finish();
        let dates = self.dates.finish();

        let mut top: Vec<(String, u64)> =
            self.strings.iter().map(|(k, &v)| (k.clone(), v)).collect();
        top.sort_unstable_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
        let label_counts = if !self.strings_overflow && top.len() <= LABEL_CAP {
            top.clone()
        } else {
            Vec::new()
        };
        let approx = || {
            (self.hll.estimate().round() as u64)
                .max(DISTINCT_CAP as u64)
                .min(present)
        };
        let (distinct, distinct_is_exact) = if self.strings_overflow {
            (approx(), false)
        } else if !self.strings.is_empty() {
            (self.strings.len() as u64, true)
        } else if let Some(n) = &numeric {
            if n.distinct_is_exact {
                top = n
                    .sorted_values
                    .iter()
                    .map(|(v, c)| (fmt_num(*v), *c))
                    .collect();
                top.sort_by_key(|t| std::cmp::Reverse(t.1));
            }
            if n.distinct_is_exact {
                (n.distinct, true)
            } else {
                (approx(), false)
            }
        } else if let Some(d) = &dates {
            if d.distinct_is_exact {
                (d.distinct, true)
            } else {
                (approx(), false)
            }
        } else {
            (
                ((self.n_bool_true > 0) as u64) + ((self.n_bool_false > 0) as u64),
                true,
            )
        };
        top.truncate(10);

        let mut shapes: Vec<(String, u64)> = self.shapes.into_iter().collect();
        shapes.sort_unstable_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
        shapes.truncate(8);

        let date_summary = dates.map(|d| DateSummary {
            histogram: d.histogram.clone(),
            count: d.count,
            min: civil_from_days(d.min as i64),
            max: civil_from_days(d.max as i64),
            median: civil_from_days(d.median.round() as i64),
            layouts: self.date_layouts.clone(),
        });

        ColumnProfile {
            index: self.index,
            name: self.name,
            physical_type: self.physical.to_string(),
            rows: self.rows,
            present,
            missing,
            missing_fraction: if self.rows > 0 {
                missing as f64 / self.rows as f64
            } else {
                0.0
            },
            missing_by_token: self.missing_tokens,
            kinds: ValueKinds {
                integer: self.n_integer,
                float: self.n_float,
                boolean: self.n_bool_true + self.n_bool_false,
                date: self.n_date,
                text: self.n_text,
            },
            distinct,
            distinct_is_exact,
            top_values: top,
            shapes,
            text_length: if self.len_max > 0 {
                Some((self.len_min, self.len_max))
            } else {
                None
            },
            leading_zero_numerals: self.leading_zero,
            whitespace_padded: self.whitespace_padded,
            numeric,
            dates: date_summary,
            text_examples: self.text_examples,
            text_rows: self.text_rows,
            label_counts,
        }
    }
}

fn fmt_num(v: f64) -> String {
    if v.fract() == 0.0 && v.abs() < 1e15 {
        format!("{}", v as i64)
    } else {
        format!("{v}")
    }
}

#[inline]
fn hash_str(s: &str) -> u64 {
    let mut h = std::hash::DefaultHasher::new();
    s.hash(&mut h);
    h.finish()
}

#[inline]
fn hash_u64(x: u64) -> u64 {
    let mut h = std::hash::DefaultHasher::new();
    x.hash(&mut h);
    h.finish()
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct ValueKinds {
    pub integer: u64,
    pub float: u64,
    pub boolean: u64,
    pub date: u64,
    pub text: u64,
}

impl ValueKinds {
    pub fn numeric(&self) -> u64 {
        self.integer + self.float
    }
    pub fn total(&self) -> u64 {
        self.integer + self.float + self.boolean + self.date + self.text
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DateSummary {
    pub count: u64,
    pub min: String,
    pub max: String,
    pub median: String,
    pub layouts: BTreeMap<DateLayout, u64>,
    /// Bin edges are days since 1970-01-01.
    pub histogram: super::numeric::Histogram,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ColumnProfile {
    pub index: usize,
    pub name: String,
    /// Storage type in the source (`Utf8` for delimited text).
    pub physical_type: String,
    pub rows: u64,
    pub present: u64,
    pub missing: u64,
    pub missing_fraction: f64,
    /// Which markers were read as missing, and how often.
    pub missing_by_token: BTreeMap<String, u64>,
    /// How the present values parse.
    pub kinds: ValueKinds,
    /// Exact when `distinct_is_exact`; otherwise a HyperLogLog estimate
    /// (about 1.6% standard error).
    pub distinct: u64,
    pub distinct_is_exact: bool,
    pub top_values: Vec<(String, u64)>,
    /// Most common character-class shapes (9 = digits, A = letters).
    pub shapes: Vec<(String, u64)>,
    pub text_length: Option<(usize, usize)>,
    pub leading_zero_numerals: u64,
    pub whitespace_padded: u64,
    pub numeric: Option<NumericSummary>,
    pub dates: Option<DateSummary>,
    pub text_examples: Vec<RowValue>,
    #[serde(skip)]
    pub text_rows: Vec<u64>,
    /// Every distinct label with its count, when there are at most
    /// [`LABEL_CAP`] (used for label-variant checks).
    #[serde(skip)]
    pub label_counts: Vec<(String, u64)>,
}
