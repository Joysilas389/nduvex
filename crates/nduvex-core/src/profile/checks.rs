//! First-pass integrity checks over a finished profile.
//!
//! Each check turns profile statistics into [`Finding`]s. None of them
//! changes data, and none of them declares a confirmed problem: they report
//! what was observed, how strongly it is supported, and what else could
//! explain it.

use std::collections::BTreeMap;

use crate::findings::{Category, Finding, Status, Support};
use crate::profile::column::{ColumnProfile, EMPTY_LABEL};
use crate::profile::token::DateLayout;
use crate::profile::DatasetProfile;
use crate::semantic::VariableKind;

const V: &str = "0.1.0";
/// Above this many columns with missing values, low-level missingness is
/// summarised in one finding instead of one finding per column.
const AGGREGATE_MISSING_ABOVE: usize = 20;

pub fn run_all(p: &DatasetProfile) -> Vec<Finding> {
    let mut out = Vec::new();
    header(p, &mut out);
    duplicates(p, &mut out);
    co_missingness(p, &mut out);
    let with_missing = p
        .columns
        .iter()
        .filter(|c| c.missing > 0 && c.missing < c.rows)
        .count();
    let aggregate = with_missing > AGGREGATE_MISSING_ABOVE;
    if aggregate {
        missingness_summary(p, with_missing, &mut out);
    }
    for (i, c) in p.columns.iter().enumerate() {
        if !aggregate || c.missing_fraction >= 0.05 || c.missing_by_token.len() > 1 {
            missingness(p, i, c, &mut out);
        }
        degenerate(c, &mut out);
        type_consistency(c, &mut out);
        leading_zeros(c, &mut out);
        whitespace(c, &mut out);
        label_variants(c, &mut out);
        date_conventions(c, &mut out);
        placeholders(c, &mut out);
        repeated_identifiers(c, &mut out);
    }
    out
}

fn header(p: &DatasetProfile, out: &mut Vec<Finding>) {
    let mut seen: BTreeMap<&str, usize> = BTreeMap::new();
    for c in &p.columns {
        *seen.entry(c.name.trim()).or_insert(0) += 1;
    }
    for (name, n) in seen.into_iter().filter(|(_, n)| *n > 1) {
        out.push(
            Finding::new("structure.header", V, name, Category::Structure, Status::Suspicious, format!("Column name '{name}' appears {n} times"))
                .vars([name])
                .evidence("occurrences", n)
                .support(Support::Strong, "Counted directly from the header.")
                .alt("The file was assembled by joining tables that share a column name.")
                .next("Confirm whether the columns hold the same variable before any analysis refers to them by name."),
        );
    }
    for c in p.columns.iter().filter(|c| c.name.trim().is_empty()) {
        out.push(
            Finding::new(
                "structure.header",
                V,
                &format!("#{}", c.index),
                Category::Structure,
                Status::Observation,
                format!("Column {} has no name", c.index + 1),
            )
            .evidence("column index", c.index)
            .support(Support::Strong, "Read directly from the header.")
            .alt("A trailing delimiter on each line can create an unnamed empty column.")
            .next("Provide a name or confirm the column can be ignored."),
        );
    }
}

fn duplicates(p: &DatasetProfile, out: &mut Vec<Finding>) {
    let d = &p.duplicates;
    if d.duplicate_rows == 0 {
        return;
    }
    out.push(
        Finding::new("integrity.exact_duplicate_rows", V, "dataset", Category::Duplication, Status::Suspicious, format!("{} rows exactly repeat an earlier row ({} distinct repeated contents)", d.duplicate_rows, d.groups))
            .rows(d.examples.iter().map(|e| e.0), d.duplicate_rows)
            .param("comparison", "every cell, exact raw value; whitespace and case significant")
            .param("hash", "64-bit SipHash-1-3 per cell, order-sensitive row combine")
            .evidence("duplicate rows", d.duplicate_rows)
            .evidence("groups", d.groups)
            .evidence("first examples (row, first occurrence)", &d.examples[..d.examples.len().min(10)])
            .support(Support::Strong, "Rows were compared on every cell. A 64-bit hash collision is possible in principle but negligible at this size.")
            .alt("Genuine repeated measurements that happen to be identical (e.g. no timestamp or visit column distinguishes them).")
            .alt("A file was appended to itself or records were exported twice.")
            .limit("Near-duplicates (differing in formatting, case or one field) are not detected by this check.")
            .next("Check whether any column should distinguish these rows; only then decide whether to keep or collapse them."),
    );
}

