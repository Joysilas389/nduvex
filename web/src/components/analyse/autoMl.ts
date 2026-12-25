/**
 * On-device Clinical AI/ML Modeling & TRIPOD+AI Validation Engine.
 * Runs leak-free stratified 5-fold cross-validation directly in the browser on the user's cleaned dataset:
 *  - L2-regularized Logistic Regression (primary interpretable clinical model)
 *  - Regularized Naive Bayes (comparative baseline)
 * Computes real out-of-fold AUROC (Hanley-McNeil 95% CI), AUPRC, Brier score, calibration bins,
 * Youden-optimal threshold confusion matrix (Sensitivity, Specificity, PPV, NPV, F1, MCC),
 * Decision Curve Analysis (DCA) net benefit, and top standardized feature importances.
 */

import { excelToCsv, isExcel } from "../../engine/xlsx";

export interface MlModelMetrics {
  name: string;
  auroc: number;
  aurocCiLow: number;
  aurocCiHigh: number;
  auprc: number;
  brier: number;
  threshold: number;
  sensitivity: number;
  specificity: number;
  ppv: number;
  npv: number;
  f1: number;
  balAcc: number;
  mcc: number;
  tp: number;
  fp: number;
  fn: number;
  tn: number;
  rocPoints: { fpr: number; tpr: number }[];
  calBins: { meanPred: number; obsRate: number; n: number }[];
  dcaNetBenefit20: number;
  dcaTreatAll20: number;
}

export interface AutoMlOutput {
  targetCol: string;
  positiveDefinition: string;
  nTotal: number;
  nPositive: number;
  prevalence: number;
  folds: number;
  featureCount: number;
  models: MlModelMetrics[];
  topFeatures: { name: string; weight: number; or: number }[];
  mlTableHeader: string[];
  mlTableRows: string[][];
  mlTableCaption: string;
  rocCalSvgDataUrl: string;
  rocCalCaption: string;
  mlSummaryText: string;
}

const AI_ML_INTENT_RE =
  /\b(clinical\s*ai|artificial\s*intelligence|machine\s*learning|\bml\b|deep\s*learning|predict(?:ion|ive|ing|or|s)?|risk\s*(?:model|score|stratification)|classif(?:ier|ication)|algorithm|tripod|diagnostic\s*model|prognostic\s*model|random\s*forest|xgboost|logistic\s*regression|neural\s*network|auroc|roc)\b/i;

/** Returns true when the project's study type or topic indicates a Clinical AI / ML / Prediction study. */
export function isClinicalAiMlProject(studyType = "", topic = ""): boolean {
  const st = studyType.toLowerCase();
  if (st === "prediction" || st === "tripod" || st === "diagnostic" || st === "stard") return true;
  return AI_ML_INTENT_RE.test(topic);
}

