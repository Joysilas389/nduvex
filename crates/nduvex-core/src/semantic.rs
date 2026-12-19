//! Structural-semantic inference: what kind of variable a column most likely
//! is, inferred from its *values* first and its *name* second.
//!
//! The result is a ranked list of candidate interpretations, each with a
//! support level and the evidence behind it. Ambiguity is reported, not
//! resolved by fiat: an integer column with 5 distinct values may be a
//! categorical code, an ordinal score or a small count, and NDUVEX says so.
//!
//! Name tokens are weak evidence. They can order otherwise-tied candidates
//! and they can contradict value evidence (which is itself reported), but
//! they never override what the values show.

use serde::{Deserialize, Serialize};

use crate::findings::{Evidence, Support};
use crate::profile::column::ColumnProfile;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum VariableKind {
    Empty,
    Constant,
    Identifier,
    /// A code stored as digits (leading zeros, fixed width): not a quantity.
    NumericCode,
    Binary,
    Categorical,
    CategoricalCode,
    OrdinalScore,
    Count,
    ContinuousMeasurement,
    Proportion,
    Percentage,
    Date,
    FreeText,
    Mixed,
}

impl VariableKind {
    /// Human-readable name used in explanations.
    pub fn label(self) -> &'static str {
        use VariableKind::*;
        match self {
            Empty => "empty",
            Constant => "constant",
            Identifier => "identifier",
            NumericCode => "numeric code",
            Binary => "binary",
            Categorical => "categorical",
            CategoricalCode => "categorical code",
            OrdinalScore => "ordinal score",
            Count => "count",
            ContinuousMeasurement => "measurement",
            Proportion => "proportion",
            Percentage => "percentage",
            Date => "date",
            FreeText => "free text",
            Mixed => "mixed",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Candidate {
    pub kind: VariableKind,
    pub support: Support,
    pub evidence: Vec<Evidence>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NameHint {
    pub token: String,
    pub suggests: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SemanticAssessment {
    /// Ranked best-first. The first entry is the working interpretation.
    pub candidates: Vec<Candidate>,
    pub name_hints: Vec<NameHint>,
    /// Unit suggested by the column name, if any (e.g. `kg`, `mmol/L`).
    pub unit_hint: Option<String>,
    /// Open questions the values cannot settle.
    pub unresolved: Vec<String>,
}

impl SemanticAssessment {
    pub fn primary(&self) -> Option<&Candidate> {
        self.candidates.first()
    }
}

const NAME_LEXICON: &[(&str, &str)] = &[
    ("id", "identifier"),
    ("uuid", "identifier"),
    ("identifier", "identifier"),
    ("key", "identifier"),
    ("mrn", "identifier"),
    ("code", "code"),
    ("date", "date"),
    ("dt", "date"),
    ("dob", "date"),
    ("time", "date"),
    ("timestamp", "date"),
    ("admission", "date"),
    ("discharge", "date"),
    ("visit", "date"),
    ("age", "age"),
    ("sex", "categorical"),
    ("gender", "categorical"),
    ("status", "categorical"),
    ("type", "categorical"),
    ("group", "categorical"),
    ("arm", "categorical"),
    ("batch", "categorical"),
    ("count", "count"),
    ("quantity", "count"),
    ("qty", "count"),
    ("num", "count"),
    ("n", "count"),
    ("pct", "percentage"),
    ("percent", "percentage"),
    ("rate", "proportion_or_rate"),
    ("ratio", "proportion_or_rate"),
    ("prop", "proportion_or_rate"),
    ("score", "ordinal_or_score"),
    ("grade", "ordinal_or_score"),
    ("stage", "ordinal_or_score"),
    ("cost", "monetary"),
    ("price", "monetary"),
    ("amount", "monetary"),
    ("total", "aggregate"),
    ("sum", "aggregate"),
    ("flag", "binary"),
    ("is", "binary"),
    ("has", "binary"),
];

const UNIT_TOKENS: &[(&str, &str)] = &[
    ("kg", "kg"),
    ("g", "g"),
    ("mg", "mg"),
    ("lb", "lb"),
    ("lbs", "lb"),
    ("cm", "cm"),
    ("mm", "mm"),
    ("m", "m"),
    ("in", "in"),
    ("mmhg", "mmHg"),
    ("bpm", "bpm"),
    ("mgdl", "mg/dL"),
    ("mmoll", "mmol/L"),
    ("gdl", "g/dL"),
    ("gl", "g/L"),
    ("c", "°C"),
    ("f", "°F"),
    ("days", "days"),
    ("weeks", "weeks"),
    ("wks", "weeks"),
    ("years", "years"),
    ("yrs", "years"),
    ("usd", "USD"),
    ("eur", "EUR"),
    ("pct", "%"),
];

/// Split a column name into lowercase tokens on separators and camelCase.
pub fn name_tokens(name: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut prev_lower = false;
    for ch in name.chars() {
        if !ch.is_alphanumeric() {
            if !cur.is_empty() {
                out.push(std::mem::take(&mut cur));
            }
            prev_lower = false;
            continue;
        }
        if ch.is_uppercase() && prev_lower && !cur.is_empty() {
            out.push(std::mem::take(&mut cur));
        }
        prev_lower = ch.is_lowercase() || ch.is_ascii_digit();
        cur.extend(ch.to_lowercase());
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

fn name_evidence(name: &str) -> (Vec<NameHint>, Option<String>) {
    let toks = name_tokens(name);
    let mut hints = Vec::new();
    for t in &toks {
        if let Some((_, s)) = NAME_LEXICON.iter().find(|(k, _)| k == t) {
            hints.push(NameHint {
                token: t.clone(),
                suggests: s.to_string(),
            });
        }
    }
    // Units: also try joining adjacent tokens ("mg","dl" -> "mgdl").
    // Multi-token units are tried first, longest first ("mg","d","l" -> "mgdl").
    let mut unit = None;
    'outer: for width in [3usize, 2] {
        for w in toks.windows(width).rev() {
            let j: String = w.concat();
            if let Some((_, u)) = UNIT_TOKENS.iter().find(|(k, _)| *k == j) {
                unit = Some(u.to_string());
                break 'outer;
            }
        }
    }
    // Single-token units only count after the first token ("weight_kg"),
    // so a column called "m" or "in" is not read as metres/inches.
    if unit.is_none() {
        for t in toks.iter().skip(1).rev() {
            if let Some((_, u)) = UNIT_TOKENS.iter().find(|(k, _)| k == t) {
                unit = Some(u.to_string());
                break;
            }
        }
    }
    (hints, unit)
}

fn ev(label: &str, v: impl Serialize) -> Evidence {
    Evidence::new(label, v)
}

/// Infer candidate interpretations for one profiled column.
pub fn assess(c: &ColumnProfile) -> SemanticAssessment {
    let (name_hints, unit_hint) = name_evidence(&c.name);
    let mut cands: Vec<Candidate> = Vec::new();
    let mut unresolved = Vec::new();
    let p = c.present;
    let k = &c.kinds;
    let push = |cands: &mut Vec<Candidate>, kind, support, evidence| {
        cands.push(Candidate {
            kind,
            support,
            evidence,
        })
    };

    if p == 0 {
        push(
            &mut cands,
            VariableKind::Empty,
            Support::Strong,
            vec![ev("present values", 0)],
        );
        return SemanticAssessment {
            candidates: cands,
            name_hints,
            unit_hint,
            unresolved,
        };
    }
    if c.distinct == 1 && c.distinct_is_exact {
        push(
            &mut cands,
            VariableKind::Constant,
            Support::Strong,
            vec![
                ev("distinct values", 1),
                ev("value", c.top_values.first().map(|t| &t.0)),
            ],
        );
        return SemanticAssessment {
            candidates: cands,
            name_hints,
            unit_hint,
            unresolved,
        };
    }

    let total = k.total().max(1) as f64;
    let share = |x: u64| x as f64 / total;
    let unique_ratio = c.distinct as f64 / p as f64;
    let all_unique = c.distinct_is_exact && c.distinct == p;
    let kinds_ev = ev("value kinds", k);
    let named_id = name_hints.iter().any(|h| h.suggests == "identifier");

    let dominant = [
        ("numeric", share(k.numeric())),
        ("date", share(k.date)),
        ("boolean", share(k.boolean)),
        ("text", share(k.text)),
    ]
    .into_iter()
    .max_by(|a, b| a.1.total_cmp(&b.1))
    .unwrap();

    if dominant.1 < 0.95 {
        push(
            &mut cands,
            VariableKind::Mixed,
            Support::Moderate,
            vec![kinds_ev.clone(), ev("largest kind share", dominant.1)],
        );
        unresolved.push("Values parse as more than one kind; the column may mix formats, annotations or entry conventions.".into());
    }

    match dominant.0 {
        "date" => {
            let s = if dominant.1 >= 0.99 {
                Support::Strong
            } else {
                Support::Moderate
            };
            let mut e = vec![kinds_ev.clone()];
            if let Some(d) = &c.dates {
                e.push(ev("date layouts", &d.layouts));
                e.push(ev("range", (&d.min, &d.max)));
                let amb = d
                    .layouts
                    .get(&crate::profile::token::DateLayout::AmbiguousDmyMdy)
                    .copied()
                    .unwrap_or(0);
                let dayf = d
                    .layouts
                    .get(&crate::profile::token::DateLayout::DayFirst)
                    .copied()
                    .unwrap_or(0);
                let monf = d
                    .layouts
                    .get(&crate::profile::token::DateLayout::MonthFirst)
                    .copied()
                    .unwrap_or(0);
                if amb > 0 && dayf == 0 && monf == 0 {
                    unresolved.push("Every slash-separated date is valid as both day-first and month-first; the convention cannot be determined from the values.".into());
                }
            }
            push(&mut cands, VariableKind::Date, s, e);
        }
        "boolean" => push(
            &mut cands,
            VariableKind::Binary,
            Support::Strong,
            vec![kinds_ev.clone()],
        ),
        "numeric" => assess_numeric(
            c,
            &mut cands,
            &mut unresolved,
            all_unique,
            unique_ratio,
            named_id,
        ),
        _ => assess_text(c, &mut cands, all_unique, unique_ratio, named_id),
    }

    // Name evidence: annotate, and flag contradictions.
    for h in &name_hints {
        let agrees = cands
            .iter()
            .any(|cand| hint_matches(&h.suggests, cand.kind));
        if agrees {
            if let Some(cand) = cands
                .iter_mut()
                .find(|cand| hint_matches(&h.suggests, cand.kind))
            {
                cand.evidence.push(ev("column name token agrees", &h.token));
            }
        } else if matches!(h.suggests.as_str(), "identifier" | "date" | "binary") {
            unresolved.push(format!(
                "The column name contains '{}' (suggesting {}), but the values do not support that reading.",
                h.token, h.suggests
            ));
        }
    }
    // Stable reorder: among equal support, prefer a candidate the name agrees with.
    cands.sort_by(|a, b| {
        b.support.cmp(&a.support).then_with(|| {
            let na = name_hints.iter().any(|h| hint_matches(&h.suggests, a.kind));
            let nb = name_hints.iter().any(|h| hint_matches(&h.suggests, b.kind));
            nb.cmp(&na)
        })
    });
    if cands.len() > 1 && cands[0].support == cands[1].support {
        unresolved.push(format!(
            "'{}' and '{}' are equally supported by the values.",
            cands[0].kind.label(),
            cands[1].kind.label()
        ));
    }
    SemanticAssessment {
        candidates: cands,
        name_hints,
        unit_hint,
        unresolved,
    }
}

fn hint_matches(suggests: &str, kind: VariableKind) -> bool {
    use VariableKind::*;
    matches!(
        (suggests, kind),
        ("identifier", Identifier | NumericCode)
            | ("code", NumericCode | CategoricalCode | Identifier)
            | ("date", Date)
            | ("age", ContinuousMeasurement | Count)
            | ("categorical", Categorical | CategoricalCode | Binary)
            | ("count", Count)
            | ("percentage", Percentage)
            | ("proportion_or_rate", Proportion | ContinuousMeasurement)
            | ("ordinal_or_score", OrdinalScore)
            | ("monetary", ContinuousMeasurement)
            | ("aggregate", ContinuousMeasurement | Count)
            | ("binary", Binary)
    )
}

fn assess_numeric(
    c: &ColumnProfile,
    cands: &mut Vec<Candidate>,
    unresolved: &mut Vec<String>,
    all_unique: bool,
    unique_ratio: f64,
    named_id: bool,
) {
    let Some(n) = &c.numeric else { return };
    let integral = n.integer_valued == n.count;
    let range = ev("range", (n.min, n.max));
    let distinct = ev("distinct values", n.distinct);
    let push = |cands: &mut Vec<Candidate>, kind, support, evidence| {
        cands.push(Candidate {
            kind,
            support,
            evidence,
        })
    };

    if c.leading_zero_numerals > 0 {
        push(
            cands,
            VariableKind::NumericCode,
            Support::Moderate,
            vec![
                ev("numerals with leading zeros", c.leading_zero_numerals),
                ev("top shapes", &c.shapes),
            ],
        );
    }
    if n.distinct == 2 && n.distinct_is_exact {
        let vals: Vec<f64> = n.sorted_values.iter().map(|v| v.0).collect();
        let s = if vals == [0.0, 1.0] {
            Support::Strong
        } else {
            Support::Moderate
        };
        push(cands, VariableKind::Binary, s, vec![ev("values", vals)]);
        return;
    }
    // Strictly increasing values are unique by construction, even when the
    // exact distinct counter overflowed.
    if integral && n.count >= 20 && n.strictly_increasing {
        push(
            cands,
            VariableKind::Identifier,
            Support::Strong,
            vec![
                ev("strictly increasing in row order (hence unique)", true),
                distinct.clone(),
            ],
        );
    } else if integral && all_unique && n.count >= 20 {
        push(
            cands,
            VariableKind::Identifier,
            Support::Moderate,
            vec![ev("all present values distinct", true), distinct.clone()],
        );
    } else if integral && named_id && n.count >= 20 && unique_ratio >= 0.5 {
        let mut e = vec![ev("unique ratio", unique_ratio), distinct.clone()];
        if !n.distinct_is_exact {
            e.push(ev("distinct count is a HyperLogLog estimate", true));
        }
        push(
            cands,
            VariableKind::Identifier,
            if unique_ratio >= 0.9 {
                Support::Moderate
            } else {
                Support::Weak
            },
            e,
        );
    }
    if integral
        && n.distinct_is_exact
        && n.distinct <= 12
        && (unique_ratio <= 0.05 || n.count < 100)
    {
        let e = vec![
            distinct.clone(),
            range.clone(),
            ev(
                "values",
                n.sorted_values.iter().map(|v| v.0).collect::<Vec<_>>(),
            ),
        ];
        let consecutive = n.sorted_values.windows(2).all(|w| w[1].0 - w[0].0 == 1.0);
        push(
            cands,
            VariableKind::CategoricalCode,
            Support::Weak,
            e.clone(),
        );
        if consecutive {
            push(cands, VariableKind::OrdinalScore, Support::Weak, {
                let mut e = e.clone();
                e.push(ev("values form a consecutive integer run", true));
                e
            });
        }
        if n.min >= 0.0 {
            push(cands, VariableKind::Count, Support::Weak, e);
        }
        unresolved.push("Few distinct integer values: code, ordinal score and small count cannot be told apart from values alone; a data dictionary or user confirmation would resolve it.".into());
        return;
    }
    if integral && n.min >= 0.0 && !all_unique {
        let count = Candidate {
            kind: VariableKind::Count,
            support: Support::Weak,
            evidence: vec![
                ev("all values non-negative integers", true),
                distinct.clone(),
                range.clone(),
            ],
        };
        let meas = Candidate {
            kind: VariableKind::ContinuousMeasurement,
            support: Support::Weak,
            evidence: vec![
                ev("integer-valued: may be a rounded measurement", true),
                range.clone(),
            ],
        };
        // Counts usually reach down to 0 or 1; rounded measurements need not.
        if n.min <= 1.0 {
            cands.extend([count, meas]);
        } else {
            cands.extend([meas, count]);
        }
        return;
    }
    if !integral {
        if n.distinct_is_exact && n.distinct <= 6 {
            // A handful of fractional values (e.g. 0, 0.5, 1) are usually
            // coded levels rather than a measured quantity.
            let vals: Vec<f64> = n.sorted_values.iter().map(|v| v.0).collect();
            push(
                cands,
                VariableKind::CategoricalCode,
                Support::Weak,
                vec![distinct.clone(), ev("values", &vals)],
            );
            push(
                cands,
                VariableKind::OrdinalScore,
                Support::Weak,
                vec![distinct.clone(), ev("values", &vals)],
            );
            unresolved.push("Only a few distinct fractional values: they may be coded levels rather than a measurement.".into());
        }
        if n.min >= 0.0 && n.max <= 1.0 {
            let s = if n.distinct > 10 {
                Support::Moderate
            } else {
                Support::Weak
            };
            push(
                cands,
                VariableKind::Proportion,
                s,
                vec![range.clone(), distinct.clone()],
            );
        }
        let s = if n.distinct as f64 > 20.0 {
            Support::Moderate
        } else {
            Support::Weak
        };
        push(
            cands,
            VariableKind::ContinuousMeasurement,
            s,
            vec![
                range,
                distinct,
                ev("fractional values", n.count - n.integer_valued),
            ],
        );
        if n.min >= 0.0 && n.max <= 100.0 && n.max > 1.0 {
            push(
                cands,
                VariableKind::Percentage,
                Support::Weak,
                vec![ev("range within 0..100", true)],
            );
        }
    } else {
        push(
            cands,
            VariableKind::ContinuousMeasurement,
            Support::Weak,
            vec![range, distinct],
        );
    }
}

fn assess_text(
    c: &ColumnProfile,
    cands: &mut Vec<Candidate>,
    all_unique: bool,
    unique_ratio: f64,
    named_id: bool,
) {
    let p = c.present.max(1) as f64;
    let top_shape_share = c.shapes.first().map(|s| s.1 as f64 / p).unwrap_or(0.0);
    let maxlen = c.text_length.map(|t| t.1).unwrap_or(0);
    let push = |cands: &mut Vec<Candidate>, kind, support, evidence| {
        cands.push(Candidate {
            kind,
            support,
            evidence,
        })
    };
    if c.distinct == 2 && c.distinct_is_exact {
        push(
            cands,
            VariableKind::Binary,
            Support::Strong,
            vec![ev(
                "labels",
                c.top_values.iter().map(|t| &t.0).collect::<Vec<_>>(),
            )],
        );
        return;
    }
    let shape_has_digit = c.shapes.first().is_some_and(|s| s.0.contains('9'));
    if !all_unique
        && (shape_has_digit || named_id)
        && c.present >= 20
        && top_shape_share >= 0.95
        && maxlen <= 32
        && (c.distinct as f64) > (p.sqrt() * 2.0).max(12.0)
    {
        push(
            cands,
            VariableKind::Identifier,
            Support::Moderate,
            vec![
                ev("dominant shape share", top_shape_share),
                ev("top shapes", &c.shapes),
                ev("distinct", c.distinct),
                ev("values repeat", c.present - c.distinct),
            ],
        );
        return;
    }
    if all_unique && c.present >= 20 && top_shape_share >= 0.9 && maxlen <= 64 {
        push(
            cands,
            VariableKind::Identifier,
            Support::Moderate,
            vec![
                ev("all present values distinct", true),
                ev("dominant shape share", top_shape_share),
                ev("top shapes", &c.shapes),
            ],
        );
        return;
    }
    if maxlen > 60 && unique_ratio > 0.5 {
        push(
            cands,
            VariableKind::FreeText,
            Support::Moderate,
            vec![ev("max length", maxlen), ev("unique ratio", unique_ratio)],
        );
        return;
    }
    let few = c.distinct_is_exact && (c.distinct as f64) <= (p.sqrt() * 2.0).max(12.0);
    if few {
        push(
            cands,
            VariableKind::Categorical,
            Support::Moderate,
            vec![
                ev("distinct labels", c.distinct),
                ev("top labels", &c.top_values),
            ],
        );
    } else if all_unique {
        push(
            cands,
            VariableKind::Identifier,
            Support::Weak,
            vec![ev("all present values distinct", true)],
        );
    } else {
        push(
            cands,
            VariableKind::FreeText,
            Support::Weak,
            vec![
                ev("distinct labels", c.distinct),
                ev("unique ratio", unique_ratio),
            ],
        );
        push(
            cands,
            VariableKind::Categorical,
            Support::Weak,
            vec![ev("distinct labels", c.distinct)],
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tokens_and_units() {
        assert_eq!(name_tokens("weightKg"), vec!["weight", "kg"]);
        assert_eq!(
            name_tokens("glucose_mg/dL"),
            vec!["glucose", "mg", "d", "l"]
        );
        assert_eq!(name_tokens("PatientID"), vec!["patient", "id"]);
        assert_eq!(name_evidence("glucose_mg_dL").1.as_deref(), Some("mg/dL"));
        assert_eq!(name_evidence("hb_g_L").1.as_deref(), Some("g/L"));
        assert_eq!(name_evidence("weight_kg").1.as_deref(), Some("kg"));
        assert_eq!(name_evidence("m").1, None);
        assert_eq!(name_evidence("PatientID").0[0].suggests, "identifier");
    }
}
