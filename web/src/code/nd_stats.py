"""NDUVEX statistics procedures.

Each procedure takes the working DataFrame and the researcher's choices, runs a validated
routine from SciPy or statsmodels, and returns a Report: titled tables with notes, plain
sentences that state the result, and any figures (drawn with matplotlib and captured by the
notebook). Analyses use complete cases for the variables involved and say how many rows that
left. Nothing here invents a number: every value comes from the library call that made it.
"""
import math
import warnings

import numpy as np
import pandas as pd
from scipy import stats

warnings.filterwarnings("ignore", category=FutureWarning)


# ---------------------------------------------------------------------------- output

class Report:
    _nd_report = True

    def __init__(self, title, method=""):
        self.title = title
        self.method = method
        self.blocks = []

    def table(self, title, columns, rows, note=None):
        self.blocks.append({"kind": "table", "title": title, "columns": [str(c) for c in columns],
                            "rows": [[cell(v) for v in r] for r in rows], "note": note})
        return self

    def frame(self, title, frame, note=None, index=True):
        f = frame.reset_index() if index else frame
        return self.table(title, list(f.columns), f.itertuples(index=False, name=None), note)

    def text(self, s):
        self.blocks.append({"kind": "text", "text": s})
        return self

    def warn(self, s):
        self.blocks.append({"kind": "warn", "text": s})
        return self

    def to_json(self):
        return {"title": self.title, "method": self.method, "blocks": self.blocks}

    def __repr__(self):
        return f"<Report {self.title}>"


def cell(v):
    if v is None:
        return ""
    if isinstance(v, (bool, np.bool_)):
        return "Yes" if v else "No"
    if isinstance(v, (int, np.integer)):
        return f"{int(v):,}" if abs(int(v)) >= 10000 else str(int(v))
    if isinstance(v, (float, np.floating)):
        x = float(v)
        if math.isnan(x):
            return ""
        if math.isinf(x):
            return "∞" if x > 0 else "−∞"
        if x != 0 and (abs(x) < 0.001 or abs(x) >= 1e6):
            return f"{x:.3g}"
        return f"{x:.3f}"
    return str(v)


def p_fmt(p):
    if p is None or (isinstance(p, float) and math.isnan(p)):
        return ""
    return "<0.001" if p < 0.001 else f"{p:.3f}"


def p_text(p):
    return "p < 0.001" if p < 0.001 else f"p = {p:.3f}"


def ci_fmt(lo, hi, d=2):
    return f"{lo:.{d}f} to {hi:.{d}f}"


# ---------------------------------------------------------------------------- data helpers

def prepare(df, missing=()):
    """A copy of the data with the dataset's own missing-value codes (such as -999 or ".") set to missing."""
    if not missing:
        return df
    d = df.copy()
    toks = {str(t).strip() for t in missing}
    nums = set()
    for t in toks:
        try:
            nums.add(float(t))
        except ValueError:
            pass
    for c in d.columns:
        s = d[c]
        if pd.api.types.is_numeric_dtype(s):
            if nums:
                d[c] = s.mask(s.isin(nums))
        else:
            m = s.astype(str).str.strip().isin(toks)
            if m.any():
                s2 = s.mask(m)
                conv = pd.to_numeric(s2, errors="coerce")
                d[c] = conv if conv.notna().sum() == s2.notna().sum() else s2
    return d


def num(df, col):
    return pd.to_numeric(df[col], errors="coerce")


def complete(df, cols, numeric=(), rep=None):
    """Rows complete for cols, with the numeric ones coerced. Says how many were left out."""
    d = df[list(dict.fromkeys(cols))].copy()
    for c in d.columns:
        # Whole-number codes read as floats (because of missing values) show as 1, not 1.0.
        if c not in numeric and pd.api.types.is_float_dtype(d[c]):
            v = d[c].dropna()
            if len(v) and (v == v.round()).all():
                d[c] = d[c].astype("Int64")
    for c in numeric:
        raw = d[c]
        d[c] = pd.to_numeric(raw, errors="coerce")
        bad = int((d[c].isna() & raw.notna() & (raw.astype(str).str.strip() != "")).sum())
        if bad and rep is not None:
            rep.warn(f"{bad} value(s) in {c} are not numbers and were treated as missing.")
    n0 = len(d)
    d = d.dropna()
    if rep is not None and len(d) < n0:
        rep.text(f"Complete cases: {len(d)} of {n0} rows ({n0 - len(d)} with missing values left out).")
    return d


def q(c):
    """Quote a column name for a model formula."""
    return 'Q("' + str(c).replace("\\", "\\\\").replace('"', '\\"') + '")'


def term(c, categorical=False):
    return f"C({q(c)})" if categorical else q(c)


def is_categorical(s):
    return not pd.api.types.is_numeric_dtype(s) or s.nunique(dropna=True) <= 2


def mean_ci(x, level=0.95):
    x = np.asarray(x, float)
    n = len(x)
    m = x.mean()
    if n < 2:
        return m, float("nan"), float("nan")
    se = x.std(ddof=1) / math.sqrt(n)
    t = stats.t.ppf(0.5 + level / 2, n - 1)
    return m, m - t * se, m + t * se


def wilson(k, n, z=1.959963984540054):
    if n == 0:
        return float("nan"), float("nan")
    p = k / n
    d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return c - h, c + h


def plt():
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as p
    p.rcParams.update({"figure.dpi": 110, "font.size": 9, "axes.spines.top": False, "axes.spines.right": False})
    return p


# ---------------------------------------------------------------------------- descriptives

def descriptives(df, variables, by=None):
    r = Report("Descriptive statistics", "Summary statistics for numeric variables, with the 95% confidence interval of the mean.")
    groups = [(None, df)] if not by else [(g, d) for g, d in df.groupby(by, dropna=True)]
    rows = []
    for g, d in groups:
        for v in variables:
            x = num(d, v).dropna()
            n = len(x)
            if n == 0:
                rows.append(([g] if by else []) + [v, 0] + [None] * 11)
                continue
            m, lo, hi = mean_ci(x)
            q1, med, q3 = np.percentile(x, [25, 50, 75])
            rows.append(([g] if by else []) + [v, n, int(d[v].isna().sum()), m, x.std(ddof=1) if n > 1 else float("nan"), lo, hi, med, q1, q3, x.min(), x.max(),
                                              stats.skew(x, bias=False) if n > 2 else float("nan"), stats.kurtosis(x, bias=False) if n > 3 else float("nan")])
    cols = ([by] if by else []) + ["Variable", "N", "Missing", "Mean", "SD", "95% CI low", "95% CI high", "Median", "Q1", "Q3", "Min", "Max", "Skewness", "Excess kurtosis"]
    r.table("Descriptive statistics", cols, rows, "Skewness and kurtosis are bias-corrected sample estimates; kurtosis is reported as excess over the normal (0).")
    return r


def frequencies(df, variable, sort="count"):
    r = Report(f"Frequencies: {variable}")
    s = df[variable]
    counts = s.value_counts(dropna=False)
    if sort == "value":
        counts = counts.sort_index()
    n = len(s)
    valid = int(s.notna().sum())
    rows, cum = [], 0.0
    for k, c in counts.items():
        missing = pd.isna(k)
        vp = None if missing else 100 * c / valid
        if not missing:
            cum += vp
        rows.append(["(missing)" if missing else k, int(c), 100 * c / n, vp, None if missing else cum])
    r.table(f"Frequencies of {variable}", ["Value", "Count", "Percent", "Valid percent", "Cumulative percent"], rows,
            f"N = {n}; valid = {valid}; missing = {n - valid}.")
    if counts.size <= 25:
        p = plt()
        fig, ax = p.subplots(figsize=(6, max(2, 0.3 * counts.size + 1)))
        c2 = counts[counts.index.notna()].iloc[::-1]
        ax.barh([str(i) for i in c2.index], c2.values, color="#1b64be")
        ax.set_xlabel("Count")
        ax.set_title(variable)
    return r


def normality(df, variable, by=None):
    from statsmodels.stats.diagnostic import lilliefors
    r = Report(f"Normality: {variable}", "Shapiro–Wilk and Lilliefors (Kolmogorov–Smirnov) tests, with skewness, kurtosis and a normal Q–Q plot.")
    groups = [("All", df)] if not by else [(g, d) for g, d in df.groupby(by)]
    rows = []
    p = plt()
    fig, axes = p.subplots(1, len(groups), figsize=(min(4 * len(groups), 12), 3.4), squeeze=False)
    for i, (g, d) in enumerate(groups):
        x = num(d, variable).dropna().to_numpy()
        if len(x) < 3:
            rows.append([g, len(x)] + [None] * 6)
            continue
        sw = stats.shapiro(x if len(x) <= 5000 else np.random.default_rng(1).choice(x, 5000, replace=False))
        ks, kp = lilliefors(x, dist="norm")
        rows.append([g, len(x), sw.statistic, p_fmt(sw.pvalue), ks, p_fmt(kp), stats.skew(x, bias=False), stats.kurtosis(x, bias=False)])
        stats.probplot(x, dist="norm", plot=axes[0][i])
        axes[0][i].set_title(str(g))
    r.table("Tests of normality", ["Group", "N", "Shapiro–Wilk W", "p", "Lilliefors D", "p", "Skewness", "Excess kurtosis"], rows,
            "A small p suggests the data are not normal. With large samples tiny departures are significant; judge the Q–Q plot as well. Shapiro–Wilk uses a random 5,000 values when N is larger.")
    return r


