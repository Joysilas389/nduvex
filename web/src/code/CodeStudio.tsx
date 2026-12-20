import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { DatasetProfile } from "../types";
import type { CleanLog } from "../components/CleanView";
import { NeedData } from "../components/NeedData";
import { AiAssist } from "../ai/AiAssist";
import { PROXY } from "../ai/client";
import { profileSummary } from "../ai/payloads";
import { int } from "../format";
import { runtime, type Data } from "./runtimes";
import type { CellResult, Lang, Table } from "./types";
import { ReportBlocks } from "./ReportBlocks";

// The Code studio: a notebook of Python, R and SQL cells that all work on the working dataset,
// in this browser. A table a cell makes can become the new working data for every studio, with
// the code kept in the cleaning log, and undone like any cleaning step.

type Cell = { id: number; lang: Lang; code: string };
type Run = { busy: boolean; result?: CellResult };

const LANGS: { key: Lang; name: string; icon: string; data: string; size: string }[] = [
  { key: "python", name: "Python", icon: "bi-filetype-py", data: "df (pandas)", size: "about 25 MB" },
  { key: "r", name: "R", icon: "bi-r-circle", data: "df (data frame)", size: "about 20 MB" },
  { key: "sql", name: "SQL", icon: "bi-database", data: "table data", size: "about 10 MB" },
];
const meta = (l: Lang) => LANGS.find((x) => x.key === l)!;

const STARTERS: Record<Lang, string> = {
  python: "# The working data is the pandas DataFrame df\ndf.describe(include=\"all\")",
  r: "# The working data is the data frame df\nsummary(df)",
  sql: "-- The working data is the table data\nSELECT * FROM data LIMIT 20;",
};

const STORE = "nduvex-notebook";
function loadCells(): Cell[] {
  try {
    const x = JSON.parse(localStorage.getItem(STORE) ?? "null") as Cell[] | null;
    if (Array.isArray(x) && x.length) return x.filter((c) => c && typeof c.code === "string" && LANGS.some((l) => l.key === c.lang));
  } catch { /* blocked */ }
  return [{ id: 1, lang: "sql", code: STARTERS.sql }, { id: 2, lang: "python", code: STARTERS.python }, { id: 3, lang: "r", code: STARTERS.r }];
}

import { useProject } from "../project/store";

