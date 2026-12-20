import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ChartResult, DatasetProfile } from "../../../types";
import { int } from "../../../format";
import { runTask } from "../../../engine/analyse";
import { downloadPng, downloadSvg } from "../exporting";
import { analysisVars, missingTokens } from "../vars";
import { ChartSVG } from "./render";
import { PALETTES, SIZES, suggest, type ChartType } from "./suggest";

/** Default axis labels from the shape of the chart data. */
function axisLabels(r: ChartResult, type: ChartType): [string, string] {
  const d = r.data;
  switch (d.shape) {
    case "numbers":
      if (type === "histogram") return [d.value, "Count"];
      if (type === "density") return [d.value, "Density"];
      return [d.category_axis ?? r.group_by ?? "", d.value];
    case "counts":
      return [type === "bar_count" ? "Count" : "Percent", d.label];
    case "scatter":
      return [d.x, d.y];
    case "series":
      return [d.date, d.value ?? (type === "epi_curve" ? "Cases" : "Count")];
  }
}

/** Pick variables; NDUVEX suggests the figures that fit and the paper section they serve; export for journals. */
export function ChartStudio({ p, file }: { p: DatasetProfile; file: File | null }) {
  const vars = useMemo(() => analysisVars(p), [p]);
  const groupable = vars.filter((v) => v.kind === "label" && v.distinct >= 2 && v.distinct <= 8);
  const [x, setX] = useState(() => (vars.find((v) => v.kind === "number") ?? vars[0])?.name ?? "");
  const [y, setY] = useState("");
  const [group, setGroup] = useState(() => groupable[0]?.name ?? "");
  const [res, setRes] = useState<ChartResult | null>(null);
  const [type, setType] = useState<ChartType | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [labels, setLabels] = useState<[string, string] | null>(null);
  const [palette, setPalette] = useState("default");
  const [size, setSize] = useState("mid");
  const [saving, setSaving] = useState<string | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const run = useRef(0);

  const xv = vars.find((v) => v.name === x);
  const yv = vars.find((v) => v.name === y);
  const key = `${x}|${y}|${group}`;

  useEffect(() => {
    if (!file || !xv) return;
    const id = ++run.current;
    const t = setTimeout(() => {
      setBusy(true);
      setError(null);
      runTask<ChartResult>(file, "chart", {
        x: { name: xv.name, kind: xv.kind },
        y: yv ? { name: yv.name, kind: yv.kind } : null,
        group: group && group !== x && group !== y ? group : null,
        missing_tokens: missingTokens(p),
      })
        .then((r) => {
          if (id !== run.current) return;
          setRes(r);
          const s = suggest(r.data, r.groups.length);
          setType((cur) => (cur && s.some((q) => q.type === cur) ? cur : s[0]?.type ?? null));
          setLabels(null);
        })
        .catch((e: Error) => { if (id === run.current) { setError(e.message); setRes(null); } })
        .finally(() => { if (id === run.current) setBusy(false); });
    }, 150);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, file]);

  if (!file) return <div className="alert alert-secondary">Open a file to draw charts.</div>;
  const sugg = res ? suggest(res.data, res.groups.length) : [];
  const [dx, dy] = res && type ? axisLabels(res, type) : ["", ""];
  const [xLabel, yLabel] = labels ?? [dx, dy];
  const opts = { title, xLabel, yLabel, colors: PALETTES[palette].colors, widthMm: SIZES[size].mm };
  const fname = `${title || `${y ? `${y} by ` : ""}${x}`}`.replace(/[^\w-]+/g, "_").slice(0, 60) || "chart";

  const save = async (kind: string) => {
    if (!svg.current) return;
    setSaving(kind);
    try {
      if (kind === "svg") downloadSvg(svg.current, `${fname}.svg`);
      else await downloadPng(svg.current, `${fname}.png`, kind === "png600" ? 600 : 300, SIZES[size].mm);
    } finally {
      setTimeout(() => setSaving(null), 900);
    }
  };

  const pick = (label: string, id: string, value: string, set: (v: string) => void, list: typeof vars, none?: string) => (
    <div className="col-sm-4">
      <label className="form-label small fw-semibold" htmlFor={id}>{label}</label>
      <select id={id} className="form-select" value={value} onChange={(e) => set(e.target.value)}>
        {none !== undefined && <option value="">{none}</option>}
        {list.map((v) => <option key={v.name} value={v.name}>{v.name} · {v.kind}</option>)}
      </select>
    </div>
  );

  return (
    <div className="d-grid gap-3 grid-fit">
      <div className="card shadow-sm">
        <div className="card-body">
          <div className="row g-3">
            {pick("Variable", "ch-x", x, setX, vars)}
            {pick("Against (optional)", "ch-y", y, setY, vars.filter((v) => v.name !== x && v.kind === "number"), "Nothing")}
            {pick("Colour by (optional)", "ch-g", group, setGroup, groupable.filter((v) => v.name !== x), "No groups")}
          </div>
        </div>
      </div>

      {error && <div className="alert alert-warning mb-0"><i className="bi bi-exclamation-triangle me-2" />{error}</div>}

      {res && sugg.length > 0 && (
        <>
          <div>
            <h3 className="h6 fw-semibold mb-2"><i className="bi bi-stars me-2 text-primary" />Charts that fit this data</h3>
            <div className="d-flex gap-2 overflow-auto pb-1 sugg-row" role="radiogroup" aria-label="Suggested charts">
              {sugg.map((s, i) => {
                const on = s.type === type;
                return (
                  <motion.button
                    key={s.type}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    className={`card text-start sugg-card flex-shrink-0${on ? " border-primary active" : ""}`}
                    onClick={() => { setType(s.type); setLabels(null); }}
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: i * 0.04 }}
                  >
                    <span className="card-body p-2 px-3 d-block">
                      <span className="d-flex align-items-center gap-2">
                        <span className="fw-semibold small">{s.label}</span>
                        {i === 0 && <span className="badge text-bg-primary-subtle text-primary-emphasis">Best fit</span>}
                      </span>
                      <span className="d-block small text-body-secondary mt-1">{s.why}</span>
                      <span className="d-block small mt-1"><i className="bi bi-journal-text me-1" />{s.section}</span>
                    </span>
                  </motion.button>
                );
              })}
            </div>
          </div>

          <div className="row g-3">
            <div className="col-xl-8 min-w-0">
              <div className={`card shadow-sm chart-stage${busy ? " is-busy" : ""}`}>
                <div className="card-body overflow-auto">
                  <AnimatePresence mode="wait">
                    <motion.div key={`${type}|${key}|${palette}|${size}`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
                      {type && <ChartSVG r={res} type={type} o={opts} svgRef={svg} />}
                    </motion.div>
                  </AnimatePresence>
                </div>
                <div className="card-footer bg-body small text-body-secondary">
                  {int(res.rows_used)} rows drawn{res.rows_left_out > 0 ? `, ${int(res.rows_left_out)} left out for missing values` : ""}
                  {res.data.shape === "scatter" && res.data.sampled ? ` · showing an even sample of ${int(res.data.points.length)} of ${int(res.data.total)} points` : ""}
                </div>
              </div>
            </div>
            <div className="col-xl-4">
              <div className="card shadow-sm">
                <div className="card-body d-grid gap-3">
                  <div>
                    <label className="form-label small fw-semibold" htmlFor="ch-title">Title</label>
                    <input id="ch-title" className="form-control form-control-sm" placeholder="Most journals put it in the caption" value={title} onChange={(e) => setTitle(e.target.value)} />
                  </div>
                  <div className="row g-2">
                    <div className="col-6">
                      <label className="form-label small fw-semibold" htmlFor="ch-xl">X axis</label>
                      <input id="ch-xl" className="form-control form-control-sm" value={xLabel} onChange={(e) => setLabels([e.target.value, yLabel])} />
                    </div>
                    <div className="col-6">
                      <label className="form-label small fw-semibold" htmlFor="ch-yl">Y axis</label>
                      <input id="ch-yl" className="form-control form-control-sm" value={yLabel} onChange={(e) => setLabels([xLabel, e.target.value])} />
                    </div>
                  </div>
                  <div>
                    <label className="form-label small fw-semibold" htmlFor="ch-pal">Colours</label>
                    <select id="ch-pal" className="form-select form-select-sm" value={palette} onChange={(e) => setPalette(e.target.value)}>
                      {Object.entries(PALETTES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="form-label small fw-semibold" htmlFor="ch-size">Size</label>
                    <select id="ch-size" className="form-select form-select-sm" value={size} onChange={(e) => setSize(e.target.value)}>
                      {Object.entries(SIZES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                    </select>
                  </div>
                  <div>
                    <span className="form-label small fw-semibold d-block">Export</span>
                    <div className="d-flex flex-wrap gap-2">
                      {[["svg", "SVG (vector)"], ["png300", "PNG 300 dpi"], ["png600", "PNG 600 dpi"]].map(([k, l]) => (
                        <button key={k} type="button" className="btn btn-sm btn-outline-primary" onClick={() => save(k)} disabled={!type}>
                          <i className={`bi ${saving === k ? "bi-check2" : "bi-download"} me-1`} />{l}
                        </button>
                      ))}
                    </div>
                    <div className="form-text">Exports use a white background and print colours, at the chosen column width.</div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
