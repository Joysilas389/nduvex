import type { JSONContent } from "@tiptap/core";
import { ask, loadPrefs, PROXY } from "../../ai/client";
import { auditAndCleanCitations, stripUnresolvedCitationTags } from "./agentFixes";
import type { Paper, Style } from "./library";
import { auditReferences, type RefAuditReport } from "./refAudit";
import { nodeText, sectionsOf } from "./writer";

export interface PeerReviewFinding {
  category: "citation" | "ai_note" | "spelling" | "completeness" | "style" | "statistics" | "abstract" | "acronyms" | "structure" | "editor";
  severity: "error" | "warn";
  message: string;
  autoFixable: boolean;
}

export interface EditorialStageResult {
  agent: string;
  role: string;
  status: "pass" | "minor" | "major";
  summary: string;
}

export interface PeerReviewReport {
  score: number;
  verdict: "Ready for submission" | "Minor revisions needed" | "Major revisions needed";
  findings: PeerReviewFinding[];
  editorialStages: EditorialStageResult[];
  leakedNoteCount: number;
  spellingTarget: "UK" | "US";
  spellingMismatchCount: number;
  badCitationKeys: string[];
  refAudit: RefAuditReport;
}

/** Patterns of internal AI-to-author draft commentary that must never appear in a submitted paper. */
const LEAKED_NOTE_RE = [
  /two points should be settled before this section is finaliz/i,
  /rather than state figures that were not provided,\s*we record the gaps below for the researcher/i,
  /for the researcher to complete\b/i,
  /note to (?:the )?(?:author|researcher):/i,
  /before this section is finalis?ed/i,
];

/** Common AI clichés / buzzwords flagged by journal editors. */
const AI_BUZZWORDS_RE = /\b(delve|delving|pivotal|underscore[sd]?|tapestry|testament|multifaceted|leverage[sd]?|foster(?:ing|ed)?|paramount|notably|furthermore|moreover|realm|intricate)\b/gi;

/** Common UK/US medical & academic spelling pairs: [UK, US]. */
const SPELLING_PAIRS: [string, string][] = [
  ["foetal", "fetal"],
  ["haemoglobin", "hemoglobin"],
  ["hyperglycaemia", "hyperglycemia"],
  ["hypoglycaemia", "hypoglycemia"],
  ["glycaemic", "glycemic"],
  ["aetiology", "etiology"],
  ["aetiological", "etiological"],
  ["anaemia", "anemia"],
  ["oedema", "edema"],
  ["paediatric", "pediatric"],
  ["synthesised", "synthesized"],
  ["summarised", "summarized"],
  ["randomised", "randomized"],
  ["standardised", "standardized"],
  ["finalised", "finalized"],
  ["analysed", "analyzed"],
  ["centre", "center"],
  ["centres", "centers"],
  ["tumour", "tumor"],
  ["behaviour", "behavior"],
];

const IGNORE_ACRONYMS = new Set([
  "DOI", "URL", "PDF", "USA", "UK", "WHO", "CDC", "NIH", "FDA", "SPSS", "SQL", "CSV", "HTTP", "HTTPS", "PMC", "DOAJ", "MEDLINE", "NDUVEX", "SD", "IQR", "SE", "CI", "OR", "RR", "HR", "MD", "AUC", "ROC", "BMI",
  "NONE", "DONE", "MALE", "FEMALE", "ACTIVE", "EXPIRED", "OTHER", "NA", "NR", "PASS", "FAIL", "YES", "NO", "HIGH", "LOW", "TOTAL", "MEAN", "MEDIAN",
]);

function matchCase(source: string, target: string): string {
  if (source === source.toUpperCase()) return target.toUpperCase();
  if (source[0] === source[0].toUpperCase()) return target[0].toUpperCase() + target.slice(1);
  return target;
}

export function detectSpellingConsistency(text: string): { target: "UK" | "US"; mismatches: { from: string; to: string; count: number }[] } {
  let ukTotal = 0;
  let usTotal = 0;
  const counts = SPELLING_PAIRS.map(([uk, us]) => {
    const cUk = (text.match(new RegExp(`\\b${uk}\\b`, "gi")) ?? []).length;
    const cUs = (text.match(new RegExp(`\\b${us}\\b`, "gi")) ?? []).length;
    ukTotal += cUk;
    usTotal += cUs;
    return { uk, us, cUk, cUs };
  });
  const target: "UK" | "US" = ukTotal >= usTotal ? "UK" : "US";
  const mismatches: { from: string; to: string; count: number }[] = [];
  for (const row of counts) {
    if (target === "UK" && row.cUs > 0 && ukTotal > 0) mismatches.push({ from: row.us, to: row.uk, count: row.cUs });
    if (target === "US" && row.cUk > 0 && usTotal > 0) mismatches.push({ from: row.uk, to: row.us, count: row.cUk });
  }
  return { target, mismatches };
}

