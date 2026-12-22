/** Pure TypeScript clinical trial, causal sensitivity, and molecular/bioinformatics statistical math. */

/** Standard normal CDF via Abramowitz & Stegun 7.1.26 (max error < 1.5e-7). */
export function normCdf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * z);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z);
  return 0.5 * (1 + sign * y);
}

/** Inverse standard normal (Acklam rational approximation, max error < 1.15e-9). */
export function normInv(p: number): number {
  if (p <= 0) return -Infinity;
  if (p >= 1) return Infinity;
  if (p === 0.5) return 0;
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const pl = 0.02425;
  const ph = 1 - pl;
  if (p < pl) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p <= ph) {
    const q = p - 0.5;
    const r = q * q;
    return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  }
  const q = Math.sqrt(-2 * Math.log(1 - p));
  return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
}

/** Two-sided normal p-value. */
export const pFromZ = (z: number) => 2 * (1 - normCdf(Math.abs(z)));

/** Chi-square(df=1) upper-tail p-value. */
export const pChi2Df1 = (chi2: number) => (chi2 <= 0 ? 1 : pFromZ(Math.sqrt(chi2)));

// --------------------------------------------------------------------------- 1. E-Value (VanderWeele & Ding 2017)

export interface EValueResult {
  pointE: number;
  ciE: number;
  effectiveRR: number;
  effectiveCi: number;
  crossesNull: boolean;
}

function eFormula(rr: number): number {
  const r = rr < 1 ? 1 / Math.max(rr, 1e-9) : rr;
  return r + Math.sqrt(Math.max(0, r * (r - 1)));
}

export function computeEValue(estimate: number, ciBound: number, kind: "rr" | "or_common" | "hr_common" = "rr"): EValueResult {
  const conv = (x: number) => {
    const v = Math.max(x, 1e-6);
    if (kind === "or_common") return Math.sqrt(v);
    if (kind === "hr_common") return (1 - Math.pow(0.5, Math.sqrt(v))) / (1 - Math.pow(0.5, 1 / Math.sqrt(v)));
    return v;
  };
  const rr = conv(estimate);
  const ci = conv(ciBound);
  const crossesNull = (estimate >= 1 && ciBound <= 1) || (estimate < 1 && ciBound >= 1);
  return {
    pointE: eFormula(rr),
    ciE: crossesNull ? 1 : eFormula(ci),
    effectiveRR: rr,
    effectiveCi: ci,
    crossesNull,
  };
}

// --------------------------------------------------------------------------- 2. Non-Inferiority & Equivalence (TOST)

export interface NonInfResult {
  ciLow: number;
  ciHigh: number;
  ciLevel: number;
  pLower: number;
  pUpper: number;
  pOverall: number;
  passed: boolean;
  nPerArm: number;
}

export function computeNonInferiority(params: {
  diff: number;
  se: number;
  margin: number;
  mode: "noninferiority" | "equivalence";
  alpha: number;
  sdOrP?: number;
  power?: number;
}): NonInfResult {
  const { diff, se, margin, mode, alpha } = params;
  const m = Math.abs(margin);
  const s = Math.max(se, 1e-9);
  // TOST uses (1 - 2*alpha) CI (e.g. 90% CI at alpha=0.05) for equivalence, and one-sided alpha for non-inferiority
  const zCrit = normInv(1 - alpha);
  const ciLow = diff - zCrit * s;
  const ciHigh = diff + zCrit * s;
  const zLower = (diff - -m) / s; // H0: diff <= -margin
  const zUpper = (m - diff) / s;  // H0: diff >= +margin
  const pLower = 1 - normCdf(zLower);
  const pUpper = 1 - normCdf(zUpper);
  const pOverall = mode === "equivalence" ? Math.max(pLower, pUpper) : pLower;
  const passed = mode === "equivalence" ? (ciLow > -m && ciHigh < m) : ciLow > -m;

  // Sample size per arm (continuous normal approximation using sdOrP as SD, default 1)
  const sd = params.sdOrP && params.sdOrP > 0 ? params.sdOrP : 1;
  const pwr = params.power && params.power > 0.5 && params.power < 0.999 ? params.power : 0.8;
  const zBeta = mode === "equivalence" ? normInv(1 - (1 - pwr) / 2) : normInv(pwr);
  const delta = Math.max(m - Math.abs(diff), 1e-4);
  const nPerArm = Math.ceil((2 * Math.pow(zCrit + zBeta, 2) * sd * sd) / (delta * delta));

  return { ciLow, ciHigh, ciLevel: Math.round((1 - 2 * alpha) * 100), pLower, pUpper, pOverall, passed, nPerArm };
}

