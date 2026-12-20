//! Self-supervised consistency: each column is predicted from the other
//! columns of the same row, and values the rest of the row cannot account
//! for are reported. No labels are needed: the data supervises itself.
//!
//! * Model: a random forest of histogram-split decision trees (regression
//!   for numbers, classification for repeating labels).
//! * Cross-fitting: the row sample is split in two halves; each half is
//!   scored by the forest trained on the other, so no calibration row is
//!   scored by a model that saw it.
//! * A column is used only when its model beats knowing nothing (the median
//!   or the most common label) on most rows, by a binomial test.
//! * Calibration: the out-of-fold errors on the sample give the
//!   distribution of errors for ordinary rows. Its upper tail is fitted
//!   with a generalised Pareto distribution (peaks over the 90th
//!   percentile), which says how large an error chance can produce. A
//!   value is flagged only when its error is beyond what chance produces
//!   once in (1 / false-alarm rate) × (rows × columns modelled) cells.
//! * The same forests suggest values for missing cells, with a conformal
//!   range. Nothing is written into the data.

use std::collections::{BinaryHeap, HashMap};

use serde::{Deserialize, Serialize};

use super::{stats, Batch, Col, ALPHA};
use crate::findings::{Category, Finding, Status, Support};
use crate::profile::numeric::SplitMix64;
use crate::profile::sample::RowSampler;
use crate::profile::DatasetProfile;

