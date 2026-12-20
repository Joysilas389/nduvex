// Manuscript templates. Each study type follows its reporting guideline: the checklist items
// are short paraphrases (read the full guideline before submitting), and the starter
// sentences are original skeletons with [blanks] for the researcher to fill and rewrite in
// their own words. Nothing here is a finding: every number and claim comes from the user.

export type Item = { id: string; text: string };
export type Section = {
  key: string;
  title: string;
  group?: "Methods" | "Results";
  target: number; // suggested words
  guide: string;
  starters: string[];
  items: string[]; // checklist item ids reported in this section
};
export type Template = {
  key: string;
  name: string;
  short: string;
  guideline: string;
  cite: string;
  items: Item[];
  sections: Section[];
};

// ---- Shared pieces -------------------------------------------------------------------------

const TITLE = (kind: string, items: string[]): Section => ({
  key: "title", title: "Title", target: 25,
  guide: `Name the design in the title so indexers and readers can find it. Say what was studied, in whom, and where. Keep it under about 25 words.`,
  starters: [
    `[Main question or finding] among [population] in [setting, country]: a ${kind}`,
    `[Exposure, test or intervention] and [outcome] in [population]: a ${kind} at [setting]`,
  ],
  items,
});

const ABSTRACT = (items: string[], results: string): Section => ({
  key: "abstract", title: "Abstract", target: 250,
  guide: "A structured summary: Background, Methods, Results, Conclusions. Give the main numbers with their 95% confidence intervals. Write it last.",
  starters: [
    "Background: [The problem and why it matters, in one or two sentences.] We aimed to [objective].",
    "Methods: We conducted a [design] at [setting] from [start date] to [end date], including [population]. [Main measures and analysis.]",
    `Results: ${results}`,
    "Conclusions: [What the findings mean, without going beyond the data.] [What should happen next.]",
  ],
  items,
});

const INTRO = (items: string[], extra: string[]): Section => ({
  key: "introduction", title: "Introduction", target: 450,
  guide: "Move from the general problem to the specific gap, then state the objective. Three or four paragraphs. Cite a source for every claim about burden or prior work.",
  starters: [
    "[Condition or problem] affects [how many people, where], and [consequence] [ref].",
    "[What is already done or known], but [what is missing, uncertain or not yet tested in this setting] [ref].",
    ...extra,
    "We therefore aimed to [objective] among [population] in [setting].",
  ],
  items,
});

const DISCUSSION = (items: string[]): Section => ({
  key: "discussion", title: "Discussion", target: 900,
  guide: "Open with the key result. Compare with other studies, explain what may account for differences, give the limitations honestly with their likely direction, then say what the findings mean for practice and research.",
  starters: [
    "In this [design] of [n] [participants], we found that [key result, with estimate and 95% CI].",
    "This is [consistent with / higher than / lower than] the [estimate] reported in [setting] by [author] [ref], which may reflect [reason].",
    "This study has limitations. [Limitation], which may have [overestimated / underestimated] [measure] because [reason].",
    "[Strength], so the results are likely to apply to [similar settings or populations].",
    "For practice, [implication]. Future studies should [specific next step].",
  ],
  items,
});

const CONCLUSION: Section = {
  key: "conclusion", title: "Conclusion", target: 100,
  guide: "Two or three sentences that answer the objective. No new results, and no claims the data cannot support.",
  starters: ["[Answer to the objective in one sentence.] [The most important implication, and for whom.]"],
  items: [],
};

const DECLARATIONS = (items: string[]): Section => ({
  key: "declarations", title: "Declarations", target: 200,
  guide: "Most journals ask for these statements. Check the journal's own wording.",
  starters: [
    "Ethics: The study was approved by [committee] (reference [number]). [Consent was obtained from / The requirement for consent was waived for] [whom], because [reason].",
    "Funding: [Funder, grant number / This study received no specific funding]. The funder had no role in [design, analysis, writing or the decision to publish].",
    "Competing interests: [The authors declare no competing interests / Declare any].",
    "Data availability: [De-identified data are available from the corresponding author on reasonable request / Data are available at repository, identifier].",
    "Author contributions: [Initials] conceived the study; [initials] collected the data; [initials] analysed the data; [initials] wrote the first draft. All authors approved the final version.",
    "Acknowledgements: We thank [people or groups] for [contribution].",
  ],
  items,
});