def crosstab(df, row, col, exact=False):
    r = Report(f"Crosstab: {row} by {col}", "Contingency table with Pearson chi-square, likelihood-ratio chi-square, Fisher's exact test where possible and Cramér's V.")
    d = complete(df, [row, col], rep=r)
    t = pd.crosstab(d[row], d[col])
    rows = []
    for k in t.index:
        tot = t.loc[k].sum()
        rows.append([k] + [f"{int(t.loc[k, c])} ({100 * t.loc[k, c] / tot:.1f}%)" for c in t.columns] + [int(tot)])
    rows.append(["Total"] + [int(t[c].sum()) for c in t.columns] + [int(t.values.sum())])
    r.table(f"{row} × {col}", [row] + [str(c) for c in t.columns] + ["Total"], rows, "Cells show count (row percent).")
    if t.shape[0] < 2 or t.shape[1] < 2:
        return r.warn("At least two categories are needed in each variable for a test.")
    chi2, p, dof, exp = stats.chi2_contingency(t, correction=False)
    g2, gp, _, _ = stats.chi2_contingency(t, correction=False, lambda_="log-likelihood")
    n = t.values.sum()
    v = math.sqrt(chi2 / (n * (min(t.shape) - 1)))
    low = (exp < 5).sum()
    tests = [["Pearson chi-square", chi2, dof, p_fmt(p)], ["Likelihood ratio", g2, dof, p_fmt(gp)]]
    if t.shape == (2, 2):
        yc, yp, _, _ = stats.chi2_contingency(t, correction=True)
        tests.append(["Continuity-corrected (Yates)", yc, 1, p_fmt(yp)])
        odds, fp = stats.fisher_exact(t.values)
        tests.append(["Fisher's exact (two-sided)", None, None, p_fmt(fp)])
    tests.append(["Cramér's V", v, None, None])
    r.table("Tests of association", ["Test", "Value", "df", "p"], tests,
            f"{low} of {exp.size} cells ({100 * low / exp.size:.0f}%) have an expected count below 5." + (" Prefer Fisher's exact test." if low and t.shape == (2, 2) else ""))
    if t.shape == (2, 2):
        from statsmodels.stats.contingency_tables import Table2x2
        tt = Table2x2(t.values)
        lo, hi = tt.oddsratio_confint()
        rlo, rhi = tt.riskratio_confint()
        r.table("Effect sizes (first row and first column as reference levels of comparison)", ["Measure", "Estimate", "95% CI"],
                [["Odds ratio", tt.oddsratio, ci_fmt(lo, hi)], ["Risk ratio", tt.riskratio, ci_fmt(rlo, rhi)]],
                f"Odds ratio compares the odds of '{t.columns[0]}' in '{t.index[0]}' with '{t.index[1]}'.")
    r.text(f"The association between {row} and {col}: χ²({dof}) = {chi2:.2f}, {p_text(p)}, Cramér's V = {v:.2f}.")
    return r


def mcnemar_test(df, a, b):
    from statsmodels.stats.contingency_tables import mcnemar
    r = Report(f"McNemar test: {a} vs {b}", "Paired proportions: the same subjects classified twice.")
    d = complete(df, [a, b], rep=r)
    t = pd.crosstab(d[a], d[b])
    r.frame(f"{a} (rows) × {b} (columns)", t)
    if t.shape != (2, 2):
        return r.warn("McNemar's test needs two categories in each variable.")
    ex = mcnemar(t.values, exact=True)
    asy = mcnemar(t.values, exact=False, correction=True)
    r.table("Test", ["Version", "Statistic", "p"], [["Exact (binomial)", ex.statistic, p_fmt(ex.pvalue)], ["Chi-square, continuity-corrected", asy.statistic, p_fmt(asy.pvalue)]])
    return r


def cochran_q(df, variables):
    from statsmodels.stats.contingency_tables import cochrans_q
    r = Report("Cochran's Q", "Three or more paired binary measurements on the same subjects.")
    d = complete(df, variables, rep=r)
    x = np.column_stack([pd.factorize(d[v], sort=True)[0] for v in variables])
    if x.max() > 1:
        return r.warn("Each variable must have exactly two categories.")
    res = cochrans_q(x)
    r.table("Test", ["Q", "df", "p"], [[res.statistic, res.df, p_fmt(res.pvalue)]])
    r.table("Proportion in the second category", ["Variable", "Proportion"], [[v, x[:, i].mean()] for i, v in enumerate(variables)])
    return r


def chisq_gof(df, variable, expected=None):
    r = Report(f"Chi-square goodness of fit: {variable}")
    counts = df[variable].dropna().value_counts().sort_index()
    k = len(counts)
    exp = np.full(k, counts.sum() / k) if not expected else np.asarray(expected, float) / np.sum(expected) * counts.sum()
    chi2, p = stats.chisquare(counts.values, exp)
    r.table("Observed and expected", ["Category", "Observed", "Expected"], [[c, int(o), e] for c, o, e in zip(counts.index, counts.values, exp)])
    r.table("Test", ["χ²", "df", "p"], [[chi2, k - 1, p_fmt(p)]], "Expected counts are equal unless proportions were given.")
    return r


def binomial_test(df, variable, success, p0=0.5):
    r = Report(f"Binomial test: {variable}")
    s = df[variable].dropna().astype(str)
    k, n = int((s == str(success)).sum()), len(s)
    res = stats.binomtest(k, n, p0)
    lo, hi = res.proportion_ci(method="wilson")
    r.table("Test", ["Category", "Count", "N", "Proportion", "95% CI (Wilson)", "Test proportion", "p (two-sided)"],
            [[success, k, n, k / n, ci_fmt(lo, hi, 3), p0, p_fmt(res.pvalue)]])
    return r


# ---------------------------------------------------------------------------- compare means

def ttest_one(df, variable, mu=0.0):
    r = Report(f"One-sample t-test: {variable}")
    x = num(df, variable).dropna()
    t, p = stats.ttest_1samp(x, mu)
    m, lo, hi = mean_ci(x - mu)
    d = (x.mean() - mu) / x.std(ddof=1)
    r.table("Test", ["N", "Mean", "SD", "Test value", "Mean difference", "95% CI", "t", "df", "p", "Cohen's d"],
            [[len(x), x.mean(), x.std(ddof=1), mu, m, ci_fmt(lo, hi), t, len(x) - 1, p_fmt(p), d]])
    r.text(f"The mean of {variable} ({x.mean():.2f}) differed from {mu} by {m:.2f} (95% CI {lo:.2f} to {hi:.2f}); t({len(x) - 1}) = {t:.2f}, {p_text(p)}.")
    return r


def _two_groups(d, group):
    levels = list(pd.unique(d[group]))
    if len(levels) != 2:
        raise ValueError(f"{group} must have exactly two groups here; it has {len(levels)}: {', '.join(map(str, levels[:8]))}.")
    try:
        levels = sorted(levels)
    except TypeError:
        pass
    return levels


def ttest_ind(df, variable, group):
    r = Report(f"Independent-samples t-test: {variable} by {group}", "Student's and Welch's t-tests, Levene's test for equal variances, and Hedges' g.")
    d = complete(df, [variable, group], numeric=[variable], rep=r)
    a_lab, b_lab = _two_groups(d, group)
    a = d.loc[d[group] == a_lab, variable]
    b = d.loc[d[group] == b_lab, variable]
    r.table("Group statistics", [group, "N", "Mean", "SD", "SE"], [[g, len(x), x.mean(), x.std(ddof=1), x.std(ddof=1) / math.sqrt(len(x))] for g, x in ((a_lab, a), (b_lab, b))])
    lev = stats.levene(a, b, center="median")
    rows = []
    for name, eq in (("Equal variances assumed (Student)", True), ("Equal variances not assumed (Welch)", False)):
        res = stats.ttest_ind(a, b, equal_var=eq)
        ci = res.confidence_interval()
        rows.append([name, res.statistic, res.df, p_fmt(res.pvalue), a.mean() - b.mean(), ci_fmt(ci.low, ci.high)])
    na, nb = len(a), len(b)
    sp = math.sqrt(((na - 1) * a.var(ddof=1) + (nb - 1) * b.var(ddof=1)) / (na + nb - 2))
    dd = (a.mean() - b.mean()) / sp
    g = dd * (1 - 3 / (4 * (na + nb) - 9))
    se_g = math.sqrt((na + nb) / (na * nb) + g * g / (2 * (na + nb)))
    r.table("t-tests", ["", "t", "df", "p", "Mean difference", "95% CI"], rows,
            f"Levene's test (median-centred): F = {lev.statistic:.2f}, {p_text(lev.pvalue)}. Welch's test does not assume equal variances and is the safer default.")
    r.table("Effect size", ["Measure", "Value", "95% CI"], [["Cohen's d", dd, None], ["Hedges' g", g, ci_fmt(g - 1.96 * se_g, g + 1.96 * se_g)]])
    w = stats.ttest_ind(a, b, equal_var=False)
    wci = w.confidence_interval()
    r.text(f"Mean {variable} was {a.mean():.2f} (SD {a.std(ddof=1):.2f}) in {a_lab} and {b.mean():.2f} (SD {b.std(ddof=1):.2f}) in {b_lab}; "
           f"difference {a.mean() - b.mean():.2f} (95% CI {wci.low:.2f} to {wci.high:.2f}), Welch t({w.df:.1f}) = {w.statistic:.2f}, {p_text(w.pvalue)}, Hedges' g = {g:.2f}.")
    return r


def ttest_paired(df, a, b):
    r = Report(f"Paired t-test: {a} vs {b}")
    d = complete(df, [a, b], numeric=[a, b], rep=r)
    diff = d[a] - d[b]
    res = stats.ttest_rel(d[a], d[b])
    ci = res.confidence_interval()
    dz = diff.mean() / diff.std(ddof=1)
    r.table("Paired statistics", ["Variable", "N", "Mean", "SD"], [[v, len(d), d[v].mean(), d[v].std(ddof=1)] for v in (a, b)])
    r.table("Test", ["Mean difference", "SD of difference", "95% CI", "t", "df", "p", "Cohen's dz"],
            [[diff.mean(), diff.std(ddof=1), ci_fmt(ci.low, ci.high), res.statistic, res.df, p_fmt(res.pvalue), dz]],
            f"Correlation between {a} and {b}: r = {stats.pearsonr(d[a], d[b])[0]:.2f}.")
    r.text(f"The mean difference {a} − {b} was {diff.mean():.2f} (95% CI {ci.low:.2f} to {ci.high:.2f}); t({res.df}) = {res.statistic:.2f}, {p_text(res.pvalue)}.")
    return r


