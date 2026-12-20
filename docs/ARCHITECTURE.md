# NDUVEX architecture

Status: living document, version 0.3 (Phases 1, 2 and 5 delivered; Phase 3 under way). NDUVEX is an open-source product, not a company.

## 1. Repository assessment (Phase 0)

The repository was empty when work started on 2026-12-19: no commits, no code, no configuration. There was no existing functionality to preserve, no technical debt and no legacy architecture to work around. Every structure below is new.

## 2. Guiding decisions

| Decision | Choice | Why |
|---|---|---|
| Shape of the system | Modular monolith: one Rust workspace, crates per concern | The spec forbids premature microservices; crates give hard module boundaries without network hops. |
| Compute core | Rust, pure library (`nduvex-core`) with no runtime services | Speed and memory control, and the same code runs natively and in the browser. |
| Data representation | Apache Arrow record batches, streamed | Columnar, zero-copy, the lingua franca of Parquet, Polars, DataFusion, pandas and R. |
| Delimited text | Read losslessly as text; NDUVEX infers types itself | A parser that types `007` as 7 or `NA` as null destroys exactly the evidence understanding needs. |
| Front end delivery | React + TypeScript on GitHub Pages, engine compiled to WebAssembly | Pages serves static files only; running the real Rust engine in the browser keeps the demo honest (real computation, not mock data) and keeps data on the user's machine. |
| Result schema | One `Finding` type for every engine | GlassBox, reports and the LLM layer read one format. |
| Confidence | Qualitative `Support` level plus mandatory evidence, no free-floating percentages | The spec forbids arbitrary confidence numbers. Calibrated probabilities are added as evidence once a method is calibrated on labelled benchmarks. |

## 3. Target architecture

```
                 ┌──────────────────────── Front end (React + TS, GitHub Pages) ─────────────────────────┐
                 │ Dataset workspace · Intelligence · Remediation · GlassBox · Readiness · Reports        │
                 └───────────────┬───────────────────────────────────────────────┬────────────────────────┘
                                 │ WebAssembly (in-browser)                       │ HTTP (server mode, later)
                 ┌───────────────▼───────────────────────────────────────────────▼────────────────────────┐
                 │ nduvex-core (Rust)                                                                       │
                 │  ingest ─► profile (E1) ─► semantic (E2) ─► relationships (E3) ─► multivariate (E4)     │
                 │                     │            │                 │                  │                 │
                 │                     └────────────┴──── Finding / Evidence / Method ───┴─► provenance    │
                 │  validation (E5) · integrity (E6) · harmonize (E7) · remediation (E8) · readiness (E9)  │
                 │  learning: unsupervised + supervised detectors (see §8)                                 │
                 └───────────────┬───────────────────────────────────────────────┬────────────────────────┘
                                 │                                                │
                 ┌───────────────▼──────────────┐                  ┌──────────────▼──────────────────────┐
                 │ Intelligence layer (LLM)     │                  │ Python bridge (optional, PyO3)      │
                 │ provider-agnostic; typed     │                  │ access to SciPy / scikit-learn for  │
                 │ analysis plans only          │                  │ specialised methods, never required │
                 └──────────────────────────────┘                  └─────────────────────────────────────┘
```

Crates today: `nduvex-core` (engine), `nduvex-cli` (`nduvex profile <file>`) and `nduvex-wasm` (browser build with a small C-style ABI and no generated glue). Planned: `nduvex-server` (only when multi-user or very large datasets need it), `nduvex-py` (Python bindings).

## 4. Internal dataset representation

* **Source**: the original bytes, never modified, identified by a BLAKE3 fingerprint of the exact file.
* **Raw view**: Arrow batches. Delimited files are all `Utf8`, so every cell is exactly what was written. Parquet keeps its declared types.
* **Column profile**: per-column statistics from one streaming pass (see §6), plus a `SemanticAssessment`.
* **Missingness maps**: one bit per cell (`RowBits`), used for exact co-missingness and per-row analysis.
* **Typed view (Phase 2)**: a derived Arrow view in which each column is cast according to its accepted interpretation. Raw tokens that do not parse stay visible beside it. The typed view is a function of (fingerprint, accepted interpretations), so it is cacheable and reproducible.
* **Transformations (Phase 4)**: an append-only log of typed operations applied to the typed view; the source is never overwritten (§9).

## 5. Semantic representation

Each column carries a ranked list of `Candidate { kind, support, evidence }` (for example `Identifier`, `NumericCode`, `CategoricalCode`, `OrdinalScore`, `Count`, `ContinuousMeasurement`, `Proportion`, `Date`), plus name hints, a unit hint parsed from the name (`glucose_mg_dL` → mg/dL), and `unresolved` questions. Values decide first; the column name only breaks ties and can raise contradictions. When values cannot separate readings (five integer levels might be a code, a score or a count), both candidates are kept and the doubt is stated. User corrections will be stored as evidence of kind "user assertion", so they are traceable like everything else.

