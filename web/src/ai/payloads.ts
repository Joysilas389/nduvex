import type { DatasetProfile } from "../types";

// What each studio may send. Built from summaries only: no rows, no example values.

/** Keep quoted column names; hide any other quoted text, which may be a cell value. */
const hider = (names: Set<string>) => (s: string) =>
  s.replace(/'([^']*)'/g, (m, x: string) => (names.has(x) ? m : "'…'")).replace(/“([^”]*)”/g, (m, x: string) => (names.has(x) ? m : "“…”")).replace(/"([^"]*)"/g, (m, x: string) => (names.has(x) ? m : '"…"'));

/** The data profile as counts and types, plus the findings, without any cell values. */
export function profileSummary(p: DatasetProfile): string {
  const hideValues = hider(new Set(p.columns.map((c) => c.name)));
  const kind = (c: DatasetProfile["columns"][number]) => {
    const k = c.kinds, n = Math.max(1, c.present);
    if (c.dates && c.dates.count / n > 0.5) return "date";
    if ((k.integer + k.float) / n > 0.8) return "number";
    if (k.boolean / n > 0.8) return "yes/no";
    return "text";
  };
  const cols = p.columns.map((c) => `- ${c.name}: ${kind(c)}, ${(100 * c.missing_fraction).toFixed(1)}% missing, ${c.distinct}${c.distinct_is_exact ? "" : "+"} distinct${c.numeric ? `, range ${c.numeric.min} to ${c.numeric.max}, mean ${c.numeric.mean.toFixed(2)}` : ""}`);
  const finds = p.findings.slice(0, 40).map((f) => `- [${f.status}] ${hideValues(f.title)}${f.variables.length ? ` (columns: ${f.variables.join(", ")})` : ""}; affects ${f.rows_total} rows. Suggested next step: ${hideValues(f.next_action)}`);
  return [
    `Dataset: ${p.rows} rows, ${p.columns.length} columns. Exact duplicate rows: ${p.duplicates.duplicate_rows}.`,
    "",
    "Columns, with type, share missing and number of distinct values:",
    ...cols,
    "",
    `Automated findings (${p.findings.length}${p.findings.length > 40 ? ", first 40 shown" : ""}):`,
    ...(finds.length ? finds : ["- none"]),
  ].join("\n");
}

/** The visible results of an analysis tool: its tables, test lines and draft sentences. */
export function resultsSummary(root: HTMLElement | null): string {
  if (!root) return "";
  const parts: string[] = [];
  root.querySelectorAll<HTMLElement>("h2, h3, table, .test-line, [data-ai-result]").forEach((el) => {
    if (el.closest("table") && el.tagName !== "TABLE") return;
    const t = el.innerText.replace(/\n{3,}/g, "\n\n").trim();
    if (t && !parts.includes(t)) parts.push(t);
  });
  return parts.join("\n\n");
}