const REFERENCES: Section = {
  key: "references", title: "References", target: 0,
  guide: "One reference per line, in the order first cited. Cite them in the text as [1], [2]. Check every reference against the original source; never cite a paper you have not read.",
  starters: ["[Author A, Author B, et al.] [Title of the article]. [Journal] [Year];[Volume]:[Pages]. doi:[DOI]"],
  items: [],
};

// ---- Diagnostic accuracy (STARD 2015) -----------------------------------------------------

const STARD: Item[] = [
  { id: "1", text: "Title or abstract identifies a diagnostic accuracy study and gives at least one accuracy measure (such as sensitivity, specificity, predictive values or AUC)." },
  { id: "2", text: "Structured abstract (see STARD for Abstracts)." },
  { id: "3", text: "Scientific and clinical background, including the intended use and clinical role of the index test." },
  { id: "4", text: "Study objectives and hypotheses." },
  { id: "5", text: "Whether data collection was planned before the index test and reference standard were done (prospective) or after (retrospective)." },
  { id: "6", text: "Eligibility criteria." },
  { id: "7", text: "On what basis potentially eligible participants were identified (symptoms, earlier tests, registry)." },
  { id: "8", text: "Where and when potentially eligible participants were identified (setting, location, dates)." },
  { id: "9", text: "Whether participants formed a consecutive, random or convenience series." },
  { id: "10a", text: "Index test described in enough detail to allow replication." },
  { id: "10b", text: "Reference standard described in enough detail to allow replication." },
  { id: "11", text: "Rationale for choosing the reference standard, if alternatives exist." },
  { id: "12a", text: "Definition of and rationale for index test positivity cut-offs or categories, prespecified or exploratory." },
  { id: "12b", text: "Definition of and rationale for reference standard positivity cut-offs or categories, prespecified or exploratory." },
  { id: "13a", text: "Whether clinical information and reference standard results were available to those doing or reading the index test." },
  { id: "13b", text: "Whether clinical information and index test results were available to those assessing the reference standard." },
  { id: "14", text: "Methods for estimating or comparing measures of diagnostic accuracy." },
  { id: "15", text: "How indeterminate index test or reference standard results were handled." },
  { id: "16", text: "How missing data on the index test and reference standard were handled." },
  { id: "17", text: "Any analyses of variability in diagnostic accuracy, prespecified or exploratory." },
  { id: "18", text: "Intended sample size and how it was determined." },
  { id: "19", text: "Flow of participants, using a diagram." },
  { id: "20", text: "Baseline demographic and clinical characteristics of participants." },
  { id: "21a", text: "Distribution of severity of disease in those with the target condition." },
  { id: "21b", text: "Distribution of alternative diagnoses in those without the target condition." },
  { id: "22", text: "Time interval and any clinical interventions between index test and reference standard." },
  { id: "23", text: "Cross-tabulation of index test results by reference standard results." },
  { id: "24", text: "Estimates of diagnostic accuracy and their precision (such as 95% confidence intervals)." },
  { id: "25", text: "Any adverse events from doing the index test or the reference standard." },
  { id: "26", text: "Study limitations, including sources of potential bias, statistical uncertainty and generalisability." },
  { id: "27", text: "Implications for practice, including the intended use and clinical role of the index test." },
  { id: "28", text: "Registration number and name of registry." },
  { id: "29", text: "Where the full study protocol can be accessed." },
  { id: "30", text: "Sources of funding and other support; role of funders." },
];

