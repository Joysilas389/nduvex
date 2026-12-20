//! Engine 2: discovery. Learns structure from the data itself instead of
//! applying fixed rules about what a column "should" be.
//!
//! Everything here is fitted to the dataset at hand and judged against a
//! null model built from the same data (for example the same relation with
//! rows shuffled), so a result is reported only when the data supports it
//! far better than chance:
//!
//! * [`iforest`]: unsupervised row anomalies (isolation forest), with the
//!   columns that drove each row's isolation.
//! * [`spikes`]: values that occur far more often than the column's own
//!   fitted density predicts (placeholders, defaults, heaping).
//! * [`deps`]: functional dependencies (A determines B) and their exceptions.
//! * [`identity`]: arithmetic identities (c = a × b × (1 − d), c = a − b, …),
//!   copies and order relations, searched over a small expression grammar.
//! * [`assoc`]: what missingness depends on, and which labels shift numbers.
//! * [`groups`]: columns that move together, cut where the data says.
//! * [`patterns`]: value grammars induced from the values themselves.
//!
//! Model fitting uses the row sample from profiling; a second streaming pass
//! then applies the fitted models to every row, so counts and row lists are
//! exact. A third pass runs only to list rows that break a dependency.

// Numerical kernels index several parallel arrays by position; that is
// clearer here than iterator chains.
#![allow(clippy::needless_range_loop, clippy::type_complexity)]

pub mod assoc;
pub mod deps;
pub mod groups;
pub mod identity;
pub mod iforest;
pub mod mixture;
pub mod outside;
pub mod patterns;
pub mod predict;
pub mod reading;
pub mod spikes;
pub mod stats;
pub mod variants;

use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use crate::error::Result;
use crate::findings::{Evidence, Finding};
use crate::ingest::{self, IngestOptions, Source, SourceInfo};
use crate::profile::sample::{cell_f64, cell_hash, RowSampler};
use crate::profile::{DatasetProfile, Progress, ProgressFn};

pub const VERSION: &str = "0.1.0";

/// The one setting of discovery: the family-wise false-alarm rate. Every
/// test is corrected for the number of hypotheses tried in the dataset.
pub const ALPHA: f64 = 1e-3;

/// A column counts as quantitative when at least this share of its present
/// values parse as numbers or dates.
pub const QUANT_SHARE: f64 = 0.95;
/// Distinct/present ratio above which a column is nearly unique.
pub const UNIQUE_RATIO: f64 = 0.95;
/// Most levels a column may have to be used as a grouping variable.
pub const MAX_LEVELS: u64 = 50;

/// How a column behaves, measured from its values (not a type label).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ColumnBehaviour {
    pub column: String,
    /// Share of present values that parse as numbers or dates.
    pub quantitative_share: f64,
    /// Values are dates (day numbers) rather than plain numbers.
    pub dated: bool,
    /// Distinct values / present values.
    pub uniqueness: f64,
    /// Few repeating values, usable as groups.
    pub grouping: bool,
    /// Nearly unique and not a measurement: behaves like a row index or key.
    pub index_like: bool,
    /// Recording resolution of the numbers (e.g. 0.1), when quantitative.
    pub resolution: Option<f64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RelationKind {
    /// Each value of the first column goes with one value of the others.
    Determines,
    /// A numeric identity such as c = a × b or c = a − b.
    Identity,
    /// Two columns hold the same value.
    Copy,
    /// One column is never larger than another.
    Order,
    /// Whether a column is missing depends on another column.
    MissingDependsOn,
    /// The distribution of a numeric column shifts between labels.
    ShiftsWith,
}