## 6. Computational and performance strategy

* **One pass per source** for profiling: all columns at once, columns processed in parallel per batch (Rayon, feature `parallel`).
* **Bounded memory per column**: exact distinct counting up to 10,000 values, then a HyperLogLog sketch (about 1.6% error, flagged approximate); exact quantiles up to 16,384 values, then a deterministic reservoir sample (flagged approximate); Welford/Terriberry moments (exact, numerically stable).
* **Exact where it matters for integrity**: duplicate detection compares every cell; missing counts and per-row maps are exact.
* **Deterministic**: seeded sampling, stable finding ids (hash of method and subject), so the same input gives byte-identical output.
* **Adaptive by design**: methods declare `approximate: true` when they sample or sketch, and checks with quadratic cost declare caps (co-missingness compares at most 512 columns, and says so).

Measured with `benchmarks/run.sh` (4 vCPU cloud container, 12-column mixed CSV, release build). Profiling alone (Phase 1) took 1.0 s for a million rows; the full run now also does discovery: relationships, row models and the anomaly forest, which stream over every row.

| Rows | File | Phase 1 profile only | Full run before Phase 7 | Full run after Phase 7 | Peak memory |
|---:|---:|---:|---:|---:|---:|
| 100,000 | 6.9 MB | 0.14 s | 3.4 s | 1.6 s | 77 MB |
| 1,000,000 | 70 MB | 1.00 s | 29 s | 6.5 s | 116 MB |

Phase 7 found by timing each method that scoring every row with the row models and the anomaly forest took over 90% of the run. Three changes, none of which changes a result (output checked identical on the million-row benchmark):

* Row models compute each row's error first and make report text only for flagged values, with no allocation per row.
* Prediction trees are packed into 12-byte nodes with leaf values in one array, so walking them touches less memory (twice as fast on one thread, which is what the browser has).
* Rows are scored in parallel with Rayon where threads exist; counts, examples and suggestions are then gathered in row order, so the output does not depend on thread timing.

In the browser (one thread), a 100,000-row file now takes about 3.2–4.0 s against 4.1–4.9 s before. Memory grows with rows mainly through the duplicate index (about 8 bytes per distinct row plus hash-map overhead) and the missingness bitmaps (1 bit per cell). Next optimisations, to be justified by profiling: parallel CSV decoding by byte ranges, an external-memory duplicate index for very large inputs, and skipping per-token parsing for Parquet columns with known types.

## 7. Answers to the critical architectural questions

1. **Representation of heterogeneous data**: Arrow columnar batches; text kept raw, typed view derived (§4).
2. **Semantic meaning**: ranked candidates with evidence and unresolved questions (§5).
3. **Mathematical relationships without brute force**: candidate generation is pruned before testing. Unit and dimension compatibility, semantic kind (no arithmetic on identifiers or codes) and cheap screens (exact-identity checks such as `c = a + b`, `c = a × b`, date differences on a sample, rank correlation) shortlist pairs and triples; only shortlisted hypotheses are tested on full data, and each must hold on a stated fraction of rows. Sparse symbolic regression is reserved for columns whose relationship survives screening but matches no simple form.
4. **Anomaly versus genuine observation**: detection never yields `ConfirmedProblem`. A finding moves from `Unusual` to `Suspicious` only with corroborating evidence (violates an identity, conflicts with a related variable, placeholder pattern), and to `ConfirmedProblem` only with a hard constraint (e.g. discharge before admission) or user confirmation.
5. **Competing explanations**: every finding lists alternatives; Phase 3 attaches tests that discriminate between them (e.g. "units differ by site" is tested by stratifying on the site column).
6. **Confidence and uncertainty**: `Support` levels with a required rationale; calibrated probabilities as evidence once benchmarked; `approximate` flags on methods; `Undetermined` status when evidence cannot decide.
7. **Multiple testing**: relationship and dependency discovery will use Benjamini-Hochberg false discovery rate control over the declared hypothesis family, with the family size recorded in the method parameters, plus a held-out half of rows to confirm discoveries.
8. **Large datasets**: streaming batches, bounded per-column state, sketches beyond caps; out-of-core spill for the duplicate index (§6).
9. **Incremental analysis**: results are keyed by (source fingerprint, column, method id, method version, parameters). Changing one column invalidates only results whose inputs include it.
10. **GlassBox evidence storage**: findings already store method, version, parameters, evidence and affected rows as JSON. Phase 5 adds an append-only run log (JSON Lines locally, SQLite or Postgres in server mode).
11. **LLM hypotheses to safe plans**: the LLM can only emit a typed `AnalysisPlan` naming registered methods and parameters, validated against a schema. The engine executes it; the LLM never runs code or touches data, and explanations quote stored findings by id.
12. **Domain independence**: core methods use only structure, statistics and units. Optional domain packs (clinical, genomics, engineering) add vocabularies, plausible ranges and constraints as evidence sources, never as replacements.
13. **Benchmarking against other tools**: the same datasets are run through established profilers and validators (for example ydata-profiling, Great Expectations, Deequ-style checks) and compared on detection precision and recall against ground truth, run time and memory.
14. **Exact or approximate**: exact for counts, duplicates, missingness, identities and anything that triggers a recommendation; approximate (and labelled) for quantiles and cardinality beyond caps, and for exploratory multivariate screening on very large data.
15. **Reproducible and reversible transformations**: transformations are pure functions over the typed view, logged with method version and parameters; the source is immutable, so any version is rebuilt by replaying the log up to a point, and rollback is truncation.

