import { motion, useReducedMotion } from "motion/react";
import { useMemo, useRef, useState } from "react";
import type { DatasetProfile, Epi, EpiMeasure } from "../../types";
import { int } from "../../format";
import { DraftText, FigureExport, TestLine, YesChips, fx, pText, pct } from "./bits";
import { useTask } from "./useTask";
import { presetLevels, presetName, type Preset } from "./preset";
import { analysisVars, missingTokens, type AVar } from "./vars";

const show = (m: EpiMeasure, d = 2) => (m.percent ? pct(m.value) : fx(m.value, d));
const ci = (m: EpiMeasure, d = 2) => (Number.isFinite(m.lo) ? (m.percent ? `${pct(m.lo)} to ${pct(m.hi)}` : `${fx(m.lo, d)} to ${fx(m.hi, d)}`) : "–");
const find = (vs: AVar[], re: RegExp) => vs.find((v) => re.test(v.name));

/** Odds ratio in each stratum, crude and Mantel–Haenszel, on a log scale. */
function StrataPlot({ r, svgRef }: { r: Epi; svgRef: React.RefObject<SVGSVGElement | null> }) {
  const reduce = useReducedMotion();
  const crude = r.measures.find((m) => m.key === "odds_ratio")!;
  const rows: [string, EpiMeasure, boolean][] = [...r.strata.map((s) => [s.name, s.odds_ratio, false] as [string, EpiMeasure, boolean]), ["Crude", crude, true], ...r.adjusted.filter((m) => m.key === "odds_ratio_mh").map((m) => ["Mantel–Haenszel", m, true] as [string, EpiMeasure, boolean])];
  const W = 360, L = 112, R = 14, row = 22, T = 10, B = 34;
  const H = T + rows.length * row + B;
  const vals = rows.flatMap(([, m]) => [m.lo, m.hi]).filter((v) => Number.isFinite(v) && v > 0);
  const lo = Math.min(0.5, ...vals), hi = Math.max(2, ...vals);
  const x = (v: number) => L + ((Math.log(v) - Math.log(lo)) / (Math.log(hi) - Math.log(lo))) * (W - L - R);
  const ticks = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100].filter((t) => t >= lo && t <= hi)
    .reduce<number[]>((acc, t) => (acc.length === 0 || t === 1 || x(t) - x(acc[acc.length - 1]) >= 26 ? [...acc.filter((a) => !(t === 1 && x(1) - x(a) < 26)), t] : acc), []);
  return (
    <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Odds ratios by stratum" xmlns="http://www.w3.org/2000/svg" fontFamily="Arial, Helvetica, sans-serif" style={{ maxWidth: 560 }}>
      <rect width={W} height={H} fill="var(--bs-body-bg)" />
      {ticks.map((t) => <g key={t}><line x1={x(t)} x2={x(t)} y1={T} y2={H - B} stroke={t === 1 ? "var(--text-secondary)" : "var(--grid)"} /><text x={x(t)} y={H - B + 14} fontSize={10} textAnchor="middle" fill="var(--text-secondary)">{t}</text></g>)}
      <text x={(L + W - R) / 2} y={H - 4} fontSize={10.5} textAnchor="middle" fill="var(--text-secondary)">Odds ratio (log scale)</text>
      {rows.map(([name, m, bold], i) => {
        const y = T + i * row + row / 2;
        const ok = Number.isFinite(m.lo) && m.lo > 0;
        return (
          <g key={name}>
            <text x={L - 8} y={y + 3.5} fontSize={10.5} textAnchor="end" fontWeight={bold ? 700 : 400} fill="var(--text-primary)">{name.length > 17 ? name.slice(0, 16) + "…" : name}</text>
            {ok && <motion.line x1={x(Math.max(m.lo, lo))} x2={x(Math.min(m.hi, hi))} y1={y} y2={y} stroke={bold ? "var(--series-1)" : "var(--text-secondary)"} strokeWidth={1.5} initial={reduce ? false : { pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ delay: i * 0.05, duration: 0.4 }} />}
            {ok && (bold
              ? <motion.path d={`M${x(m.value)},${y - 6}L${x(m.value) + 6},${y}L${x(m.value)},${y + 6}L${x(m.value) - 6},${y}Z`} fill="var(--series-1)" initial={reduce ? false : { scale: 0 }} animate={{ scale: 1 }} style={{ transformBox: "fill-box", originX: 0.5, originY: 0.5 }} />
              : <rect x={x(m.value) - 3.5} y={y - 3.5} width={7} height={7} fill="var(--text-primary)" />)}
          </g>
        );
      })}
    </svg>
  );
}