const TREES: usize = 30;
const MAX_DEPTH: usize = 10;
const MIN_LEAF: usize = 5;
const BINS: usize = 32;
const MAX_TARGETS: usize = 40;
const MAX_FEATURES: usize = 60;
const ROW_CAP: usize = 1_000;
const EXAMPLES: usize = 50;
/// Coverage of the ranges shown for suggested values.
pub const RANGE_COVERAGE: f64 = 0.95;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TargetKind {
    Number,
    Label,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Disagreement {
    pub row: u64,
    pub value: String,
    pub predicted: String,
    /// Error measure: |value − prediction| for numbers (on the log scale
    /// when the model uses one), 1 − P(value) for labels. None when the
    /// value cannot be placed on the model's scale (zero or negative on a
    /// log scale).
    pub error: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Suggestion {
    pub row: u64,
    pub predicted: String,
    /// Range covering the true value with probability `RANGE_COVERAGE` on
    /// ordinary rows (numbers only).
    pub low: Option<f64>,
    pub high: Option<f64>,
    /// Probability of the suggested label (labels only).
    pub probability: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ColumnModel {
    pub column: String,
    #[serde(skip)]
    pub col: usize,
    pub kind: TargetKind,
    /// Errors are measured on a log scale (all values positive).
    pub log_scale: bool,
    /// Columns the model reads, most used first.
    pub features: Vec<(String, f64)>,
    /// Share of calibration rows where the model is closer than the baseline.
    pub beats_baseline: f64,
    /// Typical error of the model and of the baseline on calibration rows.
    pub model_error: f64,
    pub baseline_error: f64,
    pub calibration_rows: usize,
    /// Error beyond which a value is flagged (from the fitted tail).
    pub threshold: f64,
    /// Fitted tail: errors above `tail_start` follow a generalised Pareto
    /// distribution with this shape and scale.
    pub tail_start: f64,
    pub tail_shape: f64,
    pub tail_scale: f64,
    /// Half-width of the range for suggested values (numbers).
    pub range: f64,
    pub scored_rows: u64,
    pub beyond: u64,
    pub expected_beyond: f64,
    pub p_value: f64,
    pub significant: bool,
    pub disagreements: Vec<Disagreement>,
    pub rows: Vec<u64>,
    pub missing_cells: u64,
    pub suggestions: Vec<Suggestion>,
    /// When the gaps follow another column exactly (missing by design, such
    /// as pregnancy status for men), the statement that shows it. No values
    /// are suggested for such gaps: there is nothing to estimate.
    #[serde(default)]
    pub gaps_by_design: Option<String>,
}

// ---------------------------------------------------------------- binning

#[derive(Clone)]
enum Enc {
    Num(Vec<f64>),
    Code(HashMap<u64, u8>),
}

#[derive(Clone)]
struct Feature {
    col: usize,
    enc: Enc,
    bins: usize,
}

impl Feature {
    fn bin_num(&self, x: f64) -> u8 {
        match &self.enc {
            Enc::Num(cuts) if x.is_finite() => 1 + cuts.partition_point(|c| *c < x) as u8,
            _ => 0,
        }
    }
    fn bin_hash(&self, h: u64) -> u8 {
        match &self.enc {
            Enc::Code(m) if h != 0 => m.get(&h).copied().unwrap_or(0),
            _ => 0,
        }
    }
}

fn numeric_feature(col: usize, v: &[f64]) -> Option<Feature> {
    let mut x: Vec<f64> = v.iter().copied().filter(|x| x.is_finite()).collect();
    if x.len() < 20 {
        return None;
    }
    x.sort_by(|a, b| a.total_cmp(b));
    let mut cuts: Vec<f64> = (1..BINS - 1)
        .map(|i| x[i * (x.len() - 1) / (BINS - 1)])
        .collect();
    cuts.dedup();
    if cuts.is_empty() && x[0] == x[x.len() - 1] {
        return None;
    }
    let bins = cuts.len() + 2;
    Some(Feature {
        col,
        enc: Enc::Num(cuts),
        bins,
    })
}

fn label_feature(col: usize, h: &[u64]) -> Option<Feature> {
    let mut counts: HashMap<u64, usize> = HashMap::new();
    for &x in h.iter().filter(|x| **x != 0) {
        *counts.entry(x).or_default() += 1;
    }
    if counts.len() < 2 {
        return None;
    }
    let mut v: Vec<(u64, usize)> = counts.into_iter().collect();
    v.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
    let m: HashMap<u64, u8> = v
        .iter()
        .take(BINS - 1)
        .enumerate()
        .map(|(i, (h, _))| (*h, 1 + i as u8))
        .collect();
    let bins = m.len() + 1;
    Some(Feature {
        col,
        enc: Enc::Code(m),
        bins,
    })
}

// ---------------------------------------------------------------- trees

#[derive(Clone)]
enum Y {
    Reg(Vec<f64>),
    Cls(Vec<u16>, usize),
}

#[derive(Clone, Debug)]
struct Node {
    feat: u32,
    thr: u8,
    left: u32,
    right: u32,
    /// Leaf: mean (regression) or class probabilities.
    value: Vec<f32>,
}

/// A grown tree, packed for prediction: 12-byte nodes and the leaf values
/// in one array, so walking a tree touches little memory.
struct Tree {
    nodes: Vec<Packed>,
    values: Vec<f32>,
}

#[derive(Clone, Copy)]
struct Packed {
    /// 0 marks a leaf.
    left: u32,
    /// Right child, or for a leaf the start of its values.
    right: u32,
    feat: u16,
    thr: u8,
}

impl Tree {
    fn pack(nodes: Vec<Node>) -> Self {
        let mut values = Vec::new();
        let nodes = nodes
            .into_iter()
            .map(|n| {
                if n.left == 0 {
                    let at = values.len() as u32;
                    values.extend_from_slice(&n.value);
                    Packed {
                        left: 0,
                        right: at,
                        feat: 0,
                        thr: 0,
                    }
                } else {
                    Packed {
                        left: n.left,
                        right: n.right,
                        feat: n.feat as u16,
                        thr: n.thr,
                    }
                }
            })
            .collect();
        Self { nodes, values }
    }

    fn leaf(&self, x: &[u8], width: usize) -> &[f32] {
        let mut i = 0;
        loop {
            let n = self.nodes[i];
            if n.left == 0 {
                let at = n.right as usize;
                return &self.values[at..at + width];
            }
            i = if x[n.feat as usize] <= n.thr {
                n.left
            } else {
                n.right
            } as usize;
        }
    }
}

struct Forest {
    trees: Vec<Tree>,
    importance: Vec<f64>,
    classes: usize,
}

impl Forest {
    fn predict(&self, x: &[u8]) -> Vec<f64> {
        let mut out = Vec::new();
        self.predict_into(x, &mut out);
        out
    }

    /// The forest's prediction, written into `out` without allocating.
    fn predict_into(&self, x: &[u8], out: &mut Vec<f64>) {
        out.clear();
        out.resize(self.classes.max(1), 0.0);
        let width = out.len();
        for t in &self.trees {
            for (o, v) in out.iter_mut().zip(t.leaf(x, width)) {
                *o += *v as f64;
            }
        }
        out.iter_mut().for_each(|o| *o /= self.trees.len() as f64);
    }
}

/// x: row-major binned features (rows × p).
fn fit_forest(
    x: &[u8],
    p: usize,
    nb: &[usize],
    y: &Y,
    rows: &[usize],
    rng: &mut SplitMix64,
) -> Forest {
    let classes = match y {
        Y::Reg(_) => 1,
        Y::Cls(_, k) => *k,
    };
    let mtry = match y {
        Y::Reg(_) => (p / 3).max(1),
        Y::Cls(..) => (p as f64).sqrt().ceil() as usize,
    }
    .min(p);
    let mut importance = vec![0.0; p];
    let trees = (0..TREES)
        .map(|_| {
            let boot: Vec<usize> = (0..rows.len())
                .map(|_| rows[rng.below(rows.len() as u64) as usize])
                .collect();
            let mut nodes = Vec::new();
            grow(x, p, nb, y, boot, 0, mtry, rng, &mut nodes, &mut importance);
            Tree::pack(nodes)
        })
        .collect();
    Forest {
        trees,
        importance,
        classes,
    }
}

fn leaf_value(y: &Y, idx: &[usize]) -> Vec<f32> {
    match y {
        // The median keeps a few wild values from dragging a leaf.
        Y::Reg(v) => {
            let mut z: Vec<f64> = idx.iter().map(|&i| v[i]).collect();
            vec![if z.is_empty() {
                0.0
            } else {
                stats::median(&mut z) as f32
            }]
        }
        Y::Cls(v, k) => {
            let mut c = vec![0f32; *k];
            for &i in idx {
                c[v[i] as usize] += 1.0;
            }
            let n = idx.len().max(1) as f32;
            c.iter_mut().for_each(|x| *x /= n);
            c
        }
    }
}

/// Impurity × count of a set summarised by its statistics.
fn cost(y: &Y, s: &[f64], n: f64) -> f64 {
    if n <= 0.0 {
        return 0.0;
    }
    match y {
        // s = [sum, sum of squares]
        Y::Reg(_) => s[1] - s[0] * s[0] / n,
        // s = class counts: Gini × n
        Y::Cls(..) => n - s.iter().map(|c| c * c).sum::<f64>() / n,
    }
}

#[allow(clippy::too_many_arguments)]
fn grow(
    x: &[u8],
    p: usize,
    nb: &[usize],
    y: &Y,
    idx: Vec<usize>,
    depth: usize,
    mtry: usize,
    rng: &mut SplitMix64,
    nodes: &mut Vec<Node>,
    imp: &mut [f64],
) -> u32 {
    let me = nodes.len();
    nodes.push(Node {
        feat: 0,
        thr: 0,
        left: 0,
        right: 0,
        value: leaf_value(y, &idx),
    });
    if depth >= MAX_DEPTH || idx.len() < 2 * MIN_LEAF {
        return me as u32;
    }
    let width = match y {
        Y::Reg(_) => 2,
        Y::Cls(_, k) => *k,
    };
    let stat = |i: usize, s: &mut [f64]| match y {
        Y::Reg(v) => {
            s[0] += v[i];
            s[1] += v[i] * v[i];
        }
        Y::Cls(v, _) => s[v[i] as usize] += 1.0,
    };
    let mut total = vec![0.0; width];
    for &i in &idx {
        stat(i, &mut total);
    }
    let n = idx.len() as f64;
    let parent = cost(y, &total, n);
    if parent <= 1e-12 {
        return me as u32;
    }
    // Random subset of features.
    let mut feats: Vec<usize> = (0..p).collect();
    for i in 0..mtry {
        let j = i + rng.below((p - i) as u64) as usize;
        feats.swap(i, j);
    }
    let mut best: Option<(f64, usize, u8)> = None;
    let mut hist = vec![0.0; BINS * width];
    let mut cnt = [0usize; BINS];
    for &f in &feats[..mtry] {
        let b = nb[f];
        hist[..b * width].iter_mut().for_each(|h| *h = 0.0);
        cnt[..b].iter_mut().for_each(|c| *c = 0);
        for &i in &idx {
            let bin = x[i * p + f] as usize;
            cnt[bin] += 1;
            stat(i, &mut hist[bin * width..(bin + 1) * width]);
        }
        let mut left = vec![0.0; width];
        let mut nl = 0usize;
        for t in 0..b.saturating_sub(1) {
            nl += cnt[t];
            for k in 0..width {
                left[k] += hist[t * width + k];
            }
            let nr = idx.len() - nl;
            if nl < MIN_LEAF || nr < MIN_LEAF {
                continue;
            }
            let right: Vec<f64> = total.iter().zip(&left).map(|(a, b)| a - b).collect();
            let gain = parent - cost(y, &left, nl as f64) - cost(y, &right, nr as f64);
            if gain > best.map(|b| b.0).unwrap_or(1e-12) {
                best = Some((gain, f, t as u8));
            }
        }
    }
    let Some((gain, f, thr)) = best else {
        return me as u32;
    };
    imp[f] += gain;
    let (l, r): (Vec<usize>, Vec<usize>) = idx.into_iter().partition(|&i| x[i * p + f] <= thr);
    let li = grow(x, p, nb, y, l, depth + 1, mtry, rng, nodes, imp);
    let ri = grow(x, p, nb, y, r, depth + 1, mtry, rng, nodes, imp);
    nodes[me].feat = f as u32;
    nodes[me].thr = thr;
    nodes[me].left = li;
    nodes[me].right = ri;
    me as u32
}

// ---------------------------------------------------------------- tail

/// P(E > e) for a tail that holds `zeta` of the mass above `u`.
fn gpd_sf(e: f64, u: f64, xi: f64, sigma: f64, zeta: f64) -> f64 {
    if e <= u {
        return 1.0;
    }
    let z = (e - u) / sigma;
    if xi.abs() < 1e-6 {
        zeta * (-z).exp()
    } else {
        let b = 1.0 + xi * z;
        if b <= 0.0 {
            0.0
        } else {
            zeta * b.powf(-1.0 / xi)
        }
    }
}

/// Fit a generalised Pareto tail to the errors above their 90th
/// percentile (method of moments) and return (start, shape, scale,
/// threshold) where the threshold is the error chance exceeds with
/// probability `level`. Never below the largest calibration error.
fn tail_threshold(sorted: &[f64], level: f64) -> Option<(f64, f64, f64, f64)> {
    let m = sorted.len();
    let zeta = 0.1;
    let u = sorted[((1.0 - zeta) * m as f64) as usize];
    let ex: Vec<f64> = sorted.iter().filter(|e| **e > u).map(|e| e - u).collect();
    if ex.len() < 20 {
        return None;
    }
    let mean = ex.iter().sum::<f64>() / ex.len() as f64;
    let var = ex.iter().map(|x| (x - mean).powi(2)).sum::<f64>() / (ex.len() - 1) as f64;
    if mean <= 0.0 || var <= 0.0 {
        return None;
    }
    let r = mean * mean / var;
    let xi = 0.5 * (1.0 - r);
    let sigma = 0.5 * mean * (r + 1.0);
    let zeta = ex.len() as f64 / m as f64;
    let t = if xi.abs() < 1e-6 {
        u + sigma * (zeta / level).ln()
    } else {
        let e = u + sigma / xi * ((zeta / level).powf(xi) - 1.0);
        if xi < 0.0 {
            // Bounded tail: the endpoint is the largest error chance allows.
            e.min(u - sigma / xi)
        } else {
            e
        }
    };
    Some((u, xi, sigma, t.max(sorted[m - 1])))
}

// ---------------------------------------------------------------- per column

pub(crate) struct Fitted {
    pub model: ColumnModel,
    feats: Vec<Feature>,
    forests: [Forest; 2],
    /// Sample row id → out-of-fold error and fold.
    oof: HashMap<u64, (f64, usize)>,
    /// Label targets: dense class → hash and text.
    classes: Vec<u64>,
    class_of: HashMap<u64, u16>,
    heap: BinaryHeap<Kept>,
    sugg_left: usize,
    dated: bool,
    res: f64,
    log: bool,
}

#[derive(PartialEq)]
struct Kept(f64, Disagreement);
impl Eq for Kept {}
impl PartialOrd for Kept {
    fn partial_cmp(&self, o: &Self) -> Option<std::cmp::Ordering> {
        Some(self.cmp(o))
    }
}
impl Ord for Kept {
    // Min-heap on error so the largest errors are kept.
    fn cmp(&self, o: &Self) -> std::cmp::Ordering {
        o.0.total_cmp(&self.0)
    }
}

/// Columns explained exactly by another relation are not modelled again.
pub(crate) fn fit(
    cols: &[Col],
    s: &RowSampler,
    p: &DatasetProfile,
    explained: &[usize],
    copies: &[(usize, usize)],
) -> Vec<Fitted> {
    let usable: Vec<&Col> = cols
        .iter()
        .filter(|c| !c.index_like && !c.unique && p.columns[c.idx].present > 0)
        .collect();
    let targets: Vec<&Col> = usable
        .iter()
        .copied()
        .filter(|c| (c.quant || c.grouping) && !explained.contains(&c.idx))
        .take(MAX_TARGETS)
        .collect();
    let level = ALPHA / targets.len().max(1) as f64;
    // Per-cell false-alarm level: corrected for every cell scored.
    let cell_level = level / p.rows.max(1) as f64;
    let mut out = Vec::new();
    for (ti, t) in targets.iter().enumerate() {
        let is_copy = |a: usize, b: usize| {
            copies
                .iter()
                .any(|&(x, y)| (x == a && y == b) || (x == b && y == a))
        };
        let feats: Vec<Feature> = usable
            .iter()
            .filter(|c| c.idx != t.idx && !is_copy(c.idx, t.idx))
            .filter_map(|c| {
                if c.quant {
                    numeric_feature(c.idx, &s.values[c.idx])
                } else if c.grouping {
                    label_feature(c.idx, &s.hashes[c.idx])
                } else {
                    None
                }
            })
            .take(MAX_FEATURES)
            .collect();
        if feats.is_empty() {
            continue;
        }
        if let Some(f) = fit_one(t, &feats, s, level, cell_level, ti as u64, cols) {
            out.push(f);
        }
    }
    out
}

#[allow(clippy::too_many_arguments)]
fn fit_one(
    t: &Col,
    feats: &[Feature],
    s: &RowSampler,
    level: f64,
    cell_level: f64,
    seed: u64,
    cols: &[Col],
) -> Option<Fitted> {
    let n = s.rows.len();
    let p = feats.len();
    let kind = if t.quant {
        TargetKind::Number
    } else {
        TargetKind::Label
    };
    // Target values on sample rows where present.
    let mut classes: Vec<u64> = Vec::new();
    let mut class_of: HashMap<u64, u16> = HashMap::new();
    let present: Vec<usize> = (0..n)
        .filter(|&i| match kind {
            TargetKind::Number => s.values[t.idx][i].is_finite(),
            TargetKind::Label => s.hashes[t.idx][i] != 0,
        })
        .collect();
    if present.len() < 100 {
        return None;
    }
    // Numbers that are all positive are modelled on a log scale, so a
    // value off by a factor (a unit or a typo in magnitude) stands out the
    // same way at any size.
    let log =
        kind == TargetKind::Number && present.iter().all(|&i| s.values[t.idx][i] > 0.0) && !t.dated;
    let y = match kind {
        TargetKind::Number => Y::Reg(
            s.values[t.idx]
                .iter()
                .map(|v| {
                    if !v.is_finite() {
                        0.0
                    } else if log {
                        v.ln()
                    } else {
                        *v
                    }
                })
                .collect(),
        ),
        TargetKind::Label => {
            let mut counts: HashMap<u64, usize> = HashMap::new();
            for &i in &present {
                *counts.entry(s.hashes[t.idx][i]).or_default() += 1;
            }
            let mut v: Vec<(u64, usize)> = counts.into_iter().collect();
            v.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
            for (k, (h, _)) in v.iter().enumerate() {
                classes.push(*h);
                class_of.insert(*h, k as u16);
            }
            Y::Cls(
                s.hashes[t.idx]
                    .iter()
                    .map(|h| class_of.get(h).copied().unwrap_or(0))
                    .collect(),
                classes.len(),
            )
        }
    };
    if let Y::Cls(_, k) = &y {
        if *k < 2 {
            return None;
        }
    }
    // Binned features, row-major.
    let mut x = vec![0u8; n * p];
    for (j, f) in feats.iter().enumerate() {
        for i in 0..n {
            x[i * p + j] = match f.enc {
                Enc::Num(_) => f.bin_num(s.values[f.col][i]),
                Enc::Code(_) => f.bin_hash(s.hashes[f.col][i]),
            };
        }
    }
    let nb: Vec<usize> = feats.iter().map(|f| f.bins).collect();
    // Two folds by a fixed shuffle.
    let mut rng = SplitMix64::new(0x5EED_F0E5 ^ seed);
    let mut order = present.clone();
    for i in (1..order.len()).rev() {
        let j = rng.below((i + 1) as u64) as usize;
        order.swap(i, j);
    }
    let half = order.len() / 2;
    let folds = [order[..half].to_vec(), order[half..].to_vec()];
    let forests = [
        fit_forest(&x, p, &nb, &y, &folds[1], &mut rng),
        fit_forest(&x, p, &nb, &y, &folds[0], &mut rng),
    ];
    // Out-of-fold errors, and the baseline that knows nothing.
    let baseline: Vec<f64> = match &y {
        Y::Reg(v) => {
            let mut z: Vec<f64> = present.iter().map(|&i| v[i]).collect();
            vec![stats::median(&mut z)]
        }
        Y::Cls(v, k) => {
            let mut c = vec![0.0; *k];
            for &i in &present {
                c[v[i] as usize] += 1.0;
            }
            let m = present.len() as f64;
            c.iter().map(|x| x / m).collect()
        }
    };
    let err = |pred: &[f64], i: usize| match &y {
        Y::Reg(v) => (v[i] - pred[0]).abs(),
        Y::Cls(v, _) => 1.0 - pred[v[i] as usize],
    };
    let mut oof = HashMap::new();
    let mut cal = Vec::with_capacity(present.len());
    let (mut wins, mut ties) = (0u64, 0u64);
    let mut base_err = Vec::new();
    for (fi, fold) in folds.iter().enumerate() {
        for &i in fold {
            let e = err(&forests[fi].predict(&x[i * p..(i + 1) * p]), i);
            let b = err(&baseline, i);
            if e < b {
                wins += 1;
            } else if e == b {
                ties += 1;
            }
            cal.push(e);
            base_err.push(b);
            oof.insert(s.rows[i], (e, fi));
        }
    }
    // The model must beat knowing nothing on most rows, beyond chance.
    let decided = cal.len() as u64 - ties;
    let share = wins as f64 / decided.max(1) as f64;
    if share <= 0.5 || stats::binom_sf(wins, decided, 0.5) > level {
        return None;
    }
    let mut sorted_cal = cal.clone();
    // (sorted only to read the calibration quantiles)
    sorted_cal.sort_by(|a, b| a.total_cmp(b));
    let m = sorted_cal.len();
    let (tail_start, tail_shape, tail_scale, threshold) = tail_threshold(&sorted_cal, cell_level)?;
    let qi = ((RANGE_COVERAGE * (m + 1) as f64).ceil() as usize).min(m) - 1;
    let range = sorted_cal[qi];
    let mut imp: Vec<f64> = forests[0]
        .importance
        .iter()
        .zip(&forests[1].importance)
        .map(|(a, b)| a + b)
        .collect();
    let tot: f64 = imp.iter().sum::<f64>().max(1e-12);
    imp.iter_mut().for_each(|v| *v /= tot);
    let mut fi: Vec<(usize, f64)> = imp.into_iter().enumerate().collect();
    fi.sort_by(|a, b| b.1.total_cmp(&a.1));
    let model_error = stats::median(&mut cal.clone());
    let baseline_error = stats::median(&mut base_err);
    Some(Fitted {
        model: ColumnModel {
            column: t.name.clone(),
            col: t.idx,
            kind,
            log_scale: log,
            features: fi
                .iter()
                .take(5)
                .filter(|f| f.1 > 0.0)
                .map(|(j, w)| (cols[feats[*j].col].name.clone(), *w))
                .collect(),
            beats_baseline: share,
            model_error,
            baseline_error,
            calibration_rows: m,
            threshold,
            tail_start,
            tail_shape,
            tail_scale,
            range,
            scored_rows: 0,
            beyond: 0,
            expected_beyond: 0.0,
            p_value: 1.0,
            significant: false,
            disagreements: Vec::new(),
            rows: Vec::new(),
            missing_cells: 0,
            suggestions: Vec::new(),
            gaps_by_design: None,
        },
        feats: feats.to_vec(),
        forests,
        oof,
        classes,
        class_of,
        heap: BinaryHeap::new(),
        sugg_left: EXAMPLES,
        dated: t.dated,
        res: t.res,
        log,
    })
}

impl Fitted {
    pub(crate) fn needs(&self) -> Vec<(usize, bool)> {
        let mut v: Vec<(usize, bool)> = self
            .feats
            .iter()
            .map(|f| (f.col, matches!(f.enc, Enc::Num(_))))
            .collect();
        v.push((self.model.col, self.model.kind == TargetKind::Number));
        v
    }

    /// From model scale back to the column's own units.
    fn back(&self, z: f64) -> f64 {
        if self.log {
            z.exp()
        } else {
            z
        }
    }

    fn fmt_num(&self, x: f64) -> String {
        if self.dated {
            return crate::profile::token::civil_from_days(x.round() as i64);
        }
        let d = (-self.res.log10()).ceil().max(0.0) as usize;
        format!("{x:.d$}")
    }

    /// Predict row `i`: a sample row by the forest that did not see it (its
    /// out-of-fold prediction); any other row by the mean of both forests.
    fn predict_row(
        &self,
        b: &Batch,
        i: usize,
        xr: &mut [u8],
        out: &mut Vec<f64>,
        other: &mut Vec<f64>,
    ) {
        for (j, f) in self.feats.iter().enumerate() {
            xr[j] = match f.enc {
                Enc::Num(_) => f.bin_num(b.num[f.col][i]),
                Enc::Code(_) => f.bin_hash(b.hash[f.col][i]),
            };
        }
        match self.oof.get(&(b.row0 + i as u64)) {
            Some(&(_, fi)) => self.forests[fi].predict_into(xr, out),
            None => {
                self.forests[0].predict_into(xr, out);
                let mut c = std::mem::take(other);
                self.forests[1].predict_into(xr, &mut c);
                out.iter_mut()
                    .zip(&c)
                    .for_each(|(a, y)| *a = (*a + y) / 2.0);
                *other = c;
            }
        }
    }

    /// Error of row `i`, or None when its value is missing.
    fn row_error(
        &self,
        b: &Batch,
        i: usize,
        xr: &mut [u8],
        pr: &mut Vec<f64>,
        other: &mut Vec<f64>,
    ) -> Option<f64> {
        let e = match self.model.kind {
            TargetKind::Number => {
                let v = b.num[self.model.col][i];
                if !v.is_finite() {
                    return None;
                }
                self.predict_row(b, i, xr, pr, other);
                let z = if self.log {
                    if v > 0.0 {
                        v.ln()
                    } else {
                        f64::INFINITY
                    }
                } else {
                    v
                };
                (z - pr[0]).abs()
            }
            TargetKind::Label => {
                let h = b.hash[self.model.col][i];
                if h == 0 {
                    return None;
                }
                self.predict_row(b, i, xr, pr, other);
                let k = self.class_of.get(&h).map(|k| *k as usize);
                1.0 - k.map(|k| pr[k]).unwrap_or(0.0)
            }
        };
        // A calibration row is judged by its own out-of-fold error.
        Some(self.oof.get(&(b.row0 + i as u64)).map(|o| o.0).unwrap_or(e))
    }

    pub(crate) fn apply(&mut self, b: &Batch, label_text: &HashMap<u64, String>) {
        let p = self.feats.len();
        // 1. Errors, row by row: the costly part, so in parallel where threads exist.
        #[cfg(feature = "parallel")]
        let errs: Vec<Option<f64>> = {
            use rayon::prelude::*;
            (0..b.n)
                .into_par_iter()
                .map_init(
                    || (vec![0u8; p], Vec::new(), Vec::new()),
                    |(xr, pr, o), i| self.row_error(b, i, xr, pr, o),
                )
                .collect()
        };
        #[cfg(not(feature = "parallel"))]
        let errs: Vec<Option<f64>> = {
            let (mut xr, mut pr, mut o) = (vec![0u8; p], Vec::new(), Vec::new());
            (0..b.n)
                .map(|i| self.row_error(b, i, &mut xr, &mut pr, &mut o))
                .collect()
        };
        // 2. Counts, suggestions and examples, in row order.
        let (mut xr, mut pr, mut o) = (vec![0u8; p], Vec::new(), Vec::new());
        for (i, e) in errs.into_iter().enumerate() {
            let row = b.row0 + i as u64;
            let Some(e) = e else {
                self.model.missing_cells += 1;
                if self.sugg_left > 0 {
                    self.sugg_left -= 1;
                    self.predict_row(b, i, &mut xr, &mut pr, &mut o);
                    let sug = match self.model.kind {
                        TargetKind::Number => {
                            let (c, lo, hi) = (
                                self.back(pr[0]),
                                self.back(pr[0] - self.model.range),
                                self.back(pr[0] + self.model.range),
                            );
                            Suggestion {
                                row,
                                predicted: self.fmt_num(c),
                                low: Some(lo),
                                high: Some(hi),
                                probability: None,
                            }
                        }
                        TargetKind::Label => {
                            let (k, pk) = pr
                                .iter()
                                .enumerate()
                                .max_by(|a, b| a.1.total_cmp(b.1))
                                .map(|(k, v)| (k, *v))
                                .unwrap_or((0, 0.0));
                            Suggestion {
                                row,
                                predicted: label_text
                                    .get(&self.classes[k])
                                    .cloned()
                                    .unwrap_or_default(),
                                low: None,
                                high: None,
                                probability: Some(pk),
                            }
                        }
                    };
                    self.model.suggestions.push(sug);
                }
                continue;
            };
            self.model.scored_rows += 1;
            if e <= self.model.threshold {
                continue;
            }
            self.model.beyond += 1;
            if self.model.rows.len() < ROW_CAP {
                self.model.rows.push(row);
            }
            // Text for the report is made only for flagged values.
            self.predict_row(b, i, &mut xr, &mut pr, &mut o);
            let (value, predicted) = match self.model.kind {
                TargetKind::Number => (
                    self.fmt_num(b.num[self.model.col][i]),
                    self.fmt_num(self.back(pr[0])),
                ),
                TargetKind::Label => {
                    let best = pr
                        .iter()
                        .enumerate()
                        .max_by(|a, b| a.1.total_cmp(b.1))
                        .map(|(k, _)| k)
                        .unwrap_or(0);
                    (
                        label_text
                            .get(&b.hash[self.model.col][i])
                            .cloned()
                            .unwrap_or_default(),
                        label_text
                            .get(&self.classes[best])
                            .cloned()
                            .unwrap_or_default(),
                    )
                }
            };
            let d = Disagreement {
                row,
                value,
                predicted,
                error: e.is_finite().then_some(e),
            };
            if self.heap.len() < EXAMPLES {
                self.heap.push(Kept(e, d));
            } else if self.heap.peek().map(|k| e > k.0).unwrap_or(false) {
                self.heap.pop();
                self.heap.push(Kept(e, d));
            }
        }
    }

    pub(crate) fn finish(mut self) -> ColumnModel {
        // Each flagged value is beyond the per-cell level, so the expected
        // number of false flags in the column is at most this.
        let m = &mut self.model;
        let rate = gpd_sf(m.threshold, m.tail_start, m.tail_shape, m.tail_scale, 0.1);
        m.expected_beyond = m.scored_rows as f64 * rate;
        m.p_value = if m.beyond > 0 {
            stats::binom_sf(m.beyond, m.scored_rows, rate.max(1e-300))
        } else {
            1.0
        };
        m.significant = m.beyond > 0;
        let mut d: Vec<Disagreement> = self.heap.into_iter().map(|k| k.1).collect();
        d.sort_by(|a, b| {
            b.error
                .unwrap_or(f64::INFINITY)
                .total_cmp(&a.error.unwrap_or(f64::INFINITY))
        });
        self.model.disagreements = d;
        self.model
    }
}

pub(crate) fn finding(m: &ColumnModel) -> Option<Finding> {
    if !m.significant {
        return None;
    }
    let name = &m.column;
    let feats: Vec<String> = m
        .features
        .iter()
        .map(|f| format!("{} ({:.0}%)", f.0, f.1 * 100.0))
        .collect();
    let examples: Vec<String> = m
        .disagreements
        .iter()
        .take(5)
        .map(|d| {
            format!(
                "row {}: {} where the row suggests {}",
                d.row + 1,
                d.value,
                d.predicted
            )
        })
        .collect();
    Some(
        Finding::new("consistency.row_model", super::VERSION, name, Category::Anomaly, Status::Unusual,
            format!("{} values of '{name}' disagree with what the rest of their row predicts", m.beyond))
            .vars([name.as_str()])
            .rows(m.rows.iter().copied(), m.beyond)
            .param("model", format!("random forest, {TREES} trees, depth up to {MAX_DEPTH}, cross-fitted in two halves"))
            .param("calibration", "out-of-fold errors of the row sample; upper tail fitted with a generalised Pareto distribution")
            .param("rule", "error beyond what chance produces once in (rows × columns modelled) / false-alarm rate")
            .param("alpha_family_wise", ALPHA)
            .evidence("columns the model reads (share of use)", feats)
            .evidence("rows where the model beats the median or most common value", m.beats_baseline)
            .evidence("typical error, model", m.model_error)
            .evidence("typical error, knowing nothing", m.baseline_error)
            .evidence("calibration rows", m.calibration_rows)
            .evidence("error threshold", m.threshold)
            .evidence("tail shape and scale", vec![m.tail_shape, m.tail_scale])
            .evidence("values beyond the threshold", m.beyond)
            .evidence("expected by chance", m.expected_beyond)
            .evidence("p-value", m.p_value)
            .evidence("largest disagreements", examples)
            .support(Support::Moderate, format!("{} values are further from their prediction than chance produces in this many rows (expected by chance: {:.3}).", m.beyond, m.expected_beyond))
            .alt("An entry or unit error in this column on these rows.")
            .alt("An error in one of the columns the model reads, not in this one.")
            .alt("Genuine but rare combinations that the rest of the data does not show.")
            .next("Open these rows in the Data tab and compare them with similar rows before changing anything."),
    )
}
