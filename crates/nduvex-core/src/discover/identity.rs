//! Arithmetic identities, copies and order relations between numeric (and
//! date) columns, found by searching a small expression grammar:
//!
//! terms:        x, and (1 − x) for columns whose values lie in [0, 1]
//! expressions:  a, a + b, a − b, a × b, a ÷ b, a × b × c
//!
//! An expression is kept for a target column only when, on the row sample,
//! it reproduces the target (to within half its recording resolution) on
//! most rows, does so far more often than the same expression with rows
//! paired at random (binomial test, Bonferroni-corrected over every
//! expression tried), and every operand matters (McNemar test against the
//! expression without it). Only the false-alarm rate is a setting. The best
//! expression per column is then checked on every row and the rows that
//! break it are listed.

use super::{shifted, stats, Batch, Col, RelationKind, Relationship, ALPHA};
use crate::findings::{Category, Evidence, Finding, Status, Support};
use crate::profile::sample::RowSampler;

/// Most numeric columns searched (the search grows with the cube of this).
pub const MAX_COLS: usize = 24;
const SCREEN_ROWS: usize = 64;
const ROW_CAP: usize = 1_000;

#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) enum Term {
    Col(usize),
    OneMinus(usize),
}

impl Term {
    fn col(self) -> usize {
        match self {
            Term::Col(c) | Term::OneMinus(c) => c,
        }
    }
    #[inline]
    fn val(self, v: &[f64]) -> f64 {
        match self {
            Term::Col(c) => v[c],
            Term::OneMinus(c) => 1.0 - v[c],
        }
    }
    fn show(self, cols: &[Col]) -> String {
        match self {
            Term::Col(c) => cols[c].name.clone(),
            Term::OneMinus(c) => format!("(1 − {})", cols[c].name),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) enum Expr {
    Copy(Term),
    Add(Term, Term),
    Sub(Term, Term),
    Mul(Term, Term),
    Div(Term, Term),
    Mul3(Term, Term, Term),
    /// target ≤ other
    Le(usize),
}

impl Expr {
    #[inline]
    fn eval(self, v: &[f64]) -> f64 {
        match self {
            Expr::Copy(a) => a.val(v),
            Expr::Add(a, b) => a.val(v) + b.val(v),
            Expr::Sub(a, b) => a.val(v) - b.val(v),
            Expr::Mul(a, b) => a.val(v) * b.val(v),
            Expr::Div(a, b) => {
                let d = b.val(v);
                if d == 0.0 {
                    f64::NAN
                } else {
                    a.val(v) / d
                }
            }
            Expr::Mul3(a, b, c) => a.val(v) * b.val(v) * c.val(v),
            Expr::Le(o) => v[o],
        }
    }
    fn operands(self) -> Vec<usize> {
        match self {
            Expr::Copy(a) => vec![a.col()],
            Expr::Add(a, b) | Expr::Sub(a, b) | Expr::Mul(a, b) | Expr::Div(a, b) => {
                vec![a.col(), b.col()]
            }
            Expr::Mul3(a, b, c) => vec![a.col(), b.col(), c.col()],
            Expr::Le(o) => vec![o],
        }
    }
    fn rank(self) -> u8 {
        match self {
            Expr::Copy(_) => 0,
            Expr::Mul(..) => 1,
            Expr::Add(..) => 2,
            Expr::Mul3(..) => 3,
            Expr::Sub(..) => 4,
            Expr::Div(..) => 5,
            Expr::Le(_) => 6,
        }
    }
    fn show(self, cols: &[Col]) -> String {
        match self {
            Expr::Copy(a) => a.show(cols),
            Expr::Add(a, b) => format!("{} + {}", a.show(cols), b.show(cols)),
            Expr::Sub(a, b) => format!("{} − {}", a.show(cols), b.show(cols)),
            Expr::Mul(a, b) => format!("{} × {}", a.show(cols), b.show(cols)),
            Expr::Div(a, b) => format!("{} ÷ {}", a.show(cols), b.show(cols)),
            Expr::Mul3(a, b, c) => {
                format!("{} × {} × {}", a.show(cols), b.show(cols), c.show(cols))
            }
            Expr::Le(o) => cols[o].name.clone(),
        }
    }
}

/// A relation found on the sample, then checked on every row.
#[derive(Debug, Clone)]
pub(crate) struct Found {
    pub target: usize,
    pub expr: Expr,
    /// target first, then operands
    pub cols: Vec<usize>,
    pub tol: f64,
    pub sample_holds: f64,
    pub null_holds: f64,
    pub sample_n: usize,
    pub checked: u64,
    pub violations: u64,
    pub rows: Vec<u64>,
    scratch: Vec<f64>,
}

#[inline]
fn matches(expr: Expr, t: f64, f: f64, tol: f64) -> bool {
    match expr {
        Expr::Le(_) => t <= f + tol,
        _ => (t - f).abs() <= tol + 1e-9 * t.abs(),
    }
}

impl Found {
    pub fn apply(&mut self, b: &Batch) {
        let width = self.cols.iter().copied().max().unwrap_or(0) + 1;
        if self.scratch.len() < width {
            self.scratch = vec![f64::NAN; width];
        }
        for i in 0..b.n {
            let mut ok = true;
            for &c in &self.cols {
                let x = b.num[c][i];
                ok &= x.is_finite();
                self.scratch[c] = x;
            }
            if !ok {
                continue;
            }
            let f = self.expr.eval(&self.scratch);
            if !f.is_finite() {
                continue;
            }
            self.checked += 1;
            if !matches(self.expr, self.scratch[self.target], f, self.tol) {
                self.violations += 1;
                if self.rows.len() < ROW_CAP {
                    self.rows.push(b.row0 + i as u64);
                }
            }
        }
    }

    pub fn relationship(&self, cols: &[Col]) -> Relationship {
        let (kind, statement) = match self.expr {
            Expr::Le(o) => (
                RelationKind::Order,
                format!("{} ≤ {}", cols[self.target].name, cols[o].name),
            ),
            Expr::Copy(_) => (
                RelationKind::Copy,
                format!("{} = {}", cols[self.target].name, self.expr.show(cols)),
            ),
            e => (
                RelationKind::Identity,
                format!("{} = {}", cols[self.target].name, e.show(cols)),
            ),
        };
        let holds = if self.checked > 0 {
            (self.checked - self.violations) as f64 / self.checked as f64
        } else {
            self.sample_holds
        };
        Relationship {
            kind,
            statement,
            columns: self.cols.iter().map(|&c| cols[c].name.clone()).collect(),
            holds,
            null_holds: self.null_holds,
            measure: "share of complete rows where it holds".into(),
            checked_rows: self.checked,
            violations: self.violations,
            violation_rows: self.rows.clone(),
            evidence: vec![
                Evidence::new("holds on sample", self.sample_holds),
                Evidence::new("holds with rows paired at random", self.null_holds),
                Evidence::new("sample rows", self.sample_n),
                Evidence::new("tolerance", self.tol),
            ],
            approximate: false,
        }
    }
}

fn terms_for(q: &[usize], v: &[Vec<f64>]) -> Vec<Term> {
    let mut t = Vec::new();
    for &c in q {
        t.push(Term::Col(c));
        let vals: Vec<f64> = v[c].iter().copied().filter(|x| x.is_finite()).collect();
        let unit = !vals.is_empty() && vals.iter().all(|x| (0.0..=1.0).contains(x));
        let binary = vals.iter().all(|x| *x == 0.0 || *x == 1.0);
        if unit && !binary {
            t.push(Term::OneMinus(c));
        }
    }
    t
}

struct Eval<'a> {
    v: &'a [Vec<f64>],
    n: usize,
    row: Vec<f64>,
}

impl<'a> Eval<'a> {
    fn new(v: &'a [Vec<f64>]) -> Self {
        let n = v.first().map(|x| x.len()).unwrap_or(0);
        Self {
            v,
            n,
            row: vec![f64::NAN; v.len()],
        }
    }
    fn load(&mut self, cols: &[usize], i: usize) -> bool {
        let mut ok = true;
        for &c in cols {
            let x = self.v[c][i];
            ok &= x.is_finite();
            self.row[c] = x;
        }
        ok
    }
    /// (share holding, complete rows), optionally pairing target row i with
    /// expression row shifted(i), and optionally only the first `limit` rows.
    fn holds(
        &mut self,
        target: usize,
        e: Expr,
        tol: f64,
        null: bool,
        limit: usize,
    ) -> (f64, usize) {
        let ops = e.operands();
        let (mut ok, mut n) = (0usize, 0usize);
        for i in 0..self.n {
            if n >= limit {
                break;
            }
            let j = if null { shifted(i, self.n) } else { i };
            let t = self.v[target][j];
            if !t.is_finite() || !self.load(&ops, i) {
                continue;
            }
            let f = e.eval(&self.row);
            if !f.is_finite() {
                continue;
            }
            n += 1;
            ok += matches(e, t, f, tol) as usize;
        }
        (if n > 0 { ok as f64 / n as f64 } else { 0.0 }, n)
    }
}

impl<'a> Eval<'a> {
    fn hits(&mut self, target: usize, e: Expr, tol: f64) -> Vec<Option<bool>> {
        let ops = e.operands();
        (0..self.n)
            .map(|i| {
                let t = self.v[target][i];
                if !t.is_finite() || !self.load(&ops, i) {
                    return None;
                }
                let f = e.eval(&self.row);
                f.is_finite().then(|| matches(e, t, f, tol))
            })
            .collect()
    }
}

/// Does `full` explain significantly more rows than `reduced` (McNemar)?
fn better(full: &[Option<bool>], reduced: &[Option<bool>], level: f64) -> bool {
    let (mut b, mut c) = (0u64, 0u64);
    for (x, y) in full.iter().zip(reduced) {
        match (x, y) {
            (Some(true), Some(false)) | (Some(true), None) => b += 1,
            (Some(false), Some(true)) => c += 1,
            _ => {}
        }
    }
    b > c && stats::binom_sf(b, b + c, 0.5) <= level
}

/// Binomial test of `k` hits in `n` rows against the null hit rate.
fn significant(h: f64, n: usize, null: f64, level: f64) -> bool {
    let k = (h * n as f64).round() as u64;
    let p0 = null.max(1.0 / n as f64);
    stats::binom_sf(k, n as u64, p0) <= level
}

fn candidates(terms: &[Term], target: usize) -> Vec<Expr> {
    let t: Vec<Term> = terms
        .iter()
        .copied()
        .filter(|x| x.col() != target)
        .collect();
    let mut out = Vec::new();
    for &a in &t {
        if let Term::Col(_) = a {
            out.push(Expr::Copy(a));
        }
    }
    for i in 0..t.len() {
        for j in 0..t.len() {
            if i == j || t[i].col() == t[j].col() {
                continue;
            }
            if i < j {
                out.push(Expr::Add(t[i], t[j]));
                out.push(Expr::Mul(t[i], t[j]));
            }
            out.push(Expr::Sub(t[i], t[j]));
            out.push(Expr::Div(t[i], t[j]));
        }
    }
    for i in 0..t.len() {
        for j in i + 1..t.len() {
            for k in j + 1..t.len() {
                let (a, b, c) = (t[i], t[j], t[k]);
                if a.col() == b.col() || a.col() == c.col() || b.col() == c.col() {
                    continue;
                }
                out.push(Expr::Mul3(a, b, c));
            }
        }
    }
    out
}

/// Expressions that drop one operand, for the minimality test.
fn reduced(e: Expr) -> Vec<Expr> {
    match e {
        Expr::Add(a, b) | Expr::Sub(a, b) | Expr::Mul(a, b) | Expr::Div(a, b) => {
            vec![Expr::Copy(a), Expr::Copy(b)]
        }
        Expr::Mul3(a, b, c) => vec![Expr::Mul(a, b), Expr::Mul(a, c), Expr::Mul(b, c)],
        _ => vec![],
    }
}

pub(crate) fn quantitative(cols: &[Col]) -> Vec<usize> {
    cols.iter()
        .filter(|c| c.quant && !c.index_like)
        .map(|c| c.idx)
        .take(MAX_COLS)
        .collect()
}

pub(crate) fn search(cols: &[Col], s: &RowSampler) -> Vec<Found> {
    let q = quantitative(cols);
    if q.len() < 2 {
        return Vec::new();
    }
    let terms = terms_for(&q, &s.values);
    let total: usize = q.iter().map(|&t| candidates(&terms, t).len()).sum();
    let level = ALPHA / total.max(1) as f64;
    let mut ev = Eval::new(&s.values);
    let mut found: Vec<Found> = Vec::new();
    for &t in &q {
        let tol = 0.5 * cols[t].res * (1.0 + 1e-9);
        let mut best: Option<Found> = None;
        for e in candidates(&terms, t) {
            // Copies are only meaningful between columns of the same nature.
            if let Expr::Copy(a) = e {
                if cols[a.col()].dated != cols[t].dated {
                    continue;
                }
            }
            // A relation of the data must hold on most rows.
            if ev.holds(t, e, tol, false, SCREEN_ROWS).0 <= 0.5 {
                continue;
            }
            let (h, n) = ev.holds(t, e, tol, false, usize::MAX);
            if h <= 0.5 || n < 10 {
                continue;
            }
            if best.as_ref().map(|b| h <= b.sample_holds).unwrap_or(false) {
                continue;
            }
            let (hn, _) = ev.holds(t, e, tol, true, usize::MAX);
            if !significant(h, n, hn, level) {
                continue;
            }
            let full = ev.hits(t, e, tol);
            if reduced(e)
                .into_iter()
                .any(|r| !better(&full, &ev.hits(t, r, tol), level))
            {
                continue;
            }
            let mut cs = vec![t];
            cs.extend(e.operands());
            best = Some(Found {
                target: t,
                expr: e,
                cols: cs,
                tol,
                sample_holds: h,
                null_holds: hn,
                sample_n: n,
                checked: 0,
                violations: 0,
                rows: Vec::new(),
                scratch: Vec::new(),
            });
        }
        found.extend(best);
    }
    // Columns that are copies of each other are one variable.
    let mut rep: Vec<usize> = (0..cols.len()).collect();
    for f in &found {
        if let Expr::Copy(a) = f.expr {
            let (x, y) = (f.target, a.col());
            let r = rep[x].min(rep[y]);
            rep[x] = r;
            rep[y] = r;
        }
    }
    // One statement per set of variables: prefer the best fit, then a
    // non-date target, then the simplest operator, then later columns
    // (derived columns usually come after their inputs).
    found.sort_by(|a, b| {
        let key = |f: &Found| {
            (
                -(f.sample_holds * 1000.0).round() as i64,
                cols[f.target].dated as u8,
                f.expr.rank(),
                std::cmp::Reverse(f.target),
                std::cmp::Reverse(f.cols.iter().sum::<usize>()),
            )
        };
        key(a).cmp(&key(b))
    });
    // A copy is one statement whichever way round it was found. Any other
    // relation whose variables are all used by a better-fitting relation
    // is a weaker restatement of it (e.g. quantity = total ÷ unit_price
    // beside total = quantity × unit_price × (1 − discount)) and is dropped.
    let mut copies: Vec<(usize, usize)> = Vec::new();
    let mut seen: Vec<Vec<usize>> = Vec::new();
    found.retain(|f| {
        if matches!(f.expr, Expr::Copy(_)) {
            let mut pair = (f.cols[0], f.cols[1]);
            if pair.0 > pair.1 {
                pair = (pair.1, pair.0);
            }
            if copies.contains(&pair) {
                return false;
            }
            copies.push(pair);
            return true;
        }
        let mut k: Vec<usize> = f.cols.iter().map(|&c| rep[c]).collect();
        k.sort_unstable();
        k.dedup();
        if seen.iter().any(|s| k.iter().all(|c| s.contains(c))) {
            return false;
        }
        seen.push(k);
        true
    });
    found.truncate(30);
    found
}

pub(crate) fn orders(cols: &[Col], s: &RowSampler, ids: &[Found]) -> Vec<Found> {
    let q = quantitative(cols);
    let mut ev = Eval::new(&s.values);
    let mut out: Vec<Found> = Vec::new();
    let pairs = q.len() * q.len().saturating_sub(1);
    let level = ALPHA / pairs.max(1) as f64;
    let copy_of = |x: usize| {
        ids.iter()
            .find(|f| matches!(f.expr, Expr::Copy(_)) && f.cols.contains(&x))
            .map(|f| *f.cols.iter().min().unwrap())
            .unwrap_or(x)
    };
    for (ia, &a) in q.iter().enumerate() {
        for &b in &q[ia + 1..] {
            if cols[a].dated != cols[b].dated || copy_of(a) == copy_of(b) {
                continue;
            }
            let tol = 0.5 * cols[a].res.max(cols[b].res) * (1.0 + 1e-9);
            let (eq, n) = ev.holds(a, Expr::Copy(Term::Col(b)), tol, false, usize::MAX);
            let (eqn, _) = ev.holds(a, Expr::Copy(Term::Col(b)), tol, true, usize::MAX);
            if n < 10 {
                continue;
            }
            for (x, y) in [(a, b), (b, a)] {
                let e = Expr::Le(y);
                let (h, n) = ev.holds(x, e, tol, false, usize::MAX);
                if h <= 0.5 {
                    continue;
                }
                let (hn, _) = ev.holds(x, e, tol, true, usize::MAX);
                // An order of the data holds beyond chance and reaches its
                // boundary: rows sit exactly at x = y far more often than
                // random pairing would put them there.
                if !significant(h, n, hn, level) || !significant(eq, n, eqn, level) {
                    continue;
                }
                let (cx, cy) = (copy_of(x), copy_of(y));
                if out
                    .iter()
                    .any(|f| copy_of(f.cols[0]) == cx && copy_of(f.cols[1]) == cy)
                {
                    continue;
                }
                out.push(Found {
                    target: x,
                    expr: e,
                    cols: vec![x, y],
                    tol,
                    sample_holds: h,
                    null_holds: hn,
                    sample_n: n,
                    checked: 0,
                    violations: 0,
                    rows: Vec::new(),
                    scratch: Vec::new(),
                });
            }
        }
    }
    out.truncate(30);
    out
}

pub(crate) fn finding(r: &Relationship) -> Finding {
    let kind = match r.kind {
        RelationKind::Order => "order",
        RelationKind::Copy => "copy",
        _ => "identity",
    };
    let method = format!("relationship.{kind}");
    let base = Finding::new(
        &method,
        super::VERSION,
        &r.statement,
        Category::Relationship,
        Status::Observation,
        "",
    )
    .vars(r.columns.clone())
    .param(
        "grammar",
        "a, a + b, a − b, a × b, a ÷ b, a × b × c over columns and (1 − x) for columns in [0, 1]",
    )
    .param("must_hold_on", "most rows (more than half)")
    .param(
        "null_model",
        "same expression with rows paired by a fixed cyclic shift",
    )
    .param(
        "test",
        "binomial against the null hit rate; McNemar for each operand",
    )
    .param("alpha_family_wise", ALPHA)
    .evidence("statement", &r.statement)
    .evidence("rows checked", r.checked_rows)
    .evidence("holds on", r.holds)
    .evidence("holds when rows are paired at random", r.null_holds);
    let mut f = if r.violations == 0 {
        Finding {
            title: format!("Discovered: {} holds on every row ({} rows)", r.statement, r.checked_rows),
            ..base
        }
        .support(Support::Strong, "Checked exactly on every complete row, and the same relation fails when rows are paired at random.")
        .next("Use this relation to validate new data and to derive one column from the others.")
    } else {
        Finding {
            title: format!("{} rows break the discovered relation {}", r.violations, r.statement),
            status: Status::Suspicious,
            ..base
        }
        .rows(r.violation_rows.iter().copied(), r.violations)
        .support(
            if r.holds >= 0.95 { Support::Strong } else { Support::Moderate },
            format!("The relation holds on {:.1}% of complete rows and on only {:.1}% when rows are paired at random, so the exceptions stand out.", r.holds * 100.0, r.null_holds * 100.0),
        )
        .alt("A data-entry or calculation error in one of the columns on these rows.")
        .alt("A legitimately different rule for these rows (e.g. a special case the relation does not describe).")
        .alt("Rounding or unit differences in the source system.")
        .next("Inspect these rows in the Data tab and establish which column is wrong before correcting anything.")
    };
    f.limitations.push("Only relations within the search grammar are considered; a relation outside it will not be found.".into());
    f
}
