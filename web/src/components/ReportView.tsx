import { motion } from "motion/react";
import { createPortal } from "react-dom";
import type { ColumnProfile, DatasetProfile, Finding } from "../types";
import { int, pct } from "../format";
import { docx, type Block } from "./research/docx";

// Phase 6: a data-quality report and a readiness assessment. Every score is a plain rule over
// the profile and its findings, shown beside the score, so a reader can recompute it by hand.

type Dim = { key: string; name: string; score: number; rule: string; detail: string };
export type Readiness = { score: number; verdict: "ready" | "cautions" | "not_ready"; dims: Dim[]; actions: Finding[] };

const PROBLEM = new Set(["suspicious", "confirmed_problem"]);
const colsWith = (p: DatasetProfile, cats: string[]) =>
  new Set(p.findings.filter((f) => cats.includes(f.category) && PROBLEM.has(f.status)).flatMap((f) => f.variables));

/** The readiness of a dataset for analysis, from its profile alone. */
export function readiness(p: DatasetProfile): Readiness {
  const ncol = Math.max(1, p.columns.length);
  const cells = Math.max(1, p.rows * p.columns.length);
  const missing = p.columns.reduce((a, c) => a + c.missing, 0);
  const share = (n: number) => Math.round(100 * (1 - Math.min(1, n / ncol)));
  const incons = colsWith(p, ["type_consistency"]);
  const invalid = colsWith(p, ["placeholder_value", "anomaly", "distribution"]);
  const struct = colsWith(p, ["structure", "semantic_type"]);
  const dims: Dim[] = [
    { key: "complete", name: "Completeness", score: Math.round(100 * (1 - missing / cells)), rule: "Share of cells that are not missing.", detail: `${int(missing)} of ${int(cells)} cells missing` },
    { key: "unique", name: "Uniqueness", score: Math.round(100 * (1 - p.duplicates.duplicate_rows / Math.max(1, p.rows))), rule: "Share of rows that do not exactly repeat an earlier row.", detail: `${int(p.duplicates.duplicate_rows)} duplicate rows` },
    { key: "consistent", name: "Consistency", score: share(incons.size), rule: "Share of columns with no mixed spellings or date conventions.", detail: incons.size ? `${incons.size} column(s): ${[...incons].slice(0, 4).join(", ")}` : "no column affected" },
    { key: "valid", name: "Plausibility", score: share(invalid.size), rule: "Share of columns with no suspicious placeholder values, unit groups or anomalies.", detail: invalid.size ? `${invalid.size} column(s): ${[...invalid].slice(0, 4).join(", ")}` : "no column affected" },
    { key: "structure", name: "Structure", score: share(struct.size), rule: "Share of columns with no header, spacing or format problems.", detail: struct.size ? `${struct.size} column(s): ${[...struct].slice(0, 4).join(", ")}` : "no column affected" },
  ];
  const score = Math.round(dims.reduce((a, d) => a + d.score, 0) / dims.length);
  const order = { strong: 0, moderate: 1, weak: 2, insufficient: 3 } as Record<string, number>;
  const actions = p.findings.filter((f) => PROBLEM.has(f.status)).sort((a, b) => (order[a.support] ?? 4) - (order[b.support] ?? 4) || b.rows_total - a.rows_total);
  const weakest = Math.min(...dims.map((d) => d.score));
  const verdict = score >= 90 && weakest >= 75 && !actions.some((f) => f.support === "strong") ? "ready" : score >= 75 && weakest >= 50 ? "cautions" : "not_ready";
  return { score, verdict, dims, actions };
}

const VERDICT = {
  ready: { text: "Ready for analysis", cls: "success", icon: "bi-check-circle-fill", note: "No strong problem was found. Still read the findings before you analyse." },
  cautions: { text: "Ready with cautions", cls: "warning", icon: "bi-exclamation-circle-fill", note: "Usable, but check the actions below first; they may change your results." },
  not_ready: { text: "Needs cleaning first", cls: "danger", icon: "bi-x-circle-fill", note: "Problems below are likely to bias or break an analysis. Use the cleaning plan, then check again." },
} as const;

