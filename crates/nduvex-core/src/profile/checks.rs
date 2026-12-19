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
        leading_zeros(c, &mut out);
        whitespace(c, &mut out);
        label_variants(c, &mut out);
        date_conventions(c, &mut out);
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
        .param("missing_markers", p.markers.describe())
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
    const MIN_MISSING: u64 = 2;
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
    let pairs = (idx.len() * idx.len().saturating_sub(1) / 2).max(1);
    let level = crate::discover::ALPHA / pairs as f64;
    for a in 0..idx.len() {
        for b in a + 1..idx.len() {
            let (ca, cb) = (idx[a], idx[b]);
            let inter = p.missing_maps[ca].intersection_count(&p.missing_maps[cb]);
            let union = p.columns[ca].missing + p.columns[cb].missing - inter;
            let j = inter as f64 / union.max(1) as f64;
            // Together on most of the rows where either is missing, and far
            // more often than two independent columns would be.
            let p0 = p.columns[cb].missing as f64 / p.rows.max(1) as f64;
            let together = j > 0.5
                && crate::discover::stats::binom_sf(inter, p.columns[ca].missing, p0) <= level;
            if together {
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
        let mj = min_j.get(&r).copied().unwrap_or(1.0);
        out.push(
            Finding::new("profile.co_missingness", V, &names.join("\u{1f}"), Category::Missingness, Status::Observation, format!("{} columns are missing together on {shared_n} rows: {}", names.len(), names.join(", ")))
                .vars(names.iter().copied())
                .rows(shared.iter_ones(), shared_n)
                .param("min_missing", MIN_MISSING)
                .param("pair_rule", "missing together on most rows where either is missing (Jaccard above one half)")
                .param("test", "binomial: shared missing rows against independent columns")
                .param("alpha_family_wise", crate::discover::ALPHA)
                .param("grouping", "connected components of linked column pairs")
                .evidence("rows missing in every column of the block", shared_n)
                .evidence("missing per column", cols.iter().map(|&c| (&p.columns[c].name, p.columns[c].missing)).collect::<Vec<_>>())
                .evidence("lowest linking Jaccard", mj)
                .support(Support::Strong, "Computed exactly from per-row missingness maps.")
                .alt("Skip logic or a protocol: these variables were only collected for some participants or conditions.")
                .alt("The variables come from a separate source, instrument or follow-up that was unavailable for these rows.")
                .alt("Coincidence, if each column is mostly missing.")
                .limit(if idx.len() == MAX_COLS { "Only the first 512 columns with missing values were compared." } else { "Columns with a single missing value are not grouped." })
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

fn leading_zeros(c: &ColumnProfile, out: &mut Vec<Finding>) {
    if c.leading_zero_numerals == 0 {
        return;
    }
    let all = c.kinds.integer;
    out.push(
        Finding::new("structure.leading_zeros", V, &c.name, Category::Structure, Status::Observation, format!("'{}' has {} numerals written with leading zeros", c.name, c.leading_zero_numerals))
            .vars([c.name.as_str()])
            .evidence("numerals with leading zeros", c.leading_zero_numerals)
            .evidence("integer numerals", all)
            .evidence("top shapes", &c.shapes)
            .support(Support::Strong, "Counted directly from the written values.")
            .alt("A code or identifier whose written form matters.")
            .alt("A fixed-width export that zero-pads numbers.")
            .limit("Converting this column to a number would destroy the leading zeros; NDUVEX keeps the raw text.")
            .next("Keep the written form unless the person confirms the column is a quantity."),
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