fn missingness_summary(p: &DatasetProfile, with_missing: usize, out: &mut Vec<Finding>) {
    let mut fr: Vec<f64> = p
        .columns
        .iter()
        .filter(|c| c.missing > 0)
        .map(|c| c.missing_fraction)
        .collect();
    fr.sort_unstable_by(f64::total_cmp);
    let cells: u64 = p.columns.iter().map(|c| c.missing).sum();
    let total_cells = p.rows * p.columns.len() as u64;
    let q = |x| crate::profile::numeric::quantile_sorted(&fr, x);
    // Rows carrying missing values, and the worst rows.
    let mut per_row = vec![0u32; p.rows as usize];
    for m in &p.missing_maps {
        for r in m.iter_ones() {
            per_row[r as usize] += 1;
        }
    }
    let rows_with = per_row.iter().filter(|&&k| k > 0).count();
    let mut worst: Vec<(u64, u32)> = per_row
        .iter()
        .enumerate()
        .filter(|(_, &k)| k > 0)
        .map(|(r, &k)| (r as u64, k))
        .collect();
    worst.sort_unstable_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
    worst.truncate(10);
    out.push(
        Finding::new("profile.missingness_summary", V, "dataset", Category::Missingness, Status::Observation, format!("{with_missing} of {} columns have missing values ({cells} of {total_cells} cells, {:.2}%)", p.columns.len(), cells as f64 * 100.0 / total_cells.max(1) as f64))
            .param("per_column_findings_for", "columns with >= 5% missing or more than one missing marker")
            .evidence("columns with missing values", with_missing)
            .evidence("missing cells", cells)
            .evidence("missing fraction per affected column (min, median, max)", (q(0.0), q(0.5), q(1.0)))
            .evidence("rows with any missing value", rows_with)
            .evidence("rows with most missing values (row, columns missing)", &worst)
            .support(Support::Strong, "Counted directly from per-row missingness maps.")
            .limit("Whether gaps are random or depend on other variables is not assessed by counts.")
            .next("If a few rows hold most gaps, assess those samples' quality before imputing features."),
    );
}

fn missingness(p: &DatasetProfile, i: usize, c: &ColumnProfile, out: &mut Vec<Finding>) {
    if c.missing == 0 || c.missing == c.rows {
        return;
    }
    let markers: Vec<&String> = c.missing_by_token.keys().collect();
    let mut f = Finding::new("profile.missingness", V, &c.name, Category::Missingness, Status::Observation, format!("'{}' is missing in {} of {} rows ({:.1}%)", c.name, c.missing, c.rows, c.missing_fraction * 100.0))
        .vars([c.name.as_str()])
        .rows(p.missing_maps[i].iter_ones(), c.missing)
        .param("missing_markers", crate::profile::token::MISSING_TOKENS)
        .evidence("missing by marker", &c.missing_by_token)
        .evidence("missing fraction", c.missing_fraction)
        .support(Support::Strong, "Counted directly.")
        .limit("Whether values are missing completely at random, at random, or not at random cannot be established from counts alone.")
        .next("Investigate whether missingness depends on other variables before choosing any imputation.");
    if markers.len() > 1 {
        f = f.alt(format!("Several markers are used ({}): they may encode different reasons (not measured, not applicable, refused).", markers.iter().map(|s| s.as_str()).collect::<Vec<_>>().join(", ")));
        if markers.iter().any(|m| m.as_str() != EMPTY_LABEL) {
            f.status = Status::Suspicious;
        }
    }
    out.push(f);
}

