# Evaluation

NDUVEX is judged by whether its findings are correct, not by whether its code runs. Two kinds of data are used.

## 1. Synthetic data with ground truth

`scripts/generate_testdata.py` builds three deterministic datasets and records every injected issue in `testdata/*.truth.json`. `crates/nduvex-core/tests/scientific.rs` scores findings against it.

| Dataset | Injected | Phase 1 result |
|---|---|---|
| `clinical.csv` (1,173 visits, 400 patients) | `-999` weight sentinels | Found, exact count (29), status Suspicious |
| | Censored glucose `<20` | Found, exact rows (precision and recall 1), censoring named as explanation |
| | Rare but real systolic BP 220–240 | Correctly **not** flagged as an error |
| | Repeated visits per patient | Recognised as repeated identifier (longitudinal structure) |
| | Day-first dates from one site | Found as mixed date formats |
| | `Female`/`female`/`FEMALE` | Found as label variants |
| | Mixed missing markers `NA`, `.`, empty | Each marker counted and reported |
| | Haemoglobin in g/L at one site, length-of-stay mismatches, zero gestational ages | Not yet: needs Phase 2 relationship and unit-mixture analysis |
| `genomics.csv` (121 samples × 300 genes, 3 batches) | Duplicate sample | Found |
| | 1% missing cells | Summarised in one finding (exact count), not 223 per-column findings |
| | Batch shift, contaminated samples, co-expression modules | Not yet: Phase 3 multivariate methods |
| `orders.csv` (3,003 orders) | 3 duplicate rows | Found, exact rows (precision and recall 1) |
| | Category case variants | Found |
| | `total ≠ quantity × price × (1 − discount)` on 1.5% of rows | Not yet: Phase 2 |

Also tested: undeterminable day/month order is reported as `Undetermined`, zero-padded codes are kept as text, and repeated runs are byte-identical.

## 2. Real public data without ground truth

`scripts/fetch_public_datasets.sh` downloads datasets NDUVEX was not designed around (via the Rdatasets collection; each keeps its original licence and is not committed). There is no answer key, so findings are reviewed by hand and facts documented in each dataset's own literature are pinned in `tests/public_datasets.rs`.

| Dataset | What NDUVEX found unaided | Known from the literature? |
|---|---|---|
| Mayo Clinic PBC (`survival::pbc`, 418 patients) | 7 variables (treatment, ascites, hepatomegaly, spiders, copper, alk. phosphatase, AST) missing together on the same 106 rows; cholesterol and triglycerides missing together on 134 rows | Yes: 106 patients were not in the randomised trial and only had basic measurements recorded |
| `ggplot2::diamonds` (53,940 stones) | Zero values in `x` (8), `y` (7), `z` (20) flagged as suspicious | Yes: a physical dimension of 0 mm is a recording error |
| `MASS::biopsy` (699 samples) | `ID` is an identifier with 54 repeated values | Yes: some patients have several samples |
| `medicaldata::covid_testing` (15,524 tests) | `payor_group` and `patient_class` missing together on 7,077 rows | Plausibly one administrative source; not confirmed |
| `palmerpenguins`, `airquality` | Only missingness, correctly | Yes |

This review also exposed mistakes, which were fixed and are now regression tests: first names were taken for identifiers, coded levels `0 / 0.5 / 1` were read as a proportion, large-cardinality columns lost their identifier reading, and co-missing columns were reported as dozens of pairs instead of one block.

## 3. Performance

See the benchmark table in [ARCHITECTURE.md](ARCHITECTURE.md#6-computational-and-performance-strategy). Reproduce with `benchmarks/run.sh`.
