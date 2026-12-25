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
  family?: "Primary studies" | "Reviews and protocols" | "Other papers";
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
  guide: "Press Cite in any section to cite a paper from your library; those references are built for you when you export, in the style you choose. Papers not in the library go here, one per line, cited in the text as [1], [2]. Check every reference against the original source; never cite a paper you have not read.",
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

// ---- Randomised trial (CONSORT 2025) -------------------------------------------------------

const CONSORT: Item[] = [
  { id: "1a", text: "Title says the study is a randomised trial." },
  { id: "1b", text: "Structured abstract covering design, methods, results and conclusions." },
  { id: "2", text: "Trial registry name, registration number and date." },
  { id: "3", text: "Where the protocol and statistical analysis plan can be found." },
  { id: "4", text: "Whether and how de-identified participant data, code and other materials will be shared." },
  { id: "5a", text: "Funding sources and the funders' role in design, conduct, analysis and reporting." },
  { id: "5b", text: "Financial and other conflicts of interest of the authors." },
  { id: "6", text: "Scientific background and why the trial was needed." },
  { id: "7", text: "Specific objectives about benefits and harms." },
  { id: "8", text: "How patients or the public were involved in design, conduct or reporting." },
  { id: "9", text: "Trial design (parallel, crossover, cluster and so on), allocation ratio and framework (superiority, equivalence, non-inferiority)." },
  { id: "10", text: "Important changes to the trial after it began, with reasons." },
  { id: "11", text: "Settings and locations where data were collected." },
  { id: "12a", text: "Eligibility criteria for participants." },
  { id: "12b", text: "Eligibility criteria for sites and for the people delivering the interventions, if relevant." },
  { id: "13", text: "Intervention and comparator described in enough detail to replicate, including how and when given." },
  { id: "14", text: "Prespecified primary and secondary outcomes: what was measured, how and when." },
  { id: "15", text: "How harms were defined and assessed." },
  { id: "16a", text: "How the sample size was determined." },
  { id: "16b", text: "Any interim analyses and rules for stopping." },
  { id: "17a", text: "Who generated the random allocation sequence and how." },
  { id: "17b", text: "Type of randomisation and any restriction, such as blocking or stratification." },
  { id: "18", text: "How allocation was concealed until assignment." },
  { id: "19", text: "Who enrolled participants and who assigned them to groups." },
  { id: "20a", text: "Who was blinded after assignment (participants, carers, assessors, analysts)." },
  { id: "20b", text: "How blinding was achieved and how similar the interventions were, if relevant." },
  { id: "21a", text: "Statistical methods used to compare groups for each outcome." },
  { id: "21b", text: "Which participants were included in each analysis, and whether by original assigned group." },
  { id: "21c", text: "How missing data were handled." },
  { id: "21d", text: "Methods for any additional analyses, such as subgroup or sensitivity analyses." },
  { id: "22a", text: "For each group, how many were randomised, received the intervention and were analysed (a flow diagram is strongly advised)." },
  { id: "22b", text: "Losses and exclusions after randomisation, with reasons." },
  { id: "23a", text: "Dates of recruitment and follow-up." },
  { id: "23b", text: "Why the trial ended or was stopped, if relevant." },
  { id: "24a", text: "How the intervention and comparator were actually delivered." },
  { id: "24b", text: "Care given alongside the trial interventions in each group." },
  { id: "25", text: "Baseline characteristics of each group (a table)." },
  { id: "26", text: "For each outcome, numbers analysed, results per group and the effect estimate with its precision." },
  { id: "27", text: "All harms or unintended effects in each group." },
  { id: "28", text: "Any other analyses done, saying which were prespecified." },
  { id: "29", text: "Interpretation consistent with the results, weighing benefits and harms." },
  { id: "30", text: "Limitations, including sources of bias, imprecision and generalisability." },
];

