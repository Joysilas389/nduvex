import { AnimatePresence, motion } from "motion/react";
import { useMemo, useState } from "react";
import type { DatasetProfile, Finding } from "../types";
import { runTask } from "../engine/analyse";
import { int } from "../format";
import { AiAssist } from "../ai/AiAssist";
import { profileSummary } from "../ai/payloads";

// Phase 4: cleaning plans. Steps come from findings, from NDUVEX AI or from the researcher;
// nothing runs until they tick a step, preview it and choose "Apply". The original file is
// never changed: applying makes a new version that every studio then uses, and it can be undone.

export type Step =
  | { op: "trim"; columns: string[] }
  | { op: "set_missing"; column: string; values: string[] }
  | { op: "recode"; column: string; map: Record<string, string> }
  | { op: "dates"; column: string; order: "day_first" | "month_first" }
  | { op: "scale"; column: string; factor: number; above?: number | null; below?: number | null }
  | { op: "censored"; column: string; rule: "limit" | "half_limit" | "missing" }
  | { op: "drop_duplicates" }
  | { op: "drop_column"; column: string }
  | { op: "rename"; column: string; to: string };
/** Code run in the Code studio, kept in the cleaning log like any other step. */
export type CodeStep = { op: "code"; lang: string; code: string };
type Op = Step["op"];

type Item = { id: number; step: Step; on: boolean; why: string; from: "finding" | "AI" | "you" };
type Report = { step: Step | CodeStep; summary: string; changed: number; examples: [string, string][]; warnings: string[] };
type Cleaned = { rows_in: number; rows_out: number; columns: string[]; steps: Report[]; csv: string | null };
export type CleanLog = { at: string; source: string; fingerprint: string; rows_in: number; rows_out: number; steps: Report[] };

const OPS: { op: Op; name: string; icon: string }[] = [
  { op: "set_missing", name: "Make values missing", icon: "bi-slash-circle" },
  { op: "recode", name: "Merge or recode labels", icon: "bi-tags" },
  { op: "dates", name: "Standardise dates", icon: "bi-calendar3" },
  { op: "scale", name: "Fix units by scaling", icon: "bi-rulers" },
  { op: "censored", name: "Handle values like <20", icon: "bi-chevron-bar-left" },
  { op: "trim", name: "Trim spaces", icon: "bi-scissors" },
  { op: "drop_duplicates", name: "Remove duplicate rows", icon: "bi-files" },
  { op: "rename", name: "Rename a column", icon: "bi-input-cursor-text" },
  { op: "drop_column", name: "Remove a column", icon: "bi-x-square" },
];
const opName = (o: Op) => OPS.find((x) => x.op === o)!;

let nextId = 1;
const item = (step: Step, why: string, from: Item["from"], on = false): Item => ({ id: nextId++, step, on, why, from });

const ev = (f: Finding, label: string) => f.evidence.find((e) => e.label === label)?.value;
const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : null);

