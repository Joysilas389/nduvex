import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { DatasetProfile, Regression, RegTerm } from "../../types";
import { int, num } from "../../format";
import { runTask } from "../../engine/analyse";
import { copyTable, downloadPng, downloadSvg } from "./exporting";
import { fmtP } from "./CompareGroups";
import { presetName, presetNames, type Preset } from "./preset";
import { analysisVars, missingTokens } from "./vars";

const fx = (v: number, d = 2) => {
  if (!Number.isFinite(v)) return "–";
  const s = v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
  return /^-0\.?0*$/.test(s) ? s.slice(1) : s; // no "-0.000"
};
/** Two decimals, or three significant figures for small effects that would round to 0.00. */
const fe = (v: number) => (Math.abs(v) > 0 && Math.abs(v) < 0.01 ? v.toPrecision(2) : fx(v));

/** One sentence per term a Results section can adapt. */
function sentence(r: Regression, t: RegTerm): string {
  const pv = t.p < 0.001 ? "p < 0.001" : `p = ${t.p.toFixed(3)}`;
  const what = t.level ? `${t.column} "${t.level}" (compared with "${r.reference.find((x) => x[0] === t.column)?.[1]}")` : `each one-unit increase in ${t.column}`;
  if (r.model === "logistic" && t.odds_ratio) {
    const [or, lo, hi] = t.odds_ratio;
    const dir = or >= 1 ? `${fx((or - 1) * 100, 0)}% higher` : `${fx((1 - or) * 100, 0)}% lower`;
    return `${what[0].toUpperCase() + what.slice(1)} was associated with ${dir} odds of ${r.outcome} = "${r.event}" (OR ${fx(or)}, 95% CI ${fx(lo)}–${fx(hi)}; ${pv}).`;
  }
  return `${what[0].toUpperCase() + what.slice(1)} was associated with a ${t.estimate >= 0 ? "higher" : "lower"} ${r.outcome} by ${fe(Math.abs(t.estimate))} (95% CI ${fe(t.low)} to ${fe(t.high)}; ${pv}).`;
}

