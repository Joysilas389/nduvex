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


# ---------------------------------------------------------------------------- causal inference & observational

def _binary_indicator(series, positive=None):
    s = series.dropna()
    uniq = list(pd.unique(s))
    if positive is not None and str(positive) != "":
        val = str(positive)
        return (series.astype(str) == val).astype(int), val
    if pd.api.types.is_numeric_dtype(s) and set(s.unique()).issubset({0, 1, 0.0, 1.0}):
        return (pd.to_numeric(series, errors="coerce") == 1).astype(int), "1"
    target = sorted(uniq, key=lambda x: str(x))[-1]
    return (series == target).astype(int), str(target)


def _smd(x, t, w=None):
    x = np.asarray(x, dtype=float)
    t = np.asarray(t, dtype=int)
    if w is None:
        w = np.ones_like(x, dtype=float)
    else:
        w = np.asarray(w, dtype=float)
    m1 = t == 1
    m0 = t == 0
    w1, w0 = w[m1], w[m0]
    if w1.sum() <= 0 or w0.sum() <= 0:
        return float("nan")
    mu1 = np.average(x[m1], weights=w1)
    mu0 = np.average(x[m0], weights=w0)
    v1 = np.average((x[m1] - mu1) ** 2, weights=w1)
    v0 = np.average((x[m0] - mu0) ** 2, weights=w0)
    denom = math.sqrt(max((v1 + v0) / 2.0, 1e-12))
    return (mu1 - mu0) / denom


def propensity_score(df, treatment, outcome, covariates, treated_value=None, method="iptw", caliper=0.2, categorical=None):
    import statsmodels.api as sm
    r = Report("Propensity score analysis", "Propensity score estimation via logistic regression with covariate balance (SMD) and Love plot.")
    covs = list(covariates) if isinstance(covariates, (list, tuple)) else [covariates]
    d = complete(df, [treatment, outcome] + covs, rep=r)
    t, t_label = _binary_indicator(d[treatment], treated_value)
    if t.sum() < 5 or (1 - t).sum() < 5:
        r.warn("Need at least 5 treated and 5 control observations for propensity score estimation.")
        return r
    cats = set(categorical or [])
    X_parts = []
    for c in covs:
        if c in cats or not pd.api.types.is_numeric_dtype(d[c]):
            dum = pd.get_dummies(d[c].astype(str), prefix=c, drop_first=True, dtype=float)
            X_parts.append(dum)
        else:
            X_parts.append(pd.to_numeric(d[c], errors="coerce").astype(float).to_frame(c))
    X = pd.concat(X_parts, axis=1)
    keep = X.notna().all(axis=1)
    X, t, d = X.loc[keep].reset_index(drop=True), t.loc[keep].reset_index(drop=True), d.loc[keep].reset_index(drop=True)
    X_const = sm.add_constant(X, has_constant="add")
    ps_fit = sm.Logit(t, X_const).fit(disp=False, maxiter=200)
    ps = np.clip(ps_fit.predict(X_const).to_numpy(dtype=float), 0.01, 0.99)
    logit_ps = np.log(ps / (1.0 - ps))

    y_num = pd.to_numeric(d[outcome], errors="coerce")
    is_bin = y_num.dropna().isin([0, 1]).all() and y_num.notna().all()
    if not y_num.notna().all():
        y_arr, y_lab = _binary_indicator(d[outcome])
        y_arr = y_arr.to_numpy(dtype=float)
        is_bin = True
    else:
        y_arr = y_num.to_numpy(dtype=float)
        y_lab = outcome

    bal_rows = []
    if method == "matching":
        cal = float(caliper) * float(np.std(logit_ps, ddof=1))
        tr_idx = np.where(t == 1)[0]
        co_idx = list(np.where(t == 0)[0])
        matched_t, matched_c = [], []
        for ti in tr_idx:
            if not co_idx:
                break
            dists = np.abs(logit_ps[co_idx] - logit_ps[ti])
            j = int(np.argmin(dists))
            if dists[j] <= cal:
                matched_t.append(ti)
                matched_c.append(co_idx.pop(j))
        if len(matched_t) < 5:
            r.warn(f"Only {len(matched_t)} pairs matched within caliper {caliper} SD; consider widening caliper or using IPTW.")
            return r
        idx = np.array(matched_t + matched_c)
        for col in X.columns:
            bal_rows.append([col, abs(_smd(X[col], t)), abs(_smd(X[col].iloc[idx], t.iloc[idx]))])
        diff = y_arr[matched_t] - y_arr[matched_c]
        est, lo, hi = mean_ci(pd.Series(diff))
        t_stat, p_val = stats.ttest_rel(y_arr[matched_t], y_arr[matched_c])
        r.table("Matched treatment effect (ATT)", ["Method", "Matched pairs", "Estimate (diff)", "95% CI", "p"],
                [["1:1 Nearest-neighbor (caliper)", len(matched_t), est, ci_fmt(lo, hi, 3), p_fmt(p_val)]],
                f"Treated = {treatment} ({t_label}); caliper = {caliper} SD of logit(PS).")
    else:
        p_tr = float(t.mean())
        w = np.where(t == 1, p_tr / ps, (1.0 - p_tr) / (1.0 - ps))
        for col in X.columns:
            bal_rows.append([col, abs(_smd(X[col], t)), abs(_smd(X[col], t, w))])
        w_ols = sm.WLS(y_arr, sm.add_constant(t.to_numpy(dtype=float)), weights=w).fit(cov_type="HC3")
        est = float(w_ols.params[1])
        se = float(w_ols.bse[1])
        lo, hi = est - 1.959964 * se, est + 1.959964 * se
        p_val = float(w_ols.pvalues[1])
        r.table("IPTW treatment effect (ATE)", ["Method", "N", "Estimate (diff)", "Robust SE", "95% CI", "p"],
                [["Stabilized IPTW (HC3)", len(d), est, se, ci_fmt(lo, hi, 3), p_fmt(p_val)]],
                f"Treated = {treatment} ({t_label}); propensity scores trimmed to [0.01, 0.99]." + (" Binary outcome difference is the Risk Difference." if is_bin else ""))

    r.table("Covariate balance (|SMD|)", ["Covariate", "Unadjusted |SMD|", "Adjusted |SMD|", "Balanced (<0.10)"],
            [[c, b, a, "Yes" if a < 0.10 else "No"] for c, b, a in bal_rows],
            "Standardized Mean Difference < 0.10 indicates good covariate balance.")
    max_after = max((a for _, _, a in bal_rows), default=0.0)
    r.text(f"Maximum |SMD| after adjustment was {max_after:.3f} ({'all covariates balanced (<0.10)' if max_after < 0.10 else 'some residual imbalance remains'}).")

    p = plt()
    fig, ax = p.subplots(figsize=(6.2, max(2.8, 0.35 * len(bal_rows) + 1.1)))
    ys = np.arange(len(bal_rows))
    ax.scatter([b for _, b, _ in bal_rows], ys, color="#94a3b8", marker="o", s=45, label="Unadjusted")
    ax.scatter([a for _, _, a in bal_rows], ys, color="#1d4ed8", marker="D", s=48, label="Adjusted")
    ax.axvline(0.10, color="#dc2626", ls="--", lw=1.1, label="SMD = 0.10")
    ax.set_yticks(ys, [c for c, _, _ in bal_rows])
    ax.set_xlabel("Absolute Standardized Mean Difference (|SMD|)")
    ax.set_title("Love plot: covariate balance before vs. after adjustment")
    ax.legend(frameon=False, loc="lower right")
    fig.tight_layout()
    return r


