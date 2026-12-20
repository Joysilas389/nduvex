//! Regression checks on real public datasets that have no ground truth.
//!
//! These datasets were not designed for NDUVEX. Assertions here pin facts
//! that are documented in the datasets' own literature, so they guard
//! against regressions without pretending to be a labelled benchmark.
//! Run `scripts/fetch_public_datasets.sh` first; missing files are skipped.

use std::path::PathBuf;

use nduvex_core::findings::Status;
use nduvex_core::{profile, DatasetProfile, ProfileOptions, Source};

fn load(name: &str) -> Option<DatasetProfile> {
    let p = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../testdata/public")
        .join(name);
    if !p.exists() {
        eprintln!(
            "skipping: {} not found (run scripts/fetch_public_datasets.sh)",
            p.display()
        );
        return None;
    }
    Some(profile(&Source::path(p), &ProfileOptions::default()).unwrap())
}

/// Mayo Clinic PBC: 312 trial participants plus 106 cases who consented to
/// basic measurements only. Their missing block must be found as one unit.
#[test]
fn pbc_non_randomised_block() {
    let Some(p) = load("pbc.csv") else { return };
    let blocks: Vec<_> = p
        .findings
        .iter()
        .filter(|f| f.method.id == "profile.co_missingness")
        .collect();
    let b = blocks
        .iter()
        .find(|f| f.variables.iter().any(|v| v == "trt"))
        .expect("trt block");
    assert_eq!(b.rows_total, 106);
    for v in ["trt", "ascites", "hepato", "spiders", "alk.phos", "ast"] {
        assert!(b.variables.iter().any(|x| x == v), "{v} missing from block");
    }
}

/// ggplot2 diamonds: some stones have x, y or z = 0, a known recording
/// error (a physical dimension cannot be zero). Must be flagged, not fixed.
#[test]
fn diamonds_zero_dimensions() {
    let Some(p) = load("diamonds.csv") else {
        return;
    };
    for (col, zeros) in [("x", 8.0), ("y", 7.0), ("z", 20.0)] {
        let f = p
            .findings
            .iter()
            .find(|f| f.method.id == "integrity.placeholder_candidate" && f.variables[0] == col)
            .unwrap_or_else(|| panic!("no finding for {col}"));
        assert_eq!(f.status, Status::Suspicious);
        assert_eq!(
            f.evidence
                .iter()
                .find(|e| e.label == "occurrences")
                .unwrap()
                .value
                .as_f64(),
            Some(zeros)
        );
    }
    // Price is heavy-tailed but genuine: no value of it is called a
    // placeholder. The data's one documented artefact, the empty price band
    // between $1,454 and $1,546, is found as a gap.
    assert!(!p
        .findings
        .iter()
        .any(|f| f.method.id == "integrity.placeholder_candidate"
            && f.variables.iter().any(|v| v == "price")));
    let gap = p
        .discovery
        .separations
        .iter()
        .find(|s| s.column == "price")
        .expect("price gap");
    assert!(gap.cut > 1454.0 && gap.cut < 1546.0, "cut at {}", gap.cut);
    diamonds_row_model_flags_the_zero_dimensions(&p);
}

fn behaviour<'a>(p: &'a DatasetProfile, col: &str) -> &'a nduvex_core::discover::ColumnBehaviour {
    p.discovery
        .behaviour
        .iter()
        .find(|b| b.column == col)
        .unwrap()
}

#[test]
fn identifiers_and_codes_in_unfamiliar_data() {
    if let Some(p) = load("covid_testing.csv") {
        assert!(
            !behaviour(&p, "fake_first_name").index_like,
            "names repeat; they do not behave like a row key"
        );
        assert!(
            !p.column("subject_id").unwrap().distinct_is_exact,
            "large cardinality must be marked approximate"
        );
    }
    if let Some(p) = load("biopsy.csv") {
        // Some biopsy IDs repeat (several samples per patient); the data
        // shows this as a repeating column, not a row key.
        let id = p.column("ID").unwrap();
        assert!(id.distinct < id.present);
        assert!(!behaviour(&p, "ID").index_like);
    }
    if let Some(p) = load("pbc.csv") {
        // 0 / 0.5 / 1 coded levels sort rows into groups.
        assert!(behaviour(&p, "edema").grouping);
    }
}

/// Masked-cell prediction on diamonds: each of x and y is guessed from the
/// rest of its row. The rows it flags beyond chance are exactly the stones
/// recorded with that dimension zero.
fn diamonds_row_model_flags_the_zero_dimensions(p: &DatasetProfile) {
    for col in ["x", "y"] {
        let zeros = p
            .findings
            .iter()
            .find(|f| f.method.id == "integrity.placeholder_candidate" && f.variables[0] == col)
            .expect("zero finding");
        let mut want = zeros.rows.clone();
        want.sort_unstable();
        let m = p
            .discovery
            .models
            .iter()
            .find(|m| m.column == col)
            .unwrap_or_else(|| panic!("no row model for {col}"));
        assert!(m.significant, "{col} model not significant");
        let mut got = m.rows.clone();
        got.sort_unstable();
        assert_eq!(got, want, "{col}");
    }
}

/// PBC: the labs of the 106 non-trial cases were not collected, but they
/// exist, so the row model offers estimates, each inside its own range.
#[test]
fn pbc_missing_labs_are_estimated_with_ranges() {
    let Some(p) = load("pbc.csv") else { return };
    let m = p
        .discovery
        .models
        .iter()
        .find(|m| m.column == "copper")
        .expect("copper model");
    assert!(m.gaps_by_design.is_none());
    assert!(m.missing_cells >= 106);
    assert!(!m.suggestions.is_empty());
    for s in &m.suggestions {
        let v: f64 = s.predicted.parse().unwrap();
        let (lo, hi) = (s.low.unwrap(), s.high.unwrap());
        assert!(lo <= v && v <= hi, "{v} outside {lo}..{hi}");
    }
}
