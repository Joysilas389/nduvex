import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { AiAssist } from "../ai/AiAssist";
import { PROXY } from "../ai/client";
import { profileSummary } from "../ai/payloads";
import type { CleanLog } from "../components/CleanView";
import { int } from "../format";
import { useProject } from "../project/store";
import type { DatasetProfile } from "../types";
import { CodeEditor } from "./CodeEditor";
import { ReportBlocks } from "./ReportBlocks";
import { runtime, type Data } from "./runtimes";
import type { CellResult, Lang, Table } from "./types";

// The Code studio: an advanced, syntax-highlighted Python, R and SQL notebook running
// entirely in this browser on the active working dataset.

type Cell = { id: number; lang: Lang; code: string; label?: string; collapsed?: boolean };
type Run = { busy: boolean; result?: CellResult };

const LANGS: { key: Lang; name: string; icon: string; data: string; size: string; color: string }[] = [
  { key: "python", name: "Python", icon: "bi-filetype-py", data: "df (pandas)", size: "about 25 MB", color: "#3b82f6" },
  { key: "r", name: "R", icon: "bi-r-circle", data: "df (data frame)", size: "about 20 MB", color: "#0891b2" },
  { key: "sql", name: "SQL", icon: "bi-database", data: "table data", size: "about 10 MB", color: "#10b981" },
];
const meta = (l: Lang) => LANGS.find((x) => x.key === l)!;

const STARTERS: Record<Lang, string> = {
  python: '# The working data is the pandas DataFrame df\ndf.describe(include="all")',
  r: "# The working data is the data frame df\nsummary(df)",
  sql: "-- The working data is the table data\nSELECT * FROM data LIMIT 20;",
};

const SNIPPETS: { label: string; lang: Lang; code: string }[] = [
  {
    label: "Missing values",
    lang: "python",
    code: "# Count and % missing per column\nmiss = df.isna().sum()\nmiss[miss > 0].to_frame('missing').assign(pct=(miss[miss > 0] / len(df) * 100).round(1))",
  },
  {
    label: "Correlations",
    lang: "python",
    code: "# Numeric correlation matrix\ndf.select_dtypes('number').corr().round(3)",
  },
  {
    label: "Histogram plot",
    lang: "python",
    code: "import matplotlib.pyplot as plt\nnum_cols = df.select_dtypes('number').columns\nfig, ax = plt.subplots(figsize=(6.4, 3.8))\ndf[num_cols[0]].dropna().hist(bins=24, ax=ax, color='#2563eb', edgecolor='white')\nax.set_title(f'Distribution of {num_cols[0]}')\nax.set_xlabel(num_cols[0])\nax.set_ylabel('Count')\nplt.tight_layout()",
  },
  {
    label: "Group summary (SQL)",
    lang: "sql",
    code: "-- Row count check & distinct preview\nSELECT COUNT(*) AS total_rows\nFROM data;",
  },
  {
    label: "R summary & structure",
    lang: "r",
    code: "# Quick overview of rows, columns, and summary stats\ndim(df)\nsummary(df)",
  },
  {
    label: "R boxplot",
    lang: "r",
    code: "# Boxplot of first numeric column\nnums <- sapply(df, is.numeric)\nif (any(nums)) {\n  col <- names(df)[which(nums)[1]]\n  boxplot(df[[col]], main = col, col = '#dbeafe', border = '#1e40af')\n}",
  },
];

const STORE = "nduvex-notebook";
function loadCells(): Cell[] {
  try {
    const x = JSON.parse(localStorage.getItem(STORE) ?? "null") as Cell[] | null;
    if (Array.isArray(x) && x.length) return x.filter((c) => c && typeof c.code === "string" && LANGS.some((l) => l.key === c.lang));
  } catch { /* blocked */ }
  return [
    { id: 1, lang: "sql", code: STARTERS.sql },
    { id: 2, lang: "python", code: STARTERS.python },
    { id: 3, lang: "r", code: STARTERS.r },
  ];
}