export function kindOf(c: ColumnProfile): string {
  const k = c.kinds, n = Math.max(1, c.present);
  if (c.present === 0) return "empty";
  if (c.dates && c.dates.count / n > 0.5) return "date";
  if ((k.integer + k.float) / n > 0.8) return k.float ? "number (decimal)" : "number (whole)";
  if (k.boolean / n > 0.8) return "yes/no";
  return c.distinct <= 20 ? "category" : "text";
}
const range = (c: ColumnProfile) =>
  c.numeric ? `${c.numeric.min} to ${c.numeric.max}` : c.dates?.min && c.dates?.max ? `${c.dates.min} to ${c.dates.max}` : c.distinct <= 20 ? c.top_values.slice(0, 6).map(([v]) => v).join(", ") : `${int(c.distinct)} distinct`;

/** A data dictionary as CSV, one row per column. */
export function dictionaryCsv(p: DatasetProfile): string {
  const q = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const rows = p.columns.map((c) => [c.name, kindOf(c), String(c.present), String(c.missing), (100 * c.missing_fraction).toFixed(1), `${c.distinct}${c.distinct_is_exact ? "" : "+"}`, range(c), ""].map(q).join(","));
  return ["column,type,present,missing,missing_percent,distinct,range_or_values,description", ...rows].join("\n") + "\n";
}

function blocks(p: DatasetProfile, r: Readiness, log: string): Block[] {
  const b: Block[] = [
    { kind: "title", text: `Data quality report: ${p.source.name}` },
    { kind: "p", text: `${int(p.rows)} rows and ${p.columns.length} columns. File fingerprint blake3 ${p.source.fingerprint}. Produced by ${p.run.engine} ${p.run.engine_version} on ${new Date().toISOString().slice(0, 10)}, on the researcher's own device.` },
    { kind: "h1", text: "Readiness" },
    { kind: "p", text: `${VERDICT[r.verdict].text}: overall score ${r.score} of 100. ${VERDICT[r.verdict].note}` },
    ...r.dims.map((d) => ({ kind: "p" as const, text: `${d.name}: ${d.score} of 100 (${d.detail}). ${d.rule}` })),
    { kind: "h1", text: "Actions before analysis" },
    ...(r.actions.length ? r.actions.map((f, i) => ({ kind: "p" as const, text: `${i + 1}. ${f.title} (${f.support} evidence${f.rows_total ? `, ${int(f.rows_total)} rows` : ""}). ${f.next_action}` })) : [{ kind: "p" as const, text: "None." }]),
    { kind: "h1", text: "Data dictionary" },
    ...p.columns.map((c) => ({ kind: "p" as const, text: `${c.name}: ${kindOf(c)}; ${pct(c.missing_fraction)} missing; ${range(c)}.` })),
  ];
  if (log) b.push({ kind: "h1", text: "Cleaning log" }, ...log.split("\n").filter((l) => l.trim() && !l.startsWith("NDUVEX")).map((l) => ({ kind: "p" as const, text: l.trim() })));
  b.push({ kind: "h1", text: "Method" }, { kind: "p", text: "Each score is a share: of cells that are not missing, of rows that are not exact duplicates, and of columns free of suspicious consistency, plausibility or structure findings. The overall score is their mean. Ready needs an overall score of at least 90, no dimension below 75 and no problem with strong evidence; below 75 overall, or any dimension below 50, needs cleaning first. Findings are flags for investigation, not confirmed errors." });
  return b;
}

function Paper({ bl }: { bl: Block[] }) {
  return (
    <div className="ms-print" aria-hidden="true">
      {bl.map((x, i) => x.kind === "title" ? <h1 key={i}>{x.text}</h1> : x.kind === "h1" ? <h2 key={i}>{x.text}</h2> : <p key={i}>{x.text}</p>)}
    </div>
  );
}