const trial: Template = {
  key: "consort", name: "Randomised trial", short: "Trial", guideline: "CONSORT 2025", family: "Primary studies",
  cite: "Hopewell S, Chan AW, Collins GS, et al. CONSORT 2025 statement: updated guideline for reporting randomised trials. PLoS Med 2025;22(4):e1004587.",
  items: CONSORT,
  sections: [
    TITLE("randomised controlled trial", ["1a"]),
    ABSTRACT(["1b"], "[n] participants were randomised ([n] to [intervention], [n] to [comparator]). [Primary outcome] occurred in [n] ([%]) and [n] ([%]) (risk difference [value], 95% CI [low–high]). [Main harm result]."),
    INTRO(["6", "7"], ["Whether [intervention] [improves outcome] compared with [comparator] in [population] is uncertain [ref]."]),
    { key: "design", title: "Trial design and setting", group: "Methods", target: 200,
      guide: "Name the design and allocation ratio, the registration and protocol, any changes after the start, and where the trial ran. Say how patients or the public were involved.",
      starters: ["We did a [parallel-group / cluster / crossover] randomised trial with [1:1] allocation at [sites] in [country], testing [superiority / non-inferiority].", "The trial was registered with [registry] ([number]) on [date], and the protocol and analysis plan are available at [location].", "After the trial began, we [change], because [reason].", "[Patients / community members] helped to [shape the question / choose outcomes / review materials]."],
      items: ["2", "3", "8", "9", "10", "11"] },
    { key: "participants", title: "Participants and interventions", group: "Methods", target: 300,
      guide: "Eligibility for participants (and sites or providers if relevant), then each intervention in enough detail to repeat it.",
      starters: ["We included [population] who [criteria], and excluded those who [criteria].", "Participants in the [intervention] group received [what, dose, by whom, how often, for how long].", "The [comparator] group received [what], given [how]."],
      items: ["12a", "12b", "13"] },
    { key: "outcomes", title: "Outcomes and sample size", group: "Methods", target: 250,
      guide: "Define the primary and secondary outcomes and harms, with timing. Then the sample size calculation and any interim analysis.",
      starters: ["The primary outcome was [outcome], measured [how] at [time].", "Secondary outcomes were [outcomes]. Harms were [defined / recorded] by [method].", "We needed [n] participants to detect [difference] with [power]% power at a two-sided 5% significance level, allowing for [%] loss to follow-up."],
      items: ["14", "15", "16a", "16b"] },
    { key: "randomisation", title: "Randomisation and blinding", group: "Methods", target: 200,
      guide: "How the sequence was made, concealed and implemented, and who was blinded.",
      starters: ["[Person or system] generated the allocation sequence using [method], in blocks of [size] stratified by [factors].", "Allocation was concealed by [sealed opaque envelopes / central web system] until [moment].", "[Participants / outcome assessors / analysts] were unaware of group assignment; [who] could not be blinded because [reason]."],
      items: ["17a", "17b", "18", "19", "20a", "20b"] },
    { key: "analysis", title: "Statistical analysis", group: "Methods", target: 250,
      guide: "How groups were compared, who was analysed, how missing data were handled, and which further analyses were prespecified.",
      starters: ["We analysed participants in the groups to which they were randomised. We estimated [risk difference / ratio] with 95% CIs using [method].", "Missing outcome data were handled by [method], with a sensitivity analysis using [approach].", "Prespecified subgroup analyses were by [factors]."],
      items: ["21a", "21b", "21c", "21d"] },
    { key: "flow", title: "Participant flow and recruitment", group: "Results", target: 200,
      guide: "Numbers at each stage per group, losses with reasons, recruitment dates, and what was actually delivered.",
      starters: ["Between [date] and [date], we screened [n] people and randomised [n] (Figure 1).", "[n] in the [intervention] group and [n] in the [comparator] group were lost to follow-up, mainly because [reasons].", "[%] of the [intervention] group received the full intervention; [concomitant care]."],
      items: ["22a", "22b", "23a", "23b", "24a", "24b", "25"] },
    { key: "main", title: "Outcomes and harms", group: "Results", target: 350,
      guide: "For each outcome, the result in each group and the effect estimate with 95% CI. Then harms, then other analyses.",
      starters: ["[Primary outcome] occurred in [n/N] ([%]) in the [intervention] group and [n/N] ([%]) in the [comparator] group ([measure] [value], 95% CI [low–high]) (Table 2).", "[Harm] was reported in [n] ([%]) and [n] ([%]) participants.", "In [prespecified / post hoc] analysis, [result]."],
      items: ["26", "27", "28"] },
    DISCUSSION(["29", "30"]),
    CONCLUSION,
    DECLARATIONS(["4", "5a", "5b"]),
    REFERENCES,
  ],
};

// ---- Systematic review (PRISMA 2020) -------------------------------------------------------

const PRISMA: Item[] = [
  { id: "1", text: "Title identifies the report as a systematic review." },
  { id: "2", text: "Structured abstract (see the PRISMA 2020 for Abstracts checklist)." },
  { id: "3", text: "Rationale in the context of existing knowledge." },
  { id: "4", text: "Explicit objectives or questions." },
  { id: "5", text: "Inclusion and exclusion criteria and how studies were grouped for synthesis." },
  { id: "6", text: "Every database, register, website and other source searched, with the date each was last searched." },
  { id: "7", text: "Full search strategies for all sources, including filters and limits." },
  { id: "8", text: "How studies were selected: how many reviewers, whether independent, any automation tools." },
  { id: "9", text: "How data were collected from reports: how many reviewers, whether independent, how data were confirmed." },
  { id: "10a", text: "Outcomes for which data were sought, and how results were chosen when several were available." },
  { id: "10b", text: "Other variables collected (participants, interventions, funding) and assumptions about missing or unclear information." },
  { id: "11", text: "Methods and tools for assessing risk of bias in included studies." },
  { id: "12", text: "Effect measures for each outcome (such as risk ratio or mean difference)." },
  { id: "13a", text: "How studies were chosen for each synthesis." },
  { id: "13b", text: "Any preparation of data for synthesis, such as handling missing statistics or conversions." },
  { id: "13c", text: "Methods for tabulating or showing results of individual studies and syntheses." },
  { id: "13d", text: "Synthesis methods with rationale; for meta-analysis, the model and how heterogeneity was measured." },
  { id: "13e", text: "Methods for exploring causes of heterogeneity (subgroups, meta-regression)." },
  { id: "13f", text: "Sensitivity analyses of the synthesised results." },
  { id: "14", text: "How the risk of bias from missing results (reporting bias) was assessed." },
  { id: "15", text: "How certainty in the body of evidence was assessed (for example GRADE)." },
  { id: "16a", text: "Results of searching and selection, from records found to studies included, ideally with a flow diagram." },
  { id: "16b", text: "Studies that seemed eligible but were excluded, with reasons." },
  { id: "17", text: "Each included study cited with its characteristics." },
  { id: "18", text: "Risk of bias assessment for each included study." },
  { id: "19", text: "For each study and outcome, summary statistics per group and an effect estimate with precision." },
  { id: "20a", text: "For each synthesis, the characteristics and risk of bias of contributing studies." },
  { id: "20b", text: "Results of all statistical syntheses, with summary estimate, precision and heterogeneity." },
  { id: "20c", text: "Results of any investigation of heterogeneity." },
  { id: "20d", text: "Results of sensitivity analyses." },
  { id: "21", text: "Risk of bias from missing results for each synthesis." },
  { id: "22", text: "Certainty of evidence for each important outcome." },
  { id: "23a", text: "Interpretation of results in the context of other evidence." },
  { id: "23b", text: "Limitations of the evidence included." },
  { id: "23c", text: "Limitations of the review process." },
  { id: "23d", text: "Implications for practice, policy and future research." },
  { id: "24a", text: "Registration name and number, or a statement that the review was not registered." },
  { id: "24b", text: "Where the protocol can be found, or that none was prepared." },
  { id: "24c", text: "Amendments to registration or protocol." },
  { id: "25", text: "Sources of support and the role of funders." },
  { id: "26", text: "Competing interests of review authors." },
  { id: "27", text: "Which data, code and materials are publicly available and where." },
];