def multiple_imputation(df, outcome, predictors, m=5, model="linear", event=None, categorical=None, seed=42):
    import statsmodels.api as sm
    r = Report("Multiple imputation (MICE + Rubin's rules)", "Iterative chained-equations imputation with Rubin's pooling rules across m imputed datasets.")
    preds = list(predictors) if isinstance(predictors, (list, tuple)) else [predictors]
    cols = list(dict.fromkeys([outcome] + preds))
    sub = df[cols].copy()
    miss_summary = [[c, int(sub[c].isna().sum()), f"{100 * sub[c].isna().mean():.1f}%"] for c in cols]
    r.table("Missingness profile", ["Variable", "Missing N", "Missing %"], miss_summary)

    m = max(2, min(int(m), 25))
    rng = np.random.default_rng(int(seed))
    cats = set(categorical or []) | {c for c in cols if not pd.api.types.is_numeric_dtype(sub[c])}
    num_cols = [c for c in cols if c not in cats]

    q_list, u_list, param_names = [], [], None
    for imp in range(m):
        work = sub.copy()
        obs_mask = {c: work[c].notna().to_numpy() for c in cols}
        # Initial fill
        for c in num_cols:
            vals = pd.to_numeric(work[c], errors="coerce")
            obs = vals.dropna().to_numpy()
            if len(obs) == 0:
                work[c] = 0.0
            else:
                work[c] = vals.where(vals.notna(), pd.Series(rng.choice(obs, size=len(work), replace=True), index=work.index))
        for c in cats:
            obs = work[c].dropna().astype(str).to_numpy()
            if len(obs) == 0:
                work[c] = "NA"
            else:
                work[c] = work[c].astype(str).where(obs_mask[c], pd.Series(rng.choice(obs, size=len(work), replace=True), index=work.index))
        # Chained equations (3 sweeps for numeric missing variables)
        for _ in range(3):
            for c in num_cols:
                miss_idx = ~obs_mask[c]
                if not miss_idx.any():
                    continue
                other_nums = [o for o in num_cols if o != c]
                if not other_nums:
                    continue
                Xo = work.loc[obs_mask[c], other_nums].to_numpy(dtype=float)
                yo = work.loc[obs_mask[c], c].to_numpy(dtype=float)
                Xm = work.loc[miss_idx, other_nums].to_numpy(dtype=float)
                Xo_c = np.column_stack([np.ones(len(Xo)), Xo])
                Xm_c = np.column_stack([np.ones(len(Xm)), Xm])
                beta, _, _, _ = np.linalg.lstsq(Xo_c, yo, rcond=None)
                resid = yo - Xo_c @ beta
                sigma = float(np.std(resid, ddof=min(len(yo) - 1, Xo_c.shape[1]))) if len(yo) > Xo_c.shape[1] else float(np.std(yo))
                work.loc[miss_idx, c] = Xm_c @ beta + rng.normal(0.0, max(sigma, 1e-8), size=int(miss_idx.sum()))
        # Fit analysis model
        X_parts = []
        for c in preds:
            if c in cats:
                X_parts.append(pd.get_dummies(work[c].astype(str), prefix=c, drop_first=True, dtype=float))
            else:
                X_parts.append(pd.to_numeric(work[c], errors="coerce").astype(float).to_frame(c))
        X = sm.add_constant(pd.concat(X_parts, axis=1), has_constant="add")
        if model == "logistic":
            y_bin, _ = _binary_indicator(work[outcome], event)
            fit = sm.Logit(y_bin.to_numpy(dtype=float), X).fit(disp=False, maxiter=150)
        else:
            y_num = pd.to_numeric(work[outcome], errors="coerce").to_numpy(dtype=float)
            fit = sm.OLS(y_num, X).fit()
        if param_names is None:
            param_names = list(X.columns)
        q_list.append(fit.params.reindex(param_names).to_numpy(dtype=float))
        u_list.append((fit.bse.reindex(param_names).to_numpy(dtype=float)) ** 2)

    Q = np.vstack(q_list)
    U = np.vstack(u_list)
    q_bar = Q.mean(axis=0)
    u_bar = U.mean(axis=0)
    B = Q.var(axis=0, ddof=1)
    T = u_bar + (1.0 + 1.0 / m) * B
    se_pool = np.sqrt(np.maximum(T, 1e-18))
    fmi = np.where(T > 0, ((1.0 + 1.0 / m) * B) / T, 0.0)
    rows = []
    for i, name in enumerate(param_names):
        z = q_bar[i] / se_pool[i]
        pv = 2.0 * stats.norm.sf(abs(z))
        lo, hi = q_bar[i] - 1.959964 * se_pool[i], q_bar[i] + 1.959964 * se_pool[i]
        if model == "logistic" and name != "const":
            rows.append([name, math.exp(q_bar[i]), ci_fmt(math.exp(lo), math.exp(hi), 2), se_pool[i], p_fmt(pv), f"{100 * fmi[i]:.1f}%"])
        else:
            rows.append([name, q_bar[i], ci_fmt(lo, hi, 3), se_pool[i], p_fmt(pv), f"{100 * fmi[i]:.1f}%"])
    est_hdr = "Pooled OR" if model == "logistic" else "Pooled β"
    r.table(f"Rubin's pooled estimates (m = {m})", ["Term", est_hdr, "95% CI", "Pooled SE", "p", "FMI"], rows,
            "FMI = Fraction of Missing Information. Logistic terms (except intercept) are exponentiated to Odds Ratios.")
    return r


def subgroup_forest(df, treatment, outcome, subgroups, treated_value=None, event_value=None, outcome_type="binary"):
    import statsmodels.api as sm
    r = Report("Subgroup analysis & interaction forest plot", "Stratified treatment effects across clinical subgroups with formal likelihood-ratio/Wald p-for-interaction.")
    subs = list(subgroups) if isinstance(subgroups, (list, tuple)) else [subgroups]
    d = complete(df, [treatment, outcome] + subs, rep=r)
    t, t_lab = _binary_indicator(d[treatment], treated_value)
    is_bin = outcome_type == "binary"
    if is_bin:
        y, y_lab = _binary_indicator(d[outcome], event_value)
        y = y.to_numpy(dtype=float)
    else:
        y = pd.to_numeric(d[outcome], errors="coerce").to_numpy(dtype=float)
        y_lab = outcome
    t_arr = t.to_numpy(dtype=float)

    def _fit_one(yy, tt):
        if len(yy) < 6 or tt.sum() < 2 or (1 - tt).sum() < 2:
            return float("nan"), float("nan"), float("nan")
        if is_bin:
            a = int(((tt == 1) & (yy == 1)).sum())
            b = int(((tt == 1) & (yy == 0)).sum())
            c = int(((tt == 0) & (yy == 1)).sum())
            dd = int(((tt == 0) & (yy == 0)).sum())
            if min(a, b, c, dd) == 0:
                a, b, c, dd = a + 0.5, b + 0.5, c + 0.5, dd + 0.5
            orr = (a * dd) / (b * c)
            se = math.sqrt(1 / a + 1 / b + 1 / c + 1 / dd)
            return orr, math.exp(math.log(orr) - 1.959964 * se), math.exp(math.log(orr) + 1.959964 * se)
        x1, x0 = yy[tt == 1], yy[tt == 0]
        diff = float(x1.mean() - x0.mean())
        se = math.sqrt(float(x1.var(ddof=1)) / len(x1) + float(x0.var(ddof=1)) / len(x0))
        return diff, diff - 1.959964 * se, diff + 1.959964 * se

    rows = []
    ov, ov_lo, ov_hi = _fit_one(y, t_arr)
    rows.append(["Overall", "All", len(y), ov, ci_fmt(ov_lo, ov_hi, 2), ""])
    plot_items = [("Overall", ov, ov_lo, ov_hi, "", True)]

    for sg in subs:
        # Interaction test: reduced (t + sg) vs full (t + sg + t:sg)
        sg_dum = pd.get_dummies(d[sg].astype(str), prefix="sg", drop_first=True, dtype=float)
        p_int = float("nan")
        if sg_dum.shape[1] >= 1:
            X_red = sm.add_constant(pd.concat([pd.Series(t_arr, name="t", index=d.index), sg_dum], axis=1))
            inter = sg_dum.mul(t_arr, axis=0).add_suffix("_x_t")
            X_full = pd.concat([X_red, inter], axis=1)
            try:
                if is_bin:
                    m0 = sm.Logit(y, X_red).fit(disp=False, maxiter=100)
                    m1 = sm.Logit(y, X_full).fit(disp=False, maxiter=100)
                    lr = max(0.0, 2.0 * (m1.llf - m0.llf))
                    p_int = float(stats.chi2.sf(lr, sg_dum.shape[1]))
                else:
                    m0 = sm.OLS(y, X_red).fit()
                    m1 = sm.OLS(y, X_full).fit()
                    f_stat, p_int, _ = m1.compare_f_test(m0)
                    p_int = float(p_int)
            except Exception:
                p_int = float("nan")
        first = True
        for lv, grp in d.groupby(sg, dropna=True):
            idx = grp.index.to_numpy()
            est, lo, hi = _fit_one(y[idx], t_arr[idx])
            ptxt = p_fmt(p_int) if first else ""
            rows.append([sg if first else "", str(lv), len(idx), est, ci_fmt(lo, hi, 2), ptxt])
            plot_items.append((f"{sg}: {lv}", est, lo, hi, ptxt, False))
            first = False

    hdr = "Odds Ratio" if is_bin else "Mean Difference"
    r.table("Subgroup treatment effects", ["Subgroup", "Level", "N", hdr, "95% CI", "p-interaction"], rows,
            f"Treated = {treatment} ({t_lab}); Outcome = {y_lab}.")

    p = plt()
    fig, ax = p.subplots(figsize=(6.8, max(3.0, 0.38 * len(plot_items) + 1.0)))
    ys = np.arange(len(plot_items))[::-1]
    for y_pos, (lbl, est, lo, hi, pint, is_ov) in zip(ys, plot_items):
        if math.isnan(est):
            continue
        ax.plot([lo, hi], [y_pos, y_pos], color="#0f172a" if is_ov else "#334155", lw=2.0 if is_ov else 1.2)
        ax.plot(est, y_pos, "D" if is_ov else "s", color="#dc2626" if is_ov else "#1d4ed8", ms=6.5 if is_ov else 4.5)
    ax.axvline(1.0 if is_bin else 0.0, color="#94a3b8", ls="--", lw=1)
    if is_bin:
        ax.set_xscale("log")
    ax.set_yticks(ys, [x[0] for x in plot_items])
    ax.set_xlabel(f"{hdr} (95% CI)")
    ax.set_title("Subgroup forest plot")
    fig.tight_layout()
    return r


