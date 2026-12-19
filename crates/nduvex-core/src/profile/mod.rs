//! Engine 1: dataset intelligence and profiling.
//!
//! One streaming pass over the record batches computes, for every column at
//! once: missingness (by marker), value-kind parsing, moments, quantiles,
//! distinct counts, shapes, date layouts and a per-cell hash used for exact
//! duplicate-row detection. Columns are processed in parallel within each
//! batch when the `parallel` feature is on. Memory is bounded per column
//! (capped maps, fixed-size reservoir) plus one bit per cell for the
//! missingness map and 8 bytes per row for the duplicate index.

pub mod checks;
pub mod column;
pub mod hll;
pub mod numeric;
pub mod token;

use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use crate::error::Result;
use crate::findings::Finding;
use crate::ingest::{self, IngestOptions, Source, SourceInfo};
use column::{ColumnAccumulator, ColumnProfile, RowBits};

pub const ENGINE: &str = "nduvex-core";
pub const ENGINE_VERSION: &str = env!("CARGO_PKG_VERSION");

#[derive(Debug, Clone, Default)]
pub struct ProfileOptions {
    pub ingest: IngestOptions,
}

/// Exact duplicate rows: every later copy points at the first occurrence.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct DuplicateSummary {
    /// Rows that repeat an earlier row exactly.
    pub duplicate_rows: u64,
    /// Number of distinct row contents that occur more than once.
    pub groups: u64,
    /// (row, first occurrence), capped.
    pub examples: Vec<(u64, u64)>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RunInfo {
    pub engine: String,
    pub engine_version: String,
    pub batches: u64,
    pub elapsed_ms: u128,
    pub parallel: bool,
}

/// The machine-readable dataset profile: Engine 1's output and the shared
/// starting point for every later engine.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DatasetProfile {
    pub source: SourceInfo,
    pub rows: u64,
    pub columns: Vec<ColumnProfile>,
    pub duplicates: DuplicateSummary,
    pub findings: Vec<Finding>,
    pub run: RunInfo,
    /// Per-column missingness bitmaps, aligned with `columns`.
    #[serde(skip)]
    pub missing_maps: Vec<RowBits>,
}

impl DatasetProfile {
    pub fn column(&self, name: &str) -> Option<&ColumnProfile> {
        self.columns.iter().find(|c| c.name == name)
    }
}

#[inline]
fn mix(h: u64, x: u64) -> u64 {
    // Order-sensitive combine (boost::hash_combine on 64 bits).
    h ^ (x
        .wrapping_add(0x9E37_79B9_7F4A_7C15)
        .wrapping_add(h << 12)
        .wrapping_add(h >> 4))
}

/// Profile a source end to end.
pub fn profile(source: &Source, opts: &ProfileOptions) -> Result<DatasetProfile> {
    let start = Clock::start();
    let ing = ingest::open(source, &opts.ingest)?;
    let mut accs: Vec<ColumnAccumulator> = ing
        .schema
        .fields()
        .iter()
        .enumerate()
        .map(|(i, f)| ColumnAccumulator::new(i, f.name().clone(), f.data_type().clone()))
        .collect();
    let mut cell_hashes: Vec<Vec<u64>> = vec![Vec::new(); accs.len()];
    let mut first_seen: HashMap<u64, u64> = HashMap::new();
    let mut dup = DuplicateSummary::default();
    let mut group_seen: HashMap<u64, ()> = HashMap::new();
    let mut rows = 0u64;
    let mut batches = 0u64;

    for batch in ing.batches {
        let batch = batch?;
        let n = batch.num_rows();
        let cols = batch.columns();

        #[cfg(feature = "parallel")]
        {
            use rayon::prelude::*;
            accs.par_iter_mut()
                .zip(cell_hashes.par_iter_mut())
                .zip(cols.par_iter())
                .try_for_each(|((acc, h), col)| acc.push_array(col, rows, h))?;
        }
        #[cfg(not(feature = "parallel"))]
        for ((acc, h), col) in accs.iter_mut().zip(cell_hashes.iter_mut()).zip(cols.iter()) {
            acc.push_array(col, rows, h)?;
        }

        for i in 0..n {
            let mut h = 0xCBF2_9CE4_8422_2325u64;
            for ch in &cell_hashes {
                h = mix(h, ch[i]);
            }
            let row = rows + i as u64;
            match first_seen.get(&h) {
                Some(&first) => {
                    dup.duplicate_rows += 1;
                    if group_seen.insert(h, ()).is_none() {
                        dup.groups += 1;
                    }
                    if dup.examples.len() < column::ROW_CAP {
                        dup.examples.push((row, first));
                    }
                }
                None => {
                    first_seen.insert(h, row);
                }
            }
        }
        rows += n as u64;
        batches += 1;
    }
    drop(first_seen);

    let mut missing_maps = Vec::with_capacity(accs.len());
    let columns: Vec<ColumnProfile> = accs
        .into_iter()
        .map(|mut a| {
            a.missing.grow_to(rows);
            missing_maps.push(std::mem::take(&mut a.missing));
            let mut p = a.finish();
            p.semantic = Some(crate::semantic::assess(&p));
            p
        })
        .collect();

    let mut profile = DatasetProfile {
        source: ing.info,
        rows,
        columns,
        duplicates: dup,
        findings: Vec::new(),
        run: RunInfo {
            engine: ENGINE.into(),
            engine_version: ENGINE_VERSION.into(),
            batches,
            elapsed_ms: 0,
            parallel: cfg!(feature = "parallel"),
        },
        missing_maps,
    };
    profile.findings = checks::run_all(&profile);
    profile.run.elapsed_ms = start.elapsed_ms();
    Ok(profile)
}

/// Wall-clock timer. `std::time::Instant` panics on wasm32-unknown-unknown,
/// so timing is reported as 0 there (the browser measures it instead).
struct Clock(#[cfg(not(target_arch = "wasm32"))] std::time::Instant);

impl Clock {
    fn start() -> Self {
        #[cfg(not(target_arch = "wasm32"))]
        return Clock(std::time::Instant::now());
        #[cfg(target_arch = "wasm32")]
        return Clock();
    }
    fn elapsed_ms(&self) -> u128 {
        #[cfg(not(target_arch = "wasm32"))]
        return self.0.elapsed().as_millis();
        #[cfg(target_arch = "wasm32")]
        return 0;
    }
}