/// A discovered relationship, with how well it holds on every row and how
/// well the same relation holds when rows are paired at random (the null).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Relationship {
    pub kind: RelationKind,
    /// Human-readable statement, e.g. "total = quantity × unit_price × (1 − discount)".
    pub statement: String,
    pub columns: Vec<String>,
    /// Share of checked rows where the relation holds (or an effect size, see `measure`).
    pub holds: f64,
    /// Same quantity with rows paired at random.
    pub null_holds: f64,
    /// What `holds` measures.
    pub measure: String,
    pub checked_rows: u64,
    pub violations: u64,
    pub violation_rows: Vec<u64>,
    pub evidence: Vec<Evidence>,
    /// Computed on the row sample only.
    pub approximate: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Discovery {
    pub behaviour: Vec<ColumnBehaviour>,
    pub relationships: Vec<Relationship>,
    pub anomalies: Option<iforest::AnomalyReport>,
    pub groups: Vec<groups::ColumnGroup>,
    pub patterns: Vec<patterns::ColumnPatterns>,
    pub spikes: Vec<spikes::Spike>,
    pub separations: Vec<mixture::Separation>,
    /// Cells outside their column's form (text in a numeric column).
    #[serde(default)]
    pub outside: Vec<outside::OutsideValues>,
    /// Each column predicted from the rest of its row (self-supervised).
    #[serde(default)]
    pub models: Vec<predict::ColumnModel>,
    /// Labels that look and behave like a more common label of their column.
    #[serde(default)]
    pub variants: Vec<variants::Variant>,
    /// Rows the models were fitted on.
    pub sample_rows: usize,
    pub rows: u64,
}

/// Per-column facts used by every discovery method.
#[derive(Debug, Clone)]
pub(crate) struct Col {
    pub idx: usize,
    pub name: String,
    pub quant: bool,
    pub dated: bool,
    pub grouping: bool,
    pub index_like: bool,
    pub res: f64,
    pub unique: bool,
}

pub(crate) fn columns(p: &DatasetProfile, s: &RowSampler) -> Vec<Col> {
    p.columns
        .iter()
        .map(|c| {
            let present = c.present.max(1) as f64;
            let qshare = (c.kinds.numeric() + c.kinds.date + c.kinds.boolean) as f64 / present;
            let quant = c.present > 0 && qshare >= QUANT_SHARE && c.distinct >= 2;
            let dated = quant && c.kinds.date * 2 > c.kinds.total();
            let uniq = c.distinct as f64 / present;
            let unique = c.present >= 20 && uniq >= UNIQUE_RATIO;
            let integer_seq = c
                .numeric
                .as_ref()
                .map(|n| n.strictly_increasing)
                .unwrap_or(false)
                && c.kinds.float == 0;
            let index_like = unique && (!quant || integer_seq);
            let grouping =
                c.distinct >= 2 && c.distinct <= MAX_LEVELS && (c.distinct as f64) <= present / 2.0;
            let res = if quant {
                stats::resolution(&s.values[c.index])
            } else {
                1.0
            };
            Col {
                idx: c.index,
                name: c.name.clone(),
                quant,
                dated,
                grouping,
                index_like,
                res,
                unique,
            }
        })
        .collect()
}

/// Values of selected columns for one batch, aligned by column index.
pub(crate) struct Batch {
    pub row0: u64,
    pub n: usize,
    pub num: Vec<Vec<f64>>,
    pub hash: Vec<Vec<u64>>,
    pub text: Vec<Vec<Option<String>>>,
}

#[derive(Default, Clone)]
pub(crate) struct Need {
    pub num: Vec<bool>,
    pub hash: Vec<bool>,
    pub text: Vec<bool>,
}

impl Need {
    pub fn new(k: usize) -> Self {
        Self {
            num: vec![false; k],
            hash: vec![false; k],
            text: vec![false; k],
        }
    }
    fn any(&self) -> bool {
        self.num
            .iter()
            .chain(&self.hash)
            .chain(&self.text)
            .any(|b| *b)
    }
}