/// Columns that go missing on (almost) the same rows suggest a shared cause:
/// skip logic, a separate instrument/source, or a structured gap. Pairs above
/// the Jaccard threshold are linked, and each connected group of columns is
/// reported once as a missingness block.
fn co_missingness(p: &DatasetProfile, out: &mut Vec<Finding>) {
    const MAX_COLS: usize = 512;
    const MIN_MISSING: u64 = 5;
    const JACCARD: f64 = 0.8;
    let idx: Vec<usize> = (0..p.columns.len())
        .filter(|&i| {
            let c = &p.columns[i];
            c.missing >= MIN_MISSING && c.missing < c.rows
        })
        .take(MAX_COLS)
        .collect();
    // Union-find over qualifying pairs.
    let mut parent: Vec<usize> = (0..idx.len()).collect();
    fn root(parent: &mut [usize], mut x: usize) -> usize {
        while parent[x] != x {
            parent[x] = parent[parent[x]];
            x = parent[x];
        }
        x
    }
    let mut min_j: BTreeMap<usize, f64> = BTreeMap::new();
    let mut linked = Vec::new();
    for a in 0..idx.len() {
        for b in a + 1..idx.len() {
            let (ca, cb) = (idx[a], idx[b]);
            let inter = p.missing_maps[ca].intersection_count(&p.missing_maps[cb]);
            let union = p.columns[ca].missing + p.columns[cb].missing - inter;
            let j = inter as f64 / union.max(1) as f64;
            if j >= JACCARD {
                linked.push((a, b, j));
                let (ra, rb) = (root(&mut parent, a), root(&mut parent, b));
                if ra != rb {
                    parent[ra.max(rb)] = ra.min(rb);
                }
            }
        }
    }
    let mut groups: BTreeMap<usize, Vec<usize>> = BTreeMap::new();
    for a in 0..idx.len() {
        let r = root(&mut parent, a);
        groups.entry(r).or_default().push(a);
    }
    for (a, _, j) in linked {
        let r = root(&mut parent, a);
        let e = min_j.entry(r).or_insert(1.0);
        *e = e.min(j);
    }
    for (r, members) in groups.into_iter().filter(|(_, m)| m.len() > 1) {
        let cols: Vec<usize> = members.iter().map(|&m| idx[m]).collect();
        let names: Vec<&str> = cols.iter().map(|&c| p.columns[c].name.as_str()).collect();
        // Rows missing in every member of the block.
        let mut shared = p.missing_maps[cols[0]].clone();
        for &c in &cols[1..] {
            shared.and_assign(&p.missing_maps[c]);
        }
        let shared_n = shared.count();
        let mj = min_j.get(&r).copied().unwrap_or(JACCARD);
        out.push(
            Finding::new("profile.co_missingness", V, &names.join("\u{1f}"), Category::Missingness, Status::Observation, format!("{} columns are missing together on {shared_n} rows: {}", names.len(), names.join(", ")))
                .vars(names.iter().copied())
                .rows(shared.iter_ones(), shared_n)
                .param("min_missing", MIN_MISSING)
                .param("jaccard_threshold", JACCARD)
                .param("grouping", "connected components of column pairs with Jaccard >= threshold")
                .evidence("rows missing in every column of the block", shared_n)
                .evidence("missing per column", cols.iter().map(|&c| (&p.columns[c].name, p.columns[c].missing)).collect::<Vec<_>>())
                .evidence("lowest linking Jaccard", mj)
                .support(Support::Strong, "Computed exactly from per-row missingness maps.")
                .alt("Skip logic or a protocol: these variables were only collected for some participants or conditions.")
                .alt("The variables come from a separate source, instrument or follow-up that was unavailable for these rows.")
                .alt("Coincidence, if each column is mostly missing.")
                .limit(if idx.len() == MAX_COLS { "Only the first 512 columns with missing values were compared." } else { "Columns with fewer than 5 missing values are not grouped." })
                .next("Treat this block as one structural pattern: compare the rows with and without it before imputing or excluding."),
        );
    }
}

fn degenerate(c: &ColumnProfile, out: &mut Vec<Finding>) {
    if c.rows == 0 {
        return;
    }
    if c.present == 0 {
        out.push(
            Finding::new(
                "profile.degenerate",
                V,
                &c.name,
                Category::Structure,
                Status::Observation,
                format!("'{}' has no values", c.name),
            )
            .vars([c.name.as_str()])
            .evidence("missing by marker", &c.missing_by_token)
            .support(Support::Strong, "Counted directly.")
            .next("Confirm whether the column is expected to be empty in this extract."),
        );
    } else if c.distinct == 1 && c.distinct_is_exact {
        out.push(
            Finding::new(
                "profile.degenerate",
                V,
                &c.name,
                Category::Structure,
                Status::Observation,
                format!("'{}' holds a single value", c.name),
            )
            .vars([c.name.as_str()])
            .evidence("value", c.top_values.first())
            .support(Support::Strong, "Counted directly.")
            .alt("The dataset is a filtered subset in which this variable was fixed.")
            .next("A constant variable carries no information for modelling; keep it as metadata."),
        );
    }
}

