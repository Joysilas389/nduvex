#!/usr/bin/env python3
"""Synthetic benchmark CSV: mixed numeric, categorical, date and id columns.

    python3 benchmarks/gen_synthetic.py ROWS OUT.csv
"""
import random
import sys
from datetime import date, timedelta

rows, out = int(sys.argv[1]), sys.argv[2]
rng = random.Random(1)
d0 = date(2020, 1, 1)
cats = ["alpha", "beta", "gamma", "delta", "epsilon"]
with open(out, "w") as f:
    f.write("id,group,visit_date,x1,x2,x3,count,score,flag,label,ratio,note\n")
    for i in range(rows):
        x1 = rng.gauss(50, 10)
        f.write(
            f"{i},{rng.choice(cats)},{(d0 + timedelta(days=i % 1500)).isoformat()},"
            f"{x1:.3f},{x1 * 2 + rng.gauss(0, 1):.3f},{'' if rng.random() < 0.05 else f'{rng.expovariate(0.1):.2f}'},"
            f"{rng.randint(0, 40)},{rng.randint(1, 5)},{rng.random() < 0.3},L{rng.randint(0, 999):03d},"
            f"{rng.random():.4f},{'NA' if rng.random() < 0.1 else 'obs'}\n"
        )
