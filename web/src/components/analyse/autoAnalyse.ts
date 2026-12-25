import { ask, loadPrefs, PROXY } from "../../ai/client";
import { compareGroups } from "../../engine/analyse";
import { family } from "../../format";
import type { Comparison, DatasetProfile } from "../../types";
import { fmtP, tableRows } from "./CompareGroups";
import { runAutoClinicalMl, type AutoMlOutput } from "./autoMl";

const PII_OR_ADMIN_RE =
  /^(?:no\.?|id|mrn|index|row)$|\b(first[\s_-]?name|last[\s_-]?name|full[\s_-]?name|patient[\s_-]?name|surname|phone|mobile|tel|telephone|contact|email|e-mail|address|street|house|folder|hospital[\s_-]?id|patient[\s_-]?id|national[\s_-]?id|ssn|nhis[\s_-]?no|entered[\s_-]?by|reviewed[\s_-]?by|created[\s_-]?by|updated[\s_-]?by|recorded[\s_-]?by|remarks?|notes?|comments?)\b/i;

const OUTCOME_PRIORITY_RE =
  /\b(result|phenotype|hemotype|genotype|outcome|diagnosis|positive|case|event|death|mortality|survival|arm|treatment|intervention|stage|class|target|status|confirmatory)\b/i;

/** Returns true if a column looks like PII, a direct identifier, or an administrative audit column. */
export function isPiiOrAdminCol(name: string): boolean {
  return PII_OR_ADMIN_RE.test(name.trim());
}

export interface AnalysisModeProfile {
  key: "prediction" | "diagnostic" | "rct" | "observational" | "bioinformatics" | "systematic" | "qualitative" | "case" | "protocol";
  badge: string;
  shortTag: string;
  guideline: string;
  description: string;
  runMlCv: boolean;
}

/** Universally detect the active project's research design & statistical workflow from studyType + title/topic. */
export function detectAnalysisProfile(studyType = "", topic = ""): AnalysisModeProfile {
  const st = studyType.toLowerCase().trim();
  const hay = `${st} ${topic.toLowerCase()}`;
  if (st === "prediction" || st === "tripod" || /\b(clinical\s*ai|artificial\s*intelligence|machine\s*learning|\bml\b|deep\s*learning|predict(?:ion|ive|ing|or)?|risk\s*(?:model|score)|classif(?:ier|ication)|tripod|random\s*forest|xgboost|neural\s*network)\b/i.test(hay)) {
    return {
      key: "prediction",
      badge: "Clinical AI/ML Mode (TRIPOD+AI)",
      shortTag: "Clinical AI/ML",
      guideline: "TRIPOD+AI",
      description: "Auto-selects target & de-identified predictors, runs compact Table 1 + leak-free 5-fold CV ML models (AUROC 95% CI, Brier, Sens/Spec, DCA), and saves Tables 1–2 & Figures 1–2.",
      runMlCv: true,
    };
  }
  if (st === "diagnostic" || st === "stard" || /\b(diagnostic\s*accuracy|sensitivity|specificity|screening\s*test|point[- ]of[- ]care|stard|biomarker\s*validation)\b/i.test(hay)) {
    return {
      key: "diagnostic",
      badge: "Diagnostic Accuracy Mode (STARD 2015)",
      shortTag: "Diagnostic",
      guideline: "STARD 2015",
      description: "Auto-selects index/reference groups & de-identified variables, computes compact Table 1 + cross-validated Sensitivity/Specificity/PPV/NPV/AUROC (Table 2) & Figures 1–2.",
      runMlCv: true,
    };
  }
  if (st === "rct" || st === "consort" || /\b(randomi[sz]ed|clinical\s*trial|\brct\b|placebo|double[- ]blind|consort|intervention\s*arm|non[- ]inferiority)\b/i.test(hay)) {
    return {
      key: "rct",
      badge: "Clinical Trial Mode (CONSORT 2010)",
      shortTag: "Clinical Trial",
      guideline: "CONSORT 2010",
      description: "Auto-selects treatment arm & de-identified baseline covariates, runs CONSORT baseline balance & Holm-adjusted arm comparisons (Table 1) + Figure 1.",
      runMlCv: false,
    };
  }
  if (st === "bioinformatics" || st === "lab" || st === "arrive" || /\b(genomic|transcriptom|proteom|bioinformatic|qpcr|rna[- ]?seq|gwas|snp|variant|molecular|assay|ic50|dose[- ]response|arrive|miqe)\b/i.test(hay)) {
    return {
      key: "bioinformatics",
      badge: "Molecular & Bioinformatics Mode (ARRIVE/MIQE)",
      shortTag: "Bioinformatics",
      guideline: "ARRIVE / MIQE",
      description: "Auto-selects experimental/molecular groups, runs multiple-testing (Holm) adjusted comparisons (Table 1) + Figure 1 on-device.",
      runMlCv: false,
    };
  }
  if (st === "systematic" || st === "prisma" || /\b(systematic\s*review|meta[- ]?analysis|scoping\s*review|prisma)\b/i.test(hay)) {
    return {
      key: "systematic",
      badge: "Evidence Synthesis Mode (PRISMA 2020)",
      shortTag: "Evidence Synthesis",
      guideline: "PRISMA 2020",
      description: "Summarizes extracted study-level dataset into compact Table 1 & Figure 1 (use Research → Paper Auto-Synthesize for PRISMA 2020 flow & GRADE).",
      runMlCv: false,
    };
  }
  if (st === "qualitative" || st === "coreq" || /\b(qualitative|interview|focus\s*group|thematic|phenomenolog|coreq|srqr)\b/i.test(hay)) {
    return {
      key: "qualitative",
      badge: "Qualitative Study Mode (COREQ/SRQR)",
      shortTag: "Qualitative",
      guideline: "COREQ / SRQR",
      description: "Summarizes participant demographics & coding counts into compact Table 1 & Figure 1 with zero PII.",
      runMlCv: false,
    };
  }
  if (st === "case" || st === "care" || /\b(case\s*report|case\s*series|care\s*guideline)\b/i.test(hay)) {
    return {
      key: "case",
      badge: "Case Report / Series Mode (CARE)",
      shortTag: "Case Series",
      guideline: "CARE",
      description: "Summarizes de-identified clinical characteristics & outcomes into compact Table 1 & Figure 1.",
      runMlCv: false,
    };
  }
  if (st === "protocol" || st === "spirit" || /\b(protocol|spirit\s*2013|pilot\s*protocol)\b/i.test(hay)) {
    return {
      key: "protocol",
      badge: "Study Protocol Mode (SPIRIT)",
      shortTag: "Protocol",
      guideline: "SPIRIT",
      description: "Computes pilot/feasibility baseline summaries (Table 1) & Figure 1 directly from uploaded pilot data.",
      runMlCv: false,
    };
  }
  return {
    key: "observational",
    badge: "Observational & Epi Mode (STROBE)",
    shortTag: "Cohort / Epi",
    guideline: "STROBE",
    description: "Auto-selects primary outcome/exposure & de-identified covariates, computes compact Table 1 with Holm-adjusted p-values + Figure 1 for STROBE reporting.",
    runMlCv: false,
  };
}