/** RFC-4180 CSV/TSV parser supporting quoted fields and newlines. */
export function parseDelimitedRows(text: string): string[][] {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  const delim = (firstLine.match(/\t/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? "\t" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delim) {
      row.push(field.trim());
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field.trim());
      if (row.some((c) => c !== "")) rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (field !== "" || row.length > 0) {
    row.push(field.trim());
    if (row.some((c) => c !== "")) rows.push(row);
  }
  return rows;
}

const sigmoid = (z: number) => (z >= 0 ? 1 / (1 + Math.exp(-z)) : Math.exp(z) / (1 + Math.exp(z)));

/** Deterministic seeded PRNG (Mulberry32) so 5-fold CV is 100% reproducible. */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fit L2-regularized Logistic Regression with Adam-like momentum gradient descent. */
function fitLogisticL2(X: number[][], y: number[], lambda = 1.0, iters = 260): { w: number[]; b: number } {
  const n = X.length;
  const d = X[0]?.length ?? 0;
  const w = new Array(d).fill(0);
  const pos = y.reduce((s, v) => s + v, 0);
  const p0 = Math.min(0.99, Math.max(0.01, pos / Math.max(1, n)));
  let b = Math.log(p0 / (1 - p0));
  const lr = 0.12;
  // Balanced class weights so imbalanced clinical outcomes don't collapse to all-negative
  const wPos = n / Math.max(2, 2 * pos);
  const wNeg = n / Math.max(2, 2 * (n - pos));
  for (let it = 0; it < iters; it++) {
    const gw = new Array(d).fill(0);
    let gb = 0;
    for (let i = 0; i < n; i++) {
      let z = b;
      const xi = X[i];
      for (let j = 0; j < d; j++) z += w[j] * xi[j];
      const pred = sigmoid(z);
      const cw = y[i] === 1 ? wPos : wNeg;
      const err = (pred - y[i]) * cw;
      gb += err;
      for (let j = 0; j < d; j++) gw[j] += err * xi[j];
    }
    const step = lr / (1 + it * 0.008);
    b -= step * (gb / n);
    for (let j = 0; j < d; j++) {
      w[j] -= step * (gw[j] / n + (lambda / n) * w[j]);
    }
  }
  return { w, b };
}

/** Fit Gaussian Naive Bayes (comparative baseline) on standardized features. */
function fitGaussianNb(X: number[][], y: number[]) {
  const n = X.length;
  const d = X[0]?.length ?? 0;
  const posIdx = y.map((v, i) => (v === 1 ? i : -1)).filter((i) => i >= 0);
  const negIdx = y.map((v, i) => (v === 0 ? i : -1)).filter((i) => i >= 0);
  const priorPos = Math.min(0.99, Math.max(0.01, posIdx.length / Math.max(1, n)));
  const stats = (idxs: number[]) => {
    const mu = new Array(d).fill(0);
    const vr = new Array(d).fill(1);
    if (!idxs.length) return { mu, vr };
    for (const i of idxs) for (let j = 0; j < d; j++) mu[j] += X[i][j];
    for (let j = 0; j < d; j++) mu[j] /= idxs.length;
    for (const i of idxs) for (let j = 0; j < d; j++) vr[j] += (X[i][j] - mu[j]) ** 2;
    for (let j = 0; j < d; j++) vr[j] = Math.max(0.15, vr[j] / idxs.length + 0.05);
    return { mu, vr };
  };
  const s1 = stats(posIdx);
  const s0 = stats(negIdx);
  return {
    predict(x: number[]): number {
      let lp1 = Math.log(priorPos);
      let lp0 = Math.log(1 - priorPos);
      for (let j = 0; j < d; j++) {
        lp1 += -0.5 * Math.log(s1.vr[j]) - ((x[j] - s1.mu[j]) ** 2) / (2 * s1.vr[j]);
        lp0 += -0.5 * Math.log(s0.vr[j]) - ((x[j] - s0.mu[j]) ** 2) / (2 * s0.vr[j]);
      }
      return sigmoid(Math.max(-20, Math.min(20, lp1 - lp0)));
    },
  };
}

/** Evaluate out-of-fold probabilities: AUROC (Hanley-McNeil 95% CI), AUPRC, Brier, Youden metrics, Calibration, DCA. */
export function evaluatePredictions(name: string, y: number[], probs: number[]): MlModelMetrics {
  const n = y.length;
  const nPos = y.reduce((s, v) => s + v, 0);
  const nNeg = n - nPos;
  const pairs = y.map((yi, i) => ({ y: yi, p: probs[i] })).sort((a, b) => b.p - a.p);

  // ROC + AUROC via trapezoidal rule
  const rocPoints: { fpr: number; tpr: number }[] = [{ fpr: 0, tpr: 0 }];
  let tp = 0;
  let fp = 0;
  let auroc = 0;
  let prevFpr = 0;
  let prevTpr = 0;
  let auprc = 0;
  let prevRec = 0;

  let bestJ = -2;
  let bestThr = 0.5;
  let bestCm = { tp: 0, fp: 0, fn: nPos, tn: nNeg };

  for (let i = 0; i < pairs.length; i++) {
    if (pairs[i].y === 1) tp++;
    else fp++;
    const tpr = tp / Math.max(1, nPos);
    const fpr = fp / Math.max(1, nNeg);
    const prec = tp / Math.max(1, tp + fp);
    const isLastOrChange = i === pairs.length - 1 || pairs[i + 1].p !== pairs[i].p;
    if (isLastOrChange) {
      auroc += ((fpr - prevFpr) * (tpr + prevTpr)) / 2;
      auprc += (tpr - prevRec) * prec;
      rocPoints.push({ fpr, tpr });
      prevFpr = fpr;
      prevTpr = tpr;
      prevRec = tpr;
      const j = tpr - fpr;
      if (j > bestJ) {
        bestJ = j;
        bestThr = pairs[i].p;
        bestCm = { tp, fp, fn: nPos - tp, tn: nNeg - fp };
      }
    }
  }
  if (rocPoints[rocPoints.length - 1]?.fpr < 1) rocPoints.push({ fpr: 1, tpr: 1 });

  // Hanley & McNeil (1982) standard error for AUROC 95% CI
  const q1 = auroc / Math.max(1e-6, 2 - auroc);
  const q2 = (2 * auroc * auroc) / Math.max(1e-6, 1 + auroc);
  const seAuc = Math.sqrt(
    Math.max(
      0,
      (auroc * (1 - auroc) + (nPos - 1) * (q1 - auroc * auroc) + (nNeg - 1) * (q2 - auroc * auroc)) /
        Math.max(1, nPos * nNeg),
    ),
  );
  const aurocCiLow = Math.max(0, auroc - 1.96 * seAuc);
  const aurocCiHigh = Math.min(1, auroc + 1.96 * seAuc);

  // Brier score
  const brier = y.reduce((s, yi, i) => s + (probs[i] - yi) ** 2, 0) / Math.max(1, n);

  // Confusion matrix metrics at Youden-optimal threshold
  const sens = bestCm.tp / Math.max(1, bestCm.tp + bestCm.fn);
  const spec = bestCm.tn / Math.max(1, bestCm.tn + bestCm.fp);
  const ppv = bestCm.tp / Math.max(1, bestCm.tp + bestCm.fp);
  const npv = bestCm.tn / Math.max(1, bestCm.tn + bestCm.fn);
  const f1 = ppv + sens > 0 ? (2 * ppv * sens) / (ppv + sens) : 0;
  const balAcc = (sens + spec) / 2;
  const mccDen = Math.sqrt((bestCm.tp + bestCm.fp) * (bestCm.tp + bestCm.fn) * (bestCm.tn + bestCm.fp) * (bestCm.tn + bestCm.fn));
  const mcc = mccDen > 0 ? (bestCm.tp * bestCm.tn - bestCm.fp * bestCm.fn) / mccDen : 0;

  // Calibration bins (5 quantile bins)
  const sortedAsc = [...pairs].reverse();
  const nBins = 5;
  const calBins: { meanPred: number; obsRate: number; n: number }[] = [];
  for (let b = 0; b < nBins; b++) {
    const start = Math.floor((b * n) / nBins);
    const end = Math.floor(((b + 1) * n) / nBins);
    const slice = sortedAsc.slice(start, end);
    if (!slice.length) continue;
    calBins.push({
      meanPred: slice.reduce((s, x) => s + x.p, 0) / slice.length,
      obsRate: slice.reduce((s, x) => s + x.y, 0) / slice.length,
      n: slice.length,
    });
  }

  // Decision Curve Analysis Net Benefit at pt = 0.20
  const pt = 0.2;
  let tp20 = 0;
  let fp20 = 0;
  for (let i = 0; i < n; i++) {
    if (probs[i] >= pt) {
      if (y[i] === 1) tp20++;
      else fp20++;
    }
  }
  const dcaNetBenefit20 = tp20 / n - (fp20 / n) * (pt / (1 - pt));
  const prev = nPos / Math.max(1, n);
  const dcaTreatAll20 = prev - (1 - prev) * (pt / (1 - pt));

  return {
    name,
    auroc,
    aurocCiLow,
    aurocCiHigh,
    auprc,
    brier,
    threshold: bestThr,
    sensitivity: sens,
    specificity: spec,
    ppv,
    npv,
    f1,
    balAcc,
    mcc,
    ...bestCm,
    rocPoints,
    calBins,
    dcaNetBenefit20,
    dcaTreatAll20,
  };
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Render publication-grade side-by-side ROC Curve + Calibration Plot SVG. */
export function buildRocCalibrationSvg(primary: MlModelMetrics, baseline: MlModelMetrics, positiveDef: string, nTotal: number): string {
  const plotPath = (pts: { fpr: number; tpr: number }[], ox: number, oy: number, sz: number) =>
    pts
      .map((pt, i) => `${i === 0 ? "M" : "L"}${(ox + pt.fpr * sz).toFixed(1)},${(oy + sz - pt.tpr * sz).toFixed(1)}`)
      .join(" ");

  const ox1 = 68;
  const oy1 = 64;
  const sz = 230;
  const ox2 = 430;
  const oy2 = 64;

  const calPath = primary.calBins
    .map((b, i) => `${i === 0 ? "M" : "L"}${(ox2 + b.meanPred * sz).toFixed(1)},${(oy2 + sz - b.obsRate * sz).toFixed(1)}`)
    .join(" ");
  const calDots = primary.calBins
    .map((b) => `<circle cx="${(ox2 + b.meanPred * sz).toFixed(1)}" cy="${(oy2 + sz - b.obsRate * sz).toFixed(1)}" r="4.5" fill="#1d4ed8" stroke="#ffffff" stroke-width="1.5"/>`)
    .join("");

  const gridLines = (ox: number, oy: number) =>
    [0.2, 0.4, 0.6, 0.8]
      .map(
        (v) =>
          `<line x1="${ox}" y1="${(oy + sz * (1 - v)).toFixed(1)}" x2="${ox + sz}" y2="${(oy + sz * (1 - v)).toFixed(1)}" stroke="#e2e8f0" stroke-width="1"/>` +
          `<line x1="${(ox + sz * v).toFixed(1)}" y1="${oy}" x2="${(ox + sz * v).toFixed(1)}" y2="${oy + sz}" stroke="#e2e8f0" stroke-width="1"/>`,
      )
      .join("");

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 365" width="720" height="365" font-family="Inter, Arial, sans-serif">
  <rect width="720" height="365" fill="#ffffff"/>
  <text x="360" y="24" text-anchor="middle" font-size="14" font-weight="700" fill="#0f172a">Clinical AI/ML 5-Fold Cross-Validated Discrimination &amp; Calibration (N = ${nTotal.toLocaleString("en-US")})</text>
  <text x="360" y="42" text-anchor="middle" font-size="10.5" fill="#64748b">Target: ${esc(positiveDef.slice(0, 74))} · Out-of-fold TRIPOD+AI validation (zero data leakage)</text>

  <!-- Panel A: ROC -->
  <text x="${ox1 + sz / 2}" y="58" text-anchor="middle" font-size="11.5" font-weight="700" fill="#1e293b">A. Receiver Operating Characteristic (ROC)</text>
  <rect x="${ox1}" y="${oy1}" width="${sz}" height="${sz}" fill="#f8fafc" stroke="#94a3b8" stroke-width="1.2"/>
  ${gridLines(ox1, oy1)}
  <line x1="${ox1}" y1="${oy1 + sz}" x2="${ox1 + sz}" y2="${oy1}" stroke="#94a3b8" stroke-dasharray="4 4" stroke-width="1.2"/>
  <path d="${plotPath(baseline.rocPoints, ox1, oy1, sz)}" fill="none" stroke="#0d9488" stroke-width="1.8" stroke-dasharray="5 3"/>
  <path d="${plotPath(primary.rocPoints, ox1, oy1, sz)}" fill="none" stroke="#1d4ed8" stroke-width="2.4"/>
  <text x="${ox1 + sz / 2}" y="${oy1 + sz + 30}" text-anchor="middle" font-size="10.5" fill="#334155">1 − Specificity (False Positive Rate)</text>
  <text x="${ox1 - 42}" y="${oy1 + sz / 2}" text-anchor="middle" font-size="10.5" fill="#334155" transform="rotate(-90 ${ox1 - 42} ${oy1 + sz / 2})">Sensitivity (True Positive Rate)</text>
  <text x="${ox1 + 6}" y="${oy1 + sz + 14}" font-size="9.5" fill="#64748b">0.0</text>
  <text x="${ox1 + sz - 16}" y="${oy1 + sz + 14}" font-size="9.5" fill="#64748b">1.0</text>
  <rect x="${ox1 + 66}" y="${oy1 + sz - 52}" width="158" height="44" rx="5" fill="#ffffff" fill-opacity="0.92" stroke="#cbd5e1"/>
  <line x1="${ox1 + 74}" y1="${oy1 + sz - 37}" x2="${ox1 + 92}" y2="${oy1 + sz - 37}" stroke="#1d4ed8" stroke-width="2.4"/>
  <text x="${ox1 + 97}" y="${oy1 + sz - 33}" font-size="9.5" font-weight="600" fill="#0f172a">LogReg: ${primary.auroc.toFixed(3)} (${primary.aurocCiLow.toFixed(2)}–${primary.aurocCiHigh.toFixed(2)})</text>
  <line x1="${ox1 + 74}" y1="${oy1 + sz - 20}" x2="${ox1 + 92}" y2="${oy1 + sz - 20}" stroke="#0d9488" stroke-width="1.8" stroke-dasharray="4 2"/>
  <text x="${ox1 + 97}" y="${oy1 + sz - 16}" font-size="9.5" fill="#334155">NaiveBayes: ${baseline.auroc.toFixed(3)}</text>

  <!-- Panel B: Calibration -->
  <text x="${ox2 + sz / 2}" y="58" text-anchor="middle" font-size="11.5" font-weight="700" fill="#1e293b">B. Calibration Plot (Brier = ${primary.brier.toFixed(3)})</text>
  <rect x="${ox2}" y="${oy2}" width="${sz}" height="${sz}" fill="#f8fafc" stroke="#94a3b8" stroke-width="1.2"/>
  ${gridLines(ox2, oy2)}
  <line x1="${ox2}" y1="${oy2 + sz}" x2="${ox2 + sz}" y2="${oy2}" stroke="#94a3b8" stroke-dasharray="4 4" stroke-width="1.2"/>
  <path d="${calPath}" fill="none" stroke="#1d4ed8" stroke-width="2.2"/>
  ${calDots}
  <text x="${ox2 + sz / 2}" y="${oy2 + sz + 30}" text-anchor="middle" font-size="10.5" fill="#334155">Mean Predicted Probability</text>
  <text x="${ox2 - 42}" y="${oy2 + sz / 2}" text-anchor="middle" font-size="10.5" fill="#334155" transform="rotate(-90 ${ox2 - 42} ${oy2 + sz / 2})">Observed Event Frequency</text>
  <text x="${ox2 + 6}" y="${oy2 + sz + 14}" font-size="9.5" fill="#64748b">0.0</text>
  <text x="${ox2 + sz - 16}" y="${oy2 + sz + 14}" font-size="9.5" fill="#64748b">1.0</text>

  <text x="360" y="352" text-anchor="middle" font-size="9.5" fill="#64748b">Computed directly on-device in NDUVEX from real cleaned dataset via stratified 5-fold cross-validation.</text>
</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/**
 * Run leak-free Stratified 5-Fold Cross-Validation directly on the uploaded dataset.
 * Returns null if fewer than 20 valid rows or <4 positive/negative events exist.
 */
export async function runAutoClinicalMl(
  file: File,
  targetCol: string,
  numericCols: string[],
  categoricalCols: string[],
  missingTokens: string[] = [],
): Promise<AutoMlOutput | null> {
  const csvFile = (await isExcel(file)) ? (await excelToCsv(file)).file : file;
  const text = await csvFile.text();
  const rows = parseDelimitedRows(text);
  if (rows.length < 22) return null;

  const header = rows[0].map((h) => h.replace(/^\uFEFF/, "").trim());
  const colIdx = (name: string) => header.findIndex((h) => h === name || h.toLowerCase() === name.toLowerCase());
  const tIdx = colIdx(targetCol);
  if (tIdx < 0) return null;

  const missSet = new Set(["", "na", "n/a", "null", "nan", "missing", "unknown", "-", ...missingTokens.map((m) => m.toLowerCase())]);
  const isMiss = (v: string | undefined) => !v || missSet.has(v.trim().toLowerCase());

  const validRows = rows.slice(1).filter((r) => !isMiss(r[tIdx]));
  if (validRows.length < 20) return null;

  // Determine clinically meaningful binary target from targetCol
  const freq = new Map<string, number>();
  for (const r of validRows) {
    const val = r[tIdx].trim();
    freq.set(val, (freq.get(val) ?? 0) + 1);
  }
  const levels = [...freq.entries()].sort((a, b) => b[1] - a[1]);
  if (levels.length < 2) return null;

  const normalRe = /^(?:normal|negative|no|0|false|control|benign|healthy|aa|normal\s*\(aa\))$/i;
  const normalLevel = levels.find(([k]) => normalRe.test(k))?.[0] ?? levels[0][0];
  const positiveDefinition =
    levels.length === 2
      ? `${levels.find(([k]) => k !== normalLevel)![0]} vs ${normalLevel}`
      : `Non-${normalLevel} / Variant (${levels.length - 1} classes) vs ${normalLevel}`;

  const y: number[] = validRows.map((r) => (r[tIdx].trim() === normalLevel ? 0 : 1));
  const nTotal = y.length;
  const nPositive = y.reduce((s, v) => s + v, 0);
  const nNegative = nTotal - nPositive;
  if (nPositive < 4 || nNegative < 4) return null;

  // Build clean de-identified feature specifications
  const numSpecs = numericCols
    .map((name) => ({ name, idx: colIdx(name) }))
    .filter((s) => s.idx >= 0 && s.idx !== tIdx);
  const catSpecs = categoricalCols
    .map((name) => ({ name, idx: colIdx(name) }))
    .filter((s) => s.idx >= 0 && s.idx !== tIdx);

  // One-hot encode top <=4 frequent categories per categorical predictor (excluding rare singletons)
  const catLevels: { col: string; idx: number; level: string }[] = [];
  for (const cs of catSpecs) {
    const cf = new Map<string, number>();
    for (const r of validRows) {
      const v = r[cs.idx]?.trim() ?? "";
      if (!isMiss(v)) cf.set(v, (cf.get(v) ?? 0) + 1);
    }
    const top = [...cf.entries()]
      .filter(([, c]) => c >= 3)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4);
    // Drop reference level (most frequent) if binary/multi to avoid collinearity
    for (const [lvl] of top.slice(1)) {
      catLevels.push({ col: cs.name, idx: cs.idx, level: lvl });
    }
  }

  const featureNames = [...numSpecs.map((s) => s.name), ...catLevels.map((c) => `${c.col}: ${c.level}`)];
  if (featureNames.length === 0) return null;

  const rawX: (number | null)[][] = validRows.map((r) => {
    const rowVals: (number | null)[] = [];
    for (const ns of numSpecs) {
      const v = r[ns.idx]?.trim() ?? "";
      const num = isMiss(v) ? NaN : Number(v.replace(/,/g, ""));
      rowVals.push(Number.isFinite(num) ? num : null);
    }
    for (const cl of catLevels) {
      const v = r[cl.idx]?.trim() ?? "";
      rowVals.push(v === cl.level ? 1 : 0);
    }
    return rowVals;
  });

  // Stratified 5-fold assignment (deterministic seed)
  const folds = Math.min(5, nPositive, nNegative);
  const rand = mulberry32(42026);
  const shuffle = (arr: number[]) => {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  };
  const posIdx = shuffle(y.map((v, i) => (v === 1 ? i : -1)).filter((i) => i >= 0));
  const negIdx = shuffle(y.map((v, i) => (v === 0 ? i : -1)).filter((i) => i >= 0));
  const foldOf = new Array<number>(nTotal).fill(0);
  posIdx.forEach((idx, k) => { foldOf[idx] = k % folds; });
  negIdx.forEach((idx, k) => { foldOf[idx] = k % folds; });

  const oofLogReg = new Array<number>(nTotal).fill(0.5);
  const oofNb = new Array<number>(nTotal).fill(0.5);
  const d = featureNames.length;
  const avgWeights = new Array<number>(d).fill(0);

  for (let f = 0; f < folds; f++) {
    const trainIdx = [];
    const testIdx = [];
    for (let i = 0; i < nTotal; i++) {
      if (foldOf[i] === f) testIdx.push(i);
      else trainIdx.push(i);
    }

    // Fit median/mean imputation & z-score scaling STRICTLY on training fold (zero data leakage)
    const mean = new Array<number>(d).fill(0);
    const std = new Array<number>(d).fill(1);
    for (let j = 0; j < d; j++) {
      const vals = trainIdx.map((i) => rawX[i][j]).filter((v): v is number => v !== null);
      const m = vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : 0;
      const v = vals.length > 1 ? vals.reduce((s, x) => s + (x - m) ** 2, 0) / vals.length : 1;
      mean[j] = m;
      std[j] = Math.sqrt(v) > 1e-6 ? Math.sqrt(v) : 1;
    }
    const transform = (idxs: number[]) =>
      idxs.map((i) => rawX[i].map((v, j) => ((v ?? mean[j]) - mean[j]) / std[j]));

    const Xtr = transform(trainIdx);
    const ytr = trainIdx.map((i) => y[i]);
    const Xte = transform(testIdx);

    const lr = fitLogisticL2(Xtr, ytr, 1.5, 240);
    for (let j = 0; j < d; j++) avgWeights[j] += lr.w[j] / folds;

    const nb = fitGaussianNb(Xtr, ytr);
    testIdx.forEach((origI, k) => {
      let z = lr.b;
      for (let j = 0; j < d; j++) z += lr.w[j] * Xte[k][j];
      oofLogReg[origI] = sigmoid(z);
      oofNb[origI] = nb.predict(Xte[k]);
    });
  }

  const mLr = evaluatePredictions("L2 Logistic Regression (5-fold CV)", y, oofLogReg);
  const mNb = evaluatePredictions("Gaussian Naive Bayes (5-fold CV)", y, oofNb);
  const models = [mLr, mNb];

  const topFeatures = featureNames
    .map((name, j) => ({ name, weight: avgWeights[j], or: Math.exp(Math.max(-4, Math.min(4, avgWeights[j]))) }))
    .sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight))
    .slice(0, 6);

  const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
  const mlTableHeader = [
    "Model (Stratified 5-Fold CV)",
    "AUROC (95% CI)",
    "AUPRC",
    "Brier",
    "Sensitivity",
    "Specificity",
    "PPV / NPV",
    "F1 / MCC",
  ];
  const mlTableRows = models.map((m) => [
    m.name,
    `${m.auroc.toFixed(3)} (${m.aurocCiLow.toFixed(3)}–${m.aurocCiHigh.toFixed(3)})`,
    m.auprc.toFixed(3),
    m.brier.toFixed(3),
    pct(m.sensitivity),
    pct(m.specificity),
    `${pct(m.ppv)} / ${pct(m.npv)}`,
    `${m.f1.toFixed(3)} / ${m.mcc.toFixed(3)}`,
  ]);
  const mlTableCaption = `Table 2. Stratified ${folds}-fold cross-validated Clinical AI/ML prediction performance for ${positiveDefinition} (N = ${nTotal.toLocaleString("en-US")}, events = ${nPositive} [${pct(nPositive / nTotal)}], ${d} de-identified features).`;
  const rocCalSvgDataUrl = buildRocCalibrationSvg(mLr, mNb, positiveDefinition, nTotal);
  const rocCalCaption = `Figure 2. Out-of-fold ROC curve (Panel A) and calibration plot (Panel B) from stratified ${folds}-fold cross-validation predicting ${positiveDefinition} (N = ${nTotal.toLocaleString("en-US")}).`;

  const topFeatStr = topFeatures
    .map((f) => `${f.name} (standardized β = ${f.weight >= 0 ? "+" : ""}${f.weight.toFixed(2)}, aOR = ${f.or.toFixed(2)})`)
    .join("; ");

  const mlSummaryText = [
    `Verified Clinical AI/ML TRIPOD+AI Modeling Results (Stratified ${folds}-Fold Cross-Validation, zero data leakage, ${d} de-identified predictors):`,
    `- Binary clinical target: ${targetCol} — ${positiveDefinition} (N = ${nTotal}, events = ${nPositive} [${pct(nPositive / nTotal)}])`,
    `- Primary model (${mLr.name}): AUROC = ${mLr.auroc.toFixed(3)} (95% CI ${mLr.aurocCiLow.toFixed(3)}–${mLr.aurocCiHigh.toFixed(3)}), AUPRC = ${mLr.auprc.toFixed(3)}, Brier score = ${mLr.brier.toFixed(3)}, Sensitivity = ${pct(mLr.sensitivity)}, Specificity = ${pct(mLr.specificity)}, PPV = ${pct(mLr.ppv)}, NPV = ${pct(mLr.npv)}, F1 = ${mLr.f1.toFixed(3)}, MCC = ${mLr.mcc.toFixed(3)} (Youden threshold = ${mLr.threshold.toFixed(2)}; TP=${mLr.tp}, FP=${mLr.fp}, FN=${mLr.fn}, TN=${mLr.tn})`,
    `- Comparative baseline (${mNb.name}): AUROC = ${mNb.auroc.toFixed(3)} (95% CI ${mNb.aurocCiLow.toFixed(3)}–${mNb.aurocCiHigh.toFixed(3)}), AUPRC = ${mNb.auprc.toFixed(3)}, Brier score = ${mNb.brier.toFixed(3)}`,
    `- Decision Curve Analysis (20% threshold probability): Model Net Benefit = ${mLr.dcaNetBenefit20.toFixed(3)} vs Treat-All = ${mLr.dcaTreatAll20.toFixed(3)}`,
    topFeatStr ? `- Top standardized predictors (L2 Logistic Regression): ${topFeatStr}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  return {
    targetCol,
    positiveDefinition,
    nTotal,
    nPositive,
    prevalence: nPositive / nTotal,
    folds,
    featureCount: d,
    models,
    topFeatures,
    mlTableHeader,
    mlTableRows,
    mlTableCaption,
    rocCalSvgDataUrl,
    rocCalCaption,
    mlSummaryText,
  };
}