/// Stream every row again, computing only the requested views.
#[allow(clippy::too_many_arguments)]
pub(crate) fn scan(
    source: &Source,
    opts: &IngestOptions,
    info: &SourceInfo,
    markers: &crate::profile::token::Markers,
    need: &Need,
    progress: Option<&ProgressFn>,
    stage: &'static str,
    mut f: impl FnMut(&Batch),
) -> Result<()> {
    if !need.any() {
        return Ok(());
    }
    let ing = ingest::reopen(source, opts, info)?;
    let total = ing.progress_total;
    let counter = ing.progress.clone();
    let unit = ing.progress_unit;
    let mut row0 = 0u64;
    for batch in ing.batches {
        let batch = batch?;
        let n = batch.num_rows();
        let cols = batch.columns();
        let k = cols.len();
        let mut b = Batch {
            row0,
            n,
            num: vec![Vec::new(); k],
            hash: vec![Vec::new(); k],
            text: vec![Vec::new(); k],
        };
        for (c, arr) in cols.iter().enumerate() {
            if need.num.get(c).copied().unwrap_or(false) {
                b.num[c] = (0..n).map(|i| cell_f64(arr, i)).collect();
            }
            if need.hash.get(c).copied().unwrap_or(false) {
                b.hash[c] = (0..n).map(|i| cell_hash(arr, i, markers)).collect();
            }
            if need.text.get(c).copied().unwrap_or(false) {
                b.text[c] = (0..n)
                    .map(|i| crate::profile::sample::cell_text(arr, i))
                    .collect();
            }
        }
        f(&b);
        row0 += n as u64;
        if let Some(cb) = progress {
            cb(Progress {
                stage,
                done: counter
                    .load(std::sync::atomic::Ordering::Relaxed)
                    .min(total),
                total,
                unit,
                rows: row0,
            });
        }
    }
    Ok(())
}

/// Cyclic shift used to pair rows at random (deterministic null model).
pub(crate) fn shifted(i: usize, n: usize) -> usize {
    (i + n / 2 + 1) % n.max(1)
}