/** What the test means for 100 people like these: four colours of dots. */
function IconArray({ r, svgRef }: { r: Epi; svgRef: React.RefObject<SVGSVGElement | null> }) {
  const reduce = useReducedMotion();
  const [[a, b], [c, d]] = r.table;
  const raw = [a, c, b, d].map((v) => (v / r.n) * 100);
  const counts = raw.map(Math.floor);
  const order = raw.map((v, i) => [v - Math.floor(v), i]).sort((p, q) => q[0] - p[0]);
  for (let k = 0; counts.reduce((s, v) => s + v, 0) < 100; k++) counts[order[k % 4][1]]++;
  const cols = ["var(--series-1)", "var(--series-4)", "var(--series-2)", "var(--grid-strong, #cfd4da)"];
  const names = ["True positive", "Missed (false negative)", "False alarm (false positive)", "True negative"];
  const dots: number[] = counts.flatMap((n, i) => Array(n).fill(i));
  const W = 360, cell = 22, top = 8;
  const H = top + 10 * cell + 70;
  return (
    <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Test results for 100 people" xmlns="http://www.w3.org/2000/svg" fontFamily="Arial, Helvetica, sans-serif" style={{ maxWidth: 480 }}>
      <rect width={W} height={H} fill="var(--bs-body-bg)" />
      {dots.map((k, i) => (
        <motion.circle key={i} cx={(W - 10 * cell) / 2 + (i % 10) * cell + cell / 2} cy={top + Math.floor(i / 10) * cell + cell / 2} r={7.5} fill={cols[k]} initial={reduce ? false : { opacity: 0, scale: 0.4 }} animate={{ opacity: 1, scale: 1 }} style={{ transformBox: "fill-box", originX: 0.5, originY: 0.5 }} transition={{ delay: i * 0.008 }} />
      ))}
      {names.map((n, i) => (
        <g key={n} transform={`translate(${12 + (i % 2) * 176} ${top + 10 * cell + 18 + Math.floor(i / 2) * 20})`}>
          <circle r={5.5} cy={-4} cx={5} fill={cols[i]} />
          <text x={15} fontSize={11.5} fill="var(--text-primary)">{counts[i]} {n.toLowerCase()}</text>
        </g>
      ))}
      <text x={W / 2} y={H - 4} fontSize={9.5} textAnchor="middle" fill="var(--text-secondary)">Per 100 people tested, at this sample's prevalence</text>
    </svg>
  );
}

function sentences(r: Epi): string[] {
  const g = (k: string) => r.measures.find((m) => m.key === k);
  if (r.mode === "diagnostic") {
    const se = g("sensitivity")!, sp = g("specificity")!, ppv = g("ppv")!, npv = g("npv")!;
    return [
      `Against ${r.outcome}, ${r.exposure} had a sensitivity of ${pct(se.value)} (95% CI ${ci(se)}) and a specificity of ${pct(sp.value)} (95% CI ${ci(sp)}) in ${int(r.n)} participants.`,
      `At the observed prevalence of ${pct(g("prevalence")!.value)}, the positive predictive value was ${pct(ppv.value)} (${ci(ppv)}) and the negative predictive value ${pct(npv.value)} (${ci(npv)}).`,
    ];
  }
  const r1 = g("risk_exposed")!, r0 = g("risk_unexposed")!, rr = g("risk_ratio")!, or = g("odds_ratio")!;
  const lead = r.tests[0];
  const out = [
    `The risk of ${r.outcome} = ${r.cases.join(" or ")} was ${pct(r1.value)} among those exposed (${r.exposure} = ${r.exposed.join(" or ")}) and ${pct(r0.value)} among those not exposed (risk ratio ${fx(rr.value)}, 95% CI ${ci(rr)}; odds ratio ${fx(or.value)}, 95% CI ${ci(or)}; ${lead.name}, ${pText(lead.p)}).`,
  ];
  const mh = r.adjusted.find((m) => m.key === "odds_ratio_mh");
  if (mh) out.push(`After stratifying by ${r.strata_by}, the Mantel–Haenszel odds ratio was ${fx(mh.value)} (95% CI ${ci(mh)}).`);
  return out;
}

