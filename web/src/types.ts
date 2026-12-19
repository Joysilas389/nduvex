// Mirrors the JSON produced by nduvex-core (DatasetProfile).

export type Support = "insufficient" | "weak" | "moderate" | "strong";
export type Status = "observation" | "unusual" | "suspicious" | "confirmed_problem" | "undetermined";
export type VariableKind =
  | "empty" | "constant" | "identifier" | "numeric_code" | "binary" | "categorical" | "categorical_code"
  | "ordinal_score" | "count" | "continuous_measurement" | "proportion" | "percentage" | "date" | "free_text" | "mixed";

export interface Evidence { label: string; value: unknown }
export interface Candidate { kind: VariableKind; support: Support; evidence: Evidence[] }
export interface Semantic {
  candidates: Candidate[];
  name_hints: { token: string; suggests: string }[];
  unit_hint: string | null;
  unresolved: string[];
}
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
  text_examples: { row: number; value: string }[]; semantic: Semantic | null;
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
  run: { engine: string; engine_version: string; batches: number; elapsed_ms: number; parallel: boolean };
}

export type EngineMessage =
  | { type: "progress"; stage: "reading" | "profiling" | "analysing"; done: number; total: number; rows: number; unit: string }
  | { type: "done"; profile: DatasetProfile; ms: number; bytes: number }
  | { type: "error"; message: string };
