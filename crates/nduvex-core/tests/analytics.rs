//! The analytics studio's tests agree with SciPy on the clinical test set.
//! Reference values: scipy.stats.kruskal and chi2_contingency(correction=False).

use std::path::PathBuf;

use nduvex_core::analyse::compare::Row;
use nduvex_core::analyse::{compare, CompareSpec};
use nduvex_core::{profile, IngestOptions, ProfileOptions, Source};

fn clinical() -> Source {
    Source::path(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../testdata/clinical.csv"))
}

#[test]
fn table_one_by_site_matches_scipy() {
    let src = clinical();
    let p = profile(&src, &ProfileOptions::default()).unwrap();
    let spec = CompareSpec {
        group: "site".into(),
        numbers: vec!["age".into()],
        labels: vec!["sex".into()],
        missing_tokens: p.markers.learned.iter().map(|m| m.token.clone()).collect(),
    };
    let c = compare(&src, &IngestOptions::default(), &spec).unwrap();
    assert_eq!(c.groups.len(), 3);
    assert_eq!(c.groups.iter().map(|g| g.n).sum::<u64>(), 1173);
    let Row::Number {
        test,
        display,
        groups,
        ..
    } = &c.rows[0]
    else {
        panic!("age")
    };
    assert_eq!(groups.iter().map(|g| g.n).sum::<u64>(), 1173);
    // Age is skewed, so the rank test leads.
    assert_eq!(display, "median_iqr");
    let t = test.as_ref().unwrap();
    assert_eq!(t.name, "Kruskal–Wallis test");
    assert!((t.statistic - 16.255378613).abs() < 1e-6, "{t:?}");
    assert!((t.p - 0.000295249644).abs() < 1e-9);
    let Row::Label { test, levels, .. } = &c.rows[1] else {
        panic!("sex")
    };
    assert_eq!(levels.len(), 5);
    let t = test.as_ref().unwrap();
    assert_eq!(t.df, vec![8.0]);
    assert!((t.statistic - 9.346511222).abs() < 1e-6, "{t:?}");
    assert!((t.p - 0.313913046).abs() < 1e-6);
}

#[test]
fn too_many_groups_is_refused() {
    let spec = CompareSpec {
        group: "patient_id".into(),
        numbers: vec!["age".into()],
        ..Default::default()
    };
    let e = compare(&clinical(), &IngestOptions::default(), &spec).unwrap_err();
    assert!(e
        .to_string()
        .contains("does not split the rows into groups"));
}
