import type { OutlinePart, QSection, Questionnaire, StudyTypeId } from "./types";

export type StudyTypeSpec = {
  id: StudyTypeId;
  label: string;
  guideline: string;
  shortDesc: string;
  icon: string;
  needsQuestionnaire: boolean;
  defaultWordLimit: number;
  checklist: string[];
  outline: OutlinePart[];
};

const p = (id: string, level: 1 | 2, title: string, guide: string, words?: number, required = true): OutlinePart => ({
  id, level, title, guide, words, required,
});

export const STUDY_TYPES: StudyTypeSpec[] = [
  {
    id: "cross_sectional",
    label: "Cross-sectional survey / study",
    guideline: "STROBE",
    shortDesc: "Measure prevalence, attitudes, or associations at a single point in time.",
    icon: "bi-clipboard2-data",
    needsQuestionnaire: true,
    defaultWordLimit: 3500,
    checklist: [
      "Title and abstract clearly identify the cross-sectional design",
      "State specific objectives and pre-specified hypotheses",
      "Describe setting, locations, and dates of recruitment and data collection",
      "Give eligibility criteria and selection methods",
      "Clearly define outcomes, exposures, predictors, and confounders",
      "Explain how sample size was arrived at",
      "Describe statistical methods including handling of missing data",
      "Report participant numbers at each stage and reasons for non-participation",
      "Present unadjusted and confounder-adjusted estimates with 95% CIs",
      "Discuss key limitations including reverse causation and bias",
    ],
    outline: [
      p("abs", 1, "Abstract", "Structured summary: Background, Methods, Results, Conclusions.", 250),
      p("intro", 1, "Introduction", "Context, rationale, gap in knowledge, and explicit research objectives.", 450),
      p("lit", 1, "Literature Review", "Synthesise existing evidence, theoretical framing, and knowledge gaps.", 550, false),
      p("methods", 1, "Methods", "Reproducible description of design, setting, sampling, instrument, and analysis."),
      p("m_design", 2, "Study design and setting", "Cross-sectional design, sites, recruitment dates, and context.", 150),
      p("m_pop", 2, "Participants and sampling", "Eligibility criteria, sampling frame, sample size formula, and recruitment.", 200),
      p("m_inst", 2, "Data collection and questionnaire", "Variables, validated scales, questionnaire structure, and quality checks.", 250),
      p("m_stat", 2, "Statistical analysis", "Software, descriptive summaries, hypothesis tests, regression, missing data.", 200),
      p("m_eth", 2, "Ethical considerations", "Ethics approval reference, informed consent, privacy, and data protection.", 100),
      p("results", 1, "Results", "Clear narrative backed by numbered tables and embedded figures."),
      p("r_desc", 2, "Participant characteristics", "Response rate and Table 1 summary of demographics and baseline variables.", 200),
      p("r_main", 2, "Main findings and associations", "Primary outcomes, subgroup patterns, regression models, and figures.", 450),
      p("disc", 1, "Discussion", "Interpret key findings in light of prior work, strengths, and limitations.", 750),
      p("conc", 1, "Conclusion", "Concise takeaway grounded strictly in the observed results and implications.", 150),
      p("decl", 1, "Declarations", "Funding, competing interests, data availability, author contributions, and AI-use statement.", 120),
      p("refs", 1, "References", "Formatted automatically from your cited library sources."),
    ],
  },
  {
    id: "cohort",
    label: "Cohort study",
    guideline: "STROBE",
    shortDesc: "Follow exposed and unexposed groups over time to track outcomes.",
    icon: "bi-graph-up-arrow",
    needsQuestionnaire: true,
    defaultWordLimit: 4000,
    checklist: [
      "Identify cohort design (prospective/retrospective) in title or abstract",
      "Define exposure, outcome, follow-up duration, and censoring rules",
      "Explain loss to follow-up and missing data handling",
      "Report person-time and event rates per group",
      "Provide adjusted hazard/risk ratios with 95% confidence intervals",
      "Include sensitivity analyses addressing confounding",
    ],
    outline: [
      p("abs", 1, "Abstract", "Background, Methods, Results (person-time, effect estimates), Conclusions.", 250),
      p("intro", 1, "Introduction", "Epidemiological context, exposure–outcome rationale, and study aims.", 500),
      p("lit", 1, "Literature Review", "Prior longitudinal evidence, biological or social mechanisms, gaps.", 500, false),
      p("methods", 1, "Methods", "Cohort assembly, exposure assessment, follow-up, and survival/regression analysis."),
      p("m_design", 2, "Cohort design and setting", "Prospective/retrospective design, study sites, enrolment period.", 180),
      p("m_pop", 2, "Participants and follow-up", "Eligibility, cohort entry, censoring, retention strategy, sample size.", 220),
      p("m_vars", 2, "Variables and measurement", "Exposures, outcomes, covariates, adjudication, and instruments.", 220),
      p("m_stat", 2, "Statistical analysis", "Person-time rates, Kaplan–Meier, Cox/Poisson models, missing data.", 220),
      p("m_eth", 2, "Ethical considerations", "Ethics board approval, informed consent, confidentiality.", 100),
      p("results", 1, "Results", "Cohort flow, baseline balance, incidence rates, and adjusted models."),
      p("r_flow", 2, "Participants and baseline characteristics", "Enrolment flow, follow-up duration, loss to follow-up, Table 1.", 250),
      p("r_out", 2, "Primary and secondary outcomes", "Event counts, rates, survival curves, adjusted effect estimates.", 500),
      p("disc", 1, "Discussion", "Key findings, comparison with cohorts, bias, generalisability.", 850),
      p("conc", 1, "Conclusion", "Actionable summary strictly supported by the longitudinal evidence.", 150),
      p("decl", 1, "Declarations", "Funding, competing interests, data sharing, AI-use statement.", 120),
      p("refs", 1, "References", "Formatted automatically from your cited library sources."),
    ],
  },
  {
    id: "prediction",
    label: "Clinical AI / ML prediction model",
    guideline: "TRIPOD+AI",
    shortDesc: "Develop or validate a clinical AI/machine-learning risk prediction model with cross-validation, AUROC, calibration, and DCA.",
    icon: "bi-cpu",
    needsQuestionnaire: false,
    defaultWordLimit: 4000,
    checklist: [
      "Identify as a clinical AI/ML prediction model study (development/validation) in the title",
      "Define target population, clinical setting, outcome definition, and prediction horizon clearly",
      "Report leak-free preprocessing, missing-data handling, and cross-validation or train/test split",
      "Report discrimination (AUROC with 95% CI, AUPRC) and calibration (Brier score, calibration plot)",
      "Evaluate clinical utility via Decision Curve Analysis (net benefit) and operating thresholds",
      "Report feature importance / explainability, subgroup fairness, and model limitations",
    ],
    outline: [
      p("abs", 1, "Abstract", "Background, Data & Modeling Methods, Discrimination (AUROC 95% CI) & Calibration Results, Conclusions.", 250),
      p("intro", 1, "Introduction", "Clinical decision gap, rationale for AI/ML prediction, and study objectives.", 450),
      p("methods", 1, "Methods", "TRIPOD+AI source of data, predictors, outcome, preprocessing, modeling, and validation."),
      p("m_data", 2, "Source of data and participants", "Cohort source, eligibility criteria, setting, and sample size/events.", 220),
      p("m_pred", 2, "Outcome and predictors", "Binary/clinical target definition, de-identified candidate predictors, and missing-data handling.", 240),
      p("m_model", 2, "Model development and validation", "Leak-free 5-fold cross-validation, candidate algorithms, calibration, DCA, and fairness audit.", 280),
      p("m_eth", 2, "Ethical considerations", "Ethics approval, de-identification, and data governance.", 100),
      p("results", 1, "Results", "Cohort baseline characteristics (Table 1), model performance (Table 2), ROC & Calibration (Figures 1–2)."),
      p("r_cohort", 2, "Cohort characteristics", "Analysed cohort counts, outcome prevalence, and compact Table 1.", 220),
      p("r_perf", 2, "Model performance and explainability", "AUROC (95% CI), AUPRC, Brier score, Sens/Spec/PPV/NPV, DCA, and top predictors (Table 2, Figures 1–2).", 420),
      p("disc", 1, "Discussion", "Clinical utility, comparison with prior models, bias/fairness, and limitations.", 700),
      p("conc", 1, "Conclusion", "Actionable summary of model performance and next steps for external validation.", 150),
      p("decl", 1, "Declarations", "Funding, conflicts, code/data availability, and AI-use disclosure.", 120),
      p("refs", 1, "References", "Formatted automatically from your cited library sources."),
    ],
  },
  {
    id: "diagnostic",
    label: "Diagnostic accuracy study",
    guideline: "STARD",
    shortDesc: "Evaluate sensitivity, specificity, PPV/NPV, and ROC against a reference standard.",
    icon: "bi-bullseye",
    needsQuestionnaire: false,
    defaultWordLimit: 3500,
    checklist: [
      "Identify as a diagnostic accuracy study in the title",
      "Define index test, cut-offs, and reference standard clearly",
      "State whether readers of index/reference tests were blinded",
      "Report flow diagram counts including inconclusive or missing results",
      "Provide 2×2 cross-tabulation of index test vs reference standard",
      "Report sensitivity, specificity, PPV, NPV, and AUC with 95% CIs",
    ],
    outline: [
      p("abs", 1, "Abstract", "Background, Methods, Diagnostic accuracy results with 95% CIs, Conclusions.", 250),
      p("intro", 1, "Introduction", "Clinical role of the index test, intended pathway, and accuracy objective.", 450),
      p("lit", 1, "Literature Review", "Performance of existing tests, reference standards, and gaps.", 450, false),
      p("methods", 1, "Methods", "Consecutive/random sampling, blinding, test execution, and analysis."),
      p("m_design", 2, "Study design and participants", "Recruitment, eligibility, clinical setting, and sample size.", 220),
      p("m_tests", 2, "Test methods", "Index test, reference standard, cut-offs, blinding, and quality control.", 280),
      p("m_stat", 2, "Statistical analysis", "2×2 metrics, Wilson 95% CIs, ROC/AUC, indeterminate results.", 180),
      p("m_eth", 2, "Ethical considerations", "Ethics approval, consent, and specimen/data governance.", 100),
      p("results", 1, "Results", "Participant flow, baseline spectrum, 2×2 table, and ROC curves."),
      p("r_flow", 2, "Participants", "Included/excluded counts, disease prevalence, Table 1.", 200),
      p("r_acc", 2, "Diagnostic accuracy", "Sensitivity, specificity, likelihood ratios, PPV/NPV, AUC figures.", 400),
      p("disc", 1, "Discussion", "Implications for clinical practice, spectrum bias, limitations.", 700),
      p("conc", 1, "Conclusion", "Clear statement on whether the test meets clinical decision needs.", 150),
      p("decl", 1, "Declarations", "Funding, conflicts, data availability, AI-use statement.", 120),
      p("refs", 1, "References", "Formatted automatically from your cited library sources."),
    ],
  },
  {
    id: "rct",
    label: "Randomised controlled trial",
    guideline: "CONSORT",
    shortDesc: "Compare an intervention against a control with random allocation.",
    icon: "bi-shuffle",
    needsQuestionnaire: true,
    defaultWordLimit: 4000,
    checklist: [
      "Identify as a randomised trial in the title and include registration number",
      "Describe random sequence generation and allocation concealment",
      "Explain blinding of participants, staff, and outcome assessors",
      "Pre-specify primary and secondary outcomes and sample size calculation",
      "Present CONSORT flow diagram numbers per arm",
      "Report intention-to-treat effect sizes with 95% CIs and harms/adverse events",
    ],
    outline: [
      p("abs", 1, "Abstract", "Background, Methods, Results (by arm with 95% CIs), Trial registration, Conclusions.", 280),
      p("intro", 1, "Introduction", "Scientific rationale, prior evidence, and specific trial objectives.", 450),
      p("methods", 1, "Methods", "Trial design, randomisation, interventions, outcomes, sample size, and analysis."),
      p("m_design", 2, "Trial design and registration", "Allocation ratio, setting, registration ID, protocol changes.", 180),
      p("m_int", 2, "Interventions and masking", "Intervention/control details, sequence generation, concealment, blinding.", 280),
      p("m_out", 2, "Outcomes and sample size", "Primary/secondary endpoints, power calculation, interim rules.", 220),
      p("m_stat", 2, "Statistical analysis", "Intention-to-treat, effect measures, subgroup and sensitivity analyses.", 200),
      p("results", 1, "Results", "Participant flow, baseline table, primary/secondary outcomes, adverse events."),
      p("r_base", 2, "Participant flow and baseline data", "Numbers screened, randomised, analysed, Table 1 by arm.", 250),
      p("r_eff", 2, "Outcomes and harms", "Effect sizes, absolute differences, 95% CIs, safety table.", 500),
      p("disc", 1, "Discussion", "Interpretation, harms vs benefits, generalisability, limitations.", 800),
      p("conc", 1, "Conclusion", "Balanced conclusion aligned with the primary endpoint.", 150),
      p("decl", 1, "Declarations", "Registration, ethics, funding, competing interests, AI-use statement.", 120),
      p("refs", 1, "References", "Formatted automatically from your cited library sources."),
    ],
  },
  {
    id: "case_control",
    label: "Case-control study",
    guideline: "STROBE",
    shortDesc: "Compare past exposures between individuals with and without an outcome.",
    icon: "bi-intersect",
    needsQuestionnaire: true,
    defaultWordLimit: 3500,
    checklist: [
      "Clearly define cases, controls, and matching criteria",
      "Describe exposure ascertainment and recall-bias mitigation",
      "Report unadjusted and adjusted odds ratios with 95% CIs",
      "Address potential selection and information bias in discussion",
    ],
    outline: [
      p("abs", 1, "Abstract", "Background, Methods, Results (ORs with 95% CIs), Conclusions.", 250),
      p("intro", 1, "Introduction", "Background, hypothesis, and objectives.", 450),
      p("lit", 1, "Literature Review", "Key prior studies and gaps in risk-factor evidence.", 450, false),
      p("methods", 1, "Methods", "Case/control definitions, matching, exposure assessment, and analysis."),
      p("m_sel", 2, "Selection of cases and controls", "Diagnostic criteria, control source, matching ratio, sample size.", 250),
      p("m_exp", 2, "Exposure measurement and analysis", "Instruments, blinding, conditional/unconditional logistic regression.", 280),
      p("results", 1, "Results", "Characteristics of cases vs controls, unadjusted and adjusted ORs.", 550),
      p("disc", 1, "Discussion", "Interpretation, recall and selection bias, biological plausibility.", 750),
      p("conc", 1, "Conclusion", "Concise risk-factor conclusion.", 150),
      p("decl", 1, "Declarations", "Ethics, funding, conflicts, AI-use statement.", 120),
      p("refs", 1, "References", "Formatted automatically from your cited library sources."),
    ],
  },
  {
    id: "systematic_review",
    label: "Systematic review & meta-analysis",
    guideline: "PRISMA",
    shortDesc: "Systematically search, appraise, and pool published evidence.",
    icon: "bi-layers",
    needsQuestionnaire: false,
    defaultWordLimit: 4500,
    checklist: [
      "State review registration (e.g. PROSPERO) and eligibility criteria (PICO)",
      "List all databases searched, date range, and full search strategy",
      "Describe screening, data extraction, and risk-of-bias assessment",
      "Report PRISMA flow counts and study characteristics table",
      "Present pooled estimates, heterogeneity (I²), forest plot, and publication bias",
      "Rate certainty of evidence (e.g. GRADE)",
    ],
    outline: [
      p("abs", 1, "Abstract", "Background, Methods, Results (k studies, N, pooled effect, I²), Conclusions.", 280),
      p("intro", 1, "Introduction", "Rationale, why a synthesis is needed now, and review question (PICO).", 450),
      p("methods", 1, "Methods", "Protocol, eligibility, search strategy, extraction, RoB, and synthesis."),
      p("m_elig", 2, "Eligibility and information sources", "PICO criteria, databases, grey literature, search dates.", 250),
      p("m_sel", 2, "Selection, extraction and risk of bias", "Dual screening, extraction form, RoB tool, disagreements.", 250),
      p("m_syn", 2, "Synthesis methods", "Random/fixed effects, I², subgroup/sensitivity analyses, publication bias.", 220),
      p("results", 1, "Results", "PRISMA selection, included studies, risk of bias, pooled forest plots."),
      p("r_sel", 2, "Study selection and characteristics", "PRISMA flow counts and summary table of included studies.", 300),
      p("r_meta", 2, "Synthesis and certainty of evidence", "Pooled estimates, heterogeneity, funnel plot, GRADE rating.", 550),
      p("disc", 1, "Discussion", "Summary of evidence, limitations of review and studies, implications.", 800),
      p("conc", 1, "Conclusion", "Actionable evidence statement and research priorities.", 150),
      p("decl", 1, "Declarations", "Protocol registration, funding, conflicts, AI-use statement.", 120),
      p("refs", 1, "References", "Formatted automatically from your cited library sources."),
    ],
  },
  {
    id: "qualitative",
    label: "Qualitative study",
    guideline: "COREQ",
    shortDesc: "Explore lived experiences, perspectives, and themes via interviews or focus groups.",
    icon: "bi-chat-quote",
    needsQuestionnaire: true,
    defaultWordLimit: 4500,
    checklist: [
      "Describe research team reflexivity and relationship to participants",
      "State methodological orientation (e.g. thematic analysis, grounded theory)",
      "Explain purposive sampling, setting, and data saturation",
      "Describe interview guide, recording, transcription, and coding process",
      "Support themes with anonymised verbatim participant quotations",
      "Report trustworthiness strategies (member checking, audit trail)",
    ],
    outline: [
      p("abs", 1, "Abstract", "Background, Methods, Core themes, Conclusions.", 250),
      p("intro", 1, "Introduction", "Context, why qualitative inquiry fits, and research questions.", 500),
      p("lit", 1, "Literature Review", "Conceptual framing and prior qualitative/mixed evidence.", 500, false),
      p("methods", 1, "Methods", "Reflexivity, sampling, interview guide, ethics, and coding."),
      p("m_ori", 2, "Design, reflexivity and setting", "Approach, researcher positionality, recruitment context.", 220),
      p("m_col", 2, "Data collection and guide", "Interviews/FGDs, saturation, duration, transcription.", 250),
      p("m_ana", 2, "Data analysis and trustworthiness", "Coding framework, software, peer debriefing, audit trail.", 250),
      p("results", 1, "Findings", "Participant overview and thematic narrative with illustrative quotes."),
      p("disc", 1, "Discussion", "Dialogue with theory and literature, transferability, limitations.", 800),
      p("conc", 1, "Conclusion", "Key insights and recommendations for policy or practice.", 180),
      p("decl", 1, "Declarations", "Ethics, consent, funding, conflicts, AI-use statement.", 120),
      p("refs", 1, "References", "Formatted automatically from your cited library sources."),
    ],
  },
  {
    id: "mixed_methods",
    label: "Mixed-methods study",
    guideline: "GRAMMS",
    shortDesc: "Integrate quantitative data with qualitative inquiry in one coherent design.",
    icon: "bi-diagram-3",
    needsQuestionnaire: true,
    defaultWordLimit: 5000,
    checklist: [
      "Justify the use of a mixed-methods approach",
      "Describe the design (convergent, explanatory, or exploratory sequential)",
      "Detail both quantitative and qualitative sampling and analysis",
      "Show clearly how quantitative and qualitative findings are integrated",
    ],
    outline: [
      p("abs", 1, "Abstract", "Background, Design, Quant + Qual + Integrated findings, Conclusions.", 280),
      p("intro", 1, "Introduction", "Problem statement, rationale for mixing methods, objectives.", 500),
      p("lit", 1, "Literature Review", "Synthesis across quantitative and qualitative literatures.", 550, false),
      p("methods", 1, "Methods", "Design type, quantitative arm, qualitative arm, and integration strategy."),
      p("m_quant", 2, "Quantitative component", "Sampling, survey/instrument, statistical analysis.", 250),
      p("m_qual", 2, "Qualitative component", "Purposive sampling, interview guide, thematic coding.", 250),
      p("m_int", 2, "Integration and ethics", "Joint displays, triangulation, ethics approval and consent.", 200),
      p("results", 1, "Results", "Quantitative results, qualitative themes, and joint-display synthesis."),
      p("disc", 1, "Discussion", "Meta-inferences, convergence/divergence, limitations.", 850),
      p("conc", 1, "Conclusion", "Integrated takeaway and recommendations.", 180),
      p("decl", 1, "Declarations", "Funding, competing interests, AI-use statement.", 120),
      p("refs", 1, "References", "Formatted automatically from your cited library sources."),
    ],
  },
  {
    id: "lab_experimental",
    label: "Experimental / laboratory study",
    guideline: "ARRIVE / MDAR",
    shortDesc: "Controlled bench, molecular, or computational experiments with replicates.",
    icon: "bi-eyedropper",
    needsQuestionnaire: false,
    defaultWordLimit: 4000,
    checklist: [
      "Report biological vs technical replicates clearly",
      "Specify reagents, instruments, assay conditions, and controls",
      "Describe randomisation, blinding, and outlier/exclusion rules",
      "Share raw/summary data, code, and statistical test assumptions",
    ],
    outline: [
      p("abs", 1, "Abstract", "Background, Experimental approach, Key findings, Significance.", 250),
      p("intro", 1, "Introduction", "Mechanism, hypothesis, and experimental rationale.", 550),
      p("methods", 1, "Materials and Methods", "Materials, experimental design, assays, controls, and statistical analysis."),
      p("results", 1, "Results", "Sequential experimental findings with high-resolution figures and exact p-values.", 850),
      p("disc", 1, "Discussion", "Mechanistic interpretation, caveats, next experiments.", 800),
      p("conc", 1, "Conclusion", "Core scientific advance supported by the experiments.", 150),
      p("decl", 1, "Declarations", "Code/data availability, funding, conflicts, AI-use statement.", 120),
      p("refs", 1, "References", "Formatted automatically from your cited library sources."),
    ],
  },
  {
    id: "scoping_review",
    label: "Scoping review",
    guideline: "PRISMA-ScR",
    shortDesc: "Map concepts, evidence types, and research gaps across a broad topic.",
    icon: "bi-map",
    needsQuestionnaire: false,
    defaultWordLimit: 4000,
    checklist: [
      "Define PCC framework (Population, Concept, Context)",
      "Report search strategy, screening workflow, and charting table",
      "Map themes, methods used, and evidence gaps clearly",
    ],
    outline: [
      p("abs", 1, "Abstract", "Background, Methods, Charting results, Key gaps.", 250),
      p("intro", 1, "Introduction", "Rationale, PCC framework, and scoping questions.", 500),
      p("methods", 1, "Methods", "Sources, search terms, screening, and data charting template.", 600),
      p("results", 1, "Results", "Selection counts, study characteristics map, thematic summary.", 750),
      p("disc", 1, "Discussion", "Summary of mapped evidence, research gaps, limitations.", 700),
      p("conc", 1, "Conclusion", "Priorities for future primary research and policy.", 150),
      p("decl", 1, "Declarations", "Funding, conflicts, AI-use statement.", 120),
      p("refs", 1, "References", "Formatted automatically from your cited library sources."),
    ],
  },
  {
    id: "case_report",
    label: "Case report / series",
    guideline: "CARE",
    shortDesc: "Document a rare presentation, diagnostic challenge, or novel intervention.",
    icon: "bi-file-medical",
    needsQuestionnaire: false,
    defaultWordLimit: 2000,
    checklist: [
      "Obtain and state written informed consent from patient/guardian",
      "Remove all direct and indirect patient identifiers",
      "Present a clear chronological timeline of events and interventions",
      "Include diagnostic tests, follow-up, and patient perspective where possible",
    ],
    outline: [
      p("abs", 1, "Abstract", "Brief introduction, case summary, key lesson.", 180),
      p("intro", 1, "Introduction", "Why this case is unique or clinically instructive.", 250),
      p("case", 1, "Case Presentation", "De-identified history, findings, timeline, diagnosis, treatment, follow-up.", 650),
      p("disc", 1, "Discussion", "Comparison with published cases, mechanism, take-away lessons.", 550),
      p("conc", 1, "Conclusion", "Concise clinical message.", 100),
      p("decl", 1, "Declarations", "Patient consent statement, ethics, conflicts, AI-use statement.", 100),
      p("refs", 1, "References", "Formatted automatically from your cited library sources."),
    ],
  },
  {
    id: "audit",
    label: "Quality improvement / audit",
    guideline: "SQUIRE",
    shortDesc: "Evaluate care quality against a standard and test an improvement cycle.",
    icon: "bi-check2-circle",
    needsQuestionnaire: true,
    defaultWordLimit: 3000,
    checklist: [
      "State the audit standard or benchmark explicitly",
      "Describe the local context and improvement intervention (PDSA cycle)",
      "Report baseline vs post-intervention measures over time",
      "Discuss sustainability, costs, and unintended consequences",
    ],
    outline: [
      p("abs", 1, "Abstract", "Problem, Aim, Methods, Results, Conclusion.", 220),
      p("intro", 1, "Introduction & Problem Description", "Available knowledge, local gap, rationale, and specific aim.", 450),
      p("methods", 1, "Methods", "Context, intervention, audit standard, measures, and analysis.", 550),
      p("results", 1, "Results", "Process and outcome changes, run chart/control chart, unintended effects.", 600),
      p("disc", 1, "Discussion", "Interpretation, lessons learned, sustainability, limitations.", 600),
      p("conc", 1, "Conclusion", "Practical next steps for clinical teams.", 150),
      p("decl", 1, "Declarations", "Governance approval, funding, conflicts, AI-use statement.", 120),
      p("refs", 1, "References", "Formatted automatically from your cited library sources."),
    ],
  },
];

