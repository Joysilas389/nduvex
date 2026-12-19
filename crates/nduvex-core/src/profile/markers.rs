//! Missing-value markers learned from the dataset, not from a list.
//!
//! An empty cell is the only thing treated as missing before looking at the
//! data. Any other token becomes a marker only when the data shows it is
//! one: it appears in at least two columns whose values otherwise follow a
//! numeric or date grammar, and in each of them it does not follow that
//! grammar. A token that breaks the grammar of only one column (such as
//! "<20" in a glucose column) is not assumed to mean "missing": it is
//! reported by discovery as a value outside the column's form, for a person
//! to judge.
//!
//! Learning reads a prefix of the source (the first `PREFIX_ROWS` rows), so
//! it adds one short pass before profiling.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::Arc;

use serde::{Deserialize, Serialize};

use super::token::{self, Token};
use crate::error::Result;
use crate::ingest::{self, IngestOptions, Source};

/// Rows read to learn markers.
pub const PREFIX_ROWS: u64 = 50_000;
/// Columns a token must break the grammar of to be learned as a marker.
pub const MIN_COLUMNS: usize = 2;
const TOKEN_CAP: usize = 2_000;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LearnedMarker {
    pub token: String,
    /// Columns where the token stands outside an otherwise numeric or date
    /// grammar, with the number of cells in the rows read.
    pub columns: BTreeMap<String, u64>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Markers {
    pub learned: Vec<LearnedMarker>,
    pub rows_read: u64,
    #[serde(skip)]
    set: Arc<HashSet<String>>,
}

impl PartialEq for Markers {
    fn eq(&self, o: &Self) -> bool {
        self.learned == o.learned && self.rows_read == o.rows_read
    }
}

impl Markers {
    /// Only empty cells count as missing.
    pub fn none() -> Self {
        Self::default()
    }

    pub fn from_learned(learned: Vec<LearnedMarker>, rows_read: u64) -> Self {
        let set = learned.iter().map(|m| m.token.clone()).collect();
        Self {
            learned,
            rows_read,
            set: Arc::new(set),
        }
    }

    #[inline]
    pub fn is_missing(&self, t: &str) -> bool {
        t.is_empty() || (!self.set.is_empty() && self.set.contains(t))
    }

    /// Human-readable description for a finding's parameters.
    pub fn describe(&self) -> String {
        if self.learned.is_empty() {
            "empty cells only (no other token behaved like a missing-value marker in this data)"
                .into()
        } else {
            let t: Vec<String> = self
                .learned
                .iter()
                .map(|m| format!("'{}'", m.token))
                .collect();
            format!("empty cells, and {} learned from this data", t.join(", "))
        }
    }
}

#[derive(Default)]
struct ColTally {
    total: u64,
    fitted: u64,
    outside: HashMap<String, u64>,
}

/// Learn markers from the first rows of the source.
pub fn learn(source: &Source, opts: &IngestOptions, quant_share: f64) -> Result<Markers> {
    let ing = ingest::peek(source, opts)?;
    let names: Vec<String> = ing
        .schema
        .fields()
        .iter()
        .map(|f| f.name().clone())
        .collect();
    let mut tally: Vec<ColTally> = (0..names.len()).map(|_| ColTally::default()).collect();
    let mut rows = 0u64;
    for batch in ing.batches {
        let batch = batch?;
        let take = (PREFIX_ROWS - rows).min(batch.num_rows() as u64) as usize;
        for (c, arr) in batch.columns().iter().enumerate() {
            let t = &mut tally[c];
            for i in 0..take {
                let Some(v) = super::sample::cell_text(arr, i) else {
                    continue;
                };
                let v = v.trim();
                if v.is_empty() {
                    continue;
                }
                t.total += 1;
                if matches!(token::classify(v), Token::Text) {
                    if let Some(k) = t.outside.get_mut(v) {
                        *k += 1;
                    } else if t.outside.len() < TOKEN_CAP {
                        t.outside.insert(v.to_string(), 1);
                    }
                } else {
                    t.fitted += 1;
                }
            }
        }
        rows += take as u64;
        if rows >= PREFIX_ROWS {
            break;
        }
    }
    let mut by_token: HashMap<String, BTreeMap<String, u64>> = HashMap::new();
    for (c, t) in tally.iter().enumerate() {
        if t.total == 0 || (t.fitted as f64) < quant_share * t.total as f64 {
            continue;
        }
        for (tok, k) in &t.outside {
            by_token
                .entry(tok.clone())
                .or_default()
                .insert(names[c].clone(), *k);
        }
    }
    let mut learned: Vec<LearnedMarker> = by_token
        .into_iter()
        .filter(|(_, cols)| cols.len() >= MIN_COLUMNS)
        .map(|(token, columns)| LearnedMarker { token, columns })
        .collect();
    learned.sort_by(|a, b| {
        b.columns
            .len()
            .cmp(&a.columns.len())
            .then(a.token.cmp(&b.token))
    });
    Ok(Markers::from_learned(learned, rows))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn learns_only_tokens_recurring_across_columns() {
        let csv = "a,b,c,d\n1,2,x,<20\nNA,3,y,5\n2,NA,z,6\n3,4,NA,7\n4,5,w,8\n";
        let src = Source::bytes("t.csv", csv.as_bytes().to_vec());
        let m = learn(&src, &IngestOptions::default(), 0.7).unwrap();
        assert!(m.is_missing("NA"));
        assert!(m.is_missing(""));
        assert!(!m.is_missing("<20"));
        assert!(!m.is_missing("x"));
        assert_eq!(m.learned[0].columns.len(), 2);
    }
}
