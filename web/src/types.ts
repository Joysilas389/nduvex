// Mirrors the JSON produced by nduvex-core (DatasetProfile).

export type Support = "insufficient" | "weak" | "moderate" | "strong";
export type Status = "observation" | "unusual" | "suspicious" | "confirmed_problem" | "undetermined";
export interface Evidence { label: string; value: unknown }
export interface Histogram { edges: number[]; counts: number[]; exact: boolean; below: number; above: number }
export interface NumericSummary {
  count: number; mean: number; std_dev: number; min: number; max: number;
  p01: number; p05: number; q1: number; median: number; q3: number; p95: number; p99: number;
  mad: number; skewness: number; excess_kurtosis: number; zeros: number; negatives: number;
  integer_valued: number; distinct: number; distinct_is_exact: boolean; quantiles_exact: boolean;
  strictly_increasing: boolean; histogram: Histogram;
}
export interface DateSummary { count: number; min: string; max: string; median: string; layouts: Record<string, number>; histogram: Histogram }
export interface ColumnProfile {
  index: number; name: string; physical_type: string; rows: number; present: number; missing: number;
  missing_fraction: number; missing_by_token: Record<string, number>;
  kinds: { integer: number; float: number; boolean: number; date: number; text: number };
  distinct: number; distinct_is_exact: boolean; top_values: [string, number][]; shapes: [string, number][];
  text_length: [number, number] | null; leading_zero_numerals: number; whitespace_padded: number;
  numeric: NumericSummary | null; dates: DateSummary | null;
  text_examples: { row: number; value: string }[];
}
export interface Finding {
  id: string; category: string; status: Status; title: string; variables: string[];
  rows: number[]; rows_total: number;
  method: { id: string; version: string; parameters: Record<string, unknown>; approximate: boolean };
  evidence: Evidence[]; support: Support; support_rationale: string;
  alternative_explanations: string[]; limitations: string[]; next_action: string;
}
export interface Correlations {
  columns: string[]; pearson: (number | null)[]; spearman: (number | null)[]; n: number[];
  sample: { rows: number; of: number; exact: boolean };
}
export interface DatasetProfile {
  source: { name: string; format: string; size_bytes: number; fingerprint: string; delimiter: string | null; raw_text_columns: boolean };
  rows: number; columns: ColumnProfile[];
  duplicates: { duplicate_rows: number; groups: number; examples: [number, number][] };
  findings: Finding[];
  preview: (string | null)[][];
  missing_matrix: { bucket_rows: number; buckets: number; fractions: number[][] };
  correlations: Correlations;
  markers: Markers;
  discovery: Discovery;
  reading: Reading;
  run: { engine: string; engine_version: string; batches: number; elapsed_ms: number; parallel: boolean };
}

/** How a column behaves, measured from its values (not a type label). */
export interface ColumnBehaviour {
  column: string; quantitative_share: number; dated: boolean; uniqueness: number;
  grouping: boolean; index_like: boolean; resolution: number | null;
}
export type RelationKind = "determines" | "identity" | "copy" | "order" | "missing_depends_on" | "shifts_with";
export interface Relationship {
  kind: RelationKind; statement: string; columns: string[]; holds: number; null_holds: number; measure: string;
  checked_rows: number; violations: number; violation_rows: number[]; evidence: Evidence[]; approximate: boolean;
}
export interface AnomalousRow { row: number; score: number; drivers: { column: string; value: string; position: number; typical: string; weight: number }[] }
export interface AnomalyReport {
  features: string[]; trees: number; subsample: number; threshold: number; scored_rows: number; above: number;
  histogram: number[]; top: AnomalousRow[]; median_score: number;
}
export interface ColumnGroup { columns: string[]; mean_abs_rho: number; min_abs_rho: number; critical_rho: number }
export interface Pattern { pattern: string; coverage: number; count: number; examples: string[] }
export interface ColumnPatterns { column: string; values: number; distinct_seen: number; truncated: boolean; patterns: Pattern[] }
export interface Spike {
  column: string; value: number; value_text: string; count: number; fitted_count: number; expected: number; p_value: number;
  distinct_values: number; isolated: boolean; neighbours: number; window: number; resolution: number; rows: number[]; fitted_on_sample: boolean;
}
export interface Separation {
  column: string; log_scale: boolean; cut: number; lower_median: number; upper_median: number; ratio: number | null;
  normalised_gap: number; p_value: number; minority_upper: boolean; minority_count: number; majority_count: number; rows: number[];
}
export interface OutsideValues { column: string; in_form: number; outside: number; tokens: [string, number][]; patterns: Pattern[]; rows: number[] }
export interface Disagreement { row: number; value: string; predicted: string; error: number | null }
export interface Suggestion { row: number; predicted: string; low: number | null; high: number | null; probability: number | null }
/** A model that predicts one column from the rest of its row (masked-cell prediction). */
export interface ColumnModel {
  column: string; kind: "number" | "label"; log_scale: boolean; features: [string, number][];
  beats_baseline: number; model_error: number; baseline_error: number; calibration_rows: number;
  threshold: number; tail_start: number; tail_shape: number; tail_scale: number; range: number;
  scored_rows: number; beyond: number; expected_beyond: number; p_value: number; significant: boolean;
  disagreements: Disagreement[]; rows: number[]; missing_cells: number; suggestions: Suggestion[];
  gaps_by_design?: string | null;
}
export interface Discovery {
  models?: ColumnModel[];
  behaviour: ColumnBehaviour[]; relationships: Relationship[]; anomalies: AnomalyReport | null; groups: ColumnGroup[];
  patterns: ColumnPatterns[]; spikes: Spike[]; separations: Separation[]; outside: OutsideValues[]; sample_rows: number; rows: number;
}
export interface Markers { learned: { token: string; columns: Record<string, number> }[]; rows_read: number }
export interface Reading { paragraphs: { heading: string; sentences: { text: string; findings: string[] }[] }[] }

