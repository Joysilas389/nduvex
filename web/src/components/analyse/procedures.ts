// The statistics menu: every procedure a researcher would look for in SPSS or Stata, each as a
// short form. A form becomes one line of Python that calls NDUVEX's procedure library
// (src/code/nd_stats.py), so every result can be reproduced, edited and rerun in the Code studio.

export type FieldKind =
  | "num" | "cat" | "any"        // one column: numeric, grouping, or either
  | "nums" | "cats" | "anys"     // several columns
  | "predictors"                 // several columns; label columns are entered as categorical
  | "value"                      // a value of another field's column, such as the event level
  | "number" | "choice" | "bool" | "text";

export type Field = {
  key: string;
  label: string;
  kind: FieldKind;
  optional?: boolean;
  default?: string | number | boolean;
  options?: [string, string][];
  /** For "value": the field whose column's values to offer. */
  of?: string;
  hint?: string;
  min?: number;
};

export type Procedure = { id: string; group: string; name: string; note: string; fn: string; fields: Field[]; stata: string; spss: string };

const Y = (label = "Outcome"): Field => ({ key: "outcome", label, kind: "any" });
const PRED: Field = { key: "predictors", label: "Predictors", kind: "predictors", hint: "Label columns are entered as categorical, with the first level as reference." };