const SEARCH = (items: string[]): Section => ({
  key: "search", title: "Information sources and search", group: "Methods", target: 200,
  guide: "List every source searched with the date of the last search, and give the full strategy for at least one database (put the rest in a supplement). A librarian's help is worth stating.",
  starters: ["We searched [MEDLINE via PubMed, Embase, CINAHL, African Index Medicus, Google Scholar] from [inception / year] to [date], with no [language / date] limits.", "We also searched [trial registers, grey literature, reference lists of included studies] and contacted [experts / authors].", "The strategy combined terms for [concept 1], [concept 2] and [concept 3] (Supplementary Table [n]); it was [developed with / peer reviewed by] [a librarian]."],
  items,
});

const systematic: Template = {
  key: "prisma", name: "Systematic review or meta-analysis", short: "Systematic review", guideline: "PRISMA 2020", family: "Reviews and protocols",
  cite: "Page MJ, McKenzie JE, Bossuyt PM, et al. The PRISMA 2020 statement: an updated guideline for reporting systematic reviews. BMJ 2021;372:n71.",
  items: PRISMA,
  sections: [
    TITLE("systematic review [and meta-analysis]", ["1"]),
    ABSTRACT(["2"], "We included [n] studies ([n] participants). The pooled [measure] was [value] (95% CI [low–high]; I² [%]). Certainty of evidence was [high / moderate / low / very low]."),
    INTRO(["3", "4"], ["Previous reviews [found / did not address] [point] [ref], and [what has changed since]."]),
    { key: "eligibility", title: "Protocol and eligibility criteria", group: "Methods", target: 200,
      guide: "Say where the protocol is registered, then the criteria, often framed as population, intervention or exposure, comparator, outcomes and study designs.",
      starters: ["The protocol was registered in PROSPERO ([number]) [and published [ref]]. [Changes from the protocol: describe / none].", "We included [designs] of [population] that [assessed exposure / intervention] compared with [comparator] and reported [outcomes].", "We excluded [types] because [reason]."],
      items: ["5", "24a", "24b", "24c"] },
    SEARCH(["6", "7"]),
    { key: "selection", title: "Selection and data collection", group: "Methods", target: 200,
      guide: "Who screened and extracted, whether independently, how disagreements were resolved, and what data were taken.",
      starters: ["Two reviewers ([initials]) independently screened titles and abstracts, then full texts, using [tool]; disagreements were resolved by [discussion / a third reviewer].", "[One reviewer extracted / Two reviewers independently extracted] [variables] using a piloted form, and [the second checked / authors were contacted for] [missing data]."],
      items: ["8", "9", "10a", "10b"] },
    { key: "bias", title: "Risk of bias and certainty", group: "Methods", target: 150,
      guide: "Name the tool for each design, who applied it, and how certainty was graded.",
      starters: ["Two reviewers independently assessed risk of bias with [RoB 2 / ROBINS-I / QUADAS-2 / Newcastle–Ottawa / JBI tool].", "We graded certainty of evidence for each main outcome with GRADE.", "We assessed reporting bias by [funnel plots and Egger's test when ten or more studies were pooled / approach]."],
      items: ["11", "14", "15"] },
    { key: "synthesis", title: "Synthesis methods", group: "Methods", target: 250,
      guide: "Effect measures, which studies went into each synthesis, the model and heterogeneity statistics, and subgroup and sensitivity analyses. If no meta-analysis, say how results were summarised instead.",
      starters: ["We expressed results as [risk ratios / mean differences / proportions] with 95% CIs.", "We pooled studies with [random-effects (REML) / fixed-effect] meta-analysis and measured heterogeneity with I² and τ².", "Where pooling was not appropriate, we summarised results using [synthesis without meta-analysis (SWiM) / vote counting by direction of effect].", "We explored heterogeneity by [subgroups], and tested robustness by [excluding high risk-of-bias studies]."],
      items: ["12", "13a", "13b", "13c", "13d", "13e", "13f"] },
    { key: "flow", title: "Study selection and characteristics", group: "Results", target: 250,
      guide: "From records found to studies included (a PRISMA flow diagram), excluded near-misses, then what the included studies were like and their risk of bias.",
      starters: ["The search found [n] records; after removing [n] duplicates and screening, we assessed [n] full texts and included [n] studies (Figure 1).", "[n] studies that seemed eligible were excluded because [reason] (Supplementary Table [n]).", "The studies were done in [countries] between [years], and enrolled [range] participants (Table 1). [n] were at high risk of bias, mainly because of [domain]."],
      items: ["16a", "16b", "17", "18"] },
    { key: "main", title: "Results of syntheses", group: "Results", target: 400,
      guide: "For each outcome: how many studies, the pooled estimate with 95% CI and heterogeneity, then subgroup, sensitivity and reporting-bias results and the GRADE certainty.",
      starters: ["[n] studies ([n] participants) reported [outcome]. The pooled [measure] was [value] (95% CI [low–high]; I² [%]) (Figure 2).", "[Subgroup or sensitivity] analysis [changed / did not change] the estimate ([value], 95% CI [low–high]).", "Certainty of evidence was [level], downgraded for [reasons] (Table 3)."],
      items: ["19", "20a", "20b", "20c", "20d", "21", "22"] },
    { ...DISCUSSION(["23a", "23b", "23c", "23d"]), starters: ["This review of [n] studies found that [key result, with estimate and certainty].", "Our findings [agree / differ] with [earlier review] [ref], probably because [reason].", "The evidence is limited by [limitation of the studies].", "The review process was limited by [limitation of our methods].", "[Implication for practice or policy]. Future studies should [specific gap]."] },
    CONCLUSION,
    DECLARATIONS(["25", "26", "27"]),
    REFERENCES,
  ],
};