export function EpiTool({ p, file, preset }: { p: DatasetProfile; file: File | null; preset?: Preset }) {
  const vars = useMemo(() => analysisVars(p).filter((v) => v.kind !== "date" && v.distinct >= 2 && v.distinct <= 20), [p]);
  const [mode, setMode] = useState<"association" | "diagnostic">(preset?.mode === "diagnostic" ? "diagnostic" : "association");
  const [exposure, setExposure] = useState(() => presetName(preset?.exposure, vars) ?? (find(vars, /expos|smok|vacc|trt|treat|sex|gender/i) ?? vars[0])?.name ?? "");
  const [outcome, setOutcome] = useState(() => presetName(preset?.outcome, vars) ?? (find(vars.filter((v) => v.name !== exposure), /result|outcome|case|disease|status|death|died|infect/i) ?? vars.find((v) => v.name !== exposure))?.name ?? "");
  const [strata, setStrata] = useState(() => presetName(preset?.strata, vars) ?? "");
  const [exposed, setExposed] = useState<string[]>(() => presetLevels(preset?.exposed));
  const [cases, setCases] = useState<string[]>(() => presetLevels(preset?.cases));
  const svg = useRef<SVGSVGElement>(null);
  const spec = { mode, exposure, exposed, outcome, cases, strata: mode === "association" && strata && strata !== exposure && strata !== outcome ? strata : null, missing_tokens: missingTokens(p) };
  const { res, busy, error } = useTask<Epi>(file, "epi", spec, JSON.stringify(spec), !!exposure && !!outcome && exposure !== outcome);

  if (!file) return <div className="alert alert-secondary">Open a file to measure risk.</div>;
  const diag = mode === "diagnostic";
  const words = diag ? { e: "Index test", y: "Positive", o: "Reference standard", c: "Disease present", ne: "Negative", nc: "Disease absent" } : { e: "Exposure", y: "Exposed", o: "Outcome", c: "Cases", ne: "Not exposed", nc: "Non-cases" };
  const sel = (id: string, label: string, value: string, set: (v: string) => void, list: AVar[], none?: string) => (
    <div className="col-sm-6 col-lg">
      <label className="form-label small fw-semibold" htmlFor={id}>{label}</label>
      <select id={id} className="form-select" value={value} onChange={(e) => set(e.target.value)}>
        {none !== undefined && <option value="">{none}</option>}
        {list.map((v) => <option key={v.name} value={v.name}>{v.name}</option>)}
      </select>
    </div>
  );
  return (
    <div className="d-grid gap-3 grid-fit">
      <div className="card shadow-sm">
        <div className="card-body d-grid gap-3">
          <div className="btn-group btn-group-sm" role="group" aria-label="Kind of question" style={{ width: "fit-content" }}>
            <button type="button" className={`btn ${!diag ? "btn-primary" : "btn-outline-primary"}`} onClick={() => setMode("association")}>Exposure and outcome</button>
            <button type="button" className={`btn ${diag ? "btn-primary" : "btn-outline-primary"}`} onClick={() => setMode("diagnostic")}>Diagnostic test accuracy</button>
          </div>
          <div className="row g-3">
            {sel("ep-e", words.e, exposure, (v) => { setExposure(v); setExposed([]); }, vars)}
            {sel("ep-o", words.o, outcome, (v) => { setOutcome(v); setCases([]); }, vars.filter((v) => v.name !== exposure))}
            {!diag && sel("ep-s", "Adjust for (optional)", strata, setStrata, vars.filter((v) => v.name !== exposure && v.name !== outcome), "Nothing")}
          </div>
          {res && (
            <div className="row g-3">
              <div className="col-md-6"><YesChips label={`${words.y}: values of ${res.exposure}`} levels={res.exposure_levels} chosen={res.exposed} onChange={setExposed} /></div>
              <div className="col-md-6"><YesChips label={`${words.c}: values of ${res.outcome}`} levels={res.outcome_levels} chosen={res.cases} onChange={setCases} /></div>
            </div>
          )}
        </div>
      </div>
      {error && <div className="alert alert-warning mb-0"><i className="bi bi-exclamation-triangle me-2" />{error}</div>}
      {res && (
        <div className={`row g-3${busy ? " is-busy" : ""}`}>
          <div className="col-xl-5 d-grid gap-3 align-content-start min-w-0">
            <div className="card shadow-sm">
              <div className="table-responsive">
                <table className="table table-sm mb-0 tbl2 text-center align-middle">
                  <thead><tr><th /><th>{words.c}</th><th>{words.nc}</th><th>Total</th></tr></thead>
                  <tbody>
                    {[[words.y, res.table[0]], [words.ne, res.table[1]]].map(([l, r], i) => {
                      const row = r as [number, number];
                      return <tr key={i}><th className="text-start">{l as string}</th><td className={`num${i === 0 ? " cell-a" : ""}`}>{int(row[0])}</td><td className={`num${i === 1 ? " cell-d" : ""}`}>{int(row[1])}</td><td className="num text-body-secondary">{int(row[0] + row[1])}</td></tr>;
                    })}
                    <tr className="text-body-secondary"><th className="text-start">Total</th><td className="num">{int(res.table[0][0] + res.table[1][0])}</td><td className="num">{int(res.table[0][1] + res.table[1][1])}</td><td className="num">{int(res.n)}</td></tr>
                  </tbody>
                </table>
              </div>
              <div className="card-footer bg-body small text-body-secondary">{int(res.n)} rows{res.rows_left_out ? `; ${int(res.rows_left_out)} left out for a missing value` : ""}.</div>
            </div>
            {diag ? (
              <div className="card shadow-sm">
                <div className="card-header bg-body d-flex justify-content-between align-items-center"><h3 className="h6 mb-0 fw-semibold">For 100 people tested</h3><FigureExport svg={svg} name={`test-accuracy-${res.exposure}`} widthMm={85} /></div>
                <div className="card-body"><IconArray r={res} svgRef={svg} /></div>
              </div>
            ) : (
              res.tests.map((t, i) => <TestLine key={t.name} t={t} lead={i === 0} />)
            )}
          </div>
          <div className="col-xl-7 d-grid gap-3 align-content-start">
            <div className="card shadow-sm">
              <div className="table-responsive">
                <table className="table table-sm align-middle mb-0">
                  <thead><tr><th>Measure</th><th className="text-end">Estimate</th><th className="text-end">95% CI</th></tr></thead>
                  <tbody>
                    {[...res.measures, ...res.adjusted].map((m) => (
                      <tr key={m.key} className={m.key.endsWith("_mh") ? "fw-semibold" : ""}><td>{m.name}</td><td className="num text-end">{show(m)}</td><td className="num text-end">{ci(m)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="card-footer bg-body small text-body-secondary">{diag ? "Proportions with Wilson intervals; likelihood ratios with log intervals." : "Risks with Wilson intervals; risk ratio on the log scale; odds ratio by Woolf; Mantel–Haenszel odds ratio with the Robins–Breslow–Greenland interval."}</div>
            </div>
            {!diag && res.strata.length > 1 && (
              <div className="card shadow-sm">
                <div className="card-header bg-body d-flex justify-content-between align-items-center"><h3 className="h6 mb-0 fw-semibold">Odds ratio by {res.strata_by}</h3><FigureExport svg={svg} name={`strata-${res.strata_by}`} widthMm={85} /></div>
                <div className="card-body"><StrataPlot r={res} svgRef={svg} /></div>
              </div>
            )}
            {res.warnings.map((w) => <div key={w} className="alert alert-info py-2 small mb-0"><i className="bi bi-info-circle me-1" />{w}</div>)}
          </div>
          <div className="col-12"><DraftText lines={sentences(res)} /></div>
        </div>
      )}
    </div>
  );
}