export function CodeStudio({ p, file, onFile, onApply }: { p: DatasetProfile | null; file: File | null; onFile: (f: File) => void; onApply: (f: File, log: CleanLog) => void }) {
  const { pendingCodeCell, consumePendingCodeCell } = useProject();
  const [cells, setCells] = useState<Cell[]>(loadCells);
  const [runs, setRuns] = useState<Record<number, Run>>({});
  const [started, setStarted] = useState<Partial<Record<Lang, boolean>>>({});
  const [lastLang, setLastLang] = useState<Lang>("python");
  useEffect(() => {
    const t = window.setTimeout(() => {
      try { localStorage.setItem(STORE, JSON.stringify(cells)); } catch { /* full or blocked */ }
    }, 400);
    return () => window.clearTimeout(t);
  }, [cells]);
  useEffect(() => {
    if (!pendingCodeCell) return;
    setLastLang(pendingCodeCell.lang);
    setCells((cs) => [...cs, { id: Math.max(0, ...cs.map((c) => c.id)) + 1, lang: pendingCodeCell.lang, code: pendingCodeCell.code }]);
    consumePendingCodeCell();
  }, [pendingCodeCell, consumePendingCodeCell]);

  const data: Data | null = useMemo(() => (file ? { key: `${file.name}|${file.size}|${file.lastModified}`, file } : null), [file]);
  const nextId = () => Math.max(0, ...cells.map((c) => c.id)) + 1;
  const edit = (id: number, patch: Partial<Cell>) => setCells((cs) => cs.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  const add = (lang: Lang, code = "", after?: number) => {
    const c = { id: nextId(), lang, code };
    setLastLang(lang);
    setCells((cs) => {
      const i = after === undefined ? cs.length : cs.findIndex((x) => x.id === after) + 1;
      return [...cs.slice(0, i), c, ...cs.slice(i)];
    });
    requestAnimationFrame(() => document.getElementById(`cell-${c.id}`)?.focus());
  };
  const remove = (id: number) => setCells((cs) => cs.filter((c) => c.id !== id));
  const move = (id: number, d: -1 | 1) => setCells((cs) => {
    const i = cs.findIndex((c) => c.id === id);
    const j = i + d;
    if (j < 0 || j >= cs.length) return cs;
    const out = cs.slice();
    [out[i], out[j]] = [out[j], out[i]];
    return out;
  });

  const run = async (c: Cell) => {
    if (!data || runs[c.id]?.busy) return;
    setRuns((r) => ({ ...r, [c.id]: { busy: true, result: r[c.id]?.result } }));
    const result = await runtime(c.lang).run(c.code, data);
    setStarted((s) => ({ ...s, [c.lang]: true }));
    setRuns((r) => ({ ...r, [c.id]: { busy: false, result } }));
    return result;
  };
  const runAll = async () => { for (const c of cells) { const r = await run(c); if (r && !r.ok) break; } };
  const stop = (c: Cell) => {
    runtime(c.lang).stop();
    setStarted((s) => ({ ...s, [c.lang]: false }));
  };

  const useTable = async (c: Cell, t: Table) => {
    if (!p || !file) return;
    const csv = await runtime(c.lang).csv(t.ref);
    const stem = file.name.replace(/\.[^.]+$/, "").replace(/\.(cleaned|code)(-\d+)?$/, "");
    const f = new File([csv], `${stem}.code.csv`, { type: "text/csv" });
    onApply(f, {
      at: new Date().toISOString(), source: p.source.name, fingerprint: p.source.fingerprint, rows_in: p.rows, rows_out: t.total,
      steps: [{ step: { op: "code", lang: meta(c.lang).name, code: c.code }, summary: `Ran ${meta(c.lang).name} code in the Code studio`, changed: t.total, examples: [], warnings: [] }],
    });
  };
  const download = async (c: Cell, t: Table) => {
    const csv = await runtime(c.lang).csv(t.ref);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = `${(file?.name ?? "result").replace(/\.[^.]+$/, "")}.result.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  if (!p || !file) return <NeedData tool="The Code studio" onFile={onFile} />;
  const anyBusy = Object.values(runs).some((r) => r.busy);

  return (
    <div className="row g-3">
      <div className="col-lg-3">
        <div className="card shadow-sm">
          <div className="card-body">
            <div className="small text-body-secondary mb-1">Working data</div>
            <div className="fw-semibold text-break">{file.name}</div>
            <div className="small text-body-secondary mb-3"><span className="num">{int(p.rows)}</span> rows · <span className="num">{int(p.columns.length)}</span> columns</div>
            <ul className="list-unstyled small mb-0 d-grid gap-2">
              {LANGS.map((l) => (
                <li key={l.key} className="d-flex align-items-center gap-2">
                  <i className={`bi ${l.icon} text-primary`} />
                  <span><strong>{l.name}</strong>: <code>{l.data}</code></span>
                  {started[l.key] && <span className="badge text-bg-success-subtle text-success-emphasis ms-auto">ready</span>}
                </li>
              ))}
            </ul>
          </div>
        </div>
        <details className="card shadow-sm mt-3 code-cols">
          <summary className="card-body py-2 small fw-semibold">Columns</summary>
          <ul className="list-unstyled small px-3 pb-3 mb-0">
            {p.columns.map((c) => <li key={c.index} className="text-break"><code>{c.name}</code></li>)}
          </ul>
        </details>
        <p className="small text-body-secondary mt-3 mb-0">
          <i className="bi bi-lock-fill me-1" />Code runs in this browser on a copy of the data. Nothing is uploaded. Each language downloads once the first time you run it, then your browser keeps it.
        </p>
      </div>

      <div className="col-lg-9 min-w-0">
        <div className="d-flex flex-wrap gap-2 align-items-center mb-3">
          <h2 className="h5 mb-0 me-auto">Notebook</h2>
          <button className="btn btn-sm btn-primary" onClick={runAll} disabled={anyBusy}><i className="bi bi-play-fill me-1" />Run all</button>
          <button className="btn btn-sm btn-outline-secondary" onClick={() => setRuns({})}><i className="bi bi-eraser me-1" />Clear outputs</button>
        </div>

        <AnimatePresence initial={false}>
          {cells.map((c, i) => (
            <motion.div key={c.id} layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.18 }}>
              <CellView c={c} n={i + 1} run={runs[c.id]} first={i === 0} last={i === cells.length - 1}
                onCode={(code) => edit(c.id, { code })} onLang={(lang) => edit(c.id, { lang })}
                onRun={() => run(c)} onStop={() => stop(c)} onRemove={() => remove(c.id)} onMove={(d) => move(c.id, d)}
                onUse={(t) => useTable(c, t)} onDownload={(t) => download(c, t)} onAddBelow={() => add(c.lang, "", c.id)} started={!!started[c.lang]} />
            </motion.div>
          ))}
        </AnimatePresence>

        <div className="d-flex flex-wrap gap-2 mb-3">
          {LANGS.map((l) => (
            <button key={l.key} className="btn btn-sm btn-outline-primary" onClick={() => add(l.key)}><i className="bi bi-plus-lg me-1" />{l.name} cell</button>
          ))}
        </div>

        {PROXY && (
          <AiAssist studio="Code" label="Write code with AI" task="write code" compact
            system={`Write code for a notebook cell that works on the researcher's dataset, from what they ask for below the dataset profile. Python: the data is the pandas DataFrame df; pandas, numpy, scipy, statsmodels and matplotlib are available; no internet and no other packages. R: the data is the data frame df; base R and its recommended packages only. SQL: DuckDB dialect; the data is the table data. Use only column names that appear in the profile. Reply with the code only, in one fenced block whose first line is \`\`\`python, \`\`\`r or \`\`\`sql, with short comments inside the code. If the request is unclear, choose the simplest reading and say so in a comment. Never drop or overwrite rows silently: make a new object and show it.`}
            build={() => `${profileSummary(p)}\n\nLanguage: ${meta(lastLang).name} (unless I ask for another)\nWhat I want the code to do: [describe it here]`}
            uses={[{ label: "Put in a new cell", icon: "bi-plus-square", run: (t) => { const x = fromReply(t, lastLang); add(x.lang, x.code); } }]} />
        )}
      </div>
    </div>
  );
}