export function ReportView({ p, log, openFinding }: { p: DatasetProfile; log: string; openFinding: (id: string) => void }) {
  const r = readiness(p);
  const v = VERDICT[r.verdict];
  const save = (b: Blob, name: string) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(b);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const base = p.source.name.replace(/\.[^.]+$/, "");
  const tone = (s: number) => (s >= 90 ? "success" : s >= 75 ? "warning" : "danger");

  return (
    <div className="row g-4">
      <div className="col-lg-5">
        <motion.div className={`card shadow-sm border-${v.cls}-subtle`} initial={{ opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }}>
          <div className="card-body">
            <div className="d-flex align-items-center gap-3 mb-3">
              <div className={`readiness-ring text-${v.cls}`} style={{ ["--p" as string]: r.score }} role="img" aria-label={`Readiness ${r.score} of 100`}>
                <span className="fs-3 fw-bold num text-body">{r.score}</span>
              </div>
              <div>
                <div className={`fw-bold fs-5 text-${v.cls}-emphasis`}><i className={`bi ${v.icon} me-1`} />{v.text}</div>
                <div className="small text-body-secondary">{v.note}</div>
              </div>
            </div>
            {r.dims.map((d, i) => (
              <div key={d.key} className="mb-2" title={d.rule}>
                <div className="d-flex justify-content-between small"><span className="fw-semibold">{d.name}</span><span className="num">{d.score}</span></div>
                <div className="progress" style={{ height: 6 }} role="progressbar" aria-label={d.name} aria-valuenow={d.score} aria-valuemin={0} aria-valuemax={100}>
                  <motion.div className={`progress-bar bg-${tone(d.score)}`} initial={{ width: 0 }} animate={{ width: `${d.score}%` }} transition={{ delay: 0.1 + i * 0.06, duration: 0.5 }} />
                </div>
                <div className="small text-body-tertiary text-break">{d.detail}</div>
              </div>
            ))}
            <details className="small mt-3"><summary className="text-primary">How these scores are worked out</summary>
              <ul className="mt-2 ps-3 mb-0">{r.dims.map((d) => <li key={d.key}><strong>{d.name}:</strong> {d.rule}</li>)}
                <li>Overall is the mean. Ready needs at least 90 overall, no dimension under 75 and no problem with strong evidence. Under 75 overall, or any dimension under 50, needs cleaning first.</li></ul>
            </details>
          </div>
        </motion.div>
        <div className="d-flex flex-wrap gap-2 mt-3">
          <button className="btn btn-primary btn-sm" onClick={() => window.print()}><i className="bi bi-printer me-1" />Print or PDF</button>
          <button className="btn btn-outline-primary btn-sm" onClick={() => save(docx(blocks(p, r, log)), `${base}.quality-report.docx`)}><i className="bi bi-file-earmark-word me-1" />Word</button>
          <button className="btn btn-outline-primary btn-sm" onClick={() => save(new Blob([dictionaryCsv(p)], { type: "text/csv" }), `${base}.data-dictionary.csv`)}><i className="bi bi-filetype-csv me-1" />Data dictionary</button>
        </div>
      </div>

      <div className="col-lg-7">
        <h2 className="h5 fw-bold">Actions before analysis</h2>
        {r.actions.length === 0 ? <div className="alert alert-light border small"><i className="bi bi-check2-circle me-1" />No finding needs investigation.</div> : (
          <ol className="list-group list-group-numbered mb-4">
            {r.actions.slice(0, 12).map((f) => (
              <li key={f.id} className="list-group-item d-flex gap-2">
                <div className="ms-1 flex-grow-1 min-w-0">
                  <button className="btn btn-link p-0 text-start fw-semibold text-break" onClick={() => openFinding(f.id)}>{f.title}</button>
                  <div className="small text-body-secondary">{f.next_action}</div>
                </div>
                <span className={`badge align-self-start ${f.support === "strong" ? "text-bg-danger" : "text-bg-light border"}`}>{f.support}</span>
              </li>
            ))}
            {r.actions.length > 12 && <li className="list-group-item small text-body-secondary">and {r.actions.length - 12} more in Findings</li>}
          </ol>
        )}

        <h2 className="h5 fw-bold">Data dictionary</h2>
        <div className="table-responsive">
          <table className="table table-sm small align-middle">
            <thead><tr><th>Column</th><th>Type</th><th className="text-end">Missing</th><th>Range or values</th></tr></thead>
            <tbody>
              {p.columns.map((c) => (
                <tr key={c.name}><td className="fw-semibold text-break">{c.name}</td><td>{kindOf(c)}</td><td className="text-end num">{pct(c.missing_fraction)}</td><td className="text-break">{range(c)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {createPortal(<Paper bl={blocks(p, r, log)} />, document.body)}
    </div>
  );
}