export const PROCEDURES: Procedure[] = [
  // Descriptive statistics
  { id: "descriptives", group: "Descriptive statistics", name: "Descriptives", note: "Mean, SD, 95% CI, median, IQR, range, skewness, kurtosis", fn: "descriptives", stata: "summarize, detail", spss: "DESCRIPTIVES / EXAMINE",
    fields: [{ key: "variables", label: "Variables", kind: "nums" }, { key: "by", label: "Split by", kind: "cat", optional: true }] },
  { id: "frequencies", group: "Descriptive statistics", name: "Frequencies", note: "Counts, percent, valid and cumulative percent, bar chart", fn: "frequencies", stata: "tabulate", spss: "FREQUENCIES",
    fields: [{ key: "variable", label: "Variable", kind: "any" }, { key: "sort", label: "Order", kind: "choice", options: [["count", "By count"], ["value", "By value"]], default: "count" }] },
  { id: "normality", group: "Descriptive statistics", name: "Explore normality", note: "Shapiro–Wilk, Lilliefors, Q–Q plots", fn: "normality", stata: "swilk, qnorm", spss: "EXAMINE /PLOT NPPLOT",
    fields: [{ key: "variable", label: "Variable", kind: "num" }, { key: "by", label: "By group", kind: "cat", optional: true }] },
  { id: "crosstab", group: "Descriptive statistics", name: "Crosstabs", note: "Chi-square, Fisher's exact, Cramér's V, OR and RR for 2×2", fn: "crosstab", stata: "tabulate r c, chi2 exact V", spss: "CROSSTABS /STATISTICS=CHISQ PHI RISK",
    fields: [{ key: "row", label: "Rows", kind: "cat" }, { key: "col", label: "Columns", kind: "cat" }] },

  // Compare means
  { id: "ttest_one", group: "Compare means", name: "One-sample t-test", note: "Against a test value", fn: "ttest_one", stata: "ttest var == value", spss: "T-TEST /TESTVAL",
    fields: [{ key: "variable", label: "Variable", kind: "num" }, { key: "mu", label: "Test value", kind: "number", default: 0 }] },
  { id: "ttest_ind", group: "Compare means", name: "Independent-samples t-test", note: "Student and Welch, Levene, Hedges' g", fn: "ttest_ind", stata: "ttest var, by(group) unequal", spss: "T-TEST GROUPS",
    fields: [{ key: "variable", label: "Test variable", kind: "num" }, { key: "group", label: "Grouping variable (two groups)", kind: "cat" }] },
  { id: "ttest_paired", group: "Compare means", name: "Paired-samples t-test", note: "Two measurements on the same subjects", fn: "ttest_paired", stata: "ttest a == b", spss: "T-TEST PAIRS",
    fields: [{ key: "a", label: "First measurement", kind: "num" }, { key: "b", label: "Second measurement", kind: "num" }] },
  { id: "anova_oneway", group: "Compare means", name: "One-way ANOVA", note: "Welch ANOVA, η², ω², Tukey or Bonferroni post hoc", fn: "anova_oneway", stata: "oneway y g, tabulate / pwmean", spss: "ONEWAY /POSTHOC",
    fields: [{ key: "variable", label: "Dependent variable", kind: "num" }, { key: "group", label: "Factor", kind: "cat" },
      { key: "posthoc", label: "Post hoc", kind: "choice", options: [["tukey", "Tukey HSD"], ["bonferroni", "Bonferroni (Welch t)"], ["holm", "Holm (Welch t)"], ["none", "None"]], default: "tukey" }] },
  { id: "anova_factorial", group: "Compare means", name: "Factorial ANOVA / ANCOVA", note: "Two or more factors, interactions, covariates, partial η²", fn: "anova_factorial", stata: "anova y a##b c.cov", spss: "UNIANOVA",
    fields: [{ key: "variable", label: "Dependent variable", kind: "num" }, { key: "factors", label: "Fixed factors", kind: "cats" }, { key: "covariates", label: "Covariates", kind: "nums", optional: true },
      { key: "interactions", label: "Include interactions", kind: "bool", default: true }, { key: "typ", label: "Sums of squares", kind: "choice", options: [["2", "Type II"], ["3", "Type III (SPSS default)"]], default: "3" }] },
  { id: "anova_rm", group: "Compare means", name: "Repeated-measures ANOVA", note: "Long format: subject, condition, value", fn: "anova_rm", stata: "anova y subj cond, repeated(cond)", spss: "GLM ... /WSFACTOR",
    fields: [{ key: "subject", label: "Subject ID", kind: "any" }, { key: "within", label: "Condition (within-subject)", kind: "cat" }, { key: "variable", label: "Measurement", kind: "num" }] },

  // Nonparametric
  { id: "mann_whitney", group: "Nonparametric tests", name: "Mann–Whitney U", note: "Two independent groups; rank-biserial r", fn: "mann_whitney", stata: "ranksum y, by(g)", spss: "NPAR TESTS /M-W",
    fields: [{ key: "variable", label: "Test variable", kind: "num" }, { key: "group", label: "Grouping variable (two groups)", kind: "cat" }] },
  { id: "wilcoxon", group: "Nonparametric tests", name: "Wilcoxon signed-rank", note: "Two paired measurements", fn: "wilcoxon_signed", stata: "signrank a = b", spss: "NPAR TESTS /WILCOXON",
    fields: [{ key: "a", label: "First measurement", kind: "num" }, { key: "b", label: "Second measurement", kind: "num" }] },
  { id: "kruskal", group: "Nonparametric tests", name: "Kruskal–Wallis H", note: "Three or more groups; Dunn's post hoc", fn: "kruskal_wallis", stata: "kwallis y, by(g) / dunntest", spss: "NPAR TESTS /K-W",
    fields: [{ key: "variable", label: "Test variable", kind: "num" }, { key: "group", label: "Grouping variable", kind: "cat" }] },
  { id: "friedman", group: "Nonparametric tests", name: "Friedman test", note: "Three or more repeated measurements; Kendall's W", fn: "friedman", stata: "friedman", spss: "NPAR TESTS /FRIEDMAN",
    fields: [{ key: "variables", label: "Measurements (one column each)", kind: "nums" }] },
  { id: "chisq_gof", group: "Nonparametric tests", name: "Chi-square goodness of fit", note: "Observed against equal proportions", fn: "chisq_gof", stata: "csgof", spss: "NPAR TESTS /CHISQUARE",
    fields: [{ key: "variable", label: "Variable", kind: "cat" }] },
  { id: "binomial", group: "Nonparametric tests", name: "Binomial test", note: "One proportion against a test value, Wilson CI", fn: "binomial_test", stata: "bitest", spss: "NPAR TESTS /BINOMIAL",
    fields: [{ key: "variable", label: "Variable", kind: "cat" }, { key: "success", label: "Category counted", kind: "value", of: "variable" }, { key: "p0", label: "Test proportion", kind: "number", default: 0.5 }] },
  { id: "mcnemar", group: "Nonparametric tests", name: "McNemar test", note: "Paired proportions", fn: "mcnemar_test", stata: "mcc / symmetry", spss: "NPAR TESTS /MCNEMAR",
    fields: [{ key: "a", label: "First classification", kind: "cat" }, { key: "b", label: "Second classification", kind: "cat" }] },
  { id: "cochran", group: "Nonparametric tests", name: "Cochran's Q", note: "Three or more paired binary measurements", fn: "cochran_q", stata: "cochran", spss: "NPAR TESTS /COCHRAN",
    fields: [{ key: "variables", label: "Binary measurements", kind: "cats" }] },

  // Correlate
  { id: "correlations", group: "Correlate", name: "Bivariate correlations", note: "Pearson with CI, Spearman, Kendall; heat map", fn: "correlations", stata: "pwcorr, sig / spearman", spss: "CORRELATIONS / NONPAR CORR",
    fields: [{ key: "variables", label: "Variables", kind: "nums" }, { key: "method", label: "Coefficient", kind: "choice", options: [["pearson", "Pearson"], ["spearman", "Spearman"], ["kendall", "Kendall's tau-b"]], default: "pearson" }] },
  { id: "partial", group: "Correlate", name: "Partial correlation", note: "Controlling for other variables", fn: "partial_correlation", stata: "pcorr", spss: "PARTIAL CORR",
    fields: [{ key: "x", label: "Variable 1", kind: "num" }, { key: "y", label: "Variable 2", kind: "num" }, { key: "controls", label: "Controlling for", kind: "nums" }] },

  // Regression
  { id: "linear", group: "Regression", name: "Linear regression", note: "OLS, robust SE, standardised β, VIF, diagnostics", fn: "linear_regression", stata: "regress y x, vce(robust); vif", spss: "REGRESSION",
    fields: [{ key: "outcome", label: "Outcome (numeric)", kind: "num" }, PRED, { key: "robust", label: "Robust (HC3) standard errors", kind: "bool", default: true }] },
  { id: "logistic", group: "Regression", name: "Binary logistic regression", note: "Odds ratios, AUC, Hosmer–Lemeshow, events per term", fn: "logistic_regression", stata: "logistic y x; estat gof; lroc", spss: "LOGISTIC REGRESSION",
    fields: [Y("Outcome (two values)"), { key: "event", label: "Event value", kind: "value", of: "outcome", optional: true }, PRED] },
  { id: "ordinal", group: "Regression", name: "Ordinal logistic regression", note: "Proportional odds", fn: "ordinal_regression", stata: "ologit", spss: "PLUM",
    fields: [Y("Ordered outcome"), PRED] },
  { id: "multinomial", group: "Regression", name: "Multinomial logistic regression", note: "Relative risk ratios against a reference", fn: "multinomial_regression", stata: "mlogit, rrr", spss: "NOMREG",
    fields: [Y("Outcome (categories)"), { key: "reference", label: "Reference category", kind: "value", of: "outcome", optional: true }, PRED] },
  { id: "count", group: "Regression", name: "Poisson / negative binomial", note: "Rate ratios, exposure offset, overdispersion check", fn: "count_regression", stata: "poisson / nbreg, irr exposure()", spss: "GENLIN /DISTRIBUTION=POISSON",
    fields: [{ key: "outcome", label: "Count outcome", kind: "num" }, PRED, { key: "family", label: "Model", kind: "choice", options: [["poisson", "Poisson"], ["negbin", "Negative binomial"]], default: "poisson" },
      { key: "exposure", label: "Exposure (person-time)", kind: "num", optional: true }] },
  { id: "quantile", group: "Regression", name: "Quantile (median) regression", note: "Robust to outliers and skew", fn: "quantile_regression", stata: "qreg, quantile()", spss: "QUANTILE REGRESSION",
    fields: [{ key: "outcome", label: "Outcome", kind: "num" }, PRED, { key: "quantile", label: "Quantile", kind: "number", default: 0.5 }] },

  // Mixed and clustered
  { id: "mixed", group: "Mixed and clustered models", name: "Linear mixed model", note: "Random intercept (and slope); ICC", fn: "mixed_model", stata: "mixed y x || id:", spss: "MIXED",
    fields: [{ key: "outcome", label: "Outcome", kind: "num" }, PRED, { key: "group", label: "Cluster or subject ID", kind: "any" }, { key: "random_slope", label: "Random slope for", kind: "num", optional: true }] },
  { id: "gee", group: "Mixed and clustered models", name: "GEE", note: "Population-averaged; robust to correlation within clusters", fn: "gee_model", stata: "xtgee, family() corr()", spss: "GENLIN /REPEATED",
    fields: [Y(), PRED, { key: "group", label: "Cluster or subject ID", kind: "any" },
      { key: "family", label: "Outcome type", kind: "choice", options: [["gaussian", "Continuous"], ["binomial", "Binary"], ["poisson", "Count"]], default: "gaussian" },
      { key: "structure", label: "Working correlation", kind: "choice", options: [["exchangeable", "Exchangeable"], ["independence", "Independence"], ["ar1", "AR(1)"]], default: "exchangeable" }] },

  // Survival
  { id: "km", group: "Survival", name: "Kaplan–Meier", note: "Median survival, log-rank, survival curves", fn: "kaplan_meier", stata: "sts list / sts test / sts graph", spss: "KM",
    fields: [{ key: "time", label: "Time", kind: "num" }, { key: "event", label: "Event indicator", kind: "any" }, { key: "event_value", label: "Value meaning the event happened", kind: "value", of: "event", optional: true }, { key: "group", label: "Compare groups", kind: "cat", optional: true }] },
  { id: "cox", group: "Survival", name: "Cox regression", note: "Hazard ratios, proportional-hazards check", fn: "cox_regression", stata: "stcox; estat phtest", spss: "COXREG",
    fields: [{ key: "time", label: "Time", kind: "num" }, { key: "event", label: "Event indicator", kind: "any" }, { key: "event_value", label: "Value meaning the event happened", kind: "value", of: "event", optional: true }, PRED] },

  // Scale and agreement
  { id: "alpha", group: "Scales and agreement", name: "Reliability (Cronbach's α)", note: "Item–total r, α if item deleted", fn: "cronbach_alpha", stata: "alpha, item", spss: "RELIABILITY",
    fields: [{ key: "items", label: "Items", kind: "nums" }] },
  { id: "kappa", group: "Scales and agreement", name: "Cohen's kappa", note: "Two raters; unweighted or weighted", fn: "kappa", stata: "kap / kapwgt", spss: "CROSSTABS /STATISTICS=KAPPA",
    fields: [{ key: "a", label: "Rater 1", kind: "any" }, { key: "b", label: "Rater 2", kind: "any" }, { key: "weights", label: "Weights", kind: "choice", options: [["", "None"], ["linear", "Linear"], ["quadratic", "Quadratic"]], default: "" }] },
  { id: "fleiss", group: "Scales and agreement", name: "Fleiss' kappa", note: "Three or more raters", fn: "fleiss", stata: "kappa", spss: "FLEISS MULTIRATER KAPPA",
    fields: [{ key: "raters", label: "Raters (one column each)", kind: "anys" }] },
  { id: "icc", group: "Scales and agreement", name: "Intraclass correlation", note: "ICC(1,1), (2,1), (3,1), (3,k) with CIs", fn: "icc", stata: "icc", spss: "RELIABILITY /ICC",
    fields: [{ key: "variables", label: "Raters or occasions (one column each)", kind: "nums" }] },
  { id: "bland", group: "Scales and agreement", name: "Bland–Altman", note: "Bias, limits of agreement, proportional bias", fn: "bland_altman", stata: "batplot", spss: "(syntax)",
    fields: [{ key: "a", label: "Method A", kind: "num" }, { key: "b", label: "Method B", kind: "num" }] },

  // Dimension reduction and classification
  { id: "pca", group: "Dimension reduction and clusters", name: "Principal components", note: "KMO, Bartlett, eigenvalues, loadings, scree", fn: "pca", stata: "pca; estat kmo; screeplot", spss: "FACTOR /EXTRACTION PC",
    fields: [{ key: "variables", label: "Variables", kind: "nums" }, { key: "components", label: "Components (blank: eigenvalue > 1)", kind: "number", optional: true }] },
  { id: "efa", group: "Dimension reduction and clusters", name: "Exploratory factor analysis", note: "Principal axis, varimax or promax", fn: "factor_analysis", stata: "factor, pf; rotate", spss: "FACTOR /EXTRACTION PAF",
    fields: [{ key: "variables", label: "Variables", kind: "nums" }, { key: "factors", label: "Factors (blank: eigenvalue > 1)", kind: "number", optional: true },
      { key: "rotation", label: "Rotation", kind: "choice", options: [["varimax", "Varimax"], ["promax", "Promax"], ["oblimin", "Oblimin"]], default: "varimax" }] },
  { id: "kmeans", group: "Dimension reduction and clusters", name: "k-means clusters", note: "Repeatable, standardised, cluster profiles", fn: "kmeans_cluster", stata: "cluster kmeans", spss: "QUICK CLUSTER",
    fields: [{ key: "variables", label: "Variables", kind: "nums" }, { key: "k", label: "Clusters", kind: "number", default: 3, min: 2 }] },
  { id: "hclust", group: "Dimension reduction and clusters", name: "Hierarchical clusters", note: "Ward linkage, dendrogram", fn: "hierarchical_cluster", stata: "cluster wardslinkage", spss: "CLUSTER",
    fields: [{ key: "variables", label: "Variables", kind: "nums" }, { key: "k", label: "Clusters", kind: "number", default: 3, min: 2 }, { key: "label", label: "Label rows by", kind: "any", optional: true }] },

  // Diagnostic accuracy and epidemiology
  { id: "roc", group: "Diagnostic accuracy and epidemiology", name: "ROC curve", note: "AUC with CI, Youden cut-off", fn: "roc_curve", stata: "roctab, graph", spss: "ROC",
    fields: [{ key: "score", label: "Test score", kind: "num" }, { key: "truth", label: "Reference standard", kind: "any" }, { key: "positive", label: "Positive value", kind: "value", of: "truth", optional: true }] },
  { id: "diag", group: "Diagnostic accuracy and epidemiology", name: "Diagnostic accuracy (2×2)", note: "Sensitivity, specificity, PPV, NPV, LRs", fn: "diagnostic_2x2", stata: "diagt", spss: "CROSSTABS",
    fields: [{ key: "test", label: "Index test", kind: "any" }, { key: "test_positive", label: "Test positive value", kind: "value", of: "test", optional: true },
      { key: "reference", label: "Reference standard", kind: "any" }, { key: "reference_positive", label: "Reference positive value", kind: "value", of: "reference", optional: true }] },
  { id: "mh", group: "Diagnostic accuracy and epidemiology", name: "Mantel–Haenszel", note: "Pooled OR across strata, homogeneity", fn: "mantel_haenszel", stata: "mhodds / cc, by()", spss: "CROSSTABS /STATISTICS=CMH",
    fields: [{ key: "exposure", label: "Exposure", kind: "cat" }, { key: "outcome", label: "Outcome", kind: "cat" }, { key: "stratum", label: "Stratify by", kind: "cat" }] },
  { id: "trend", group: "Diagnostic accuracy and epidemiology", name: "Test for trend", note: "Cochran–Armitage across ordered levels", fn: "trend_test", stata: "ptrend / nptrend", spss: "CROSSTABS (linear-by-linear)",
    fields: [{ key: "exposure_levels", label: "Ordered exposure", kind: "any" }, { key: "outcome", label: "Binary outcome", kind: "cat" }] },
  { id: "meta", group: "Diagnostic accuracy and epidemiology", name: "Meta-analysis", note: "Fixed and random effects, I², forest plot", fn: "meta_analysis", stata: "meta summarize / meta forestplot", spss: "META ANALYSIS",
    fields: [{ key: "effect", label: "Effect (one row per study)", kind: "num" }, { key: "se", label: "Standard error", kind: "num", optional: true },
      { key: "ci_low", label: "or 95% CI lower", kind: "num", optional: true }, { key: "ci_high", label: "95% CI upper", kind: "num", optional: true },
      { key: "label", label: "Study label", kind: "any", optional: true }, { key: "log_scale", label: "Ratios (OR, RR, HR): pool on the log scale", kind: "bool", default: false }] },
  { id: "power", group: "Diagnostic accuracy and epidemiology", name: "Power and sample size", note: "t-test, paired, ANOVA, correlation", fn: "power_analysis", stata: "power", spss: "POWER",
    fields: [{ key: "kind", label: "Design", kind: "choice", options: [["ttest", "Two groups (d)"], ["paired", "Paired (dz)"], ["anova", "ANOVA (f)"], ["correlation", "Correlation (r)"]], default: "ttest" },
      { key: "effect", label: "Effect size", kind: "number", default: 0.5 }, { key: "alpha", label: "α", kind: "number", default: 0.05 }, { key: "power", label: "Power", kind: "number", default: 0.8 }, { key: "groups", label: "Groups (ANOVA)", kind: "number", default: 3 }] },
  { id: "dta_meta", group: "Diagnostic accuracy and epidemiology", name: "DTA meta-analysis (SROC)", note: "Pooled sensitivity/specificity, DOR, SROC curve, Deeks' funnel test", fn: "dta_meta", stata: "midas / metandi", spss: "(not built-in)",
    fields: [{ key: "tp", label: "True positives (TP)", kind: "num" }, { key: "fp", label: "False positives (FP)", kind: "num" },
      { key: "fn", label: "False negatives (FN)", kind: "num" }, { key: "tn", label: "True negatives (TN)", kind: "num" },
      { key: "label", label: "Study label", kind: "any", optional: true }] },
  { id: "meta_reg", group: "Diagnostic accuracy and epidemiology", name: "Meta-regression", note: "Mixed-effects moderator regression, R² heterogeneity explained, bubble plot", fn: "meta_regression", stata: "meta regress", spss: "META REGRESSION",
    fields: [{ key: "effect", label: "Effect size", kind: "num" }, { key: "moderator", label: "Moderator (numeric)", kind: "num" },
      { key: "se", label: "Standard error", kind: "num", optional: true }, { key: "ci_low", label: "or 95% CI lower", kind: "num", optional: true },
      { key: "ci_high", label: "95% CI upper", kind: "num", optional: true }, { key: "log_scale", label: "Log-transform ratio (OR/RR/HR)", kind: "bool", default: false }] },

  // Causal inference & observational
  { id: "psm", group: "Causal inference & observational", name: "Propensity score (IPTW / Matching)", note: "Covariate balance (|SMD|), Love plot, ATE or matched ATT", fn: "propensity_score", stata: "teffects ipw / psmatch", spss: "(requires R plugin)",
    fields: [{ key: "treatment", label: "Treatment / exposure (2 groups)", kind: "cat" }, { key: "treated_value", label: "Treated level", kind: "value", of: "treatment", optional: true },
      { key: "outcome", label: "Outcome", kind: "any" }, { key: "covariates", label: "Confounders / covariates", kind: "predictors" },
      { key: "method", label: "Adjustment method", kind: "choice", options: [["iptw", "Stabilized IPTW (ATE)"], ["matching", "1:1 Caliper Matching (ATT)"]], default: "iptw" },
      { key: "caliper", label: "Matching caliper (SD of logit PS)", kind: "number", default: 0.2, optional: true }] },
  { id: "mice", group: "Causal inference & observational", name: "Multiple imputation (MICE)", note: "Chained equations + Rubin's rules pooling & FMI", fn: "multiple_imputation", stata: "mi impute chained; mi estimate", spss: "MULTIPLE IMPUTATION",
    fields: [Y("Outcome"), PRED, { key: "m", label: "Imputed datasets (m)", kind: "number", default: 5, min: 2 },
      { key: "model", label: "Analysis model", kind: "choice", options: [["linear", "Linear regression"], ["logistic", "Binary logistic regression"]], default: "linear" },
      { key: "event", label: "Event value (logistic)", kind: "value", of: "outcome", optional: true }] },
  { id: "subgroup", group: "Causal inference & observational", name: "Subgroup forest & p-interaction", note: "Stratified OR or mean difference + formal interaction test", fn: "subgroup_forest", stata: "regress/logit y t##subgroup", spss: "(manual)",
    fields: [{ key: "treatment", label: "Treatment / exposure", kind: "cat" }, { key: "treated_value", label: "Treated level", kind: "value", of: "treatment", optional: true },
      { key: "outcome", label: "Outcome", kind: "any" }, { key: "event_value", label: "Event value (if binary)", kind: "value", of: "outcome", optional: true },
      { key: "subgroups", label: "Subgroup variables", kind: "cats" },
      { key: "outcome_type", label: "Outcome type", kind: "choice", options: [["binary", "Binary (Odds Ratio)"], ["continuous", "Continuous (Mean Diff)"]], default: "binary" }] },

  // Clinical AI & prediction
  { id: "dca", group: "Clinical AI & prediction", name: "Decision curve analysis & calibration", note: "Net benefit curve, calibration slope/intercept, Brier score", fn: "decision_curve", stata: "dca / pmcalplot", spss: "(not built-in)",
    fields: [{ key: "outcome", label: "Observed binary outcome", kind: "any" }, { key: "event_value", label: "Event value", kind: "value", of: "outcome", optional: true },
      { key: "prob", label: "Predicted probability (0–1)", kind: "num" }, { key: "prob_ref", label: "Reference model probability", kind: "num", optional: true },
      { key: "max_pt", label: "Max threshold probability", kind: "number", default: 0.8 }] },
  { id: "delong", group: "Clinical AI & prediction", name: "DeLong paired ROC + NRI / IDI", note: "Compare two correlated ROC curves on the same cohort", fn: "delong_roc", stata: "roccomp", spss: "(partial)",
    fields: [{ key: "outcome", label: "Observed binary outcome", kind: "any" }, { key: "event_value", label: "Event value", kind: "value", of: "outcome", optional: true },
      { key: "score_a", label: "New model score / probability", kind: "num" }, { key: "score_b", label: "Reference model score", kind: "num" }] },

  // Advanced survival (added to Survival group)
  { id: "competing", group: "Survival", name: "Competing risks (CIF & Gray's test)", note: "Aalen–Johansen cumulative incidence vs naive 1 − KM", fn: "competing_risks", stata: "stcompet / stcrreg", spss: "(not built-in)",
    fields: [{ key: "time", label: "Time", kind: "num" }, { key: "status", label: "Status code (0=censored, 1=event, 2=competing)", kind: "num" },
      { key: "group", label: "Compare groups", kind: "cat", optional: true }, { key: "event_code", label: "Primary event code", kind: "number", default: 1 },
      { key: "competing_code", label: "Competing event code", kind: "number", default: 2 }] },
  { id: "rmst", group: "Survival", name: "Restricted mean survival time (RMST)", note: "Valid when survival curves cross (non-PH)", fn: "rmst_analysis", stata: "strmst2", spss: "(not built-in)",
    fields: [{ key: "time", label: "Time", kind: "num" }, { key: "event", label: "Event indicator", kind: "any" },
      { key: "event_value", label: "Event value", kind: "value", of: "event", optional: true }, { key: "group", label: "Two groups", kind: "cat" },
      { key: "tau", label: "Horizon τ (blank = max common time)", kind: "number", optional: true }] },

  // Clinical trials & method comparison
  { id: "passing_bablok", group: "Clinical trials & method comparison", name: "Passing–Bablok & Deming regression", note: "Assay/lab validation with error in both methods", fn: "passing_bablok", stata: "pbl / deming", spss: "(not built-in)",
    fields: [{ key: "method_a", label: "Reference method (X)", kind: "num" }, { key: "method_b", label: "New assay / method (Y)", kind: "num" },
      { key: "variance_ratio", label: "Deming variance ratio (λ)", kind: "number", default: 1.0 }] },
  { id: "trial_plots", group: "Clinical trials & method comparison", name: "Waterfall & Swimmer trial plots", note: "RECIST % change waterfall or subject follow-up swimmer plot", fn: "clinical_trial_plots", stata: "(custom graph)", spss: "(not built-in)",
    fields: [{ key: "subject", label: "Subject ID", kind: "any" }, { key: "value", label: "% Change (Waterfall) or Duration (Swimmer)", kind: "num" },
      { key: "kind", label: "Plot type", kind: "choice", options: [["waterfall", "Waterfall plot (RECIST −30% / +20%)"], ["swimmer", "Swimmer plot (follow-up duration)"]], default: "waterfall" },
      { key: "group", label: "Arm / cohort color", kind: "cat", optional: true }, { key: "event_col", label: "Event marker (Swimmer)", kind: "any", optional: true }] },

  // Molecular biology & bioinformatics
  { id: "diff_expr", group: "Molecular & bioinformatics", name: "Differential expression & Volcano plot", note: "log₂FC, Welch t-test, BH-FDR q-values, Volcano plot", fn: "differential_expression", stata: "(not built-in)", spss: "(not built-in)",
    fields: [{ key: "group", label: "Condition / group (2 levels)", kind: "cat" }, { key: "case_value", label: "Case / treated level", kind: "value", of: "group", optional: true },
      { key: "features", label: "Genes / proteins / biomarkers", kind: "nums" }, { key: "log_transformed", label: "Values are already log₂-transformed", kind: "bool", default: false },
      { key: "fdr", label: "FDR threshold", kind: "number", default: 0.05 }] },
  { id: "fdr", group: "Molecular & bioinformatics", name: "Multiple testing (BH-FDR / Holm / Bonf)", note: "Adjust p-value lists + uniform-null histogram", fn: "multiple_testing", stata: "multproc / qqvalue", spss: "(not built-in)",
    fields: [{ key: "p_col", label: "Raw p-value column", kind: "num" }, { key: "label", label: "Feature / gene name", kind: "any", optional: true },
      { key: "alpha", label: "Significance threshold (α / FDR)", kind: "number", default: 0.05 }] },
  { id: "hwe", group: "Molecular & bioinformatics", name: "Hardy–Weinberg & genetic association", note: "HWE χ², MAF, and allelic/dominant/recessive ORs", fn: "hardy_weinberg", stata: "genhw / gencc", spss: "(not built-in)",
    fields: [{ key: "genotype", label: "Genotype column (e.g. AA, Aa, aa)", kind: "cat" }, { key: "outcome", label: "Case–control status (optional)", kind: "cat", optional: true },
      { key: "case_value", label: "Case value", kind: "value", of: "outcome", optional: true }] },
  { id: "pathway", group: "Molecular & bioinformatics", name: "Pathway enrichment (ORA + Dot plot)", note: "Hypergeometric test, fold enrichment, BH-FDR", fn: "pathway_enrichment", stata: "(not built-in)", spss: "(not built-in)",
    fields: [{ key: "pathway", label: "Pathway / GO term column", kind: "any" }, { key: "overlap", label: "Overlap count (k)", kind: "num" },
      { key: "pathway_size", label: "Pathway gene-set size (K)", kind: "num" }, { key: "query_size", label: "Query gene list size (N)", kind: "number", default: 100 },
      { key: "background_size", label: "Background genome size (M)", kind: "number", default: 20000 }] },
];