/** Take the code out of an AI reply: the first fenced block, and its language if named. */
export function fromReply(t: string, fallback: Lang): { lang: Lang; code: string } {
  const m = /```([A-Za-z]*)[^\n]*\n([\s\S]*?)```/.exec(t);
  if (!m) return { lang: fallback, code: t.trim() };
  const tag = m[1].toLowerCase();
  const lang: Lang = tag === "python" || tag === "py" ? "python" : tag === "r" ? "r" : tag === "sql" ? "sql" : fallback;
  return { lang, code: m[2].replace(/\s+$/, "") };
}

function CellView({ c, n, run, first, last, started, onCode, onLang, onRun, onStop, onRemove, onMove, onUse, onDownload, onAddBelow }: {
  c: Cell; n: number; run?: Run; first: boolean; last: boolean; started: boolean;
  onCode: (s: string) => void; onLang: (l: Lang) => void; onRun: () => void; onStop: () => void; onRemove: () => void; onMove: (d: -1 | 1) => void;
  onUse: (t: Table) => void; onDownload: (t: Table) => void; onAddBelow: () => void;
}) {
  const ta = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(76, el.scrollHeight + 2)}px`;
  }, [c.code]);
  const key = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && (e.shiftKey || e.ctrlKey || e.metaKey)) { e.preventDefault(); onRun(); return; }
    if (e.key === "Tab" && !e.shiftKey) {
      e.preventDefault();
      const el = e.currentTarget;
      const s = el.selectionStart;
      const v = el.value;
      onCode(v.slice(0, s) + "    " + v.slice(el.selectionEnd));
      requestAnimationFrame(() => { el.selectionStart = el.selectionEnd = s + 4; });
    }
  };
  const busy = !!run?.busy;
  const r = run?.result;
  const m = meta(c.lang);
  return (
    <div className={`card shadow-sm mb-3 code-cell${busy ? " busy" : ""}`}>
      <div className="card-header d-flex flex-wrap align-items-center gap-2 py-2">
        <span className="text-body-secondary small num">[{n}]</span>
        <select className="form-select form-select-sm w-auto" value={c.lang} onChange={(e) => onLang(e.target.value as Lang)} aria-label={`Language of cell ${n}`}>
          {LANGS.map((l) => <option key={l.key} value={l.key}>{l.name}</option>)}
        </select>
        {busy ? (
          <button className="btn btn-sm btn-outline-danger" onClick={onStop} title="Stop and restart this language"><i className="bi bi-stop-fill me-1" />Stop</button>
        ) : (
          <button className="btn btn-sm btn-primary" onClick={onRun} title="Run (Shift+Enter)"><i className="bi bi-play-fill me-1" />Run</button>
        )}
        <div className="ms-auto btn-group btn-group-sm" role="group" aria-label={`Cell ${n} actions`}>
          <button className="btn btn-outline-secondary" onClick={() => onMove(-1)} disabled={first} aria-label="Move cell up"><i className="bi bi-arrow-up" /></button>
          <button className="btn btn-outline-secondary" onClick={() => onMove(1)} disabled={last} aria-label="Move cell down"><i className="bi bi-arrow-down" /></button>
          <button className="btn btn-outline-secondary" onClick={onAddBelow} aria-label="Add a cell below"><i className="bi bi-plus-lg" /></button>
          <button className="btn btn-outline-danger" onClick={onRemove} aria-label="Delete cell"><i className="bi bi-trash" /></button>
        </div>
      </div>
      <textarea id={`cell-${c.id}`} ref={ta} className="form-control code-input border-0 rounded-0" value={c.code} onChange={(e) => onCode(e.target.value)} onKeyDown={key}
        spellCheck={false} autoCapitalize="off" autoCorrect="off" autoComplete="off" aria-label={`${m.name} code, cell ${n}`} placeholder={`${m.name} code. Shift+Enter runs it.`} />
      {busy && (
        <div className="card-footer small text-body-secondary d-flex align-items-center gap-2">
          <span className="spinner-border spinner-border-sm" aria-hidden />
          {started ? "Running…" : `Starting ${m.name}. The first run downloads ${m.size}; after that it starts quickly.`}
        </div>
      )}
      {r && !busy && <Output r={r} onUse={onUse} onDownload={onDownload} />}
    </div>
  );
}

function Output({ r, onUse, onDownload }: { r: CellResult; onUse: (t: Table) => void; onDownload: (t: Table) => void }) {
  return (
    <div className="card-footer bg-body code-out">
      {r.text && <pre className="code-text mb-2">{r.text}</pre>}
      {r.error && <pre className="code-text code-error mb-2" role="alert">{r.error}</pre>}
      {r.reports?.map((x, i) => <ReportBlocks key={i} r={x} name="result" />)}
      {r.tables.map((t, i) => (
        <div key={i} className="mb-2">
          <div className="table-responsive code-table">
            <table className="table table-sm table-striped table-hover mb-0 small">
              <thead><tr>{t.columns.map((h, k) => <th key={k} scope="col">{h}</th>)}</tr></thead>
              <tbody>{t.rows.map((row, k) => <tr key={k}>{row.map((v, j) => <td key={j} className={v === null ? "text-body-tertiary" : undefined}>{v ?? "NA"}</td>)}</tr>)}</tbody>
            </table>
          </div>
          <div className="d-flex flex-wrap gap-2 align-items-center mt-2">
            <span className="small text-body-secondary me-auto"><span className="num">{int(t.total)}</span> rows × <span className="num">{t.columns.length}</span> columns{t.total > t.rows.length ? `, first ${t.rows.length} shown` : ""}</span>
            <button className="btn btn-sm btn-outline-secondary" onClick={() => onDownload(t)}><i className="bi bi-download me-1" />CSV</button>
            <button className="btn btn-sm btn-outline-success" onClick={() => onUse(t)} title="Make this table the data every studio uses. You can undo it in the Clean studio."><i className="bi bi-check2-circle me-1" />Use as working data</button>
          </div>
        </div>
      ))}
      {r.images.map((src, i) => <img key={i} src={src} alt={`Figure ${i + 1} drawn by this cell`} className="img-fluid rounded border bg-white mb-2 d-block" />)}
      <div className="small text-body-tertiary">{r.ok ? "Done" : "Stopped with an error"} in {(r.ms / 1000).toFixed(r.ms < 10000 ? 2 : 1)} s</div>
    </div>
  );
}
