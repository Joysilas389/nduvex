import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { DatasetProfile } from "../../../types";
import type { Agg, ChartData, ChartSpec, Period, XYData } from "../../../engine/chartWorker";
import { int, num } from "../../../format";
import { downloadPng, downloadSvg } from "../exporting";
import { analysisVars, missingTokens } from "../vars";
import { useProject } from "../../../project/store";
import { JOURNAL_THEMES, getJournalTheme, svgToPngDataUrl } from "../../../viz/theme";
import { PALETTES, SIZES } from "../charts/suggest";
import { GROUPS, KINDS, type ChartKind } from "./catalogue";
import { BuilderSVG } from "./render";

// The chart builder: more than forty chart types from any columns, with live preview,
// hover details, a data table, and SVG or print-quality PNG export.

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, (r: { data?: ChartData; error?: string }) => void>();
function chartData(file: File, delimiter: string, spec: ChartSpec): Promise<{ data?: ChartData; error?: string }> {
  if (!worker) {
    worker = new Worker(new URL("../../../engine/chartWorker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<{ id: number; data?: ChartData; error?: string }>) => { pending.get(e.data.id)?.(e.data); pending.delete(e.data.id); };
    worker.onerror = (ev) => {
      const err = ev.message || "Chart worker encountered an unexpected error.";
      pending.forEach((cb) => cb({ error: err }));
      pending.clear();
      worker?.terminate();
      worker = null;
    };
  }
  const id = ++seq;
  return new Promise((ok) => { pending.set(id, ok); worker!.postMessage({ id, file, delimiter, spec }); });
}

const AGGS: [Agg, string][] = [["count", "Count of rows"], ["sum", "Sum"], ["mean", "Mean"], ["median", "Median"], ["min", "Minimum"], ["max", "Maximum"]];
const PERIODS: [Period, string][] = [["day", "Day"], ["week", "Week"], ["month", "Month"], ["quarter", "Quarter"], ["year", "Year"]];

export function ChartBuilder({ p, file }: { p: DatasetProfile; file: File | null }) {
  const vars = useMemo(() => analysisVars(p), [p]);
  const numeric = useMemo(() => p.columns.filter((c) => c.numeric && c.numeric.count > 0).map((c) => c.name), [p]);
  const dates = useMemo(() => vars.filter((v) => v.kind === "date").map((v) => v.name), [vars]);
  const cats = useMemo(() => [...vars.filter((v) => v.kind === "label").map((v) => v.name), ...p.columns.filter((c) => c.numeric && c.distinct <= 20 && !vars.some((v) => v.name === c.name && v.kind === "label")).map((c) => c.name)], [vars, p]);
  const seriesCols = useMemo(() => p.columns.filter((c) => c.distinct >= 2 && c.distinct <= 15).map((c) => c.name), [p]);

  const { publishAsset, sendAssetToPaper } = useProject();
  const [group, setGroup] = useState<string>(GROUPS[0]);
  const [kind, setKind] = useState<ChartKind>(KINDS[0]);
  const [x, setX] = useState("");
  const [y, setY] = useState("");
  const [series, setSeries] = useState("");
  const [size, setSize] = useState("");
  const [agg, setAgg] = useState<Agg>("count");
  const [period, setPeriod] = useState<Period>("month");
  const [sort, setSort] = useState<"value" | "label" | "none">("value");
  const [maxCats, setMaxCats] = useState(15);
  const [title, setTitle] = useState("");
  const [subtitle, setSubtitle] = useState("");
  const [source, setSource] = useState(() => `Source: ${p.source.name} · NDUVEX`);
  const [themeId, setThemeId] = useState("editorial");
  const [xl, setXl] = useState<string | null>(null);
  const [yl, setYl] = useState<string | null>(null);
  const [palette, setPalette] = useState("default");
  const [width, setWidth] = useState("mid");
  const [labels, setLabels] = useState(true);
  const [table, setTable] = useState(false);
  const [data, setData] = useState<ChartData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const svg = useRef<SVGSVGElement>(null);

  const xOptions = kind.x === "num" ? numeric : kind.x === "date" ? (dates.length ? dates : p.columns.map((c) => c.name)) : cats;
  // Keep choices valid when the chart type changes.
  useEffect(() => {
    if (!xOptions.includes(x)) setX(xOptions[0] ?? "");
    if (kind.y === "none") setY("");
    if (kind.y === "required" && !numeric.includes(y)) setY(numeric.find((n) => n !== xOptions[0]) ?? "");
    if (kind.series === "none") setSeries("");
    if (kind.series === "required" && !series) setSeries(seriesCols.find((s) => s !== xOptions[0]) ?? "");
    if (kind.size === "required" && !size) setSize(numeric[2] ?? numeric[0] ?? "");
    if (kind.y === "required" && agg === "count" && kind.shape !== "xy") setAgg("sum");
  }, [kind]); // eslint-disable-line react-hooks/exhaustive-deps

  const effAgg: Agg = y ? (agg === "count" ? "mean" : agg) : "count";
  const spec: ChartSpec | null = x ? {
    shape: kind.shape, x, y: y || undefined, series: series || undefined, size: size || undefined,
    agg: effAgg, period, maxCats, maxSeries: kind.shape === "xy" ? 3 : 8, sort: kind.shape === "time" ? "label" : sort, missing: missingTokens(p),
  } : null;
  const key = JSON.stringify(spec);

  useEffect(() => {
    if (!file || !spec) return;
    let live = true;
    setBusy(true);
    const t = setTimeout(() => {
      chartData(file, p.source.delimiter ?? ",", spec).then((r) => {
        if (!live) return;
        setBusy(false);
        if (r.error) { setError(r.error); setData(null); } else { setError(null); setData(r.data ?? null); }
      });
    }, 120);
    return () => { live = false; clearTimeout(t); };
  }, [key, file]); // eslint-disable-line react-hooks/exhaustive-deps

  const valueName = y ? `${AGGS.find(([a]) => a === effAgg)![1]} of ${y}` : "Count";
  const defX = kind.shape === "xy" || kind.shape === "dist" ? x : kind.id === "bar" || kind.id.endsWith("_bar") ? valueName : x;
  const defY = kind.shape === "xy" ? y : kind.shape === "dist" ? (["histogram", "freqpoly"].includes(kind.id) ? "Count" : kind.id === "density" ? "Density" : kind.id === "ecdf" ? "Cumulative share" : kind.id === "qq" ? x : x) : kind.id === "bar" || kind.id.endsWith("_bar") ? "" : kind.id.startsWith("percent") ? "Percent" : valueName;
  const activeTheme = getJournalTheme(themeId);
  const opts = {
    title,
    subtitle: subtitle || undefined,
    source: source || undefined,
    theme: activeTheme,
    xLabel: xl ?? (kind.id === "qq" ? "Theoretical normal quantiles" : defX),
    yLabel: yl ?? defY,
    colors: palette === "default" ? activeTheme.series : PALETTES[palette].colors,
    widthMm: SIZES[width].mm,
    labels,
    valueName,
  };
  const fname = `${(title || `${kind.name} ${x}`).replace(/[^\w-]+/g, "_").slice(0, 60)}`;
  const sendToPaper = async () => {
    if (!svg.current || sending) return;
    setSending(true);
    try {
      const dataUrl = await svgToPngDataUrl(svg.current, 3, activeTheme.bg);
      const t = title || `${kind.name}: ${valueName}${x ? ` by ${x}` : ""}`;
      const asset = publishAsset({
        kind: "figure",
        title: t,
        caption: subtitle || `${t}.`,
        footnote: source || undefined,
        sourceStudio: "analyse",
        targetSection: "Results",
        imageDataUrl: dataUrl,
        widthMm: SIZES[width].mm,
      });
      if (asset) sendAssetToPaper(asset.id, "Results", asset.caption);
    } finally {
      setSending(false);
    }
  };

  const sel = (id: string, label: string, value: string, set: (v: string) => void, options: string[], optional = false) => (
    <div className="col-sm-6 col-lg-4">
      <label htmlFor={id} className="form-label small fw-semibold mb-1">{label}{optional && <span className="fw-normal text-body-secondary"> (optional)</span>}</label>
      <select id={id} className="form-select form-select-sm" value={value} onChange={(e) => set(e.target.value)}>
        {optional && <option value="">None</option>}
        {!optional && !value && <option value="">Choose</option>}
        {options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    </div>
  );

  return (
    <div>
      <div className="card nd-card mb-3">
        <div className="card-body">
          <div className="d-flex flex-wrap align-items-center gap-2 mb-2">
            <h2 className="h5 mb-0 me-auto fw-bold">Chart builder</h2>
            <span className="small text-body-secondary">{KINDS.length} chart types</span>
          </div>
          <ul className="nav nav-pills nav-fill flex-nowrap tabs-scroll gap-1 mb-2" role="tablist" aria-label="Chart categories">
            {GROUPS.map((g) => (
              <li key={g} className="nav-item" role="presentation">
                <button type="button" role="tab" aria-selected={group === g} className={`nav-link btn-sm py-1 px-2 ${group === g ? "active" : ""}`} style={{ fontSize: ".8rem" }} onClick={() => setGroup(g)}>
                  {g}
                </button>
              </li>
            ))}
          </ul>
          <div className="d-flex flex-wrap gap-1">
            {KINDS.filter((k) => k.group === group).map((k) => (
              <button key={k.id} type="button" className={`btn btn-sm chart-kind ${k.id === kind.id ? "btn-primary" : "btn-outline-secondary"}`} aria-pressed={k.id === kind.id} onClick={() => { setKind(k); setXl(null); setYl(null); }} title={k.use}>
                <i className={`bi ${k.icon} me-1`} />{k.name}
              </button>
            ))}
          </div>
          <p className="small text-body-secondary mb-0 mt-2"><i className="bi bi-info-circle me-1" /><strong>{kind.name}:</strong> {kind.use}</p>
        </div>
      </div>

      <div className="card nd-card mb-3">
        <div className="card-body">
          <div className="row g-2">
            {sel("cb-x", kind.xLabel, x, setX, xOptions)}
            {kind.y !== "none" && sel("cb-y", kind.shape === "xy" ? "Y (numeric)" : "Value (numeric)", y, setY, numeric.filter((n) => n !== x), kind.y === "optional")}
            {kind.y !== "none" && kind.shape !== "xy" && y && (
              <div className="col-sm-6 col-lg-4">
                <label htmlFor="cb-agg" className="form-label small fw-semibold mb-1">Summarise value as</label>
                <select id="cb-agg" className="form-select form-select-sm" value={effAgg} onChange={(e) => setAgg(e.target.value as Agg)}>{AGGS.filter(([a]) => a !== "count").map(([a, t]) => <option key={a} value={a}>{t}</option>)}</select>
              </div>
            )}
            {kind.series !== "none" && sel("cb-series", kind.id === "heatmap" ? "Columns" : kind.id === "pyramid" ? "Split by (two values)" : "Group or series", series, setSeries, seriesCols.filter((s) => s !== x), kind.series === "optional")}
            {kind.size && sel("cb-size", "Bubble size", size, setSize, numeric)}
            {kind.shape === "time" && (
              <div className="col-sm-6 col-lg-4">
                <label htmlFor="cb-period" className="form-label small fw-semibold mb-1">Group dates by</label>
                <select id="cb-period" className="form-select form-select-sm" value={period} onChange={(e) => setPeriod(e.target.value as Period)}>{PERIODS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
              </div>
            )}
            {kind.shape === "cat" && (
              <>
                <div className="col-6 col-lg-2">
                  <label htmlFor="cb-sort" className="form-label small fw-semibold mb-1">Order</label>
                  <select id="cb-sort" className="form-select form-select-sm" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}><option value="value">By value</option><option value="label">By label</option><option value="none">As in file</option></select>
                </div>
                <div className="col-6 col-lg-2">
                  <label htmlFor="cb-max" className="form-label small fw-semibold mb-1">Max categories</label>
                  <input id="cb-max" type="number" min={2} max={60} className="form-control form-control-sm" value={maxCats} onChange={(e) => setMaxCats(Math.max(2, Math.min(60, Number(e.target.value) || 15)))} />
                </div>
              </>
            )}
          </div>
          <details className="mt-3">
            <summary className="small fw-semibold">Axes, colour override & print width</summary>
            <div className="row g-2 mt-1">
              <div className="col-12 col-sm-6 col-lg-3"><label htmlFor="cb-xl" className="form-label small mb-1">X-axis title</label><input id="cb-xl" className="form-control form-control-sm" value={opts.xLabel} onChange={(e) => setXl(e.target.value)} /></div>
              <div className="col-12 col-sm-6 col-lg-3"><label htmlFor="cb-yl" className="form-label small mb-1">Y-axis title</label><input id="cb-yl" className="form-control form-control-sm" value={opts.yLabel} onChange={(e) => setYl(e.target.value)} /></div>
              <div className="col-6 col-lg-3"><label htmlFor="cb-pal" className="form-label small mb-1">Palette override</label><select id="cb-pal" className="form-select form-select-sm" value={palette} onChange={(e) => setPalette(e.target.value)}>{Object.entries(PALETTES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></div>
              <div className="col-6 col-lg-3"><label htmlFor="cb-w" className="form-label small mb-1">Print width</label><select id="cb-w" className="form-select form-select-sm" value={width} onChange={(e) => setWidth(e.target.value)}>{Object.entries(SIZES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></div>
              <div className="col-12 d-flex align-items-center"><div className="form-check"><input id="cb-lab" type="checkbox" className="form-check-input" checked={labels} onChange={(e) => setLabels(e.target.checked)} /><label htmlFor="cb-lab" className="form-check-label small">Show value labels</label></div></div>
            </div>
          </details>
        </div>
      </div>

      <div className="card nd-card mb-3">
        <div className="card-header bg-transparent d-flex flex-wrap gap-2 align-items-center">
          <span className="small fw-semibold text-body-secondary">Style:</span>
          {JOURNAL_THEMES.map((t) => (
            <button key={t.id} type="button" className={`nd-theme-pill${themeId === t.id ? " on" : ""}`} onClick={() => { setThemeId(t.id); setPalette("default"); }} title={t.note}>
              <span className="nd-dots">{t.series.slice(0, 3).map((c) => <i key={c} style={{ background: c }} />)}</span>
              {t.name.split(" ")[0]}
            </button>
          ))}
        </div>
        <div className="card-body">
          {/* Always-visible inline copy fields baked straight into SVG/PNG/Word/Poster exports */}
          <div className="row g-2 mb-3">
            <div className="col-12 col-md-4"><input className="form-control form-control-sm" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Figure 1. Chart headline" aria-label="Chart title" /></div>
            <div className="col-12 col-md-4"><input className="form-control form-control-sm" value={subtitle} onChange={(e) => setSubtitle(e.target.value)} placeholder="Subtitle / units (optional)" aria-label="Chart subtitle" /></div>
            <div className="col-12 col-md-4"><input className="form-control form-control-sm" value={source} onChange={(e) => setSource(e.target.value)} placeholder="Source / footnote" aria-label="Chart source" /></div>
          </div>

          <AnimatePresence mode="wait">
            <motion.div key={kind.id} initial={{ opacity: 0 }} animate={{ opacity: busy ? 0.6 : 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
              {error ? <div className="alert alert-warning small mb-0">{error}</div>
                : !data ? <div className="text-body-secondary small py-5 text-center">{x ? "Preparing the chart…" : "Choose the columns above."}</div>
                : <BuilderSVG kind={kind} data={data} o={opts} svgRef={svg} />}
            </motion.div>
          </AnimatePresence>
          {data && (
            <div className="d-flex flex-wrap gap-2 align-items-center mt-3 pt-2 border-top">
              <span className="small text-body-secondary me-auto">{int(data.total - data.dropped)} of {int(data.total)} rows used{data.dropped ? ` (${int(data.dropped)} without a usable value)` : ""}</span>
              <button className="btn btn-sm btn-primary" disabled={sending} onClick={sendToPaper}>
                <i className="bi bi-robot me-1" />{sending ? "Copying…" : "Send to Paper / Poster"}
              </button>
              <button className="btn btn-sm btn-outline-secondary" onClick={() => setTable((t) => !t)} aria-expanded={table}><i className="bi bi-table me-1" />{table ? "Hide" : "Show"} data</button>
              <button className="btn btn-sm btn-outline-secondary" onClick={() => svg.current && downloadSvg(svg.current, `${fname}.svg`)}><i className="bi bi-filetype-svg me-1" />SVG</button>
              <button className="btn btn-sm btn-outline-secondary" onClick={() => svg.current && downloadPng(svg.current, `${fname}.png`, 300, SIZES[width].mm)}><i className="bi bi-filetype-png me-1" />300 dpi</button>
              <button className="btn btn-sm btn-outline-secondary" onClick={() => svg.current && downloadPng(svg.current, `${fname}-600dpi.png`, 600, SIZES[width].mm)}>600 dpi</button>
            </div>
          )}
          {data && table && <DataTable d={data} valueName={valueName} />}
        </div>
      </div>
    </div>
  );
}

function DataTable({ d, valueName }: { d: ChartData; valueName: string }) {
  if (d.shape === "cat" || d.shape === "time") {
    return (
      <div className="table-responsive mt-3 code-table">
        <table className="table table-sm small mb-0">
          <thead><tr><th scope="col">Category</th>{d.series.map((s) => <th key={s} scope="col" className="text-end">{d.series.length > 1 ? s : valueName}</th>)}<th scope="col" className="text-end">n</th></tr></thead>
          <tbody>{d.cats.map((c, i) => <tr key={c}><td>{c}</td>{d.series.map((s, g) => <td key={s} className="text-end num">{num(d.values[g][i])}</td>)}<td className="text-end num">{int(d.n.reduce((a, r) => a + r[i], 0))}</td></tr>)}</tbody>
        </table>
      </div>
    );
  }
  if (d.shape === "dist") {
    return (
      <div className="table-responsive mt-3">
        <table className="table table-sm small mb-0">
          <thead><tr><th scope="col">Group</th><th scope="col" className="text-end">n</th><th scope="col" className="text-end">Mean</th><th scope="col" className="text-end">Median</th><th scope="col" className="text-end">Min</th><th scope="col" className="text-end">Max</th></tr></thead>
          <tbody>{d.groups.map((g) => { const s = [...g.values].sort((a, b) => a - b); return <tr key={g.name}><td>{g.name}</td><td className="text-end num">{int(s.length)}</td><td className="text-end num">{num(s.reduce((a, b) => a + b, 0) / (s.length || 1))}</td><td className="text-end num">{num(s[Math.floor((s.length - 1) / 2)] ?? NaN)}</td><td className="text-end num">{num(s[0] ?? NaN)}</td><td className="text-end num">{num(s[s.length - 1] ?? NaN)}</td></tr>; })}</tbody>
        </table>
      </div>
    );
  }
  return <p className="small text-body-secondary mt-3 mb-0">{int((d as XYData).points.length)} points; download the working data from the Clean studio for the raw values.</p>;
}
