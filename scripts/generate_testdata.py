#!/usr/bin/env python3
"""Generate the NDUVEX scientific test datasets with known ground truth.

Deterministic (fixed seeds, standard library only). Every injected issue is
recorded in testdata/<name>.truth.json so findings can be scored for
precision and recall, and so genuine-but-extreme values can be checked to
stay unflagged as errors.

    python3 scripts/generate_testdata.py
"""
import csv
import json
import math
import random
from datetime import date, timedelta
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "testdata"


def write(name, header, rows, truth):
    OUT.mkdir(exist_ok=True)
    with open(OUT / f"{name}.csv", "w", newline="") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(header)
        w.writerows(rows)
    with open(OUT / f"{name}.truth.json", "w") as f:
        json.dump(truth, f, indent=2, sort_keys=True)
        f.write("\n")


def clinical():
    """Repeated patient visits with missingness, units, censoring, sentinels."""
    rng = random.Random(20261219)
    header = ["patient_id", "visit_date", "admission_date", "discharge_date", "length_of_stay",
              "age", "sex", "pregnancy_status", "gestational_age_weeks", "hemoglobin",
              "glucose_mg_dL", "weight_kg", "systolic_bp", "site"]
    rows = []
    truth = {"weight_sentinel_rows": [], "hb_g_per_L_rows": [], "glucose_censored_rows": [],
             "gest_zero_rows": [], "extreme_valid_bp_rows": [], "dmy_date_rows": [],
             "los_mismatch_rows": [], "sex_label_variants": ["Female", "female", "FEMALE", "Male", "male"]}
    pid = 0
    for _ in range(400):
        pid += 1
        sex = rng.choice(["Female", "Male"])
        age = rng.randint(18, 85)
        base_hb = rng.gauss(13.5 if sex == "Male" else 12.5, 1.1)
        weight = rng.gauss(78 if sex == "Male" else 66, 12)
        pregnant = sex == "Female" and age < 45 and rng.random() < 0.25
        gest = rng.randint(6, 40) if pregnant else None
        site = rng.choice(["north", "south", "east"])
        day0 = date(2023, 1, 1) + timedelta(days=rng.randint(0, 500))
        for v in range(rng.randint(1, 5)):
            r = len(rows)
            adm = day0 + timedelta(days=60 * v + rng.randint(0, 20))
            los = max(0, int(rng.expovariate(1 / 4)))
            dis = adm + timedelta(days=los)
            recorded_los = los
            if rng.random() < 0.02:
                recorded_los = los + rng.choice([1, 2, 7])
                truth["los_mismatch_rows"].append(r)
            visit = adm.isoformat()
            # Site "east" exports visit_date day-first.
            if site == "east":
                visit = adm.strftime("%d/%m/%Y")
                truth["dmy_date_rows"].append(r)
            hb = base_hb + rng.gauss(0, 0.4)
            hb_s = f"{hb:.1f}"
            if site == "south" and rng.random() < 0.3:
                hb_s = f"{hb * 10:.0f}"  # g/L instead of g/dL
                truth["hb_g_per_L_rows"].append(r)
            glucose = rng.lognormvariate(math.log(100), 0.2)
            g_s = f"{glucose:.0f}"
            if rng.random() < 0.01:
                g_s = "<20"
                truth["glucose_censored_rows"].append(r)
            w = weight + rng.gauss(0, 1.5)
            w_s = f"{w:.1f}"
            if rng.random() < 0.02:
                w_s = "-999"
                truth["weight_sentinel_rows"].append(r)
            elif rng.random() < 0.04:
                w_s = rng.choice(["NA", "", "."])
            bp = rng.gauss(125 + 0.4 * (age - 50), 14)
            if rng.random() < 0.004:
                bp = rng.uniform(220, 240)  # hypertensive crisis: rare but real
                truth["extreme_valid_bp_rows"].append(r)
            preg_s = "Pregnant" if pregnant else ("Not pregnant" if sex == "Female" else "")
            gest_s = ""
            if pregnant:
                g = gest + v * 8
                if g > 41:
                    preg_s, gest_s = "Not pregnant", ""
                else:
                    gest_s = str(g)
                    if rng.random() < 0.08:
                        gest_s = "0"
                        truth["gest_zero_rows"].append(r)
            sex_s = sex
            u = rng.random()
            if u < 0.05:
                sex_s = sex.lower()
            elif u < 0.07 and sex == "Female":
                sex_s = "FEMALE"
            rows.append([f"P{pid:05d}", visit, adm.isoformat(), dis.isoformat(), recorded_los,
                         age, sex_s, preg_s, gest_s, hb_s, g_s, w_s, f"{bp:.0f}", site])
    write("clinical", header, rows, truth)