const diagnostic: Template = {
  key: "stard", name: "Diagnostic accuracy study", short: "Diagnostic", guideline: "STARD 2015",
  cite: "Bossuyt PM, Reitsma JB, Bruns DE, et al. STARD 2015: an updated list of essential items for reporting diagnostic accuracy studies. BMJ 2015;351:h5527.",
  items: STARD,
  sections: [
    TITLE("diagnostic accuracy study", ["1"]),
    ABSTRACT(["2"], "Of [n] participants, [n] ([%]) had [target condition] by [reference standard]. [Index test] had a sensitivity of [%] (95% CI [low–high]) and a specificity of [%] (95% CI [low–high])."),
    INTRO(["3", "4"], ["[Index test] is a [type of test] that [how it works], and could be used [intended use and clinical role, e.g. triage, replacement, add-on] in [setting].", "Its accuracy [has not been assessed / is uncertain] when [performed by whom, in what setting]."]),
    { key: "design", title: "Study design and setting", group: "Methods", target: 150,
      guide: "Say whether the study was planned before testing (prospective) or used existing records (retrospective), and where and when it took place.",
      starters: ["We conducted a [prospective / retrospective] diagnostic accuracy study at [setting], [description of the facility and population served], in [district, country].", "Data were [collected for this study / extracted from routine records] between [start date] and [end date]."],
      items: ["5", "8"] },
    { key: "participants", title: "Participants", group: "Methods", target: 150,
      guide: "Give the eligibility criteria, how people came to be tested, and whether they were a consecutive, random or convenience series.",
      starters: ["We included [consecutive / all / a convenience sample of] [population] who [presented with / were referred for / were screened for] [reason] at [setting].", "We excluded [group] because [reason].", "Potentially eligible participants were identified from [symptoms, earlier test results, register]."],
      items: ["6", "7", "9"] },
    { key: "tests", title: "Index test and reference standard", group: "Methods", target: 300,
      guide: "Describe both tests well enough for someone to repeat them: product, sample, who did it, how results were read, the positivity threshold, and whether readers knew the other result.",
      starters: ["The index test was [test name, manufacturer], which [how it works]. It was performed on [sample type] by [who, with what training] and read [how and after how long].", "A result was considered positive when [cut-off or category], as [prespecified by the manufacturer / defined before analysis / explored in the analysis].", "The reference standard was [test], performed at [laboratory] by [who]. We chose it because [rationale].", "Those reading the index test [were / were not] aware of [clinical information / the reference standard result]. Those assessing the reference standard [were / were not] aware of the index test result.", "The median interval between the index test and the reference standard was [time], and [no treatment was started / describe interventions] in between."],
      items: ["10a", "10b", "11", "12a", "12b", "13a", "13b", "22"] },
    { key: "analysis", title: "Statistical analysis", group: "Methods", target: 250,
      guide: "Say how accuracy was estimated, how indeterminate and missing results were handled, any subgroup analyses, and how the sample size was set.",
      starters: ["We calculated sensitivity, specificity, positive and negative predictive values [and likelihood ratios] with [Wilson / exact] 95% confidence intervals.", "Indeterminate results were [counted as positive / counted as negative / excluded and reported], and participants with missing results were [handling].", "We [prespecified / explored] differences in accuracy by [subgroup].", "We aimed to include [n] participants, to estimate sensitivity of [expected %] with a 95% CI half-width of [precision], assuming a prevalence of [%]. [Or: The sample size was set by the period of available records.]", "Analyses were done in NDUVEX [version] [and other software]."],
      items: ["14", "15", "16", "17", "18"] },
    { key: "flow", title: "Participants", group: "Results", target: 200,
      guide: "Report the flow from eligible to analysed, with reasons for exclusion, and describe the participants. A flow diagram is expected.",
      starters: ["Of [n] potentially eligible [participants], [n] received the index test and [n] received the reference standard (Figure 1).", "[n] were excluded because [reasons].", "The median age was [value] ([IQR]), and [n] ([%]) were [sex or other key characteristic] (Table 1)."],
      items: ["19", "20"] },
    { key: "accuracy", title: "Test results and accuracy", group: "Results", target: 300,
      guide: "Give the 2×2 table (index test by reference standard), the accuracy estimates with 95% CIs, the severity and alternative diagnoses, and any adverse events.",
      starters: ["[n] ([%]) participants had [target condition] by the reference standard. Among them, [severity distribution]. Among those without it, [alternative diagnoses].", "Table 2 cross-tabulates the index test against the reference standard.", "Sensitivity was [%] (95% CI [low–high]) and specificity was [%] (95% CI [low–high]). The positive predictive value was [%] (95% CI [low–high]) and the negative predictive value was [%] (95% CI [low–high]).", "[n] index test results were indeterminate. [No / n] adverse events were recorded."],
      items: ["21a", "21b", "23", "24", "25"] },
    DISCUSSION(["26", "27"]),
    CONCLUSION,
    DECLARATIONS(["28", "29", "30"]),
    REFERENCES,
  ],
};

// ---- Observational studies (STROBE) -------------------------------------------------------

