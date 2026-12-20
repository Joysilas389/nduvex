# Runs every statistics procedure in src/code/nd_stats.py on the synthetic clinical data.
# Needs numpy, pandas, scipy, statsmodels, matplotlib: python3 web/tests/stats_smoke.py
import sys, json, traceback, warnings
sys.path.insert(0, __import__("os").path.join(__import__("os").path.dirname(__file__), "..", "src", "code"))
import matplotlib; matplotlib.use("Agg")
import numpy as np, pandas as pd
from nd_stats import *
df = pd.read_csv(__import__("os").path.join(__import__("os").path.dirname(__file__), "..", "..", "testdata", "clinical.csv"))
rng = np.random.default_rng(0)
df["sex2"] = df["sex"].str.lower()
df["r1"] = rng.integers(1, 4, len(df)); df["r2"] = np.where(rng.random(len(df)) < .8, df["r1"], rng.integers(1, 4, len(df))); df["r3"] = df["r1"]
df["i1"] = rng.normal(size=len(df)); df["i2"] = df["i1"] + rng.normal(scale=.7, size=len(df)); df["i3"] = df["i1"] + rng.normal(scale=.9, size=len(df))
df["adm"] = (df["length_of_stay"] > 5).astype(int)
df["died"] = (rng.random(len(df)) < .3).astype(int)
df["count"] = rng.poisson(2, len(df))
meta = pd.DataFrame({"study": list("ABCDE"), "or": [1.2, 0.8, 1.5, 1.1, 1.9], "lo": [0.9, 0.5, 1.0, 0.7, 1.1], "hi": [1.6, 1.3, 2.2, 1.7, 3.3]})
calls = {
 "descriptives": lambda: descriptives(df, ["age", "hemoglobin", "weight_kg"]),
 "descr_by": lambda: descriptives(df, ["age"], by="sex2"),
 "freq": lambda: frequencies(df, "site"),
 "normality": lambda: normality(df, "age", by="site"),
 "crosstab": lambda: crosstab(df, "sex2", "site"),
 "crosstab22": lambda: crosstab(df, "sex2", "adm"),
 "mcnemar": lambda: mcnemar_test(df.assign(a=df.adm, b=df.died), "a", "b"),
 "cochran": lambda: cochran_q(df.assign(c=(df.age > 50).astype(int)), ["adm", "died", "c"]),
 "gof": lambda: chisq_gof(df, "site"),
 "binom": lambda: binomial_test(df, "sex2", "female"),
 "t1": lambda: ttest_one(df, "age", 50),
 "tind": lambda: ttest_ind(df, "age", "sex2"),
 "tpair": lambda: ttest_paired(df, "i1", "i2"),
 "anova": lambda: anova_oneway(df, "age", "site"),
 "anova_b": lambda: anova_oneway(df, "age", "site", posthoc="bonferroni"),
 "anova2": lambda: anova_factorial(df, "systolic_bp", ["sex2", "site"]),
 "ancova3": lambda: anova_factorial(df, "systolic_bp", ["site"], covariates=["age"], typ=3),
 "rm": lambda: anova_rm(df.groupby("patient_id").head(3).assign(v=lambda x: x.groupby("patient_id").cumcount()), "patient_id", "v", "systolic_bp"),
 "mw": lambda: mann_whitney(df, "age", "sex2"),
 "wsr": lambda: wilcoxon_signed(df, "i1", "i2"),
 "kw": lambda: kruskal_wallis(df, "age", "site"),
 "friedman": lambda: friedman(df, ["i1", "i2", "i3"]),
 "corr": lambda: correlations(df, ["age", "systolic_bp", "hemoglobin", "weight_kg"]),
 "corr_s": lambda: correlations(df, ["age", "systolic_bp"], "spearman"),
 "pcorr": lambda: partial_correlation(df, "age", "systolic_bp", ["hemoglobin"]),
 "lin": lambda: linear_regression(df, "systolic_bp", ["age", "sex2", "weight_kg"], categorical=["sex2"]),
 "logit": lambda: logistic_regression(df, "adm", ["age", "sex2"], categorical=["sex2"]),
 "ordinal": lambda: ordinal_regression(df, "r1", ["age", "sex2"], categorical=["sex2"]),
 "mnl": lambda: multinomial_regression(df, "site", ["age"]),
 "pois": lambda: count_regression(df, "count", ["age"]),
 "nb": lambda: count_regression(df, "count", ["age"], family="negbin"),
 "qr": lambda: quantile_regression(df, "systolic_bp", ["age"]),
 "mixed": lambda: mixed_model(df, "systolic_bp", ["age"], "patient_id"),
 "gee": lambda: gee_model(df, "adm", ["age"], "patient_id", family="binomial"),
 "km": lambda: kaplan_meier(df, "length_of_stay", "died", group="site"),
 "cox": lambda: cox_regression(df, "length_of_stay", "died", ["age", "sex2"], categorical=["sex2"]),
 "alpha": lambda: cronbach_alpha(df, ["i1", "i2", "i3"]),
 "kappa": lambda: kappa(df, "r1", "r2"),
 "wkappa": lambda: kappa(df, "r1", "r2", weights="linear"),
 "fleiss": lambda: fleiss(df, ["r1", "r2", "r3"]),
 "icc": lambda: icc(df, ["i1", "i2", "i3"]),
 "ba": lambda: bland_altman(df, "i1", "i2"),
 "pca": lambda: pca(df, ["i1", "i2", "i3", "age", "systolic_bp"]),
 "fa": lambda: factor_analysis(df, ["i1", "i2", "i3", "age", "systolic_bp"], factors=2),
 "km_c": lambda: kmeans_cluster(df, ["age", "systolic_bp"], 3),
 "hc": lambda: hierarchical_cluster(df.head(100), ["age", "systolic_bp"], 3),
 "roc": lambda: roc_curve(df, "age", "adm"),
 "diag": lambda: diagnostic_2x2(df.assign(t=(df.age > 60).astype(int)), "t", "adm"),
 "mh": lambda: mantel_haenszel(df, "sex2", "adm", "site"),
 "trend": lambda: trend_test(df, "r1", "adm"),
 "meta": lambda: meta_analysis(meta, "or", ci_low="lo", ci_high="hi", label="study", log_scale=True),
 "power": lambda: power_analysis("ttest", 0.5),
 "power_a": lambda: power_analysis("anova", 0.25, groups=3),
}
only = sys.argv[1:]
for k, f in calls.items():
    if only and k not in only: continue
    try:
        with warnings.catch_warnings(record=True) as w:
            warnings.simplefilter("always")
            r = f()
        j = json.dumps(r.to_json())
        print("OK  ", k, len(j), "warn:", len(w) and str(w[0].message)[:80])
        if only: print(json.dumps(r.to_json(), indent=1)[:3000])
    except Exception as e:
        print("FAIL", k, type(e).__name__, str(e)[:200]); traceback.print_exc(limit=-2) if only else None