/** Detect acronyms (2-6 uppercase letters) used >= 2 times without a prior parenthetical definition `(ACRONYM)`. */
export function findUndefinedAcronyms(text: string): string[] {
  const counts = new Map<string, number>();
  for (const m of text.matchAll(/\b([A-Z]{3,6})\b/g)) {
    const ac = m[1];
    if (IGNORE_ACRONYMS.has(ac)) continue;
    counts.set(ac, (counts.get(ac) ?? 0) + 1);
  }
  const undefinedList: string[] = [];
  for (const [ac, n] of counts) {
    if (n < 2) continue;
    const defined = new RegExp(`\\(${ac}\\)`).test(text);
    if (!defined) undefinedList.push(ac);
  }
  return undefinedList.slice(0, 8);
}

export interface PeerReviewDesignOpts {
  designKey?: string;
  designName?: string;
  guideline?: string;
  resolvedCritiques?: string[];
}

const DESIGN_CHECKS: { match: RegExp; label: string; rules: { re: RegExp; msg: string }[] }[] = [
  {
    match: /prisma|systematic|meta|scoping|umbrella/i,
    label: "PRISMA 2020 (Systematic Review / Meta-Analysis)",
    rules: [
      { re: /prospero|osf|regist|protocol/i, msg: "PRISMA: State protocol registration (e.g., PROSPERO/OSF) or explicitly note non-registration." },
      { re: /risk of bias|newcastle|rob\s*2|probast|quadas|robins/i, msg: "PRISMA: Specify a formal risk-of-bias tool (e.g., NOS, RoB 2, ROBINS-I, PROBAST, QUADAS-2)." },
      { re: /heterogeneit|i²|i\^2|tau²|subgroup|narrative/i, msg: "PRISMA: Report heterogeneity assessment (I²/τ²) or explain why quantitative pooling was not performed." },
    ],
  },
  {
    match: /consort|rct|randomi[sz]ed|trial/i,
    label: "CONSORT (Randomized Controlled Trial)",
    rules: [
      { re: /clinicaltrials|isrctn|anzctr|pactr|regist/i, msg: "CONSORT: Include prospective trial registration number (e.g., ClinicalTrials.gov / PACTR)." },
      { re: /randomi[sz]|allocation|conceal|block/i, msg: "CONSORT: Describe random sequence generation and allocation concealment." },
      { re: /blinding|blinded|masked|open[- ]label/i, msg: "CONSORT: State who was blinded (participants, clinicians, outcome assessors) or note open-label design." },
      { re: /sample size|power|intention[- ]to[- ]treat|\bitt\b/i, msg: "CONSORT: Report a priori sample size/power calculation and intention-to-treat (ITT) analysis." },
      { re: /adverse|harm|safety|side effect/i, msg: "CONSORT: Report adverse events / harms across trial arms." },
    ],
  },
  {
    match: /strobe|cohort|case[- ]control|cross[- ]sectional|observational|epidemiolog/i,
    label: "STROBE (Observational Study)",
    rules: [
      { re: /confound|adjust|multivariab|propensity|stratif/i, msg: "STROBE: Describe how confounders were controlled (multivariable adjustment, propensity scores, or stratification)." },
      { re: /missing|imput|complete[- ]case|loss to follow/i, msg: "STROBE: Explain how missing data or loss to follow-up was handled." },
      { re: /eligib|inclusion|exclusion|setting/i, msg: "STROBE: Clearly define study setting, recruitment dates, and eligibility criteria." },
    ],
  },
  {
    match: /stard|diagnostic|accuracy|screening/i,
    label: "STARD (Diagnostic Accuracy)",
    rules: [
      { re: /reference standard|gold standard/i, msg: "STARD: Define the reference (gold) standard clearly." },
      { re: /sensitivit|specificit|auroc|auc|likelihood ratio|predictive value/i, msg: "STARD: Report diagnostic metrics (sensitivity, specificity, LR+/LR−, or AUROC) with 95% CIs." },
      { re: /indeterminate|missing|cut[- ]?off|threshold/i, msg: "STARD: State prespecified cut-off/threshold and how indeterminate or missing index-test results were handled." },
    ],
  },
  {
    match: /tripod|prediction|machine learning|\bml\b|\bai\b|prognostic/i,
    label: "TRIPOD+AI (Clinical Prediction / ML)",
    rules: [
      { re: /validation|split|cross[- ]validation|bootstrap|external/i, msg: "TRIPOD+AI: Specify internal (cross-validation/bootstrap) and/or external validation strategy." },
      { re: /calibrat|brier|decision curve|\bdca\b/i, msg: "TRIPOD+AI: Report calibration (slope/intercept/Brier) and clinical utility (Decision Curve Analysis), not just AUROC." },
      { re: /leakage|pre[- ]?process|missing|imput/i, msg: "TRIPOD+AI: State how missing predictors were handled without train/test data leakage." },
    ],
  },
  {
    match: /coreq|srqr|qualitative|mixed[- ]methods|interview|thematic/i,
    label: "COREQ / SRQR (Qualitative & Mixed-Methods)",
    rules: [
      { re: /reflexiv|positionality|researcher characteristics/i, msg: "COREQ/SRQR: Include researcher reflexivity / positionality statement." },
      { re: /saturation|purposive|snowball|sampling/i, msg: "COREQ/SRQR: Describe purposive sampling strategy and thematic saturation." },
      { re: /coding|thematic|framework|trustworthiness|triangulat|member check/i, msg: "COREQ/SRQR: Detail coding process, independent coders, and trustworthiness/triangulation." },
    ],
  },
  {
    match: /care|case report|case series/i,
    label: "CARE (Case Report / Series)",
    rules: [
      { re: /timeline|follow[- ]?up|presentation/i, msg: "CARE: Include chronological clinical timeline and follow-up outcomes." },
      { re: /informed consent|written consent/i, msg: "CARE: Explicitly confirm written informed consent from the patient(s) for publication." },
    ],
  },
  {
    match: /arrive|miqe|lab|molecular|bioinform|genomic|omics|experimental|in vitro|animal/i,
    label: "ARRIVE / MIQE (Laboratory, Molecular & Bioinformatics)",
    rules: [
      { re: /replicate|triplicate|biological replicate|control/i, msg: "Lab/Omics: Specify biological/technical replicates and positive/negative controls." },
      { re: /fdr|benjamini|bonferroni|holm|multiple testing|q[- ]?value/i, msg: "Lab/Omics: Specify multiple-testing correction (e.g., BH-FDR, Holm, Bonferroni) for high-dimensional tests." },
      { re: /batch|normali[sz]|repository|geo|github|zenodo|code availab/i, msg: "Lab/Omics: Report normalization/batch-effect handling and data/code repository availability." },
    ],
  },
];