/** Steps that answer specific findings. None is ticked: the researcher decides. */
export function suggest(p: DatasetProfile): Item[] {
  const out: Item[] = [];
  for (const f of p.findings) {
    const c = f.variables[0];
    switch (f.method.id) {
      case "integrity.exact_duplicate_rows":
        out.push(item({ op: "drop_duplicates" }, f.title, "finding"));
        break;
      case "profile.whitespace":
        if (c) out.push(item({ op: "trim", columns: f.variables }, f.title, "finding"));
        break;
      case "harmonize.label_variants":
      case "harmonize.label_behaviour": {
        const groups = ev(f, "variant groups") as [string, number][][] | undefined;
        if (!c || !Array.isArray(groups)) break;
        const map: Record<string, string> = {};
        for (const g of groups) {
          const top = [...g].sort((a, b) => b[1] - a[1])[0][0];
          for (const [l] of g) if (l !== top) map[l] = top;
        }
        out.push(item({ op: "recode", column: c, map }, `${f.title}. Each variant is mapped to its most common spelling.`, "finding"));
        break;
      }
      case "temporal.date_convention":
      case "temporal.date_format_mix": {
        if (!c || out.some((x) => x.step.op === "dates" && x.step.column === c)) break;
        const l = (ev(f, "layouts") ?? {}) as Record<string, number>;
        const order = (l.month_first ?? 0) > (l.day_first ?? 0) ? "month_first" : "day_first";
        out.push(item({ op: "dates", column: c, order }, `${f.title}. Dates that read only one way keep that reading; the order you pick settles the rest.`, "finding"));
        break;
      }
      case "integrity.placeholder_candidate": {
        const v = num(ev(f, "value"));
        if (c && v !== null) out.push(item({ op: "set_missing", column: c, values: [String(v)] }, f.title, "finding"));
        break;
      }
      case "distribution.separated_groups": {
        const lo = num(ev(f, "lower group median")), hi = num(ev(f, "upper group median")), cut = num(ev(f, "boundary between groups"));
        const nLo = num(ev(f, "rows in larger group")), nHi = num(ev(f, "rows in smaller group"));
        if (!c || !lo || !hi || cut === null || lo <= 0) break;
        const ratio = hi / lo, p10 = Math.round(Math.log10(ratio));
        // Only a gap close to a power of ten looks like a unit mix-up (g/L against g/dL, mg against g).
        if (p10 < 1 || Math.abs(Math.log10(ratio) - p10) > 0.12) break;
        const upperSmaller = (nHi ?? 0) <= (nLo ?? Infinity);
        const step: Step = upperSmaller
          ? { op: "scale", column: c, factor: 10 ** -p10, above: cut, below: null }
          : { op: "scale", column: c, factor: 10 ** p10, above: null, below: cut };
        out.push(item(step, `${f.title}. The two groups differ by about ${10 ** p10} times, as a unit mix-up would. Check the unit before you apply this.`, "finding"));
        break;
      }
    }
  }
  // Tidy values first, so duplicates that only differ by spacing or spelling are caught too.
  const rank: Op[] = ["trim", "set_missing", "recode", "censored", "dates", "scale", "drop_duplicates", "rename", "drop_column"];
  return out.sort((a, b) => rank.indexOf(a.step.op) - rank.indexOf(b.step.op));
}

/** Show spaces at the ends of a value, which are otherwise invisible. */
const shown = (v: string, empty: string) => (v === "" ? empty : v.replace(/^ +| +$/g, (m) => "␣".repeat(m.length)));

const VALID: Record<Op, (s: Record<string, unknown>) => boolean> = {
  trim: (s) => s.columns === undefined || Array.isArray(s.columns),
  set_missing: (s) => typeof s.column === "string" && Array.isArray(s.values),
  recode: (s) => typeof s.column === "string" && typeof s.map === "object" && s.map !== null,
  dates: (s) => typeof s.column === "string" && (s.order === "day_first" || s.order === "month_first"),
  scale: (s) => typeof s.column === "string" && typeof s.factor === "number" && s.factor !== 0,
  censored: (s) => typeof s.column === "string" && ["limit", "half_limit", "missing"].includes(s.rule as string),
  drop_duplicates: () => true,
  drop_column: (s) => typeof s.column === "string",
  rename: (s) => typeof s.column === "string" && typeof s.to === "string",
};

/** Read NDUVEX AI's plan: a JSON list of steps, each with a "why". Unknown ops and columns are dropped. */
export function readAiPlan(text: string, columns: string[]): { items: Item[]; dropped: number } {
  const t = text.replace(/^[\s\S]*?(\[)/, "$1").replace(/\][^\]]*$/, "]");
  let raw: unknown;
  try { raw = JSON.parse(t); } catch { return { items: [], dropped: -1 }; }
  if (!Array.isArray(raw)) return { items: [], dropped: -1 };
  const items: Item[] = [];
  let dropped = 0;
  const names = new Set(columns);
  for (const r of raw as Record<string, unknown>[]) {
    const op = r?.op as Op;
    const ok = op in VALID && VALID[op](r) && (typeof r.column !== "string" || names.has(r.column)) && (op !== "trim" || ((r.columns as string[] | undefined) ?? []).every((c) => names.has(c)));
    if (!ok) { dropped++; continue; }
    const { why, ...step } = r;
    if (op === "trim" && !Array.isArray(step.columns)) step.columns = [];
    items.push(item(step as Step, typeof why === "string" ? why : "Suggested by NDUVEX AI.", "AI"));
  }
  return { items, dropped };
}

const blank = (op: Op, col: string): Step => {
  switch (op) {
    case "trim": return { op, columns: [] };
    case "set_missing": return { op, column: col, values: [] };
    case "recode": return { op, column: col, map: {} };
    case "dates": return { op, column: col, order: "day_first" };
    case "scale": return { op, column: col, factor: 1, above: null, below: null };
    case "censored": return { op, column: col, rule: "half_limit" };
    case "drop_duplicates": return { op };
    case "drop_column": return { op, column: col };
    case "rename": return { op, column: col, to: "" };
  }
};

