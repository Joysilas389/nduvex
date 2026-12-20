import { motion, useReducedMotion } from "motion/react";
import { useMemo, useRef, useState } from "react";
import type { DatasetProfile, Paired } from "../../types";
import { int, num } from "../../format";
import { DraftText, FigureExport, TestLine, fx, pText, pct } from "./bits";
import { useTask } from "./useTask";
import { presetName, type Preset } from "./preset";
import { analysisVars, missingTokens } from "./vars";

/** Each pair as a line from the first to the second measurement; rises and falls in two colours. */
function SlopePlot({ r, svgRef }: { r: Paired; svgRef: React.RefObject<SVGSVGElement | null> }) {
  const reduce = useReducedMotion();
  if (r.result.kind !== "numbers") return null;
  const res = r.result;
  const W = 360, H = 300, T = 30, B = 40, xa = 90, xb = 270;
  const pairs = res.pairs.length > 300 ? res.pairs.filter((_, i) => i % Math.ceil(res.pairs.length / 300) === 0) : res.pairs;
  const all = res.pairs.flat();
  const lo = Math.min(...all), hi = Math.max(...all);
  const pad = (hi - lo) * 0.05 || 1;
  const y = (v: number) => T + (1 - (v - lo + pad) / (hi - lo + 2 * pad)) * (H - T - B);
  const ticks = [lo, (lo + hi) / 2, hi];
  const up = "var(--series-1)", down = "var(--series-2)";
  return (
    <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Paired values, first against second" xmlns="http://www.w3.org/2000/svg" fontFamily="Arial, Helvetica, sans-serif" style={{ maxWidth: 520 }}>
      <rect width={W} height={H} fill="var(--bs-body-bg)" />
      <g transform="translate(14 14)">
        <rect width={14} height={3} y={-2} fill={up} /><text x={19} y={2} fontSize={10} fill="var(--text-primary)">Higher at second</text>
        <rect x={120} width={14} height={3} y={-2} fill={down} /><text x={139} y={2} fontSize={10} fill="var(--text-primary)">Lower or equal</text>
      </g>
      {ticks.map((t) => <text key={t} x={xa - 10} y={y(t) + 3.5} fontSize={10} textAnchor="end" fill="var(--text-secondary)">{num(t)}</text>)}
      <line x1={xa} x2={xa} y1={T} y2={H - B} stroke="var(--text-secondary)" />
      <line x1={xb} x2={xb} y1={T} y2={H - B} stroke="var(--text-secondary)" />
      {pairs.map(([a, b], i) => (
        <motion.line key={i} x1={xa} x2={xb} y1={y(a)} y2={y(b)} stroke={b > a ? up : down} strokeOpacity={pairs.length > 60 ? 0.25 : 0.55} strokeWidth={1}
          initial={reduce ? false : { pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.6, delay: Math.min(0.6, i * 0.004) }} />
      ))}
      <motion.line x1={xa} x2={xb} y1={y(res.first_mean)} y2={y(res.second_mean)} stroke="var(--text-primary)" strokeWidth={3} initial={reduce ? false : { pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.8, delay: 0.6 }} />
      <circle cx={xa} cy={y(res.first_mean)} r={4.5} fill="var(--text-primary)" />
      <circle cx={xb} cy={y(res.second_mean)} r={4.5} fill="var(--text-primary)" />
      <text x={xa} y={H - B + 18} fontSize={11} textAnchor="middle" fill="var(--text-primary)">{r.first.length > 22 ? r.first.slice(0, 21) + "…" : r.first}</text>
      <text x={xb} y={H - B + 18} fontSize={11} textAnchor="middle" fill="var(--text-primary)">{r.second.length > 22 ? r.second.slice(0, 21) + "…" : r.second}</text>
      <text x={(xa + xb) / 2} y={H - 6} fontSize={9.5} textAnchor="middle" fill="var(--text-secondary)">Thick line: means{res.pairs.length > pairs.length ? ` · ${pairs.length} of ${res.pairs.length} pairs drawn` : ""}</text>
    </svg>
  );
}