// ---- Scoping review (PRISMA-ScR) -----------------------------------------------------------

const SCR: Item[] = [
  { id: "1", text: "Title identifies the report as a scoping review." },
  { id: "2", text: "Structured summary: background, objectives, eligibility, sources, charting, results and conclusions." },
  { id: "3", text: "Rationale in the context of what is already known, and why a scoping approach suits the question." },
  { id: "4", text: "Questions and objectives, with their key elements (such as population, concept and context)." },
  { id: "5", text: "Whether a protocol exists, where it can be found, and registration details." },
  { id: "6", text: "Characteristics of sources used as eligibility criteria, with rationale." },
  { id: "7", text: "All information sources searched and the date of the most recent search." },
  { id: "8", text: "Full electronic search strategy for at least one database." },
  { id: "9", text: "How sources of evidence were screened and selected." },
  { id: "10", text: "How data were charted: forms, whether independent or in duplicate, how data were confirmed." },
  { id: "11", text: "All variables charted and any assumptions made." },
  { id: "12", text: "If critical appraisal was done, the methods used and how the results were used (optional for scoping reviews)." },
  { id: "13", text: "How the charted data were handled and summarised." },
  { id: "14", text: "Number of sources screened, assessed and included, with reasons for exclusion, ideally in a flow diagram." },
  { id: "15", text: "Characteristics of each source for which data were charted." },
  { id: "16", text: "Critical appraisal results, if done." },
  { id: "17", text: "For each source, the charted data relevant to the questions." },
  { id: "18", text: "Summary of the charted results as they relate to the questions." },
  { id: "19", text: "Summary of the main results, the main concepts and evidence, and their relevance to key groups." },
  { id: "20", text: "Limitations of the scoping review process." },
  { id: "21", text: "Overall interpretation for the questions, with implications and next steps." },
  { id: "22", text: "Sources of funding and the funders' role." },
];

const scoping: Template = {
  key: "scr", name: "Scoping review", short: "Scoping review", guideline: "PRISMA-ScR", family: "Reviews and protocols",
  cite: "Tricco AC, Lillie E, Zarin W, et al. PRISMA Extension for Scoping Reviews (PRISMA-ScR): checklist and explanation. Ann Intern Med 2018;169(7):467-73.",
  items: SCR,
  sections: [
    TITLE("scoping review", ["1"]),
    { ...ABSTRACT(["2"], "We included [n] sources, published between [years], mostly from [regions]. Most studied [concept] among [population], using [designs]. Gaps included [gaps]."), guide: "A structured summary: Background, Objectives, Eligibility, Sources, Charting, Results, Conclusions. Write it last." },
    INTRO(["3", "4"], ["The evidence on [concept] is [scattered / varied in design / not yet mapped] [ref], so a scoping review suits the question better than a systematic review.", "Our questions were: [question 1]; [question 2]."]),
    { key: "eligibility", title: "Protocol and eligibility", group: "Methods", target: 200,
      guide: "Point to the protocol, then the criteria framed as population, concept and context, with the source types included.",
      starters: ["We followed the JBI method for scoping reviews and a protocol [registered at Open Science Framework / published] ([identifier]).", "Population: [who]. Concept: [what]. Context: [where, which settings].", "We included [primary studies, reviews, guidelines, grey literature] published in [languages] from [year] to [year]."],
      items: ["5", "6"] },
    SEARCH(["7", "8"]),
    { key: "selection", title: "Selection and charting", group: "Methods", target: 200,
      guide: "How sources were screened, how the charting form was built and tested, what was charted, and whether appraisal was done.",
      starters: ["Two reviewers independently screened [titles and abstracts, then full texts] in [tool], resolving disagreements by [method].", "We charted [author, year, country, population, concept, design, key findings] using a form piloted on [n] sources.", "[We did not appraise sources, in line with scoping review guidance. / We appraised sources with [tool] to describe, not exclude, them.]"],
      items: ["9", "10", "11", "12"] },
    { key: "synthesis", title: "Summarising the evidence", group: "Methods", target: 120,
      guide: "How the charted data were grouped and presented: counts, tables, maps, themes.",
      starters: ["We summarised the charted data with counts and percentages, and grouped findings into [categories] by [basic content analysis / thematic grouping].", "Results are presented in tables and [an evidence map / figures] by [dimension]."],
      items: ["13"] },
    { key: "flow", title: "Sources of evidence", group: "Results", target: 200,
      guide: "From records found to sources included (a flow diagram), then what the sources were like.",
      starters: ["Of [n] records found, [n] were screened in full and [n] were included (Figure 1).", "Most sources were [type] ([n], [%]) from [region], published after [year] (Table 1)."],
      items: ["14", "15", "16"] },
    { key: "main", title: "Results by question", group: "Results", target: 400,
      guide: "Answer each question in turn with what the sources show, using counts rather than effect estimates.",
      starters: ["[Question 1]: [n] sources described [concept]; the most common [feature] was [value] ([n] sources).", "[Question 2]: [summary of what was found], while [gap] was rarely studied ([n] sources)."],
      items: ["17", "18"] },
    { ...DISCUSSION(["19", "20", "21"]), starters: ["This scoping review mapped [n] sources on [concept] and found [main pattern].", "Evidence was concentrated in [areas] and sparse for [gaps].", "Our review was limited by [limitation of the process, such as language limits or a single database].", "Future work should [specific next step, such as a systematic review on a narrower question or primary research on a gap]."] },
    CONCLUSION,
    DECLARATIONS(["22"]),
    REFERENCES,
  ],
};