export interface AutoPlanSelection {
  groupCol: string;
  numbers: string[];
  labels: string[];
  skippedPii: string[];
  rationale: string;
}

/** Deterministically pick the best clinical grouping/outcome column and de-identified baseline variables. */
export function pickAutoAnalysisColumns(p: DatasetProfile, topic = ""): AutoPlanSelection {
  const beh = p.discovery?.behaviour ?? [];
  const skippedPii: string[] = [];
  const allUsable = p.columns
    .map((c) => ({ c, f: family(beh[c.index]), grouping: Boolean(beh[c.index]?.grouping) }))
    .filter(({ c, f }) => {
      if (isPiiOrAdminCol(c.name)) {
        skippedPii.push(c.name);
        return false;
      }
      return f === "numbers" || f === "groups";
    });

  const groupCandidates = allUsable.filter(({ c, grouping }) => grouping && c.distinct >= 2 && c.distinct <= 12);
  const topicWords = new Set(topic.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w.length >= 4));

  const scoreGroup = (name: string, distinct: number, missing: number): number => {
    let sc = 0;
    const low = name.toLowerCase();
    if (OUTCOME_PRIORITY_RE.test(low)) sc += 25;
    if (/result|phenotype|hemotype|outcome|diagnosis|arm|target/i.test(low)) sc += 20;
    if (/sex|gender|nhis|insurance|cadre/i.test(low)) sc -= 4; // prefer clinical outcome over simple demographic split
    for (const w of topicWords) if (low.includes(w)) sc += 8;
    if (distinct >= 2 && distinct <= 8) sc += 6;
    sc -= (missing / Math.max(1, p.rows)) * 15;
    return sc;
  };

  const rankedGroups = [...groupCandidates].sort(
    (a, b) => scoreGroup(b.c.name, b.c.distinct, b.c.missing) - scoreGroup(a.c.name, a.c.distinct, a.c.missing),
  );
  const groupCol = rankedGroups[0]?.c.name ?? "";

  const vars = allUsable
    .filter(({ c, f }) => {
      if (c.name === groupCol) return false;
      // Skip constant columns and high-cardinality free-text/location columns (>10 levels) that bloat Table 1.
      if (f === "groups" && (c.distinct < 2 || c.distinct > 10)) return false;
      return true;
    })
    .sort((a, b) => {
      // Prefer continuous variables & compact categorical variables (2–6 levels) with minimal missingness.
      const score = (x: typeof a) => (x.f === "numbers" ? 10 : Math.max(0, 8 - x.c.distinct)) - (x.c.missing / Math.max(1, p.rows)) * 10;
      return score(b) - score(a);
    })
    .slice(0, 8);
  const numbers = vars.filter((v) => v.f === "numbers").map((v) => v.c.name);
  const labels = vars.filter((v) => v.f === "groups").map((v) => v.c.name);

  return {
    groupCol,
    numbers,
    labels,
    skippedPii,
    rationale: groupCol
      ? `Selected "${groupCol}" as the primary clinical outcome/grouping variable with ${numbers.length + labels.length} de-identified baseline characteristics (excluded ${skippedPii.length} PII/admin column${skippedPii.length === 1 ? "" : "s"}).`
      : "No categorical grouping column with 2–12 groups was found in this sheet.",
  };
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Render a crisp, publication-ready horizontal bar chart SVG of real group counts & percentages. */
export function buildOutcomeBarSvgDataUrl(groupCol: string, groups: { name: string; n: number }[]): string {
  const total = groups.reduce((s, g) => s + g.n, 0) || 1;
  const sorted = [...groups].sort((a, b) => b.n - a.n).slice(0, 10);
  const maxN = Math.max(1, ...sorted.map((g) => g.n));
  const rowH = 34;
  const h = 92 + sorted.length * rowH;
  const palette = ["#1d4ed8", "#0284c7", "#0d9488", "#059669", "#d97706", "#dc2626", "#7c3aed", "#475569"];

  const bars = sorted
    .map((g, i) => {
      const y = 58 + i * rowH;
      const pct = ((g.n / total) * 100).toFixed(1);
      const barW = Math.max(4, Math.round((g.n / maxN) * 370));
      const color = palette[i % palette.length];
      return `<text x="198" y="${y + 16}" text-anchor="end" font-size="12" font-weight="600" fill="#1e293b">${esc(g.name.slice(0, 26))}</text>
  <rect x="210" y="${y + 2}" width="${barW}" height="20" rx="4" fill="${color}"/>
  <text x="${218 + barW}" y="${y + 16}" font-size="11.5" font-weight="700" fill="#0f172a">n = ${g.n.toLocaleString("en-US")} (${pct}%)</text>`;
    })
    .join("\n  ");

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 740 ${h}" width="740" height="${h}" font-family="Inter, Arial, sans-serif">
  <rect width="740" height="${h}" fill="#ffffff"/>
  <text x="370" y="26" text-anchor="middle" font-size="14.5" font-weight="700" fill="#0f172a">Distribution of ${esc(groupCol)} (N = ${total.toLocaleString("en-US")})</text>
  <text x="370" y="43" text-anchor="middle" font-size="10.5" fill="#64748b">Computed directly on-device from cleaned dataset in NDUVEX (zero fabrication)</text>
  ${bars}
</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export interface AutoAnalyseOutput {
  selection: AutoPlanSelection;
  comparison: Comparison;
  tableHeader: string[];
  tableRows: string[][];
  tableCaption: string;
  figureSvgDataUrl: string;
  figureCaption: string;
  statsSummaryText: string;
  ml: AutoMlOutput | null;
}

/**
 * Autonomous on-device statistical analysis agent:
 * Selects the best clinical outcome & de-identified variables (optionally refined by NDUVEX AI),
 * runs the Rust WASM compareGroups engine, and builds verified Table 1, Figure 1 SVG, and Key Stats.
 */
export async function runAutoAnalyse(
  p: DatasetProfile,
  file: File,
  opts: { topic?: string; studyType?: string; onProgress?: (msg: string) => void } = {},
): Promise<AutoAnalyseOutput> {
  opts.onProgress?.("Inspecting columns & excluding PII/admin fields…");
  let selection = pickAutoAnalysisColumns(p, opts.topic ?? "");
  if (!selection.groupCol) {
    throw new Error(selection.rationale);
  }

  // Optional AI refinement of grouping column choice when PROXY is enabled (strictly constrained to real non-PII columns)
  const beh = p.discovery?.behaviour ?? [];
  const validGroups = p.columns
    .filter((c) => !isPiiOrAdminCol(c.name) && beh[c.index]?.grouping && c.distinct >= 2 && c.distinct <= 12)
    .map((c) => c.name);
  if (PROXY && validGroups.length > 1 && opts.topic?.trim()) {
    try {
      opts.onProgress?.("Selecting optimal clinical grouping variable with NDUVEX AI…");
      const reply = (await ask({
        system:
          "Pick the single best clinical outcome or primary grouping column for Table 1 from the exact list provided. Reply with ONLY the exact column name.",
        user: `Study topic: ${opts.topic}\nStudy type: ${opts.studyType ?? "clinical study"}\nCandidate columns:\n${validGroups.join("\n")}`,
        prefs: loadPrefs(),
        signal: new AbortController().signal,
        onText: () => {},
      })).trim();
      const matched = validGroups.find((g) => g.toLowerCase() === reply.replace(/^["'`]+|["'`]+$/g, "").toLowerCase());
      if (matched && matched !== selection.groupCol) {
        const allClean = [...selection.numbers, ...selection.labels, selection.groupCol].filter((n) => n !== matched);
        const numSet = new Set(p.columns.filter((c) => family(beh[c.index]) === "numbers").map((c) => c.name));
        selection = {
          ...selection,
          groupCol: matched,
          numbers: allClean.filter((n) => numSet.has(n)),
          labels: allClean.filter((n) => !numSet.has(n)),
          rationale: `NDUVEX AI selected "${matched}" as the primary clinical grouping variable with ${allClean.length} de-identified baseline characteristics (excluded ${selection.skippedPii.length} PII/admin column${selection.skippedPii.length === 1 ? "" : "s"}).`,
        };
      }
    } catch { /* keep deterministic clinical selection */ }
  }

  opts.onProgress?.(`Running on-device statistical tests grouped by "${selection.groupCol}"…`);
  const comparison = await compareGroups<Comparison>(file, {
    group: selection.groupCol,
    numbers: selection.numbers,
    labels: selection.labels,
    missing_tokens: p.markers?.learned.map((m) => m.token) ?? [],
  });

  const dec = (col: string) => {
    const c = p.columns.find((x) => x.name === col);
    const res = c ? beh[c.index]?.resolution : null;
    if (!res || !(res > 0) || res >= 1) return 0;
    return Math.min(4, Math.max(0, Math.ceil(-Math.log10(res) - 1e-9)));
  };

  const flatRows = tableRows(comparison, dec);
  const tableHeader = ["Characteristic", ...comparison.groups.map((g) => `${g.label} (n=${g.n})`), "p-value [Holm]"];
  const formattedRows = flatRows.map((r) => r.cells);
  const totalN = comparison.groups.reduce((s, g) => s + g.n, 0);

  const tableCaption = `Table 1. Baseline characteristics stratified by ${selection.groupCol} (N = ${totalN.toLocaleString("en-US")}).`;
  const figureSvgDataUrl = buildOutcomeBarSvgDataUrl(selection.groupCol, comparison.groups.map((g) => ({ name: g.label, n: g.n })));
  const figureCaption = `Figure 1. Distribution of ${selection.groupCol} across the analysed cohort (N = ${totalN.toLocaleString("en-US")}).`;

  const groupBreakdown = comparison.groups
    .map((g) => `${g.label}: n = ${g.n} (${((g.n / Math.max(1, totalN)) * 100).toFixed(1)}%)`)
    .join("; ");
  const sigFindings = comparison.rows
    .filter((r) => r.test && Number.isFinite(r.test.p))
    .sort((a, b) => (a.test?.p ?? 1) - (b.test?.p ?? 1))
    .slice(0, 6)
    .map((r) => `- ${r.column}: ${r.test!.name}, p = ${fmtP(r.test!.p)}${r.p_holm !== null ? ` (Holm-adjusted p = ${fmtP(r.p_holm)})` : ""}`);

  const modeProfile = detectAnalysisProfile(opts.studyType ?? "", opts.topic ?? "");
  let ml: AutoMlOutput | null = null;
  if (modeProfile.runMlCv) {
    opts.onProgress?.(`Training & 5-fold cross-validating ${modeProfile.shortTag} models for "${selection.groupCol}"…`);
    try {
      ml = await runAutoClinicalMl(
        file,
        selection.groupCol,
        selection.numbers,
        selection.labels,
        p.markers?.learned.map((m) => m.token) ?? [],
      );
    } catch {
      ml = null;
    }
  }

  const statsSummaryText = [
    `Verified On-Device ${modeProfile.guideline} Analysis Summary (${modeProfile.badge}; N = ${totalN.toLocaleString("en-US")} records analysed; ${selection.skippedPii.length} PII/admin columns excluded):`,
    `- Primary outcome / grouping variable: ${selection.groupCol} — ${groupBreakdown}`,
    sigFindings.length ? `Key statistical comparisons across ${selection.groupCol}:\n${sigFindings.join("\n")}` : "",
    ml ? `\n${ml.mlSummaryText}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  opts.onProgress?.("Done");
  return {
    selection,
    comparison,
    tableHeader,
    tableRows: formattedRows,
    tableCaption,
    figureSvgDataUrl,
    figureCaption,
    statsSummaryText,
    ml,
  };
}
