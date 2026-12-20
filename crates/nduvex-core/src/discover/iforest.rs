//! Unsupervised row anomalies with an isolation forest (Liu, Ting & Zhou,
//! 2008): rows that random axis-aligned cuts separate from the rest in few
//! steps are unusual *as a combination of values*, even when no single
//! value is extreme.
//!
//! Numbers and dates enter as their rank in the sample (scale-free, robust
//! to units); labels enter as how common they are. Trees are fitted on the
//! row sample, then every row is scored in a streaming pass. For each
//! flagged row the columns whose cuts isolated it are reported.
//!
//! The cut-off is learned, not set: a second forest is fitted to a copy of
//! the sample in which every column is shuffled independently (same values,
//! no joint structure). A row is reported only when it is harder to explain
//! than every row of that structureless copy, so values that are merely
//! extreme on their own (handled by the spike and mixture detectors) do not
//! count; only unusual combinations do.

use std::cmp::Reverse;
use std::collections::{BinaryHeap, HashMap};

use serde::{Deserialize, Serialize};

use super::{Batch, Col};
use crate::findings::{Category, Finding, Status, Support};
use crate::profile::numeric::SplitMix64;
use crate::profile::sample::{text_hash, RowSampler};

pub const TREES: usize = 100;
pub const SUBSAMPLE: usize = 256;
pub const MAX_FEATURES: usize = 300;
const KEEP: usize = 1_000;
const DETAIL: usize = 100;
const BINS: usize = 50;

#[derive(Debug, Clone)]
pub(crate) enum Encoding {
    /// Sorted finite sample values.
    Rank(Vec<f64>),
    /// Share of sample rows per label hash (0 = missing).
    Frequency(HashMap<u64, f64>),
}

#[derive(Debug, Clone)]
pub(crate) struct Feature {
    pub col: usize,
    pub enc: Encoding,
}

#[derive(Debug, Clone, Copy)]
struct Node {
    feat: u32,
    split: f64,
    left: u32,
    right: u32,
    size: u32,
}

#[derive(Debug)]
pub(crate) struct Forest {
    pub features: Vec<Feature>,
    trees: Vec<Vec<Node>>,
    c_psi: f64,
    psi: usize,
    /// Highest score in the column-shuffled copy of the sample.
    pub threshold: f64,
}

fn c_factor(n: usize) -> f64 {
    if n <= 1 {
        return 0.0;
    }
    let n = n as f64;
    2.0 * ((n - 1.0).ln() + 0.577_215_664_901_532_9) - 2.0 * (n - 1.0) / n
}

impl Feature {
    fn encode(&self, num: f64, hash: u64) -> f64 {
        match &self.enc {
            Encoding::Rank(s) => {
                if !num.is_finite() || s.is_empty() {
                    return 0.5;
                }
                let lo = s.partition_point(|x| *x < num);
                let hi = s.partition_point(|x| *x <= num);
                (lo + hi) as f64 / 2.0 / s.len() as f64
            }
            Encoding::Frequency(m) => m.get(&hash).copied().unwrap_or(0.0),
        }
    }
}

pub(crate) fn fit(cols: &[Col], s: &RowSampler) -> Option<Forest> {
    let n = s.rows.len();
    if n < 32 {
        return None;
    }
    let mut features = Vec::new();
    for c in cols {
        if features.len() >= MAX_FEATURES {
            break;
        }
        if c.quant && !c.index_like {
            let mut v: Vec<f64> = s.values[c.idx]
                .iter()
                .copied()
                .filter(|x| x.is_finite())
                .collect();
            if v.len() < 2 {
                continue;
            }
            v.sort_by(|a, b| a.total_cmp(b));
            features.push(Feature {
                col: c.idx,
                enc: Encoding::Rank(v),
            });
        } else if c.grouping && !c.quant {
            let mut m: HashMap<u64, f64> = HashMap::new();
            for &h in &s.hashes[c.idx] {
                *m.entry(h).or_default() += 1.0 / n as f64;
            }
            features.push(Feature {
                col: c.idx,
                enc: Encoding::Frequency(m),
            });
        }
    }
    if features.is_empty() {
        return None;
    }
    let f = features.len();
    let x: Vec<f64> = (0..n)
        .flat_map(|i| {
            let features = &features;
            (0..f).map(move |j| {
                let c = features[j].col;
                features[j].encode(s.values[c][i], s.hashes[c][i])
            })
        })
        .collect();
    let psi = SUBSAMPLE.min(n);
    let mut rng = SplitMix64::new(0x1F0_4E57);
    let trees = grow(&x, n, f, psi, &mut rng);
    // Null: shuffle each feature independently.
    let mut xn = x.clone();
    for j in 0..f {
        for i in (1..n).rev() {
            let k = rng.below((i + 1) as u64) as usize;
            xn.swap(i * f + j, k * f + j);
        }
    }
    let null = Forest {
        features: Vec::new(),
        trees: grow(&xn, n, f, psi, &mut rng),
        c_psi: c_factor(psi),
        psi,
        threshold: 1.0,
    };
    let threshold = (0..n)
        .map(|i| null.score(&xn[i * f..(i + 1) * f], None))
        .fold(0.0, f64::max);
    Some(Forest {
        features,
        trees,
        c_psi: c_factor(psi),
        psi,
        threshold,
    })
}