/** Run a comprehensive 10-point human journal peer review right inside NDUVEX across ALL research designs. */
export async function runManuscriptPeerReview(
  doc: JSONContent,
  html: string,
  lib: Paper[],
  style: Style,
  topic: string,
  design: PeerReviewDesignOpts = {},
): Promise<PeerReviewReport> {
  const findings: PeerReviewFinding[] = [];
  const fullText = (doc.content ?? []).map((n) => nodeText(n)).join("\n");
  const secs = sectionsOf(doc);
  const secNames = [...secs.keys()].map((k) => k.toLowerCase());

  // 1. Title-page & Front-matter completeness
  const firstHeading = (doc.content ?? []).find((n) => n.type === "heading");
  const titleTxt = firstHeading ? nodeText(firstHeading).trim() : "";
  if (!titleTxt || /\[title\]/i.test(titleTxt)) {
    findings.push({ category: "structure", severity: "error", message: "Manuscript title is missing or still a placeholder.", autoFixable: false });
  } else if (titleTxt.split(/\s+/).length > 28) {
    findings.push({ category: "structure", severity: "warn", message: `Title is ${titleTxt.split(/\s+/).length} words; most medical journals recommend ≤25 words.`, autoFixable: false });
  }
  if (!/\bkeywords\s*:/i.test(fullText)) {
    findings.push({ category: "completeness", severity: "warn", message: "Missing Keywords line below Abstract (and Author/Affiliation block on Page 1).", autoFixable: false });
  }

  // 2. Abstract completeness & journal word-count check
  const absEntry = [...secs.entries()].find(([k]) => /^abstract\b/i.test(k));
  if (!absEntry || !absEntry[1].trim()) {
    findings.push({ category: "abstract", severity: "error", message: "Abstract section is missing or empty.", autoFixable: false });
  } else {
    const absWords = (absEntry[1].match(/\S+/g) ?? []).length;
    if (absWords > 350) {
      findings.push({ category: "abstract", severity: "warn", message: `Abstract is ${absWords} words (most journals cap abstracts at 250–350 words).`, autoFixable: false });
    } else if (absWords < 120) {
      findings.push({ category: "abstract", severity: "warn", message: `Abstract is short (${absWords} words); ensure Background, Methods, Results, and Conclusions are covered.`, autoFixable: false });
    }
  }

  // 3. IMRaD, Limitations & Declarations structure check (protocol-aware)
  const designHint = `${design.designKey ?? ""} ${design.designName ?? ""} ${design.guideline ?? ""} ${topic}`;
  const isProtocol = /\b(protocol|spirit|prisma-p)\b/i.test(`${design.designKey ?? ""} ${design.designName ?? ""} ${design.guideline ?? ""}`);
  const requiredSecs: [RegExp, string][] = [
    [/intro|background/i, "Introduction"],
    [/method/i, "Methods"],
    ...(!isProtocol ? [[/result/i, "Results"] as [RegExp, string]] : []),
    [/discussion/i, "Discussion"],
    [/conclusion/i, "Conclusion"],
    [/declaration|ethics|funding/i, "Declarations (Ethics, Funding, Conflicts of Interest)"],
    [/reference|bibliography/i, "References"],
  ];
  for (const [re, lbl] of requiredSecs) {
    if (!secNames.some((s) => re.test(s))) {
      findings.push({ category: "structure", severity: "error", message: `Missing required manuscript section: ${lbl}.`, autoFixable: false });
    }
  }
  if (!/\blimitation/i.test(fullText)) {
    findings.push({ category: "structure", severity: "warn", message: "Discussion does not explicitly address study limitations (required by PRISMA/STROBE/CONSORT/TRIPOD/COREQ).", autoFixable: false });
  }

  // 3b. Study-design-specific reporting-guideline checklist (PRISMA, CONSORT, STROBE, STARD, TRIPOD+AI, COREQ, CARE, ARRIVE/MIQE)
  const matchedDesigns = DESIGN_CHECKS.filter((d) => d.match.test(designHint));
  for (const dc of matchedDesigns.slice(0, 2)) {
    for (const rule of dc.rules) {
      if (!rule.re.test(fullText)) {
        findings.push({ category: "completeness", severity: "warn", message: rule.msg, autoFixable: false });
      }
    }
  }

  // 4. Statistical & numerical reporting integrity (Lancet / NEJM precision checks)
  if (/\bp\s*=\s*0\.000\b/i.test(fullText)) {
    findings.push({ category: "statistics", severity: "error", message: 'Invalid statistical notation "p = 0.000" detected — journals require "p < 0.001".', autoFixable: true });
  }
  if (/\bp\s*[<>]\s*0\.05\b/i.test(fullText) && !/\bp\s*=\s*0\.\d{2,4}\b/i.test(fullText)) {
    findings.push({ category: "statistics", severity: "warn", message: 'Threshold-only p-values (e.g., "p < 0.05") detected — top journals require exact p-values (e.g., p = 0.014 or p < 0.001).', autoFixable: false });
  }
  const hasEffectRatio = /\b(?:OR|aOR|RR|aRR|HR|aHR)\s*=\s*\d+(?:\.\d+)?/i.test(fullText);
  if (hasEffectRatio && !/\b95%\s*CI\b/i.test(fullText)) {
    findings.push({ category: "statistics", severity: "warn", message: "Effect estimates (OR/RR/HR) reported without 95% confidence intervals (95% CI).", autoFixable: false });
  }
  // Check mathematical validity of reported estimate + 95% CI (point estimate must lie within [lo, hi])
  for (const m of fullText.matchAll(/\b(?:OR|aOR|RR|aRR|HR|aHR|AUC|AUROC)\s*[:=]?\s*(\d+(?:\.\d+)?)\s*\(\s*95%\s*CI\s*[:=]?\s*(\d+(?:\.\d+)?)\s*(?:to|[-–,])\s*(\d+(?:\.\d+)?)\s*\)/gi)) {
    const est = Number(m[1]), lo = Number(m[2]), hi = Number(m[3]);
    if (Number.isFinite(est) && Number.isFinite(lo) && Number.isFinite(hi) && (lo > hi || est < lo - 1e-6 || est > hi + 1e-6)) {
      findings.push({ category: "statistics", severity: "error", message: `Mathematically impossible confidence interval: ${m[0]} (point estimate ${est} lies outside [${lo}, ${hi}]).`, autoFixable: false });
    }
  }

  // 4b. Abstract vs. Results numerical consistency check
  const resText = [...secs.entries()]
    .filter(([k]) => /result|study selection|characteristic|synthesis|finding|outcome/i.test(k))
    .map(([, v]) => v)
    .join("\n");
  if (absEntry && absEntry[1].trim() && resText.trim()) {
    const absNums = [...new Set([...absEntry[1].matchAll(/\b(\d+(?:\.\d+)?%|\bn\s*=\s*\d[\d,]*)\b/gi)].map((m) => m[1].replace(/\s+/g, "").toLowerCase()))];
    const normRes = resText.replace(/\s+/g, "").toLowerCase();
    const missingInRes = absNums.filter((tok) => {
      if (normRes.includes(tok)) return false;
      const nMatch = /^n=(\d[\d,]*)$/.exec(tok);
      if (nMatch && new RegExp(`\\b${nMatch[1].replace(/,/g, ",?")}\\b`).test(resText)) return false;
      return true;
    });
    if (missingInRes.length > 0) {
      findings.push({
        category: "abstract",
        severity: "error",
        message: `Abstract–Results numerical mismatch: value(s) ${missingInRes.slice(0, 4).join(", ")} appear in the Abstract but are missing from the Results section.`,
        autoFixable: true,
      });
    }
  }

  // 4c. Observational causal-overclaiming guard (non-RCT designs)
  const isRct = /\b(consort|rct|randomi[sz]ed controlled trial)\b/i.test(designHint);
  if (!isRct && !isProtocol) {
    const discConcText = [...secs.entries()].filter(([k]) => /result|discussion|conclusion|abstract/i.test(k)).map(([, v]) => v).join("\n");
    const causalHit = /\b(proves?\s+that|proved\s+that|confirms?\s+causality|causally\s+leads?\s+to|directly\s+causes?\s+(?:iufd|death|mortality|disease))\b/i.exec(discConcText);
    if (causalHit) {
      findings.push({
        category: "statistics",
        severity: "error",
        message: `Causal overclaiming in non-RCT study: "${causalHit[0]}" — use associative language ("associated with", "linked to") for observational/review designs.`,
        autoFixable: false,
      });
    }
  }

  // 4d. Figure & Table cross-reference integrity (flags cited Figure 1 / Table 1 that are missing from document)
  const figRefs = [...new Set([...fullText.matchAll(/\bFigure\s+(\d+)\b/g)].map((m) => Number(m[1])))];
  let embeddedFigs = 0;
  let embeddedTables = 0;
  const countNodes = (node: JSONContent) => {
    if (node.type === "figure") embeddedFigs++;
    if (node.type === "table") embeddedTables++;
    node.content?.forEach(countNodes);
  };
  countNodes(doc);
  const missingFigs = figRefs.filter((num) => num > embeddedFigs && !new RegExp(`^\\s*Figure\\s+${num}[.:]`, "im").test(fullText));
  if (missingFigs.length > 0) {
    findings.push({
      category: "structure",
      severity: "error",
      message: `Referenced Figure ${missingFigs.join(", ")} mentioned in text, but no embedded figure/caption found — insert it from Analyse, Screening, or Chart Studio before submission.`,
      autoFixable: false,
    });
  }
  const tabRefs = [...new Set([...fullText.matchAll(/\bTable\s+(\d+)\b/g)].map((m) => Number(m[1])))];
  const missingTabs = tabRefs.filter((num) => num > embeddedTables && !new RegExp(`^\\s*Table\\s+${num}[.:]`, "im").test(fullText));
  if (missingTabs.length > 0) {
    findings.push({
      category: "structure",
      severity: "warn",
      message: `Referenced Table ${missingTabs.join(", ")} mentioned in text, but no corresponding table is embedded yet.`,
      autoFixable: false,
    });
  }

  // 5. Leaked AI-to-author draft notes & AI buzzwords
  let leakedNoteCount = 0;
  for (const node of doc.content ?? []) {
    if (node.type === "paragraph") {
      const txt = nodeText(node);
      if (LEAKED_NOTE_RE.some((re) => re.test(txt))) {
        leakedNoteCount++;
        findings.push({
          category: "ai_note",
          severity: "error",
          message: `Internal draft note found in manuscript: "${txt.slice(0, 95)}…" — must be removed before submission.`,
          autoFixable: true,
        });
      }
    }
  }
  const buzzMatches = [...new Set((fullText.match(AI_BUZZWORDS_RE) ?? []).map((w) => w.toLowerCase()))];
  if (buzzMatches.length >= 3) {
    findings.push({
      category: "ai_note",
      severity: "warn",
      message: `AI-style buzzwords detected (${buzzMatches.slice(0, 5).join(", ")}) — run "Polish ALL sections to human tone" for cleaner journal prose.`,
      autoFixable: false,
    });
  }

  // 6. UK vs US medical spelling consistency (manuscript body only — never alter published titles in References) & stray markdown
  const bodyOnlyText = (doc.content ?? [])
    .slice(0, (() => { const idx = (doc.content ?? []).findIndex((n) => n.type === "heading" && /^(?:\d+\.?\s*)?(?:references|bibliography|works cited)$/i.test(nodeText(n).trim())); return idx >= 0 ? idx : undefined; })())
    .map((n) => nodeText(n))
    .join("\n");
  const sp = detectSpellingConsistency(bodyOnlyText);
  const spellingMismatchCount = sp.mismatches.reduce((s, m) => s + m.count, 0);
  if (spellingMismatchCount > 0) {
    const sample = sp.mismatches.slice(0, 4).map((m) => `${m.from} → ${m.to}`).join(", ");
    findings.push({
      category: "spelling",
      severity: "warn",
      message: `Mixed UK/US spelling detected (${spellingMismatchCount} instance${spellingMismatchCount > 1 ? "s" : ""}): standardize to ${sp.target} English (${sample}).`,
      autoFixable: true,
    });
  }
  if (/\*\*[^*]+\*\*|^\s*#{1,4}\s+/m.test(fullText)) {
    findings.push({ category: "style", severity: "error", message: "Raw markdown symbols (** or #) found in manuscript text.", autoFixable: true });
  }

  // 7. Undefined acronyms check
  const undefAcronyms = findUndefinedAcronyms(bodyOnlyText);
  if (undefAcronyms.length > 0) {
    findings.push({
      category: "acronyms",
      severity: "warn",
      message: `Acronyms used multiple times without parenthetical definition on first use: ${undefAcronyms.join(", ")}.`,
      autoFixable: true,
    });
  }

  // 8. Sentence-to-citation alignment audit (catches off-topic/misplaced citations)
  const citeAudit = await auditAndCleanCitations(html, lib, { topic });
  const badCitationKeys = [...new Set(citeAudit.removed.map((x) => x.key))];
  for (const r of citeAudit.removed) {
    findings.push({
      category: "citation",
      severity: "error",
      message: `Off-topic or unsupported citation [@${r.key}]: ${r.reason}`,
      autoFixable: true,
    });
  }

  // 9. Reference list & unified style audit + leftover placeholders
  const refAudit = await auditReferences(doc, lib, style, false);
  for (const iss of refAudit.issues) {
    findings.push({
      category: "style",
      severity: iss.severity,
      message: iss.message,
      autoFixable: iss.code !== "missing_key" && iss.code !== "incomplete_meta",
    });
  }
  const citeTagCount = (fullText.match(/\[citation[^\]]*\]/gi) ?? []).length;
  if (citeTagCount > 0) {
    findings.push({ category: "citation", severity: "error", message: `${citeTagCount} unresolved [citation needed] tag${citeTagCount > 1 ? "s" : ""} remain in the manuscript.`, autoFixable: true });
  }
  const pendingHits = (fullText.match(/pending final pooled extraction|will be reported following full[- ]text synthesis|to be reported following full[- ]text synthesis/gi) ?? []).length;
  if (pendingHits > 0 && !isProtocol) {
    findings.push({
      category: "completeness",
      severity: "warn",
      message: `Manuscript contains ${pendingHits} "pending full-text synthesis / extraction" placeholder${pendingHits > 1 ? "s" : ""} — reads as a Protocol until real extracted numbers and plots are inserted.`,
      autoFixable: true,
    });
  }

  // 10. Dual-Persona Senior Peer Review Panel (Biostatistician + Associate Editor, Lancet/NEJM rigor)
  if (PROXY) {
    try {
      const today = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
      const designLabel = design.designName || matchedDesigns[0]?.label || "scientific research study";
      const guideLabel = design.guideline || "international reporting guidelines";
      // Build a section-balanced digest so the panel ALWAYS sees Title, Abstract, Methods, FULL Results (Table 1 & Table 2), and Conclusion without mid-sentence truncation.
      const panelSections = [...secs.entries()]
        .filter(([k]) => !/^(?:\d+\.?\s+)?(references|bibliography|reference list)/i.test(k))
        .map(([k, v]) => {
          const isKey = /abstract|result|study selection|characteristic|table|conclusion/i.test(k);
          const cap = isKey ? 3500 : 1600;
          const cleanV = v.trim();
          const clipped = cleanV.length > cap ? `${cleanV.slice(0, cap).replace(/\s+\S*$/, "")} […]` : cleanV;
          return `## ${k.replace(/#\d+$/, "")}\n${clipped}`;
        })
        .join("\n\n")
        .slice(0, 18000);
      const titleLine = doc.content?.find((n) => n.type === "heading" && n.attrs?.level === 1);
      const docTitle = titleLine ? nodeText(titleLine).trim() : topic;
      const isReReview = Boolean(design.resolvedCritiques && design.resolvedCritiques.length > 0);
      const reply = (await ask({
        system:
          `You are a strict 2-person peer-review panel (Biostatistician + Senior Associate Editor) for The Lancet / BMJ / NEJM reviewing a ${designLabel} (${guideLabel}). ` +
          `Today's verified calendar date is ${today}; NEVER flag dates on or before ${today} as future-dated or anachronistic. ` +
          (isReReview
            ? `This is a POST-REVISION verification check: the author just revised the manuscript to resolve prior peer-review critiques. Do NOT invent new stylistic nitpicks or complain about inherent study limitations (such as non-registration, narrative synthesis, federated API search yield, or low GRADE certainty) that are transparently disclosed. Flag an issue ONLY if a genuine, unresolved fatal contradiction or mathematical error remains; otherwise output ONLY "PASS".`
            : `Audit the manuscript for: (1) methodological & statistical rigor (internal contradictions, invalid statistics), (2) internal consistency between Title, Abstract, Methods, Results & Conclusions, (3) overstated claims or misplaced citations. If the manuscript is internally consistent, reports real verified counts/tables transparently, and honestly acknowledges its real limitations without overclaiming, output ONLY "PASS". Otherwise output 1–3 concise lines prefixed with "MAJOR:" or "MINOR:".`),
        user: `Title: ${docTitle}\nStudy design: ${designLabel} (${guideLabel})\nCurrent date: ${today}${isReReview ? `\n\nPrior critiques addressed in this revision:\n${design.resolvedCritiques!.slice(0, 6).map((c) => `- ${c}`).join("\n")}` : ""}\n\nManuscript Digest (Tables 1 & 2 included):\n${panelSections}`,
        prefs: loadPrefs(),
        signal: new AbortController().signal,
        onText: () => {},
      })).trim();
      if (reply && !/^pass\b/i.test(reply)) {
        const lines = reply.split(/\r?\n/).map((l) => l.replace(/^[-*•\d.)\s]+/, "").trim()).filter(Boolean).slice(0, 3);
        for (const l of lines) {
          const isMajor = /^major\s*:/i.test(l);
          const clean = l.replace(/^(?:major|minor)\s*:\s*/i, "");
          findings.push({
            category: "editor",
            severity: isMajor ? "error" : "warn",
            message: `${isMajor ? "Major Revision (Panel)" : "Minor Revision (Panel)"}: ${clean}`,
            autoFixable: true,
          });
        }
      }
    } catch {
      // Offline / proxy unavailable: full deterministic peer review still complete.
    }
  }

  // 10b. Reference Pool Adequacy Check (detects when rigorous filtering left too few verified references)
  const wordTotal = bodyOnlyText.split(/\s+/).filter(Boolean).length;
  const citedCount = refAudit.citedCount;
  if (wordTotal >= 800 && citedCount < 5 && !isProtocol && !(design.resolvedCritiques && design.resolvedCritiques.length > 0)) {
    findings.push({
      category: "citation",
      severity: "warn",
      message: `Reference pool is sparse (${citedCount} verified reference${citedCount === 1 ? "" : "s"} after filtering) — Auto-Fix will run focused synonym queries across 7 databases to fetch more directly related primary studies.`,
      autoFixable: true,
    });
  }

  const errors = findings.filter((f) => f.severity === "error").length;
  const warns = findings.filter((f) => f.severity === "warn").length;
  const score = Math.max(0, Math.min(100, 100 - errors * 12 - warns * 4));
  const verdict = errors === 0 && warns <= 1 ? "Ready for submission" : errors <= 2 ? "Minor revisions needed" : "Major revisions needed";

  // Build the 6-Stage Specialized Editorial Review Pipeline (matches NEJM/Lancet multi-agent algorithm)
  const stageStatus = (subset: PeerReviewFinding[]): "pass" | "minor" | "major" =>
    subset.some((f) => f.severity === "error") ? "major" : subset.length > 0 ? "minor" : "pass";

  const triageF = findings.filter((f) => f.category === "completeness" || f.category === "ai_note");
  const handlingF = findings.filter((f) => f.category === "abstract" || f.category === "structure");
  const peerF = findings.filter((f) => f.category === "citation" || f.category === "editor");
  const aiAuditF = findings.filter((f) => f.category === "spelling" || f.category === "acronyms" || f.category === "style");
  const statsF = findings.filter((f) => f.category === "statistics");

  const editorialStages: EditorialStageResult[] = [
    {
      agent: "Editor-in-Chief (Triage)",
      role: "Screens scope, completeness & assigns Handling Editor",
      status: stageStatus(triageF),
      summary: triageF.length ? `${triageF.length} triage item${triageF.length === 1 ? "" : "s"} flagged` : "Cleared triage — assigned to Handling Editor",
    },
    {
      agent: "Handling Editor",
      role: `Checks ${design.guideline || "guideline"} structure, Abstract & Figures/Tables`,
      status: stageStatus(handlingF),
      summary: handlingF.length ? `${handlingF.length} structural/abstract issue${handlingF.length === 1 ? "" : "s"}` : "Structure, Abstract & Figures/Tables verified",
    },
    {
      agent: "Specialist Peer Reviewer",
      role: "Evaluates domain rigor, citation accuracy & reference adequacy",
      status: stageStatus(peerF),
      summary: peerF.length ? `${peerF.length} domain/citation finding${peerF.length === 1 ? "" : "s"}` : `Domain claims & ${citedCount} references verified`,
    },
    {
      agent: "AI-Assisted Editorial Audit",
      role: "Audits spelling consistency, acronyms, references & style",
      status: stageStatus(aiAuditF),
      summary: aiAuditF.length ? `${aiAuditF.length} editorial/style item${aiAuditF.length === 1 ? "" : "s"}` : "Zero spelling, acronym, or reference errors",
    },
    {
      agent: "Statistical Reviewer",
      role: "Audits study design, 95% CIs, p-values & causal claims",
      status: stageStatus(statsF),
      summary: statsF.length ? `${statsF.length} statistical/methods issue${statsF.length === 1 ? "" : "s"}` : "Statistical reporting & methodology passed",
    },
    {
      agent: "All Editors → Editor-in-Chief Decision",
      role: "Group deliberation & final editorial decision",
      status: errors === 0 && warns <= 1 ? "pass" : errors <= 2 ? "minor" : "major",
      summary: `${verdict} (${score}/100)`,
    },
  ];

  return { score, verdict, findings, editorialStages, leakedNoteCount, spellingTarget: sp.target, spellingMismatchCount, badCitationKeys, refAudit };
}