fn type_consistency(c: &ColumnProfile, out: &mut Vec<Finding>) {
    let k = &c.kinds;
    let total = k.total();
    if total == 0 || k.text == 0 {
        return;
    }
    let (kind, n) = if k.numeric() >= k.date {
        ("numeric", k.numeric())
    } else {
        ("date", k.date)
    };
    let share = n as f64 / total as f64;
    if share < 0.8 {
        return;
    }
    let censored = c.text_examples.iter().any(|e| {
        let v = e.value.trim_start();
        (v.starts_with('<') || v.starts_with('>') || v.starts_with('≤') || v.starts_with('≥'))
            && v.chars().any(|ch| ch.is_ascii_digit())
    });
    let unit_suffix = c.text_examples.iter().any(|e| {
        let v = e.value.as_bytes();
        !v.is_empty() && v[0].is_ascii_digit() && v.iter().any(|b| b.is_ascii_alphabetic())
    });
    let mut f = Finding::new("profile.type_consistency", V, &c.name, Category::TypeConsistency, Status::Suspicious, format!("'{}' is {:.1}% {kind} but {} values are not", c.name, share * 100.0, k.text))
        .vars([c.name.as_str()])
        .rows(c.text_rows.iter().copied(), k.text)
        .evidence("value kinds", k)
        .evidence("non-conforming examples", &c.text_examples)
        .support(Support::Strong, "Every value was parsed; the non-conforming values are listed.")
        .limit("Only the first few distinct non-conforming values are kept as examples.")
        .next("Decide what the non-conforming values mean before converting the column; do not coerce them to missing.");
    if censored {
        f = f.alt("Values like '<5' or '>100' are usually censored measurements (below/above a detection limit), which carry real information.");
    }
    if unit_suffix {
        f = f.alt("Values with letters after digits may carry units inline (e.g. '72kg'), possibly in more than one unit.");
    }
    f = f.alt("Free-text annotations or data-entry errors in a numeric field.");
    out.push(f);
}

fn leading_zeros(c: &ColumnProfile, out: &mut Vec<Finding>) {
    if c.leading_zero_numerals == 0 {
        return;
    }
    let all = c.kinds.integer;
    out.push(
        Finding::new("semantic.leading_zeros", V, &c.name, Category::SemanticType, Status::Observation, format!("'{}' has {} numerals with leading zeros: likely a code, not a quantity", c.name, c.leading_zero_numerals))
            .vars([c.name.as_str()])
            .evidence("numerals with leading zeros", c.leading_zero_numerals)
            .evidence("integer numerals", all)
            .evidence("top shapes", &c.shapes)
            .support(Support::Moderate, "Quantities are rarely written with leading zeros; identifiers and codes often are.")
            .alt("A fixed-width export that zero-pads numbers.")
            .limit("Converting this column to a number would destroy the leading zeros; NDUVEX keeps the raw text.")
            .next("Treat as text unless the user confirms it is a quantity."),
    );
}

fn whitespace(c: &ColumnProfile, out: &mut Vec<Finding>) {
    if c.whitespace_padded == 0 {
        return;
    }
    out.push(
        Finding::new(
            "profile.whitespace",
            V,
            &c.name,
            Category::TypeConsistency,
            Status::Observation,
            format!(
                "{} values in '{}' have leading or trailing whitespace",
                c.whitespace_padded, c.name
            ),
        )
        .vars([c.name.as_str()])
        .evidence("padded values", c.whitespace_padded)
        .support(Support::Strong, "Counted directly.")
        .limit("Values were compared after trimming for typing; the raw text is unchanged.")
        .next("Trimming is usually safe for labels and numbers; confirm for fixed-width codes."),
    );
}

fn normalise_label(s: &str) -> String {
    s.chars()
        .filter(|c| !matches!(c, ' ' | '_' | '-' | '.'))
        .flat_map(char::to_lowercase)
        .collect()
}

