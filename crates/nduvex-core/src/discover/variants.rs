//! Label variants recognised by behaviour.
//!
//! The profile already catches labels that differ only in case, spacing or
//! punctuation. This method looks for the rest: an abbreviation ('M' for
//! 'Male') or a misspelling ('Femal' for 'Female'). Spelling alone is weak
//! evidence, because real categories can look alike, so a pair is reported
//! only when the rarer label also *behaves* like the common one: in the rows
//! that carry it, the other columns look the same as in the rows that carry
//! the common label, and more so than for any other label of the column.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use super::{Col, VERSION};
use crate::findings::{Category, Finding, Status, Support};
use crate::profile::sample::{text_hash, RowSampler};
use crate::profile::DatasetProfile;

/// Rows a label needs in the sample before its behaviour is judged.
const MIN_ROWS: usize = 3;
/// A variant is at most this share as common as the label it imitates.
const MAX_SHARE: f64 = 0.25;
/// Similarity of behaviour (0 to 1) a variant needs with its label.
const MIN_SIM: f64 = 0.85;
/// And this much more than with the next most similar label.
const MARGIN: f64 = 0.05;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Variant {
    pub column: String,
    pub variant: String,
    pub label: String,
    pub variant_count: u64,
    pub label_count: u64,
    /// "abbreviation" or "spelling".
    pub kind: String,
    /// Behavioural similarity with the label, 0 to 1.
    pub similarity: f64,
    /// Highest similarity with any other label of the column, when there is one.
    pub next_best: Option<f64>,
    /// Other columns the behaviour was compared on.
    pub compared_on: usize,
}

fn norm(s: &str) -> String {
    s.chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

/// Damerau–Levenshtein distance (optimal string alignment), capped.
fn distance(a: &[char], b: &[char]) -> usize {
    let (n, m) = (a.len(), b.len());
    let mut d = vec![vec![0usize; m + 1]; n + 1];
    for (i, row) in d.iter_mut().enumerate() {
        row[0] = i;
    }
    for j in 0..=m {
        d[0][j] = j;
    }
    for i in 1..=n {
        for j in 1..=m {
            let cost = usize::from(a[i - 1] != b[j - 1]);
            let mut v = (d[i - 1][j] + 1)
                .min(d[i][j - 1] + 1)
                .min(d[i - 1][j - 1] + cost);
            if i > 1 && j > 1 && a[i - 1] == b[j - 2] && a[i - 2] == b[j - 1] {
                v = v.min(d[i - 2][j - 2] + 1);
            }
            d[i][j] = v;
        }
    }
    d[n][m]
}

/// How the rarer label `v` might be written for `l`, if it might.
fn spelling(v: &str, l: &str, labels: &[String]) -> Option<&'static str> {
    if v.is_empty() || l.is_empty() || v == l {
        return None;
    }
    // Codes that differ only in digits (type1/type2, HbA1/HbA2) are different things.
    let letters = |s: &str| {
        s.chars()
            .filter(|c| !c.is_ascii_digit())
            .collect::<String>()
    };
    if v.chars().any(|c| c.is_ascii_digit()) && letters(v) == letters(l) {
        return None;
    }
    if v.len() <= 3 && l.len() > v.len() && l.starts_with(v) {
        // The abbreviation must point to one label only.
        let n = labels
            .iter()
            .filter(|x| x.len() > v.len() && x.starts_with(v))
            .count();
        return (n == 1).then_some("abbreviation");
    }
    let (a, b): (Vec<char>, Vec<char>) = (v.chars().collect(), l.chars().collect());
    let shortest = a.len().min(b.len());
    let allowed = match shortest {
        0..=4 => 0,
        5..=7 => 1,
        _ => 2,
    };
    (allowed > 0 && distance(&a, &b) <= allowed).then_some("spelling")
}

/// The rows of the sample that carry each label of column `c`.
fn rows_by_label(c: usize, s: &RowSampler, hashes: &HashMap<u64, usize>) -> Vec<Vec<usize>> {
    let mut out = vec![Vec::new(); hashes.values().max().map_or(0, |m| m + 1)];
    for (slot, h) in s.hashes[c].iter().enumerate() {
        if let Some(&k) = hashes.get(h) {
            out[k].push(slot);
        }
    }
    out
}