export const getStudyType = (id: StudyTypeId): StudyTypeSpec =>
  STUDY_TYPES.find((s) => s.id === id) ?? STUDY_TYPES[0];

/**
 * Local topic & research-question generator (instant, offline, zero hallucinations).
 * Helps users move from a raw keyword or population/outcome idea to a structured study plan.
 */
export function generateTopicIdeas(input: {
  domain: string;
  population?: string;
  exposure?: string;
  outcome?: string;
  studyType: StudyTypeId;
}): { title: string; question: string; designTip: string }[] {
  const dom = input.domain.trim() || "the study topic";
  const pop = input.population?.trim() || "target participants";
  const exp = input.exposure?.trim() || "key determinants";
  const out = input.outcome?.trim() || "primary outcomes";
  const st = getStudyType(input.studyType);
  // Lowercase leading word for mid-sentence use unless it starts with an acronym (e.g. IUFD, GDM, HIV).
  const mid = (s: string) => (/^[A-Z]{2,}/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1));

  return [
    {
      title: `Prevalence and factors associated with ${mid(out)} among ${mid(pop)}: a ${st.label.toLowerCase()}`,
      question: `What is the distribution of ${mid(out)} among ${mid(pop)}, and how is it associated with ${mid(exp)}?`,
      designTip: `Follow ${st.guideline} reporting guidelines; pre-specify primary outcome and confounders.`,
    },
    {
      title: `Evaluating ${mid(exp)} and ${mid(out)} in ${mid(dom)}: evidence from ${mid(pop)}`,
      question: `Among ${mid(pop)}, do ${mid(exp)} independently predict or modify ${mid(out)} after adjusting for key covariates?`,
      designTip: `Calculate sample size for the smallest clinically meaningful effect before collecting data.`,
    },
    {
      title: `Barriers, facilitators, and ${mid(out)} related to ${mid(dom)} among ${mid(pop)}`,
      question: `How do ${mid(exp)} shape ${mid(out)} and real-world implementation of ${mid(dom)} among ${mid(pop)}?`,
      designTip: `Consider a structured questionnaire (or interview guide) directly mapped to each objective.`,
    },
    {
      title: `Comparative assessment of ${mid(out)} across subgroups of ${mid(pop)} in ${mid(dom)}`,
      question: `Are there measurable disparities in ${mid(out)} across demographic or clinical subgroups within ${mid(pop)}?`,
      designTip: `Report effect sizes with 95% confidence intervals alongside exact p-values.`,
    },
  ];
}