## 8. Learning: unsupervised and supervised methods

Both are planned as first-class detectors that report `Finding`s like every other method.

**Unsupervised (Phase 3)**: Isolation Forest and robust Mahalanobis distance for multivariate anomalies, Local Outlier Factor on samples or approximate nearest neighbours for large data, clustering and PCA for batch effects and sample structure (e.g. the genomics test set's shifted batch and contaminated samples), change-point detection for temporal series. Results stay `Unusual` or `Suspicious` until corroborated.

**Supervised, self-labelled (Phase 3, delivered as `discover/predict.rs`)**: the tabular form of masked-word training in language models. Each column is hidden in turn and guessed from the rest of its row by a random forest with histogram splits (median leaves; log scale for all-positive targets), with two-fold cross-fitting so no row is scored by a model that saw it. A model is kept only if it beats knowing nothing (the median or the most common value) on most held-out rows, by binomial test. The flag line is learned, not set: a generalised Pareto tail is fitted to the held-out misses and the line is placed where chance would flag one cell in a thousand files (per-cell level 10⁻³ / (targets × rows)). The same forests estimate missing cells with a 95% range; gaps that follow a value of another column exactly (missing by design, such as pregnancy status for men) are not estimated. This needs no hand labels: the data supervises itself.

**Supervised, learned error detectors (later)**: trained on the ground-truth corpus of injected errors (`scripts/generate_testdata.py` and its successors), evaluated on held-out real datasets, with calibration reported. Used only as one evidence source among others.

All models run in Rust where mature implementations exist, with the optional Python bridge for the rest; none is allowed to alter data, only to produce findings and recommendations.

## 9. Data safety and governance

Original files are never modified. Every finding names its method, version and parameters, and every transformation (Phase 4) is logged, versioned and reversible. Detection, investigation, recommendation, approval, execution and validation are separate states. In the browser build, data never leaves the user's machine.

## 10. Front end and product experience

The interface is to be built to the standard of a world-class senior front-end engineer and UX designer: React and TypeScript, a deliberate design system (type scale, spacing, colour tokens that also work in dark mode and for colour-blind users), accessible to WCAG 2.2 AA, keyboard-first, fast on large tables (virtualised grids), and visualisations that show uncertainty honestly. It is published on GitHub Pages and runs the real engine through WebAssembly, so visitors can drop in their own CSV and see actual findings. Workspaces are built only when they are backed by working computation: first the dataset workspace and GlassBox finding inspector, then relationships, remediation and reports.

### Code studio

`web/src/code/` adds a notebook with Python (Pyodide), R (webR) and SQL (DuckDB-WASM) cells. Each runtime lives in its own worker, starts on first use and is served from `public/runtimes` (built by `web/scripts/runtimes.mjs`; Python wheels are verified against Pyodide's lock file). The working dataset is loaded as `df` (Python, R) or `data` (SQL) and reloaded when the working version changes. Data frames a cell shows appear as tables (Python: the last expression or `display()`; R: printed data frames, through a registered `print.data.frame`; SQL: the last statement). R plots come from webR's canvas device; Python figures from matplotlib (Agg). "Use as working data" turns a table into a new version with the code in the cleaning log. Stop terminates the runtime, which clears its variables.

### Statistics procedures

`web/src/components/analyse/procedures.ts` lists each procedure (its form fields and its SPSS and Stata equivalents) and turns a filled form into one call to `web/src/code/nd_stats.py`. That module wraps SciPy and statsmodels, uses complete cases and reports how many rows that left, sets the file's learned missing-value codes to missing (`prepare`), and returns a `Report` of titled tables, notes, sentences and warnings; the Python worker serialises it and `ReportBlocks` renders it as journal-style tables with copy-for-Word and CSV. Results were cross-checked against pingouin (ICC, alpha, partial correlation, Welch ANOVA, Kruskal–Wallis, Tukey, Friedman, Hedges' g) and lifelines (Cox). Cox models fall back to BFGS when Newton's first step overflows.

## 11. Initial release scope and implementation sequence

| Phase | Content | State |
|---|---|---|
| 1 | Ingestion (CSV/TSV, Parquet), fingerprinting, profiling, missingness, distributions, structural semantics, findings schema, first integrity checks | Done |
| 2 | Relationship discovery (identities, date arithmetic, functional dependencies, conditional missingness such as "pregnancy status missing exactly when sex is male"); unit-scale mixtures (e.g. haemoglobin in g/dL vs g/L); missing markers learned from the file | Done, with the typed view (`typed.rs`): each column cast to its accepted type, unreadable cells kept in `<column>__raw`, exported as CSV or Parquet, or used as the working copy |
| 3 | Unsupervised and supervised detectors (§8), contextual and temporal anomalies, method comparison | Under way: isolation forest with a learned threshold, column groups, masked-cell row models with estimates for missing cells. label variants recognised by behaviour (an abbreviation or misspelling whose rows look like the common label's rows in the other columns, `discover/variants.rs`) |
| 4 | Remediation plans, previews, approval, versioned execution, rollback, re-validation | Done: `clean.rs` runs an ordered plan (trim, missing codes, recode, dates, unit scaling, censored values, duplicates, rename, drop) and reports changes with examples; the app suggests steps from findings or NDUVEX AI, previews them, applies approved steps to a new version that is profiled again, and offers undo, the cleaned CSV and a step log |
| 5 | WebAssembly bindings and the GitHub Pages application with GlassBox | Done: profile, Data grid, Structure, column Gallery, findings inspector, missingness map, correlations |
| 6 | Reports, readiness assessments | Done: a Readiness tab scores completeness, uniqueness, consistency, plausibility and structure by stated rules, gives a verdict and ordered actions, and exports the report (print/PDF, Word) and a data dictionary (CSV), with the cleaning log when there is one |
| A1 | Analytics studio: group comparisons (Table 1) with Welch, rank, chi-square and Fisher tests, effect sizes and Holm correction; sample size for proportions and means with design effect and non-response (`nduvex-core/src/analyse`) | Started; see the product roadmap for the analytics and research studios |
| A2 | Regression: linear with classical or HC1 robust errors, logistic by IRLS with odds ratios, likelihood-ratio test and pseudo R²; label predictors as dummies against the most common level; complete cases with the count left out (`analyse/regress.rs`) | Done; more models follow the coverage tracker |
| A3 | Chart studio: the engine summarises any variable pair (distributions with box, KDE and mean CI; counts; scatter with fits; series and epidemic curves; `analyse/chart.rs`); the app suggests figures for the data with the paper section they serve, and exports SVG or PNG at 300/600 dpi at journal column widths in colour-blind-safe or greyscale palettes | Done |
| A4 | Paired tests (paired t, Wilcoxon signed-rank with SciPy's exact, permutation and normal methods, McNemar, Cohen's kappa), survival (Kaplan–Meier with Greenwood log-log bands, Brookmeyer–Crowley median intervals, log-rank across up to 8 groups, time from a column or two dates) and 2×2 epidemiology (risks, risk and odds ratios, risk difference, attributable fractions, Mantel–Haenszel with a confounding check, diagnostic accuracy with Wilson intervals) in `analyse/{paired,survival,epi}.rs` | Done |
| 7 | Optimisation and comparative benchmarks | Done: discovery 3–4× faster on 4 threads and about 20% faster in the browser with identical output (§6); `benchmarks/compare_tools.py` compares findings and time with ydata-profiling ([EVALUATION.md](EVALUATION.md#5-comparison-with-ydata-profiling)) |

## 12. Key technical risks

* **False confidence from heuristics**: mitigated by evidence-first findings, `Undetermined` status, and scoring against ground truth plus regression checks on real data without ground truth.
* **Combinatorial relationship search**: mitigated by pruning (§7.3) and FDR control.
* **Browser memory limits** for WebAssembly (about 4 GB address space): the browser build targets datasets up to a few hundred MB; larger data uses the CLI or a later server.
* **Semantic inference over-reach**: name hints are weak evidence; tested on real datasets where names mislead (e.g. a `time` column that is survival time, not a timestamp).