const STROBE: Item[] = [
  { id: "1a", text: "Design named with a commonly used term in the title or abstract." },
  { id: "1b", text: "Informative and balanced summary of what was done and found in the abstract." },
  { id: "2", text: "Scientific background and rationale." },
  { id: "3", text: "Specific objectives, including any prespecified hypotheses." },
  { id: "4", text: "Key elements of study design presented early in the paper." },
  { id: "5", text: "Setting, locations and relevant dates (recruitment, exposure, follow-up, data collection)." },
  { id: "6", text: "Eligibility criteria, and sources and methods of selecting participants (and follow-up, or cases and controls, where relevant)." },
  { id: "7", text: "All outcomes, exposures, predictors, potential confounders and effect modifiers clearly defined, with diagnostic criteria." },
  { id: "8", text: "Data sources and methods of measurement for each variable, and comparability across groups." },
  { id: "9", text: "Efforts to address potential sources of bias." },
  { id: "10", text: "How the study size was arrived at." },
  { id: "11", text: "How quantitative variables were handled, and which groupings were chosen and why." },
  { id: "12", text: "Statistical methods, including control of confounding, subgroups and interactions, missing data, loss to follow-up or sampling, and sensitivity analyses." },
  { id: "13", text: "Numbers of individuals at each stage, reasons for non-participation, and a flow diagram." },
  { id: "14", text: "Characteristics of participants, and number with missing data for each variable (and follow-up time, for cohorts)." },
  { id: "15", text: "Numbers of outcome events or summary measures." },
  { id: "16", text: "Unadjusted and confounder-adjusted estimates with their precision; which confounders and why; category boundaries; absolute risks where useful." },
  { id: "17", text: "Other analyses done, such as subgroups, interactions and sensitivity analyses." },
  { id: "18", text: "Key results summarised with reference to the objectives." },
  { id: "19", text: "Limitations, including sources of potential bias or imprecision, with their direction and size." },
  { id: "20", text: "Cautious overall interpretation, considering objectives, limitations, multiple analyses and other evidence." },
  { id: "21", text: "Generalisability (external validity) of the results." },
  { id: "22", text: "Source of funding and role of the funders." },
];
const STROBE_CITE = "von Elm E, Altman DG, Egger M, et al. The Strengthening the Reporting of Observational Studies in Epidemiology (STROBE) statement: guidelines for reporting observational studies. Lancet 2007;370:1453–7.";

type Obs = { key: string; name: string; short: string; kind: string; design: string[]; participants: string[]; analysis: string[]; results: string[]; abstract: string };

const observational = (o: Obs): Template => ({
  key: o.key, name: o.name, short: o.short, guideline: "STROBE", cite: STROBE_CITE, items: STROBE,
  sections: [
    TITLE(o.kind, ["1a"]),
    ABSTRACT(["1b"], o.abstract),
    INTRO(["2", "3"], ["[What earlier studies found, and where], but [why that does not answer the question here] [ref]."]),
    { key: "design", title: "Study design and setting", group: "Methods", target: 150,
      guide: "Name the design early, then describe the setting, locations and the relevant dates.",
      starters: o.design, items: ["4", "5"] },
    { key: "participants", title: "Participants", group: "Methods", target: 200,
      guide: "Give eligibility criteria and how participants were selected.",
      starters: o.participants, items: ["6"] },
    { key: "variables", title: "Variables and measurement", group: "Methods", target: 250,
      guide: "Define the outcome, the exposures and the confounders, with how each was measured. Say how you limited bias.",
      starters: [
        "The primary outcome was [outcome], defined as [definition or diagnostic criteria].",
        "The main exposure was [exposure], measured by [method]. We considered [age, sex, other variables] as potential confounders, chosen [a priori from the literature / using a causal diagram].",
        "Data were obtained from [questionnaire, records, laboratory] by [who], using [tool].",
        "To reduce [selection / information] bias, we [measure taken].",
      ],
      items: ["7", "8", "9"] },
    { key: "analysis", title: "Study size and statistical analysis", group: "Methods", target: 250,
      guide: "Explain the study size, how continuous variables were handled, the statistical methods, and how missing data were handled.",
      starters: o.analysis, items: ["10", "11", "12"] },
    { key: "flow", title: "Participants", group: "Results", target: 200,
      guide: "Report numbers at each stage with reasons, and describe the participants. Show missing data for each variable.",
      starters: ["Of [n] [eligible people], [n] were included in the analysis (Figure 1); [n] were excluded because [reasons].", "The median age was [value] ([IQR]), and [n] ([%]) were [characteristic] (Table 1). Data on [variable] were missing for [n] ([%])."],
      items: ["13", "14"] },
    { key: "main", title: "Main results", group: "Results", target: 350,
      guide: "Give the outcome numbers, then unadjusted and adjusted estimates with 95% CIs. Report other analyses separately.",
      starters: o.results, items: ["15", "16", "17"] },
    DISCUSSION(["18", "19", "20", "21"]),
    CONCLUSION,
    DECLARATIONS(["22"]),
    REFERENCES,
  ],
});

