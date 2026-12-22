import test from "node:test";
import assert from "node:assert/strict";
import {
  adjustPValues,
  computeEValue,
  computeHweAndGenetics,
  computeNonInferiority,
  computeQpcrDdCt,
  fitDoseResponse4PL,
  generateRandomization,
  groupSequentialBoundaries,
} from "../src/components/analyse/clinicalMath.ts";
import { PROCEDURES, procedureCode } from "../src/components/analyse/procedures.ts";

test("E-value matches VanderWeele & Ding (2017) published benchmark", () => {
  // RR = 2.0 => E = 2 + sqrt(2*1) = 3.4142; protective RR = 0.5 => same E = 3.4142
  const r1 = computeEValue(2.0, 1.5, "rr");
  assert.ok(Math.abs(r1.pointE - 3.4142) < 0.001);
  assert.ok(Math.abs(r1.ciE - (1.5 + Math.sqrt(1.5 * 0.5))) < 0.001);
  const r2 = computeEValue(0.5, 0.8, "rr");
  assert.ok(Math.abs(r2.pointE - 3.4142) < 0.001);
  // CI crossing 1.0 => CI E-value = 1.0
  const r3 = computeEValue(1.8, 0.9, "rr");
  assert.equal(r3.ciE, 1);
  assert.equal(r3.crossesNull, true);
});

test("Non-inferiority and TOST equivalence decisions and sample size", () => {
  const pass = computeNonInferiority({ diff: -0.2, se: 0.4, margin: 1.5, mode: "noninferiority", alpha: 0.025, sdOrP: 3, power: 0.8 });
  assert.equal(pass.passed, true);
  assert.ok(pass.pOverall < 0.01);
  assert.ok(pass.nPerArm > 20);

  const fail = computeNonInferiority({ diff: -1.4, se: 0.5, margin: 1.5, mode: "noninferiority", alpha: 0.025 });
  assert.equal(fail.passed, false);

  const eq = computeNonInferiority({ diff: 0.1, se: 0.3, margin: 1.0, mode: "equivalence", alpha: 0.05 });
  assert.equal(eq.passed, true);
});

test("Group-sequential O'Brien-Fleming boundaries decrease monotonically across looks", () => {
  const obf = groupSequentialBoundaries(4, 0.05, "obf");
  assert.equal(obf.length, 4);
  assert.ok(obf[0].zBoundary > obf[1].zBoundary);
  assert.ok(obf[1].zBoundary > obf[2].zBoundary);
  assert.ok(obf[2].zBoundary > obf[3].zBoundary);
  assert.ok(obf[0].pBoundary < 0.001);
});

test("Stratified permuted-block randomization is deterministic and balanced", () => {
  const a = generateRandomization({ nPerStratum: 20, arms: ["Drug", "Placebo"], blockSizes: [4], strata: ["Site 1", "Site 2"], seed: 12345 });
  const b = generateRandomization({ nPerStratum: 20, arms: ["Drug", "Placebo"], blockSizes: [4], strata: ["Site 1", "Site 2"], seed: 12345 });
  assert.deepEqual(a, b);
  assert.equal(a.length, 40);
  const s1Drug = a.filter((r) => r.stratum === "Site 1" && r.arm === "Drug").length;
  const s2Drug = a.filter((r) => r.stratum === "Site 2" && r.arm === "Drug").length;
  assert.equal(s1Drug, 10);
  assert.equal(s2Drug, 10);
});

test("Hardy-Weinberg equilibrium and genetic models compute exact frequencies and ORs", () => {
  // Exact HWE: p=0.7, q=0.3, n=100 => AA=49, Aa=42, aa=9 => chi2 = 0, p = 1
  const res = computeHweAndGenetics(30, 50, 20, 49, 42, 9);
  assert.ok(res.controls.chi2 < 1e-9);
  assert.ok(res.controls.p > 0.99);
  assert.ok(Math.abs(res.controls.maf - 0.3) < 1e-6);
  assert.equal(res.models.length, 4);
  assert.ok(res.models[0].or > 1.5);
});

test("qPCR ΔΔCt Livak 2^-ΔΔCt fold-change is exact", () => {
  // Control ΔCt = 24 - 18 = 6; Treated ΔCt = 22 - 18 = 4 => ΔΔCt = -2 => Fold-change = 2^2 = 4.0
  const res = computeQpcrDdCt([24, 24.1, 23.9], [18, 18, 18], [22, 22.1, 21.9], [18, 18, 18]);
  assert.ok(Math.abs(res.ddCt - -2.0) < 0.001);
  assert.ok(Math.abs(res.foldChange - 4.0) < 0.01);
  assert.ok(res.pValue < 0.001);
});

test("Benjamini-Hochberg FDR and Holm adjustment preserve order and bounds", () => {
  const adj = adjustPValues([0.001, 0.01, 0.04, 0.5]);
  assert.ok(Math.abs(adj[0].bh - 0.004) < 1e-6);
  assert.ok(Math.abs(adj[1].bh - 0.02) < 1e-6);
  assert.ok(Math.abs(adj[2].bh - 0.053333) < 1e-4);
  assert.ok(adj[0].holm <= adj[1].holm && adj[1].holm <= adj[2].holm);
});

test("4PL Dose-Response accurately recovers IC50 from synthetic sigmoid", () => {
  const trueIc50 = 2.5;
  const pts = [0.05, 0.2, 0.5, 1, 2.5, 5, 10, 25, 100].map((c) => ({
    conc: c,
    resp: 100 / (1 + Math.pow(c / trueIc50, 1.4)),
  }));
  const fit = fitDoseResponse4PL(pts);
  assert.ok(Math.abs(fit.ic50 - trueIc50) / trueIc50 < 0.08, `Expected ~${trueIc50}, got ${fit.ic50}`);
  assert.ok(fit.r2 > 0.99);
});

test("All registered statistical procedures have unique IDs and emit valid Python calls", () => {
  assert.ok(PROCEDURES.length >= 57, `Expected >= 57 procedures, got ${PROCEDURES.length}`);
  const ids = new Set(PROCEDURES.map((p) => p.id));
  assert.equal(ids.size, PROCEDURES.length);
  const psm = PROCEDURES.find((p) => p.id === "psm")!;
  const code = procedureCode(psm, { treatment: "arm", outcome: "event", covariates: ["age", "sex"], method: "iptw" }, new Set(["sex"]), []);
  assert.match(code, /propensity_score\(df,/);
  assert.match(code, /method="iptw"/);
});
