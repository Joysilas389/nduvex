//! Functional dependencies: "each value of A goes with one value of B".
//!
//! Measured with the g3 error (the share of rows that would have to be
//! removed for A → B to hold exactly) and compared with g3 when B's rows are
//! paired with A at random. Kept when most rows agree with it and the number
//! of agreeing rows is beyond chance (binomial test, Bonferroni-corrected
//! over every pair of columns tried).
//! Exact counts and the rows that break a dependency come from full passes.

use std::collections::HashMap;

use super::{shifted, stats, Col, RelationKind, Relationship, ALPHA};
use crate::findings::{Category, Evidence, Finding, Status, Support};
use crate::profile::sample::RowSampler;

/// Most columns considered (pairs grow with the square).
pub const MAX_COLS: usize = 40;
const GROUP_CAP: usize = 500_000;
const ROW_CAP: usize = 1_000;

#[derive(Debug, Clone)]
pub(crate) struct Fd {
    pub lhs: usize,
    pub rhs: usize,
    pub g3: f64,
    pub null_g3: f64,
    pub sample_n: usize,
    pub checked: u64,
    pub violations: u64,
    pub violating_groups: u64,
    pub groups: u64,
    pub approximate: bool,
    pub rows: Vec<u64>,
    /// a-hash -> majority b-hash (built after the counting pass)
    majority: HashMap<u64, u64>,
}

#[derive(Default)]
pub(crate) struct FullState {
    counts: HashMap<u64, Vec<(u64, u64)>>,
    overflow: bool,
}

impl FullState {
    pub fn push(&mut self, a: &[u64], b: &[u64]) {
        for (&x, &y) in a.iter().zip(b) {
            if x == 0 || y == 0 {
                continue;
            }
            if !self.counts.contains_key(&x) && self.counts.len() >= GROUP_CAP {
                self.overflow = true;
                continue;
            }
            let e = self.counts.entry(x).or_default();
            match e.iter_mut().find(|(v, _)| *v == y) {
                Some(slot) => slot.1 += 1,
                None => {
                    if e.len() < 64 {
                        e.push((y, 1))
                    }
                }
            }
        }
    }
}

fn dense(h: &[u64]) -> (Vec<u32>, usize) {
    let mut m: HashMap<u64, u32> = HashMap::new();
    let ids = h
        .iter()
        .map(|&x| {
            if x == 0 {
                u32::MAX
            } else {
                let k = m.len() as u32;
                *m.entry(x).or_insert(k)
            }
        })
        .collect();
    (ids, m.len())
}

/// g3 of a → b over rows where both are present.
fn g3(a: &[u32], b: &[u32], null: bool) -> (f64, usize) {
    let n = a.len();
    let mut pairs: Vec<(u32, u32)> = (0..n)
        .filter_map(|i| {
            let j = if null { shifted(i, n) } else { i };
            (a[i] != u32::MAX && b[j] != u32::MAX).then_some((a[i], b[j]))
        })
        .collect();
    let m = pairs.len();
    if m == 0 {
        return (0.0, 0);
    }
    pairs.sort_unstable();
    let mut keep = 0usize;
    let mut i = 0;
    while i < m {
        let mut j = i;
        let mut best = 0;
        while j < m && pairs[j].0 == pairs[i].0 {
            let mut k = j;
            while k < m && pairs[k] == pairs[j] {
                k += 1;
            }
            best = best.max(k - j);
            j = k;
        }
        keep += best;
        i = j;
    }
    ((m - keep) as f64 / m as f64, m)
}

pub(crate) fn search(cols: &[Col], s: &RowSampler) -> Vec<Fd> {
    let cand: Vec<usize> = cols
        .iter()
        .filter(|c| !c.unique)
        .map(|c| c.idx)
        .take(MAX_COLS)
        .collect();
    let enc: Vec<(usize, Vec<u32>, usize)> = cand
        .iter()
        .map(|&c| {
            let (ids, k) = dense(&s.hashes[c]);
            (c, ids, k)
        })
        .collect();
    let mut out = Vec::new();
    let pairs = (enc.len() * enc.len().saturating_sub(1)).max(1);
    let level = ALPHA / pairs as f64;
    for (a, ia, ka) in &enc {
        let present = ia.iter().filter(|x| **x != u32::MAX).count();
        // A value of A that never repeats determines anything trivially.
        if *ka < 2 || present <= *ka {
            continue;
        }
        for (b, ib, kb) in &enc {
            if a == b || *kb < 2 {
                continue;
            }
            let (e, n) = g3(ia, ib, false);
            if n < 10 || e >= 0.5 {
                continue;
            }
            let (en, _) = g3(ia, ib, true);
            // "A determines B" must remove most of the disagreement that
            // random pairing leaves (the same majority rule as identities);
            // otherwise it is an association, reported elsewhere as a shift.
            if e * 2.0 >= en {
                continue;
            }
            let k = ((1.0 - e) * n as f64).round() as u64;
            let p0 = (1.0 - en).min(1.0 - 1.0 / n as f64);
            if stats::binom_sf(k, n as u64, p0) > level {
                continue;
            }
            out.push(Fd {
                lhs: *a,
                rhs: *b,
                g3: e,
                null_g3: en,
                sample_n: n,
                checked: 0,
                violations: 0,
                violating_groups: 0,
                groups: 0,
                approximate: false,
                rows: Vec::new(),
                majority: HashMap::new(),
            });
        }
    }
    // Strongest first.
    out.sort_by(|x, y| x.g3.total_cmp(&y.g3));
    out.truncate(30);
    out
}