function sentences(r: Paired): string[] {
  const x = r.result;
  if (x.kind === "numbers") {
    const lead = x.lead === "t" ? x.t : x.wilcoxon;
    const dir = x.mean_diff > 0 ? "increased" : "decreased";
    const s1 = `Among ${int(r.n)} participants with both measurements, ${r.second} (mean ${fx(x.second_mean)}, SD ${fx(x.second_sd)}) was compared with ${r.first} (mean ${fx(x.first_mean)}, SD ${fx(x.first_sd)}).`;
    const s2 = x.lead === "t"
      ? `Values ${dir} by a mean of ${fx(Math.abs(x.mean_diff))} (95% CI ${fx(x.ci[0])} to ${fx(x.ci[1])}; paired t(${lead.df}) = ${fx(lead.statistic)}, ${pText(lead.p)}).`
      : `The median difference was ${fx(x.median_diff)} (Wilcoxon signed-rank test, ${pText(lead.p)}).`;
    return [s1, s2];
  }
  const out = [`Agreement between ${r.first} and ${r.second} was ${pct(x.agreement)} (Cohen's κ = ${fx(x.kappa)}, 95% CI ${fx(x.kappa_ci[0])} to ${fx(x.kappa_ci[1])}; n = ${int(r.n)}).`];
  if (x.mcnemar) out.push(`The proportion ${x.mcnemar.p < 0.05 ? "changed significantly" : "did not change significantly"} between the two (${x.mcnemar.name}, ${pText(x.mcnemar.p)}).`);
  return out;
}

const kappaWord = (k: number) => (k < 0.2 ? "slight" : k < 0.4 ? "fair" : k < 0.6 ? "moderate" : k < 0.8 ? "substantial" : "almost perfect");

