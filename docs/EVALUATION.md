# Evaluation

NDUVEX is judged by whether its findings are correct, not by whether its code runs. Two kinds of data are used.

## 1. Synthetic data with ground truth

`scripts/generate_testdata.py` builds three deterministic datasets and records every injected issue in `testdata/*.truth.json`. `crates/nduvex-core/tests/scientific.rs` scores findings against it.

| Dataset | Injected | Result |
|---|---|---|
| `clinical.csv` (1,173 visits, 400 patients) | `-999` weight sentinels | Found, exact count (29), status Suspicious |
| | Censored glucose `<20` | Found, exact rows (precision and recall 1), censoring named as explanation |
| | Rare but real systolic BP 220–240 | Correctly **not** flagged as an error |
| | Repeated visits per patient | Recognised as repeated identifier (longitudinal structure) |
| | Day-first dates from one site | Found as mixed date formats |
| | `Female`/`female`/`FEMALE` | Found as label variants |
| | Mixed missing markers `NA`, `.`, empty | Each marker counted and reported |
| | Haemoglobin in g/L at one site | Found as two separate groups of values, exact rows (117) |
| | Length-of-stay mismatches | `length_of_stay = discharge_date − admission_date` discovered, its 24 breaking rows exact |
| | Pregnancy status missing for men | Discovered as missing exactly when sex is male; the row model does not estimate these gaps, because they are missing by design |
| `genomics.csv` (121 samples × 300 genes, 3 batches) | Duplicate sample | Found |
| | 1% missing cells | Summarised in one finding (exact count), not 223 per-column findings |
| | Contaminated samples, co-expression modules | Contaminated samples score above the learned anomaly threshold; 10 modules of 30 genes found as groups that move together |
| `orders.csv` (3,003 orders) | 3 duplicate rows | Found, exact rows (precision and recall 1) |
| | Category case variants | Found |
| | `total ≠ quantity × price × (1 − discount)` on 1.5% of rows | Formula discovered from the data, its 39 breaking rows exact |

Also tested: undeterminable day/month order is reported as `Undetermined`, zero-padded codes are kept as text, and repeated runs are byte-identical.

## 2. Real public data without ground truth

`scripts/fetch_public_datasets.sh` downloads datasets NDUVEX was not designed around (via the Rdatasets collection; each keeps its original licence and is not committed). There is no answer key, so findings are reviewed by hand and facts documented in each dataset's own literature are pinned in `tests/public_datasets.rs`.

| Dataset | What NDUVEX found unaided | Known from the literature? |
|---|---|---|
| Mayo Clinic PBC (`survival::pbc`, 418 patients) | 7 variables (treatment, ascites, hepatomegaly, spiders, copper, alk. phosphatase, AST) missing together on the same 106 rows; cholesterol and triglycerides missing together on 134 rows; copper and AST estimated for the missing rows from the other labs, each with a 95% range | Yes: 106 patients were not in the randomised trial and only had basic measurements recorded |
| `ggplot2::diamonds` (53,940 stones) | Zero values in `x` (8), `y` (7), `z` (20) flagged as suspicious; the row model, guessing `x` and `y` from the rest of each row, flags exactly the same 8 and 7 rows; the empty price band between $1,454 and $1,546 found as a gap | Yes: a physical dimension of 0 mm is a recording error |
| `MASS::biopsy` (699 samples) | `ID` is an identifier with 54 repeated values | Yes: some patients have several samples |
| `medicaldata::covid_testing` (15,524 tests) | `payor_group` and `patient_class` missing together on 7,077 rows | Plausibly one administrative source; not confirmed |
| `palmerpenguins`, `airquality` | Only missingness, correctly | Yes |

This review also exposed mistakes, which were fixed and are now regression tests: first names were taken for identifiers, coded levels `0 / 0.5 / 1` were read as a proportion, large-cardinality columns lost their identifier reading, and co-missing columns were reported as dozens of pairs instead of one block.

