#!/usr/bin/env bash
# Download real public datasets that have NO ground truth, for qualitative
# and regression evaluation of NDUVEX on data it was not designed around.
# Files go to testdata/public/ (git-ignored; each dataset keeps its own
# licence, see docs/EVALUATION.md). Source: the Rdatasets collection.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p testdata/public
base="https://raw.githubusercontent.com/vincentarelbundock/Rdatasets/master/csv"
for p in survival/pbc MASS/biopsy medicaldata/covid_testing palmerpenguins/penguins ggplot2/diamonds datasets/airquality; do
  f="testdata/public/$(basename "$p").csv"
  [ -s "$f" ] || curl -sSfL --retry 3 -o "$f" "$base/$p.csv"
  echo "$f"
done