function downloadBlob(text: string, name: string, type: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}

export function CodeStudio({ p, file, onFile, onApply }: { p: DatasetProfile | null; file: File | null; onFile: (f: File) => void; onApply: (f: File, log: CleanLog) => void }) {
  const { pendingCodeCell, consumePendingCodeCell, publishAsset, sendAssetToPaper } = useProject();
  const [cells, setCells] = useState<Cell[]>(loadCells);
  const [runs, setRuns] = useState<Record<number, Run>>({});
  const [started, setStarted] = useState<Partial<Record<Lang, boolean>>>({});
  const [lastLang, setLastLang] = useState<Lang>("python");
  const [activeCellId, setActiveCellId] = useState<number | null>(null);
  const [showSnippets, setShowSnippets] = useState(false);
  const [flash, setFlash] = useState("");
  const flashTimer = useRef<number | null>(null);

  const note = (msg: string) => {
    setFlash(msg);
    if (flashTimer.current) window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => setFlash(""), 2200);
  };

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

  const data: Data = useMemo(
    () => (file ? { key: `${file.name}|${file.size}|${file.lastModified}`, file } : { key: "__scratch__", file: new File(["note\n"], "scratch.csv", { type: "text/csv" }) }),
    [file],
  );
  const nextId = () => Math.max(0, ...cells.map((c) => c.id)) + 1;
  const edit = (id: number, patch: Partial<Cell>) => setCells((cs) => cs.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  const add = (lang: Lang, code = "", after?: number) => {
    const c = { id: nextId(), lang, code };
    setLastLang(lang);
    setActiveCellId(c.id);
    setCells((cs) => {
      const i = after === undefined ? cs.length : cs.findIndex((x) => x.id === after) + 1;
      return [...cs.slice(0, i), c, ...cs.slice(i)];
    });
    requestAnimationFrame(() => document.getElementById(`cell-${c.id}`)?.focus());
  };
  const duplicate = (c: Cell) => add(c.lang, c.code, c.id);
  const remove = (id: number) => setCells((cs) => cs.filter((c) => c.id !== id));
  const move = (id: number, d: -1 | 1) => setCells((cs) => {
    const i = cs.findIndex((c) => c.id === id);
    const j = i + d;
    if (j < 0 || j >= cs.length) return cs;
    const out = cs.slice();
    [out[i], out[j]] = [out[j], out[i]];
    return out;
  });

  const insertColumn = (colName: string) => {
    const targetId = activeCellId ?? cells[cells.length - 1]?.id;
    if (!targetId) return;
    const target = cells.find((c) => c.id === targetId);
    if (!target) return;
    const token = target.lang === "sql" ? `"${colName}"` : `'${colName}'`;
    edit(targetId, { code: `${target.code}${target.code && !/\s$/.test(target.code) ? " " : ""}${token}` });
    note(`Inserted ${token} into cell`);
  };

  const run = async (c: Cell) => {
    if (runs[c.id]?.busy) return;
    setActiveCellId(c.id);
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
    const csv = await runtime(c.lang).csv(t.ref);
    const stem = (file?.name ?? "notebook").replace(/\.[^.]+$/, "").replace(/\.(cleaned|code)(-\d+)?$/, "");
    const f = new File([csv], `${stem}.code.csv`, { type: "text/csv" });
    onApply(f, {
      at: new Date().toISOString(), source: p?.source.name ?? "notebook", fingerprint: p?.source.fingerprint ?? "scratch", rows_in: p?.rows ?? 0, rows_out: t.total,
      steps: [{ step: { op: "code", lang: meta(c.lang).name, code: c.code }, summary: `Ran ${meta(c.lang).name} code in the Code studio`, changed: t.total, examples: [], warnings: [] }],
    });
  };
  const downloadCsv = async (c: Cell, t: Table) => {
    const csv = await runtime(c.lang).csv(t.ref);
    downloadBlob(csv, `${(file?.name ?? "result").replace(/\.[^.]+$/, "")}.result.csv`, "text/csv");
  };

  const exportNotebook = (kind: string) => {
    if (!kind) return;
    const stem = (file?.name ?? "nduvex").replace(/\.[^.]+$/, "");
    if (kind === "md") {
      const md = [`# NDUVEX Notebook — ${file?.name ?? "Scratchpad"}`, "", ...cells.flatMap((c, i) => [`## Cell ${i + 1} (${meta(c.lang).name})`, "", "```" + c.lang, c.code, "```", ""])].join("\n");
      downloadBlob(md, `${stem}-notebook.md`, "text/markdown");
    } else if (kind === "py") {
      const py = cells.filter((c) => c.lang === "python").map((c, i) => `# %% Cell ${i + 1}\n${c.code}`).join("\n\n");
      downloadBlob(py || "# No Python cells", `${stem}.py`, "text/x-python");
    } else if (kind === "sql") {
      const sql = cells.filter((c) => c.lang === "sql").map((c, i) => `-- Cell ${i + 1}\n${c.code}`).join("\n\n");
      downloadBlob(sql || "-- No SQL cells", `${stem}.sql`, "application/sql");
    } else if (kind === "json") {
      downloadBlob(JSON.stringify(cells, null, 2), `${stem}.nduvex-notebook.json`, "application/json");
    }
    note("Notebook exported");
  };

  const sendImageToPaper = (src: string, langName: string) => {
    const asset = publishAsset({
      kind: "figure",
      title: `${langName} notebook figure`,
      caption: `Generated in NDUVEX Code Studio (${langName}).`,
      sourceStudio: "code",
      targetSection: "Results",
      imageDataUrl: src,
      widthMm: 140,
    });
    if (asset) sendAssetToPaper(asset.id, "Results", asset.caption);
  };

  const anyBusy = Object.values(runs).some((r) => r.busy);

  return (
    <div className="row g-3">
      {/* Left sidebar: optional data, runtimes, click-to-insert columns */}
      <div className="col-lg-3">
        <div className="card nd-card">
          <div className="card-body">
            <div className="small text-body-secondary mb-1">Working data</div>
            {p && file ? (
              <>
                <div className="fw-semibold text-break">{file.name}</div>
                <div className="small text-body-secondary mb-3">
                  <span className="num">{int(p.rows)}</span> rows · <span className="num">{int(p.columns.length)}</span> columns
                </div>
              </>
            ) : (
              <div className="mb-3">
                <div className="fw-semibold">No dataset attached</div>
                <div className="small text-body-secondary mb-2">Write and run Python, R or SQL freely. Attach a CSV/Excel file anytime to analyse it as <code>df</code> or <code>data</code>.</div>
                <label className="btn btn-outline-primary btn-sm w-100 mb-0">
                  <i className="bi bi-paperclip me-1" />Attach dataset (optional)
                  <input type="file" hidden accept=".csv,.tsv,.txt,.xlsx,.xlsm" onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ""; }} />
                </label>
              </div>
            )}
            <ul className="list-unstyled small mb-0 d-grid gap-2">
              {LANGS.map((l) => (
                <li key={l.key} className="d-flex align-items-center gap-2">
                  <span className="nd-lang-dot" style={{ background: l.color }} />
                  <span className="fw-semibold">{l.name}</span>
                  <code className="text-body-secondary">{l.data}</code>
                  {started[l.key] && <span className="badge text-bg-success-subtle text-success-emphasis ms-auto">ready</span>}
                </li>
              ))}
            </ul>
          </div>
        </div>

        {p && (
          <details className="card nd-card mt-3 code-cols" open={p.columns.length <= 16}>
            <summary className="card-body py-2 small fw-semibold d-flex align-items-center justify-content-between">
              <span><i className="bi bi-layout-three-columns me-1 text-primary" />Columns ({p.columns.length})</span>
              <span className="text-body-secondary fw-normal" style={{ fontSize: "0.72rem" }}>tap to insert</span>
            </summary>
            <div className="px-3 pb-3 d-flex flex-wrap gap-1">
              {p.columns.map((c) => (
                <button
                  key={c.index}
                  type="button"
                  className="btn btn-sm btn-light border py-0 px-2 font-monospace nd-col-chip"
                  title={`Click to insert ${c.name}`}
                  onClick={() => insertColumn(c.name)}
                >
                  {c.name}
                </button>
              ))}
            </div>
          </details>
        )}

        <p className="small text-body-secondary mt-3 mb-0">
          <i className="bi bi-lock-fill me-1" />Runs 100% in this browser. Languages download once and cache locally.
        </p>
      </div>

      {/* Main notebook workspace */}
      <div className="col-lg-9 min-w-0">
        <div className="d-flex flex-wrap gap-2 align-items-center mb-3 p-2 px-3 rounded-3 border bg-body-tertiary">
          <h2 className="h6 mb-0 me-auto fw-bold">
            <i className="bi bi-journal-code me-1 text-primary" />Notebook
            <span className="text-body-secondary fw-normal ms-2 small">{cells.length} cell{cells.length === 1 ? "" : "s"}</span>
          </h2>
          {flash && <span className="small text-success fw-medium"><i className="bi bi-check2 me-1" />{flash}</span>}
          <button type="button" className="btn btn-sm btn-primary" onClick={runAll} disabled={anyBusy}>
            <i className="bi bi-play-fill me-1" />Run all
          </button>
          <button type="button" className={`btn btn-sm ${showSnippets ? "btn-secondary" : "btn-outline-secondary"}`} onClick={() => setShowSnippets((v) => !v)}>
            <i className="bi bi-lightning-charge me-1" />Snippets
          </button>
          <select className="form-select form-select-sm w-auto" aria-label="Export notebook" value="" onChange={(e) => { exportNotebook(e.target.value); e.target.value = ""; }}>
            <option value="">Export…</option>
            <option value="md">Markdown (.md)</option>
            <option value="py">Python script (.py)</option>
            <option value="sql">SQL script (.sql)</option>
            <option value="json">Notebook backup (.json)</option>
          </select>
          <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setRuns({})} title="Clear all cell outputs">
            <i className="bi bi-eraser" />
          </button>
        </div>

        <AnimatePresence>
          {showSnippets && (
            <motion.div className="card nd-card mb-3" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }}>
              <div className="card-body py-2 px-3">
                <div className="small fw-semibold text-body-secondary mb-2">Insert a ready-to-run scientific snippet:</div>
                <div className="d-flex flex-wrap gap-2">
                  {SNIPPETS.map((s) => (
                    <button key={s.label} type="button" className="btn btn-sm btn-outline-primary" onClick={() => { add(s.lang, s.code); setShowSnippets(false); note(`Added ${s.label}`); }}>
                      <span className="nd-lang-dot me-1" style={{ background: meta(s.lang).color }} />{s.label}
                    </button>
                  ))}
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence initial={false}>
          {cells.map((c, i) => (
            <motion.div key={c.id} layout="position" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}>
              <CellView
                c={c}
                n={i + 1}
                run={runs[c.id]}
                first={i === 0}
                last={i === cells.length - 1}
                started={!!started[c.lang]}
                active={activeCellId === c.id}
                onFocus={() => setActiveCellId(c.id)}
                onCode={(code) => edit(c.id, { code })}
                onLang={(lang) => edit(c.id, { lang })}
                onToggleCollapse={() => edit(c.id, { collapsed: !c.collapsed })}
                onCopy={async () => { await navigator.clipboard.writeText(c.code).catch(() => undefined); note("Code copied"); }}
                onDuplicate={() => duplicate(c)}
                onRun={() => run(c)}
                onStop={() => stop(c)}
                onRemove={() => remove(c.id)}
                onMove={(d) => move(c.id, d)}
                onUse={(t) => useTable(c, t)}
                onDownload={(t) => downloadCsv(c, t)}
                onAddBelow={() => add(c.lang, "", c.id)}
                onSendImage={(src) => sendImageToPaper(src, meta(c.lang).name)}
              />
            </motion.div>
          ))}
        </AnimatePresence>

        <div className="d-flex flex-wrap gap-2 mb-3">
          {LANGS.map((l) => (
            <button key={l.key} type="button" className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1" onClick={() => add(l.key)}>
              <span className="nd-lang-dot" style={{ background: l.color }} />
              <i className="bi bi-plus-lg" />{l.name} cell
            </button>
          ))}
        </div>

        {PROXY && (
          <AiAssist
            studio="Code"
            label="Write code with AI"
            task="write code"
            compact
            system={`Write code for a notebook cell that works on the researcher's dataset, from what they ask for below the dataset profile. Python: the data is the pandas DataFrame df; pandas, numpy, scipy, statsmodels and matplotlib are available; no internet and no other packages. R: the data is the data frame df; base R and its recommended packages only. SQL: DuckDB dialect; the data is the table data. Use only column names that appear in the profile. Reply with the code only, in one fenced block whose first line is \`\`\`python, \`\`\`r or \`\`\`sql, with short comments inside the code. If the request is unclear, choose the simplest reading and say so in a comment. Never drop or overwrite rows silently: make a new object and show it.`}
            build={() => `${p ? profileSummary(p) : "No dataset attached (standalone notebook scratchpad)."}\n\nLanguage: ${meta(lastLang).name} (unless I ask for another)\nWhat I want the code to do: [describe it here]`}
            uses={[{ label: "Put in a new cell", icon: "bi-plus-square", run: (t) => { const x = fromReply(t, lastLang); add(x.lang, x.code); } }]}
          />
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

function CellView({
  c, n, run, first, last, started, active,
  onFocus, onCode, onLang, onToggleCollapse, onCopy, onDuplicate, onRun, onStop, onRemove, onMove, onUse, onDownload, onAddBelow, onSendImage,
}: {
  c: Cell; n: number; run?: Run; first: boolean; last: boolean; started: boolean; active: boolean;
  onFocus: () => void; onCode: (s: string) => void; onLang: (l: Lang) => void; onToggleCollapse: () => void;
  onCopy: () => void; onDuplicate: () => void; onRun: () => void; onStop: () => void; onRemove: () => void;
  onMove: (d: -1 | 1) => void; onUse: (t: Table) => void; onDownload: (t: Table) => void; onAddBelow: () => void; onSendImage: (src: string) => void;
}) {
  const busy = !!run?.busy;
  const r = run?.result;
  const m = meta(c.lang);
  return (
    <div className={`card nd-card mb-3 nd-code-cell${busy ? " busy" : ""}${active ? " active" : ""}`} style={{ "--cell-color": m.color } as React.CSSProperties}>
      <div className="card-header bg-transparent d-flex flex-wrap align-items-center gap-2 py-2 px-3 nd-cell-head">
        <span className="nd-cell-idx num">[{n}]</span>
        <span className="nd-lang-dot" style={{ background: m.color }} />
        <select className="form-select form-select-sm w-auto fw-semibold" value={c.lang} onChange={(e) => onLang(e.target.value as Lang)} aria-label={`Language of cell ${n}`}>
          {LANGS.map((l) => <option key={l.key} value={l.key}>{l.name}</option>)}
        </select>
        {busy ? (
          <button type="button" className="btn btn-sm btn-outline-danger" onClick={onStop} title="Stop and restart this language"><i className="bi bi-stop-fill me-1" />Stop</button>
        ) : (
          <button type="button" className="btn btn-sm btn-primary" onClick={onRun} title="Run (Shift+Enter)"><i className="bi bi-play-fill me-1" />Run</button>
        )}
        {r && !busy && (
          <span className={`badge ${r.ok ? "text-bg-success-subtle text-success-emphasis" : "text-bg-danger-subtle text-danger-emphasis"}`}>
            {r.ok ? "OK" : "Error"} · {(r.ms / 1000).toFixed(r.ms < 10000 ? 2 : 1)}s
          </span>
        )}
        <div className="ms-auto btn-group btn-group-sm" role="group" aria-label={`Cell ${n} actions`}>
          <button type="button" className="btn btn-outline-secondary" onClick={onCopy} title="Copy code" aria-label="Copy code"><i className="bi bi-clipboard" /></button>
          <button type="button" className="btn btn-outline-secondary" onClick={onDuplicate} title="Duplicate cell" aria-label="Duplicate cell"><i className="bi bi-copy" /></button>
          <button type="button" className="btn btn-outline-secondary" onClick={() => onMove(-1)} disabled={first} title="Move up" aria-label="Move cell up"><i className="bi bi-arrow-up" /></button>
          <button type="button" className="btn btn-outline-secondary" onClick={() => onMove(1)} disabled={last} title="Move down" aria-label="Move cell down"><i className="bi bi-arrow-down" /></button>
          <button type="button" className="btn btn-outline-secondary" onClick={onAddBelow} title="Add cell below" aria-label="Add a cell below"><i className="bi bi-plus-lg" /></button>
          <button type="button" className="btn btn-outline-danger" onClick={onRemove} title="Delete cell" aria-label="Delete cell"><i className="bi bi-trash" /></button>
        </div>
      </div>

      <CodeEditor
        id={`cell-${c.id}`}
        lang={c.lang}
        value={c.code}
        onChange={onCode}
        onRun={onRun}
        onFocus={onFocus}
        ariaLabel={`${m.name} code, cell ${n}`}
        placeholder={`${m.name} code. Shift+Enter runs it · Ctrl+/ toggles comment.`}
      />

      {busy && (
        <div className="card-footer small text-body-secondary d-flex align-items-center gap-2">
          <span className="spinner-border spinner-border-sm text-primary" aria-hidden />
          {started ? "Running…" : `Starting ${m.name}. First run downloads ${m.size}, then caches locally.`}
        </div>
      )}
      {r && !busy && (
        <div className="card-footer bg-body code-out">
          <div className="d-flex align-items-center justify-content-between mb-2">
            <span className="small text-body-secondary fw-semibold">Output</span>
            <button type="button" className="btn btn-link btn-sm p-0 text-decoration-none" onClick={onToggleCollapse}>
              {c.collapsed ? "Show output" : "Collapse"}
            </button>
          </div>
          {!c.collapsed && <Output r={r} onUse={onUse} onDownload={onDownload} onSendImage={onSendImage} />}
        </div>
      )}
    </div>
  );
}

function Output({ r, onUse, onDownload, onSendImage }: { r: CellResult; onUse: (t: Table) => void; onDownload: (t: Table) => void; onSendImage: (src: string) => void }) {
  return (
    <>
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
            <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => onDownload(t)}><i className="bi bi-download me-1" />CSV</button>
            <button type="button" className="btn btn-sm btn-outline-success" onClick={() => onUse(t)} title="Make this table the data every studio uses. Undo in Clean studio."><i className="bi bi-check2-circle me-1" />Use as working data</button>
          </div>
        </div>
      ))}
      {r.images.map((src, i) => (
        <div key={i} className="mb-2">
          <img src={src} alt={`Figure ${i + 1} drawn by this cell`} className="img-fluid rounded border bg-white mb-2 d-block" />
          <button type="button" className="btn btn-sm btn-outline-primary" onClick={() => onSendImage(src)}>
            <i className="bi bi-robot me-1" />Send figure to Paper / Poster
          </button>
        </div>
      ))}
    </>
  );
}