def anova_oneway(df, variable, group, posthoc="tukey"):
    from statsmodels.stats.multicomp import pairwise_tukeyhsd
    from statsmodels.stats.oneway import anova_oneway as welch
    r = Report(f"One-way ANOVA: {variable} by {group}", "Classical and Welch one-way ANOVA, Levene's test, eta squared and post hoc comparisons.")
    d = complete(df, [variable, group], numeric=[variable], rep=r)
    gs = [(g, x[variable].to_numpy()) for g, x in d.groupby(group)]
    if len(gs) < 2:
        return r.warn("At least two groups are needed.")
    r.table("Group statistics", [group, "N", "Mean", "SD", "95% CI of mean"], [[g, len(x), x.mean(), x.std(ddof=1), ci_fmt(*mean_ci(x)[1:])] for g, x in gs])
    f, p = stats.f_oneway(*[x for _, x in gs])
    k, n = len(gs), len(d)
    grand = d[variable].mean()
    ssb = sum(len(x) * (x.mean() - grand) ** 2 for _, x in gs)
    sst = ((d[variable] - grand) ** 2).sum()
    eta = ssb / sst
    omega = (ssb - (k - 1) * (sst - ssb) / (n - k)) / (sst + (sst - ssb) / (n - k))
    w = welch(d[variable], d[group], use_var="unequal")
    lev = stats.levene(*[x for _, x in gs], center="median")
    r.table("ANOVA", ["Source", "Sum of squares", "df", "Mean square", "F", "p"],
            [["Between groups", ssb, k - 1, ssb / (k - 1), f, p_fmt(p)], ["Within groups", sst - ssb, n - k, (sst - ssb) / (n - k), None, None], ["Total", sst, n - 1, None, None, None]],
            f"η² = {eta:.3f}; ω² = {omega:.3f}. Welch's ANOVA: F({w.df_num:.0f}, {w.df_denom:.1f}) = {w.statistic:.2f}, {p_text(w.pvalue)}. Levene: F = {lev.statistic:.2f}, {p_text(lev.pvalue)}.")
    if posthoc == "tukey":
        tk = pairwise_tukeyhsd(d[variable], d[group].astype(str))
        res = tk.summary().data
        r.table("Tukey HSD post hoc comparisons", ["Group 1", "Group 2", "Mean difference (2 − 1)", "Adjusted p", "95% CI low", "95% CI high", "Reject H0"], res[1:])
    elif posthoc in ("bonferroni", "holm"):
        from statsmodels.stats.multitest import multipletests
        pairs, ps = [], []
        for i in range(k):
            for j in range(i + 1, k):
                t = stats.ttest_ind(gs[i][1], gs[j][1], equal_var=False)
                pairs.append([gs[i][0], gs[j][0], gs[i][1].mean() - gs[j][1].mean(), t.statistic])
                ps.append(t.pvalue)
        adj = multipletests(ps, method=posthoc)[1]
        r.table(f"Pairwise Welch t-tests, {posthoc.title()}-adjusted", ["Group 1", "Group 2", "Mean difference", "t", "Raw p", "Adjusted p"],
                [pr + [p_fmt(a), p_fmt(b)] for pr, a, b in zip(pairs, ps, adj)])
    r.text(f"{variable} differed across {group} groups: F({k - 1}, {n - k}) = {f:.2f}, {p_text(p)}, η² = {eta:.2f}.")
    return r


def anova_factorial(df, variable, factors, covariates=(), interactions=True, typ=2):
    import statsmodels.formula.api as smf
    from statsmodels.stats.anova import anova_lm
    kind = "ANCOVA" if covariates else ("Two-way ANOVA" if len(factors) == 2 else "Factorial ANOVA")
    r = Report(f"{kind}: {variable}", f"General linear model with Type {typ} sums of squares and partial eta squared.")
    d = complete(df, [variable, *factors, *covariates], numeric=[variable, *covariates], rep=r)
    fx = [term(f, True) for f in factors]
    rhs = (" * ".join(fx) if interactions else " + ".join(fx)) + "".join(" + " + q(c) for c in covariates)
    if typ == 3:
        fx = [f"C({q(f)}, Sum)" for f in factors]
        rhs = (" * ".join(fx) if interactions else " + ".join(fx)) + "".join(" + " + q(c) for c in covariates)
    m = smf.ols(f"{q(variable)} ~ {rhs}", data=d).fit()
    a = anova_lm(m, typ=typ)
    ss_err = a.loc["Residual", "sum_sq"]
    rows = []
    for name, row in a.iterrows():
        pe = None if name == "Residual" else row["sum_sq"] / (row["sum_sq"] + ss_err)
        rows.append([clean_term(name), row["sum_sq"], row["df"], row["sum_sq"] / row["df"], row.get("F"), p_fmt(row.get("PR(>F)")) if name != "Residual" else "", pe])
    r.table("Tests of between-subjects effects", ["Source", "Sum of squares", "df", "Mean square", "F", "p", "Partial η²"], rows,
            f"R² = {m.rsquared:.3f}, adjusted R² = {m.rsquared_adj:.3f}, N = {int(m.nobs)}.")
    if covariates:
        r.text("Adjusted means hold covariates at their means; check homogeneity of regression slopes by adding a factor × covariate term in the Code studio if needed.")
    return r


def clean_term(t):
    import re
    t = re.sub(r'C\(Q\("((?:[^"\\]|\\.)*)"\)(?:, Sum)?\)', r"\1", t)
    t = re.sub(r'Q\("((?:[^"\\]|\\.)*)"\)', r"\1", t)
    t = re.sub(r"\[[TS]\.([^\]]*)\]", r" = \1", t)
    return t.replace(":", " × ")


def anova_rm(df, subject, within, variable):
    from statsmodels.stats.anova import AnovaRM
    r = Report(f"Repeated-measures ANOVA: {variable}", "Within-subject ANOVA (long format: one row per subject and condition).")
    d = complete(df, [subject, within, variable], numeric=[variable], rep=r)
    counts = d.groupby(subject)[within].nunique()
    keep = counts[counts == d[within].nunique()].index
    if len(keep) < len(counts):
        r.warn(f"{len(counts) - len(keep)} subject(s) without every level of {within} were left out.")
    d = d[d[subject].isin(keep)]
    d = d.groupby([subject, within], as_index=False)[variable].mean()
    res = AnovaRM(d, variable, subject, within=[within]).fit()
    t = res.anova_table
    r.table("Within-subjects effect", ["Source", "F", "Num df", "Den df", "p"], [[within, t.iloc[0, 0], t.iloc[0, 1], t.iloc[0, 2], p_fmt(t.iloc[0, 3])]],
            "Sphericity is assumed; with more than two levels check it, or use the mixed model procedure, which does not need it.")
    r.frame("Means by condition", d.groupby(within)[variable].agg(["count", "mean", "std"]).rename(columns={"count": "N", "mean": "Mean", "std": "SD"}))
    return r


# ---------------------------------------------------------------------------- nonparametric

def mann_whitney(df, variable, group):
    r = Report(f"Mann–Whitney U test: {variable} by {group}")
    d = complete(df, [variable, group], numeric=[variable], rep=r)
    a_lab, b_lab = _two_groups(d, group)
    a = d.loc[d[group] == a_lab, variable]
    b = d.loc[d[group] == b_lab, variable]
    u, p = stats.mannwhitneyu(a, b, alternative="two-sided")
    rb = 1 - 2 * u / (len(a) * len(b))
    r.table("Group medians", [group, "N", "Median", "Q1", "Q3", "Mean rank"],
            [[g, len(x), x.median(), x.quantile(.25), x.quantile(.75), stats.rankdata(d[variable])[(d[group] == g).to_numpy()].mean()] for g, x in ((a_lab, a), (b_lab, b))])
    r.table("Test", ["U", "p (two-sided)", "Rank-biserial r"], [[u, p_fmt(p), -rb]],
            f"U is for {a_lab}. Rank-biserial r is positive when {a_lab} tends to have higher values.")
    r.text(f"{variable} differed between {a_lab} (median {a.median():.2f}) and {b_lab} (median {b.median():.2f}): U = {u:.0f}, {p_text(p)}.")
    return r


def wilcoxon_signed(df, a, b):
    r = Report(f"Wilcoxon signed-rank test: {a} vs {b}")
    d = complete(df, [a, b], numeric=[a, b], rep=r)
    diff = d[a] - d[b]
    res = stats.wilcoxon(d[a], d[b])
    nz = diff[diff != 0]
    pos = stats.rankdata(nz.abs())[nz.to_numpy() > 0].sum()
    rbc = (2 * pos / (len(nz) * (len(nz) + 1) / 2)) - 1 if len(nz) else float("nan")
    r.table("Test", ["N", "Median difference", "W", "p", "Matched-pairs rank-biserial r"], [[len(d), diff.median(), res.statistic, p_fmt(res.pvalue), rbc]],
            f"{int((diff > 0).sum())} positive, {int((diff < 0).sum())} negative and {int((diff == 0).sum())} tied differences.")
    return r


