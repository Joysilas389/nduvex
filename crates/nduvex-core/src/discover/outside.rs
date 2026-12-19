//! Values outside a column's own form: in a column whose values are
//! numbers or dates, the few cells that are neither. Nothing is assumed
//! about what they mean ("<20" may be a value below a detection limit,
//! "pending" a status, "NA" a missing marker used in this column only);
//! their written forms are induced, counted and listed, and the rows kept.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use super::patterns::{self, Pattern};
use super::{Batch, Col};
use crate::findings::{Category, Finding, Status, Support};
use crate::profile::token::{self, Token};
use crate::profile::DatasetProfile;

const ROW_CAP: usize = 1_000;
const TOKEN_CAP: usize = 200;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OutsideValues {
    pub column: String,
    #[serde(skip)]
    pub col: usize,
    /// Cells that follow the column's form (numbers or dates).
    pub in_form: u64,
    /// Cells that do not.
    pub outside: u64,
    /// Distinct outside tokens and their counts, most common first.
    pub tokens: Vec<(String, u64)>,
    /// Written forms of the outside tokens.
    pub patterns: Vec<Pattern>,
    pub rows: Vec<u64>,
    #[serde(skip)]
    counts: HashMap<String, u64>,
}

pub(crate) fn candidates(cols: &[Col], p: &DatasetProfile) -> Vec<OutsideValues> {
    cols.iter()
        .filter(|c| c.quant && p.columns[c.idx].kinds.text > 0)
        .map(|c| {
            let k = &p.columns[c.idx].kinds;
            OutsideValues {
                column: c.name.clone(),
                col: c.idx,
                in_form: k.numeric() + k.date + k.boolean,
                outside: 0,
                tokens: Vec::new(),
                patterns: Vec::new(),
                rows: Vec::new(),
                counts: HashMap::new(),
            }
        })
        .collect()
}

impl OutsideValues {
    pub(crate) fn apply(&mut self, b: &Batch, p: &DatasetProfile) {
        for (i, v) in b.text[self.col].iter().enumerate() {
            let Some(v) = v else { continue };
            let t = v.trim();
            if p.markers.is_missing(t) || !matches!(token::classify(t), Token::Text) {
                continue;
            }
            self.outside += 1;
            if self.rows.len() < ROW_CAP {
                self.rows.push(b.row0 + i as u64);
            }
            if let Some(k) = self.counts.get_mut(t) {
                *k += 1;
            } else if self.counts.len() < TOKEN_CAP {
                self.counts.insert(t.to_string(), 1);
            }
        }
    }

    pub(crate) fn finish(&mut self) {
        let mut c = patterns::Collector::default();
        for (t, k) in &self.counts {
            c.add(t, *k);
        }
        self.patterns = c.induce(&self.column).patterns;
        let mut t: Vec<(String, u64)> = self.counts.drain().collect();
        t.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
        t.truncate(20);
        self.tokens = t;
    }

    pub(crate) fn finding(&self) -> Option<Finding> {
        if self.outside == 0 {
            return None;
        }
        let name = &self.column;
        let list: Vec<String> = self
            .tokens
            .iter()
            .take(5)
            .map(|(t, k)| format!("'{t}' ×{k}"))
            .collect();
        Some(
            Finding::new("structure.outside_values", super::VERSION, name, Category::Structure, Status::Suspicious,
                format!("{} cells in '{name}' are not numbers or dates like the rest of the column: {}", self.outside, list.join(", ")))
                .vars([name.as_str()])
                .rows(self.rows.iter().copied(), self.outside)
                .param("form", "the column's own values: numbers or dates on at least 95% of present cells")
                .evidence("cells in the column's form", self.in_form)
                .evidence("cells outside it", self.outside)
                .evidence("outside values and counts", &self.tokens)
                .evidence("written forms", self.patterns.iter().map(|p| (p.pattern.clone(), p.count)).collect::<Vec<_>>())
                .support(Support::Strong, "Counted on every row.")
                .alt("A marker for 'not recorded' used only in this column.")
                .alt("A value beyond what the instrument reports (e.g. below a detection limit) written as text.")
                .alt("A status or comment typed into a measurement field.")
                .next("Decide what these values mean before analysis: they are left out of every numeric summary, but kept unchanged."),
        )
    }
}