fn label_variants(c: &ColumnProfile, out: &mut Vec<Finding>) {
    if c.label_counts.len() < 2 || c.kinds.text == 0 {
        return;
    }
    let mut groups: BTreeMap<String, Vec<(String, u64)>> = BTreeMap::new();
    for (l, n) in &c.label_counts {
        if crate::profile::token::classify(l) == crate::profile::token::Token::Text {
            groups
                .entry(normalise_label(l))
                .or_default()
                .push((l.clone(), *n));
        }
    }
    let variants: Vec<Vec<(String, u64)>> = groups.into_values().filter(|g| g.len() > 1).collect();
    if variants.is_empty() {
        return;
    }
    out.push(
        Finding::new("harmonize.label_variants", V, &c.name, Category::TypeConsistency, Status::Suspicious, format!("'{}' has {} label groups that differ only in case, spacing or punctuation", c.name, variants.len()))
            .vars([c.name.as_str()])
            .param("normalisation", "lowercase; remove space, underscore, hyphen and full stop")
            .evidence("variant groups", &variants)
            .support(Support::Moderate, "Labels collide after a conservative normalisation; their counts are shown.")
            .alt("The variants are intentionally distinct categories (e.g. case-sensitive codes such as gene symbols).")
            .next("Confirm each group refers to one category before merging; record the mapping."),
    );
}

fn date_conventions(c: &ColumnProfile, out: &mut Vec<Finding>) {
    let Some(d) = &c.dates else { return };
    let g = |l| d.layouts.get(&l).copied().unwrap_or(0);
    let (iso, dayf, monf, amb) = (
        g(DateLayout::IsoYmd),
        g(DateLayout::DayFirst),
        g(DateLayout::MonthFirst),
        g(DateLayout::AmbiguousDmyMdy),
    );
    if dayf > 0 && monf > 0 {
        out.push(
            Finding::new("temporal.date_convention", V, &c.name, Category::TypeConsistency, Status::Suspicious, format!("'{}' mixes day-first and month-first dates", c.name))
                .vars([c.name.as_str()])
                .evidence("layouts", &d.layouts)
                .support(Support::Strong, "Some values are only valid day-first and others only month-first.")
                .alt("Records from different sites or systems with different locale settings.")
                .limit(format!("{amb} values are valid under both readings and cannot be assigned without more context."))
                .next("Find a column (site, source, entry date) that separates the conventions before parsing."),
        );
    } else if amb > 0 && dayf == 0 && monf == 0 {
        out.push(
            Finding::new("temporal.date_convention", V, &c.name, Category::TypeConsistency, Status::Undetermined, format!("Day/month order in '{}' cannot be determined from the values", c.name))
                .vars([c.name.as_str()])
                .evidence("layouts", &d.layouts)
                .support(Support::Insufficient, "No value has a day above 12, so both readings are valid everywhere.")
                .next("Ask for the convention, or check against another date column (e.g. admission precedes discharge)."),
        );
    }
    if iso > 0 && (dayf + monf + amb) > 0 {
        out.push(
            Finding::new(
                "temporal.date_format_mix",
                V,
                &c.name,
                Category::TypeConsistency,
                Status::Observation,
                format!("'{}' mixes ISO (YYYY-MM-DD) and slash-style dates", c.name),
            )
            .vars([c.name.as_str()])
            .evidence("layouts", &d.layouts)
            .support(Support::Strong, "Counted directly.")
            .next("Normalise to ISO after the day/month convention is settled."),
        );
    }
}

fn is_nines(v: f64) -> bool {
    let a = v.abs();
    a >= 9.0 && a.fract() == 0.0 && {
        let s = format!("{}", a as u64);
        s.bytes().all(|b| b == b'9')
    }
}