# ---------------------------------------------------------------------------- clinical ML & prediction models

def decision_curve(df, outcome, prob, event_value=None, prob_ref=None, max_pt=0.8):
    import statsmodels.api as sm
    r = Report("Decision curve analysis & calibration", "Clinical utility (Net Benefit), Brier score, AUROC, and logistic calibration slope/intercept.")
    cols = [outcome, prob] + ([prob_ref] if prob_ref else [])
    d = complete(df, cols, numeric=[prob] + ([prob_ref] if prob_ref else []), rep=r)
    y, y_lab = _binary_indicator(d[outcome], event_value)
    y_arr = y.to_numpy(dtype=float)
    p1 = np.clip(d[prob].to_numpy(dtype=float), 1e-6, 1.0 - 1e-6)
    n = len(y_arr)
    prev = float(y_arr.mean())
    brier = float(np.mean((y_arr - p1) ** 2))
    # AUROC via Mann-Whitney U
    pos, neg = p1[y_arr == 1], p1[y_arr == 0]
    auc = float(stats.mannwhitneyu(pos, neg, alternative="two-sided").statistic / (len(pos) * len(neg))) if len(pos) and len(neg) else float("nan")
    # Calibration slope & intercept
    lp = np.log(p1 / (1.0 - p1))
    cal_fit = sm.Logit(y_arr, sm.add_constant(lp)).fit(disp=False, maxiter=150)
    cal_int, cal_slope = float(cal_fit.params[0]), float(cal_fit.params[1])

    r.table("Model discrimination & calibration", ["Metric", "Value", "Ideal"],
            [["N (Events)", f"{n} ({int(y_arr.sum())}, {100 * prev:.1f}%)", "—"],
             ["AUROC (C-statistic)", auc, "1.000"],
             ["Brier score", brier, "0.000"],
             ["Calibration intercept (in-the-large)", cal_int, "0.000"],
             ["Calibration slope", cal_slope, "1.000"]],
            f"Event: {outcome} = {y_lab}. Calibration slope < 1 indicates overfitting; > 1 indicates underfitting.")

    pts = np.linspace(0.01, min(0.95, float(max_pt)), 60)
    nb_mod, nb_all, nb_ref = [], [], []
    p2 = np.clip(d[prob_ref].to_numpy(dtype=float), 1e-6, 1.0 - 1e-6) if prob_ref else None
    for pt in pts:
        w = pt / (1.0 - pt)
        nb_mod.append(float(((p1 >= pt) & (y_arr == 1)).sum() / n - ((p1 >= pt) & (y_arr == 0)).sum() / n * w))
        nb_all.append(prev - (1.0 - prev) * w)
        if p2 is not None:
            nb_ref.append(float(((p2 >= pt) & (y_arr == 1)).sum() / n - ((p2 >= pt) & (y_arr == 0)).sum() / n * w))

    # Summary table at key clinical thresholds
    key_pts = [0.05, 0.10, 0.20, 0.30, 0.50]
    dca_rows = []
    for pt in key_pts:
        if pt > float(max_pt):
            continue
        w = pt / (1.0 - pt)
        nbm = float(((p1 >= pt) & (y_arr == 1)).sum() / n - ((p1 >= pt) & (y_arr == 0)).sum() / n * w)
        nba = prev - (1.0 - prev) * w
        avoided = 100.0 * (nbm - max(nba, 0.0)) / w
        dca_rows.append([f"{int(pt * 100)}%", nbm, nba, 0.0, avoided])
    r.table("Net benefit at key threshold probabilities", ["Threshold", "Model NB", "Treat All NB", "Treat None NB", "Net interventions avoided / 100"], dca_rows)

    p = plt()
    fig, (ax1, ax2) = p.subplots(1, 2, figsize=(9.2, 3.8))
    ax1.plot(pts, nb_mod, color="#1d4ed8", lw=2, label=prob)
    if p2 is not None:
        ax1.plot(pts, nb_ref, color="#0d9488", lw=1.7, ls="-.", label=prob_ref)
    ax1.plot(pts, nb_all, color="#64748b", lw=1.2, ls="--", label="Treat All")
    ax1.axhline(0, color="#0f172a", lw=1, ls=":", label="Treat None")
    ax1.set_ylim(bottom=min(-0.05, min(nb_mod) - 0.02), top=max(prev + 0.05, max(nb_mod) + 0.03))
    ax1.set_xlabel("Threshold probability")
    ax1.set_ylabel("Net benefit")
    ax1.set_title("Decision curve analysis (DCA)")
    ax1.legend(frameon=False, fontsize=8)

    # Calibration deciles
    bins = pd.qcut(p1, q=min(10, max(3, len(np.unique(p1)))), duplicates="drop")
    cal_df = pd.DataFrame({"p": p1, "y": y_arr, "b": bins}).groupby("b", observed=True).agg(mp=("p", "mean"), my=("y", "mean"))
    ax2.plot([0, 1], [0, 1], color="#94a3b8", ls="--", lw=1.1, label="Ideal")
    ax2.plot(cal_df["mp"], cal_df["my"], "o-", color="#1d4ed8", lw=1.8, ms=5, label="Observed (deciles)")
    ax2.set_xlim(0, 1)
    ax2.set_ylim(0, 1)
    ax2.set_xlabel("Predicted probability")
    ax2.set_ylabel("Observed event rate")
    ax2.set_title(f"Calibration plot (slope {cal_slope:.2f})")
    ax2.legend(frameon=False, fontsize=8)
    fig.tight_layout()
    return r


def _delong_v(pos, neg):
    m, n = len(pos), len(neg)
    # Structural components V10 (length m) and V01 (length n)
    diff = pos[:, None] - neg[None, :]
    psi = (diff > 0).astype(float) + 0.5 * (diff == 0).astype(float)
    auc = float(psi.mean())
    v10 = psi.mean(axis=1)
    v01 = psi.mean(axis=0)
    return auc, v10, v01