fn grow(x: &[f64], n: usize, f: usize, psi: usize, rng: &mut SplitMix64) -> Vec<Vec<Node>> {
    let limit = (psi as f64).log2().ceil() as usize;
    let mut trees = Vec::with_capacity(TREES);
    for _ in 0..TREES {
        // Sample psi rows without replacement (partial Fisher-Yates).
        let mut idx: Vec<usize> = (0..n).collect();
        for i in 0..psi {
            let j = i + rng.below((n - i) as u64) as usize;
            idx.swap(i, j);
        }
        idx.truncate(psi);
        let mut nodes = Vec::new();
        build(x, f, &mut idx, 0, limit, rng, &mut nodes);
        trees.push(nodes);
    }
    trees
}

fn build(
    x: &[f64],
    f: usize,
    idx: &mut [usize],
    depth: usize,
    limit: usize,
    rng: &mut SplitMix64,
    nodes: &mut Vec<Node>,
) -> u32 {
    let me = nodes.len() as u32;
    nodes.push(Node {
        feat: u32::MAX,
        split: 0.0,
        left: 0,
        right: 0,
        size: idx.len() as u32,
    });
    if idx.len() <= 1 || depth >= limit {
        return me;
    }
    for _ in 0..8 {
        let j = rng.below(f as u64) as usize;
        let (mut lo, mut hi) = (f64::INFINITY, f64::NEG_INFINITY);
        for &i in idx.iter() {
            let v = x[i * f + j];
            lo = lo.min(v);
            hi = hi.max(v);
        }
        if hi <= lo {
            continue;
        }
        let u = (rng.next_u64() >> 11) as f64 / (1u64 << 53) as f64;
        let split = lo + u * (hi - lo);
        let mut k = 0;
        for t in 0..idx.len() {
            if x[idx[t] * f + j] < split {
                idx.swap(t, k);
                k += 1;
            }
        }
        if k == 0 || k == idx.len() {
            continue;
        }
        let (l, r) = idx.split_at_mut(k);
        let left = build(x, f, l, depth + 1, limit, rng, nodes);
        let right = build(x, f, r, depth + 1, limit, rng, nodes);
        nodes[me as usize] = Node {
            feat: j as u32,
            split,
            left,
            right,
            size: 0,
        };
        return me;
    }
    me
}

