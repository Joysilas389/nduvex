//! Value grammars induced from the values themselves.
//!
//! Each value is split into runs: upper-case letters, lower-case letters,
//! digits, and single other characters. Values with the same run structure
//! form a pattern; a run that is identical in every value becomes a literal,
//! the others become a character class with the observed length range.
//! "P00001", "P00417" → `P\d{5}`; "Male", "Female" → `[A-Z][a-z]{3,5}`.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use super::Col;
use crate::findings::{Category, Finding, Status, Support};
use crate::profile::DatasetProfile;

const DISTINCT_CAP: usize = 5_000;
const MAX_COLS: usize = 200;
const MAX_PATTERNS: usize = 8;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Pattern {
    pub pattern: String,
    /// Share of non-empty values that follow it.
    pub coverage: f64,
    pub count: u64,
    pub examples: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ColumnPatterns {
    pub column: String,
    pub values: u64,
    pub distinct_seen: usize,
    /// Distinct values beyond the cap were counted but not analysed.
    pub truncated: bool,
    pub patterns: Vec<Pattern>,
}

#[derive(Default)]
pub(crate) struct Collector {
    counts: HashMap<String, u64>,
    total: u64,
    overflow: u64,
}

impl Collector {
    pub fn push(&mut self, v: &[Option<String>]) {
        for t in v.iter().flatten() {
            let t = t.trim();
            if t.is_empty() {
                continue;
            }
            self.total += 1;
            if let Some(c) = self.counts.get_mut(t) {
                *c += 1;
            } else if self.counts.len() < DISTINCT_CAP {
                self.counts.insert(t.to_string(), 1);
            } else {
                self.overflow += 1;
            }
        }
    }

    /// Add a value seen `k` times.
    pub fn add(&mut self, t: &str, k: u64) {
        self.total += k;
        *self.counts.entry(t.to_string()).or_default() += k;
    }

    pub fn induce(self, name: &str) -> ColumnPatterns {
        let mut groups: HashMap<Vec<Class>, Vec<(Vec<String>, u64, String)>> = HashMap::new();
        for (v, k) in &self.counts {
            let runs = split(v);
            let sig: Vec<Class> = runs.iter().map(|r| r.0).collect();
            groups.entry(sig).or_default().push((
                runs.into_iter().map(|r| r.1).collect(),
                *k,
                v.clone(),
            ));
        }
        let analysed: u64 = self.counts.values().sum();
        let mut pats: Vec<Pattern> = groups
            .into_iter()
            .map(|(sig, vals)| {
                let count: u64 = vals.iter().map(|v| v.1).sum();
                let mut p = String::new();
                for (i, cl) in sig.iter().enumerate() {
                    let first = &vals[0].0[i];
                    if vals.iter().all(|v| &v.0[i] == first) {
                        p.push_str(&escape(first));
                    } else {
                        let lens: Vec<usize> =
                            vals.iter().map(|v| v.0[i].chars().count()).collect();
                        let (lo, hi) = (*lens.iter().min().unwrap(), *lens.iter().max().unwrap());
                        p.push_str(cl.regex());
                        p.push_str(&if lo == hi {
                            if lo == 1 {
                                String::new()
                            } else {
                                format!("{{{lo}}}")
                            }
                        } else {
                            format!("{{{lo},{hi}}}")
                        });
                    }
                }
                let mut ex: Vec<&(Vec<String>, u64, String)> = vals.iter().collect();
                // Most common first; equal counts in text order, so runs repeat exactly.
                ex.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.2.cmp(&b.2)));
                Pattern {
                    pattern: p,
                    coverage: count as f64 / analysed.max(1) as f64,
                    count,
                    examples: ex.iter().take(3).map(|e| e.2.clone()).collect(),
                }
            })
            .collect();
        pats.sort_by(|a, b| {
            b.count
                .cmp(&a.count)
                .then_with(|| a.pattern.cmp(&b.pattern))
        });
        pats.truncate(MAX_PATTERNS);
        ColumnPatterns {
            column: name.to_string(),
            values: self.total,
            distinct_seen: self.counts.len(),
            truncated: self.overflow > 0,
            patterns: pats,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
enum Class {
    Upper,
    Lower,
    Digit,
    Other(char),
}

impl Class {
    fn of(c: char) -> Class {
        if c.is_ascii_digit() {
            Class::Digit
        } else if c.is_uppercase() {
            Class::Upper
        } else if c.is_lowercase() {
            Class::Lower
        } else {
            Class::Other(c)
        }
    }
    fn regex(self) -> &'static str {
        match self {
            Class::Upper => "[A-Z]",
            Class::Lower => "[a-z]",
            Class::Digit => "\\d",
            Class::Other(_) => ".",
        }
    }
}

fn split(v: &str) -> Vec<(Class, String)> {
    let mut out: Vec<(Class, String)> = Vec::new();
    for ch in v.chars() {
        let c = Class::of(ch);
        match out.last_mut() {
            Some((k, s)) if *k == c && !matches!(c, Class::Other(_)) => s.push(ch),
            _ => out.push((c, ch.to_string())),
        }
    }
    out
}

fn escape(s: &str) -> String {
    s.chars()
        .map(|c| {
            if "\\.^$|?*+()[]{}".contains(c) {
                format!("\\{c}")
            } else {
                c.to_string()
            }
        })
        .collect()
}

pub(crate) fn text_columns(cols: &[Col], p: &DatasetProfile) -> Vec<usize> {
    cols.iter()
        .filter(|c| !c.quant && p.columns[c.idx].present > 0)
        .map(|c| c.idx)
        .take(MAX_COLS)
        .collect()
}

pub(crate) fn finding(cp: &ColumnPatterns) -> Option<Finding> {
    if cp.patterns.len() < 2 {
        return None;
    }
    let list: Vec<(String, f64)> = cp
        .patterns
        .iter()
        .map(|p| (p.pattern.clone(), p.coverage))
        .collect();
    Some(
        Finding::new("structure.value_patterns", super::VERSION, &cp.column, Category::Structure, Status::Observation,
            format!("Values of '{}' follow {} different written forms", cp.column, cp.patterns.len()))
            .vars([cp.column.as_str()])
            .approximate(cp.truncated)
            .param("induction", "runs of upper-case, lower-case, digits and single symbols; constant runs kept as literals")
            .evidence("patterns and their share of values", list)
            .evidence("examples of the least common form", cp.patterns.last().map(|p| p.examples.clone()).unwrap_or_default())
            .support(Support::Strong, "Counted directly from every value.")
            .alt("Several sources or entry conventions were combined.")
            .alt("The forms are genuinely different kinds of value.")
            .next("Decide whether the forms mean the same thing before grouping or matching on this column."),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn induces_literals_and_classes() {
        let mut c = Collector::default();
        c.push(&[
            Some("P00001".into()),
            Some("P00417".into()),
            Some("P12345".into()),
        ]);
        let p = c.induce("id");
        assert_eq!(p.patterns[0].pattern, "P\\d{5}");
        let mut c = Collector::default();
        c.push(&[
            Some("Male".into()),
            Some("Female".into()),
            Some("male".into()),
        ]);
        let p = c.induce("sex");
        assert_eq!(p.patterns[0].pattern, "[A-Z][a-z]{3,5}");
        assert_eq!(p.patterns[1].pattern, "male");
    }
}
