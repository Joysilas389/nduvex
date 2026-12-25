import { getStudyType } from "../project/studyTemplates";
import type { StudioId, StudyTypeId } from "../project/types";

export type FieldBlueprint = {
  projectName: string;
  studyType: StudyTypeId;
  studyTypeLabel: string;
  guideline: string;
  topic: string;
  population: string;
  exposure: string;
  outcome: string;
  researchQuestion: string;
  searchQuery: string;
  steps: { title: string; where: string; detail: string; studio?: StudioId }[];
  citationChecklist: string[];
};

const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
const cleanText = (s: string) => s.replace(/\s+/g, " ").replace(/[.?!]+$/, "").trim();

export function detectStudyType(raw: string): StudyTypeId {
  const s = raw.toLowerCase();
  if (/systematic review|meta[- ]?analysis|prisma/.test(s)) return "systematic_review";
  if (/scoping review/.test(s)) return "scoping_review";
  if (/randomi[sz]ed|\brct\b|clinical trial|intervention trial/.test(s)) return "rct";
  if (/case[- ]?control/.test(s)) return "case_control";
  if (/clinical\s*ai|artificial\s*intelligence|machine\s*learning|\bml\b|deep\s*learning|predict(?:ion|ive|ing|or)?|risk\s*(?:model|score)|nomogram|tripod|classif(?:ier|ication)|random\s*forest|xgboost|neural\s*network/.test(s)) return "prediction";
  if (/diagnostic|sensitivity|specificity|accuracy|screening|validation study|clinical validation|stard/.test(s)) return "diagnostic";
  if (/qualitative|interview|focus group|thematic/.test(s)) return "qualitative";
  if (/mixed[- ]?method/.test(s)) return "mixed_methods";
  if (/cohort|longitudinal|prospective|follow[- ]?up/.test(s)) return "cohort";
  if (/audit|quality improvement|squire|register/.test(s)) return "audit";
  if (/case report|case series/.test(s)) return "case_report";
  if (/lab|in vitro|assay|experimental|molecular|genomic|bioinformatic|omics/.test(s)) return "lab_experimental";
  return "cross_sectional";
}

function expandAbbr(s: string): string {
  return s
    .replace(/\biufd\b/gi, "intrauterine foetal death (IUFD)")
    .replace(/\bgdm\b/gi, "gestational diabetes mellitus (GDM)");
}

function extractParts(raw: string, studyType: StudyTypeId): { topic: string; population: string; exposure: string; outcome: string } {
  const text = cleanText(raw);
  const low = text.toLowerCase();

  // Smart handling for "prediction of X in Y" pattern (e.g., "systematic review of prediction of IUFD in chronic and gdm patients")
  const predMatch = /(?:prediction|predicting|predictors?|risk factors?)\s+(?:of|for)\s+([^,]+?)\s+(?:in|among)\s+(.+)$/i.exec(text);
  if (predMatch) {
    const outRaw = cleanText(predMatch[1]);
    const popRaw = cleanText(predMatch[2].replace(/:\s*[^:]+$/, ""));
    const isChronGdm = /chronic/i.test(popRaw) && /gdm|gestational/i.test(popRaw);
    const isObstetric = /pregnan|fetal|foetal|iufd|stillbirth|gestational|obstetric|maternal|ultrasound/i.test(low);
    const population = isChronGdm
      ? "Pregnant women with chronic (pre-existing) diabetes mellitus or gestational diabetes mellitus (GDM)"
      : cap(expandAbbr(popRaw));
    const outcome = cap(expandAbbr(outRaw));
    const exposure = /predict/i.test(low)
      ? (isObstetric
          ? "Clinical, laboratory, and ultrasound predictors or multivariable prediction models"
          : "Clinical, demographic, and laboratory predictors or multivariable prediction models")
      : "Key risk factors and clinical predictors";
    const topic = isChronGdm
      ? "Prediction of intrauterine foetal death in diabetes in pregnancy"
      : `${cap(outRaw)} prediction`;
    return { topic, population, exposure, outcome };
  }

  // Generic "X in Y" / "X among Y"
  const inMatch = /(?:of|on|about|regarding)?\s*([^,]+?)\s+(?:in|among)\s+(.+)$/i.exec(text);
  if (inMatch && inMatch[1].length > 3 && inMatch[2].length > 2) {
    const core = cleanText(
      inMatch[1].replace(/^(systematic review|scoping review|cohort study|cross-sectional study|case-control study|rct|clinical trial|audit|study|paper|research)\s+(of|on|about)\s+/i, ""),
    );
    const pop = cleanText(inMatch[2]);
    return {
      topic: cap(core),
      population: cap(expandAbbr(pop)),
      exposure: studyType === "diagnostic" ? "Index diagnostic test vs reference standard" : "Primary exposure, predictor, or intervention",
      outcome: cap(expandAbbr(core)),
    };
  }

  // "prediction of X" without an explicit "in/among Y" clause
  const predOnly = /(?:prediction|predicting|predictors?|classification|risk\s*model(?:ing)?)\s+(?:of|for)\s+([^,:;]+)$/i.exec(text);
  if (predOnly && predOnly[1].trim().length > 2) {
    const outRaw = cleanText(predOnly[1]);
    return {
      topic: cap(expandAbbr(outRaw)),
      population: `Patients evaluated for ${expandAbbr(outRaw)}`,
      exposure: studyType === "prediction" ? "Clinical, demographic, and laboratory predictors (AI/ML model)" : "Key clinical and demographic predictors",
      outcome: cap(expandAbbr(outRaw)),
    };
  }

  // Fallback for any short or broad topic (never emit parenthetical form-hint instructions!)
  const stripped = cleanText(
    text.replace(/^(i want to (do|write|start) (a|an)|help me (with|write)|systematic review of|study of|paper on)\s+/i, ""),
  );
  const cleanTopic = cap(stripped) || "Clinical research study";
  return {
    topic: cleanTopic,
    population: `Patients in the ${cleanTopic} cohort`,
    exposure: studyType === "prediction" ? "Clinical, demographic, and laboratory predictors (AI/ML model)" : studyType === "diagnostic" ? "Index diagnostic test vs reference standard" : "Primary clinical predictors and exposures",
    outcome: cleanTopic,
  };
}