export function PairedTool({ p, file, preset }: { p: DatasetProfile; file: File | null; preset?: Preset }) {
  const vars = useMemo(() => analysisVars(p).filter((v) => v.kind !== "date"), [p]);
  const [first, setFirst] = useState(() => presetName(preset?.first, vars) ?? vars.find((v) => v.kind === "number")?.name ?? vars[0]?.name ?? "");
  const fv = vars.find((v) => v.name === first);
  const kind = fv?.kind === "number" ? "number" : "label";
  const partners = vars.filter((v) => v.name !== first && v.kind === fv?.kind);
  const [second, setSecond] = useState(() => presetName(preset?.second, vars) ?? "");
  // Default partner: the column whose name shares the longest start with the first (bp_1 and bp_2, hb_pre and hb_post).
  const common = (a: string, b: string) => { let i = 0; while (i < a.length && i < b.length && a[i].toLowerCase() === b[i].toLowerCase()) i++; return i; };
  const best = [...partners].sort((a, b) => common(b.name, first) - common(a.name, first))[0];
  const sv = partners.find((v) => v.name === second) ?? (best && common(best.name, first) >= 3 ? best : partners[0]);
  const svg = useRef<SVGSVGElement>(null);
  const spec = { kind, first, second: sv?.name ?? "", missing_tokens: missingTokens(p) };
  const { res, busy, error } = useTask<Paired>(file, "paired", spec, JSON.stringify(spec), !!sv);

  if (!file) return <div className="alert alert-secondary">Open a file to compare paired measurements.</div>;
  const x = res?.result;
  return (
    <div className="d-grid gap-3 grid-fit">
      <div className="card shadow-sm">
        <div className="card-body">
          <div className="row g-3">
            <div className="col-sm-6">
              <label className="form-label small fw-semibold" htmlFor="pr-a">First measurement</label>
              <select id="pr-a" className="form-select" value={first} onChange={(e) => setFirst(e.target.value)}>
                {vars.map((v) => <option key={v.name} value={v.name}>{v.name} · {v.kind}</option>)}
              </select>
            </div>
            <div className="col-sm-6">
              <label className="form-label small fw-semibold" htmlFor="pr-b">Second measurement, same people</label>
              <select id="pr-b" className="form-select" value={sv?.name ?? ""} onChange={(e) => setSecond(e.target.value)} disabled={!partners.length}>
                {partners.map((v) => <option key={v.name} value={v.name}>{v.name}</option>)}
              </select>
            </div>
          </div>
          <div className="form-text"><i className="bi bi-lightbulb me-1" />{kind === "number" ? "Numbers: paired t-test and Wilcoxon signed-rank test; NDUVEX reports the one the differences support." : "Labels: agreement, Cohen's kappa and, for two values, McNemar's test of change."}</div>
        </div>
      </div>
      {!sv && <div className="alert alert-secondary mb-0">This file has no other {kind === "number" ? "number" : "label"} column to pair with {first}.</div>}
      {error && <div className="alert alert-warning mb-0"><i className="bi bi-exclamation-triangle me-2" />{error}</div>}
      {res && x && (
        <div className={`row g-3${busy ? " is-busy" : ""}`}>
          {x.kind === "numbers" ? (
            <>
              <div className="col-xl-5 min-w-0">
                <div className="card shadow-sm h-100">
                  <div className="card-header bg-body d-flex justify-content-between align-items-center"><h3 className="h6 mb-0 fw-semibold">Each pair</h3><FigureExport svg={svg} name={`paired-${res.first}-${res.second}`} widthMm={85} /></div>
                  <div className="card-body"><SlopePlot r={res} svgRef={svg} /></div>
                </div>
              </div>
              <div className="col-xl-7 d-grid gap-3 align-content-start">
                <div className="row g-2">
                  {[["Mean difference", fx(x.mean_diff), `95% CI ${fx(x.ci[0])} to ${fx(x.ci[1])}`], ["Median difference", fx(x.median_diff), `second minus first`], ["Effect size dz", fx(x.dz), `mean difference ÷ its SD`], ["Pairs", int(res.n), res.rows_left_out ? `${int(res.rows_left_out)} rows lacked a value` : "all rows"]].map(([l, v, s]) => (
                    <div key={l} className="col-6 col-xxl-3"><div className="stat-tile h-100"><div className="small text-body-secondary">{l}</div><div className="v">{v}</div><div className="small text-body-secondary">{s}</div></div></div>
                  ))}
                </div>
                <TestLine t={x.t} lead={x.lead === "t"} />
                <TestLine t={x.wilcoxon} lead={x.lead === "wilcoxon"} />
                {res.warnings.map((w) => <div key={w} className={`alert ${w.includes("-fold") ? "alert-warning" : "alert-info"} py-2 small mb-0`}><i className="bi bi-info-circle me-1" />{w}</div>)}
              </div>
            </>
          ) : (
            <>
              <div className="col-xl-6 min-w-0">
                <div className="card shadow-sm h-100">
                  <div className="card-header bg-body"><h3 className="h6 mb-0 fw-semibold">{res.first} (rows) by {res.second} (columns)</h3></div>
                  <div className="table-responsive">
                    <table className="table table-sm mb-0 tbl2 text-center align-middle">
                      <thead><tr><th />{x.levels.map((l) => <th key={l}>{l}</th>)}</tr></thead>
                      <tbody>
                        {x.levels.map((l, i) => (
                          <tr key={l}><th className="text-start">{l}</th>{x.counts[i].map((c, j) => <td key={j} className={`num${i === j ? " cell-a fw-semibold" : ""}`}>{int(c)}</td>)}</tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="card-footer bg-body small text-body-secondary">Shaded cells agree. {int(res.n)} pairs.</div>
                </div>
              </div>
              <div className="col-xl-6 d-grid gap-3 align-content-start">
                <div className="row g-2">
                  <div className="col-6"><div className="stat-tile"><div className="small text-body-secondary">Agreement</div><div className="v">{pct(x.agreement)}</div></div></div>
                  <div className="col-6"><div className="stat-tile"><div className="small text-body-secondary">Cohen's κ</div><div className="v">{fx(x.kappa)}</div><div className="small text-body-secondary">{fx(x.kappa_ci[0])} to {fx(x.kappa_ci[1])} · {kappaWord(x.kappa)}</div></div></div>
                </div>
                {x.mcnemar && <TestLine t={x.mcnemar} lead />}
                {res.warnings.map((w) => <div key={w} className="alert alert-info py-2 small mb-0"><i className="bi bi-info-circle me-1" />{w}</div>)}
              </div>
            </>
          )}
          <div className="col-12"><DraftText lines={sentences(res)} /></div>
        </div>
      )}
    </div>
  );
}