const AI_SYSTEM = `Propose a data-cleaning plan for this dataset as a JSON list, and nothing else. Each entry is one step with a "why" of one sentence. Allowed steps, with these exact fields:
{"op":"set_missing","column":"...","values":["-999"]}
{"op":"recode","column":"...","map":{"old":"new"}}
{"op":"dates","column":"...","order":"day_first" or "month_first"}
{"op":"scale","column":"...","factor":0.1,"above":30,"below":null}
{"op":"censored","column":"...","rule":"limit","half_limit" or "missing"}
{"op":"trim","columns":[]}
{"op":"drop_duplicates"}
{"op":"rename","column":"...","to":"..."}
{"op":"drop_column","column":"..."}
Use only column names from the profile. Propose a step only when a finding or the profile supports it, in a sensible order (trim and missing codes first, renames last). Never drop rows or columns without a stated reason. Values that the profile hides are unknown to you: leave values and maps empty for the researcher to fill rather than guessing them.`;

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="d-block small mb-2"><span className="text-body-secondary d-block mb-1">{label}</span>{children}</label>;
}

function StepEditor({ s, cols, set }: { s: Step; cols: string; set: (s: Step) => void }) {
  const colInput = "column" in s && (
    <Field label="Column">
      <input className="form-control form-control-sm" list={cols} value={s.column} onChange={(e) => set({ ...s, column: e.target.value } as Step)} />
    </Field>
  );
  const numOrNull = (v: string) => (v.trim() === "" ? null : Number(v));
  switch (s.op) {
    case "trim":
      return <Field label="Columns, separated by commas (leave empty for every column)">
        <input className="form-control form-control-sm" value={s.columns.join(", ")} onChange={(e) => set({ ...s, columns: e.target.value.split(",").map((x) => x.trim()).filter(Boolean) })} />
      </Field>;
    case "set_missing":
      return <>{colInput}<Field label="Values to make missing, separated by commas">
        <input className="form-control form-control-sm" value={s.values.join(", ")} onChange={(e) => set({ ...s, values: e.target.value.split(",").map((x) => x.trim()).filter(Boolean) })} placeholder="-999, NA, ." />
      </Field></>;
    case "recode":
      return <>{colInput}<Field label="One per line: old value => new value">
        <textarea className="form-control form-control-sm font-monospace" rows={Math.min(8, Math.max(2, Object.keys(s.map).length + 1))}
          defaultValue={Object.entries(s.map).map(([k, v]) => `${k} => ${v}`).join("\n")}
          onBlur={(e) => set({ ...s, map: Object.fromEntries(e.target.value.split("\n").map((l) => l.split("=>").map((x) => x.trim())).filter((x) => x.length === 2 && x[0] !== "")) })} />
      </Field></>;
    case "dates":
      return <>{colInput}<Field label="Dates that read both ways (like 03/04/2020) are">
        <select className="form-select form-select-sm" value={s.order} onChange={(e) => set({ ...s, order: e.target.value as "day_first" })}>
          <option value="day_first">day first (3 April)</option><option value="month_first">month first (4 March)</option>
        </select>
      </Field></>;
    case "scale":
      return <>{colInput}<div className="row g-2">
        <div className="col-4"><Field label="Multiply by"><input type="number" step="any" className="form-control form-control-sm" value={s.factor} onChange={(e) => set({ ...s, factor: Number(e.target.value) })} /></Field></div>
        <div className="col-4"><Field label="Only above"><input type="number" step="any" className="form-control form-control-sm" value={s.above ?? ""} onChange={(e) => set({ ...s, above: numOrNull(e.target.value) })} /></Field></div>
        <div className="col-4"><Field label="Only below"><input type="number" step="any" className="form-control form-control-sm" value={s.below ?? ""} onChange={(e) => set({ ...s, below: numOrNull(e.target.value) })} /></Field></div>
      </div></>;
    case "censored":
      return <>{colInput}<Field label="Replace them with">
        <select className="form-select form-select-sm" value={s.rule} onChange={(e) => set({ ...s, rule: e.target.value as "limit" })}>
          <option value="half_limit">half the lower limit (&lt;20 becomes 10)</option><option value="limit">the limit itself (&lt;20 becomes 20)</option><option value="missing">a missing value</option>
        </select>
      </Field></>;
    case "rename":
      return <>{colInput}<Field label="New name"><input className="form-control form-control-sm" value={s.to} onChange={(e) => set({ ...s, to: e.target.value })} /></Field></>;
    case "drop_column":
      return <>{colInput}</>;
    case "drop_duplicates":
      return <div className="small text-body-secondary">The first copy of each row is kept.</div>;
  }
}

