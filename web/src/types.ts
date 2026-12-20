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