// ---- Scoping review protocol (PRISMA-P, with JBI guidance) ---------------------------------

const PRISMAP: Item[] = [
  { id: "1a", text: "Title identifies the report as a protocol for a (scoping) review." },
  { id: "1b", text: "If the protocol updates an earlier review, say so." },
  { id: "2", text: "Registry name and number, if registered." },
  { id: "3a", text: "Names, affiliations and contact details of authors, with the corresponding author." },
  { id: "3b", text: "What each author contributed and who guarantees the review." },
  { id: "4", text: "If this amends an earlier protocol, what changed; otherwise how changes will be recorded." },
  { id: "5a", text: "Sources of financial or other support." },
  { id: "5b", text: "Names of funders or sponsors." },
  { id: "5c", text: "Role of funders or sponsors in developing the protocol." },
  { id: "6", text: "Rationale in the context of what is already known." },
  { id: "7", text: "The question or objectives, with their key elements (for scoping reviews: population, concept, context)." },
  { id: "8", text: "Eligibility criteria: source characteristics and report characteristics (years, language, status)." },
  { id: "9", text: "All planned information sources, with planned dates of coverage." },
  { id: "10", text: "Draft search strategy for at least one database, with limits, so it could be repeated." },
  { id: "11a", text: "How records and data will be managed through the review." },
  { id: "11b", text: "How sources will be selected at each stage, with numbers of reviewers." },
  { id: "11c", text: "How data will be charted or extracted, including piloting and verification." },
  { id: "12", text: "All variables to be charted, with any planned assumptions." },
  { id: "13", text: "Main and additional outcomes or concepts to be mapped, with rationale." },
  { id: "14", text: "Whether and how sources will be appraised (optional in scoping reviews)." },
  { id: "15a", text: "How charted data will be summarised and presented." },
  { id: "15b", text: "Any planned grouping or categorising of the data." },
  { id: "15c", text: "Any further planned analysis." },
  { id: "15d", text: "For systematic reviews, the planned approach if quantitative pooling is not done." },
  { id: "16", text: "Any planned assessment of meta-bias (mainly for systematic reviews)." },
  { id: "17", text: "How confidence in the body of evidence will be judged, if at all." },
];

const scopingProtocol: Template = {
  key: "prisma-p", name: "Scoping or systematic review protocol", short: "Review protocol", guideline: "PRISMA-P", family: "Reviews and protocols",
  cite: "Moher D, Shamseer L, Clarke M, et al. Preferred reporting items for systematic review and meta-analysis protocols (PRISMA-P) 2015 statement. Syst Rev 2015;4:1. For scoping reviews, also: Peters MDJ, Marnie C, Tricco AC, et al. Updated methodological guidance for the conduct of scoping reviews. JBI Evid Synth 2020;18(10):2119-26.",
  items: PRISMAP,
  sections: [
    TITLE("scoping review protocol", ["1a", "1b"]),
    { key: "abstract", title: "Abstract", target: 250, guide: "Objective, introduction, inclusion criteria, methods. Written in the future tense: nothing has been found yet.",
      starters: ["Objective: This scoping review will [map / describe] [concept] among [population] in [context].", "Introduction: [Why the map is needed, in one or two sentences.]", "Inclusion criteria: [Population, concept, context, source types].", "Methods: We will search [databases] from [year]. Two reviewers will screen sources and chart data independently. Results will be presented as [tables, maps, narrative summary]."],
      items: [] },
    INTRO(["6", "7"], ["A preliminary search of [MEDLINE, the Cochrane Library, JBI Evidence Synthesis, OSF] on [date] found [no current or planned review on this topic / reviews that [limitation]]."]),
    { key: "eligibility", title: "Review questions and eligibility", group: "Methods", target: 250,
      guide: "State the questions, then the criteria for participants, concept, context and types of sources. Future tense throughout.",
      starters: ["This review will answer: [question 1]; [question 2].", "Participants: we will include sources on [who]. Concept: [what will be mapped]. Context: [settings, countries].", "Types of sources: [primary studies of any design, reviews, guidelines, theses, grey literature] in [languages] from [year] onwards, because [reason]."],
      items: ["8", "13"] },
    { key: "search", title: "Search strategy", group: "Methods", target: 200,
      guide: "A three-step search (initial limited search, full search, reference lists), the sources and a draft strategy for one database (in an appendix).",
      starters: ["We will follow a three-step search: an initial search of [two databases] to find index terms, a full search of all sources, then checking reference lists of included sources.", "We will search [MEDLINE (PubMed), Embase, CINAHL, Scopus, African Journals Online] and grey literature in [sources], from [year] to the search date.", "A draft MEDLINE strategy is in Appendix [n]; it was developed with [a librarian]."],
      items: ["9", "10"] },
    { key: "selection", title: "Source selection and data charting", group: "Methods", target: 250,
      guide: "How records will be managed and screened, by how many reviewers, how the charting form will be piloted, and what will be charted.",
      starters: ["Records will be imported into [Rayyan / Covidence / EndNote] and duplicates removed.", "After a pilot on [n] sources, two reviewers will independently screen titles and abstracts, then full texts, against the criteria. Disagreements will be resolved by [discussion / a third reviewer]. Reasons for exclusion at full text will be recorded.", "Data will be charted with a form piloted on [n] sources and revised as needed, recording [author, year, country, population, concept, design, key findings].", "[Sources will not be critically appraised, consistent with scoping review guidance. / Sources will be appraised with [tool] to describe their quality.]"],
      items: ["11a", "11b", "11c", "12", "14"] },
    { key: "synthesis", title: "Data analysis and presentation", group: "Methods", target: 150,
      guide: "How results will be summarised: counts, tables, charts, narrative, and the planned categories.",
      starters: ["Results will be reported with a PRISMA-ScR flow diagram, tables of source characteristics, and a narrative summary for each question.", "Data will be grouped by [categories], and [basic qualitative content analysis] will be used for [text data]."],
      items: ["15a", "15b", "15c", "15d", "16", "17"] },
    { key: "declarations", title: "Registration, funding and authors", target: 150,
      guide: "Registration, author contributions and support. Say how amendments will be recorded.",
      starters: ["The protocol is registered at [Open Science Framework / PROSPERO] ([identifier]). Amendments will be dated and reported in the final review.", "Author contributions: [initials] conceived the review; [initials] drafted the protocol; all authors approved it. [Initials] is the guarantor.", "Funding: [funder, grant number / none]. The funder [had no role / role] in the protocol.", "Competing interests: [none / declare]."],
      items: ["2", "3a", "3b", "4", "5a", "5b", "5c"] },
    REFERENCES,
  ],
};