export function CleanView({ p, file, onApply }: { p: DatasetProfile; file: File | null; onApply: (f: File, log: CleanLog) => void }) {
  const [items, setItems] = useState<Item[]>(() => suggest(p));
  const [preview, setPreview] = useState<Cleaned | null>(null);
  const [busy, setBusy] = useState<"" | "preview" | "apply">("");
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  const listId = useMemo(() => `cols-${Math.random().toString(36).slice(2)}`, []);
  const on = items.filter((i) => i.on);

  const edit = (id: number, f: (i: Item) => Item) => { setItems((xs) => xs.map((x) => (x.id === id ? f(x) : x))); setPreview(null); };
  const move = (k: number, d: -1 | 1) => { setItems((xs) => { const n = [...xs]; const j = k + d; if (j < 0 || j >= n.length) return xs; [n[k], n[j]] = [n[j], n[k]]; return n; }); setPreview(null); };
  const add = (op: Op) => { setItems((xs) => [...xs, item(blank(op, p.columns[0]?.name ?? ""), "Added by you.", "you", true)]); setPreview(null); };

  const run = async (mode: "preview" | "apply") => {
    if (!file || !on.length) return;
    setBusy(mode); setErr("");
    try {
      const r = await runTask<Cleaned>(file, "clean", { steps: on.map((i) => i.step), preview: mode === "preview" });
      setPreview(r);
      if (mode === "apply" && r.csv !== null) {
        const base = p.source.name.replace(/(\.cleaned(-\d+)?)?\.[^.]+$/, "");
        const m = /\.cleaned-(\d+)\./.exec(p.source.name);
        const name = `${base}.cleaned-${m ? Number(m[1]) + 1 : 1}.csv`;
        const out = new File([r.csv], name, { type: "text/csv" });
        onApply(out, { at: new Date().toISOString(), source: p.source.name, fingerprint: p.source.fingerprint, rows_in: r.rows_in, rows_out: r.rows_out, steps: r.steps });
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "The plan could not run.");
    } finally {
      setBusy("");
    }
  };
  const reportFor = (id: number) => {
    const k = on.findIndex((i) => i.id === id);
    return k >= 0 ? preview?.steps[k] : undefined;
  };

  return (
    <div className="row g-4">
      <datalist id={listId}>{p.columns.map((c) => <option key={c.name} value={c.name} />)}</datalist>
      <div className="col-lg-8">
        <div className="d-flex flex-wrap align-items-center gap-2 mb-3">
          <h2 className="h5 fw-bold mb-0 me-auto">Cleaning plan</h2>
          <select className="form-select form-select-sm w-auto" aria-label="Add a step" value="" onChange={(e) => { if (e.target.value) add(e.target.value as Op); }}>
            <option value="">+ Add a step…</option>
            {OPS.map((o) => <option key={o.op} value={o.op}>{o.name}</option>)}
          </select>
        </div>
        <p className="small text-body-secondary">Steps run from top to bottom. Tick the ones you approve, preview what they change, then apply. Your original file is never changed.</p>

        {items.length === 0 && <div className="alert alert-light border small"><i className="bi bi-check2-circle me-1" />No finding calls for a cleaning step. Add one yourself or ask NDUVEX AI.</div>}

        <AnimatePresence initial={false}>
          {items.map((it, k) => {
            const meta = opName(it.step.op);
            const rep = reportFor(it.id);
            return (
              <motion.div key={it.id} layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: -20 }} transition={{ duration: 0.18 }}
                className={`card mb-2 shadow-sm ${it.on ? "border-primary-subtle" : ""}`}>
                <div className="card-body py-2">
                  <div className="d-flex align-items-start gap-2">
                    <input className="form-check-input mt-1 flex-shrink-0" type="checkbox" checked={it.on} onChange={(e) => edit(it.id, (x) => ({ ...x, on: e.target.checked }))} aria-label={`Include: ${meta.name}`} />
                    <div className="flex-grow-1 min-w-0">
                      <div className="fw-semibold"><i className={`bi ${meta.icon} me-1 text-primary`} />{meta.name}{"column" in it.step && it.step.column ? <span className="text-body-secondary fw-normal"> · {it.step.column}</span> : null}
                        <span className="badge rounded-pill text-bg-light border ms-2 fw-normal">{it.from === "finding" ? "from a finding" : it.from === "AI" ? "NDUVEX AI" : "yours"}</span>
                      </div>
                      <div className="small text-body-secondary text-break">{it.why}</div>
                    </div>
                    <div className="btn-group btn-group-sm flex-shrink-0">
                      <button className="btn btn-outline-secondary" onClick={() => move(k, -1)} disabled={k === 0} aria-label="Move up"><i className="bi bi-arrow-up" /></button>
                      <button className="btn btn-outline-secondary" onClick={() => move(k, 1)} disabled={k === items.length - 1} aria-label="Move down"><i className="bi bi-arrow-down" /></button>
                      <button className="btn btn-outline-danger" onClick={() => { setItems((xs) => xs.filter((x) => x.id !== it.id)); setPreview(null); }} aria-label="Remove step"><i className="bi bi-trash" /></button>
                    </div>
                  </div>
                  <details className="mt-2" open={it.from === "you"}>
                    <summary className="small text-primary">Settings</summary>
                    <div className="pt-2"><StepEditor s={it.step} cols={listId} set={(s) => edit(it.id, (x) => ({ ...x, step: s }))} /></div>
                  </details>
                  {rep && (
                    <div className="mt-2 small border-top pt-2">
                      <div><i className={`bi ${rep.changed ? "bi-pencil-square text-primary" : "bi-dash-circle text-body-secondary"} me-1`} />{rep.summary}: <strong className="num">{int(rep.changed)}</strong> {rep.step.op === "drop_duplicates" ? "rows removed" : rep.step.op === "rename" || rep.step.op === "drop_column" ? "" : "cells changed"}</div>
                      {rep.examples.length > 0 && (
                        <div className="d-flex flex-wrap gap-1 mt-1">
                          {rep.examples.map(([a, b]) => <span key={a} className="badge text-bg-light border fw-normal font-monospace text-break"><span className="text-danger">{shown(a, "(empty)")}</span> → <span className="text-success">{shown(b, "(missing)")}</span></span>)}
                        </div>
                      )}
                      {rep.warnings.map((w) => <div key={w} className="text-warning-emphasis mt-1"><i className="bi bi-exclamation-triangle me-1" />{w}</div>)}
                    </div>
                  )}
                </div>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>

      <div className="col-lg-4">
        <div className="card shadow-sm sticky-lg-top" style={{ top: 80 }}>
          <div className="card-body">
            <div className="fw-semibold mb-1">{on.length} of {items.length} steps approved</div>
            {preview && <div className="small text-body-secondary mb-2">Preview: {int(preview.rows_in)} rows in, {int(preview.rows_out)} out, {preview.columns.length} columns.</div>}
            <div className="d-grid gap-2">
              <button className="btn btn-outline-primary" disabled={!on.length || !!busy || !file} onClick={() => run("preview")}>
                {busy === "preview" ? <span className="spinner-border spinner-border-sm me-2" /> : <i className="bi bi-eye me-2" />}Preview changes
              </button>
              <button className="btn btn-primary" disabled={!on.length || !!busy || !file || !preview} onClick={() => run("apply")} title={preview ? "" : "Preview first"}>
                {busy === "apply" ? <span className="spinner-border spinner-border-sm me-2" /> : <i className="bi bi-check2-all me-2" />}Apply and re-check
              </button>
            </div>
            {!preview && on.length > 0 && <div className="small text-body-secondary mt-2">Preview the plan before you apply it.</div>}
            {err && <div className="alert alert-danger small mt-2 mb-0" role="alert">{err}</div>}
            <hr />
            <div className="small text-body-secondary">Applying makes a cleaned copy and checks it again from scratch. Analyse and Research then use the cleaned copy. You can undo it, download it, and download a log of every step for your methods section.</div>
          </div>
        </div>
        <div className="mt-3">
          <AiAssist studio="Clean" label="Suggest a cleaning plan with AI" task="cleaning plan" compact system={AI_SYSTEM} build={() => profileSummary(p)}
            uses={[{ label: "Add to plan", icon: "bi-plus-lg", run: (t) => {
              const r = readAiPlan(t, p.columns.map((c) => c.name));
              if (r.dropped < 0) { setNote("The AI reply was not a plan NDUVEX could read. Try again."); return; }
              setItems((xs) => [...xs, ...r.items]); setPreview(null);
              setNote(`${r.items.length} step(s) added, not yet ticked.${r.dropped ? ` ${r.dropped} unusable step(s) were left out.` : ""}`);
            } }]} />
          {note && <div className="small text-body-secondary mt-2" role="status">{note}</div>}
        </div>
      </div>
    </div>
  );
}