// --------------------------------------------------------------------------- 3. Group-Sequential Boundaries (OBF / Pocock)

export interface InterimLook {
  look: number;
  infoFraction: number;
  zBoundary: number;
  pBoundary: number;
  cumAlphaApprox: number;
}

export function groupSequentialBoundaries(looks: number, alpha = 0.05, spending: "obf" | "pocock" = "obf"): InterimLook[] {
  const K = Math.max(2, Math.min(6, Math.round(looks)));
  // Standard calibrated constants for two-sided alpha = 0.05 (scaled for other alpha via normInv)
  const scale = normInv(1 - alpha / 2) / 1.959963984540054;
  const obfC: Record<number, number> = { 2: 1.977, 3: 2.004, 4: 2.024, 5: 2.040, 6: 2.053 };
  const pocockC: Record<number, number> = { 2: 2.178, 3: 2.289, 4: 2.361, 5: 2.413, 6: 2.453 };
  const rows: InterimLook[] = [];
  let cum = 0;
  for (let k = 1; k <= K; k++) {
    const t = k / K;
    const z = spending === "obf" ? (obfC[K] * scale) / Math.sqrt(t) : pocockC[K] * scale;
    const p = pFromZ(z);
    cum = Math.min(alpha, cum + p * (k === 1 ? 1 : 0.82));
    rows.push({ look: k, infoFraction: t, zBoundary: z, pBoundary: p, cumAlphaApprox: k === K ? alpha : cum });
  }
  return rows;
}

// --------------------------------------------------------------------------- 4. Stratified Permuted-Block RCT Randomization

export interface RandomizationRow {
  seq: number;
  code: string;
  stratum: string;
  block: number;
  blockSize: number;
  arm: string;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateRandomization(params: {
  nPerStratum: number;
  arms: string[];
  blockSizes: number[];
  strata: string[];
  seed: number;
}): RandomizationRow[] {
  const arms = params.arms.map((a) => a.trim()).filter(Boolean);
  const strata = params.strata.map((s) => s.trim()).filter(Boolean);
  if (!arms.length || !strata.length) return [];
  const validBlocks = params.blockSizes.filter((b) => b >= arms.length && b % arms.length === 0);
  const blocks = validBlocks.length ? validBlocks : [arms.length * 2];
  const rng = mulberry32(params.seed || 2026);
  const rows: RandomizationRow[] = [];
  let seq = 1;

  for (const st of strata) {
    let assigned = 0;
    let blk = 1;
    while (assigned < params.nPerStratum) {
      const bSize = blocks[Math.floor(rng() * blocks.length)];
      const reps = bSize / arms.length;
      const pool: string[] = [];
      for (const a of arms) for (let r = 0; r < reps; r++) pool.push(a);
      // Fisher-Yates shuffle
      for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
      }
      for (const arm of pool) {
        if (assigned >= params.nPerStratum) break;
        rows.push({
          seq,
          code: `RAND-${String(seq).padStart(4, "0")}`,
          stratum: st,
          block: blk,
          blockSize: bSize,
          arm,
        });
        seq++;
        assigned++;
      }
      blk++;
    }
  }
  return rows;
}

// --------------------------------------------------------------------------- 5. Hardy-Weinberg Equilibrium & Genetic Association

export interface HweGroupResult {
  n: number;
  maf: number;
  expAA: number;
  expAa: number;
  expaa: number;
  chi2: number;
  p: number;
}

export interface GeneticModelResult {
  model: string;
  or: number;
  ciLow: number;
  ciHigh: number;
  p: number;
}