/// Run all discovery methods and return their results and findings.
pub fn discover(
    source: &Source,
    opts: &IngestOptions,
    p: &DatasetProfile,
    sample: &RowSampler,
    progress: Option<&ProgressFn>,
) -> Result<(Discovery, Vec<Finding>)> {
    let cols = columns(p, sample);
    let n_cols = cols.len();
    let approximate = (sample.rows.len() as u64) < p.rows;

    // 1. Fit on the sample.
    let mut identities = identity::search(&cols, sample);
    let mut orders = identity::orders(&cols, sample, &identities);
    let mut fds = deps::search(&cols, sample);
    // Two columns that are copies of each other trivially determine each
    // other; the copy is the statement.
    fds.retain(|d| {
        !identities.iter().any(|f| {
            matches!(f.expr, identity::Expr::Copy(_))
                && f.cols.contains(&d.lhs)
                && f.cols.contains(&d.rhs)
        })
    });
    let mut separations = mixture::search(&cols, sample);
    // A column fixed by a repeating key (patient → age) has one value per
    // key, not per row: its counts are judged on one row per key.
    let keys: HashMap<usize, usize> =
        fds.iter()
            .filter(|d| d.g3 * 2.0 < d.null_g3)
            .fold(HashMap::new(), |mut m, d| {
                m.entry(d.rhs).or_insert(d.lhs);
                m
            });
    let mut spike_list = spikes::search(&cols, p, sample, &keys);
    // Inside a column made of separate groups the local density is not
    // smooth, so only isolated spikes are kept there.
    spike_list.retain(|s| s.isolated || !separations.iter().any(|m| m.col == s.col));
    let forest = iforest::fit(&cols, sample);
    let mut assoc_rel = assoc::missingness(&cols, sample, p);
    assoc_rel.extend(assoc::shifts(&cols, sample, p));
    let batch = assoc_rel
        .iter()
        .find(|r| {
            r.kind == RelationKind::ShiftsWith
                && r.evidence
                    .iter()
                    .any(|e| e.label == "pervasive" && e.value == serde_json::Value::Bool(true))
        })
        .and_then(|r| cols.iter().find(|c| c.name == r.columns[0]).map(|c| c.idx));
    let grp = groups::search(&cols, sample, batch);
    // Columns already fixed exactly by a formula or copy are not modelled
    // again; copies are never used to predict each other.
    let explained: Vec<usize> = identities.iter().map(|f| f.target).collect();
    let copies: Vec<(usize, usize)> = identities
        .iter()
        .filter(|f| matches!(f.expr, identity::Expr::Copy(_)))
        .map(|f| (f.cols[0], f.cols[1]))
        .collect();
    let mut row_models = predict::fit(&cols, sample, p, &explained, &copies);
    let label_text: HashMap<u64, String> = cols
        .iter()
        .filter(|c| c.grouping)
        .flat_map(|c| {
            p.columns[c.idx]
                .label_counts
                .iter()
                .chain(p.columns[c.idx].top_values.iter())
                .map(|(t, _)| {
                    (
                        crate::profile::sample::text_hash(t.trim(), &p.markers),
                        t.clone(),
                    )
                })
        })
        .collect();

    // 2. Apply to every row.
    let mut need = Need::new(n_cols);
    for r in identities.iter().chain(orders.iter()) {
        for &c in &r.cols {
            need.num[c] = true;
        }
    }
    for d in &fds {
        need.hash[d.lhs] = true;
        need.hash[d.rhs] = true;
    }
    for s in &spike_list {
        need.num[s.col] = true;
    }
    for m in &separations {
        need.num[m.col] = true;
    }
    if let Some(fr) = &forest {
        for f in &fr.features {
            match f.enc {
                iforest::Encoding::Rank(_) => need.num[f.col] = true,
                iforest::Encoding::Frequency(_) => need.hash[f.col] = true,
            }
        }
    }
    for m in &row_models {
        for (c, numeric) in m.needs() {
            if numeric {
                need.num[c] = true;
            } else {
                need.hash[c] = true;
            }
        }
    }
    let mut outside_list = outside::candidates(&cols, p);
    for o in &outside_list {
        need.text[o.col] = true;
    }
    let text_cols = patterns::text_columns(&cols, p);
    for &c in &text_cols {
        need.text[c] = true;
    }
    let mut fd_state: Vec<deps::FullState> =
        fds.iter().map(|_| deps::FullState::default()).collect();
    let mut scorer = forest.as_ref().map(|f| iforest::Scorer::new(f, p.rows));
    let mut collectors: HashMap<usize, patterns::Collector> = text_cols
        .iter()
        .map(|&c| (c, patterns::Collector::default()))
        .collect();
    scan(
        source,
        opts,
        &p.source,
        &p.markers,
        &need,
        progress,
        "discovering",
        |b| {
            for r in identities.iter_mut().chain(orders.iter_mut()) {
                r.apply(b);
            }
            for (d, st) in fds.iter().zip(fd_state.iter_mut()) {
                st.push(&b.hash[d.lhs], &b.hash[d.rhs]);
            }
            for s in spike_list.iter_mut() {
                s.apply(b);
            }
            for m in separations.iter_mut() {
                m.apply(b);
            }
            if let (Some(sc), Some(fr)) = (scorer.as_mut(), forest.as_ref()) {
                sc.push(fr, b);
            }
            for o in outside_list.iter_mut() {
                o.apply(b, p);
            }
            for m in row_models.iter_mut() {
                m.apply(b, &label_text);
            }
            for (c, col) in collectors.iter_mut() {
                col.push(&b.text[*c]);
            }
        },
    )?;

    // 3. Rows that break a dependency (only when some do).
    for (d, st) in fds.iter_mut().zip(fd_state.iter_mut()) {
        d.finish_counts(st);
    }
    if fds.iter().any(|d| d.violations > 0) {
        let mut need = Need::new(n_cols);
        for d in fds.iter().filter(|d| d.violations > 0) {
            need.hash[d.lhs] = true;
            need.hash[d.rhs] = true;
        }
        scan(
            source,
            opts,
            &p.source,
            &p.markers,
            &need,
            progress,
            "discovering",
            |b| {
                for (d, st) in fds.iter_mut().zip(fd_state.iter()) {
                    if d.violations > 0 {
                        d.collect_rows(st, &b.hash[d.lhs], &b.hash[d.rhs], b.row0);
                    }
                }
            },
        )?;
    }

    // 4. Assemble.
    let mut findings = Vec::new();
    let mut rels = Vec::new();
    for r in identities.iter().chain(orders.iter()) {
        let rel = r.relationship(&cols);
        findings.push(identity::finding(&rel));
        rels.push(rel);
    }
    for rel in deps::relationships(&fds, &cols) {
        findings.push(deps::finding(&rel));
        rels.push(rel);
    }
    for rel in assoc_rel {
        let mut rel = rel;
        rel.approximate = approximate;
        if let Some(f) = assoc::finding(&rel) {
            findings.push(f);
        }
        rels.push(rel);
    }
    let anomalies = match (forest, scorer) {
        (Some(fr), Some(sc)) => {
            let rep = sc.finish(&fr, &cols, p);
            if let Some(f) = iforest::finding(&rep) {
                findings.push(f);
            }
            Some(rep)
        }
        _ => None,
    };
    for s in &spike_list {
        if let Some(f) = s.finding(&cols) {
            findings.push(f);
        }
    }
    for m in &separations {
        findings.push(m.finding());
    }
    for o in outside_list.iter_mut() {
        o.finish();
        findings.extend(o.finding());
    }
    outside_list.retain(|o| o.outside > 0);
    let mut models: Vec<predict::ColumnModel> = row_models.drain(..).map(|m| m.finish()).collect();
    // Gaps that follow a value of another column exactly are missing by
    // design (the value does not apply to those rows): the missingness test
    // found the rule in the data, so nothing is estimated for them. Gaps
    // that follow another column's gaps are records that were not
    // collected; their values exist, so they are still estimated.
    for m in models.iter_mut() {
        let prefix = format!("'{}' is missing exactly when", m.column);
        if let Some(r) = rels.iter().find(|r| {
            r.kind == RelationKind::MissingDependsOn
                && r.statement.starts_with(&prefix)
                && !r.statement.contains("(missing)")
        }) {
            m.gaps_by_design = Some(r.statement.clone());
            m.suggestions.clear();
        }
    }
    for m in &models {
        findings.extend(predict::finding(m));
    }
    if let Some(f) = groups::finding(&grp) {
        findings.push(f);
    }
    let label_variants = variants::search(&cols, p, sample);
    findings.extend(variants::findings(&label_variants, approximate));
    let mut pats = Vec::new();
    for c in text_cols {
        if let Some(col) = collectors.remove(&c) {
            let cp = col.induce(&cols[c].name);
            if let Some(f) = patterns::finding(&cp) {
                findings.push(f);
            }
            pats.push(cp);
        }
    }

    let behaviour = cols
        .iter()
        .map(|c| {
            let cp = &p.columns[c.idx];
            let present = cp.present.max(1) as f64;
            ColumnBehaviour {
                column: c.name.clone(),
                quantitative_share: (cp.kinds.numeric() + cp.kinds.date + cp.kinds.boolean) as f64
                    / present,
                dated: c.dated,
                uniqueness: cp.distinct as f64 / present,
                grouping: c.grouping,
                index_like: c.index_like,
                resolution: c.quant.then_some(c.res),
            }
        })
        .collect();

    Ok((
        Discovery {
            behaviour,
            relationships: rels,
            anomalies,
            groups: grp,
            patterns: pats,
            spikes: spike_list,
            separations,
            outside: outside_list,
            models,
            variants: label_variants,
            sample_rows: sample.rows.len(),
            rows: p.rows,
        },
        findings,
    ))
}