export type EngineMessage =
  | { type: "progress"; stage: "reading" | "profiling" | "discovering"; done: number; total: number; rows: number; unit: string }
  | { type: "done"; profile: DatasetProfile; ms: number; bytes: number }
  | { type: "error"; message: string };

// ---------------------------------------------------------------- analytics
export interface NumStats { n: number; missing: number; unreadable: number; mean: number | null; sd: number | null; median: number | null; q1: number | null; q3: number | null; min: number | null; max: number | null }
export interface StatTest { name: string; statistic: number | null; df: number[]; p: number }
export interface Effect { name: string; estimate: number | null; low: number | null; high: number | null }
export type CompareRow =
  | { kind: "number"; column: string; display: "mean_sd" | "median_iqr"; skewed: boolean; overall: NumStats; groups: NumStats[]; edges: number[]; counts: number[][]; test: StatTest | null; other: StatTest | null; effect: Effect | null; p_holm: number | null; warning: string | null }
  | { kind: "label"; column: string; levels: string[]; counts: number[][]; missing: number[]; test: StatTest | null; effect: Effect | null; p_holm: number | null; warning: string | null };
export interface Comparison { group: string; groups: { label: string; n: number }[]; missing_group: number; rows_read: number; rows: CompareRow[] }
export type SampleDesign =
  | { design: "one_proportion"; p: number; margin: number; confidence: number; population: number | null }
  | { design: "one_mean"; sd: number; margin: number; confidence: number; population: number | null }
  | { design: "two_proportions"; p1: number; p2: number; alpha: number; power: number; ratio: number }
  | { design: "two_means"; sd: number; difference: number; alpha: number; power: number; ratio: number };
export type SampleSizeSpec = SampleDesign & { design_effect: number; non_response: number };
export interface SampleSizeResult { base: number; groups: number[]; total: number; formula: string; steps: string[] }
export interface RegTerm { name: string; column: string; level: string | null; estimate: number; se: number; statistic: number; p: number; low: number; high: number; odds_ratio: [number, number, number] | null }
export interface Regression { model: "linear" | "logistic"; outcome: string; event: string | null; reference: [string, string][]; n: number; dropped: number; terms: RegTerm[]; robust: boolean; fit: [string, number][]; iterations: number; warnings: string[] }
export interface Dist { n: number; mean: number; sd: number; ci_low: number; ci_high: number; min: number; q1: number; median: number; q3: number; max: number; whisker_low: number; whisker_high: number; outliers: number[]; outliers_total: number; hist: number[]; density: number[] }
export interface ChartFit { group: number | null; n: number; slope: number; intercept: number; r: number; p: number }
export type ChartData =
  | { shape: "numbers"; value: string; category_axis: string | null; categories: string[]; edges: number[]; grid: number[]; panels: { category: string | null; group: number; dist: Dist }[] }
  | { shape: "counts"; label: string; levels: string[]; counts: number[][] }
  | { shape: "scatter"; x: string; y: string; points: [number, number, number][]; sampled: boolean; total: number; fits: ChartFit[] }
  | { shape: "series"; date: string; value: string | null; period: string; periods: string[]; values: (number | null)[][]; n: number[][] };
export interface ChartResult { groups: string[]; group_by: string | null; rows_used: number; rows_left_out: number; data: ChartData }
export interface PTest { name: string; statistic_name: string; statistic: number; df?: number; p: number; note: string }
export type PairedResult =
  | { kind: "numbers"; first_mean: number; second_mean: number; first_sd: number; second_sd: number; mean_diff: number; sd_diff: number; ci: [number, number]; median_diff: number; dz: number; pairs: [number, number][]; t: PTest; wilcoxon: PTest; lead: "t" | "wilcoxon" }
  | { kind: "labels"; levels: string[]; counts: number[][]; agreement: number; kappa: number; kappa_ci: [number, number]; mcnemar?: PTest };
export interface Paired { first: string; second: string; n: number; rows_left_out: number; result: PairedResult; warnings: string[] }
export interface KMStep { t: number; at_risk: number; events: number; censored: number; s: number; lo: number; hi: number }
export interface KMCurve { group: string; n: number; events: number; expected: number; median: number | null; median_ci: [number | null, number | null]; steps: KMStep[] }
export interface Survival { time_label: string; event: string; event_values: string[]; event_levels: [string, number][]; group_by: string | null; curves: KMCurve[]; logrank?: PTest; n: number; rows_left_out: number; warnings: string[] }
export interface EpiMeasure { key: string; name: string; value: number; lo: number; hi: number; percent: boolean }
export interface Epi {
  mode: "association" | "diagnostic"; exposure: string; outcome: string; exposed: string[]; cases: string[];
  exposure_levels: [string, number][]; outcome_levels: [string, number][]; table: [[number, number], [number, number]]; n: number; rows_left_out: number;
  measures: EpiMeasure[]; tests: PTest[]; strata_by: string | null; strata: { name: string; table: [[number, number], [number, number]]; odds_ratio: EpiMeasure; risk_ratio: EpiMeasure }[]; adjusted: EpiMeasure[]; warnings: string[];
}