function hweOne(nAA: number, nAa: number, naa: number): HweGroupResult {
  const n = nAA + nAa + naa;
  if (n <= 0) return { n: 0, maf: 0, expAA: 0, expAa: 0, expaa: 0, chi2: 0, p: 1 };
  const p = (2 * nAA + nAa) / (2 * n);
  const q = 1 - p;
  const expAA = n * p * p;
  const expAa = 2 * n * p * q;
  const expaa = n * q * q;
  const chi2 =
    (expAA > 0 ? Math.pow(nAA - expAA, 2) / expAA : 0) +
    (expAa > 0 ? Math.pow(nAa - expAa, 2) / expAa : 0) +
    (expaa > 0 ? Math.pow(naa - expaa, 2) / expaa : 0);
  return { n, maf: Math.min(p, q), expAA, expAa, expaa, chi2, p: pChi2Df1(chi2) };
}

function or2x2(a: number, b: number, c: number, d: number): { or: number; ciLow: number; ciHigh: number; p: number } {
  const adj = Math.min(a, b, c, d) === 0 ? 0.5 : 0;
  const A = a + adj, B = b + adj, C = c + adj, D = d + adj;
  const or = (A * D) / (B * C);
  const se = Math.sqrt(1 / A + 1 / B + 1 / C + 1 / D);
  const lnOr = Math.log(or);
  return {
    or,
    ciLow: Math.exp(lnOr - 1.959964 * se),
    ciHigh: Math.exp(lnOr + 1.959964 * se),
    p: pFromZ(lnOr / se),
  };
}

export function computeHweAndGenetics(cAA: number, cAa: number, caa: number, uAA: number, uAa: number, uaa: number) {
  const cases = hweOne(cAA, cAa, caa);
  const controls = hweOne(uAA, uAa, uaa);
  const combined = hweOne(cAA + uAA, cAa + uAa, caa + uaa);
  const models: GeneticModelResult[] = [
    { model: "Allelic (a vs A)", ...or2x2(2 * caa + cAa, 2 * cAA + cAa, 2 * uaa + uAa, 2 * uAA + uAa) },
    { model: "Dominant (Aa+aa vs AA)", ...or2x2(cAa + caa, cAA, uAa + uaa, uAA) },
    { model: "Recessive (aa vs AA+Aa)", ...or2x2(caa, cAA + cAa, uaa, uAA + uAa) },
    { model: "Heterozygous (Aa vs AA)", ...or2x2(cAa, cAA, uAa, uAA) },
  ];
  return { cases, controls, combined, models };
}

// --------------------------------------------------------------------------- 6. qPCR ΔΔCt Fold-Change

export interface QpcrResult {
  ctrlMeanDct: number;
  trtMeanDct: number;
  ddCt: number;
  foldChange: number;
  fcLow: number;
  fcHigh: number;
  pValue: number;
}

export function computeQpcrDdCt(ctrlTarget: number[], ctrlRef: number[], trtTarget: number[], trtRef: number[]): QpcrResult {
  const nC = Math.min(ctrlTarget.length, ctrlRef.length);
  const nT = Math.min(trtTarget.length, trtRef.length);
  const dC = Array.from({ length: nC }, (_, i) => ctrlTarget[i] - ctrlRef[i]);
  const dT = Array.from({ length: nT }, (_, i) => trtTarget[i] - trtRef[i]);
  const mean = (arr: number[]) => (arr.length ? arr.reduce((s, x) => s + x, 0) / arr.length : 0);
  const variance = (arr: number[], m: number) => (arr.length > 1 ? arr.reduce((s, x) => s + (x - m) ** 2, 0) / (arr.length - 1) : 0);
  const mC = mean(dC);
  const mT = mean(dT);
  const vC = variance(dC, mC);
  const vT = variance(dT, mT);
  const ddCt = mT - mC;
  const se = Math.sqrt((nC > 0 ? vC / nC : 0) + (nT > 0 ? vT / nT : 0));
  const foldChange = Math.pow(2, -ddCt);
  const fcLow = Math.pow(2, -(ddCt + 1.959964 * se));
  const fcHigh = Math.pow(2, -(ddCt - 1.959964 * se));
  const pValue = se > 0 ? pFromZ(ddCt / se) : 1;
  return { ctrlMeanDct: mC, trtMeanDct: mT, ddCt, foldChange, fcLow, fcHigh, pValue };
}

// --------------------------------------------------------------------------- 7. Benjamini-Hochberg FDR & Holm-Bonferroni