const crossSectional = observational({
  key: "strobe-cs", name: "Cross-sectional study", short: "Cross-sectional", kind: "cross-sectional study",
  abstract: "Of [n] participants, [n] ([%], 95% CI [low–high]) had [outcome]. [Exposure] was associated with [outcome] (adjusted [odds / prevalence] ratio [value], 95% CI [low–high]).",
  design: ["We conducted a cross-sectional study at [setting] in [place, country] between [start date] and [end date].", "[Setting] serves [population and catchment], and [relevant services]."],
  participants: ["We included [population] who [criteria]. We excluded [group] because [reason].", "Participants were selected by [consecutive / random / cluster / convenience] sampling from [sampling frame]."],
  analysis: ["We needed [n] participants to estimate a prevalence of [expected %] with a precision of [± %] at 95% confidence[, allowing for a design effect of [value]].", "[Continuous variable] was [analysed as continuous / grouped as [categories] because [reason]].", "We estimated prevalence with [Wilson / exact] 95% confidence intervals and used [logistic / Poisson with robust errors] regression to estimate associations, adjusting for [confounders].", "Missing data were [handled by complete-case analysis / multiple imputation], and we [did a sensitivity analysis on / took sampling weights into account by] [approach].", "Analyses were done in NDUVEX [version]."],
  results: ["The prevalence of [outcome] was [%] (95% CI [low–high]); [n] of [n].", "[Outcome] was more common among [group] ([%]) than [group] ([%]) (adjusted [odds / prevalence] ratio [value], 95% CI [low–high]) (Table 2).", "In [subgroup or sensitivity] analysis, [result]."],
});

const cohort = observational({
  key: "strobe-co", name: "Cohort study", short: "Cohort", kind: "cohort study",
  abstract: "During [total follow-up] person-years, [n] participants developed [outcome] (incidence [rate] per [unit]). [Exposure] was associated with [outcome] (adjusted hazard ratio [value], 95% CI [low–high]).",
  design: ["We conducted a [prospective / retrospective] cohort study at [setting] in [place, country].", "Participants were recruited from [start] to [end] and followed until [end of follow-up or event], with visits [frequency]."],
  participants: ["We included [population] who [criteria] at baseline, and excluded those who [criteria].", "Participants were followed by [method], and those lost to follow-up were [handling]."],
  analysis: ["The study size was [set by power calculation: details / determined by the available records].", "[Continuous variable] was [handling].", "We estimated incidence rates per [unit] person-years and used [Cox / Poisson] regression to estimate the association between [exposure] and [outcome], adjusting for [confounders]. We checked [proportional hazards] by [method].", "Participants lost to follow-up were censored at [time]. Missing data were [handling], and in a sensitivity analysis we [approach].", "Analyses were done in NDUVEX [version]."],
  results: ["Over a median follow-up of [time] ([IQR]), [n] participants developed [outcome] ([rate] per [unit] person-years).", "Compared with [reference group], [exposure group] had a [higher / lower] rate of [outcome] (crude hazard ratio [value], 95% CI [low–high]; adjusted [value], 95% CI [low–high]) (Table 2).", "In [subgroup or sensitivity] analysis, [result]."],
});

const caseControl = observational({
  key: "strobe-cc", name: "Case–control study", short: "Case–control", kind: "case–control study",
  abstract: "We included [n] cases and [n] controls. [Exposure] was associated with [outcome] (adjusted odds ratio [value], 95% CI [low–high]).",
  design: ["We conducted a [matched / unmatched] case–control study at [setting] in [place, country] between [start date] and [end date]."],
  participants: ["Cases were [definition], identified from [source]. Controls were [definition], selected from [source] by [method].", "[We matched controls to cases on [variables] in a ratio of [ratio]. / Controls were not matched.]"],
  analysis: ["We needed [n] cases and [n] controls to detect an odds ratio of [value] with [power]% power at a 5% significance level, assuming [exposure %] exposure among controls.", "[Continuous variable] was [handling].", "We used [conditional / unconditional] logistic regression to estimate odds ratios for [exposure], adjusting for [confounders].", "Missing data were [handling], and in a sensitivity analysis we [approach].", "Analyses were done in NDUVEX [version]."],
  results: ["[n] ([%]) cases and [n] ([%]) controls had been exposed to [exposure].", "[Exposure] was associated with [outcome] (crude odds ratio [value], 95% CI [low–high]; adjusted [value], 95% CI [low–high]) (Table 2).", "In [subgroup or sensitivity] analysis, [result]."],
});

export const TEMPLATES: Template[] = [diagnostic, crossSectional, cohort, caseControl];

export const LIMITS = [0, 2500, 3000, 3500, 4000, 5000];