def kruskal_wallis(df, variable, group):
    from statsmodels.stats.multitest import multipletests
    r = Report(f"Kruskal–Wallis test: {variable} by {group}", "Rank-based comparison of three or more groups, with Dunn's post hoc tests (Bonferroni-adjusted).")
    d = complete(df, [variable, group], numeric=[variable], rep=r)
    gs = [(g, x[variable].to_numpy()) for g, x in d.groupby(group)]
    h, p = stats.kruskal(*[x for _, x in gs])
    n, k = len(d), len(gs)
    eps = h * (n + 1) / (n * n - 1)
    r.table("Groups", [group, "N", "Median", "Q1", "Q3"], [[g, len(x), np.median(x), *np.percentile(x, [25, 75])] for g, x in gs])
    r.table("Test", ["H", "df", "p", "ε²"], [[h, k - 1, p_fmt(p), eps]])
    ranks = stats.rankdata(d[variable])
    _, tie_counts = np.unique(d[variable], return_counts=True)
    tie = 1 - (tie_counts ** 3 - tie_counts).sum() / (n ** 3 - n)
    mr = {g: ranks[(d[group] == g).to_numpy()].mean() for g, _ in gs}
    rows, ps = [], []
    for i in range(k):
        for j in range(i + 1, k):
            gi, gj = gs[i][0], gs[j][0]
            se = math.sqrt(tie * n * (n + 1) / 12 * (1 / len(gs[i][1]) + 1 / len(gs[j][1])))
            z = (mr[gi] - mr[gj]) / se
            pp = 2 * stats.norm.sf(abs(z))
            rows.append([gi, gj, mr[gi] - mr[gj], z])
            ps.append(pp)
    if ps:
        adj = multipletests(ps, method="bonferroni")[1]
        r.table("Dunn's pairwise comparisons", ["Group 1", "Group 2", "Mean rank difference", "z", "p", "Bonferroni p"], [x + [p_fmt(a), p_fmt(b)] for x, a, b in zip(rows, ps, adj)])
    return r


def friedman(df, variables):
    r = Report("Friedman test", "Rank-based comparison of three or more repeated measurements (wide format: one column per condition).")
    d = complete(df, variables, numeric=variables, rep=r)
    res = stats.friedmanchisquare(*[d[v] for v in variables])
    w = res.statistic / (len(d) * (len(variables) - 1))
    r.table("Conditions", ["Variable", "Median", "Mean rank"], [[v, d[v].median(), mr] for v, mr in zip(variables, d[variables].rank(axis=1).mean())])
    r.table("Test", ["N", "χ²", "df", "p", "Kendall's W"], [[len(d), res.statistic, len(variables) - 1, p_fmt(res.pvalue), w]])
    return r


# ---------------------------------------------------------------------------- correlation

def correlations(df, variables, method="pearson"):
    r = Report(f"{method.title()} correlations", "Pairwise correlations with p-values and pairwise N.")
    fn = {"pearson": stats.pearsonr, "spearman": stats.spearmanr, "kendall": stats.kendalltau}[method]
    rows = []
    for i, a in enumerate(variables):
        for b in variables[i + 1:]:
            d = pd.concat([num(df, a), num(df, b)], axis=1).dropna()
            if len(d) < 3:
                rows.append([a, b, len(d), None, None, None])
                continue
            res = fn(d.iloc[:, 0], d.iloc[:, 1])
            ci = ""
            if method == "pearson":
                c = res.confidence_interval()
                ci = ci_fmt(c.low, c.high)
            rows.append([a, b, len(d), res.statistic, ci, p_fmt(res.pvalue)])
    r.table("Correlations", ["Variable 1", "Variable 2", "N", "Coefficient", "95% CI", "p"], rows,
            "Pairwise deletion: each pair uses the rows complete for those two variables. Correlation does not establish cause.")
    if 2 < len(variables) <= 12:
        m = pd.concat([num(df, v) for v in variables], axis=1).corr(method=method)
        p = plt()
        fig, ax = p.subplots(figsize=(1 + 0.6 * len(variables), 0.8 + 0.6 * len(variables)))
        im = ax.imshow(m.values, cmap="RdBu_r", vmin=-1, vmax=1)
        ax.set_xticks(range(len(variables)), variables, rotation=45, ha="right")
        ax.set_yticks(range(len(variables)), variables)
        for i in range(len(variables)):
            for j in range(len(variables)):
                ax.text(j, i, f"{m.values[i, j]:.2f}", ha="center", va="center", fontsize=7)
        fig.colorbar(im, ax=ax, shrink=0.8)
    return r


def partial_correlation(df, x, y, controls):
    r = Report(f"Partial correlation: {x} and {y}", "Pearson correlation of residuals after removing the linear effect of the control variables.")
    d = complete(df, [x, y, *controls], numeric=[x, y, *controls], rep=r)
    z = np.column_stack([np.ones(len(d))] + [d[c] for c in controls])
    rx = d[x] - z @ np.linalg.lstsq(z, d[x], rcond=None)[0]
    ry = d[y] - z @ np.linalg.lstsq(z, d[y], rcond=None)[0]
    rr = np.corrcoef(rx, ry)[0, 1]
    dfree = len(d) - 2 - len(controls)
    t = rr * math.sqrt(dfree / (1 - rr * rr))
    p = 2 * stats.t.sf(abs(t), dfree)
    r.table("Partial correlation", ["Controlling for", "r", "df", "p", "Zero-order r"], [[", ".join(controls), rr, dfree, p_fmt(p), np.corrcoef(d[x], d[y])[0, 1]]])
    return r


# ---------------------------------------------------------------------------- regression

def _rhs(predictors, categorical):
    return " + ".join(term(p, p in categorical) for p in predictors) or "1"


def _coef_table(r, m, exp=False, label="Coefficient"):
    ci = m.conf_int()
    rows = []
    for name in m.params.index:
        b = m.params[name]
        lo, hi = ci.loc[name]
        row = [clean_term(name), b, m.bse[name], ci_fmt(lo, hi, 3), m.tvalues[name], p_fmt(m.pvalues[name])]
        if exp:
            row += [math.exp(b), ci_fmt(math.exp(lo), math.exp(hi))]
        rows.append(row)
    cols = ["Term", label, "SE", "95% CI", "z" if not hasattr(m, "rsquared") else "t", "p"] + (["exp(B)", "95% CI of exp(B)"] if exp else [])
    return cols, rows


def linear_regression(df, outcome, predictors, categorical=(), robust=True, standardized=True):
    import statsmodels.formula.api as smf
    from statsmodels.stats.outliers_influence import variance_inflation_factor
    from statsmodels.stats.stattools import durbin_watson
    r = Report(f"Linear regression: {outcome}", "Ordinary least squares" + (" with HC3 robust standard errors." if robust else "."))
    numeric = [outcome] + [p for p in predictors if p not in categorical]
    d = complete(df, [outcome, *predictors], numeric=numeric, rep=r)
    m = smf.ols(f"{q(outcome)} ~ {_rhs(predictors, categorical)}", data=d).fit(cov_type="HC3" if robust else "nonrobust")
    cols, rows = _coef_table(r, m)
    if standardized:
        sy = d[outcome].std(ddof=1)
        for row, name in zip(rows, m.params.index):
            pname = name[3:-2].replace('\\"', '"') if name.startswith('Q("') and name.endswith('")') else None
            row.append(m.params[name] * d[pname].std(ddof=1) / sy if pname in d and pname not in categorical else None)
        cols.append("Standardised β")
    r.table("Coefficients", cols, rows)
    x = m.model.exog
    vifs = [[clean_term(n), variance_inflation_factor(x, i)] for i, n in enumerate(m.model.exog_names) if n != "Intercept"] if x.shape[1] > 2 else []
    r.table("Model fit", ["N", "R²", "Adjusted R²", "F", "p (model)", "RMSE", "AIC", "Durbin–Watson"],
            [[int(m.nobs), m.rsquared, m.rsquared_adj, m.fvalue, p_fmt(m.f_pvalue), math.sqrt(m.mse_resid), m.aic, durbin_watson(m.resid)]])
    if vifs:
        r.table("Collinearity", ["Term", "VIF"], vifs, "VIF above 5 to 10 suggests a predictor is largely explained by the others.")
    infl = m.get_influence() if not robust else smf.ols(m.model.formula, data=d).fit().get_influence()
    cook = infl.cooks_distance[0]
    big = int((cook > 4 / len(d)).sum())
    r.text(f"{big} observation(s) have Cook's distance above 4/N; check them before trusting the estimates.")
    p = plt()
    fig, ax = p.subplots(1, 2, figsize=(8, 3.2))
    ax[0].scatter(m.fittedvalues, m.resid, s=8, alpha=.6, color="#1b64be")
    ax[0].axhline(0, color="#888", lw=1)
    ax[0].set_xlabel("Fitted values")
    ax[0].set_ylabel("Residuals")
    stats.probplot(m.resid, plot=ax[1])
    ax[1].set_title("Normal Q–Q of residuals")
    return r


def _auc(y, s):
    y = np.asarray(y)
    s = np.asarray(s, float)
    pos, neg = s[y == 1], s[y == 0]
    n1, n0 = len(pos), len(neg)
    ranks = stats.rankdata(np.concatenate([pos, neg]))
    a = (ranks[:n1].sum() - n1 * (n1 + 1) / 2) / (n1 * n0)
    q1, q2 = a / (2 - a), 2 * a * a / (1 + a)
    se = math.sqrt((a * (1 - a) + (n1 - 1) * (q1 - a * a) + (n0 - 1) * (q2 - a * a)) / (n1 * n0))
    return a, max(0.0, a - 1.96 * se), min(1.0, a + 1.96 * se)


