import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DatasetProfile } from "../types";
import { int } from "../format";
import type { GridIn, GridOut } from "../engine/gridWorker";

const RH = 26;          // row height
const HEAD = 52;        // two header rows: letters + names
const RN = 64;          // row-number column
const CAP = 12_000_000; // browsers limit element height; scale above this
const BLOCK = 200;
const MISSING = new Set(["", "NA", "N/A", "n/a", "na", "NULL", "null", "None", "NaN", "nan", "."]);

const letters = (i: number) => { let s = ""; i++; while (i > 0) { const r = (i - 1) % 26; s = String.fromCharCode(65 + r) + s; i = Math.floor((i - 1) / 26); } return s; };

/** Excel-style grid over the whole file. Read-only: NDUVEX never changes data. */
export function SheetView({ p, file }: { p: DatasetProfile; file: File | null }) {
  const canGrid = !!file && p.source.format !== "parquet" && !!p.source.delimiter;
  const worker = useRef<Worker | null>(null);
  const [state, setState] = useState<{ kind: "indexing"; f: number } | { kind: "ready"; rows: number } | { kind: "error"; msg: string }>({ kind: "indexing", f: 0 });
  const [blocks, setBlocks] = useState<Map<number, string[][]>>(new Map());
  const pending = useRef(new Set<number>());
  const scroller = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewH, setViewH] = useState(480);
  const [sel, setSel] = useState<[number, number]>([0, 0]);
  const [goto, setGoto] = useState("");

  const rows = state.kind === "ready" ? state.rows : 0;
  const cols = p.columns;
  const numeric = useMemo(() => new Set(cols.filter((c) => c.numeric && c.kinds.text === 0).map((c) => c.index)), [cols]);
  const widths = useMemo(() => cols.map((c) => {
    const sample = Math.max(c.name.length, ...p.preview.slice(0, 30).map((r) => (r[c.index] ?? "").length));
    return Math.max(80, Math.min(260, 16 + sample * 7.4));
  }), [cols, p.preview]);
  const totalW = RN + widths.reduce((a, b) => a + b, 0);

  useEffect(() => {
    if (!canGrid) return;
    const w = new Worker(new URL("../engine/gridWorker.ts", import.meta.url), { type: "module" });
    worker.current = w;
    w.onmessage = (e: MessageEvent<GridOut>) => {
      const m = e.data;
      if (m.type === "indexing") setState({ kind: "indexing", f: m.done / Math.max(1, m.total) });
      else if (m.type === "ready") setState({ kind: "ready", rows: m.rows });
      else if (m.type === "rows") { pending.current.delete(m.id); setBlocks((b) => new Map(b).set(m.id, m.rows)); }
      else setState({ kind: "error", msg: m.message });
    };
    w.postMessage({ type: "index", file, delimiter: p.source.delimiter } as GridIn);
    return () => w.terminate();
  }, [canGrid, file, p.source.delimiter]);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setViewH(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, [state.kind]);

  const bodyH = Math.min(rows * RH, CAP);
  const visible = Math.max(1, Math.ceil((viewH - HEAD) / RH));
  const maxScroll = Math.max(1, HEAD + bodyH - viewH + 18);
  const maxFirst = Math.max(0, rows - visible + 1);
  const first = Math.min(maxFirst, Math.max(0, Math.round((scrollTop / maxScroll) * maxFirst)));
  const scrollToRow = useCallback((r: number) => {
    const el = scroller.current;
    if (!el) return;
    if (r < first) el.scrollTop = (r / Math.max(1, maxFirst)) * maxScroll;
    else if (r >= first + visible - 1) el.scrollTop = ((r - visible + 2) / Math.max(1, maxFirst)) * maxScroll;
  }, [first, visible, maxFirst, maxScroll]);

  // Fetch the blocks that cover the window.
  useEffect(() => {
    if (state.kind !== "ready" || !worker.current) return;
    for (let b = Math.floor(first / BLOCK); b <= Math.floor((first + visible) / BLOCK); b++) {
      if (b * BLOCK >= rows || blocks.has(b) || pending.current.has(b)) continue;
      pending.current.add(b);
      worker.current.postMessage({ type: "rows", id: b, start: b * BLOCK, count: BLOCK } as GridIn);
    }
  }, [first, visible, rows, state.kind, blocks]);

  const cell = (r: number, c: number): string | undefined => blocks.get(Math.floor(r / BLOCK))?.[r % BLOCK]?.[c];
  const [sr, sc] = sel;
  const selValue = cell(sr, sc);

  const onKey = (e: React.KeyboardEvent) => {
    const step: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1], PageUp: [-visible, 0], PageDown: [visible, 0] };
    let d = step[e.key];
    if (e.key === "Home") d = e.ctrlKey ? [-sr, -sc] : [0, -sc];
    if (e.key === "End") d = e.ctrlKey ? [rows - 1 - sr, cols.length - 1 - sc] : [0, cols.length - 1 - sc];
    if (!d) return;
    e.preventDefault();
    const nr = Math.max(0, Math.min(rows - 1, sr + d[0]));
    const nc = Math.max(0, Math.min(cols.length - 1, sc + d[1]));
    setSel([nr, nc]);
    scrollToRow(nr);
  };
  const jump = (e: React.FormEvent) => {
    e.preventDefault();
    const r = Math.max(1, Math.min(rows, parseInt(goto.replace(/\D/g, ""), 10) || 1)) - 1;
    setSel([r, sc]);
    const el = scroller.current;
    if (el) el.scrollTop = (Math.min(r, maxFirst) / Math.max(1, maxFirst)) * maxScroll;
    el?.focus();
  };

  if (!canGrid) {
    return <div className="alert alert-secondary">The full grid is available for delimited text files. For this file, use the Data preview tab.</div>;
  }
  if (state.kind === "error") return <div className="alert alert-danger">Could not open the grid: {state.msg}</div>;
  if (state.kind === "indexing") {
    return (
      <div className="card"><div className="card-body">
        <p className="mb-2">Indexing rows so the whole file can be scrolled…</p>
        <div className="progress" role="progressbar" aria-valuenow={Math.round(state.f * 100)} aria-valuemin={0} aria-valuemax={100}>
          <div className="progress-bar progress-bar-striped progress-bar-animated" style={{ width: `${state.f * 100}%` }}>{Math.round(state.f * 100)}%</div>
        </div>
      </div></div>
    );
  }

  const rowsOnScreen = Array.from({ length: Math.min(visible + 1, rows - first) }, (_, i) => first + i);
  return (
    <div className="card sheet">
      <div className="card-header d-flex flex-wrap gap-2 align-items-center py-2">
        <span className="sheet-namebox font-monospace">{letters(sc)}{sr + 1}</span>
        <span className="sheet-fx text-body-secondary fst-italic">fx</span>
        <span className="sheet-formula font-monospace flex-grow-1 text-truncate" title={selValue}>{selValue === undefined ? "" : selValue === "" ? <span className="text-body-tertiary">(empty)</span> : selValue}</span>
        <form className="d-flex gap-1" onSubmit={jump}>
          <input className="form-control form-control-sm" style={{ width: 110 }} inputMode="numeric" placeholder="Go to row" aria-label="Go to row" value={goto} onChange={(e) => setGoto(e.target.value)} />
          <button className="btn btn-sm btn-outline-secondary" type="submit" aria-label="Go"><i className="bi bi-arrow-return-left" /></button>
        </form>
      </div>
      <div className="sheet-scroll" ref={scroller} tabIndex={0} onKeyDown={onKey} onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)} aria-label={`Spreadsheet of ${p.source.name}, ${rows} rows`} role="grid" aria-rowcount={rows + 1} aria-colcount={cols.length}>
        <div style={{ height: HEAD + bodyH, width: totalW, position: "relative" }}>
          <table className="sheet-table" style={{ width: totalW }}>
            <colgroup><col style={{ width: RN }} />{widths.map((w, i) => <col key={i} style={{ width: w }} />)}</colgroup>
            <thead>
              <tr className="letters"><th className="corner" />{cols.map((c) => <th key={c.index} className={c.index === sc ? "on" : ""}>{letters(c.index)}</th>)}</tr>
              <tr className="names"><th className="corner">#</th>{cols.map((c) => <th key={c.index} title={c.name}>{c.name}</th>)}</tr>
            </thead>
            <tbody>
              {rowsOnScreen.map((r) => (
                <tr key={r}>
                  <th className={r === sr ? "on" : ""}>{int(r + 1)}</th>
                  {cols.map((c) => {
                    const v = cell(r, c.index);
                    const miss = v !== undefined && MISSING.has(v.trim());
                    const cls = [r === sr && c.index === sc ? "sel" : "", miss ? "miss" : "", numeric.has(c.index) ? "n" : ""].join(" ");
                    return <td key={c.index} className={cls} onClick={() => setSel([r, c.index])}>{v === undefined ? "" : v === "" ? "" : v}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className="card-footer small text-body-secondary d-flex flex-wrap gap-3 justify-content-between">
        <span>{int(rows)} rows × {cols.length} columns · read-only, exactly as stored</span>
        <span><i className="bi bi-square-fill text-warning-emphasis opacity-25" /> tinted cells are read as missing · arrow keys move the selection</span>
      </div>
    </div>
  );
}