function buildSearchQuery(raw: string, parts: { outcome: string; population: string }): string {
  const low = raw.toLowerCase();
  if (/iufd|stillbirth/.test(low) && /gdm|diabet/.test(low)) {
    return `("intrauterine fetal death" OR IUFD OR stillbirth) AND ("gestational diabetes" OR GDM OR "chronic diabetes" OR "pre-existing diabetes") AND (prediction OR "prediction model" OR predictor* OR "risk score")`;
  }
  const tokens = raw
    .replace(/[^\p{L}\p{N}\s-]/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length > 3 && !/^(with|from|that|this|into|about|want|help|make|write|start|paper|study|review|systematic|patients|people|using|based)$/i.test(w))
    .slice(0, 6);
  if (tokens.length >= 2) return tokens.map((t) => `"${t}"`).join(" AND ");
  return `"${parts.outcome}" AND "${parts.population.slice(0, 30)}"`;
}

export function buildBlueprintFromTopic(rawInput: string): FieldBlueprint {
  const input = cleanText(rawInput) || "Clinical research study";
  const studyType = detectStudyType(input);
  const st = getStudyType(studyType);
  const parts = extractParts(input, studyType);
  const isReview = studyType === "systematic_review" || studyType === "scoping_review";
  const isPred = /predict|model|risk score/i.test(input);

  const isConversational = /^(i want to|help me|please |can you|write a|make a|start a)\b/i.test(input);
  const wordCount = input.split(/\s+/).filter(Boolean).length;
  const projectName = !isConversational && wordCount >= 4
    ? cap(input)
    : isReview
      ? `${cap(parts.topic)} — ${st.label}`
      : `${cap(parts.topic)} Study`;

  const researchQuestion = isReview
    ? isPred
      ? `In ${parts.population}, which predictors and multivariable prediction models best predict ${parts.outcome}, and what are their reported discrimination, calibration, and risk of bias?`
      : `In ${parts.population}, what is the synthesised evidence on ${parts.exposure} and ${parts.outcome}?`
    : `In ${parts.population}, how is ${parts.exposure} associated with ${parts.outcome}?`;

  const searchQuery = buildSearchQuery(input, parts);

  const steps: FieldBlueprint["steps"] = isReview
    ? [
        {
          title: "1. Create your project folder (auto-fill button below)",
          where: "Research → Project bar",
          detail: `Sets study type to ${st.label} (${st.guideline}) and builds your structured outline automatically.`,
          studio: "research",
        },
        {
          title: "2. Search & save real papers",
          where: "Research → Sources tab",
          detail: "Copy the search query below into the Europe PMC or OpenAlex search box, save relevant abstracts/PDFs, and remove duplicates with the Duplicates button.",
          studio: "research",
        },
        {
          title: "3. Screen papers & build PRISMA 2020 flow",
          where: "Research → Screening tab",
          detail: "Record Reviewer A & Reviewer B decisions (Include / Exclude / Maybe) with exclusion reasons, check Cohen's kappa, then click “Send to Paper / Poster” to insert the PRISMA diagram.",
          studio: "research",
        },
        {
          title: "4. Evaluate prediction models (if applicable)",
          where: "Analyse → Clinical AI / ML",
          detail: isPred
            ? "Use the TRIPOD+AI checklist and confusion-matrix evaluator for any sensitivity, specificity, F1, or calibration summaries."
            : "Use Analyse → Epi calculators for pooled 2×2 estimates, RR/OR, or Wilson 95% confidence intervals.",
          studio: "analyse",
        },
        {
          title: "5. Draft, check originality & export",
          where: "Research → Paper tab",
          detail: "Write section by section (human-tone rules stay on automatically). Click “Originality & Integrity” to catch overlaps, repeats, AI buzzwords, and [citation needed] blanks. Click “AI disclosure” and export Word (.docx) or PDF.",
          studio: "research",
        },
        {
          title: "6. Build your conference poster",
          where: "Research → Poster tab",
          detail: "Click “Pull from paper”, pick any of the 12 templates (e.g. Medical Classic, Lab Data Showcase, or Billboard 2.0), add your DOI/URL for the QR code, and print A0 PDF.",
          studio: "research",
        },
      ]
    : [
        {
          title: "1. Create your project folder (auto-fill button below)",
          where: "Research → Project bar",
          detail: `Sets study type to ${st.label} (${st.guideline}) and builds your structured outline automatically.`,
          studio: "research",
        },
        {
          title: "2. Optional: Upload or generate your data / questionnaire",
          where: "Clean studio or Research → Questionnaire",
          detail: "Upload a CSV/Excel file to Clean (or use one of the 5 built-in sample datasets), or generate a survey/interview instrument first under Questionnaire.",
          studio: "clean",
        },
        {
          title: "3. Run statistics & charts",
          where: "Analyse studio",
          detail: "Check Missing data, run Table 1 / Regression / Survival / Epi calculators, and click “Send to Paper” on any figure or summary.",
          studio: "analyse",
        },
        {
          title: "4. Add verified citations",
          where: "Research → Sources tab",
          detail: "Paste the search query below into Europe PMC / OpenAlex and save papers you actually read so citations stay accurate.",
          studio: "research",
        },
        {
          title: "5. Draft, audit & export",
          where: "Research → Paper tab",
          detail: "Use the dynamic outline, run “Originality & Integrity”, insert the ICMJE “AI disclosure”, and export Word (.docx) or PDF.",
          studio: "research",
        },
      ];

  const citationChecklist = isReview
    ? [
        `Search for the PRISMA 2020 statement (Page et al., 2021) for reporting systematic reviews — verify in Sources before citing.`,
        isPred
          ? `Search for TRIPOD / TRIPOD+AI and PROBAST guidelines for prediction model reporting and risk-of-bias assessment.`
          : `Search for the risk-of-bias tool matching your included studies (e.g., RoB 2, Newcastle–Ottawa Scale, or ROBINS-I).`,
        `Search for epidemiology/burden papers covering ${parts.population} and ${parts.outcome} (use the exact query below).`,
        `Never invent citations: leave [citation needed] until you save and read the real paper inside Research → Sources.`,
      ]
    : [
        `Search for the ${st.guideline} reporting guideline for ${st.label.toLowerCase()} studies.`,
        `Search for recent epidemiology and methods papers on ${parts.outcome} in ${parts.population}.`,
        `Verify every citation in Research → Sources before exporting your reference list.`,
      ];

  return {
    projectName,
    studyType,
    studyTypeLabel: st.label,
    guideline: st.guideline,
    topic: parts.topic,
    population: parts.population,
    exposure: parts.exposure,
    outcome: parts.outcome,
    researchQuestion,
    searchQuery,
    steps,
    citationChecklist,
  };
}