def logistic_regression(df, outcome, predictors, categorical=(), event=None):
    import statsmodels.formula.api as smf
    r = Report(f"Binary logistic regression: {outcome}", "Maximum-likelihood logistic regression; odds ratios with 95% confidence intervals.")
    numeric = [p for p in predictors if p not in categorical]
    d = complete(df, [outcome, *predictors], numeric=numeric, rep=r)
    levels = sorted(d[outcome].astype(str).unique())
    if len(levels) != 2:
        return r.warn(f"{outcome} must have exactly two values; it has {len(levels)}.")
    ev = str(event) if event is not None else levels[-1]
    d["_y"] = (d[outcome].astype(str) == ev).astype(int)
    m = smf.logit(f"_y ~ {_rhs(predictors, categorical)}", data=d).fit(disp=0, maxiter=200)
    cols, rows = _coef_table(r, m, exp=True, label="B")
    cols[-2], cols[-1] = "Odds ratio", "95% CI of OR"
    r.table(f"Coefficients (event: {outcome} = {ev})", cols, rows)
    pr = m.predict(d)
    a, lo, hi = _auc(d["_y"], pr)
    hl, hlp = _hosmer_lemeshow(d["_y"].to_numpy(), pr.to_numpy())
    pred = (pr >= 0.5).astype(int)
    acc = (pred == d["_y"]).mean()
    r.table("Model fit", ["N", "Events", "Log-likelihood", "LR χ²", "p (model)", "McFadden R²", "AIC", "AUC (95% CI)", "Hosmer–Lemeshow χ²", "p (H–L)", "Correct at 0.5"],
            [[int(m.nobs), int(d["_y"].sum()), m.llf, m.llr, p_fmt(m.llr_pvalue), m.prsquared, m.aic, f"{a:.3f} ({lo:.3f} to {hi:.3f})", hl, p_fmt(hlp), f"{100 * acc:.1f}%"]],
            "A small Hosmer–Lemeshow p suggests poor calibration. Events per predictor below about 10 make estimates unstable.")
    epv = d["_y"].sum() / max(1, len(m.params) - 1)
    if epv < 10:
        r.warn(f"Only {epv:.1f} events per model term: odds ratios may be biased and unstable.")
    return r


def _hosmer_lemeshow(y, p, g=10):
    order = np.argsort(p)
    groups = np.array_split(order, g)
    chi = 0.0
    for idx in groups:
        if not len(idx):
            continue
        o, e, n = y[idx].sum(), p[idx].sum(), len(idx)
        if 0 < e < n:
            chi += (o - e) ** 2 / (e * (1 - e / n))
    return chi, stats.chi2.sf(chi, g - 2)


def ordinal_regression(df, outcome, predictors, categorical=(), order=None):
    from statsmodels.miscmodels.ordinal_model import OrderedModel
    import patsy
    r = Report(f"Ordinal logistic regression: {outcome}", "Proportional-odds (cumulative logit) model.")
    numeric = [p for p in predictors if p not in categorical]
    d = complete(df, [outcome, *predictors], numeric=numeric, rep=r)
    cats = order or sorted(d[outcome].unique())
    y = pd.Categorical(d[outcome], categories=cats, ordered=True)
    x = patsy.dmatrix(_rhs(predictors, categorical), d, return_type="dataframe").drop(columns="Intercept")
    m = OrderedModel(y, x, distr="logit").fit(method="bfgs", disp=0, maxiter=500)
    ci = m.conf_int()
    rows = [[clean_term(n), m.params[n], m.bse[n], p_fmt(m.pvalues[n]), math.exp(m.params[n]) if n in x.columns else None,
             ci_fmt(math.exp(ci.loc[n, 0]), math.exp(ci.loc[n, 1])) if n in x.columns else ""] for n in m.params.index]
    r.table("Estimates", ["Term", "B", "SE", "p", "Odds ratio", "95% CI of OR"], rows,
            f"Order: {' < '.join(map(str, cats))}. Rows such as '1/2' are thresholds. An OR above 1 means higher categories are more likely. N = {int(m.nobs)}, AIC = {m.aic:.1f}.")
    return r


def multinomial_regression(df, outcome, predictors, categorical=(), reference=None):
    import statsmodels.formula.api as smf
    r = Report(f"Multinomial logistic regression: {outcome}")
    numeric = [p for p in predictors if p not in categorical]
    d = complete(df, [outcome, *predictors], numeric=numeric, rep=r)
    levels = sorted(d[outcome].astype(str).unique())
    ref = str(reference) if reference is not None else levels[0]
    order = [ref] + [l for l in levels if l != ref]
    d["_y"] = pd.Categorical(d[outcome].astype(str), categories=order).codes
    m = smf.mnlogit(f"_y ~ {_rhs(predictors, categorical)}", data=d).fit(disp=0, maxiter=300)
    for j, col in enumerate(m.params.columns):
        lev = order[j + 1]
        rows = []
        for n in m.params.index:
            b, se, p = m.params.loc[n, col], m.bse.loc[n, col], m.pvalues.loc[n, col]
            rows.append([clean_term(n), b, se, p_fmt(p), math.exp(b), ci_fmt(math.exp(b - 1.96 * se), math.exp(b + 1.96 * se))])
        r.table(f"{lev} vs {ref}", ["Term", "B", "SE", "p", "Relative risk ratio", "95% CI"], rows)
    r.text(f"N = {int(m.nobs)}; McFadden R² = {m.prsquared:.3f}; LR χ² = {m.llr:.2f}, {p_text(m.llr_pvalue)}.")
    return r


def count_regression(df, outcome, predictors, categorical=(), family="poisson", exposure=None):
    import statsmodels.api as sm
    import statsmodels.formula.api as smf
    r = Report(f"{'Poisson' if family == 'poisson' else 'Negative binomial'} regression: {outcome}", "Count model; incidence rate ratios with 95% confidence intervals.")
    numeric = [outcome] + [p for p in predictors if p not in categorical] + ([exposure] if exposure else [])
    d = complete(df, [outcome, *predictors] + ([exposure] if exposure else []), numeric=numeric, rep=r)
    off = np.log(d[exposure]) if exposure else None
    f = f"{q(outcome)} ~ {_rhs(predictors, categorical)}"
    if family == "poisson":
        m = smf.glm(f, data=d, family=sm.families.Poisson(), offset=off).fit()
        disp = m.pearson_chi2 / m.df_resid
    else:
        m = smf.negativebinomial(f, data=d, offset=off).fit(disp=0, maxiter=300)
        disp = None
    cols, rows = _coef_table(r, m, exp=True, label="B")
    cols[-2], cols[-1] = "Rate ratio", "95% CI of IRR"
    r.table("Coefficients", cols, rows, f"Offset: log({exposure})." if exposure else None)
    r.text(f"N = {int(m.nobs)}; AIC = {m.aic:.1f}." + (f" Pearson dispersion = {disp:.2f}; above about 1.5 suggests overdispersion, so prefer negative binomial." if disp is not None else ""))
    return r


def quantile_regression(df, outcome, predictors, categorical=(), quantile=0.5):
    import statsmodels.formula.api as smf
    r = Report(f"Quantile regression (q = {quantile}): {outcome}", "Models a percentile of the outcome rather than the mean; robust to outliers and skew.")
    numeric = [outcome] + [p for p in predictors if p not in categorical]
    d = complete(df, [outcome, *predictors], numeric=numeric, rep=r)
    m = smf.quantreg(f"{q(outcome)} ~ {_rhs(predictors, categorical)}", d).fit(q=quantile)
    cols, rows = _coef_table(r, m)
    r.table("Coefficients", cols, rows, f"N = {int(m.nobs)}; pseudo R² = {m.prsquared:.3f}.")
    return r


def mixed_model(df, outcome, predictors, group, categorical=(), random_slope=None):
    import statsmodels.formula.api as smf
    r = Report(f"Linear mixed model: {outcome}", f"Random intercept for {group}" + (f" and random slope for {random_slope}" if random_slope else "") + "; REML estimation.")
    numeric = [outcome] + [p for p in predictors if p not in categorical]
    d = complete(df, [outcome, *predictors, group], numeric=numeric, rep=r)
    m = smf.mixedlm(f"{q(outcome)} ~ {_rhs(predictors, categorical)}", d, groups=d[group], re_formula=f"~{q(random_slope)}" if random_slope else None).fit(reml=True)
    ci = m.conf_int()
    rows = [[clean_term(n), m.params[n], m.bse[n], ci_fmt(ci.loc[n, 0], ci.loc[n, 1], 3), m.tvalues[n], p_fmt(m.pvalues[n])] for n in m.fe_params.index]
    r.table("Fixed effects", ["Term", "Estimate", "SE", "95% CI", "z", "p"], rows)
    var_g = float(m.cov_re.iloc[0, 0])
    icc = var_g / (var_g + m.scale)
    r.table("Random effects", ["Component", "Variance", "SD"], [[f"{group} (intercept)", var_g, math.sqrt(var_g)], ["Residual", m.scale, math.sqrt(m.scale)]],
            f"Groups: {d[group].nunique()}; N = {int(m.nobs)}; ICC = {icc:.3f}.")
    return r


def gee_model(df, outcome, predictors, group, categorical=(), family="gaussian", structure="exchangeable"):
    import statsmodels.api as sm
    import statsmodels.formula.api as smf
    fam = {"gaussian": sm.families.Gaussian(), "binomial": sm.families.Binomial(), "poisson": sm.families.Poisson()}[family]
    cov = {"exchangeable": sm.cov_struct.Exchangeable(), "independence": sm.cov_struct.Independence(), "ar1": sm.cov_struct.Autoregressive()}[structure]
    r = Report(f"GEE: {outcome}", f"Generalised estimating equations, {family} family, {structure} working correlation, robust standard errors.")
    numeric = [p for p in predictors if p not in categorical] + ([outcome] if family != "binomial" else [])
    d = complete(df, [outcome, *predictors, group], numeric=numeric, rep=r)
    if family == "binomial":
        levels = sorted(d[outcome].astype(str).unique())
        d["_y"] = (d[outcome].astype(str) == levels[-1]).astype(int)
        y = "_y"
        r.text(f"Event: {outcome} = {levels[-1]}.")
    else:
        y = q(outcome)
    m = smf.gee(f"{y} ~ {_rhs(predictors, categorical)}", group, d, family=fam, cov_struct=cov).fit()
    exp = family != "gaussian"
    cols, rows = _coef_table(r, m, exp=exp, label="B")
    r.table("Coefficients", cols, rows, f"Clusters: {d[group].nunique()}; N = {int(m.nobs)}.")
    return r


# ---------------------------------------------------------------------------- survival