def genomics():
    """High-dimensional expression matrix with batches and sample anomalies."""
    rng = random.Random(42)
    n_genes, n_samples = 300, 120
    genes = [f"GENE{i:04d}" for i in range(n_genes)]
    header = ["sample_id", "batch"] + genes
    # Co-expression modules: genes in the same module share a latent factor.
    module = [i % 10 for i in range(n_genes)]
    base = [rng.uniform(4, 10) for _ in range(n_genes)]
    truth = {"batch_shift": {"C": 1.5}, "duplicate_sample_pairs": [], "contaminated_samples": [],
             "missing_cells": 0, "module_size": 30, "n_modules": 10}
    rows = []
    for s in range(n_samples):
        batch = "ABC"[s * 3 // n_samples]
        factors = [rng.gauss(0, 1) for _ in range(10)]
        shift = 1.5 if batch == "C" else 0.0
        vals = []
        for g in range(n_genes):
            x = base[g] + 0.8 * factors[module[g]] + rng.gauss(0, 0.3) + shift
            vals.append(x)
        if s in (37, 88):
            vals = [v + rng.gauss(3, 1.5) for v in vals]
            truth["contaminated_samples"].append(f"S{s:03d}")
        cells = []
        for v in vals:
            if rng.random() < 0.01:
                cells.append("NA")
                truth["missing_cells"] += 1
            else:
                cells.append(f"{v:.3f}")
        rows.append([f"S{s:03d}", batch] + cells)
    rows.append(list(rows[10]))  # exact duplicate sample (re-exported)
    truth["duplicate_sample_pairs"].append(["S010", "S010"])
    # Count after duplication: the copied sample carries its missing cells too.
    truth["missing_cells"] = sum(c == "NA" for r in rows for c in r)
    write("genomics", header, rows, truth)


def orders():
    """General structured data: arithmetic relationships and dirty records."""
    rng = random.Random(7)
    header = ["order_id", "order_date", "category", "quantity", "unit_price", "discount", "total", "shipping_days"]
    truth = {"total_formula": "total = quantity * unit_price * (1 - discount)",
             "total_inconsistent_rows": [], "duplicate_rows": [], "category_variants": ["Electronics", "electronics", "ELECTRONICS", "Home & Garden", "home & garden"]}
    rows = []
    cats = ["Electronics", "Books", "Home & Garden", "Toys"]
    for i in range(3000):
        q = rng.randint(1, 12)
        p = round(rng.lognormvariate(math.log(25), 0.8), 2)
        d = rng.choice([0, 0, 0, 0.05, 0.1, 0.2])
        total = round(q * p * (1 - d), 2)
        if rng.random() < 0.015:
            total = round(total * rng.choice([0.5, 1.5, 10]), 2)
            truth["total_inconsistent_rows"].append(i)
        cat = rng.choice(cats)
        if rng.random() < 0.05:
            cat = rng.choice([cat.lower(), cat.upper()])
        ship = "" if rng.random() < 0.06 else str(rng.randint(1, 10))
        dt = date(2025, 1, 1) + timedelta(days=rng.randint(0, 364))
        rows.append([100000 + i, dt.isoformat(), cat, q, f"{p:.2f}", d, f"{total:.2f}", ship])
    for src in (5, 77, 1500):
        truth["duplicate_rows"].append(len(rows))
        rows.append(list(rows[src]))
    write("orders", header, rows, truth)


if __name__ == "__main__":
    clinical()
    genomics()
    orders()
    print("wrote", ", ".join(sorted(p.name for p in OUT.iterdir())))
