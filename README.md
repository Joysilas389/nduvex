# NDUVEX

**Discover what data conceals.**

NDUVEX is an open-source scientific data intelligence platform built on **Natural Data Understanding (NDU)**: before it changes anything, it investigates an unfamiliar dataset, infers what each variable most likely represents, discovers how variables relate, separates genuine unusual observations from likely errors, and states what it cannot establish.

> Understand before cleaning. Investigate before correcting. Prove before transforming.

## Status

Early development. Phase 1 (the computational foundation) works and is tested. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the design and roadmap, and [docs/EVALUATION.md](docs/EVALUATION.md) for what it currently finds on synthetic and real data.

What works today:

* Lossless ingestion of CSV/TSV (delimiter sniffing) and Parquet, with a BLAKE3 fingerprint of the exact source.
* One-pass, parallel profiling of every column: missingness by marker (`NA`, `.`, empty…), value kinds, moments, quantiles, distinct counts (exact, then HyperLogLog), shapes, date layouts, exact duplicate rows.
* Value-first semantic interpretation: identifier, numeric code, categorical code, ordinal score, count, measurement, proportion, date, free text… each with evidence, support level and stated ambiguity; units read from column names.
* Findings with method, version, parameters, evidence, alternatives and limitations: duplicate rows, missingness blocks, placeholder values (`-999`, isolated zeros), censored values (`<20`), label variants (`Female`/`female`), day-first vs month-first dates, repeated identifiers (longitudinal structure), and more.
* Nothing is ever modified, and no detection is reported as a confirmed error.
* Histograms (with far outliers counted separately, not drawn), Pearson and Spearman correlations, a missingness map and live progress reporting.

## Web app (runs entirely in your browser)

`web/` is a React + TypeScript interface that runs the real NDUVEX engine compiled to WebAssembly. Files are read and analysed on the user's device; nothing is uploaded, and the page's Content Security Policy blocks connections to other sites. It shows live ingestion progress, an overview of what each variable appears to be, a column explorer (interpretations with evidence, distributions, quantiles, value kinds, missing-value markers), findings with a GlassBox inspector (method, parameters, evidence, alternatives, limitations, affected rows), a missingness map, a correlation matrix and a raw data preview, in light and dark themes.

The **Analyse studio** includes **All procedures**: 45 statistics procedures with the SPSS and Stata names beside each (descriptives and frequencies; crosstabs with Fisher's exact test; t-tests; one-way, factorial and repeated-measures ANOVA and ANCOVA with post hoc tests; nonparametric tests; correlations; linear, logistic, ordinal, multinomial, Poisson, negative binomial and quantile regression; mixed models and GEE; Kaplan–Meier and Cox; Cronbach's alpha, kappa, ICC and Bland–Altman; PCA, factor analysis and clustering; ROC, diagnostic accuracy, Mantel–Haenszel, trend tests, meta-analysis and power). Each one is a short form that runs a line of Python on `web/src/code/nd_stats.py`, which calls SciPy and statsmodels; the code is shown with the result and can be sent to the Code studio. `python3 web/tests/stats_smoke.py` runs every procedure.

The **Chart builder** (Analyse studio) draws 43 chart types from any columns: column, horizontal bar, grouped, stacked and 100% stacked bars, lollipop, Cleveland dot plot, Pareto, waterfall, heat map, radar, population pyramid, pie, donut, polar area, treemap, waffle, funnel, line, time series by day/week/month/quarter/year, area, stacked area, step, epidemic curve, cumulative line, scatter (with fit line), bubble, connected scatter, histogram, frequency polygon, density, box, violin, strip, ECDF, Q–Q, means with 95% CI, bars with CI, and medians with IQR. Data are aggregated in a worker (`web/src/engine/chartWorker.ts`); charts are SVG with hover details, a data table, and SVG or 300/600 dpi PNG export.

The **Library** (Research studio) is a reference manager in the browser. Papers come from Europe PMC or OpenAlex searches, a DOI or PubMed ID, RIS or BibTeX files (Mendeley, Zotero, EndNote, Google Scholar), entry by hand (articles, books, chapters, reports, theses, web pages), or your own PDFs: a PDF is read on the device with pdf.js, and a DOI inside it fills the details from OpenAlex. Papers go in folders, with tags, notes, stars and a reading status; the library searches titles, notes and the text inside stored PDFs. The PDF reader quotes selected text into the paper's notes with its page number. Files are kept in IndexedDB and never uploaded; the papers and notes can be exported as RIS, BibTeX or a whole-library backup.

The **Writer** (Research studio) is a word processor for the whole paper (TipTap, loaded when opened): a page with styles, bold/italic/underline, super- and subscript, lists, alignment, tables, links, find and replace, and word count. It works in three steps: plan the study (question, methods notes, results, which library papers to cite); get an outline from the reporting guideline or suggested by NDUVEX AI, then edit it; then write step by step, with AI drafting or improving one section at a time, or let AI draft every section in turn, the abstract last. Citations are `[@key]` from the library and nothing else (a key that was not sent becomes `[citation needed]`); the reference list is built in Vancouver, AMA, APA or Harvard, and the paper exports to Word (optionally with line numbers), PDF or Markdown.

The **Code studio** is a notebook of Python, R and SQL cells on the working dataset: `df` in Python (pandas, with numpy, scipy, statsmodels and matplotlib) and R (base R, with plots), and the table `data` in SQL (DuckDB). Each language runs in its own Web Worker and downloads from this site the first time it is used. A table a cell makes can be downloaded as CSV or made the working data for every studio; the code is kept in the cleaning log and the step can be undone.

```bash
cd web && npm ci && npm run wasm && npm run samples && npm run runtimes && npm run dev
```

`npm run runtimes` copies the Python (Pyodide), R (webR) and SQL (DuckDB) runtimes into `public/runtimes`, and downloads the Python packages once at build time, checking each against the SHA-256 in Pyodide's lock file, so the app needs no third-party host when it runs.

It deploys to GitHub Pages from `main` through `.github/workflows/pages.yml` (Settings → Pages → Source: GitHub Actions).

## Try the CLI

```bash
cargo run --release -p nduvex-cli -- profile testdata/clinical.csv
cargo run --release -p nduvex-cli -- profile testdata/orders.csv --format json
```

## Develop

```bash
cargo test --all                         # unit + scientific validation tests
scripts/fetch_public_datasets.sh         # real datasets without ground truth (optional tests)
python3 scripts/generate_testdata.py     # regenerate synthetic datasets + ground truth
benchmarks/run.sh                        # throughput and memory benchmark
```

The core library also builds for WebAssembly (`cargo check -p nduvex-core --target wasm32-unknown-unknown --no-default-features`) so the web interface can run the real engine in the browser.

## Licence

Apache License 2.0. See [LICENSE](LICENSE).