export type Values = Record<string, string | number | boolean | string[] | null | undefined>;

/** A Python literal for a form value. JSON strings and lists are valid Python literals. */
function py(v: unknown): string {
  if (v === null || v === undefined || v === "") return "None";
  if (typeof v === "boolean") return v ? "True" : "False";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "None";
  if (Array.isArray(v)) return `[${v.map(py).join(", ")}]`;
  return JSON.stringify(String(v));
}

/** Which required fields are still empty. */
export function missingFields(p: Procedure, v: Values): string[] {
  return p.fields.filter((f) => !f.optional && f.kind !== "bool" && f.kind !== "choice" && (v[f.key] === undefined || v[f.key] === "" || (Array.isArray(v[f.key]) && !(v[f.key] as string[]).length))).map((f) => f.label);
}

/** The Python that runs a procedure. `labels` are the columns NDUVEX sees as categories. */
export function procedureCode(p: Procedure, v: Values, labels: Set<string>, missingCodes: string[]): string {
  const args: string[] = [];
  for (const f of p.fields) {
    let x: unknown = v[f.key] ?? f.default;
    if (x === undefined || x === "" || (Array.isArray(x) && !x.length)) continue;
    if (f.kind === "number") x = Number(x);
    if (f.key === "typ") x = Number(x);
    if (f.kind === "choice" && f.key === "posthoc" && x === "none") x = null;
    if (f.kind === "predictors" && Array.isArray(x)) {
      args.push(`predictors=${py(x)}`);
      const cats = x.filter((c) => labels.has(c));
      if (cats.length) args.push(`categorical=${py(cats)}`);
      continue;
    }
    args.push(`${f.key}=${py(x)}`);
  }
  const data = missingCodes.length ? `prepare(df, missing=${py(missingCodes)})` : "df";
  return `from nd_stats import *\n${p.fn}(${data}, ${args.join(", ")})`;
}
