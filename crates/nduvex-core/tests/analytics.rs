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

fn tokens(src: &Source) -> Vec<String> {
    let p = profile(src, &ProfileOptions::default()).unwrap();
    p.markers.learned.iter().map(|m| m.token.clone()).collect()
}

#[test]
fn regression_and_charts_on_clinical() {
    use nduvex_core::analyse::chart::ChartData;
    use nduvex_core::analyse::{chart, regress, ChartSpec, RegressSpec};
    let src = clinical();
    let tok = tokens(&src);
    let o = IngestOptions::default();

    // Linear: labels become dummies against the most common level.
    let spec: RegressSpec = serde_json::from_value(serde_json::json!({
        "model": "linear", "outcome": "length_of_stay", "robust": true, "missing_tokens": tok,
        "predictors": [{"name": "age", "kind": "number"}, {"name": "sex", "kind": "label"}]
    }))
    .unwrap();
    let r = regress(&src, &o, &spec).unwrap();
    assert!(r.n > 1100 && r.n <= 1173, "n = {}", r.n);
    assert_eq!(r.reference, vec![("sex".to_string(), "Male".to_string())]);
    assert_eq!(r.terms.len(), 1 + 1 + 4);
    assert!(r
        .terms
        .iter()
        .all(|t| t.low <= t.estimate && t.estimate <= t.high));

    // A predictor recorded only for pregnant patients leaves one outcome value: say so plainly.
    let spec: RegressSpec = serde_json::from_value(serde_json::json!({
        "model": "logistic", "outcome": "pregnancy_status", "missing_tokens": tok,
        "predictors": [{"name": "gestational_age_weeks", "kind": "number"}]
    }))
    .unwrap();
    let e = regress(&src, &o, &spec).unwrap_err().to_string();
    assert!(e.contains("only one"), "{e}");

    // Charts: a number by group, and an epidemic curve that keeps every dated row.
    let spec: ChartSpec = serde_json::from_value(serde_json::json!({
        "x": {"name": "length_of_stay", "kind": "number"}, "group": "site", "missing_tokens": tok
    }))
    .unwrap();
    let c = chart(&src, &o, &spec).unwrap();
    assert_eq!(c.groups.len(), 3);
    let ChartData::Numbers { panels, .. } = &c.data else {
        panic!("numbers")
    };
    assert_eq!(panels.len(), 3);
    let spec: ChartSpec = serde_json::from_value(serde_json::json!({
        "x": {"name": "visit_date", "kind": "date"}, "missing_tokens": tok
    }))
    .unwrap();
    let c = chart(&src, &o, &spec).unwrap();
    let ChartData::Series { values, .. } = &c.data else {
        panic!("series")
    };
    assert_eq!(values[0].iter().sum::<f64>() as u64, c.rows_used);
    assert_eq!(c.rows_used + c.rows_left_out, 1173);
}

fn public(name: &str) -> Source {
    Source::path(
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../testdata/public")
            .join(name),
    )
}

/// PBC trial (Mayo Clinic): D-penicillamine against placebo made no
/// difference to survival. Reference: scipy.stats.logrank and ecdf.
#[test]
fn survival_on_pbc_matches_scipy() {
    use nduvex_core::analyse::{survival, SurvivalSpec};
    let src = public("pbc.csv");
    let tok = tokens(&src);
    let spec: SurvivalSpec = serde_json::from_value(serde_json::json!({
        "time": "time", "event": "status", "event_values": ["2"], "group": "trt", "missing_tokens": tok
    }))
    .unwrap();
    let r = survival(&src, &IngestOptions::default(), &spec).unwrap();
    assert_eq!(
        r.curves.len(),
        2,
        "{:?}",
        r.curves.iter().map(|c| &c.group).collect::<Vec<_>>()
    );
    assert_eq!(r.n, 312);
    let lr = r.logrank.unwrap();
    assert!(
        (lr.statistic - 0.1017054740048963).abs() < 1e-9,
        "{}",
        lr.statistic
    );
    assert!((lr.p - 0.749792518855278).abs() < 1e-9);
    let spec = SurvivalSpec {
        group: None,
        ..spec
    };
    let all = survival(&src, &IngestOptions::default(), &spec).unwrap();
    assert_eq!(all.n, 418);
    assert_eq!(all.curves[0].median, Some(3395.0));
}

/// Drive-through testing and a positive COVID result. Reference: statsmodels Table2x2.
#[test]
fn two_by_two_on_covid_testing_matches_statsmodels() {
    use nduvex_core::analyse::{epi, EpiSpec};
    let src = public("covid_testing.csv");
    let spec: EpiSpec = serde_json::from_value(serde_json::json!({
        "mode": "association", "exposure": "drive_thru_ind", "exposed": ["1"],
        "outcome": "result", "cases": ["positive"]
    }))
    .unwrap();
    let r = epi(&src, &IngestOptions::default(), &spec).unwrap();
    assert_eq!(r.table, [[479, 7508], [386, 7151]]);
    let get = |k: &str| r.measures.iter().find(|m| m.key == k).unwrap();
    assert!((get("odds_ratio").value - 1.1819271878562694).abs() < 1e-12);
    assert!((get("odds_ratio").lo - 1.0296627214200713).abs() < 1e-9);
    assert!((get("risk_ratio").value - 1.171016567725663).abs() < 1e-12);
}