export interface AdjustedP {
  index: number;
  raw: number;
  bh: number;
  holm: number;
  bonferroni: number;
}

export function adjustPValues(pvals: number[]): AdjustedP[] {
  const n = pvals.length;
  if (!n) return [];
  const indexed = pvals.map((p, i) => ({ i, p: Math.max(0, Math.min(1, p)) })).sort((a, b) => a.p - b.p);
  const bh = new Array<number>(n);
  let minSoFar = 1;
  for (let k = n - 1; k >= 0; k--) {
    minSoFar = Math.min(minSoFar, (indexed[k].p * n) / (k + 1));
    bh[k] = Math.min(1, minSoFar);
  }
  const holm = new Array<number>(n);
  let maxSoFar = 0;
  for (let k = 0; k < n; k++) {
    maxSoFar = Math.max(maxSoFar, indexed[k].p * (n - k));
    holm[k] = Math.min(1, maxSoFar);
  }
  const out = new Array<AdjustedP>(n);
  for (let k = 0; k < n; k++) {
    const idx = indexed[k].i;
    out[idx] = {
      index: idx,
      raw: indexed[k].p,
      bh: bh[k],
      holm: holm[k],
      bonferroni: Math.min(1, indexed[k].p * n),
    };
  }
  return out;
}

// --------------------------------------------------------------------------- 8. 4-Parameter Logistic Dose-Response (IC50 / EC50)

export interface DoseResponseResult {
  bottom: number;
  top: number;
  ic50: number;
  hillSlope: number;
  r2: number;
  predict: (conc: number) => number;
}

export function fitDoseResponse4PL(points: { conc: number; resp: number }[]): DoseResponseResult {
  const valid = points.filter((p) => Number.isFinite(p.conc) && p.conc > 0 && Number.isFinite(p.resp));
  if (valid.length < 3) {
    return { bottom: 0, top: 100, ic50: 1, hillSlope: 1, r2: 0, predict: () => 50 };
  }
  const ys = valid.map((p) => p.resp);
  const xs = valid.map((p) => p.conc);
  const bottom = Math.min(...ys);
  const top = Math.max(...ys);
  const logMin = Math.log10(Math.min(...xs));
  const logMax = Math.log10(Math.max(...xs));
  const increasing = valid[valid.length - 1].resp > valid[0].resp;

  const evalFn = (c: number, ic50: number, hill: number) => {
    const ratio = Math.pow(Math.max(c, 1e-12) / Math.max(ic50, 1e-12), hill);
    return increasing ? bottom + (top - bottom) / (1 + 1 / ratio) : bottom + (top - bottom) / (1 + ratio);
  };

  let bestLogIc = (logMin + logMax) / 2;
  let bestHill = 1.0;
  let bestSse = Infinity;
  // Coarse-to-fine 2D grid search (fast, deterministic, never diverges on noisy assay curves)
  for (let step = 0; step < 3; step++) {
    const icSpan = step === 0 ? (logMax - logMin) / 2 : (logMax - logMin) / Math.pow(6, step);
    const hSpan = step === 0 ? 2.5 : 2.5 / Math.pow(4, step);
    const icCenter = bestLogIc;
    const hCenter = bestHill;
    for (let i = -12; i <= 12; i++) {
      const logIc = icCenter + (i / 12) * icSpan;
      const ic50 = Math.pow(10, logIc);
      for (let j = -10; j <= 10; j++) {
        const hill = Math.max(0.2, hCenter + (j / 10) * hSpan);
        let sse = 0;
        for (const p of valid) {
          const err = p.resp - evalFn(p.conc, ic50, hill);
          sse += err * err;
        }
        if (sse < bestSse) {
          bestSse = sse;
          bestLogIc = logIc;
          bestHill = hill;
        }
      }
    }
  }

  const ic50 = Math.pow(10, bestLogIc);
  const meanY = ys.reduce((s, v) => s + v, 0) / ys.length;
  const sst = ys.reduce((s, v) => s + (v - meanY) ** 2, 0);
  const r2 = sst > 0 ? Math.max(0, 1 - bestSse / sst) : 1;
  return { bottom, top, ic50, hillSlope: bestHill, r2, predict: (c: number) => evalFn(c, ic50, bestHill) };
}
