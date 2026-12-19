#!/usr/bin/env bash
# Profile synthetic CSVs of increasing size with the release build and
# report wall time, throughput and peak memory (child max RSS).
set -euo pipefail
cd "$(dirname "$0")/.."
cargo build --release -q -p nduvex-cli
mkdir -p target/bench
for n in "${@:-100000 1000000 5000000}"; do
  f="target/bench/synthetic_${n}.csv"
  [ -f "$f" ] || python3 benchmarks/gen_synthetic.py "$n" "$f"
  size=$(stat -c %s "$f")
  read -r secs kb < <(python3 -c '
import resource, subprocess, sys, time
t = time.perf_counter()
subprocess.run(sys.argv[1:], check=True, stdout=subprocess.DEVNULL)
print(f"{time.perf_counter() - t:.3f}", resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss)
' ./target/release/nduvex profile "$f" --format json)
  awk -v n="$n" -v s="$secs" -v kb="$kb" -v b="$size" 'BEGIN {
    printf "%10d rows  %7.1f MB  %6.2f s  %7.1f MB/s  %9.0f rows/s  peak RSS %6.1f MB\n", n, b/1e6, s, b/1e6/s, n/s, kb/1024 }'
done