impl Forest {
    /// Anomaly score and, if `credit` is given, per-feature isolation credit.
    fn score(&self, row: &[f64], mut credit: Option<&mut [f64]>) -> f64 {
        let mut total = 0.0;
        let track = credit.is_some();
        let mut path: Vec<u32> = Vec::with_capacity(if track { 16 } else { 0 });
        for t in &self.trees {
            let mut node = 0usize;
            let mut depth = 0.0;
            path.clear();
            loop {
                let nd = t[node];
                if nd.feat == u32::MAX {
                    depth += c_factor(nd.size as usize);
                    break;
                }
                if track {
                    path.push(nd.feat);
                }
                depth += 1.0;
                node = if row[nd.feat as usize] < nd.split {
                    nd.left
                } else {
                    nd.right
                } as usize;
            }
            total += depth;
            if let Some(c) = credit.as_deref_mut() {
                // Short paths isolate decisively: weight each cut by 1/length.
                let w = 1.0 / depth.max(1.0);
                for &fe in &path {
                    c[fe as usize] += w;
                }
            }
        }
        let e = total / self.trees.len() as f64;
        2f64.powf(-e / self.c_psi.max(1e-9))
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Driver {
    pub column: String,
    pub value: String,
    /// Where the value sits among the column's values (0 = lowest, 1 =
    /// highest), or for labels how common the label is.
    pub position: f64,
    pub typical: String,
    pub weight: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AnomalousRow {
    pub row: u64,
    pub score: f64,
    pub drivers: Vec<Driver>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AnomalyReport {
    pub features: Vec<String>,
    pub trees: usize,
    pub subsample: usize,
    pub threshold: f64,
    pub scored_rows: u64,
    pub above: u64,
    /// Score histogram, 50 equal bins over [0, 1].
    pub histogram: Vec<u64>,
    pub top: Vec<AnomalousRow>,
    pub median_score: f64,
}

struct Kept {
    score: f64,
    row: u64,
    raw: Vec<(f64, u64)>,
}
impl PartialEq for Kept {
    fn eq(&self, o: &Self) -> bool {
        self.cmp(o) == std::cmp::Ordering::Equal
    }
}
impl Eq for Kept {}
impl PartialOrd for Kept {
    fn partial_cmp(&self, o: &Self) -> Option<std::cmp::Ordering> {
        Some(self.cmp(o))
    }
}
impl Ord for Kept {
    fn cmp(&self, o: &Self) -> std::cmp::Ordering {
        self.score.total_cmp(&o.score).then(o.row.cmp(&self.row))
    }
}

pub(crate) struct Scorer {
    heap: BinaryHeap<Reverse<Kept>>,
    hist: Vec<u64>,
    scored: u64,
    above: u64,
}

impl Scorer {
    pub fn new(_f: &Forest, _rows: u64) -> Self {
        Self {
            heap: BinaryHeap::new(),
            hist: vec![0; BINS],
            scored: 0,
            above: 0,
        }
    }

    pub fn push(&mut self, f: &Forest, b: &Batch) {
        let nf = f.features.len();
        let encode = |i: usize, row: &mut Vec<f64>| {
            for (j, fe) in f.features.iter().enumerate() {
                let num = b
                    .num
                    .get(fe.col)
                    .and_then(|v| v.get(i))
                    .copied()
                    .unwrap_or(f64::NAN);
                let h = b
                    .hash
                    .get(fe.col)
                    .and_then(|v| v.get(i))
                    .copied()
                    .unwrap_or(0);
                row[j] = fe.encode(num, h);
            }
            f.score(row, None)
        };
        // Scoring is the costly part, so it runs in parallel where threads exist.
        #[cfg(feature = "parallel")]
        let scores: Vec<f64> = {
            use rayon::prelude::*;
            (0..b.n)
                .into_par_iter()
                .map_init(|| vec![0.0; nf], |row, i| encode(i, row))
                .collect()
        };
        #[cfg(not(feature = "parallel"))]
        let scores: Vec<f64> = {
            let mut row = vec![0.0; nf];
            (0..b.n).map(|i| encode(i, &mut row)).collect()
        };
        for (i, s) in scores.into_iter().enumerate() {
            self.scored += 1;
            self.hist[((s * BINS as f64) as usize).min(BINS - 1)] += 1;
            if s > f.threshold {
                self.above += 1;
            }
            let keep = self.heap.len() < KEEP
                || self
                    .heap
                    .peek()
                    .map(|Reverse(m)| s > m.score)
                    .unwrap_or(true);
            if keep {
                let raw: Vec<(f64, u64)> = f
                    .features
                    .iter()
                    .map(|fe| {
                        (
                            b.num
                                .get(fe.col)
                                .and_then(|v| v.get(i))
                                .copied()
                                .unwrap_or(f64::NAN),
                            b.hash
                                .get(fe.col)
                                .and_then(|v| v.get(i))
                                .copied()
                                .unwrap_or(0),
                        )
                    })
                    .collect();
                self.heap.push(Reverse(Kept {
                    score: s,
                    row: b.row0 + i as u64,
                    raw,
                }));
                if self.heap.len() > KEEP {
                    self.heap.pop();
                }
            }
        }
    }

    pub fn finish(
        self,
        f: &Forest,
        cols: &[Col],
        p: &crate::profile::DatasetProfile,
    ) -> AnomalyReport {
        let mut kept: Vec<(f64, u64, Vec<(f64, u64)>)> = self
            .heap
            .into_iter()
            .map(|Reverse(k)| (k.score, k.row, k.raw))
            .collect();
        kept.sort_by(|a, b| b.0.total_cmp(&a.0));
        // Label text for display.
        let labels: Vec<HashMap<u64, String>> = f
            .features
            .iter()
            .map(|fe| match fe.enc {
                Encoding::Frequency(_) => p.columns[fe.col]
                    .label_counts
                    .iter()
                    .chain(p.columns[fe.col].top_values.iter())
                    .map(|(t, _)| (text_hash(t.trim(), &p.markers), t.clone()))
                    .collect(),
                Encoding::Rank(_) => HashMap::new(),
            })
            .collect();
        let typical: Vec<String> = f
            .features
            .iter()
            .map(|fe| match &fe.enc {
                Encoding::Rank(s) => show(cols, fe.col, s[s.len() / 2]),
                Encoding::Frequency(_) => p.columns[fe.col]
                    .top_values
                    .first()
                    .map(|t| t.0.clone())
                    .unwrap_or_default(),
            })
            .collect();
        let mut top = Vec::new();
        let mut enc = vec![0.0; f.features.len()];
        for (s, r, raw) in kept.iter().filter(|k| k.0 > f.threshold).take(DETAIL) {
            for (j, fe) in f.features.iter().enumerate() {
                enc[j] = fe.encode(raw[j].0, raw[j].1);
            }
            let mut credit = vec![0.0; f.features.len()];
            f.score(&enc, Some(&mut credit));
            let sum: f64 = credit.iter().sum::<f64>().max(1e-12);
            let mut order: Vec<usize> = (0..credit.len()).collect();
            order.sort_by(|a, b| credit[*b].total_cmp(&credit[*a]));
            let drivers = order
                .into_iter()
                .take(3)
                .map(|j| {
                    let fe = &f.features[j];
                    let value = match fe.enc {
                        Encoding::Rank(_) => {
                            if raw[j].0.is_finite() {
                                show(cols, fe.col, raw[j].0)
                            } else {
                                "(missing)".into()
                            }
                        }
                        Encoding::Frequency(_) => {
                            labels[j].get(&raw[j].1).cloned().unwrap_or_else(|| {
                                if raw[j].1 == 0 {
                                    "(missing)".into()
                                } else {
                                    "(rare label)".into()
                                }
                            })
                        }
                    };
                    Driver {
                        column: cols[fe.col].name.clone(),
                        value,
                        position: enc[j],
                        typical: typical[j].clone(),
                        weight: credit[j] / sum,
                    }
                })
                .collect();
            top.push(AnomalousRow {
                row: *r,
                score: *s,
                drivers,
            });
        }
        let mut cum = 0;
        let mut median = 0.0;
        for (i, &h) in self.hist.iter().enumerate() {
            cum += h;
            if cum * 2 >= self.scored {
                median = (i as f64 + 0.5) / BINS as f64;
                break;
            }
        }
        let _ = f.psi;
        AnomalyReport {
            features: f
                .features
                .iter()
                .map(|fe| cols[fe.col].name.clone())
                .collect(),
            trees: f.trees.len(),
            subsample: f.psi,
            threshold: f.threshold,
            scored_rows: self.scored,
            above: self.above,
            histogram: self.hist,
            top,
            median_score: median,
        }
    }
}

fn show(cols: &[Col], c: usize, v: f64) -> String {
    if cols[c].dated {
        crate::profile::token::civil_from_days(v as i64)
    } else {
        let d = super::stats::decimals(v).min(6);
        format!("{v:.*}", d as usize)
    }
}

pub(crate) fn finding(r: &AnomalyReport) -> Option<Finding> {
    if r.above == 0 {
        return None;
    }
    let rows: Vec<u64> = r.top.iter().map(|t| t.row).collect();
    let mut f = Finding::new("anomaly.isolation_forest", super::VERSION, "rows", Category::Anomaly, Status::Unusual,
        format!("{} rows are unusually easy to isolate from the rest", r.above))
        .vars(r.top.iter().flat_map(|t| t.drivers.iter().map(|d| d.column.clone())).fold(Vec::<String>::new(), |mut a, c| { if !a.contains(&c) { a.push(c) } a }))
        .rows(rows, r.above)
        .param("trees", r.trees)
        .param("subsample", r.subsample)
        .param("score_threshold", "highest score in a column-shuffled copy of the sample (learned)")
        .evidence("learned score threshold", r.threshold)
        .param("encoding", "numbers and dates as sample ranks; labels as their frequency")
        .param("features", r.features.len())
        .evidence("rows scored", r.scored_rows)
        .evidence("median score", r.median_score)
        .support(Support::Weak, "Isolation is a statistical signal that a combination of values is rare in this dataset; rare is not the same as wrong.")
        .alt("Genuine but rare cases (e.g. extreme but valid measurements).")
        .alt("Rows from a different subgroup, unit or process.")
        .alt("Entry or processing errors in one or more of the driving columns.")
        .limit("Only the highest-scoring rows carry per-column explanations.")
        .next("Open the Anomalies view, look at the columns that drove each row, and check those values against their source.");
    if let Some(t) = r.top.first() {
        f = f.evidence("highest score", t.score).evidence(
            "its drivers",
            t.drivers
                .iter()
                .map(|d| format!("{} = {}", d.column, d.value))
                .collect::<Vec<_>>(),
        );
    }
    Some(f)
}