// ---- Case report (CARE) --------------------------------------------------------------------

const CARE: Item[] = [
  { id: "1", text: "Title says it is a case report and names the main diagnosis or intervention." },
  { id: "2", text: "Two to five keywords for the main elements of the case." },
  { id: "3", text: "Abstract: what is new, the main symptoms and findings, diagnoses and interventions, outcomes, and the main lesson." },
  { id: "4", text: "Introduction summarising why the case matters, with references." },
  { id: "5", text: "De-identified patient information: demographics, main concerns, history, relevant past interventions." },
  { id: "6", text: "Relevant findings from the examination." },
  { id: "7", text: "Timeline of important dates and events." },
  { id: "8", text: "Diagnostic assessment: tests, challenges, reasoning, differential diagnosis and prognosis." },
  { id: "9", text: "Therapeutic interventions: types, how given, and any changes with reasons." },
  { id: "10", text: "Follow-up and outcomes, including adherence, tolerability and adverse events." },
  { id: "11", text: "Discussion: strengths and limitations, relevant literature, rationale for conclusions, main lessons." },
  { id: "12", text: "The patient's perspective, where possible." },
  { id: "13", text: "Statement that informed consent was obtained from the patient or guardian." },
];

const caseReport: Template = {
  key: "care", name: "Case report", short: "Case report", guideline: "CARE", family: "Other papers",
  cite: "Gagnier JJ, Kienle G, Altman DG, et al. The CARE guidelines: consensus-based clinical case reporting guideline development. Glob Adv Health Med 2013;2(5):38-43.",
  items: CARE,
  sections: [
    { ...TITLE("case report", ["1", "2"]), starters: ["[Unusual presentation, diagnosis or outcome] in a [age]-[sex] [patient description] with [condition]: a case report", "Keywords: [keyword 1]; [keyword 2]; [keyword 3]"] },
    { key: "abstract", title: "Abstract", target: 200, guide: "Background (what is new), case presentation, conclusions (the lesson).",
      starters: ["Background: [What this case adds that is not already known.]", "Case presentation: A [age]-[sex] presented with [symptoms]. [Key findings] led to a diagnosis of [diagnosis]. [Treatment] was given, and [outcome].", "Conclusions: [The main lesson for clinicians.]"], items: ["3"] },
    { ...INTRO(["4"], []), target: 250, starters: ["[Condition] is [rare / usually presents as] [ref].", "We report [what is unusual about this case] because [why clinicians should know]."] },
    { key: "patient", title: "Patient information and findings", group: "Methods", target: 250,
      guide: "Leave out anything that could identify the patient: no names, initials, exact dates, or hospital numbers. Use ages and relative times.",
      starters: ["A [age]-[sex] [occupation or relevant context] presented to [type of facility] with [main concerns] for [duration].", "[Relevant medical, family and social history, and earlier treatment.]", "On examination, [findings]."],
      items: ["5", "6"] },
    { key: "timeline", title: "Timeline", group: "Methods", target: 120,
      guide: "Key events in order, in relative time (day 1, week 3) rather than calendar dates.",
      starters: ["Day [n]: [event]. Day [n]: [event]. Month [n]: [event]."], items: ["7"] },
    { key: "diagnosis", title: "Diagnostic assessment", group: "Methods", target: 250,
      guide: "Tests and results, the differential diagnosis and how it was narrowed, difficulties met, and prognosis.",
      starters: ["[Tests] showed [results] (reference range [range]).", "The differential diagnosis included [conditions]; [condition] was excluded because [reason].", "Diagnosis was [delayed / complicated] by [challenge, such as test availability or cost]."],
      items: ["8"] },
    { key: "treatment", title: "Interventions", group: "Methods", target: 200,
      guide: "What was given, dose, route and duration, and any change with its reason.",
      starters: ["The patient received [treatment, dose, route, duration].", "On day [n], [treatment] was changed to [new treatment] because [reason]."], items: ["9"] },
    { key: "main", title: "Follow-up and outcomes", group: "Results", target: 200,
      guide: "Outcomes as judged by the clinician and the patient, tests at follow-up, adherence and any adverse events.",
      starters: ["At [time] of follow-up, [clinical outcome and test results].", "[Adherence and how it was assessed]. [Adverse events / none were observed]."], items: ["10"] },
    { ...DISCUSSION(["11"]), target: 500, starters: ["This case shows that [main lesson].", "Similar cases have been reported in [settings] [ref]; this one differs in [way].", "This report is limited by [limitation, such as a single case or missing tests]. It cannot show that [intervention] caused [outcome].", "Clinicians should [practical take-away]."] },
    { key: "perspective", title: "Patient perspective", target: 100, guide: "In the patient's or carer's own words where they agree, about their experience.",
      starters: ["[The patient / The child's mother] said: \"[their words]\"."], items: ["12"] },
    { ...DECLARATIONS(["13"]), starters: ["Consent: Written informed consent for publication was obtained from [the patient / the parent or guardian].", "Funding: [None / funder].", "Competing interests: [None / declare].", "Author contributions: [initials] managed the patient; [initials] wrote the first draft. All authors approved the final version."] },
    REFERENCES,
  ],
};

