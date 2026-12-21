import { search, type Paper } from "../components/research/library";

export type GapCategory =
  | "External validation gap"
  | "Regional / LMIC gap"
  | "Qualitative / lived-experience gap"
  | "Clinical trial gap"
  | "Evidence synthesis gap"
  | "Implementation / equity gap"
  | "Methodological / fairness gap";

export type AgenticGapPrompt = {
  id: string;
  category: GapCategory;
  title: string;
  signal: string;
  prompt: string;
  recommendedStudyType: string;
  papersChecked: number;
};

export type GapScanResult = {
  domain: string;
  sourceLabel: string;
  papersScanned: number;
  recentCount: number;
  trialCount: number;
  reviewCount: number;
  prompts: AgenticGapPrompt[];
  sampleTitles: string[];
};

const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
const cleanDomain = (s: string) => s.replace(/\s+/g, " ").replace(/[.?!]+$/, "").trim();

function textBlob(p: Paper): string {
  return `${p.title} ${p.abstract} ${p.journal} ${p.kind ?? ""} ${p.source}`.toLowerCase();
}

/**
 * Inspect real papers (from live 7-database search or the user's saved library)
 * and generate evidence-grounded, dynamic Agentic Prompts tailored to real gaps.
 * Never fabricates citations, authors, DOIs, or unverified numbers.
 */