def kaplan_meier(df, time, event, group=None, event_value=None):
    from statsmodels.duration.survfunc import SurvfuncRight, survdiff
    r = Report(f"Kaplan–Meier: {time}", "Product-limit survival estimates with median survival and the log-rank test.")
    d = complete(df, [time, event] + ([group] if group else []), numeric=[time], rep=r)
    ev = _event(d[event], event_value, r)
    groups = [("All", d.index)] if not group else [(g, x.index) for g, x in d.groupby(group)]
    p = plt()
    fig, ax = p.subplots(figsize=(6, 3.6))
    rows = []
    for g, idx in groups:
        sf = SurvfuncRight(d.loc[idx, time], ev.loc[idx])
        med = sf.quantile(0.5)
        try:
            lo, hi = sf.quantile_ci(0.5)
        except Exception:
            lo, hi = float("nan"), float("nan")
        rows.append([g, len(idx), int(ev.loc[idx].sum()), med, ci_fmt(lo, hi) if not (np.isnan(lo) or np.isnan(hi)) else "not reached"])
        ax.step(np.r_[0, sf.surv_times], np.r_[1, sf.surv_prob], where="post", label=str(g))
    ax.set_ylim(0, 1.02)
    ax.set_xlabel(time)
    ax.set_ylabel("Survival probability")
    if group:
        ax.legend(frameon=False)
    r.table("Survival summary", ["Group", "N", "Events", "Median time", "95% CI of median"], rows)
    if group and len(groups) > 1:
        chi, pv = survdiff(d[time], ev, d[group])
        r.text(f"Log-rank test: χ²({len(groups) - 1}) = {chi:.2f}, {p_text(pv)}.")
    return r


def _event(s, event_value, r):
    if event_value is not None:
        return (s.astype(str) == str(event_value)).astype(int)
    v = pd.to_numeric(s, errors="coerce")
    if v.notna().all() and set(v.unique()) <= {0, 1}:
        return v.astype(int)
    levels = sorted(s.astype(str).unique())
    r.text(f"Event taken as {s.name} = {levels[-1]}.")
    return (s.astype(str) == levels[-1]).astype(int)


def cox_regression(df, time, event, predictors, categorical=(), event_value=None):
    import statsmodels.formula.api as smf
    r = Report(f"Cox proportional hazards: {time}", "Semi-parametric survival regression; hazard ratios with 95% confidence intervals (Breslow ties).")
    numeric = [time] + [p for p in predictors if p not in categorical]
    d = complete(df, [time, event, *predictors], numeric=numeric, rep=r)
    d["_ev"] = _event(d[event], event_value, r)
    model = smf.phreg(f"{q(time)} ~ {_rhs(predictors, categorical)}", d, status=d["_ev"].to_numpy(), ties="breslow")
    m = model.fit()
    if not np.all(np.isfinite(m.params)):
        # Newton's first step can overflow on long follow-up times; BFGS reaches the same optimum.
        m = model.fit(method="bfgs", maxiter=1000)
    ci = m.conf_int()
    names = m.model.exog_names
    rows = []
    for i, n in enumerate(names):
        b, se = m.params[i], m.bse[i]
        rows.append([clean_term(n), b, se, p_fmt(m.pvalues[i]), math.exp(b), ci_fmt(math.exp(ci[i][0]), math.exp(ci[i][1]))])
    r.table("Hazard ratios", ["Term", "B", "SE", "p", "Hazard ratio", "95% CI"], rows, f"N = {len(d)}; events = {int(d['_ev'].sum())}.")
    try:
        sr = m.schoenfeld_residuals
        t = d[time].to_numpy()
        evm = d["_ev"].to_numpy() == 1
        ph = []
        for i, n in enumerate(names):
            x = sr[:, i]
            ok = evm & ~np.isnan(x)
            if ok.sum() > 3:
                rr, pp = stats.pearsonr(stats.rankdata(t[ok]), x[ok])
                ph.append([clean_term(n), rr, p_fmt(pp)])
        if ph:
            r.table("Proportional-hazards check (Schoenfeld residuals vs rank of time)", ["Term", "Correlation", "p"], ph, "A small p suggests the hazard ratio changes over time.")
    except Exception:
        pass
    return r


# ---------------------------------------------------------------------------- reliability and agreement

def cronbach_alpha(df, items):
    r = Report("Reliability: Cronbach's alpha", "Internal consistency of a scale, with item–total correlations and alpha if each item is deleted.")
    d = complete(df, items, numeric=items, rep=r)
    k = len(items)

    def alpha(x):
        kk = x.shape[1]
        return kk / (kk - 1) * (1 - x.var(ddof=1).sum() / x.sum(axis=1).var(ddof=1))
    a = alpha(d)
    zr = d.corr().values[np.triu_indices(k, 1)].mean()
    std_a = k * zr / (1 + (k - 1) * zr)
    rows = []
    for it in items:
        rest = d.drop(columns=it)
        rows.append([it, d[it].mean(), d[it].std(ddof=1), np.corrcoef(d[it], rest.sum(axis=1))[0, 1], alpha(rest) if k > 2 else None])
    r.table("Scale", ["Items", "N", "Cronbach's α", "Standardised α", "Mean inter-item r"], [[k, len(d), a, std_a, zr]])
    r.table("Item statistics", ["Item", "Mean", "SD", "Corrected item–total r", "α if deleted"], rows,
            "Reverse-score negatively worded items before running this. α above 0.7 is usually acceptable; very high α (>0.95) suggests redundant items.")
    return r


def kappa(df, a, b, weights=None):
    from statsmodels.stats.inter_rater import cohens_kappa
    r = Report(f"Cohen's kappa: {a} and {b}", "Agreement between two raters beyond chance." + (f" Weighted ({weights})." if weights else ""))
    d = complete(df, [a, b], rep=r)
    cats = sorted(set(d[a].astype(str)) | set(d[b].astype(str)))
    t = pd.crosstab(pd.Categorical(d[a].astype(str), cats), pd.Categorical(d[b].astype(str), cats), dropna=False)
    res = cohens_kappa(t.values, wt=weights)
    r.frame(f"{a} (rows) × {b} (columns)", t)
    r.table("Agreement", ["Observed agreement", "κ", "SE", "95% CI", "p (κ = 0)"],
            [[np.trace(t.values) / t.values.sum(), res.kappa, res.std_kappa, ci_fmt(res.kappa_low, res.kappa_upp), p_fmt(res.pvalue_two_sided)]],
            "Landis and Koch: 0.41–0.60 moderate, 0.61–0.80 substantial, above 0.80 almost perfect.")
    return r


def fleiss(df, raters):
    from statsmodels.stats.inter_rater import aggregate_raters, fleiss_kappa
    r = Report("Fleiss' kappa", "Agreement among three or more raters (one column per rater).")
    d = complete(df, raters, rep=r)
    table, cats = aggregate_raters(d.astype(str).to_numpy())
    r.table("Agreement", ["Subjects", "Raters", "Categories", "Fleiss' κ"], [[len(d), len(raters), len(cats), fleiss_kappa(table)]])
    return r


def icc(df, variables, alpha_level=0.05):
    r = Report("Intraclass correlation", "Shrout and Fleiss ICCs from a two-way ANOVA (wide format: one column per rater or occasion).")
    d = complete(df, variables, numeric=variables, rep=r)
    x = d.to_numpy(float)
    n, k = x.shape
    gm = x.mean()
    ssr = k * ((x.mean(axis=1) - gm) ** 2).sum()
    ssc = n * ((x.mean(axis=0) - gm) ** 2).sum()
    sst = ((x - gm) ** 2).sum()
    sse = sst - ssr - ssc
    msr, msc, mse = ssr / (n - 1), ssc / (k - 1), sse / ((n - 1) * (k - 1))
    msw = (ssc + sse) / (n * (k - 1))
    rows = []

    def f_ci(fobs, df1, df2):
        fl = fobs / stats.f.ppf(1 - alpha_level / 2, df1, df2)
        fu = fobs * stats.f.ppf(1 - alpha_level / 2, df2, df1)
        return fl, fu
    # ICC(1,1) one-way random
    v = (msr - msw) / (msr + (k - 1) * msw)
    fl, fu = f_ci(msr / msw, n - 1, n * (k - 1))
    rows.append(["ICC(1,1) one-way random, single", v, ci_fmt((fl - 1) / (fl + k - 1), (fu - 1) / (fu + k - 1)), p_fmt(stats.f.sf(msr / msw, n - 1, n * (k - 1)))])
    # ICC(2,1) two-way random, absolute agreement
    v2 = (msr - mse) / (msr + (k - 1) * mse + k * (msc - mse) / n)
    a_ = k * v2 / (n * (1 - v2))
    b_ = 1 + k * v2 * (n - 1) / (n * (1 - v2))
    vdf = (a_ * msc + b_ * mse) ** 2 / ((a_ * msc) ** 2 / (k - 1) + (b_ * mse) ** 2 / ((n - 1) * (k - 1)))
    fs = stats.f.ppf(1 - alpha_level / 2, n - 1, vdf)
    fi = stats.f.ppf(1 - alpha_level / 2, vdf, n - 1)
    lo = n * (msr - fs * mse) / (fs * (k * msc + (k * n - k - n) * mse) + n * msr)
    hi = n * (fi * msr - mse) / (k * msc + (k * n - k - n) * mse + n * fi * msr)
    rows.append(["ICC(2,1) two-way random, absolute agreement, single", v2, ci_fmt(lo, hi), p_fmt(stats.f.sf(msr / mse, n - 1, (n - 1) * (k - 1)))])
    # ICC(3,1) two-way mixed, consistency
    v3 = (msr - mse) / (msr + (k - 1) * mse)
    fl, fu = f_ci(msr / mse, n - 1, (n - 1) * (k - 1))
    rows.append(["ICC(3,1) two-way mixed, consistency, single", v3, ci_fmt((fl - 1) / (fl + k - 1), (fu - 1) / (fu + k - 1)), p_fmt(stats.f.sf(msr / mse, n - 1, (n - 1) * (k - 1)))])
    v3k = (msr - mse) / msr
    rows.append(["ICC(3,k) two-way mixed, consistency, average", v3k, ci_fmt(1 - 1 / fl, 1 - 1 / fu), ""])
    r.table("Intraclass correlation coefficients", ["Form", "ICC", "95% CI", "p (ICC = 0)"], rows,
            f"Subjects = {n}, raters = {k}. Koo and Li: below 0.5 poor, 0.5–0.75 moderate, 0.75–0.9 good, above 0.9 excellent.")
    return r