export const GUIDE_SYSTEM_PROMPT = `You are the NDUVEX AI Guide embedded inside NDUVEX, a privacy-first browser research platform with 4 connected studios:
1. Clean (Data Agent): upload CSV/Excel (with multi-sheet switcher), detect duplicates, missingness, label drift, clean & export.
2. Analyse (Analytic Agent): Statistical tests, Compare groups (Table 1), Paired, Regression, Survival, Risk & tests, Epi calculators (2x2/Wilson CI/RR/OR/NNT/IRR), Clinical AI/ML evaluator (confusion matrix & TRIPOD+AI), Missing data diagnostics, Chart builder (40+ types, journal themes, Send to Paper/Poster), Sample size.
3. Code (Code Agent): Python, R, and SQL notebook (works even without a dataset!).
4. Research (Research Agent):
   - Project bar: Create project folder (Project name, Study type, Topic/field, Population P, Exposure E/I, Outcome O, Research question), Export/Import .nduvex.json.
   - Paper: Plan -> Outline -> Write (TipTap), human-tone anti-hallucination rules, Originality & Integrity audit, AI disclosure (ICMJE), Word/PDF export.
   - Questionnaire: design-aware survey/interview generator, CSV codebook.
   - Sources: Europe PMC & OpenAlex search, PDF & non-PDF sources (preprint, dataset, protocol, video), duplicates merge, CSL-JSON/BibTeX/RIS.
   - Screening: dual-reviewer A/B screening, Cohen's kappa, PRISMA 2020 SVG.
   - Qualitative: transcript coding, theme frequency bars, CSV matrix.
   - Poster: 12 art-directed A0 templates, Pull from paper, scannable QR code.
   - Governance: Reproducible Audit Trail, IRB de-identification PII scan, snapshot diff.

Your job: answer in clear, warm, plain language. Tell the user EXACTLY where to click, what to type into each field, what to copy from where to where, and what kinds of citations to search for in Research -> Sources. Never fabricate DOIs, authors, titles, or study results.`;