## 3. Analytics studio against reference software

`tests/analytics.rs` and the unit tests in `src/analyse` compare every test with SciPy on the same numbers: Welch's t (statistic, degrees of freedom and p), Mann–Whitney U, Kruskal–Wallis (age by site in `clinical.csv`: H = 16.2554, p = 0.000295), chi-square (sex by site: χ² = 9.3465, df = 8), Fisher's exact test and D'Agostino's skewness test. Sample sizes match the textbook formulas (385 for a prevalence of 50% ± 5%; 388 per group for 50% vs 40% at 80% power).

Regression matches statsmodels 0.15 on the same data: OLS coefficient 2.006529209621993 with standard error 0.025822785435408 (HC1: 0.020248914297861); logistic coefficient 0.527860191496384 with standard error 0.337711682521289, likelihood-ratio χ² 3.657501988 and McFadden pseudo R² 0.271726492. On `clinical.csv` the integration test checks dummy coding, complete-case counts and that an outcome left with one value after dropping incomplete rows is explained in plain words rather than fitted. Chart summaries keep every row accounted for: drawn plus left out equals the file's 1,173 rows.

Paired tests match SciPy 1.18 (`ttest_rel`, `wilcoxon` in its exact, permutation and normal-approximation branches) and statsmodels 0.15 (`mcnemar`, `cohens_kappa`). Kaplan–Meier estimates and log-log bands match `scipy.stats.ecdf`, and the log-rank test matches `scipy.stats.logrank`: χ² = 16.79 on the Freireich leukaemia data and χ² = 0.1017, p = 0.750 for D-penicillamine against placebo in the Mayo Clinic PBC trial (`pbc.csv`). Risk ratio, odds ratio, Wilson intervals and the Mantel–Haenszel odds ratio with its Robins–Breslow–Greenland interval match statsmodels `Table2x2` and `StratifiedTable`, including drive-through testing against a positive result in `covid_testing.csv` (OR 1.18, 95% CI 1.03 to 1.36).

## 4. Performance

See the benchmark table in [ARCHITECTURE.md](ARCHITECTURE.md#6-computational-and-performance-strategy). Reproduce with `benchmarks/run.sh`.

## 5. Comparison with ydata-profiling

`benchmarks/compare_tools.py` runs NDUVEX and ydata-profiling 4.18 (minimal mode, with the duplicate-row check turned on) on the three synthetic datasets, and counts an injected issue as found only when a tool reports that issue on the right column. A generic alert such as "skewed" or "high correlation" does not count. Rows are checked against the truth file where the tool lists rows.

| Dataset | Injected issue | NDUVEX | ydata-profiling |
|---|---|---|---|
| clinical | -999 weight sentinels | yes, 29/29 rows | no |
| clinical | Censored glucose such as <20 | yes, 11/11 rows | no |
| clinical | Haemoglobin in g/L at one site | yes, 117/117 rows | no |
| clinical | Day-first dates from one site | yes | no |
| clinical | Female / female / FEMALE | yes | no |
| clinical | length_of_stay ≠ discharge − admission | yes, 24/24 rows | no |
| clinical | Pregnancy status missing for men | yes | partly (reports missing values only) |
| orders | 3 duplicate rows | yes | yes |
| orders | Category case variants | yes | no |
| orders | total ≠ quantity × price × (1 − discount) | yes, 39/39 rows | no |
| genomics | Duplicate sample | yes | yes |
| genomics | Contaminated samples | yes | no |
| | **Issues named** | **12 of 12** | **2 of 12** |

The comparison has a bias: these datasets were built together with NDUVEX, so they test the kinds of problems NDUVEX was designed to find. ydata-profiling aims at a descriptive report, not at these checks.

On speed, ydata-profiling in minimal mode is faster: 2.6 s for the million-row benchmark against 6.5 s for NDUVEX. It needs much more memory, though: 847 MB peak against 116 MB. On the small datasets, both take between 0.1 and 1.3 s.