// ---- Qualitative study (SRQR) --------------------------------------------------------------

const SRQR: Item[] = [
  { id: "1", text: "Concise title naming the topic and identifying the study as qualitative, or saying the approach (for example ethnography, grounded theory)." },
  { id: "2", text: "Abstract with the key elements of the study in the journal's format." },
  { id: "3", text: "Problem formulation: what is known and why the problem matters." },
  { id: "4", text: "Purpose of the study and the research question." },
  { id: "5", text: "Qualitative approach and research paradigm, with rationale." },
  { id: "6", text: "Researcher characteristics and reflexivity: how the researchers' backgrounds and relationships could shape the research." },
  { id: "7", text: "Context: setting and site, and the factors that matter for the study." },
  { id: "8", text: "Sampling strategy: how and why participants, documents or events were chosen, and when sampling stopped (for example saturation)." },
  { id: "9", text: "Ethical approval and how consent, confidentiality and other ethical issues were handled." },
  { id: "10", text: "Data collection methods, including timing, iteration and any changes in response to findings." },
  { id: "11", text: "Data collection instruments and technologies (interview guide, recorders), and whether they changed during the study." },
  { id: "12", text: "Number and relevant characteristics of participants, documents or events." },
  { id: "13", text: "How data were processed: transcription, data entry, management, de-identification." },
  { id: "14", text: "How data were analysed: who coded, the process for building themes, the approach used." },
  { id: "15", text: "Techniques used to enhance trustworthiness and credibility (for example member checking, audit trail, triangulation)." },
  { id: "16", text: "Main findings (themes, interpretations), possibly linked to theory." },
  { id: "17", text: "Evidence such as quotes or field notes that supports the findings." },
  { id: "18", text: "How findings relate to earlier work, their implications and transferability, and what they contribute." },
  { id: "19", text: "Trustworthiness and limits of the findings." },
  { id: "20", text: "Potential conflicts of interest and how they were managed." },
  { id: "21", text: "Funding sources and the funders' role." },
];

const qualitative: Template = {
  key: "srqr", name: "Qualitative study", short: "Qualitative", guideline: "SRQR", family: "Primary studies",
  cite: "O'Brien BC, Harris IB, Beckman TJ, Reed DA, Cook DA. Standards for reporting qualitative research: a synthesis of recommendations. Acad Med 2014;89(9):1245-51.",
  items: SRQR,
  sections: [
    TITLE("qualitative study", ["1"]),
    ABSTRACT(["2"], "We interviewed [n] [participants]. [n] themes emerged: [theme 1], [theme 2] and [theme 3]."),
    INTRO(["3", "4"], ["Little is known about how [group] [experience / understand / make decisions about] [topic] in [setting] [ref]."]),
    { key: "design", title: "Approach and researchers", group: "Methods", target: 200,
      guide: "Name the approach and paradigm and why it fits. Then who the researchers are and how their position might shape the work.",
      starters: ["We used a [descriptive qualitative / phenomenological / grounded theory / ethnographic] approach within a [constructivist / interpretivist] paradigm, because [reason].", "Interviews were done by [role, training, language], who [had / had no] prior relationship with participants. [How the team reflected on their influence, such as a reflexive journal]."],
      items: ["5", "6"] },
    { key: "participants", title: "Setting and sampling", group: "Methods", target: 200,
      guide: "The setting, how participants were chosen and approached, and when sampling stopped. Ethics and consent.",
      starters: ["The study took place at [setting] in [place], which [relevant context].", "We used [purposive / maximum variation / snowball] sampling to include [groups], and stopped recruiting when [no new codes emerged in [n] consecutive interviews].", "The study was approved by [committee] ([reference]). Participants gave [written / recorded verbal] consent, and [how confidentiality was protected]."],
      items: ["7", "8", "9"] },
    { key: "collection", title: "Data collection", group: "Methods", target: 200,
      guide: "Methods, instruments, language, length and recording, and any changes to the guide as the study went on.",
      starters: ["We held [in-depth interviews / focus group discussions] in [language] between [month year] and [month year], lasting [range] minutes.", "A semi-structured guide (Supplementary file [n]) covered [topics]; after [n] interviews we added questions on [topic].", "Interviews were audio-recorded, transcribed verbatim, translated into English by [whom] and checked by [method]. Names were removed from transcripts."],
      items: ["10", "11", "13"] },
    { key: "analysis", title: "Analysis and trustworthiness", group: "Methods", target: 200,
      guide: "Who coded and how, how themes were built, the software used, and what was done to make the findings trustworthy.",
      starters: ["We used [reflexive thematic analysis (Braun and Clarke) / framework analysis / constant comparison] [ref]. [Two researchers] coded [all / the first [n]] transcripts independently and agreed a codebook.", "Codes were grouped into themes through [process], using [NVivo / Atlas.ti / manual coding].", "To strengthen trustworthiness we used [member checking / peer debriefing / an audit trail / triangulation across data sources]."],
      items: ["14", "15"] },
    { key: "flow", title: "Participants", group: "Results", target: 150,
      guide: "How many took part and what they were like, without detail that could identify anyone.",
      starters: ["[n] [participants] took part ([n] interviews, [n] focus groups). Their ages ranged from [range] years, and [characteristics] (Table 1)."],
      items: ["12"] },
    { key: "main", title: "Themes", group: "Results", target: 600,
      guide: "Each theme with a short explanation and one or two quotes that show it. Label quotes with role and number, never names.",
      starters: ["Theme 1: [name]. [What the theme captures, and how common or varied it was.]", "\"[Quote]\" ([role], [participant number])", "Theme 2: [name]. [Explanation, including views that differed.]"],
      items: ["16", "17"] },
    { ...DISCUSSION(["18", "19"]), starters: ["This study found that [group] [main interpretation].", "This [extends / differs from] [earlier work] [ref], possibly because [reason].", "Our findings may transfer to [similar settings], but [limitation, such as who did not take part or interviewer influence].", "For practice, [implication]. Future work should [next step]."] },
    CONCLUSION,
    DECLARATIONS(["20", "21"]),
    REFERENCES,
  ],
};