def delong_roc(df, outcome, score_a, score_b, event_value=None):
    r = Report("DeLong's paired ROC comparison & NRI/IDI", "Exact DeLong test for two correlated ROC curves on the same cohort, plus continuous NRI and IDI.")
    d = complete(df, [outcome, score_a, score_b], numeric=[score_a, score_b], rep=r)
    y, y_lab = _binary_indicator(d[outcome], event_value)
    y_arr = y.to_numpy(dtype=int)
    sa = d[score_a].to_numpy(dtype=float)
    sb = d[score_b].to_numpy(dtype=float)
    pos_mask, neg_mask = y_arr == 1, y_arr == 0
    m, n = int(pos_mask.sum()), int(neg_mask.sum())
    if m < 3 or n < 3:
        r.warn("Need at least 3 events and 3 non-events for DeLong's test.")
        return r

    auc_a, v10_a, v01_a = _delong_v(sa[pos_mask], sa[neg_mask])
    auc_b, v10_b, v01_b = _delong_v(sb[pos_mask], sb[neg_mask])
    s10 = np.cov(np.vstack([v10_a, v10_b]), ddof=1)
    s01 = np.cov(np.vstack([v01_a, v01_b]), ddof=1)
    S = s10 / m + s01 / n
    se_a = math.sqrt(max(float(S[0, 0]), 1e-12))
    se_b = math.sqrt(max(float(S[1, 1]), 1e-12))
    diff = auc_a - auc_b
    se_diff = math.sqrt(max(float(S[0, 0] + S[1, 1] - 2.0 * S[0, 1]), 1e-12))
    z = diff / se_diff
    pv = 2.0 * stats.norm.sf(abs(z))

    # Continuous NRI & IDI (comparing score_a as new model vs score_b as reference)
    up_ev = float((sa[pos_mask] > sb[pos_mask]).mean())
    dn_ev = float((sa[pos_mask] < sb[pos_mask]).mean())
    dn_ne = float((sa[neg_mask] < sb[neg_mask]).mean())
    up_ne = float((sa[neg_mask] > sb[neg_mask]).mean())
    nri_ev = up_ev - dn_ev
    nri_ne = dn_ne - up_ne
    nri = nri_ev + nri_ne
    se_nri = math.sqrt((up_ev + dn_ev - nri_ev ** 2) / m + (dn_ne + up_ne - nri_ne ** 2) / n)
    p_nri = 2.0 * stats.norm.sf(abs(nri / max(se_nri, 1e-12)))
    d_ev = sa[pos_mask] - sb[pos_mask]
    d_ne = sa[neg_mask] - sb[neg_mask]
    idi = float(d_ev.mean() - d_ne.mean())
    se_idi = math.sqrt(float(d_ev.var(ddof=1)) / m + float(d_ne.var(ddof=1)) / n)
    p_idi = 2.0 * stats.norm.sf(abs(idi / max(se_idi, 1e-12)))

    r.table("Paired ROC comparison (DeLong)", ["Model / Comparison", "AUROC / Δ", "SE", "95% CI", "z", "p"],
            [[score_a, auc_a, se_a, ci_fmt(max(0, auc_a - 1.96 * se_a), min(1, auc_a + 1.96 * se_a), 3), "", ""],
             [score_b, auc_b, se_b, ci_fmt(max(0, auc_b - 1.96 * se_b), min(1, auc_b + 1.96 * se_b), 3), "", ""],
             [f"Difference ({score_a} − {score_b})", diff, se_diff, ci_fmt(diff - 1.96 * se_diff, diff + 1.96 * se_diff, 3), z, p_fmt(pv)]],
            f"Event: {outcome} = {y_lab} (Events = {m}, Non-events = {n}).")
    r.table("Reclassification (New = Model A vs Reference = Model B)", ["Metric", "Estimate", "SE", "p"],
            [["Continuous NRI (total)", nri, se_nri, p_fmt(p_nri)],
             ["  Event NRI (P[up|event] − P[down|event])", nri_ev, "", ""],
             ["  Non-event NRI (P[down|non-event] − P[up|non-event])", nri_ne, "", ""],
             ["IDI (Integrated Discrimination Improvement)", idi, se_idi, p_fmt(p_idi)]])

    def _roc_pts(scores):
        order = np.argsort(-scores)
        yy = y_arr[order]
        tps = np.cumsum(yy == 1) / m
        fps = np.cumsum(yy == 0) / n
        return np.concatenate([[0.0], fps, [1.0]]), np.concatenate([[0.0], tps, [1.0]])

    fa, ta = _roc_pts(sa)
    fb, tb = _roc_pts(sb)
    p = plt()
    fig, ax = p.subplots(figsize=(5.2, 4.4))
    ax.plot(fa, ta, color="#1d4ed8", lw=2, label=f"{score_a} (AUC {auc_a:.3f})")
    ax.plot(fb, tb, color="#0d9488", lw=2, ls="--", label=f"{score_b} (AUC {auc_b:.3f})")
    ax.plot([0, 1], [0, 1], color="#cbd5e1", ls=":", lw=1)
    ax.set_xlabel("1 − Specificity (False positive rate)")
    ax.set_ylabel("Sensitivity (True positive rate)")
    ax.set_title(f"Paired ROC comparison (DeLong {p_text(pv)})")
    ax.legend(frameon=False, loc="lower right")
    fig.tight_layout()
    return r


# ---------------------------------------------------------------------------- advanced survival (competing risks & RMST)

def _aalen_johansen(times, status, primary_code=1, competing_code=2):
    uniq_t = np.sort(np.unique(times[(status == primary_code) | (status == competing_code)]))
    s_prev = 1.0
    cif = 0.0
    out_t, out_cif, out_km = [0.0], [0.0], [0.0]
    s_km = 1.0
    for t in uniq_t:
        at_risk = float(np.sum(times >= t))
        if at_risk <= 0:
            break
        d1 = float(np.sum((times == t) & (status == primary_code)))
        d2 = float(np.sum((times == t) & (status == competing_code)))
        cif += s_prev * (d1 / at_risk)
        s_prev *= (1.0 - (d1 + d2) / at_risk)
        s_km *= (1.0 - d1 / at_risk)
        out_t.append(float(t))
        out_cif.append(float(cif))
        out_km.append(float(1.0 - s_km))
    return np.array(out_t), np.array(out_cif), np.array(out_km)


def competing_risks(df, time, status, group=None, event_code=1, competing_code=2):
    r = Report("Competing risks (Aalen–Johansen CIF)", "Cumulative Incidence Function accounting for competing events vs. naive 1 − Kaplan–Meier.")
    cols = [time, status] + ([group] if group else [])
    d = complete(df, cols, numeric=[time, status], rep=r)
    t_all = d[time].to_numpy(dtype=float)
    st_all = d[status].to_numpy(dtype=int)
    ec, cc = int(event_code), int(competing_code)
    landmarks = [float(np.percentile(t_all, q)) for q in (25, 50, 75)]

    groups = [("All", d)] if not group else [(str(g), sub) for g, sub in d.groupby(group, dropna=True)]
    rows = []
    p = plt()
    fig, ax = p.subplots(figsize=(6.4, 4.0))
    colors = ["#1d4ed8", "#dc2626", "#0d9488", "#d97706", "#7c3aed"]
    for idx, (gname, sub) in enumerate(groups):
        tt = sub[time].to_numpy(dtype=float)
        ss = sub[status].to_numpy(dtype=int)
        ut, cif, km1 = _aalen_johansen(tt, ss, ec, cc)
        vals = [float(cif[np.searchsorted(ut, lm, side="right") - 1]) for lm in landmarks]
        km_end = float(km1[-1])
        rows.append([gname, len(sub), int((ss == ec).sum()), int((ss == cc).sum()), vals[0], vals[1], vals[2], float(cif[-1]), km_end])
        ax.step(ut, cif, where="post", lw=2, color=colors[idx % len(colors)], label=f"{gname} (CIF)")
        if len(groups) == 1:
            ax.step(ut, km1, where="post", lw=1.4, ls="--", color="#94a3b8", label="Naive 1 − KM (overestimate)")

    r.table("Cumulative incidence by landmark time",
            ["Group", "N", f"Primary ({ec})", f"Competing ({cc})", f"CIF @ {landmarks[0]:.1f}", f"CIF @ {landmarks[1]:.1f}", f"CIF @ {landmarks[2]:.1f}", "Max CIF", "Naive 1−KM"],
            rows, "Naive 1 − KM treats competing events as censored and overestimates cumulative incidence.")

    # Gray-style subdistribution score test across 2+ groups (Fine-Gray risk set: competing events stay at risk)
    if group and len(groups) >= 2:
        g_vals = d[group].astype(str).to_numpy()
        g_uniq = sorted(pd.unique(g_vals))
        ev_times = np.sort(np.unique(t_all[st_all == ec]))
        O = np.zeros(len(g_uniq))
        E = np.zeros(len(g_uniq))
        V = np.zeros((len(g_uniq), len(g_uniq)))
        for tk in ev_times:
            # In subdistribution risk set, subjects who had competing event remain at risk
            at_risk = (t_all >= tk) | (st_all == cc)
            d_tot = float(np.sum((t_all == tk) & (st_all == ec)))
            n_tot = float(np.sum(at_risk))
            if n_tot <= 1 or d_tot == 0:
                continue
            n_g = np.array([float(np.sum(at_risk & (g_vals == g))) for g in g_uniq])
            d_g = np.array([float(np.sum((t_all == tk) & (st_all == ec) & (g_vals == g))) for g in g_uniq])
            O += d_g
            E += d_tot * (n_g / n_tot)
            factor = d_tot * (n_tot - d_tot) / (n_tot * n_tot * (n_tot - 1.0))
            V += factor * (np.diag(n_g * n_tot) - np.outer(n_g, n_g))
        diff_oe = (O - E)[:-1]
        V_sub = V[:-1, :-1]
        try:
            chi2 = float(diff_oe @ np.linalg.pinv(V_sub) @ diff_oe)
            pv = float(stats.chi2.sf(chi2, len(g_uniq) - 1))
            r.table("Subdistribution comparison (Gray's test)", ["Groups", "χ²", "df", "p"], [[len(g_uniq), chi2, len(g_uniq) - 1, p_fmt(pv)]])
            ax.set_title(f"Competing risks CIF (Gray's test {p_text(pv)})")
        except Exception:
            ax.set_title("Competing risks CIF")
    else:
        ax.set_title("Competing risks cumulative incidence")
    ax.set_xlabel(time)
    ax.set_ylabel("Cumulative incidence")
    ax.set_ylim(0, 1.02)
    ax.legend(frameon=False)
    fig.tight_layout()
    return r


