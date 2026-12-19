//! Regression checks on real public datasets that have no ground truth.
//!
//! These datasets were not designed for NDUVEX. Assertions here pin facts
//! that are documented in the datasets' own literature, so they guard
//! against regressions without pretending to be a labelled benchmark.
//! Run `scripts/fetch_public_datasets.sh` first; missing files are skipped.

use std::path::PathBuf;

use nduvex_core::findings::Status;
use nduvex_core::semantic::VariableKind;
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
    assert!(
        p.findings
            .iter()
            .all(|f| f.variables.iter().all(|v| v != "price")),
        "price is heavy-tailed but genuine"
    );
}

#[test]
fn identifiers_and_codes_in_unfamiliar_data() {
    if let Some(p) = load("covid_testing.csv") {
        let c = p.column("fake_first_name").unwrap();
        assert_ne!(
            c.semantic.as_ref().unwrap().primary().unwrap().kind,
            VariableKind::Identifier,
            "names are not identifiers"
        );
        assert!(
            !p.column("subject_id").unwrap().distinct_is_exact,
            "large cardinality must be marked approximate"
        );
    }
    if let Some(p) = load("biopsy.csv") {
        assert_eq!(
            p.column("ID")
                .unwrap()
                .semantic
                .as_ref()
                .unwrap()
                .primary()
                .unwrap()
                .kind,
            VariableKind::Identifier
        );
        assert!(p
            .findings
            .iter()
            .any(|f| f.method.id == "structure.repeated_identifier"));
    }
    if let Some(p) = load("pbc.csv") {
        let k = p
            .column("edema")
            .unwrap()
            .semantic
            .as_ref()
            .unwrap()
            .primary()
            .unwrap()
            .kind;
        assert_ne!(
            k,
            VariableKind::Proportion,
            "0/0.5/1 coded levels are not a proportion"
        );
    }
}
