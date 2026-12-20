//! Chart data for the chart studio. Rust does the counting, quantiles,
//! densities and fits in one pass; the browser only draws the result.
//!
//! The roles follow the data: `x` is the main variable, `y` an optional
//! second one, and `group` an optional label that colours the marks.
//! A label paired with a number becomes the category axis.

use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};

use super::compare::cell;
use super::dist;
use crate::ingest::{self, IngestOptions, Source};
use crate::profile::token::{self, civil_from_days, Token};
use crate::{NduError, Result};

pub const MAX_GROUPS: usize = 8;
pub const MAX_CATEGORIES: usize = 20;
pub const BINS: usize = 30;
pub const GRID: usize = 64;
pub const MAX_POINTS: usize = 3000;
pub const MAX_OUTLIERS: usize = 60;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Var {
    pub name: String,
    /// "number", "label" or "date".
    pub kind: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ChartSpec {
    pub x: Var,
    #[serde(default)]
    pub y: Option<Var>,
    #[serde(default)]
    pub group: Option<String>,
    #[serde(default)]
    pub missing_tokens: Vec<String>,
}

/// Everything a chart of numbers needs about one set of values.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Dist {
    pub n: u64,
    pub mean: f64,
    pub sd: f64,
    pub ci_low: f64,
    pub ci_high: f64,
    pub min: f64,
    pub q1: f64,
    pub median: f64,
    pub q3: f64,
    pub max: f64,
    /// Tukey whiskers: furthest values within 1.5 IQR of the box.
    pub whisker_low: f64,
    pub whisker_high: f64,
    pub outliers: Vec<f64>,
    pub outliers_total: u64,
    /// Counts on the shared `edges`.
    pub hist: Vec<u32>,
    /// Gaussian kernel density on the shared `grid`.
    pub density: Vec<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Panel {
    /// Category on the label axis, when there is one.
    pub category: Option<String>,
    /// Index into `groups`.
    pub group: usize,
    pub dist: Dist,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Fit {
    pub group: Option<usize>,
    pub n: u64,
    pub slope: f64,
    pub intercept: f64,
    pub r: f64,
    pub p: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "shape", rename_all = "snake_case")]
pub enum ChartData {
    /// Numbers, optionally by category and group.
    Numbers {
        value: String,
        category_axis: Option<String>,
        categories: Vec<String>,
        edges: Vec<f64>,
        grid: Vec<f64>,
        panels: Vec<Panel>,
    },
    /// Counts of a label (rows) by group (columns).
    Counts {
        label: String,
        levels: Vec<String>,
        counts: Vec<Vec<u64>>,
    },
    /// Two numbers.
    Scatter {
        x: String,
        y: String,
        points: Vec<(f64, f64, usize)>,
        sampled: bool,
        total: u64,
        fits: Vec<Fit>,
    },
    /// Counts or means over time.
    Series {
        date: String,
        value: Option<String>,
        period: String,
        periods: Vec<String>,
        values: Vec<Vec<f64>>,
        n: Vec<Vec<u64>>,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Chart {
    pub groups: Vec<String>,
    pub group_by: Option<String>,
    pub rows_used: u64,
    pub rows_left_out: u64,
    pub data: ChartData,
}

enum V {
    N(f64),
    L(String),
}

fn parse(kind: &str, t: &str) -> Option<V> {
    match kind {
        "label" => Some(V::L(t.to_string())),
        "date" => match token::classify(t) {
            Token::Date(d, _) => Some(V::N(d as f64)),
            _ => None,
        },
        _ => match token::classify(t) {
            Token::Integer(v) => Some(V::N(v as f64)),
            Token::Float(v) => Some(V::N(v)),
            _ => None,
        },
    }
}

fn quantile(s: &[f64], q: f64) -> f64 {
    if s.is_empty() {
        return f64::NAN;
    }
    let h = (s.len() - 1) as f64 * q;
    let (lo, hi) = (h.floor() as usize, h.ceil() as usize);
    s[lo] + (h - lo as f64) * (s[hi] - s[lo])
}

fn dist_of(v: &mut [f64], edges: &[f64], grid: &[f64]) -> Dist {
    v.sort_by(|a, b| a.total_cmp(b));
    let n = v.len();
    if n == 0 {
        return Dist {
            hist: vec![0; edges.len().saturating_sub(1)],
            density: vec![0.0; grid.len()],
            ..Default::default()
        };
    }
    let mean = v.iter().sum::<f64>() / n as f64;
    let sd = if n > 1 {
        (v.iter().map(|x| (x - mean).powi(2)).sum::<f64>() / (n - 1) as f64).sqrt()
    } else {
        0.0
    };
    let half = if n > 1 {
        dist::t_quantile(0.975, (n - 1) as f64) * sd / (n as f64).sqrt()
    } else {
        0.0
    };
    let (q1, q3) = (quantile(v, 0.25), quantile(v, 0.75));
    let iqr = q3 - q1;
    let (fl, fh) = (q1 - 1.5 * iqr, q3 + 1.5 * iqr);
    let wl = v.iter().copied().find(|x| *x >= fl).unwrap_or(v[0]);
    let wh = v
        .iter()
        .rev()
        .copied()
        .find(|x| *x <= fh)
        .unwrap_or(v[n - 1]);
    let outs: Vec<f64> = v.iter().copied().filter(|x| *x < fl || *x > fh).collect();
    let step = (outs.len() / MAX_OUTLIERS).max(1);
    let bins = edges.len() - 1;
    let mut hist = vec![0u32; bins];
    let (lo, hi) = (edges[0], edges[bins]);
    let w = (hi - lo) / bins as f64;
    for &x in v.iter() {
        if x >= lo && x <= hi && w > 0.0 {
            hist[(((x - lo) / w) as usize).min(bins - 1)] += 1;
        }
    }
    // Silverman's rule; a sample of at most 4,000 values keeps it fast.
    let stride = (n / 4000).max(1);
    let s: Vec<f64> = v.iter().step_by(stride).copied().collect();
    let spread = sd.min(iqr / 1.34).max(sd * 0.1).max(1e-12);
    let bw = 0.9 * spread * (n as f64).powf(-0.2);
    let k = 1.0 / (s.len() as f64 * bw * (2.0 * std::f64::consts::PI).sqrt());
    let density = grid
        .iter()
        .map(|g| {
            s.iter()
                .map(|x| (-0.5 * ((g - x) / bw).powi(2)).exp())
                .sum::<f64>()
                * k
        })
        .collect();
    Dist {
        n: n as u64,
        mean,
        sd,
        ci_low: mean - half,
        ci_high: mean + half,
        min: v[0],
        q1,
        median: quantile(v, 0.5),
        q3,
        max: v[n - 1],
        whisker_low: wl,
        whisker_high: wh,
        outliers_total: outs.len() as u64,
        outliers: outs.into_iter().step_by(step).take(MAX_OUTLIERS).collect(),
        hist,
        density,
    }
}

/// Indexes of values in order of first appearance, capped, most common kept.
fn levels(
    vals: &[String],
    cap: usize,
    what: &str,
    name: &str,
) -> Result<(Vec<String>, HashMap<String, usize>)> {
    let mut counts: HashMap<&str, usize> = HashMap::new();
    for v in vals {
        *counts.entry(v.as_str()).or_default() += 1;
    }
    if counts.len() > cap {
        return Err(NduError::InvalidInput(format!(
            "'{name}' has {} different values; at most {cap} can be {what}",
            counts.len()
        )));
    }
    let mut lv: Vec<(&str, usize)> = counts.into_iter().collect();
    lv.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(b.0)));
    let names: Vec<String> = lv.iter().map(|x| x.0.to_string()).collect();
    let map = names
        .iter()
        .enumerate()
        .map(|(i, s)| (s.clone(), i))
        .collect();
    Ok((names, map))
}

pub fn chart(source: &Source, opts: &IngestOptions, spec: &ChartSpec) -> Result<Chart> {
    let ing = ingest::peek(source, opts)?;
    let names: Vec<String> = ing
        .schema
        .fields()
        .iter()
        .map(|f| f.name().clone())
        .collect();
    let find = |n: &str| {
        names
            .iter()
            .position(|x| x == n)
            .ok_or_else(|| NduError::InvalidInput(format!("no column named '{n}'")))
    };
    let miss: HashSet<String> = spec.missing_tokens.iter().cloned().collect();
    let xi = find(&spec.x.name)?;
    let yi = spec.y.as_ref().map(|y| find(&y.name)).transpose()?;
    let gi = spec.group.as_ref().map(|g| find(g)).transpose()?;
    let ykind = spec.y.as_ref().map(|y| y.kind.as_str());

    let mut xs: Vec<V> = Vec::new();
    let mut ys: Vec<V> = Vec::new();
    let mut gs: Vec<String> = Vec::new();
    let mut left_out = 0u64;
    let (mut a, mut b, mut c) = (String::new(), String::new(), String::new());
    for batch in ing.batches {
        let batch = batch?;
        let cols = batch.columns();
        for i in 0..batch.num_rows() {
            let x = cell(&cols[xi], i, &mut a, &miss).and_then(|t| parse(&spec.x.kind, t));
            let y = match (yi, ykind) {
                (Some(j), Some(k)) => {
                    match cell(&cols[j], i, &mut b, &miss).and_then(|t| parse(k, t)) {
                        Some(v) => Some(v),
                        None => {
                            left_out += 1;
                            continue;
                        }
                    }
                }
                _ => None,
            };
            let g = match gi {
                Some(j) => match cell(&cols[j], i, &mut c, &miss) {
                    Some(t) => t.to_string(),
                    None => {
                        left_out += 1;
                        continue;
                    }
                },
                None => String::new(),
            };
            match x {
                Some(x) => {
                    xs.push(x);
                    if let Some(y) = y {
                        ys.push(y);
                    }
                    gs.push(g);
                }
                None => left_out += 1,
            }
        }
    }
    let (groups, gmap) = if let Some(g) = &spec.group {
        levels(&gs, MAX_GROUPS, "colours in one chart", g)?
    } else {
        (vec!["All".to_string()], HashMap::from([(String::new(), 0)]))
    };
    let gidx: Vec<usize> = gs.iter().map(|g| gmap[g]).collect();
    let k = groups.len();
    let used = xs.len() as u64;
    let num = |v: &V| if let V::N(x) = v { *x } else { f64::NAN };
    let lab = |v: &V| {
        if let V::L(s) = v {
            s.clone()
        } else {
            String::new()
        }
    };

    let data = match (spec.x.kind.as_str(), ykind) {
        // A label with a number: the label is the category axis.
        ("label", Some("number")) | ("number", Some("label")) => {
            let (cats_v, vals): (Vec<String>, Vec<f64>) = if spec.x.kind == "label" {
                (xs.iter().map(lab).collect(), ys.iter().map(num).collect())
            } else {
                (ys.iter().map(lab).collect(), xs.iter().map(num).collect())
            };
            let (cat_name, val_name) = if spec.x.kind == "label" {
                (spec.x.name.clone(), spec.y.as_ref().unwrap().name.clone())
            } else {
                (spec.y.as_ref().unwrap().name.clone(), spec.x.name.clone())
            };
            let (cats, cmap) = levels(&cats_v, MAX_CATEGORIES, "categories on an axis", &cat_name)?;
            let mut buckets: Vec<Vec<f64>> = vec![Vec::new(); cats.len() * k];
            for ((c, v), g) in cats_v.iter().zip(&vals).zip(&gidx) {
                buckets[cmap[c] * k + g].push(*v);
            }
            numbers(val_name, Some(cat_name), cats, vals, buckets, k)
        }
        ("number", Some("number")) => {
            let pts: Vec<(f64, f64, usize)> = xs
                .iter()
                .zip(&ys)
                .zip(&gidx)
                .map(|((x, y), g)| (num(x), num(y), *g))
                .collect();
            let mut fits = Vec::new();
            for g in (0..k)
                .map(Some)
                .chain(std::iter::once(None).filter(|_| k > 1))
            {
                let sel: Vec<(f64, f64)> = pts
                    .iter()
                    .filter(|p| g.is_none_or(|g| p.2 == g))
                    .map(|p| (p.0, p.1))
                    .collect();
                if let Some(f) = line(&sel, g) {
                    fits.push(f);
                }
            }
            let total = pts.len() as u64;
            let stride = (pts.len() / MAX_POINTS).max(1);
            let points: Vec<_> = pts.into_iter().step_by(stride).take(MAX_POINTS).collect();
            ChartData::Scatter {
                x: spec.x.name.clone(),
                y: spec.y.as_ref().unwrap().name.clone(),
                points,
                sampled: stride > 1,
                total,
                fits,
            }
        }
        ("date", y) => {
            let days: Vec<f64> = xs.iter().map(num).collect();
            let lo = days.iter().copied().fold(f64::INFINITY, f64::min);
            let hi = days.iter().copied().fold(f64::NEG_INFINITY, f64::max);
            let span = hi - lo;
            let (period, key): (&str, fn(i64) -> String) = if span <= 120.0 {
                ("day", |d| civil_from_days(d))
            } else if span <= 3.0 * 365.0 {
                // ISO-style week starting Monday (1970-01-05 was a Monday).
                ("week", |d| civil_from_days(d - (d - 4).rem_euclid(7)))
            } else {
                ("month", |d| civil_from_days(d)[..7].to_string())
            };
            let mut idx: HashMap<String, usize> = HashMap::new();
            // Every period from the first to the last, empty ones included:
            // a time axis that skips quiet periods misleads.
            let mut keys: Vec<String> = Vec::new();
            if lo.is_finite() && hi.is_finite() {
                for d in lo as i64..=hi as i64 {
                    let kk = key(d);
                    if keys.last() != Some(&kk) {
                        keys.push(kk);
                    }
                }
            }
            for (i, kk) in keys.iter().enumerate() {
                idx.insert(kk.clone(), i);
            }
            let mut sums = vec![vec![0.0; keys.len()]; k];
            let mut n = vec![vec![0u64; keys.len()]; k];
            for (j, d) in days.iter().enumerate() {
                let p = idx[&key(*d as i64)];
                n[gidx[j]][p] += 1;
                if y == Some("number") {
                    sums[gidx[j]][p] += num(&ys[j]);
                }
            }
            let values = if y == Some("number") {
                sums.iter()
                    .zip(&n)
                    .map(|(s, c)| {
                        s.iter()
                            .zip(c)
                            .map(|(a, b)| if *b > 0 { a / *b as f64 } else { f64::NAN })
                            .collect()
                    })
                    .collect()
            } else {
                n.iter()
                    .map(|c| c.iter().map(|x| *x as f64).collect())
                    .collect()
            };
            ChartData::Series {
                date: spec.x.name.clone(),
                value: spec
                    .y
                    .as_ref()
                    .filter(|_| y == Some("number"))
                    .map(|v| v.name.clone()),
                period: period.into(),
                periods: keys,
                values,
                n,
            }
        }
        ("label", _) => {
            let vals: Vec<String> = xs.iter().map(lab).collect();
            let (lv, map) = levels(&vals, MAX_CATEGORIES * 2, "bars in one chart", &spec.x.name)?;
            let mut counts = vec![vec![0u64; k]; lv.len()];
            for (v, g) in vals.iter().zip(&gidx) {
                counts[map[v]][*g] += 1;
            }
            ChartData::Counts {
                label: spec.x.name.clone(),
                levels: lv,
                counts,
            }
        }
        _ => {
            let vals: Vec<f64> = xs.iter().map(num).collect();
            let mut buckets: Vec<Vec<f64>> = vec![Vec::new(); k];
            for (v, g) in vals.iter().zip(&gidx) {
                buckets[*g].push(*v);
            }
            numbers(spec.x.name.clone(), None, Vec::new(), vals, buckets, k)
        }
    };
    Ok(Chart {
        groups,
        group_by: spec.group.clone(),
        rows_used: used,
        rows_left_out: left_out,
        data,
    })
}

fn numbers(
    value: String,
    axis: Option<String>,
    cats: Vec<String>,
    mut all: Vec<f64>,
    mut buckets: Vec<Vec<f64>>,
    k: usize,
) -> ChartData {
    all.sort_by(|a, b| a.total_cmp(b));
    let (mut lo, mut hi) = (quantile(&all, 0.005), quantile(&all, 0.995));
    if !(hi > lo) {
        lo = all.first().copied().unwrap_or(0.0);
        hi = all.last().copied().unwrap_or(1.0).max(lo + 1.0);
    }
    let whole = all.iter().all(|x| x.fract() == 0.0) && hi - lo < 60.0;
    let (lo_e, hi_e, bins) = if whole {
        (lo - 0.5, hi + 0.5, (hi - lo) as usize + 1)
    } else {
        (lo, hi, BINS)
    };
    let w = (hi_e - lo_e) / bins as f64;
    let edges: Vec<f64> = (0..=bins).map(|i| lo_e + w * i as f64).collect();
    let pad = (hi_e - lo_e) * 0.05;
    let grid: Vec<f64> = (0..GRID)
        .map(|i| lo_e - pad + (hi_e - lo_e + 2.0 * pad) * i as f64 / (GRID - 1) as f64)
        .collect();
    let panels = buckets
        .iter_mut()
        .enumerate()
        .filter(|(_, b)| !b.is_empty())
        .map(|(i, b)| Panel {
            category: (!cats.is_empty()).then(|| cats[i / k].clone()),
            group: i % k,
            dist: dist_of(b, &edges, &grid),
        })
        .collect();
    ChartData::Numbers {
        value,
        category_axis: axis,
        categories: cats,
        edges,
        grid,
        panels,
    }
}

fn line(pts: &[(f64, f64)], group: Option<usize>) -> Option<Fit> {
    let n = pts.len() as f64;
    if pts.len() < 3 {
        return None;
    }
    let (mx, my) = (
        pts.iter().map(|p| p.0).sum::<f64>() / n,
        pts.iter().map(|p| p.1).sum::<f64>() / n,
    );
    let sxx: f64 = pts.iter().map(|p| (p.0 - mx).powi(2)).sum();
    let syy: f64 = pts.iter().map(|p| (p.1 - my).powi(2)).sum();
    let sxy: f64 = pts.iter().map(|p| (p.0 - mx) * (p.1 - my)).sum();
    if !(sxx > 0.0 && syy > 0.0) {
        return None;
    }
    let slope = sxy / sxx;
    let r = sxy / (sxx * syy).sqrt();
    let t = r * ((n - 2.0) / (1.0 - r * r).max(1e-300)).sqrt();
    Some(Fit {
        group,
        n: n as u64,
        slope,
        intercept: my - slope * mx,
        r,
        p: dist::t_two_sided(t, n - 2.0),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn src(csv: &str) -> Source {
        Source::bytes("t.csv", bytes::Bytes::from(csv.as_bytes().to_vec()))
    }
    const D: &str = "a,b,g,d\n1,2,x,2024-01-01\n2,4.1,y,2024-01-02\n3,6.2,x,2024-01-02\n4,7.9,y,2024-01-05\n5,10.1,x,2024-01-09\n6,12,y,2024-01-09\n";

    fn v(n: &str, k: &str) -> Var {
        Var {
            name: n.into(),
            kind: k.into(),
        }
    }

    #[test]
    fn shapes_follow_the_variables() {
        let o = IngestOptions::default();
        let c = chart(
            &src(D),
            &o,
            &ChartSpec {
                x: v("a", "number"),
                y: None,
                group: Some("g".into()),
                missing_tokens: vec![],
            },
        )
        .unwrap();
        let ChartData::Numbers { panels, .. } = &c.data else {
            panic!()
        };
        assert_eq!(panels.len(), 2);
        assert_eq!(panels[0].dist.n + panels[1].dist.n, 6);
        let c = chart(
            &src(D),
            &o,
            &ChartSpec {
                x: v("a", "number"),
                y: Some(v("b", "number")),
                group: None,
                missing_tokens: vec![],
            },
        )
        .unwrap();
        let ChartData::Scatter { fits, .. } = &c.data else {
            panic!()
        };
        assert!((fits[0].slope - 1.98).abs() < 0.05 && fits[0].r > 0.99);
        let c = chart(
            &src(D),
            &o,
            &ChartSpec {
                x: v("d", "date"),
                y: None,
                group: None,
                missing_tokens: vec![],
            },
        )
        .unwrap();
        let ChartData::Series {
            period,
            periods,
            values,
            ..
        } = &c.data
        else {
            panic!()
        };
        assert_eq!(period, "day");
        // 4 dates across 9 days: the quiet days stay on the axis as zeros.
        assert_eq!(periods.len(), 9);
        assert_eq!(values[0].iter().filter(|v| **v > 0.0).count(), 4);
        assert_eq!(values[0].iter().sum::<f64>(), 6.0);
        let c = chart(
            &src(D),
            &o,
            &ChartSpec {
                x: v("g", "label"),
                y: Some(v("a", "number")),
                group: None,
                missing_tokens: vec![],
            },
        )
        .unwrap();
        let ChartData::Numbers {
            categories, panels, ..
        } = &c.data
        else {
            panic!()
        };
        assert_eq!(categories.len(), 2);
        assert_eq!(panels.len(), 2);
    }

    #[test]
    fn box_matches_tukey() {
        let e: Vec<f64> = (0..=10).map(|i| i as f64 * 10.0).collect();
        let g: Vec<f64> = (0..8).map(|i| i as f64 * 15.0).collect();
        let mut v = vec![1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0, 9.0, 100.0];
        let d = dist_of(&mut v, &e, &g);
        assert_eq!(d.median, 5.5);
        assert_eq!(d.whisker_high, 9.0);
        assert_eq!(d.outliers, vec![100.0]);
    }
}