def rmst_analysis(df, time, event, group, event_value=None, tau=None):
    r = Report("Restricted mean survival time (RMST)", "Area under the Kaplan–Meier curve up to horizon τ — valid even when survival curves cross.")
    d = complete(df, [time, event, group], numeric=[time], rep=r)
    ev, ev_lab = _binary_indicator(d[event], event_value)
    d = d.assign(_ev=ev.to_numpy(dtype=int))
    g_names = sorted(d[group].astype(str).unique())
    if len(g_names) != 2:
        r.warn(f"RMST comparison requires exactly 2 groups in {group} (found {len(g_names)}).")
        return r
    g0, g1 = g_names[0], g_names[1]
    d0 = d[d[group].astype(str) == g0]
    d1 = d[d[group].astype(str) == g1]
    max_common = min(float(d0[time].max()), float(d1[time].max()))
    tau_val = float(tau) if tau is not None and float(tau) > 0 else max_common
    tau_val = min(tau_val, max_common)

    def _km_rmst(sub, horizon):
        tt = sub[time].to_numpy(dtype=float)
        ee = sub["_ev"].to_numpy(dtype=int)
        ev_t = np.sort(np.unique(tt[(ee == 1) & (tt <= horizon)]))
        ts = [0.0]
        ss = [1.0]
        s_cur = 1.0
        dj_list, nj_list = [], []
        for tk in ev_t:
            nj = float(np.sum(tt >= tk))
            dj = float(np.sum((tt == tk) & (ee == 1)))
            if nj <= 0:
                break
            s_cur *= (1.0 - dj / nj)
            ts.append(float(tk))
            ss.append(float(s_cur))
            dj_list.append(dj)
            nj_list.append(nj)
        ts.append(horizon)
        ss.append(s_cur)
        ts_a, ss_a = np.array(ts), np.array(ss)
        areas = ss_a[:-1] * np.diff(ts_a)
        rmst = float(areas.sum())
        # Greenwood variance of RMST
        var = 0.0
        for i in range(len(ev_t)):
            rem_area = float(areas[i + 1:].sum())
            nj, dj = nj_list[i], dj_list[i]
            if nj > dj:
                var += (rem_area ** 2) * (dj / (nj * (nj - dj)))
        return rmst, math.sqrt(max(var, 1e-12)), ts_a, ss_a

    r0, se0, t0, s0 = _km_rmst(d0, tau_val)
    r1, se1, t1, s1 = _km_rmst(d1, tau_val)
    diff = r1 - r0
    se_diff = math.sqrt(se1 ** 2 + se0 ** 2)
    z_d = diff / se_diff
    p_d = 2.0 * stats.norm.sf(abs(z_d))
    ratio = r1 / max(r0, 1e-12)
    se_lrat = math.sqrt((se1 / max(r1, 1e-12)) ** 2 + (se0 / max(r0, 1e-12)) ** 2)
    p_r = 2.0 * stats.norm.sf(abs(math.log(ratio) / max(se_lrat, 1e-12)))

    r.table(f"RMST up to τ = {tau_val:.2f}", ["Group / Contrast", "Estimate", "SE", "95% CI", "p"],
            [[g0, r0, se0, ci_fmt(r0 - 1.96 * se0, r0 + 1.96 * se0, 2), ""],
             [g1, r1, se1, ci_fmt(r1 - 1.96 * se1, r1 + 1.96 * se1, 2), ""],
             [f"Difference ({g1} − {g0})", diff, se_diff, ci_fmt(diff - 1.96 * se_diff, diff + 1.96 * se_diff, 2), p_fmt(p_d)],
             [f"Ratio ({g1} / {g0})", ratio, "", ci_fmt(math.exp(math.log(ratio) - 1.96 * se_lrat), math.exp(math.log(ratio) + 1.96 * se_lrat), 2), p_fmt(p_r)]],
            f"Event: {event} = {ev_lab}. Horizon τ = {tau_val:.2f}.")
    r.text(f"Up to {time} = {tau_val:.2f}, {g1} gained {diff:.2f} time units (95% CI {diff - 1.96 * se_diff:.2f} to {diff + 1.96 * se_diff:.2f}, {p_text(p_d)}) relative to {g0}.")

    p = plt()
    fig, ax = p.subplots(figsize=(6.2, 3.8))
    ax.step(t0, s0, where="post", color="#64748b", lw=2, label=f"{g0} (RMST {r0:.2f})")
    ax.step(t1, s1, where="post", color="#1d4ed8", lw=2, label=f"{g1} (RMST {r1:.2f})")
    ax.fill_between(t1, s1, step="post", alpha=0.12, color="#1d4ed8")
    ax.axvline(tau_val, color="#dc2626", ls="--", lw=1.1, label=f"τ = {tau_val:.2f}")
    ax.set_xlabel(time)
    ax.set_ylabel("Survival probability")
    ax.set_ylim(0, 1.03)
    ax.set_title(f"Restricted mean survival time (Δ = {diff:.2f}, {p_text(p_d)})")
    ax.legend(frameon=False)
    fig.tight_layout()
    return r


# ---------------------------------------------------------------------------- method comparison & clinical trial plots