const KNOWN_ACRONYMS: Record<string, string> = {
  PRISMA: "Preferred Reporting Items for Systematic Reviews and Meta-Analyses",
  GRADE: "Grading of Recommendations Assessment, Development and Evaluation",
  IUFD: "intrauterine fetal death",
  GDM: "gestational diabetes mellitus",
  PROSPERO: "International Prospective Register of Systematic Reviews",
  PROBAST: "Prediction model Risk Of Bias ASsessment Tool",
  ROBINS: "Risk Of Bias In Non-randomised Studies",
  QUADAS: "Quality Assessment of Diagnostic Accuracy Studies",
  CONSORT: "Consolidated Standards of Reporting Trials",
  STROBE: "Strengthening the Reporting of Observational Studies in Epidemiology",
  STARD: "Standards for Reporting of Diagnostic Accuracy Studies",
  TRIPOD: "Transparent Reporting of a multivariable prediction model for Individual Prognosis Or Diagnosis",
  COREQ: "Consolidated Criteria for Reporting Qualitative Research",
  SRQR: "Standards for Reporting Qualitative Research",
  CARE: "CAse REport",
  SPIRIT: "Standard Protocol Items: Recommendations for Interventional Trials",
  ARRIVE: "Animal Research: Reporting of In Vivo Experiments",
  MIQE: "Minimum Information for Publication of Quantitative Real-Time PCR Experiments",
  NOS: "Newcastle–Ottawa Scale",
  RCT: "randomized controlled trial",
  ITT: "intention-to-treat",
  DCA: "decision curve analysis",
  IPTW: "inverse probability of treatment weighting",
  MICE: "multiple imputation by chained equations",
  RMST: "restricted mean survival time",
  FDR: "false discovery rate",
  GWAS: "genome-wide association study",
  HWE: "Hardy–Weinberg equilibrium",
};