/// Distance (0 to 1) between two sets of rows, judged on one other column.
fn col_distance(o: &Col, s: &RowSampler, a: &[usize], b: &[usize], sd: f64) -> Option<f64> {
    if o.quant {
        let mean = |r: &[usize]| {
            let v: Vec<f64> = r
                .iter()
                .map(|&i| s.values[o.idx][i])
                .filter(|x| x.is_finite())
                .collect();
            (v.len() >= MIN_ROWS).then(|| v.iter().sum::<f64>() / v.len() as f64)
        };
        let (x, y) = (mean(a)?, mean(b)?);
        Some(((x - y).abs() / sd.max(1e-12) / 2.0).min(1.0))
    } else {
        let dist = |r: &[usize]| {
            let mut m: HashMap<u64, f64> = HashMap::new();
            let mut n = 0.0;
            for &i in r {
                let h = s.hashes[o.idx][i];
                if h != 0 {
                    *m.entry(h).or_default() += 1.0;
                    n += 1.0;
                }
            }
            (n >= MIN_ROWS as f64).then(|| {
                m.values_mut().for_each(|v| *v /= n);
                m
            })
        };
        let (x, y) = (dist(a)?, dist(b)?);
        let mut tv = 0.0;
        for (k, v) in &x {
            tv += (v - y.get(k).copied().unwrap_or(0.0)).abs();
        }
        for (k, v) in &y {
            if !x.contains_key(k) {
                tv += v;
            }
        }
        Some(tv / 2.0)
    }
}

/// Similarity of behaviour, and how many columns it rests on.
fn similarity(
    c: usize,
    cols: &[Col],
    s: &RowSampler,
    sds: &[f64],
    a: &[usize],
    b: &[usize],
) -> Option<(f64, usize)> {
    let mut sum = 0.0;
    let mut n = 0;
    for o in cols
        .iter()
        .filter(|o| o.idx != c && !o.index_like && !o.unique && (o.quant || o.grouping))
    {
        if let Some(d) = col_distance(o, s, a, b, sds[o.idx]) {
            sum += d;
            n += 1;
        }
    }
    (n > 0).then_some((1.0 - sum / n as f64, n))
}