let qSeq = 0;
const qid = (prefix: string) => `${prefix}_${Date.now().toString(36)}_${(++qSeq).toString(36)}`;

/**
 * Generates a complete, editable, research-design-matched Questionnaire / Instrument
 * straight from the project's research question, PICO fields, and study type.
 * Runs 100% locally in the browser with zero external dependency.
 */
export function generateQuestionnaire(opts: {
  title: string;
  studyType: StudyTypeId;
  researchQuestion?: string;
  population?: string;
  exposure?: string;
  outcome?: string;
}): Questionnaire {
  const st = getStudyType(opts.studyType);
  const pop = opts.population?.trim() || "eligible participants";
  const exp = opts.exposure?.trim() || "main exposure / factor";
  const out = opts.outcome?.trim() || "primary outcome";
  const isQual = opts.studyType === "qualitative";
  const isMixed = opts.studyType === "mixed_methods";
  const isCaseCtrl = opts.studyType === "case_control";

  const sections: QSection[] = [
    {
      id: qid("sec"),
      title: "Section A: Screening & Socio-demographics",
      description: `Confirm eligibility for ${pop} and capture core baseline characteristics.`,
      items: [
        { id: qid("q"), code: "A1", prompt: `Do you meet the eligibility criteria to participate as part of ${pop}?`, type: "yes_no", required: true, skipLogic: "If No → End survey politely." },
        { id: qid("q"), code: "A2", prompt: "Age (completed years)", type: "numeric", required: true, construct: "Demographics" },
        { id: qid("q"), code: "A3", prompt: "Sex", type: "single", required: true, options: ["Female", "Male", "Prefer not to say"], construct: "Demographics" },
        { id: qid("q"), code: "A4", prompt: "Highest level of education completed", type: "single", required: false, options: ["No formal education", "Primary", "Secondary", "Tertiary / University", "Postgraduate"], construct: "Demographics" },
        { id: qid("q"), code: "A5", prompt: "Residence / setting", type: "single", required: false, options: ["Urban", "Peri-urban", "Rural"], construct: "Demographics" },
        { id: qid("q"), code: "A6", prompt: "Study site / facility code (do not enter personal names)", type: "text", required: false, construct: "Site", helper: "Use an anonymised site ID only." },
      ],
    },
  ];

  if (!isQual) {
    sections.push({
      id: qid("sec"),
      title: isCaseCtrl ? "Section B: Case / Control Status & Exposure History" : "Section B: Exposure & Predictor Variables",
      description: `Structured items capturing ${exp} and relevant confounders.`,
      items: [
        ...(isCaseCtrl ? [{ id: qid("q"), code: "B0", prompt: "Participant group classification", type: "single" as const, required: true, options: ["Case (confirmed outcome)", "Control (no outcome)"], construct: "Design" }] : []),
        { id: qid("q"), code: "B1", prompt: `Have you experienced or been exposed to ${exp}?`, type: "single", required: true, options: ["Yes", "No", "Unsure / Do not recall"], construct: exp },
        { id: qid("q"), code: "B2", prompt: `Duration or frequency of ${exp}`, type: "single", required: false, options: ["Never", "Rarely", "Sometimes", "Frequently", "Daily / Always"], construct: exp, skipLogic: "Ask if B1 = Yes." },
        { id: qid("q"), code: "B3", prompt: `Date of first awareness or exposure to ${exp} (if applicable)`, type: "date", required: false, construct: exp },
        { id: qid("q"), code: "B4", prompt: "Are there any known underlying conditions or relevant history?", type: "multi", required: false, options: ["None", "Prior diagnosis", "Current medication / intervention", "Family history", "Other (specify below)"], construct: "Confounders" },
      ],
    });

    sections.push({
      id: qid("sec"),
      title: "Section C: Primary Outcome & Perception Scale",
      description: `Measure ${out} and validated-style Likert items aligned with your research question.`,
      items: [
        { id: qid("q"), code: "C1", prompt: `Primary measure for ${out}`, type: "numeric", required: false, construct: out, helper: "Replace prompt with your exact unit (e.g. score, count, mmHg, mg/dL)." },
        { id: qid("q"), code: "C2", prompt: `I clearly understand the key factors influencing ${out}.`, type: "likert5", required: true, options: ["Strongly disagree", "Disagree", "Neutral", "Agree", "Strongly agree"], construct: "Knowledge" },
        { id: qid("q"), code: "C3", prompt: `Current support or resources to manage ${out} are adequate.`, type: "likert5", required: true, options: ["Strongly disagree", "Disagree", "Neutral", "Agree", "Strongly agree"], construct: "Readiness" },
        { id: qid("q"), code: "C4", prompt: `Barriers related to ${exp} make achieving ${out} difficult.`, type: "likert5", required: true, options: ["Strongly disagree", "Disagree", "Neutral", "Agree", "Strongly agree"], construct: "Barriers" },
        { id: qid("q"), code: "C5", prompt: `Overall satisfaction or confidence regarding ${out}`, type: "likert5", required: true, options: ["Very low", "Low", "Moderate", "High", "Very high"], construct: "Satisfaction" },
      ],
    });
  }

  if (isQual || isMixed || opts.studyType === "cross_sectional" || opts.studyType === "audit") {
    sections.push({
      id: qid("sec"),
      title: isQual ? "Section B: Semi-Structured Interview Guide" : "Section D: Open-Ended & Qualitative Feedback",
      description: isQual
        ? "Open-ended prompts designed to elicit rich participant narratives. Use follow-up probes naturally."
        : "Capture context, unanticipated barriers, and practical recommendations in the participant's own words.",
      items: [
        { id: qid("q"), code: isQual ? "B1" : "D1", prompt: `Could you describe your experience with ${out} in your own words?`, type: "long_text", required: false, construct: "Lived experience", helper: "Probe: What stood out most? When did it start?" },
        { id: qid("q"), code: isQual ? "B2" : "D2", prompt: `What factors—such as ${exp}—have helped or hindered you most?`, type: "long_text", required: false, construct: "Facilitators / Barriers", helper: "Probe: Can you share a concrete example?" },
        { id: qid("q"), code: isQual ? "B3" : "D3", prompt: "What practical change or improvement would you recommend first?", type: "long_text", required: false, construct: "Recommendations" },
      ],
    });
  }

  return {
    title: `${opts.title.trim() || "Research Study"} — Data Collection Instrument`,
    studyType: opts.studyType,
    consentTitle: "Informed Consent & Privacy Statement",
    consentBody:
      "You are invited to take part in a research study. Participation is completely voluntary; you may skip any question or stop at any time without penalty. No names, phone numbers, or direct personal identifiers are recorded in this dataset. All responses are analysed in aggregate solely for research purposes.",
    intro: opts.researchQuestion?.trim()
      ? `Research focus: ${opts.researchQuestion.trim()}`
      : `Structured ${st.label.toLowerCase()} instrument aligned with ${st.guideline} reporting standards.`,
    estimatedMinutes: isQual ? 35 : isMixed ? 20 : 10,
    sections,
    updatedAt: new Date().toISOString(),
  };
}