const tripodTemplate: Template = {
  key: "tripod",
  name: "Clinical AI / ML prediction model",
  short: "Clinical AI/ML",
  guideline: "TRIPOD+AI",
  cite: "Collins GS, Moons KGM, Dhiman P, et al. TRIPOD+AI statement: updated guidance for reporting clinical prediction models that use regression or machine learning methods. BMJ 2024;385:e078378.",
  items: [
    { id: "1", text: "Identify the study as developing and/or evaluating a multivariable clinical prediction model (AI/ML)." },
    { id: "2", text: "Structured abstract reporting objectives, data source, predictors, model validation, AUROC (95% CI), calibration, and conclusions." },
    { id: "3a", text: "Explain the clinical context and rationale for developing or evaluating the prediction model." },
    { id: "4", text: "Describe the study design, source of data, setting, and eligibility criteria." },
    { id: "6", text: "Clearly define the outcome predicted and the candidate predictors, including blinding/timing." },
    { id: "9", text: "Describe how missing data and preprocessing were handled without data leakage." },
    { id: "12", text: "Specify model type, hyperparameter tuning, cross-validation/splitting, discrimination, calibration, and clinical utility (DCA)." },
    { id: "18", text: "Report participant flow, outcome prevalence, and baseline characteristics (Table 1)." },
    { id: "20", text: "Report model discrimination (AUROC 95% CI, AUPRC), calibration (Brier, plot), operating thresholds, DCA, and feature importance (Table 2, Figures 1–2)." },
    { id: "23", text: "Discuss limitations, fairness/bias, clinical utility, and need for external validation." },
  ],
  sections: [
    TITLE("clinical prediction model study (TRIPOD+AI)", ["1"]),
    ABSTRACT(["2"], "Among [N] participants ([n] events, [%]), the 5-fold cross-validated L2 logistic regression model achieved an AUROC of [val] (95% CI [low–high]), AUPRC of [val], and Brier score of [val]."),
    INTRO(["3a"], ["Accurate risk prediction of [outcome] in [population] is needed to guide [clinical decision].", "Existing approaches have limited [accuracy / accessibility / calibration] in [setting]."]),
    { key: "data", title: "Source of data and participants", group: "Methods", target: 200,
      guide: "Describe the cohort source, setting, eligibility criteria, and de-identification.",
      starters: ["We conducted a retrospective clinical prediction model development and internal validation study following the TRIPOD+AI reporting guideline."],
      items: ["4"] },
    { key: "predictors", title: "Outcome and predictors", group: "Methods", target: 220,
      guide: "Define the binary/clinical target outcome, candidate de-identified predictors, and missing-data handling.",
      starters: ["The primary prediction target was [outcome definition]. Direct identifiers and administrative columns were excluded prior to modeling."],
      items: ["6", "9"] },
    { key: "modeling", title: "Model development and validation", group: "Methods", target: 280,
      guide: "Detail leak-free stratified 5-fold cross-validation, algorithms compared, discrimination (AUROC 95% CI, AUPRC), calibration (Brier, calibration plot), and Decision Curve Analysis.",
      starters: ["All preprocessing (imputation and z-score standardization) was fitted strictly within each training fold of stratified 5-fold cross-validation to prevent data leakage."],
      items: ["12"] },
    { key: "cohort", title: "Cohort characteristics", group: "Results", target: 220,
      guide: "Report cohort size, outcome prevalence, and baseline characteristics (Table 1, Figure 1).",
      starters: ["A total of [N] de-identified records were analysed, with [n] ([%]) positive events (Table 1, Figure 1)."],
      items: ["18"] },
    { key: "performance", title: "Model performance and explainability", group: "Results", target: 420,
      guide: "Report out-of-fold AUROC (95% CI), AUPRC, Brier score, Sensitivity, Specificity, PPV, NPV, F1, MCC, DCA net benefit, and top standardized predictors (Table 2, Figure 2).",
      starters: ["Across stratified 5-fold cross-validation, L2-regularized logistic regression achieved an out-of-fold AUROC of [val] (95% CI [low–high]) and Brier score of [val] (Table 2, Figure 2)."],
      items: ["20"] },
    { ...DISCUSSION(["23"]), starters: ["In this TRIPOD+AI clinical prediction study, we developed and internally validated an interpretable machine-learning model for [outcome].", "Key limitations include [single-centre cohort / need for prospective external validation]."] },
    CONCLUSION,
    DECLARATIONS(["23"]),
    REFERENCES,
  ],
};

export const TEMPLATES: Template[] = [
  { ...tripodTemplate, family: "Primary studies" }, { ...diagnostic, family: "Primary studies" }, { ...crossSectional, family: "Primary studies" }, { ...cohort, family: "Primary studies" }, { ...caseControl, family: "Primary studies" },
  trial, qualitative, systematic, scoping, scopingProtocol, caseReport,
];
export const FAMILIES = ["Primary studies", "Reviews and protocols", "Other papers"] as const;


export const LIMITS = [0, 2500, 3000, 3500, 4000, 5000];
