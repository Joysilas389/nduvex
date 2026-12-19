//! The common analytical result schema shared by every NDUVEX engine.
//!
//! Every engine reports what it found as [`Finding`]s. A finding is a
//! *hypothesis with evidence*, never a verdict: it says what was observed,
//! which method observed it, with which parameters, how strongly the evidence
//! supports it, what else could explain it and what the method cannot tell.
//!
//! Confidence is deliberately **not** a free-floating percentage. It is a
//! qualitative [`Support`] level whose rationale must point at concrete
//! evidence. Calibrated probabilities can be attached as evidence once a
//! method has been calibrated against labelled benchmark data.

use serde::{Deserialize, Serialize};

/// How strongly the collected evidence supports a finding.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Support {
    /// Not enough evidence to decide either way.
    Insufficient,
    /// Consistent with the data, but alternatives are about as plausible.
    Weak,
    /// Several independent signals agree; alternatives remain possible.
    Moderate,
    /// Follows from the data by construction or near-certain statistics
    /// (e.g. an exact count, a mathematical identity that holds on every row).
    Strong,
}

/// Epistemic status of a finding, mirroring the five-way distinction in the
/// NDUVEX specification. Detection alone never yields `ConfirmedProblem`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    /// A structural fact (e.g. "column has 12 nulls"). Not a judgement.
    Observation,
    /// Unusual but potentially genuine.
    Unusual,
    /// Suspicious; needs investigation before any action.
    Suspicious,
    /// A data-integrity problem established beyond reasonable doubt.
    ConfirmedProblem,
    /// Validity cannot currently be determined.
    Undetermined,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Category {
    Structure,
    Missingness,
    Duplication,
    Distribution,
    SemanticType,
    PlaceholderValue,
    TypeConsistency,
    Relationship,
    Anomaly,
}

/// One piece of computational evidence. `value` is machine-readable so the
/// GlassBox interface can render it and so explanations can be grounded in it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Evidence {
    pub label: String,
    pub value: serde_json::Value,
}

impl Evidence {
    pub fn new(label: impl Into<String>, value: impl Serialize) -> Self {
        Self {
            label: label.into(),
            value: serde_json::to_value(value).unwrap_or(serde_json::Value::Null),
        }
    }
}

/// Which method produced a result, with which parameters. Together with the
/// dataset fingerprint this makes every finding reproducible.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Method {
    /// Stable identifier, e.g. `profile.missingness`.
    pub id: String,
    /// Version of the method implementation; bump on behavioural change.
    pub version: String,
    pub parameters: serde_json::Value,
    /// True when the result comes from an approximation (sampling, sketches).
    pub approximate: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Finding {
    /// Deterministic id: same data + same method + same subject => same id.
    pub id: String,
    pub category: Category,
    pub status: Status,
    pub title: String,
    pub variables: Vec<String>,
    /// Zero-based row indices in source order (truncated; see `rows_total`).
    pub rows: Vec<u64>,
    pub rows_total: u64,
    pub method: Method,
    pub evidence: Vec<Evidence>,
    pub support: Support,
    pub support_rationale: String,
    pub alternative_explanations: Vec<String>,
    pub limitations: Vec<String>,
    pub next_action: String,
}

/// Maximum number of row indices stored inline on one finding.
pub const MAX_ROWS_PER_FINDING: usize = 1_000;

pub(crate) fn finding_id(method: &str, subject: &str) -> String {
    let h = blake3::hash(format!("{method}\u{1f}{subject}").as_bytes());
    format!("f-{}", &h.to_hex()[..16])
}

impl Finding {
    /// Start a finding. `subject` must uniquely name what the finding is
    /// about within the method (e.g. the column name), so ids are stable.
    pub fn new(
        method_id: &str,
        method_version: &str,
        subject: &str,
        category: Category,
        status: Status,
        title: impl Into<String>,
    ) -> Self {
        Self {
            id: finding_id(method_id, subject),
            category,
            status,
            title: title.into(),
            variables: Vec::new(),
            rows: Vec::new(),
            rows_total: 0,
            method: Method {
                id: method_id.into(),
                version: method_version.into(),
                parameters: serde_json::Value::Object(Default::default()),
                approximate: false,
            },
            evidence: Vec::new(),
            support: Support::Insufficient,
            support_rationale: String::new(),
            alternative_explanations: Vec::new(),
            limitations: Vec::new(),
            next_action: String::new(),
        }
    }
    pub fn vars<I: IntoIterator<Item = S>, S: Into<String>>(mut self, v: I) -> Self {
        self.variables = v.into_iter().map(Into::into).collect();
        self
    }
    pub fn rows(mut self, rows: impl IntoIterator<Item = u64>, total: u64) -> Self {
        self.rows = rows.into_iter().take(MAX_ROWS_PER_FINDING).collect();
        self.rows_total = total;
        self
    }
    pub fn param(mut self, key: &str, value: impl Serialize) -> Self {
        if let serde_json::Value::Object(m) = &mut self.method.parameters {
            m.insert(key.into(), serde_json::to_value(value).unwrap_or_default());
        }
        self
    }
    pub fn approximate(mut self, yes: bool) -> Self {
        self.method.approximate = yes;
        self
    }
    pub fn evidence(mut self, label: &str, value: impl Serialize) -> Self {
        self.evidence.push(Evidence::new(label, value));
        self
    }
    pub fn support(mut self, s: Support, why: impl Into<String>) -> Self {
        self.support = s;
        self.support_rationale = why.into();
        self
    }
    pub fn alt(mut self, a: impl Into<String>) -> Self {
        self.alternative_explanations.push(a.into());
        self
    }
    pub fn limit(mut self, l: impl Into<String>) -> Self {
        self.limitations.push(l.into());
        self
    }
    pub fn next(mut self, n: impl Into<String>) -> Self {
        self.next_action = n.into();
        self
    }
}