impl Fd {
    pub fn finish_counts(&mut self, st: &FullState) {
        self.approximate = st.overflow;
        self.groups = st.counts.len() as u64;
        for (a, v) in &st.counts {
            let total: u64 = v.iter().map(|x| x.1).sum();
            let (bv, best) = v.iter().max_by_key(|x| x.1).copied().unwrap_or((0, 0));
            self.checked += total;
            if total > best {
                self.violations += total - best;
                self.violating_groups += 1;
                self.majority.insert(*a, bv);
            }
        }
    }

    pub fn collect_rows(&mut self, _st: &FullState, a: &[u64], b: &[u64], row0: u64) {
        for (i, (&x, &y)) in a.iter().zip(b).enumerate() {
            if self.rows.len() >= ROW_CAP {
                return;
            }
            if let Some(&m) = self.majority.get(&x) {
                if y != 0 && y != m {
                    self.rows.push(row0 + i as u64);
                }
            }
        }
    }
}

pub(crate) fn relationships(fds: &[Fd], cols: &[Col]) -> Vec<Relationship> {
    fds.iter()
        .map(|d| {
            let a = &cols[d.lhs].name;
            let b = &cols[d.rhs].name;
            let mutual = fds.iter().any(|o| o.lhs == d.rhs && o.rhs == d.lhs);
            let holds = if d.checked > 0 {
                (d.checked - d.violations) as f64 / d.checked as f64
            } else {
                1.0 - d.g3
            };
            Relationship {
                kind: RelationKind::Determines,
                statement: if mutual {
                    format!("{a} ↔ {b} (one-to-one)")
                } else {
                    format!("{a} → {b}")
                },
                columns: vec![a.clone(), b.clone()],
                holds,
                null_holds: 1.0 - d.null_g3,
                measure: "share of rows consistent with one value of the second column per value of the first".into(),
                checked_rows: d.checked,
                violations: d.violations,
                violation_rows: d.rows.clone(),
                evidence: vec![
                    Evidence::new("groups (distinct values of the first column)", d.groups),
                    Evidence::new("groups with more than one value", d.violating_groups),
                    Evidence::new("g3 error on sample", d.g3),
                    Evidence::new("g3 error with rows paired at random", d.null_g3),
                    Evidence::new("sample rows", d.sample_n),
                ],
                approximate: d.approximate,
            }
        })
        .collect()
}

pub(crate) fn finding(r: &Relationship) -> Finding {
    let a = &r.columns[0];
    let b = &r.columns[1];
    let base = Finding::new(
        "relationship.dependency",
        super::VERSION,
        &r.statement,
        Category::Relationship,
        Status::Observation,
        "",
    )
    .vars(r.columns.clone())
    .param(
        "measure",
        "g3 (Kivinen & Mannila): share of rows to remove for an exact dependency",
    )
    .param("must_hold_on", "most rows (g3 below one half)")
    .param(
        "test",
        "binomial: agreeing rows against the random-pairing rate",
    )
    .param("alpha_family_wise", ALPHA)
    .param(
        "null_model",
        "second column paired with the first by a fixed cyclic shift of rows",
    )
    .approximate(r.approximate)
    .evidence("statement", &r.statement)
    .evidence("rows checked", r.checked_rows);
    let mut f = if r.violations == 0 {
        Finding { title: format!("Discovered: each '{a}' has exactly one '{b}'"), ..base }
            .support(Support::Strong, "Holds on every row where both are present, and fails when rows are paired at random.")
            .next(format!("Treat '{b}' as an attribute of '{a}'; it can be checked or filled from other rows of the same '{a}'."))
    } else {
        Finding {
            title: format!("{} rows break the pattern that each '{a}' has one '{b}'", r.violations),
            status: Status::Suspicious,
            ..base
        }
        .rows(r.violation_rows.iter().copied(), r.violations)
        .support(
            if r.holds >= 0.97 { Support::Strong } else { Support::Moderate },
            format!("{:.1}% of rows agree with the majority '{b}' of their '{a}'; with random pairing only {:.1}% would.", r.holds * 100.0, r.null_holds * 100.0),
        )
        .alt(format!("'{b}' genuinely changes over time for the same '{a}' (e.g. repeated visits)."))
        .alt("Spelling, case or coding variants of the same value.")
        .alt("Two different entities share one identifier.")
        .next("Compare these rows with other rows of the same group in the Data tab.")
    };
    f.evidence.extend(r.evidence.iter().cloned());
    f
}