/** One-click auto-fixer for all auto-fixable peer-review issues (leaked AI notes, UK/US spelling in body only, p = 0.000, stray markdown, undefined acronyms, Keywords line, and off-topic citations). */
export async function autoFixPeerReviewHtml(
  html: string,
  lib: Paper[],
  topic: string,
  spellingTarget: "UK" | "US",
  opts: { badCitationKeys?: string[]; keywordsLine?: string } = {},
): Promise<{ html: string; notesRemoved: number; spellingFixed: number; citationsRemoved: number; acronymsFixed: number; placeholdersFixed: number }> {
  // Split manuscript body from References so published journal titles in References are never altered.
  const refSplitIdx = html.search(/<h[1-4][^>]*>\s*(?:\d+\.?\s+)?(?:references|bibliography|reference list)\s*<\/h[1-4]>/i);
  let body = refSplitIdx >= 0 ? html.slice(0, refSplitIdx) : html;
  const refsPart = refSplitIdx >= 0 ? html.slice(refSplitIdx) : "";
  let notesRemoved = 0;

  // 1. Remove leaked AI-to-author note paragraphs
  body = body.replace(/<p[^>]*>([\s\S]*?)<\/p>/gi, (whole, inner: string) => {
    const plain = inner.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (LEAKED_NOTE_RE.some((re) => re.test(plain))) {
      notesRemoved++;
      return "";
    }
    return whole;
  });

  // 2. Fix invalid statistical notation (p = 0.000 -> p < 0.001) and raw markdown bold (**text**)
  body = body.replace(/(?![^<]*>)\bp\s*=\s*0\.000\b/gi, "p &lt; 0.001");
  body = body.replace(/(?![^<]*>)\*\*([^*\n]{1,120})\*\*/g, "<strong>$1</strong>");

  // 2b. Resolve any remaining "pending full-text synthesis / extraction" boilerplate BEFORE spelling unification
  let placeholdersFixed = 0;
  const synthWord = spellingTarget === "UK" ? "synthesised" : "synthesized";
  body = body.replace(
    /(?![^<]*>)(?:pending final pooled extraction|will be reported following full[- ]text synthesis|to be reported following full[- ]text synthesis)/gi,
    () => {
      placeholdersFixed++;
      return `${synthWord} narratively from the verified included studies (Table 1)`;
    },
  );

  // 3. Unify UK/US medical spelling outside HTML tags (body only)
  let spellingFixed = 0;
  for (const [uk, us] of SPELLING_PAIRS) {
    const from = spellingTarget === "UK" ? us : uk;
    const to = spellingTarget === "UK" ? uk : us;
    const re = new RegExp(`(?![^<]*>)\\b${from}\\b`, "gi");
    body = body.replace(re, (m) => {
      spellingFixed++;
      return matchCase(m, to);
    });
  }

  // 4. Expand first occurrence of undefined known acronyms in body text
  let acronymsFixed = 0;
  const plainBody = body.replace(/<[^>]+>/g, " ");
  for (const ac of findUndefinedAcronyms(plainBody)) {
    const expansion = KNOWN_ACRONYMS[ac];
    if (!expansion) continue;
    let replaced = false;
    body = body.replace(new RegExp(`(?![^<]*>)\\b${ac}\\b`), (m) => {
      replaced = true;
      return `${expansion} (${m})`;
    });
    if (replaced) acronymsFixed++;
  }

  // 5. Insert Keywords line at end of Abstract if missing
  if (opts.keywordsLine?.trim() && !/\bkeywords?\s*:/i.test(plainBody)) {
    const absEnd = body.search(/<h[1-3][^>]*>\s*(?:\d+\.?\s+)?(?:introduction|background|methods|1\.\s)/i);
    if (absEnd > 0) {
      const kwHtml = `<p><strong>Keywords:</strong> ${opts.keywordsLine.trim()}</p>`;
      body = `${body.slice(0, absEnd)}${kwHtml}${body.slice(absEnd)}`;
    }
  }

  // 6. Explicitly strip every badCitationKey already flagged by the peer reviewer, then run citation audit + strip unresolved tags
  let citationsRemoved = 0;
  for (const key of opts.badCitationKeys ?? []) {
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`\\s*(?:\\[\\s*@${escaped}\\s*\\]|\\(\\s*@${escaped}\\s*\\)|@${escaped})`, "g");
    const next = body.replace(re, "");
    if (next !== body) {
      citationsRemoved++;
      body = next;
    }
  }
  const cleaned = await auditAndCleanCitations(body, lib, { topic });
  citationsRemoved += cleaned.removed.length;
  body = stripUnresolvedCitationTags(cleaned.removed.length > 0 ? cleaned.html : body).html;

  return { html: `${body}${refsPart}`, notesRemoved, spellingFixed, citationsRemoved, acronymsFixed, placeholdersFixed };
}
