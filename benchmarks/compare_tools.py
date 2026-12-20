#!/usr/bin/env python3
"""Compare NDUVEX with ydata-profiling on the issues injected into testdata/.

Each injected issue counts as found by a tool only when the tool reports
something that names that issue on the right column: a generic note such as
"skewed" or "high correlation" does not count. Rows found are compared with
the truth file where the tool gives rows. Also reports wall time.

    python3 -m venv /tmp/bench && /tmp/bench/bin/pip install ydata-profiling "setuptools<81"
    /tmp/bench/bin/python benchmarks/compare_tools.py            # writes a Markdown table
"""
import json
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
NDUVEX = ROOT / "target" / "release" / "nduvex"


def nduvex(path):
    t = time.perf_counter()
    out = subprocess.run([str(NDUVEX), "profile", str(path), "--format", "json"], check=True, capture_output=True, text=True).stdout
    return json.loads(out), time.perf_counter() - t


def ydata(path):
    import os

    os.environ.setdefault("YDATA_PROFILING_NO_ANALYTICS", "True")
    import pandas as pd
    from ydata_profiling import ProfileReport

    t = time.perf_counter()
    df = pd.read_csv(path)
    # Minimal mode, with the duplicate-row check turned back on.
    desc = ProfileReport(df, minimal=True, progress_bar=False, duplicates={"head": 10}).get_description()
    alerts = [(a.alert_type.name, a.column_name) for a in desc.alerts]
    return alerts, time.perf_counter() - t


def has(findings, method, column, rows=None):
    """NDUVEX: a finding of this method on this column; with rows, the share of true rows it lists."""
    for f in findings:
        if f["method"]["id"].startswith(method) and (column is None or column in f["variables"]):
            if rows is None:
                return "yes"
            got = set(f["rows"]) & set(rows)
            return f"yes, {len(got)}/{len(rows)} rows"
    return "no"


def alert(alerts, kinds, column):
    return "yes" if any(k in kinds and (column is None or c == column) for k, c in alerts) else "no"


# (dataset, issue, NDUVEX check, ydata-profiling check)
CASES = [
    ("clinical", "-999 weight sentinels", lambda f, t: has(f, "integrity.placeholder_candidate", "weight_kg", t["weight_sentinel_rows"]),
     lambda a: "no (no sentinel check)"),
    ("clinical", "Censored glucose such as <20", lambda f, t: has(f, "structure.outside_values", "glucose_mg_dL", t["glucose_censored_rows"]),
     lambda a: "no (column read as text)" if alert(a, {"HIGH_CARDINALITY"}, "glucose_mg_dL") == "yes" else "no"),
    ("clinical", "Haemoglobin in g/L at one site", lambda f, t: has(f, "distribution.separated_groups", "hemoglobin", t["hb_g_per_L_rows"]),
     lambda a: "no (no unit check)"),
    ("clinical", "Day-first dates from one site", lambda f, t: has(f, "temporal.date", "visit_date"),
     lambda a: "no (no date-order check)"),
    ("clinical", "Female / female / FEMALE", lambda f, t: has(f, "harmonize.label", "sex"),
     lambda a: "no (no label-variant check)"),
    ("clinical", "length_of_stay ≠ discharge − admission", lambda f, t: has(f, "relationship.identity", "length_of_stay", t["los_mismatch_rows"]),
     lambda a: "no (no formula search)"),
    ("clinical", "Pregnancy status missing for men", lambda f, t: has(f, "missingness.depends_on", "pregnancy_status"),
     lambda a: "partly (MISSING only)" if alert(a, {"MISSING"}, "pregnancy_status") == "yes" else "no"),
    ("orders", "3 duplicate rows", lambda f, t: has(f, "integrity.exact_duplicate_rows", None),
     lambda a: alert(a, {"DUPLICATES"}, None)),
    ("orders", "Category case variants", lambda f, t: has(f, "harmonize.label", "category"),
     lambda a: "no (no label-variant check)"),
    ("orders", "total ≠ quantity × price × (1 − discount)", lambda f, t: has(f, "relationship.identity", "total", t["total_inconsistent_rows"]),
     lambda a: "no (no formula search)"),
    ("genomics", "Duplicate sample", lambda f, t: has(f, "integrity.exact_duplicate_rows", None),
     lambda a: alert(a, {"DUPLICATES"}, None)),
    ("genomics", "Contaminated samples", lambda f, t: has(f, "anomaly.isolation_forest", None),
     lambda a: "no (no row anomaly check)"),
]


def main():
    if not NDUVEX.exists():
        subprocess.run(["cargo", "build", "--release", "-q", "-p", "nduvex-cli"], cwd=ROOT, check=True)
    lines = ["| Dataset | Injected issue | NDUVEX | ydata-profiling |", "|---|---|---|---|"]
    times = []
    for name in ["clinical", "orders", "genomics"]:
        path = ROOT / "testdata" / f"{name}.csv"
        truth = json.loads((ROOT / "testdata" / f"{name}.truth.json").read_text())
        p, tn = nduvex(path)
        a, ty = ydata(path)
        times.append((name, tn, ty))
        for ds, issue, fn, fy in CASES:
            if ds == name:
                lines.append(f"| {name} | {issue} | {fn(p['findings'], truth)} | {fy(a)} |")
    found = {k: sum(1 for l in lines[2:] if l.split("|")[k].strip().startswith("yes")) for k in (3, 4)}
    lines.append(f"| | **Issues named** | **{found[3]} of {len(CASES)}** | **{found[4]} of {len(CASES)}** |")
    lines += ["", "| Dataset | NDUVEX (s) | ydata-profiling, minimal with duplicates (s) |", "|---|---|---|"]
    lines += [f"| {n} | {a:.2f} | {b:.2f} |" for n, a, b in times]
    print("\n".join(lines))


if __name__ == "__main__":
    sys.exit(main())