def bland_altman(df, a, b):
    r = Report(f"Bland–Altman agreement: {a} and {b}", "Mean difference (bias) and 95% limits of agreement, with their confidence intervals.")
    d = complete(df, [a, b], numeric=[a, b], rep=r)
    diff = d[a] - d[b]
    mean = (d[a] + d[b]) / 2
    n = len(d)
    bias, sd = diff.mean(), diff.std(ddof=1)
    lo, hi = bias - 1.96 * sd, bias + 1.96 * sd
    t = stats.t.ppf(0.975, n - 1)
    se_b = sd / math.sqrt(n)
    se_l = sd * math.sqrt(3 / n)
    slope = stats.linregress(mean, diff)
    r.table("Agreement", ["N", "Bias (a − b)", "95% CI of bias", "SD of differences", "Lower limit", "95% CI", "Upper limit", "95% CI"],
            [[n, bias, ci_fmt(bias - t * se_b, bias + t * se_b), sd, lo, ci_fmt(lo - t * se_l, lo + t * se_l), hi, ci_fmt(hi - t * se_l, hi + t * se_l)]],
            f"Proportional bias check: slope of difference on mean = {slope.slope:.3f}, {p_text(slope.pvalue)}.")
    p = plt()
    fig, ax = p.subplots(figsize=(6, 3.6))
    ax.scatter(mean, diff, s=10, alpha=.6, color="#1b64be")
    for y, ls in ((bias, "-"), (lo, "--"), (hi, "--")):
        ax.axhline(y, color="#c0392b" if ls == "--" else "#333", ls=ls, lw=1)
    ax.set_xlabel(f"Mean of {a} and {b}")
    ax.set_ylabel(f"{a} − {b}")
    return r


# ---------------------------------------------------------------------------- dimension reduction and clustering

def _kmo_bartlett(x):
    c = np.corrcoef(x, rowvar=False)
    n, p = x.shape
    chi = -(n - 1 - (2 * p + 5) / 6) * math.log(np.linalg.det(c))
    dfree = p * (p - 1) / 2
    inv = np.linalg.inv(c)
    partial = -inv / np.sqrt(np.outer(np.diag(inv), np.diag(inv)))
    np.fill_diagonal(partial, 0)
    c0 = c.copy()
    np.fill_diagonal(c0, 0)
    kmo = (c0 ** 2).sum() / ((c0 ** 2).sum() + (partial ** 2).sum())
    return kmo, chi, dfree, stats.chi2.sf(chi, dfree)


def pca(df, variables, components=None):
    r = Report("Principal component analysis", "On standardised variables (correlation matrix).")
    d = complete(df, variables, numeric=variables, rep=r)
    x = ((d - d.mean()) / d.std(ddof=1)).to_numpy()
    vals, vecs = np.linalg.eigh(np.corrcoef(x, rowvar=False))
    order = np.argsort(vals)[::-1]
    vals, vecs = vals[order], vecs[:, order]
    kmo, chi, dfree, bp = _kmo_bartlett(x)
    keep = components or max(1, int((vals > 1).sum()))
    r.table("Sampling adequacy", ["KMO", "Bartlett χ²", "df", "p"], [[kmo, chi, dfree, p_fmt(bp)]], "KMO above 0.6 and a small Bartlett p suggest the data suit PCA or factor analysis.")
    cum = np.cumsum(vals) / vals.sum()
    r.table("Eigenvalues", ["Component", "Eigenvalue", "% of variance", "Cumulative %"], [[i + 1, v, 100 * v / vals.sum(), 100 * c] for i, (v, c) in enumerate(zip(vals, cum))],
            f"{keep} component(s) kept" + (" (eigenvalue > 1)." if not components else "."))
    load = vecs[:, :keep] * np.sqrt(vals[:keep])
    r.table("Loadings", ["Variable"] + [f"PC{i + 1}" for i in range(keep)], [[v] + list(load[i]) for i, v in enumerate(variables)])
    p = plt()
    fig, ax = p.subplots(figsize=(5, 3))
    ax.plot(range(1, len(vals) + 1), vals, "o-", color="#1b64be")
    ax.axhline(1, color="#888", ls="--", lw=1)
    ax.set_xlabel("Component")
    ax.set_ylabel("Eigenvalue")
    ax.set_title("Scree plot")
    return r


def factor_analysis(df, variables, factors=None, rotation="varimax"):
    from statsmodels.multivariate.factor import Factor
    r = Report("Exploratory factor analysis", f"Principal-axis factoring with {rotation} rotation.")
    d = complete(df, variables, numeric=variables, rep=r)
    x = d.to_numpy(float)
    kmo, chi, dfree, bp = _kmo_bartlett(x)
    vals = np.sort(np.linalg.eigvalsh(np.corrcoef(x, rowvar=False)))[::-1]
    k = factors or max(1, int((vals > 1).sum()))
    fa = Factor(x, n_factor=k, method="pa").fit()
    if k > 1 and rotation:
        fa.rotate(rotation)
    r.table("Sampling adequacy", ["KMO", "Bartlett χ²", "df", "p"], [[kmo, chi, dfree, p_fmt(bp)]])
    load = fa.loadings
    r.table("Factor loadings", ["Variable"] + [f"F{i + 1}" for i in range(k)] + ["Communality"],
            [[v] + list(load[i]) + [fa.communality[i]] for i, v in enumerate(variables)], "Loadings below 0.4 are usually ignored when naming factors.")
    return r


def kmeans_cluster(df, variables, k=3, seed=1):
    from scipy.cluster.vq import kmeans2
    r = Report(f"k-means clustering (k = {k})", "On standardised variables; best of 20 random starts (fixed seed, so repeatable).")
    d = complete(df, variables, numeric=variables, rep=r)
    z = ((d - d.mean()) / d.std(ddof=1)).to_numpy()
    rng = np.random.default_rng(seed)
    best = None
    for _ in range(20):
        cent, lab = kmeans2(z, k, minit="++", seed=rng)
        wss = sum(((z[lab == j] - cent[j]) ** 2).sum() for j in range(k))
        if best is None or wss < best[0]:
            best = (wss, lab)
    lab = best[1]
    tss = ((z - z.mean(axis=0)) ** 2).sum()
    prof = d.assign(cluster=lab + 1).groupby("cluster")[variables].mean()
    prof.insert(0, "N", pd.Series(lab + 1).value_counts().sort_index().values)
    r.frame("Cluster profiles (means on the original scale)", prof)
    r.text(f"Between-cluster share of variance: {100 * (1 - best[0] / tss):.1f}%. Choose k by interpretability and stability, not this number alone.")
    return r


def hierarchical_cluster(df, variables, k=3, label=None):
    from scipy.cluster.hierarchy import dendrogram, fcluster, linkage
    r = Report("Hierarchical clustering", "Ward linkage on standardised variables.")
    d = complete(df, variables + ([label] if label else []), numeric=variables, rep=r)
    z = ((d[variables] - d[variables].mean()) / d[variables].std(ddof=1)).to_numpy()
    L = linkage(z, "ward")
    lab = fcluster(L, k, "maxclust")
    prof = d.assign(cluster=lab).groupby("cluster")[variables].mean()
    prof.insert(0, "N", pd.Series(lab).value_counts().sort_index().values)
    r.frame(f"Cluster profiles at {k} clusters", prof)
    if len(d) <= 300:
        p = plt()
        fig, ax = p.subplots(figsize=(7, 3.4))
        dendrogram(L, ax=ax, labels=d[label].astype(str).tolist() if label else None, no_labels=not label, color_threshold=L[-k + 1, 2] if k > 1 else None)
        ax.set_ylabel("Distance")
    return r


# ---------------------------------------------------------------------------- diagnostic accuracy, epidemiology, meta-analysis

def roc_curve(df, score, truth, positive=None):
    r = Report(f"ROC curve: {score} for {truth}", "Area under the curve (Hanley–McNeil 95% CI) and the cut-off that maximises Youden's J.")
    d = complete(df, [score, truth], numeric=[score], rep=r)
    pos = str(positive) if positive is not None else sorted(d[truth].astype(str).unique())[-1]
    y = (d[truth].astype(str) == pos).astype(int).to_numpy()
    s = d[score].to_numpy(float)
    a, lo, hi = _auc(y, s)
    flip = a < 0.5
    if flip:
        s = -s
        a, lo, hi = _auc(y, s)
        r.text(f"Lower values of {score} indicate {pos}; the curve uses that direction.")
    thr = np.unique(s)[::-1]
    P, N = y.sum(), len(y) - y.sum()
    tpr = np.array([((s >= t) & (y == 1)).sum() / P for t in thr])
    fpr = np.array([((s >= t) & (y == 0)).sum() / N for t in thr])
    j = tpr - fpr
    b = int(np.argmax(j))
    cut = -thr[b] if flip else thr[b]
    r.table("Discrimination", ["Positives", "Negatives", "AUC", "95% CI", "Best cut-off (Youden)", "Sensitivity", "Specificity", "Youden J"],
            [[int(P), int(N), a, ci_fmt(lo, hi, 3), cut, tpr[b], 1 - fpr[b], j[b]]],
            f"Positive class: {truth} = {pos}. A cut-off chosen on the same data is optimistic; confirm it in new data.")
    p = plt()
    fig, ax = p.subplots(figsize=(4, 4))
    ax.plot(np.r_[0, fpr, 1], np.r_[0, tpr, 1], color="#1b64be")
    ax.plot([0, 1], [0, 1], color="#999", ls="--", lw=1)
    ax.set_xlabel("1 − specificity")
    ax.set_ylabel("Sensitivity")
    ax.set_title(f"AUC {a:.3f}")
    return r