export function RegressionTool({ p, file, preset }: { p: DatasetProfile; file: File | null; preset?: Preset }) {
  const vars = useMemo(() => analysisVars(p).filter((v) => v.kind !== "date"), [p]);
  const outcomes = vars.filter((v) => v.kind === "number" || v.distinct === 2);
  // Default to a well-filled outcome; a sparsely recorded column usually applies only to a subgroup.
  const [outcome, setOutcome] = useState(() => presetName(preset?.outcome, outcomes) ?? (outcomes.find((v) => v.distinct === 2 && v.filled >= 0.8) ?? outcomes.find((v) => v.filled >= 0.8) ?? outcomes[0])?.name ?? "");
  const ov = vars.find((v) => v.name === outcome);
  const model = ov?.kind === "number" ? "linear" : "logistic";
  const [preds, setPreds] = useState<Set<string>>(() => new Set(presetNames(preset?.predictors, vars) ?? vars.filter((v) => v.name !== outcome && v.filled >= 0.8 && (v.kind === "number" || v.distinct <= 6)).slice(0, 4).map((v) => v.name)));
  const [robust, setRobust] = useState(preset?.robust !== false);
  const [res, setRes] = useState<Regression | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const run = useRef(0);
  const chosen = vars.filter((v) => v.name !== outcome && preds.has(v.name));
  const key = `${outcome}|${chosen.map((v) => v.name).join(",")}|${robust}`;

  useEffect(() => {
    if (!file || !outcome || chosen.length === 0) return;
    const id = ++run.current;
    const t = setTimeout(() => {
      setBusy(true);
      setError(null);
      runTask<Regression>(file, "regress", { model, outcome, predictors: chosen.map((v) => ({ name: v.name, kind: v.kind })), robust, missing_tokens: missingTokens(p) })
        .then((r) => { if (id === run.current) setRes(r); })
        .catch((e: Error) => { if (id === run.current) { setError(e.message); setRes(null); } })
        .finally(() => { if (id === run.current) setBusy(false); });
    }, 200);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, file]);

  if (!file) return <div className="alert alert-secondary">Open a file to fit a model.</div>;
  const logistic = res?.model === "logistic";
  const terms = res?.terms.filter((t) => t.name !== "(Intercept)") ?? [];
  const header = res ? ["Term", logistic ? "Odds ratio" : "Coefficient", "95% CI", "p-value"] : [];
  const rows = res ? res.terms.map((t) => ({ cells: [t.name, logistic && t.odds_ratio ? fx(t.odds_ratio[0]) : fx(t.estimate, 3), logistic && t.odds_ratio ? `${fx(t.odds_ratio[1])}–${fx(t.odds_ratio[2])}` : `${fx(t.low, 3)} to ${fx(t.high, 3)}`, fmtP(t.p)] })) : [];
  const fit = (k: string) => res?.fit.find((f) => f[0] === k)?.[1];

  return (
    <div className="d-grid gap-3 grid-fit">
      <div className="card shadow-sm">
        <div className="card-body">
          <div className="row g-3">
            <div className="col-md-5">
              <label className="form-label small fw-semibold" htmlFor="rg-out">Outcome</label>
              <select id="rg-out" className="form-select" value={outcome} onChange={(e) => setOutcome(e.target.value)}>
                {outcomes.map((v) => <option key={v.name} value={v.name}>{v.name} · {v.kind === "number" ? "number" : "two values"}</option>)}
              </select>
              <div className="form-text">
                <i className="bi bi-lightbulb me-1" />{model === "linear" ? "A number as outcome: linear regression." : "Two values as outcome: logistic regression, reported as odds ratios."}
              </div>
              {model === "linear" && (
                <div className="form-check form-switch mt-2">
                  <input className="form-check-input" type="checkbox" id="rg-rob" checked={robust} onChange={(e) => setRobust(e.target.checked)} />
                  <label className="form-check-label small" htmlFor="rg-rob">Robust standard errors (HC1), as Stata's <span className="font-monospace">vce(robust)</span></label>
                </div>
              )}
            </div>
            <div className="col-md-7">
              <span className="form-label small fw-semibold d-block">Predictors</span>
              <div className="d-flex flex-wrap gap-1 pred-chips">
                {vars.filter((v) => v.name !== outcome).map((v) => {
                  const on = preds.has(v.name);
                  return (
                    <button key={v.name} type="button" aria-pressed={on} className={`btn btn-sm rounded-pill ${on ? "btn-primary" : "btn-outline-secondary"}`} onClick={() => { const n = new Set(preds); if (on) n.delete(v.name); else n.add(v.name); setPreds(n); }}>
                      {on && <i className="bi bi-check2 me-1" />}{v.name}{v.filled < 0.8 && <span className="ms-1 opacity-75" title={`Recorded for ${Math.round(v.filled * 100)}% of rows; rows without it are left out`}>· {Math.round(v.filled * 100)}%</span>}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>

      {error && <div className="alert alert-warning mb-0"><i className="bi bi-exclamation-triangle me-2" />{error}</div>}
      {chosen.length === 0 && <div className="alert alert-secondary mb-0">Choose at least one predictor.</div>}

      {res && chosen.length > 0 && (
        <div className={`row g-3${busy ? " is-busy" : ""}`}>
          <div className="col-xl-7">
            <div className="card shadow-sm h-100">
              <div className="card-header bg-body d-flex flex-wrap justify-content-between align-items-center gap-2">
                <h3 className="h6 mb-0 fw-semibold">{logistic ? "Logistic" : "Linear"} regression of {res.outcome}{logistic ? ` = "${res.event}"` : ""}</h3>
                <button type="button" className="btn btn-sm btn-outline-secondary" onClick={async () => { await copyTable(header, rows); setCopied("table"); setTimeout(() => setCopied(null), 1600); }}>
                  <i className={`bi ${copied === "table" ? "bi-check2" : "bi-clipboard"} me-1`} />{copied === "table" ? "Copied" : "Copy for Word"}
                </button>
              </div>
              <div className="table-responsive">
                <table className="table table-sm align-middle mb-0">
                  <thead><tr><th>Term</th><th className="text-end">{logistic ? "Odds ratio" : "Coefficient"}</th><th className="text-end">95% CI</th><th className="text-end">p-value</th></tr></thead>
                  <tbody>
                    {res.terms.map((t) => (
                      <tr key={t.name} className={t.name === "(Intercept)" ? "text-body-secondary" : ""}>
                        <td style={{ minWidth: "7.5rem" }}>{t.name}</td>
                        <td className="num text-end">{logistic && t.odds_ratio ? fx(t.odds_ratio[0]) : fx(t.estimate, 3)}</td>
                        <td className="num text-end text-nowrap">{logistic && t.odds_ratio ? `${fx(t.odds_ratio[1])}–${fx(t.odds_ratio[2])}` : `${fx(t.low, 3)} to ${fx(t.high, 3)}`}</td>
                        <td className={`num text-end${t.p < 0.05 ? " fw-semibold" : ""}`}>{fmtP(t.p)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="card-footer bg-body small text-body-secondary">
                n = {int(res.n)}{res.dropped ? ` (${int(res.dropped)} rows with a missing value left out)` : ""}.{" "}
                {logistic ? <>Likelihood-ratio χ² = {num(fit("Likelihood-ratio χ²") ?? NaN, 4)}, df = {fit("df")}, p = {fmtP(fit("p (likelihood ratio)"))}; McFadden pseudo R² = {fx(fit("McFadden pseudo R²") ?? NaN, 3)}; AIC = {fx(fit("AIC") ?? NaN, 1)}.</> : <>R² = {fx(fit("R²") ?? NaN, 3)}, adjusted R² = {fx(fit("Adjusted R²") ?? NaN, 3)}; F({fit("F df (model)")}, {fit("F df (residual)")}) = {fx(fit("F") ?? NaN, 2)}, p = {fmtP(fit("p (F test)"))}. {res.robust ? "Robust (HC1) standard errors." : ""}</>}
                {res.reference.length > 0 && <> Reference levels: {res.reference.map(([c, l]) => `${c} = "${l}"`).join(", ")}.</>}
              </div>
              {res.warnings.map((w) => <div key={w} className="alert alert-warning m-3 mt-0 py-2 small"><i className="bi bi-exclamation-triangle me-1" />{w}</div>)}
            </div>
          </div>
          <div className="col-xl-5">
            <div className="card shadow-sm h-100">
              <div className="card-header bg-body d-flex justify-content-between align-items-center">
                <h3 className="h6 mb-0 fw-semibold">Forest plot</h3>
                <div className="d-flex gap-2">
                  <button type="button" className="btn btn-sm btn-link p-0" onClick={() => svg.current && downloadSvg(svg.current, `forest-${res.outcome}.svg`)}>SVG</button>
                  <button type="button" className="btn btn-sm btn-link p-0" onClick={() => svg.current && downloadPng(svg.current, `forest-${res.outcome}.png`, 300, 120)}>PNG 300 dpi</button>
                </div>
              </div>
              <div className="card-body"><Forest terms={terms} logistic={logistic} svgRef={svg} /></div>
            </div>
          </div>
          <div className="col-12">
            <div className="card shadow-sm">
              <div className="card-header bg-body d-flex justify-content-between align-items-center">
                <h3 className="h6 mb-0 fw-semibold"><i className="bi bi-pencil-square me-1" />Draft sentences for the Results section</h3>
                <button type="button" className="btn btn-sm btn-outline-secondary" onClick={async () => { await navigator.clipboard.writeText(terms.map((t) => sentence(res, t)).join(" ")); setCopied("text"); setTimeout(() => setCopied(null), 1600); }}>
                  <i className={`bi ${copied === "text" ? "bi-check2" : "bi-clipboard"} me-1`} />{copied === "text" ? "Copied" : "Copy"}
                </button>
              </div>
              <ul className="list-group list-group-flush small" data-ai-result>
                <AnimatePresence initial={false}>
                  {terms.map((t) => <motion.li key={t.name} initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="list-group-item">{sentence(res, t)}</motion.li>)}
                </AnimatePresence>
              </ul>
              <div className="card-footer bg-body small text-body-secondary">Templates filled from the model; rewrite them in your own words. Adjusted for the other predictors in the model.</div>
            </div>
          </div>
        </div>
      )}
      {!res && busy && <div className="card shadow-sm"><div className="card-body text-body-secondary"><span className="spinner-border spinner-border-sm me-2" />Fitting the model…</div></div>}
    </div>
  );
}

function Forest({ terms, logistic, svgRef }: { terms: RegTerm[]; logistic: boolean; svgRef: React.RefObject<SVGSVGElement | null> }) {
  const reduce = useReducedMotion();
  const W = 360, L = 118, R = 14, row = 26, top = 14, bottom = 34;
  const H = top + terms.length * row + bottom;
  const val = (t: RegTerm) => (logistic && t.odds_ratio ? t.odds_ratio : [t.estimate, t.low, t.high]);
  const tr = (v: number) => (logistic ? Math.log(Math.max(v, 1e-6)) : v);
  const all = terms.flatMap((t) => val(t).map(tr)).filter(Number.isFinite);
  const ref = logistic ? 0 : 0;
  let lo = Math.min(ref, ...all), hi = Math.max(ref, ...all);
  const pad = (hi - lo) * 0.08 || 1;
  lo -= pad; hi += pad;
  const x = (v: number) => L + ((tr(v) - lo) / (hi - lo)) * (W - L - R);
  const tickVals = logistic ? [0.1, 0.2, 0.5, 1, 2, 5, 10, 20].filter((t) => Math.log(t) >= lo && Math.log(t) <= hi) : niceTicks(lo, hi);
  return (
    <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Forest plot of the model's terms" xmlns="http://www.w3.org/2000/svg" fontFamily="system-ui, sans-serif">
      {tickVals.map((t) => <g key={t}><line x1={x(t)} x2={x(t)} y1={top} y2={H - bottom} stroke="var(--grid)" /><text x={x(t)} y={H - bottom + 16} textAnchor="middle" fontSize={11} fill="var(--text-secondary)">{num(t)}</text></g>)}
      <line x1={x(logistic ? 1 : 0)} x2={x(logistic ? 1 : 0)} y1={top - 4} y2={H - bottom} stroke="var(--text-primary)" strokeDasharray="4 3" />
      <text x={(L + W - R) / 2} y={H - 4} textAnchor="middle" fontSize={11} fill="var(--text-secondary)">{logistic ? "Odds ratio (log scale)" : "Coefficient"}</text>
      {terms.map((t, i) => {
        const [e, a, b] = val(t);
        const y = top + i * row + row / 2;
        const sig = t.p < 0.05;
        return (
          <g key={t.name}>
            <text x={L - 8} y={y + 4} textAnchor="end" fontSize={11.5} fill="var(--text-primary)">{t.name.length > 18 ? t.name.slice(0, 17) + "…" : t.name}</text>
            <motion.line x1={x(a)} x2={x(b)} y1={y} y2={y} stroke="var(--series-1)" strokeWidth={2} strokeLinecap="round" initial={reduce ? false : { pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.5, delay: reduce ? 0 : i * 0.05 }} />
            <motion.rect x={x(e) - 5} y={y - 5} width={10} height={10} rx={2} fill={sig ? "var(--series-1)" : "var(--bs-body-bg)"} stroke="var(--series-1)" strokeWidth={2} initial={reduce ? false : { scale: 0 }} animate={{ scale: 1 }} style={{ transformBox: "fill-box", originX: 0.5, originY: 0.5 }} transition={{ delay: reduce ? 0 : 0.3 + i * 0.05 }} />
          </g>
        );
      })}
    </svg>
  );
}

function niceTicks(lo: number, hi: number): number[] {
  const step = Math.pow(10, Math.floor(Math.log10((hi - lo) / 4 || 1)));
  const s = [1, 2, 5, 10].map((m) => m * step).find((st) => (hi - lo) / st <= 6) ?? step * 10;
  const out = [];
  for (let v = Math.ceil(lo / s) * s; v <= hi; v += s) out.push(+v.toFixed(10));
  return out;
}