/// Possible placeholder values: an extreme value that repeats and sits far
/// from the rest of the distribution (e.g. -999, 9999, or 0 among values
/// around 30). Robust scale (IQR) is computed on the remaining values.
fn placeholders(c: &ColumnProfile, out: &mut Vec<Finding>) {
    let Some(n) = &c.numeric else { return };
    if !n.distinct_is_exact || n.sorted_values.len() < 4 || n.count < 20 {
        return;
    }
    let sv = &n.sorted_values;
    for (pos, neighbour_pos) in [(0usize, 1usize), (sv.len() - 1, sv.len() - 2)] {
        let (v, cnt) = sv[pos];
        let neighbour = sv[neighbour_pos].0;
        let min_count = if v == 0.0 {
            2
        } else {
            3u64.max(n.count / 1000)
        };
        if cnt < min_count {
            continue;
        }
        // Robust spread of the other values.
        let mut rest: Vec<f64> = Vec::new();
        for (i, (x, k)) in sv.iter().enumerate() {
            if i != pos {
                rest.extend(std::iter::repeat_n(*x, (*k).min(10_000) as usize));
            }
        }
        if rest.len() < 20 {
            continue;
        }
        let q1 = crate::profile::numeric::quantile_sorted(&rest, 0.25);
        let q3 = crate::profile::numeric::quantile_sorted(&rest, 0.75);
        let median = crate::profile::numeric::quantile_sorted(&rest, 0.5);
        let iqr = q3 - q1;
        let gap = (v - neighbour).abs();
        let far = iqr > 0.0 && gap > 3.0 * iqr;
        // Zero below an otherwise strictly positive variable whose smallest
        // other value is still a sizeable fraction of its median (e.g. a
        // physical length of 0 among lengths of 3 to 10).
        let isolated_zero = v == 0.0
            && pos == 0
            && neighbour > 0.0
            && median > 0.0
            && neighbour >= 0.25 * median
            && (cnt as f64) < 0.05 * n.count as f64;
        if !far && !isolated_zero {
            continue;
        }
        let nines = is_nines(v);
        let support = if nines || v == 0.0 || v == -1.0 {
            Support::Moderate
        } else {
            Support::Weak
        };
        let mut f = Finding::new("integrity.placeholder_candidate", V, &format!("{}\u{1f}{v}", c.name), Category::PlaceholderValue, Status::Suspicious, format!("Value {v} in '{}' repeats {cnt} times and sits apart from the other values", c.name))
            .vars([c.name.as_str()])
            .param("min_repeats", min_count)
            .param("gap_rule", "gap to nearest other value > 3 × IQR of the other values; or a rare zero whose nearest positive value is >= 0.25 × median")
            .evidence("median of other values", median)
            .evidence("rule matched", if far { "isolated by gap" } else { "isolated zero" })
            .evidence("value", v)
            .evidence("occurrences", cnt)
            .evidence("nearest other value", neighbour)
            .evidence("gap", gap)
            .evidence("IQR of other values", iqr)
            .evidence("all-nines pattern", nines)
            .support(support, if nines { "Repeated, isolated and in the all-nines form commonly used as a missing-value code." } else { "Repeated and isolated from the rest of the distribution; the same pattern also fits genuine values." })
            .alt("A genuine value at the edge of the range (e.g. zero at the start of an episode, a true maximum).")
            .alt("A detection or measurement limit (censoring), which carries real information.")
            .alt("A subgroup measured in different units.")
            .limit("Row indices are not yet collected for this check.")
            .next("Check this value against related variables before treating it as missing.");
        if v == 0.0 {
            f = f.alt("Zero may mean 'not recorded' in some systems, or a real zero.");
        }
        out.push(f);
    }
}

/// Identifier-named columns with repeats point to repeated measures
/// (longitudinal structure) or to duplicate entities.
fn repeated_identifiers(c: &ColumnProfile, out: &mut Vec<Finding>) {
    let Some(s) = &c.semantic else { return };
    let named_id = s.name_hints.iter().any(|h| h.suggests == "identifier");
    if !named_id || !c.distinct_is_exact || c.distinct >= c.present || c.present == 0 {
        return;
    }
    let primary = s.primary().map(|p| p.kind);
    if matches!(
        primary,
        Some(VariableKind::Binary | VariableKind::Constant | VariableKind::Date)
    ) {
        return;
    }
    let repeats = c.present - c.distinct;
    let max_per = c.top_values.first().map(|t| t.1).unwrap_or(0);
    out.push(
        Finding::new("structure.repeated_identifier", V, &c.name, Category::Structure, Status::Observation, format!("'{}' looks like an identifier but {} values repeat (up to {} rows per value)", c.name, repeats, max_per))
            .vars([c.name.as_str()])
            .evidence("present", c.present)
            .evidence("distinct", c.distinct)
            .evidence("most repeated", &c.top_values[..c.top_values.len().min(5)])
            .support(Support::Moderate, "The name suggests an identifier and the repeats are counted exactly; the reason for the repeats is not yet established.")
            .alt("Repeated measurements of the same entity (longitudinal or multi-visit data).")
            .alt("Duplicate registration of one entity.")
            .alt("The column identifies a group (site, family, batch), not an individual.")
            .next("Look for a time or visit column that orders the repeats; if present, treat the data as repeated measures."),
    );
}