def passing_bablok(df, method_a, method_b, variance_ratio=1.0):
    r = Report("Passing–Bablok & Deming regression", "Method-comparison regression accounting for measurement error in both assays (reference = Method A, new = Method B).")
    d = complete(df, [method_a, method_b], numeric=[method_a, method_b], rep=r)
    x = d[method_a].to_numpy(dtype=float)
    y = d[method_b].to_numpy(dtype=float)
    n = len(x)
    if n < 5:
        r.warn("Need at least 5 paired measurements for Passing–Bablok / Deming regression.")
        return r

    # Passing-Bablok (1983) shifted median of pairwise slopes
    slopes = []
    # Cap pairwise loop for very large datasets by deterministic subsampling if n > 400
    if n > 400:
        idx = np.linspace(0, n - 1, 400).astype(int)
        xs, ys = x[idx], y[idx]
    else:
        xs, ys = x, y
    ns = len(xs)
    for i in range(ns - 1):
        dx = xs[i + 1:] - xs[i]
        dy = ys[i + 1:] - ys[i]
        mask = ~((dx == 0) & (dy == 0))
        dx, dy = dx[mask], dy[mask]
        s = np.where(dx == 0, np.where(dy > 0, np.inf, -np.inf), dy / dx)
        s = s[s != -1.0]
        slopes.append(s)
    S = np.sort(np.concatenate(slopes)) if slopes else np.array([1.0])
    N = len(S)
    K = int(np.sum(S < -1.0))
    if N % 2 == 1:
        b_pb = float(S[(N - 1) // 2 + K]) if ((N - 1) // 2 + K) < N else float(np.median(S))
    else:
        idx1 = min(N - 1, N // 2 - 1 + K)
        idx2 = min(N - 1, N // 2 + K)
        b_pb = float(0.5 * (S[idx1] + S[idx2]))
    a_pb = float(np.median(y - b_pb * x))
    c_gamma = 1.959964 * math.sqrt(ns * (ns - 1) * (2 * ns + 5) / 18.0)
    m1 = max(0, int(round((N - c_gamma) / 2.0)))
    m2 = min(N - 1, N - 1 - m1)
    b_lo = float(S[min(N - 1, m1 + K)])
    b_hi = float(S[min(N - 1, m2 + K)])
    a_lo = float(np.median(y - b_hi * x))
    a_hi = float(np.median(y - b_lo * x))

    # Deming regression with variance ratio lambda = var(ey)/var(ex)
    lam = max(float(variance_ratio), 1e-6)
    mx, my = float(x.mean()), float(y.mean())
    sxx = float(np.sum((x - mx) ** 2)) / (n - 1)
    syy = float(np.sum((y - my) ** 2)) / (n - 1)
    sxy = float(np.sum((x - mx) * (y - my))) / (n - 1)
    b_dem = ((syy - lam * sxx) + math.sqrt((syy - lam * sxx) ** 2 + 4.0 * lam * sxy ** 2)) / (2.0 * sxy) if sxy != 0 else 1.0
    a_dem = my - b_dem * mx

    r.table("Method comparison regression", ["Method", "Slope (95% CI)", "Intercept (95% CI)", "Proportional bias?", "Systematic bias?"],
            [["Passing–Bablok", f"{b_pb:.3f} ({b_lo:.3f} to {b_hi:.3f})", f"{a_pb:.3f} ({a_lo:.3f} to {a_hi:.3f})",
              "No (CI includes 1)" if b_lo <= 1.0 <= b_hi else "Yes (CI excludes 1)",
              "No (CI includes 0)" if a_lo <= 0.0 <= a_hi else "Yes (CI excludes 0)"],
             [f"Deming (λ = {lam:g})", f"{b_dem:.3f}", f"{a_dem:.3f}", "—", "—"]],
            f"Reference = {method_a}, New assay = {method_b} (N = {n}).")

    p = plt()
    fig, ax = p.subplots(figsize=(5.4, 4.4))
    ax.scatter(x, y, s=22, alpha=0.65, color="#334155")
    xg = np.linspace(float(x.min()), float(x.max()), 50)
    ax.plot(xg, xg, color="#94a3b8", ls=":", lw=1.2, label="Identity (y = x)")
    ax.plot(xg, a_pb + b_pb * xg, color="#1d4ed8", lw=2, label=f"Passing–Bablok (y = {a_pb:.2f} + {b_pb:.2f}x)")
    ax.plot(xg, a_dem + b_dem * xg, color="#0d9488", ls="--", lw=1.6, label=f"Deming (y = {a_dem:.2f} + {b_dem:.2f}x)")
    ax.set_xlabel(method_a)
    ax.set_ylabel(method_b)
    ax.set_title("Method comparison regression")
    ax.legend(frameon=False, fontsize=8)
    fig.tight_layout()
    return r


def clinical_trial_plots(df, subject, value, group=None, kind="waterfall", event_col=None):
    r = Report(f"Clinical trial {kind} plot", "RECIST-style waterfall plot (% change from baseline) or swimmer plot (subject follow-up duration).")
    cols = [subject, value] + ([group] if group else []) + ([event_col] if event_col else [])
    d = complete(df, cols, numeric=[value], rep=r).copy()
    if len(d) > 80:
        r.warn(f"Showing top 80 of {len(d)} subjects for visual clarity.")
        d = d.head(80)
    p = plt()
    if kind == "swimmer":
        d = d.sort_values(value, ascending=True).reset_index(drop=True)
        fig, ax = p.subplots(figsize=(7.0, max(3.2, 0.24 * len(d) + 1.0)))
        palette = ["#1d4ed8", "#0d9488", "#d97706", "#dc2626", "#7c3aed"]
        g_map = {}
        if group:
            for i, g in enumerate(sorted(d[group].astype(str).unique())):
                g_map[g] = palette[i % len(palette)]
        for i, row in d.iterrows():
            col = g_map.get(str(row[group]), "#1d4ed8") if group else "#1d4ed8"
            ax.barh(i, float(row[value]), height=0.72, color=col, alpha=0.88)
            if event_col and str(row[event_col]).strip() not in ("", "0", "False", "No", "nan"):
                ax.plot(float(row[value]), i, marker="D", color="#dc2626", ms=5)
        ax.set_yticks(range(len(d)), d[subject].astype(str), fontsize=7)
        ax.set_xlabel(value)
        ax.set_title("Swimmer plot (subject follow-up & events)")
        r.table("Follow-up summary", ["N subjects", "Median duration", "Min", "Max"],
                [[len(d), float(d[value].median()), float(d[value].min()), float(d[value].max())]])
    else:
        d = d.sort_values(value, ascending=False).reset_index(drop=True)
        vals = d[value].to_numpy(dtype=float)
        fig, ax = p.subplots(figsize=(7.4, 4.0))
        bar_cols = ["#059669" if v <= -30 else "#dc2626" if v >= 20 else "#3b82f6" for v in vals]
        ax.bar(np.arange(len(vals)), vals, color=bar_cols, width=0.8)
        ax.axhline(-30, color="#059669", ls="--", lw=1.1, label="Partial response (−30%)")
        ax.axhline(20, color="#dc2626", ls="--", lw=1.1, label="Progressive disease (+20%)")
        ax.axhline(0, color="#0f172a", lw=0.8)
        ax.set_ylabel(f"{value} (% change)")
        ax.set_xlabel("Subjects (sorted by best response)")
        ax.set_title("Waterfall plot (RECIST response thresholds)")
        ax.legend(frameon=False, fontsize=8)
        pr = int(np.sum(vals <= -30))
        pd_n = int(np.sum(vals >= 20))
        sd_n = len(vals) - pr - pd_n
        r.table("RECIST response distribution", ["Category", "Count", "Percent"],
                [["Partial / Complete Response (≤ −30%)", pr, f"{100 * pr / len(vals):.1f}%"],
                 ["Stable Disease (−30% to +20%)", sd_n, f"{100 * sd_n / len(vals):.1f}%"],
                 ["Progressive Disease (≥ +20%)", pd_n, f"{100 * pd_n / len(vals):.1f}%"]])
    fig.tight_layout()
    return r


# ---------------------------------------------------------------------------- DTA meta-analysis & meta-regression

def dta_meta(df, tp, fp, fn, tn, label=None):
    from statsmodels.stats.meta_analysis import combine_effects
    import statsmodels.api as sm
    r = Report("Diagnostic test accuracy (DTA) meta-analysis", "DerSimonian–Laird pooled sensitivity/specificity/DOR, Moses–Littenberg SROC curve, and Deeks' funnel test.")
    cols = [tp, fp, fn, tn] + ([label] if label else [])
    d = complete(df, cols, numeric=[tp, fp, fn, tn], rep=r)
    k = len(d)
    if k < 3:
        r.warn("Need at least 3 studies for DTA meta-analysis and SROC estimation.")
        return r
    TP = d[tp].to_numpy(dtype=float) + 0.5
    FP = d[fp].to_numpy(dtype=float) + 0.5
    FN = d[fn].to_numpy(dtype=float) + 0.5
    TN = d[tn].to_numpy(dtype=float) + 0.5
    sens = TP / (TP + FN)
    spec = TN / (TN + FP)
    lsens = np.log(sens / (1.0 - sens))
    vsens = 1.0 / TP + 1.0 / FN
    lspec = np.log(spec / (1.0 - spec))
    vspec = 1.0 / TN + 1.0 / FP
    ldor = lsens + lspec
    vdor = vsens + vspec

    res_se = combine_effects(lsens, vsens, method_re="dl")
    res_sp = combine_effects(lspec, vspec, method_re="dl")
    res_dor = combine_effects(ldor, vdor, method_re="dl")

    inv_logit = lambda x: 1.0 / (1.0 + math.exp(-x))
    p_se = inv_logit(float(res_se.mean_effect_re))
    p_se_lo, p_se_hi = inv_logit(float(res_se.conf_int_eff()[1][0])), inv_logit(float(res_se.conf_int_eff()[1][1]))
    p_sp = inv_logit(float(res_sp.mean_effect_re))
    p_sp_lo, p_sp_hi = inv_logit(float(res_sp.conf_int_eff()[1][0])), inv_logit(float(res_sp.conf_int_eff()[1][1]))
    p_dor = math.exp(float(res_dor.mean_effect_re))
    p_dor_lo, p_dor_hi = math.exp(float(res_dor.conf_int_eff()[1][0])), math.exp(float(res_dor.conf_int_eff()[1][1]))
    lr_pos = p_se / max(1.0 - p_sp, 1e-9)
    lr_neg = (1.0 - p_se) / max(p_sp, 1e-9)

    # Moses-Littenberg SROC: D = a + b*S where D = lsens + lspec, S = lsens - lspec
    S_var = lsens - lspec
    w_sroc = 1.0 / vdor
    sroc_fit = sm.WLS(ldor, sm.add_constant(S_var), weights=w_sroc).fit()
    a_sroc, b_sroc = float(sroc_fit.params[0]), float(sroc_fit.params[1])
    fpr_grid = np.linspace(0.005, 0.995, 120)
    logit_fpr = np.log(fpr_grid / (1.0 - fpr_grid))
    # D = logit(TPR) - logit(FPR), S = logit(TPR) + logit(FPR) => logit(TPR) = (a + (1+b)*logit(FPR)) / (1-b)
    denom_b = 1.0 - b_sroc if abs(1.0 - b_sroc) > 0.1 else 1.0
    logit_tpr = np.clip((a_sroc + (1.0 + b_sroc) * logit_fpr) / denom_b, -15, 15)
    tpr_grid = 1.0 / (1.0 + np.exp(-logit_tpr))
    sroc_auc = float(np.trapezoid(tpr_grid, fpr_grid)) if hasattr(np, "trapezoid") else float(np.trapz(tpr_grid, fpr_grid))

    # Deeks' funnel plot asymmetry test
    n1 = TP + FN
    n2 = TN + FP
    ess = (4.0 * n1 * n2) / (n1 + n2)
    inv_sqrt_ess = 1.0 / np.sqrt(ess)
    deeks_fit = sm.WLS(ldor, sm.add_constant(inv_sqrt_ess), weights=ess).fit()
    p_deeks = float(deeks_fit.pvalues[1])

    r.table("Pooled diagnostic accuracy (random effects)", ["Metric", "Estimate", "95% CI", "I²"],
            [["Sensitivity", f"{100 * p_se:.1f}%", f"{100 * p_se_lo:.1f}% to {100 * p_se_hi:.1f}%", f"{100 * res_se.i2:.1f}%"],
             ["Specificity", f"{100 * p_sp:.1f}%", f"{100 * p_sp_lo:.1f}% to {100 * p_sp_hi:.1f}%", f"{100 * res_sp.i2:.1f}%"],
             ["Diagnostic Odds Ratio (DOR)", p_dor, ci_fmt(p_dor_lo, p_dor_hi, 2), f"{100 * res_dor.i2:.1f}%"],
             ["Positive Likelihood Ratio (LR+)", lr_pos, "—", "—"],
             ["Negative Likelihood Ratio (LR−)", lr_neg, "—", "—"],
             ["SROC Area Under Curve (AUC)", sroc_auc, "—", "—"],
             ["Deeks' publication bias test (p)", p_fmt(p_deeks), "p < 0.10 suggests asymmetry", "—"]],
            f"Based on k = {k} diagnostic accuracy studies (0.5 continuity correction applied).")

    p = plt()
    fig, ax = p.subplots(figsize=(5.4, 4.6))
    ax.scatter(1.0 - spec, sens, s=np.clip(np.sqrt(n1 + n2) * 4, 25, 180), alpha=0.65, color="#64748b", label="Primary studies")
    ax.plot(fpr_grid, tpr_grid, color="#1d4ed8", lw=2.2, label=f"SROC curve (AUC = {sroc_auc:.3f})")
    ax.plot(1.0 - p_sp, p_se, "D", color="#dc2626", ms=8, label=f"Summary point ({100 * p_se:.1f}% / {100 * p_sp:.1f}%)")
    ax.plot([0, 1], [0, 1], color="#cbd5e1", ls=":", lw=1)
    ax.set_xlim(0, 1)
    ax.set_ylim(0, 1)
    ax.set_xlabel("1 − Specificity (False positive rate)")
    ax.set_ylabel("Sensitivity (True positive rate)")
    ax.set_title("Summary ROC (SROC) curve")
    ax.legend(frameon=False, loc="lower right", fontsize=8)
    fig.tight_layout()
    return r


def meta_regression(df, effect, moderator, se=None, ci_low=None, ci_high=None, log_scale=False):
    import statsmodels.api as sm
    from statsmodels.stats.meta_analysis import combine_effects
    r = Report("Mixed-effects meta-regression", "Explains study-level heterogeneity (I²) using a continuous moderator via weighted least squares + DerSimonian–Laird τ².")
    cols = [effect, moderator] + [c for c in (se, ci_low, ci_high) if c]
    d = complete(df, cols, numeric=cols, rep=r)
    y = d[effect].to_numpy(dtype=float)
    if log_scale:
        y = np.log(y)
    if se:
        s = d[se].to_numpy(dtype=float)
    else:
        lo, hi = d[ci_low].to_numpy(dtype=float), d[ci_high].to_numpy(dtype=float)
        if log_scale:
            lo, hi = np.log(lo), np.log(hi)
        s = (hi - lo) / (2.0 * 1.959964)
    v = s ** 2
    x = d[moderator].to_numpy(dtype=float)
    X = sm.add_constant(x)

    # Base tau2 without moderator
    base_tau2 = float(combine_effects(y, v, method_re="dl").tau2)
    # Fixed-effect WLS residuals to estimate residual tau2 (DerSimonian-Laird method of moments)
    w_fe = 1.0 / v
    fit_fe = sm.WLS(y, X, weights=w_fe).fit()
    Q_e = float(np.sum(w_fe * (y - fit_fe.fittedvalues) ** 2))
    df_e = max(1, len(y) - 2)
    W_mat = np.diag(w_fe)
    XtWX_inv = np.linalg.pinv(X.T @ W_mat @ X)
    C_val = float(np.sum(w_fe) - np.trace(XtWX_inv @ (X.T @ (W_mat @ W_mat) @ X)))
    tau2_res = max(0.0, (Q_e - df_e) / max(C_val, 1e-12))
    r2_het = max(0.0, min(1.0, 1.0 - tau2_res / base_tau2)) if base_tau2 > 0 else 0.0

    w_re = 1.0 / (v + tau2_res)
    fit_re = sm.WLS(y, X, weights=w_re).fit()
    b0, b1 = float(fit_re.params[0]), float(fit_re.params[1])
    se0, se1 = float(fit_re.bse[0]), float(fit_re.bse[1])
    p0, p1 = float(fit_re.pvalues[0]), float(fit_re.pvalues[1])

    r.table("Meta-regression coefficients", ["Term", "Estimate", "SE", "95% CI", "p"],
            [["Intercept", b0, se0, ci_fmt(b0 - 1.96 * se0, b0 + 1.96 * se0, 3), p_fmt(p0)],
             [moderator, b1, se1, ci_fmt(b1 - 1.96 * se1, b1 + 1.96 * se1, 3), p_fmt(p1)]],
            f"k = {len(y)} studies. Residual τ² = {tau2_res:.4f} (baseline τ² = {base_tau2:.4f}); R² (heterogeneity explained) = {100 * r2_het:.1f}%.")

    p = plt()
    fig, ax = p.subplots(figsize=(6.0, 4.0))
    sizes = np.clip(w_re / np.max(w_re) * 220, 24, 240)
    ax.scatter(x, y, s=sizes, alpha=0.65, color="#1d4ed8", edgecolor="#fff", lw=0.8)
    xg = np.linspace(float(x.min()), float(x.max()), 60)
    ax.plot(xg, b0 + b1 * xg, color="#dc2626", lw=2, label=f"Slope = {b1:.3f} ({p_text(p1)})")
    ax.set_xlabel(moderator)
    ax.set_ylabel(f"log({effect})" if log_scale else effect)
    ax.set_title(f"Meta-regression bubble plot (R² = {100 * r2_het:.1f}%)")
    ax.legend(frameon=False)
    fig.tight_layout()
    return r


# ---------------------------------------------------------------------------- molecular biology & bioinformatics

def _bh_fdr(pvals):
    p = np.asarray(pvals, dtype=float)
    n = len(p)
    if n == 0:
        return np.array([])
    order = np.argsort(p)
    ranked = p[order]
    q = ranked * n / np.arange(1, n + 1)
    q = np.minimum.accumulate(q[::-1])[::-1]
    q = np.clip(q, 0.0, 1.0)
    out = np.empty(n)
    out[order] = q
    return out


def differential_expression(df, group, features, case_value=None, log_transformed=False, fdr=0.05):
    r = Report("Differential expression & volcano plot", "Feature-wise fold-change (log₂FC), Welch t-test, and Benjamini–Hochberg FDR correction across genes/proteins/biomarkers.")
    feats = list(features) if isinstance(features, (list, tuple)) else [features]
    d = df[[group] + feats].dropna(subset=[group]).copy()
    g_ind, case_lab = _binary_indicator(d[group], case_value)
    rows = []
    for f in feats:
        vals = pd.to_numeric(d[f], errors="coerce")
        x1 = vals[g_ind == 1].dropna().to_numpy(dtype=float)
        x0 = vals[g_ind == 0].dropna().to_numpy(dtype=float)
        if len(x1) < 2 or len(x0) < 2:
            continue
        m1, m0 = float(x1.mean()), float(x0.mean())
        if log_transformed:
            lfc = m1 - m0
        else:
            lfc = math.log2((max(m1, 1e-9) + 1e-6) / (max(m0, 1e-9) + 1e-6))
        t_st, pv = stats.ttest_ind(x1, x0, equal_var=False)
        rows.append([f, m1, m0, lfc, float(t_st), float(pv)])
    if not rows:
        r.warn("No valid numeric features with ≥2 observations per group.")
        return r
    pvals = np.array([row[5] for row in rows])
    qvals = _bh_fdr(pvals)
    bonf = np.minimum(1.0, pvals * len(pvals))
    enriched = []
    for row, qv, bv in zip(rows, qvals, bonf):
        sig = "Up" if (qv < fdr and row[3] > 0) else ("Down" if (qv < fdr and row[3] < 0) else "NS")
        enriched.append([row[0], row[1], row[2], row[3], p_fmt(row[5]), p_fmt(qv), p_fmt(bv), sig, row[5], qv])
    enriched.sort(key=lambda z: z[8])

    n_up = sum(1 for z in enriched if z[7] == "Up")
    n_dn = sum(1 for z in enriched if z[7] == "Down")
    r.table(f"Top differentially expressed features (FDR < {fdr})",
            ["Feature", f"Mean ({case_lab})", "Mean (Control)", "log₂FC", "p", "FDR (BH q)", "Bonferroni", "Status"],
            [z[:8] for z in enriched[:40]],
            f"Tested {len(enriched)} features: {n_up} upregulated, {n_dn} downregulated at BH-FDR < {fdr}.")

    p = plt()
    fig, ax = p.subplots(figsize=(6.2, 4.2))
    lfcs = np.array([z[3] for z in enriched])
    neg_logp = -np.log10(np.maximum([z[8] for z in enriched], 1e-300))
    cols = ["#dc2626" if z[7] == "Up" else "#1d4ed8" if z[7] == "Down" else "#94a3b8" for z in enriched]
    ax.scatter(lfcs, neg_logp, c=cols, s=36, alpha=0.82, edgecolor="#fff", lw=0.4)
    ax.axhline(-math.log10(fdr), color="#64748b", ls="--", lw=1)
    ax.axvline(1.0, color="#cbd5e1", ls=":", lw=1)
    ax.axvline(-1.0, color="#cbd5e1", ls=":", lw=1)
    for z in enriched[:8]:
        if z[7] != "NS":
            ax.annotate(z[0], (z[3], -math.log10(max(z[8], 1e-300))), fontsize=7.5, xytext=(4, 3), textcoords="offset points")
    ax.set_xlabel("log₂ Fold Change")
    ax.set_ylabel("−log₁₀(p-value)")
    ax.set_title(f"Volcano plot ({n_up} up, {n_dn} down at FDR < {fdr})")
    fig.tight_layout()
    return r


def multiple_testing(df, p_col, label=None, alpha=0.05):
    from statsmodels.stats.multitest import multipletests
    r = Report("Multiple testing correction (FDR / FWER)", "Benjamini–Hochberg FDR, Benjamini–Yekutieli, Holm–Bonferroni, and Bonferroni adjusted p-values.")
    cols = [p_col] + ([label] if label else [])
    d = complete(df, cols, numeric=[p_col], rep=r)
    pv = np.clip(d[p_col].to_numpy(dtype=float), 0.0, 1.0)
    lbls = d[label].astype(str).tolist() if label else [f"Test {i + 1}" for i in range(len(pv))]
    rej_bh, q_bh, _, _ = multipletests(pv, alpha=alpha, method="fdr_bh")
    rej_by, q_by, _, _ = multipletests(pv, alpha=alpha, method="fdr_by")
    rej_hm, q_hm, _, _ = multipletests(pv, alpha=alpha, method="holm")
    rej_bf, q_bf, _, _ = multipletests(pv, alpha=alpha, method="bonferroni")
    r.table(f"Summary at α = {alpha}", ["Method", "Significant tests", "% of total"],
            [["Unadjusted (raw p)", int(np.sum(pv < alpha)), f"{100 * np.mean(pv < alpha):.1f}%"],
             ["Benjamini–Hochberg (FDR)", int(np.sum(rej_bh)), f"{100 * np.mean(rej_bh):.1f}%"],
             ["Benjamini–Yekutieli (FDR)", int(np.sum(rej_by)), f"{100 * np.mean(rej_by):.1f}%"],
             ["Holm–Bonferroni (FWER)", int(np.sum(rej_hm)), f"{100 * np.mean(rej_hm):.1f}%"],
             ["Bonferroni (FWER)", int(np.sum(rej_bf)), f"{100 * np.mean(rej_bf):.1f}%"]])
    order = np.argsort(pv)[:40]
    r.table("Top adjusted results", ["Feature", "Raw p", "BH q-value", "Holm p", "Bonferroni p", "BH Significant"],
            [[lbls[i], p_fmt(pv[i]), p_fmt(q_bh[i]), p_fmt(q_hm[i]), p_fmt(q_bf[i]), "Yes" if rej_bh[i] else "No"] for i in order])
    p = plt()
    fig, ax = p.subplots(figsize=(5.6, 3.4))
    ax.hist(pv, bins=20, range=(0, 1), color="#1d4ed8", alpha=0.75, edgecolor="#fff")
    ax.axhline(len(pv) / 20.0, color="#dc2626", ls="--", lw=1.1, label="Uniform null")
    ax.set_xlabel("Raw p-value")
    ax.set_ylabel("Count")
    ax.set_title("p-value distribution")
    ax.legend(frameon=False)
    fig.tight_layout()
    return r


def hardy_weinberg(df, genotype, outcome=None, case_value=None):
    r = Report("Hardy–Weinberg equilibrium & genetic association", "Exact χ² HWE test, Minor Allele Frequency (MAF), and case-control allelic/dominant/recessive odds ratios.")
    cols = [genotype] + ([outcome] if outcome else [])
    d = complete(df, cols, rep=r)
    vc = d[genotype].astype(str).value_counts()
    if len(vc) != 3:
        r.warn(f"Expected 3 genotypes (e.g. AA, Aa, aa or 0, 1, 2) in {genotype}; found {len(vc)}: {list(vc.index)}.")
        return r
    # Order genotypes: homozygous major, heterozygous, homozygous minor
    levs = sorted(vc.index.tolist())
    # If numeric 0,1,2 -> keep order; if string like AA, Aa, aa -> detect het (2 distinct chars)
    het = [g for g in levs if len(g) == 2 and g[0] != g[1]]
    if len(het) == 1:
        homs = sorted([g for g in levs if g != het[0]], key=lambda g: -vc[g])
        g0, g1, g2 = homs[0], het[0], homs[1]
    else:
        g0, g1, g2 = levs[0], levs[1], levs[2]

    def _hwe_row(label_str, series):
        n0 = int((series == g0).sum())
        n1 = int((series == g1).sum())
        n2 = int((series == g2).sum())
        n = n0 + n1 + n2
        p_al = (2 * n0 + n1) / (2 * n)
        q_al = 1.0 - p_al
        e0, e1, e2 = n * p_al ** 2, 2 * n * p_al * q_al, n * q_al ** 2
        chi2 = sum((o - e) ** 2 / max(e, 1e-12) for o, e in ((n0, e0), (n1, e1), (n2, e2)))
        pv = float(stats.chi2.sf(chi2, 1))
        return [label_str, n, f"{n0} ({e0:.1f})", f"{n1} ({e1:.1f})", f"{n2} ({e2:.1f})", f"{100 * min(p_al, q_al):.1f}%", chi2, p_fmt(pv)], (n0, n1, n2)

    hwe_rows = []
    all_row, _ = _hwe_row("All subjects", d[genotype].astype(str))
    hwe_rows.append(all_row)

    if outcome:
        y, y_lab = _binary_indicator(d[outcome], case_value)
        c_row, (c0, c1, c2) = _hwe_row(f"Cases ({y_lab})", d.loc[y == 1, genotype].astype(str))
        u_row, (u0, u1, u2) = _hwe_row("Controls", d.loc[y == 0, genotype].astype(str))
        hwe_rows.extend([c_row, u_row])

        def _or2x2(a, b, c, dd):
            if min(a, b, c, dd) == 0:
                a, b, c, dd = a + 0.5, b + 0.5, c + 0.5, dd + 0.5
            orr = (a * dd) / (b * c)
            se = math.sqrt(1 / a + 1 / b + 1 / c + 1 / dd)
            z = math.log(orr) / se
            return orr, ci_fmt(math.exp(math.log(orr) - 1.96 * se), math.exp(math.log(orr) + 1.96 * se), 2), p_fmt(2 * stats.norm.sf(abs(z)))

        models = [
            ("Allelic (minor vs major)", *_or2x2(2 * c2 + c1, 2 * c0 + c1, 2 * u2 + u1, 2 * u0 + u1)),
            (f"Dominant ({g1}+{g2} vs {g0})", *_or2x2(c1 + c2, c0, u1 + u2, u0)),
            (f"Recessive ({g2} vs {g0}+{g1})", *_or2x2(c2, c0 + c1, u2, u0 + u1)),
            (f"Heterozygous ({g1} vs {g0})", *_or2x2(c1, c0, u1, u0)),
        ]
        r.table("Case–control genetic association", ["Inheritance model", "Odds Ratio", "95% CI", "p"], models)

    r.table("Hardy–Weinberg equilibrium", ["Group", "N", f"{g0} (Exp)", f"{g1} (Exp)", f"{g2} (Exp)", "MAF", "HWE χ²", "HWE p"], hwe_rows,
            "HWE p < 0.05 in controls may indicate genotyping error or population stratification.")
    return r


def pathway_enrichment(df, pathway, overlap, pathway_size, background_size=20000, query_size=100):
    r = Report("Pathway / gene-set over-representation analysis", "Exact hypergeometric test with Fold Enrichment and Benjamini–Hochberg FDR.")
    d = complete(df, [pathway, overlap, pathway_size], numeric=[overlap, pathway_size], rep=r)
    M = int(background_size)
    N = int(query_size)
    rows = []
    for _, row in d.iterrows():
        k = int(row[overlap])
        K = int(row[pathway_size])
        exp_k = max(N * K / max(M, 1), 1e-9)
        fe = k / exp_k
        pv = float(stats.hypergeom.sf(k - 1, M, K, N))
        rows.append([str(row[pathway]), k, K, fe, pv])
    pvals = np.array([x[4] for x in rows])
    qvals = _bh_fdr(pvals)
    out = sorted([[x[0], x[1], x[2], x[3], p_fmt(x[4]), p_fmt(q), x[4], q] for x, q in zip(rows, qvals)], key=lambda z: z[6])
    r.table("Enriched pathways", ["Pathway / Term", "Overlap (k)", "Set size (K)", "Fold enrichment", "p", "FDR (BH q)"],
            [z[:6] for z in out[:30]], f"Background universe M = {M:,}; query gene list N = {N:,}.")

    top = out[:15][::-1]
    p = plt()
    fig, ax = p.subplots(figsize=(6.4, max(3.0, 0.34 * len(top) + 1.0)))
    ys = np.arange(len(top))
    sc = ax.scatter([z[3] for z in top], ys, s=[max(35, z[1] * 14) for z in top],
                    c=[-math.log10(max(z[7], 1e-300)) for z in top], cmap="viridis", edgecolor="#0f172a", lw=0.5)
    ax.set_yticks(ys, [z[0][:38] for z in top])
    ax.set_xlabel("Fold enrichment")
    ax.set_title("Pathway enrichment dot plot (size = overlap, color = −log₁₀ FDR)")
    fig.colorbar(sc, ax=ax, label="−log₁₀(FDR)")
    fig.tight_layout()
    return r