def diagnostic_2x2(df, test, reference, test_positive=None, reference_positive=None):
    r = Report(f"Diagnostic accuracy: {test} against {reference}", "Sensitivity, specificity, predictive values and likelihood ratios with Wilson 95% CIs.")
    d = complete(df, [test, reference], rep=r)
    tp_lab = str(test_positive) if test_positive is not None else sorted(d[test].astype(str).unique())[-1]
    rp_lab = str(reference_positive) if reference_positive is not None else sorted(d[reference].astype(str).unique())[-1]
    t = d[test].astype(str) == tp_lab
    g = d[reference].astype(str) == rp_lab
    tp, fp, fn, tn = int((t & g).sum()), int((t & ~g).sum()), int((~t & g).sum()), int((~t & ~g).sum())
    r.table("2 × 2 table", ["", f"{reference} positive", f"{reference} negative", "Total"],
            [[f"{test} positive", tp, fp, tp + fp], [f"{test} negative", fn, tn, fn + tn], ["Total", tp + fn, fp + tn, tp + fp + fn + tn]])
    rows = []
    for name, k, n in (("Sensitivity", tp, tp + fn), ("Specificity", tn, tn + fp), ("Positive predictive value", tp, tp + fp), ("Negative predictive value", tn, tn + fn), ("Accuracy", tp + tn, tp + fp + fn + tn)):
        lo, hi = wilson(k, n)
        rows.append([name, f"{k}/{n}", k / n if n else float("nan"), ci_fmt(lo, hi, 3)])
    sens, spec = tp / (tp + fn) if tp + fn else float("nan"), tn / (tn + fp) if tn + fp else float("nan")
    lrp = sens / (1 - spec) if spec < 1 else float("inf")
    lrn = (1 - sens) / spec if spec > 0 else float("inf")
    rows += [["Positive likelihood ratio", "", lrp, ""], ["Negative likelihood ratio", "", lrn, ""], ["Prevalence in sample", f"{tp + fn}/{tp + fp + fn + tn}", (tp + fn) / (tp + fp + fn + tn), ""]]
    r.table("Accuracy", ["Measure", "n/N", "Estimate", "95% CI"], rows, "Predictive values depend on prevalence; they apply to populations like this sample. Report with STARD.")
    return r


def mantel_haenszel(df, exposure, outcome, stratum):
    from statsmodels.stats.contingency_tables import StratifiedTable
    r = Report(f"Mantel–Haenszel: {exposure} and {outcome} by {stratum}", "Pooled odds ratio across strata, with the test of homogeneity (Breslow–Day).")
    d = complete(df, [exposure, outcome, stratum], rep=r)
    tables, names = [], []
    for s, x in d.groupby(stratum):
        t = pd.crosstab(x[exposure], x[outcome])
        if t.shape == (2, 2):
            tables.append(t.values[::-1, ::-1].astype(float))
            names.append(s)
    if not tables:
        return r.warn("Each stratum needs both levels of exposure and outcome.")
    st = StratifiedTable(tables)
    lo, hi = st.oddsratio_pooled_confint()
    hom = st.test_equal_odds()
    nul = st.test_null_odds()
    r.table("Stratum odds ratios", [stratum, "Odds ratio"], [[n, (t[0, 0] * t[1, 1]) / (t[0, 1] * t[1, 0]) if t[0, 1] * t[1, 0] else float("inf")] for n, t in zip(names, tables)])
    r.table("Pooled", ["MH odds ratio", "95% CI", "Test OR = 1 (χ²)", "p", "Homogeneity χ²", "p"],
            [[st.oddsratio_pooled, ci_fmt(lo, hi), nul.statistic, p_fmt(nul.pvalue), hom.statistic, p_fmt(hom.pvalue)]],
            "The second (higher) level of each variable is treated as exposed / event. A small homogeneity p means the odds ratio differs by stratum: report strata separately.")
    return r


def trend_test(df, exposure_levels, outcome):
    r = Report(f"Cochran–Armitage trend test: {outcome} across {exposure_levels}")
    d = complete(df, [exposure_levels, outcome], rep=r)
    lev = sorted(d[outcome].astype(str).unique())
    y = (d[outcome].astype(str) == lev[-1]).astype(int)
    x = pd.to_numeric(d[exposure_levels], errors="coerce")
    if x.isna().any():
        x = pd.Series(pd.factorize(d[exposure_levels], sort=True)[0], index=d.index).astype(float)
    g = pd.DataFrame({"x": x, "y": y}).groupby("x")["y"].agg(["sum", "count"])
    n, R = g["count"].sum(), g["sum"].sum()
    pbar = R / n
    t = (g["sum"] * g.index).sum() - R * (g["count"] * g.index).sum() / n
    var = pbar * (1 - pbar) * ((g["count"] * g.index ** 2).sum() - (g["count"] * g.index).sum() ** 2 / n)
    z = t / math.sqrt(var)
    r.table("Proportion with event by level", ["Level score", "Events", "N", "Proportion"], [[i, int(s), int(c), s / c] for i, (s, c) in g.iterrows()])
    r.table("Test", ["z", "p (two-sided)"], [[z, p_fmt(2 * stats.norm.sf(abs(z)))]], f"Event: {outcome} = {lev[-1]}.")
    return r


def meta_analysis(df, effect, se=None, ci_low=None, ci_high=None, label=None, log_scale=False):
    from statsmodels.stats.meta_analysis import combine_effects
    r = Report("Meta-analysis", "Inverse-variance pooling: fixed effect and DerSimonian–Laird random effects, with heterogeneity.")
    cols = [effect] + [c for c in (se, ci_low, ci_high) if c] + ([label] if label else [])
    d = complete(df, cols, numeric=[c for c in (effect, se, ci_low, ci_high) if c], rep=r)
    y = d[effect].astype(float)
    if log_scale:
        y = np.log(y)
    if se:
        s = d[se].astype(float)
    else:
        lo, hi = d[ci_low].astype(float), d[ci_high].astype(float)
        if log_scale:
            lo, hi = np.log(lo), np.log(hi)
        s = (hi - lo) / (2 * 1.959963984540054)
    res = combine_effects(y.to_numpy(), (s ** 2).to_numpy(), method_re="dl", row_names=(d[label].astype(str).tolist() if label else None))
    f = res.summary_frame()
    tr = np.exp if log_scale else (lambda v: v)
    rows = [[n, tr(row["eff"]), ci_fmt(tr(row["ci_low"]), tr(row["ci_upp"])), 100 * row["w_fe"], 100 * row["w_re"]] for n, row in f.iterrows()]
    r.table("Studies and pooled estimates", ["Study", "Effect", "95% CI", "Weight FE %", "Weight RE %"], rows,
            f"Q = {res.q:.2f} (df {res.df_resid:.0f}), p = {stats.chi2.sf(res.q, res.df_resid):.3f}; I² = {100 * res.i2:.1f}%; τ² = {res.tau2:.4f}." + (" Effects were pooled on the log scale and shown as ratios." if log_scale else ""))
    p = plt()
    k = len(d)
    fig, ax = p.subplots(figsize=(6, 0.35 * (k + 3) + 0.8))
    labels = list(f.index)
    for i, (n, row) in enumerate(f.iterrows()):
        yy = len(labels) - i
        is_pool = n.startswith("fixed") or n.startswith("random")
        ax.plot([tr(row["ci_low"]), tr(row["ci_upp"])], [yy, yy], color="#333", lw=1)
        ax.plot(tr(row["eff"]), yy, "D" if is_pool else "s", color="#c0392b" if is_pool else "#1b64be", ms=6 if is_pool else 4)
    ax.axvline(1 if log_scale else 0, color="#999", ls="--", lw=1)
    if log_scale:
        ax.set_xscale("log")
    ax.set_yticks(range(len(labels), 0, -1), labels)
    ax.set_xlabel("Effect (95% CI)")
    ax.set_title("Forest plot")
    return r


# ---------------------------------------------------------------------------- power

def power_analysis(kind="ttest", effect=0.5, alpha=0.05, power=0.8, ratio=1.0, groups=3):
    from statsmodels.stats import power as smp
    r = Report("Power analysis", "Sample size from statsmodels power solvers.")
    if kind == "ttest":
        n = smp.TTestIndPower().solve_power(effect_size=effect, alpha=alpha, power=power, ratio=ratio)
        r.table("Two independent groups (t-test)", ["Cohen's d", "α", "Power", "N in group 1", "N in group 2", "Total"], [[effect, alpha, power, math.ceil(n), math.ceil(n * ratio), math.ceil(n) + math.ceil(n * ratio)]])
    elif kind == "paired":
        n = smp.TTestPower().solve_power(effect_size=effect, alpha=alpha, power=power)
        r.table("Paired t-test", ["Cohen's dz", "α", "Power", "Pairs"], [[effect, alpha, power, math.ceil(n)]])
    elif kind == "anova":
        n = smp.FTestAnovaPower().solve_power(effect_size=effect, alpha=alpha, power=power, k_groups=groups)
        r.table("One-way ANOVA", ["Cohen's f", "Groups", "α", "Power", "Total N", "Per group"], [[effect, groups, alpha, power, math.ceil(n), math.ceil(n / groups)]])
    elif kind == "correlation":
        z = math.atanh(effect)
        n = ((stats.norm.ppf(1 - alpha / 2) + stats.norm.ppf(power)) / z) ** 2 + 3
        r.table("Correlation", ["r", "α", "Power", "N"], [[effect, alpha, power, math.ceil(n)]])
    r.text("Add an allowance for drop-out (divide by 1 − expected loss).")
    return r
