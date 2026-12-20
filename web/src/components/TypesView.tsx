import { motion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import type { ColumnProfile, DatasetProfile } from "../types";
import { runTask } from "../engine/analyse";
import { int, pct } from "../format";
import type { CleanLog } from "./CleanView";

// Phase 2: the typed view. Each column is cast to the type the researcher accepts; cells that do
// not parse become missing in the typed column and keep their raw text in <column>__raw.

type Kind = "number" | "integer" | "date" | "boolean" | "category" | "text";
type Cast = { column: string; kind: Kind; present: number; parsed: number; failed: number; ambiguous: number; failures: [string, number][] };
type Typed = { rows: number; columns: Cast[]; data: string | null };

const KINDS: { k: Kind; name: string }[] = [
  { k: "number", name: "Number (decimal)" },
  { k: "integer", name: "Whole number" },
  { k: "date", name: "Date" },
  { k: "boolean", name: "Yes / no" },
  { k: "category", name: "Category" },
  { k: "text", name: "Text or ID" },
];

/** The type NDUVEX would choose, from how the values behave. */
export function guessKind(c: ColumnProfile, indexLike: boolean): Kind {
  const k = c.kinds, n = Math.max(1, c.present);
  if (c.present === 0 || indexLike) return "text";
  if (c.dates && c.dates.count / n > 0.5) return "date";
  if ((k.integer + k.float) / n > 0.8) return k.float ? "number" : c.leading_zero_numerals ? "text" : "integer";
  if (k.boolean / n > 0.8) return "boolean";
  const vals = c.top_values.map(([v]) => v.trim().toLowerCase());
  if (c.distinct <= 3 && vals.length && vals.every((v) => ["yes", "no", "y", "n", "true", "false"].includes(v))) return "boolean";
  return c.distinct <= 30 ? "category" : "text";
}

function save(b: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(b);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function TypesView({ p, file, onApply }: { p: DatasetProfile; file: File | null; onApply?: (f: File, log: CleanLog) => void }) {
  const initial = useMemo(() => {
    const idx = new Set((p.discovery?.behaviour ?? []).filter((b) => b.index_like).map((b) => b.column));
    return Object.fromEntries(p.columns.map((c) => [c.name, guessKind(c, idx.has(c.name))])) as Record<string, Kind>;
  }, [p]);
  const [types, setTypes] = useState(initial);
  const [rep, setRep] = useState<Typed | null>(null);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const missing = useMemo(() => (p.markers?.learned ?? []).map((m) => m.token), [p]);
  const spec = (output: string) => ({ types, missing, output });

  useEffect(() => {
    if (!file) return;
    let live = true;
    const t = setTimeout(() => {
      runTask<Typed>(file, "typed", spec("report")).then((r) => { if (live) { setRep(r); setErr(""); } }, (e: Error) => live && setErr(e.message));
    }, 250);
    return () => { live = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file, types]);

  const base = p.source.name.replace(/\.[^.]+$/, "");
  const download = async (kind: "csv" | "parquet" | "use") => {
    if (!file) return;
    setBusy(kind); setErr("");
    try {
      const r = await runTask<Typed>(file, "typed", spec(kind === "parquet" ? "parquet" : "csv"));
      if (!r.data) throw new Error("The engine returned no data.");
      if (kind === "parquet") {
        const bin = Uint8Array.from(atob(r.data), (ch) => ch.charCodeAt(0));
        save(new Blob([bin], { type: "application/vnd.apache.parquet" }), `${base}.typed.parquet`);
      } else if (kind === "csv") {
        save(new Blob([r.data], { type: "text/csv" }), `${base}.typed.csv`);
      } else if (onApply) {
        const failed = r.columns.filter((c) => c.failed > 0);
        onApply(new File([r.data], `${base}.typed.csv`, { type: "text/csv" }), {
          at: new Date().toISOString(), source: p.source.name, fingerprint: p.source.fingerprint, rows_in: r.rows, rows_out: r.rows,
          steps: [{
            step: { op: "typed", types } as never, summary: "Cast each column to its accepted type",
            changed: failed.reduce((a, c) => a + c.failed, 0),
            examples: [], warnings: failed.map((c) => `${c.failed} value(s) in '${c.column}' did not read as ${c.kind}; they are missing in '${c.column}' and kept in '${c.column}__raw'.`),
          }],
        });
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "The typed view could not be made.");
    } finally {
      setBusy("");
    }
  };

  const changed = Object.keys(types).filter((k) => types[k] !== initial[k]).length;
  const problems = rep?.columns.filter((c) => c.failed > 0).length ?? 0;

  return (
    <div>
      <div className="d-flex flex-wrap align-items-center gap-2 mb-2">
        <h2 className="h5 fw-bold mb-0 me-auto">Data types</h2>
        {changed > 0 && <button className="btn btn-link btn-sm" onClick={() => setTypes(initial)}>Reset {changed} change(s)</button>}
        <button className="btn btn-outline-primary btn-sm" disabled={!!busy || !file} onClick={() => download("csv")}><i className="bi bi-filetype-csv me-1" />Typed CSV</button>
        <button className="btn btn-outline-primary btn-sm" disabled={!!busy || !file} onClick={() => download("parquet")}><i className="bi bi-box me-1" />Parquet</button>
        {onApply && <button className="btn btn-primary btn-sm" disabled={!!busy || !file} onClick={() => download("use")}><i className="bi bi-check2-all me-1" />Use for analysis</button>}
      </div>
      <p className="small text-body-secondary">
        NDUVEX chose each type from how the values behave; change any that is wrong. Values that do not read as the chosen type become missing in the typed copy, and their original text is kept beside it in a <code>__raw</code> column, so nothing is lost. Parquet keeps real number, date and yes/no types for R, Python or Stata.
      </p>
      {err && <div className="alert alert-danger small" role="alert">{err}</div>}
      {rep && <div className="small mb-2">{problems === 0 ? <span className="text-success"><i className="bi bi-check-circle me-1" />Every value reads as its column's type.</span> : <span className="text-warning-emphasis"><i className="bi bi-exclamation-triangle me-1" />{problems} column(s) have values that do not read as their type.</span>}</div>}
      <div className="table-responsive">
        <table className="table table-sm align-middle small">
          <thead><tr><th>Column</th><th style={{ minWidth: 150 }}>Type</th><th style={{ minWidth: 120 }}>Reads as type</th><th>Values that do not</th></tr></thead>
          <tbody>
            {p.columns.map((c) => {
              const r = rep?.columns.find((x) => x.column === c.name);
              const share = r && r.present ? r.parsed / r.present : 1;
              return (
                <tr key={c.name} className={types[c.name] !== initial[c.name] ? "table-primary" : ""}>
                  <td className="fw-semibold text-break">{c.name}</td>
                  <td>
                    <select className="form-select form-select-sm" style={{ maxWidth: 230 }} aria-label={`Type of ${c.name}`} value={types[c.name]} onChange={(e) => setTypes((t) => ({ ...t, [c.name]: e.target.value as Kind }))}>
                      {KINDS.map((k) => <option key={k.k} value={k.k}>{k.name}{k.k === initial[c.name] ? " (suggested)" : ""}</option>)}
                    </select>
                  </td>
                  <td>
                    <div className="d-flex align-items-center gap-2">
                      <div className="progress flex-grow-1" style={{ height: 6 }}>
                        <motion.div className={`progress-bar ${share >= 0.999 ? "bg-success" : share >= 0.95 ? "bg-warning" : "bg-danger"}`} animate={{ width: `${share * 100}%` }} transition={{ duration: 0.3 }} />
                      </div>
                      <span className="num">{r ? pct(share) : "…"}</span>
                    </div>
                    {r && r.ambiguous > 0 && <div className="text-warning-emphasis">{int(r.ambiguous)} dates read day-first but could be month-first</div>}
                  </td>
                  <td className="text-break">
                    {r?.failures.slice(0, 6).map(([v, n]) => <span key={v} className="badge text-bg-light border fw-normal font-monospace me-1">{v} <span className="text-body-secondary">×{n}</span></span>)}
                    {r && r.failures.length > 6 && <span className="text-body-secondary">and more</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