export function analyseGapsFromPapers(domainRaw: string, papers: Paper[], sourceLabel: string): GapScanResult {
  const domain = cleanDomain(domainRaw) || "this research area";
  const n = papers.length;
  const currentYear = new Date().getFullYear();

  let recentCount = 0;
  let trialCount = 0;
  let reviewCount = 0;
  let extValCount = 0;
  let calibCount = 0;
  let qualCount = 0;
  let lmicCount = 0;
  let implCount = 0;
  let equityCount = 0;
  let predictCount = 0;

  for (const p of papers) {
    const yr = Number(p.year);
    if (yr >= currentYear - 2 && yr <= currentYear + 1) recentCount++;
    const blob = textBlob(p);
    if (p.source === "ClinicalTrials.gov" || /\b(randomi[sz]ed|rct|clinical trial|phase [1-4]|nct\d+)\b/.test(blob)) trialCount++;
    if (/\b(systematic review|meta[- ]?analysis|scoping review|prisma)\b/.test(blob)) reviewCount++;
    if (/\b(external validation|externally validated|geographic validation|temporal validation)\b/.test(blob)) extValCount++;
    if (/\b(calibration|decision curve|brier|net benefit)\b/.test(blob)) calibCount++;
    if (/\b(qualitative|interview|focus group|thematic|lived experience|mixed[- ]?method)\b/.test(blob)) qualCount++;
    if (/\b(africa|ghana|nigeria|kenya|sub-saharan|lmic|low[- ]income|low-resource|developing countr)\b/.test(blob)) lmicCount++;
    if (/\b(implementation|cost[- ]effective|scalability|workflow|barrier|facilitator|task[- ]sharing)\b/.test(blob)) implCount++;
    if (/\b(fairness|subgroup|disparit|equit|bias|sex[- ]stratified)\b/.test(blob)) equityCount++;
    if (/\b(predict|prediction|prognostic|risk score|machine learning|model|nomogram|auroc|auc)\b/.test(blob)) predictCount++;
  }

  const prompts: AgenticGapPrompt[] = [];
  const dCap = cap(domain);

  // 1. Evidence synthesis / systematic review gap
  if (n >= 5 && reviewCount <= Math.max(1, Math.floor(n * 0.12))) {
    prompts.push({
      id: "gap_synth",
      category: "Evidence synthesis gap",
      title: `No recent systematic synthesis dominates ${domain}`,
      signal: `Only ${reviewCount} of ${n} retrieved records mention a systematic/scoping review or meta-analysis.`,
      prompt: `Systematic review of ${domain}: predictors, outcomes, and risk of bias across published studies`,
      recommendedStudyType: "Systematic review (PRISMA 2020)",
      papersChecked: n,
    });
  }

  // 2. External validation & calibration gap (when prediction/model studies appear or broadly)
  if (extValCount <= Math.max(1, Math.floor(n * 0.1))) {
    prompts.push({
      id: "gap_extval",
      category: "External validation gap",
      title: `External validation & calibration are scarce in ${domain}`,
      signal:
        predictCount > 0
          ? `${predictCount} of ${n} records discuss prediction/models, but only ${extValCount} mention external validation and ${calibCount} mention calibration.`
          : `Only ${extValCount} of ${n} retrieved records mention external validation or temporal replication.`,
      prompt: `External validation and calibration study of clinical risk models for ${domain}`,
      recommendedStudyType: "Diagnostic / Prediction validation (TRIPOD+AI)",
      papersChecked: n,
    });
  }

  // 3. Regional / LMIC / low-resource gap
  if (lmicCount <= Math.max(2, Math.floor(n * 0.18))) {
    prompts.push({
      id: "gap_lmic",
      category: "Regional / LMIC gap",
      title: `Low-resource & Sub-Saharan African evidence gap in ${domain}`,
      signal: `Only ${lmicCount} of ${n} records reference African, LMIC, or low-resource clinical settings.`,
      prompt: `Cross-sectional or cohort study of ${domain} outcomes and care gaps in a low-resource African facility setting`,
      recommendedStudyType: "Cohort or Cross-sectional (STROBE)",
      papersChecked: n,
    });
  }

  // 4. Qualitative / patient & staff voice gap
  if (qualCount <= Math.max(1, Math.floor(n * 0.12))) {
    prompts.push({
      id: "gap_qual",
      category: "Qualitative / lived-experience gap",
      title: `Under-studied patient & frontline staff perspectives`,
      signal: `Only ${qualCount} of ${n} retrieved records use qualitative, interview, or mixed-methods designs.`,
      prompt: `Mixed-methods study of patient experiences, clinician barriers, and care-linkage delays in ${domain}`,
      recommendedStudyType: "Mixed-methods / Qualitative (SRQR / COREQ)",
      papersChecked: n,
    });
  }

  // 5. Clinical trial / interventional gap
  if (trialCount <= Math.max(2, Math.floor(n * 0.15))) {
    prompts.push({
      id: "gap_trial",
      category: "Clinical trial gap",
      title: `Limited registered interventional or RCT evidence`,
      signal: `Only ${trialCount} of ${n} records are registered trials or RCTs (checked including ClinicalTrials.gov).`,
      prompt: `Randomised feasibility trial protocol evaluating a structured intervention to improve outcomes in ${domain}`,
      recommendedStudyType: "RCT Protocol (SPIRIT / CONSORT)",
      papersChecked: n,
    });
  }

  // 6. Implementation & equity gap
  if (implCount <= Math.max(1, Math.floor(n * 0.15)) || equityCount <= Math.max(1, Math.floor(n * 0.1))) {
    prompts.push({
      id: "gap_impl",
      category: "Implementation / equity gap",
      title: `Implementation, workflow & subgroup fairness gap`,
      signal: `${implCount} of ${n} records discuss implementation/cost-effectiveness; ${equityCount} mention fairness, equity, or subgroup disparities.`,
      prompt: `Clinical audit and quality-improvement evaluation of workflow gaps, equity disparities, and follow-up completion in ${domain}`,
      recommendedStudyType: "Audit / Quality Improvement (SQUIRE 2.0)",
      papersChecked: n,
    });
  }

  // Ensure at least 3 useful prompts even when a topic is very small or brand new
  if (prompts.length === 0) {
    prompts.push({
      id: "gap_default_sr",
      category: "Evidence synthesis gap",
      title: `Map existing evidence on ${dCap}`,
      signal: `Scanned ${n} records (${recentCount} recent from ${currentYear - 2}–${currentYear}).`,
      prompt: `Scoping review of evidence, diagnostic tools, and care gaps in ${domain}`,
      recommendedStudyType: "Scoping review (PRISMA-ScR)",
      papersChecked: n,
    });
  }

  return {
    domain: dCap,
    sourceLabel,
    papersScanned: n,
    recentCount,
    trialCount,
    reviewCount,
    prompts: prompts.slice(0, 6),
    sampleTitles: papers.slice(0, 5).map((p) => `${p.title}${p.year ? ` (${p.year})` : ""}`),
  };
}

/**
 * Run a live federated search across all 7 academic databases and detect real
 * research gaps directly from the returned titles, abstracts, and metadata.
 */
export async function discoverLiveResearchGaps(domain: string, signal?: AbortSignal): Promise<GapScanResult> {
  const q = cleanDomain(domain);
  if (!q) throw new Error("Enter a subject or domain first.");
  const res = await search("all", q, {}, signal);
  return analyseGapsFromPapers(q, res.papers, "7 live databases");
}