pub(crate) fn search(cols: &[Col], p: &DatasetProfile, s: &RowSampler) -> Vec<Variant> {
    let sds: Vec<f64> = s
        .values
        .iter()
        .map(|v| {
            let x: Vec<f64> = v.iter().copied().filter(|x| x.is_finite()).collect();
            if x.len() < 2 {
                return 0.0;
            }
            let m = x.iter().sum::<f64>() / x.len() as f64;
            (x.iter().map(|v| (v - m).powi(2)).sum::<f64>() / (x.len() - 1) as f64).sqrt()
        })
        .collect();
    let mut out = Vec::new();
    for c in cols.iter().filter(|c| c.grouping && !c.quant) {
        let labels = &p.columns[c.idx].label_counts;
        if labels.len() < 2 || labels.len() > 50 {
            continue;
        }
        let normed: Vec<String> = labels.iter().map(|(l, _)| norm(l)).collect();
        let hashes: HashMap<u64, usize> = labels
            .iter()
            .enumerate()
            .map(|(k, (l, _))| (text_hash(l.trim(), &p.markers), k))
            .collect();
        let rows = rows_by_label(c.idx, s, &hashes);
        let rows_of = |k: usize| rows.get(k).map(|r| r.as_slice()).unwrap_or(&[]);
        for (v, (vl, vn)) in labels.iter().enumerate() {
            if rows_of(v).len() < MIN_ROWS {
                continue;
            }
            // The best-matching more common label by spelling, if any.
            let mut best: Option<(usize, &'static str)> = None;
            for (l, (_, ln)) in labels.iter().enumerate() {
                if l == v || normed[l] == normed[v] || (*vn as f64) > MAX_SHARE * *ln as f64 {
                    continue;
                }
                if let Some(kind) = spelling(&normed[v], &normed[l], &normed) {
                    if best.is_none_or(|(b, _)| labels[l].1 > labels[b].1) {
                        best = Some((l, kind));
                    }
                }
            }
            let Some((l, kind)) = best else { continue };
            if rows_of(l).len() < MIN_ROWS {
                continue;
            }
            let Some((sim, n)) = similarity(c.idx, cols, s, &sds, rows_of(v), rows_of(l)) else {
                continue;
            };
            let next = labels
                .iter()
                .enumerate()
                .filter(|&(k, _)| {
                    k != v && k != l && normed[k] != normed[v] && rows_of(k).len() >= MIN_ROWS
                })
                .filter_map(|(k, _)| {
                    similarity(c.idx, cols, s, &sds, rows_of(v), rows_of(k)).map(|x| x.0)
                })
                .fold(None, |m: Option<f64>, x| Some(m.map_or(x, |m| m.max(x))));
            if sim >= MIN_SIM && next.is_none_or(|nb| sim >= nb + MARGIN) {
                out.push(Variant {
                    column: c.name.clone(),
                    variant: vl.clone(),
                    label: labels[l].0.clone(),
                    variant_count: *vn,
                    label_count: labels[l].1,
                    kind: kind.into(),
                    similarity: sim,
                    next_best: next,
                    compared_on: n,
                });
            }
        }
    }
    out
}

/// One finding per column.
pub(crate) fn findings(vs: &[Variant], approximate: bool) -> Vec<Finding> {
    let mut by: Vec<(&str, Vec<&Variant>)> = Vec::new();
    for v in vs {
        match by.iter_mut().find(|(c, _)| *c == v.column) {
            Some((_, l)) => l.push(v),
            None => by.push((&v.column, vec![v])),
        }
    }
    by.into_iter()
        .map(|(col, l)| {
            let pairs: Vec<String> = l.iter().map(|v| format!("'{}' for '{}'", v.variant, v.label)).collect();
            let rows: u64 = l.iter().map(|v| v.variant_count).sum();
            let groups: Vec<Vec<(String, u64)>> =
                l.iter().map(|v| vec![(v.label.clone(), v.label_count), (v.variant.clone(), v.variant_count)]).collect();
            let strong = l.iter().all(|v| v.similarity >= 0.92 && v.compared_on >= 2);
            Finding::new("harmonize.label_behaviour", VERSION, col, Category::TypeConsistency, Status::Suspicious,
                format!("'{col}' may write the same category two ways: {}", pairs.join(", ")))
                .vars([col])
                .rows(std::iter::empty(), rows)
                .approximate(approximate)
                .param("spelling", "abbreviation that matches one label only, or 1–2 letter edits for labels of 5 or more letters")
                .param("behaviour", "mean distance over other columns: total variation for labels, standardised mean difference for numbers")
                .param("min_similarity", MIN_SIM)
                .param("margin_over_next_label", MARGIN)
                .evidence("variant groups", &groups)
                .evidence("pairs", l)
                .support(if strong { Support::Moderate } else { Support::Weak },
                    "The rarer label looks like the common one and the rows that carry it look like the common label's rows in the other columns.")
                .alt("They are distinct categories that happen to look alike and to occur in similar records (for example, related diagnoses).")
                .limit("Behaviour is compared on the row sample; a rare label has few rows, so its similarity is uncertain.")
                .next("Check a few source records for the rarer label; merge only if they mean the same, and record the mapping.")
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn spelling_rules() {
        let labels: Vec<String> = [
            "male", "female", "m", "femal", "hbss", "hbsc", "type1", "type2",
        ]
        .iter()
        .map(|s| s.to_string())
        .collect();
        assert_eq!(spelling("m", "male", &labels), Some("abbreviation"));
        assert_eq!(spelling("femal", "female", &labels), Some("spelling"));
        assert_eq!(spelling("hbsc", "hbss", &labels), None); // short codes are not typos
        assert_eq!(spelling("type1", "type2", &labels), None); // digits differ
        assert_eq!(spelling("male", "female", &labels), None);
        assert_eq!(
            distance(
                &"mael".chars().collect::<Vec<_>>(),
                &"male".chars().collect::<Vec<_>>()
            ),
            1
        );
    }
}
