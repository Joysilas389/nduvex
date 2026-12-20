import { AnimatePresence, motion } from "motion/react";
import { useMemo, useState } from "react";
import type { DatasetProfile } from "../../types";
import { runtime } from "../../code/runtimes";
import { ReportBlocks } from "../../code/ReportBlocks";
import type { CellResult } from "../../code/types";
import { analysisVars, missingTokens } from "./vars";
import { PROCEDURES, missingFields, procedureCode, type Field, type Procedure, type Values } from "./procedures";

// SPSS- and Stata-style statistics: pick a procedure, fill a short form, read journal-style
// output. Each run is one line of Python on NDUVEX's procedure library, so the exact code can
// be seen, copied and rerun in the Code studio.

type Out = { id: number; proc: Procedure; code: string; result: CellResult };
const GROUPS = [...new Set(PROCEDURES.map((p) => p.group))];
let lastProc = "ttest_ind";

export function ProceduresTool({ p, file }: { p: DatasetProfile; file: File | null }) {
  const [q, setQ] = useState("");
  const [proc, setProcState] = useState<Procedure>(() => PROCEDURES.find((x) => x.id === lastProc) ?? PROCEDURES[0]);
  const setProc = (x: Procedure) => { lastProc = x.id; setProcState(x); setVals({}); };
  const [vals, setVals] = useState<Values>({});
  const [busy, setBusy] = useState(false);
  const [first, setFirst] = useState(true);
  const [outs, setOuts] = useState<Out[]>([]);
  const vars = useMemo(() => analysisVars(p), [p]);
  const labels = useMemo(() => new Set(vars.filter((v) => v.kind === "label").map((v) => v.name)), [vars]);
  const codes = useMemo(() => missingTokens(p), [p]);

  const shown = PROCEDURES.filter((x) => !q.trim() || `${x.name} ${x.note} ${x.group} ${x.stata} ${x.spss}`.toLowerCase().includes(q.trim().toLowerCase()));
  const missing = missingFields(proc, vals);
  const code = procedureCode(proc, vals, labels, codes);

  const run = async () => {
    if (!file || missing.length) return;
    setBusy(true);
    const result = await runtime("python").run(code, { key: `${file.name}|${file.size}|${file.lastModified}`, file });
    setBusy(false);
    setFirst(false);
    setOuts((o) => [{ id: Date.now(), proc, code, result }, ...o].slice(0, 20));
  };

  const toCode = (c: string) => {
    try {
      const cells = JSON.parse(localStorage.getItem("nduvex-notebook") ?? "[]") as { id: number; lang: string; code: string }[];
      const id = Math.max(0, ...cells.map((x) => x.id)) + 1;
      localStorage.setItem("nduvex-notebook", JSON.stringify([...cells, { id, lang: "python", code: c }]));
    } catch { /* blocked */ }
  };

  return (
    <div>
      <div className="card shadow-sm mb-3">
        <div className="card-body">
          <div className="d-flex flex-wrap gap-2 align-items-center mb-2">
            <h2 className="h5 mb-0 me-auto">Statistics procedures</h2>
            <span className="small text-body-secondary">{PROCEDURES.length} procedures · SPSS and Stata equivalents shown</span>
          </div>
          <div className="row g-3">
            <div className="col-md-5">
              <input type="search" className="form-control form-control-sm mb-2" placeholder="Search: t-test, kappa, Cox, ologit, CROSSTABS…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search procedures" />
              <div className="proc-menu border rounded">
                {GROUPS.map((g) => {
                  const items = shown.filter((x) => x.group === g);
                  if (!items.length) return null;
                  return (
                    <div key={g}>
                      <div className="proc-group small fw-semibold text-body-secondary px-2 pt-2 pb-1">{g}</div>
                      {items.map((x) => (
                        <button key={x.id} type="button" className={`proc-item btn btn-sm w-100 text-start${x.id === proc.id ? " active" : ""}`} onClick={() => setProc(x)} aria-pressed={x.id === proc.id}>
                          <span className="d-block fw-semibold">{x.name}</span>
                          <small className="d-block">{x.note}</small>
                        </button>
                      ))}
                    </div>
                  );
                })}
                {!shown.length && <div className="small text-body-secondary p-3">No procedure matches. Try the Code studio for anything else.</div>}
              </div>
            </div>
            <div className="col-md-7">
              <AnimatePresence mode="wait">
                <motion.div key={proc.id} initial={{ opacity: 0, x: 8 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
                  <h3 className="h6 fw-semibold mb-1">{proc.name}</h3>
                  <p className="small text-body-secondary mb-3">{proc.note}. <span className="text-nowrap">Stata: <code>{proc.stata}</code></span> · <span className="text-nowrap">SPSS: <code>{proc.spss}</code></span></p>
                  {proc.fields.map((f) => <FieldInput key={f.key} f={f} p={p} vals={vals} setVals={setVals} options={optionsFor(f, vars.map((v) => v.name), labels, p)} />)}
                  <div className="d-flex flex-wrap gap-2 align-items-center mt-3">
                    <button className="btn btn-primary" onClick={run} disabled={busy || !!missing.length}>
                      {busy ? <><span className="spinner-border spinner-border-sm me-2" />{first ? "Starting statistics (first run downloads about 25 MB)…" : "Running…"}</> : <><i className="bi bi-play-fill me-1" />Run</>}
                    </button>
                    {!!missing.length && <span className="small text-body-secondary">Choose: {missing.join(", ")}</span>}
                  </div>
                  {codes.length > 0 && <p className="small text-body-secondary mt-2 mb-0">Missing-value codes found in this file ({codes.slice(0, 6).join(", ")}) are treated as missing.</p>}
                </motion.div>
              </AnimatePresence>
            </div>
          </div>
        </div>
      </div>

      <AnimatePresence initial={false}>
        {outs.map((o) => (
          <motion.div key={o.id} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.2 }} className="card shadow-sm mb-3">
            <div className="card-body">
              {o.result.reports?.map((r, i) => <ReportBlocks key={i} r={r} name={o.proc.id} />)}
              {o.result.images.map((src, i) => (
                <figure key={i} className="mb-3">
                  <img src={src} alt={`${o.proc.name}: figure ${i + 1}`} className="img-fluid rounded border bg-white d-block" />
                  <a className="small" href={src} download={`${o.proc.id}-figure-${i + 1}.png`}><i className="bi bi-download me-1" />PNG</a>
                </figure>
              ))}
              {o.result.text && <pre className="code-text small mb-2">{o.result.text}</pre>}
              {o.result.error && <div className="alert alert-danger small mb-2" role="alert"><div className="fw-semibold mb-1">{o.proc.name} could not run</div><pre className="code-text mb-0">{o.result.error}</pre></div>}
              <details className="small">
                <summary className="text-body-secondary">Code and run time ({(o.result.ms / 1000).toFixed(1)} s)</summary>
                <pre className="code-text bg-body-tertiary rounded p-2 mt-2 mb-2">{o.code}</pre>
                <div className="d-flex flex-wrap gap-2">
                  <button className="btn btn-sm btn-outline-secondary" onClick={() => navigator.clipboard.writeText(o.code)}><i className="bi bi-clipboard me-1" />Copy code</button>
                  <button className="btn btn-sm btn-outline-secondary" onClick={() => toCode(o.code)} title="Adds a Python cell to the notebook in the Code studio"><i className="bi bi-code-square me-1" />Add to Code studio</button>
                  <button className="btn btn-sm btn-outline-danger ms-auto" onClick={() => setOuts((x) => x.filter((y) => y.id !== o.id))}><i className="bi bi-x-lg me-1" />Remove</button>
                </div>
              </details>
            </div>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

function optionsFor(f: Field, all: string[], labels: Set<string>, p: DatasetProfile): string[] {
  const numbers = new Set(p.columns.filter((c) => c.numeric && (c.numeric.count ?? 0) > 0).map((c) => c.name));
  if (f.kind === "num" || f.kind === "nums") return p.columns.map((c) => c.name).filter((n) => numbers.has(n));
  if (f.kind === "cat" || f.kind === "cats") return [...all.filter((n) => labels.has(n)), ...p.columns.map((c) => c.name).filter((n) => !labels.has(n) && (p.columns.find((c) => c.name === n)?.distinct ?? 99) <= 12)];
  return p.columns.map((c) => c.name);
}

function FieldInput({ f, p, vals, setVals, options }: { f: Field; p: DatasetProfile; vals: Values; setVals: (fn: (v: Values) => Values) => void; options: string[] }) {
  const id = `proc-${f.key}`;
  const set = (x: Values[string]) => setVals((v) => ({ ...v, [f.key]: x }));
  const label = <label htmlFor={id} className="form-label small fw-semibold mb-1">{f.label}{f.optional && <span className="fw-normal text-body-secondary"> (optional)</span>}</label>;
  const v = vals[f.key] ?? f.default;
  if (f.kind === "bool") {
    return (
      <div className="form-check mb-2">
        <input id={id} type="checkbox" className="form-check-input" checked={!!v} onChange={(e) => set(e.target.checked)} />
        <label htmlFor={id} className="form-check-label small">{f.label}</label>
      </div>
    );
  }
  if (f.kind === "nums" || f.kind === "cats" || f.kind === "anys" || f.kind === "predictors") {
    const chosen = (vals[f.key] as string[] | undefined) ?? [];
    return (
      <div className="mb-2">
        <div className="form-label small fw-semibold mb-1">{f.label}{f.optional && <span className="fw-normal text-body-secondary"> (optional)</span>}</div>
        <div className="d-flex flex-wrap gap-1 proc-chips" role="group" aria-label={f.label}>
          {options.map((o) => {
            const on = chosen.includes(o);
            return <button key={o} type="button" className={`btn btn-sm ${on ? "btn-primary" : "btn-outline-secondary"}`} aria-pressed={on} onClick={() => set(on ? chosen.filter((x) => x !== o) : [...chosen, o])}>{o}</button>;
          })}
        </div>
        {f.hint && <div className="form-text">{f.hint}</div>}
      </div>
    );
  }
  if (f.kind === "choice") {
    return <div className="mb-2">{label}<select id={id} className="form-select form-select-sm" value={String(v ?? "")} onChange={(e) => set(e.target.value)}>{f.options!.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></div>;
  }
  if (f.kind === "number") {
    return <div className="mb-2">{label}<input id={id} type="number" step="any" min={f.min} className="form-control form-control-sm" value={v === undefined || v === null ? "" : String(v)} onChange={(e) => set(e.target.value === "" ? undefined : Number(e.target.value))} /></div>;
  }
  if (f.kind === "text") {
    return <div className="mb-2">{label}<input id={id} className="form-control form-control-sm" value={String(v ?? "")} onChange={(e) => set(e.target.value)} /></div>;
  }
  if (f.kind === "value") {
    const col = p.columns.find((c) => c.name === vals[f.of!]);
    const values = col ? col.top_values.map(([x]) => x).slice(0, 30) : [];
    return (
      <div className="mb-2">{label}
        <select id={id} className="form-select form-select-sm" value={String(vals[f.key] ?? "")} onChange={(e) => set(e.target.value || undefined)} disabled={!col}>
          <option value="">{col ? (f.optional ? "Automatic (the last value in sorted order)" : "Choose a value") : "Choose the column first"}</option>
          {values.map((x) => <option key={x} value={x}>{x}</option>)}
        </select>
      </div>
    );
  }
  return (
    <div className="mb-2">{label}
      <select id={id} className="form-select form-select-sm" value={String(vals[f.key] ?? "")} onChange={(e) => set(e.target.value || undefined)}>
        <option value="">{f.optional ? "None" : "Choose a column"}</option>
        {options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    </div>
  );
}
