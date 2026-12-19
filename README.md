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

## Try it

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
