import { motion, useReducedMotion } from "motion/react";
import { useMemo, useRef, useState } from "react";
import type { DatasetProfile, KMCurve, Survival } from "../../types";
import { int, num } from "../../format";
import { groupColor } from "./CompareGroups";
import { DraftText, FigureExport, TestLine, YesChips, fx, pText } from "./bits";
import { useTask } from "./useTask";
import { presetLevels, presetName, type Preset } from "./preset";
import { analysisVars, missingTokens, type AVar } from "./vars";

const find = (vs: AVar[], re: RegExp) => vs.find((v) => re.test(v.name));

function niceTicks(max: number, count = 6): number[] {
  if (!(max > 0)) return [0];
  const raw = max / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = 0; v <= max + step * 1e-9; v += step) out.push(+v.toFixed(10));
  return out;
}

const atRisk = (c: KMCurve, t: number) => c.steps.find((s) => s.t >= t)?.at_risk ?? 0;
const med = (c: KMCurve, unit: string) =>
  c.median === null ? "not reached" : `${num(c.median)}${unit} (95% CI ${c.median_ci[0] === null ? "–" : num(c.median_ci[0])} to ${c.median_ci[1] === null ? "not reached" : num(c.median_ci[1])})`;

/** Kaplan–Meier curves with 95% bands, censoring ticks, medians and a numbers-at-risk table. */
function KMPlot({ r, svgRef, bands }: { r: Survival; svgRef: React.RefObject<SVGSVGElement | null>; bands: boolean }) {
  const reduce = useReducedMotion();
  const k = r.curves.length;
  const W = 460, L = 84, R = 14, T = 28, PH = 210, rowH = 17;
  const tableTop = T + PH + 46;
  const H = tableTop + 18 + k * rowH + 8;
  const pw = W - L - R;
  const tmax = Math.max(...r.curves.flatMap((c) => c.steps.map((s) => s.t)), 1);
  const ticks = niceTicks(tmax);
  const xmax = ticks[ticks.length - 1];
  const x = (t: number) => L + (t / xmax) * pw;
  const y = (s: number) => T + (1 - s) * PH;
  const stepPath = (c: KMCurve, f: (s: { s: number; lo: number; hi: number }) => number) => {
    let d = `M${x(0)},${y(1)}`;
    let prev = 1;
    for (const s of c.steps) {
      const v = f(s);
      d += `H${x(s.t)}`;
      if (v !== prev) d += `V${y(v)}`;
      prev = v;
    }
    return d;
  };
  const band = (c: KMCurve) => {
    const pts: string[] = [`${x(0)},${y(1)}`];
    let prev = 1;
    for (const s of c.steps) { pts.push(`${x(s.t)},${y(prev)}`, `${x(s.t)},${y(s.hi)}`); prev = s.hi; }
    const last = c.steps[c.steps.length - 1];
    const down: string[] = [];
    prev = 1;
    for (const s of c.steps) { down.push(`${x(s.t)},${y(prev)}`, `${x(s.t)},${y(s.lo)}`); prev = s.lo; }
    return `M${pts.join("L")}L${x(last?.t ?? 0)},${y(prev)}L${down.reverse().join("L")}Z`;
  };
  return (
    <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Kaplan–Meier survival curves" xmlns="http://www.w3.org/2000/svg" fontFamily="Arial, Helvetica, sans-serif" style={{ maxWidth: 760 }}>
      <rect width={W} height={H} fill="var(--bs-body-bg)" />
      {k > 1 && (
        <g transform={`translate(${L} 12)`}>
          {r.curves.map((c, i) => (
            <g key={c.group} transform={`translate(${i * Math.min(120, pw / k)} 0)`}>
              <rect width={14} height={3} y={-2} rx={1.5} fill={groupColor(i)} />
              <text x={19} y={2} fontSize={10.5} fill="var(--text-primary)">{c.group.length > 14 ? c.group.slice(0, 13) + "…" : c.group}</text>
            </g>
          ))}
        </g>
      )}
      {[0, 0.25, 0.5, 0.75, 1].map((s) => (
        <g key={s}>
          <line x1={L} x2={W - R} y1={y(s)} y2={y(s)} stroke="var(--grid)" />
          <text x={L - 6} y={y(s) + 3.5} fontSize={10} textAnchor="end" fill="var(--text-secondary)">{s * 100}%</text>
        </g>
      ))}
      <line x1={L} x2={W - R} y1={y(0)} y2={y(0)} stroke="var(--text-secondary)" />
      {ticks.map((t) => <text key={t} x={x(t)} y={y(0) + 14} fontSize={10} textAnchor="middle" fill="var(--text-secondary)">{num(t)}</text>)}
      <text x={L + pw / 2} y={y(0) + 30} fontSize={11} textAnchor="middle" fill="var(--text-primary)">{r.time_label}</text>
      <text transform={`translate(14 ${T + PH / 2}) rotate(-90)`} fontSize={11} textAnchor="middle" fill="var(--text-primary)">Survival probability</text>
      {bands && r.curves.map((c, i) => <motion.path key={`b${c.group}`} d={band(c)} fill={groupColor(i)} fillOpacity={0.13} initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.5, duration: 0.5 }} />)}
      {r.curves.map((c, i) => (
        <g key={c.group}>
          <motion.path d={stepPath(c, (s) => s.s)} fill="none" stroke={groupColor(i)} strokeWidth={2} initial={reduce ? false : { pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 1.1, delay: i * 0.15, ease: [0.22, 1, 0.36, 1] }} />
          {c.steps.filter((s) => s.censored > 0).map((s) => <line key={s.t} x1={x(s.t)} x2={x(s.t)} y1={y(s.s) - 3.5} y2={y(s.s) + 3.5} stroke={groupColor(i)} strokeWidth={1.2} />)}
          {c.median !== null && (
            <motion.path d={`M${L},${y(0.5)}H${x(c.median)}V${y(0)}`} fill="none" stroke={groupColor(i)} strokeDasharray="3 3" strokeOpacity={0.7} initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 1.2 }} />
          )}
        </g>
      ))}
      {r.logrank && <text x={W - R} y={T + 12} fontSize={10.5} textAnchor="end" fill="var(--text-primary)">Log-rank {pText(r.logrank.p)}</text>}
      <text x={L - 22} y={tableTop} fontSize={10.5} fontWeight={700} textAnchor="end" fill="var(--text-primary)">At risk</text>
      {r.curves.map((c, i) => (
        <g key={c.group}>
          <text x={L - 22} y={tableTop + 18 + i * rowH} fontSize={10.5} textAnchor="end" fill={groupColor(i)} fontWeight={700}>{c.group.length > 11 ? c.group.slice(0, 10) + "…" : c.group}</text>
          {ticks.map((t) => <text key={t} x={x(t)} y={tableTop + 18 + i * rowH} fontSize={10.5} textAnchor="middle" fill="var(--text-primary)">{atRisk(c, t)}</text>)}
        </g>
      ))}
    </svg>
  );
}

export function SurvivalTool({ p, file, preset }: { p: DatasetProfile; file: File | null; preset?: Preset }) {
  const vars = useMemo(() => analysisVars(p), [p]);
  const numbers = vars.filter((v) => v.kind === "number");
  const dates = vars.filter((v) => v.kind === "date");
  const events = vars.filter((v) => v.distinct >= 2 && v.distinct <= 10);
  const groups = vars.filter((v) => v.distinct >= 2 && v.distinct <= 8);
  const [useDates, setUseDates] = useState(() => (presetName(preset?.start, dates) && presetName(preset?.end, dates) ? true : presetName(preset?.time, numbers) ? false : null) ?? (numbers.length === 0 && dates.length >= 2));
  const [time, setTime] = useState(() => presetName(preset?.time, numbers) ?? (find(numbers, /time|day|follow|surv|duration|stay|month|week|year/i) ?? numbers[0])?.name ?? "");
  const [start, setStart] = useState(() => presetName(preset?.start, dates) ?? dates[0]?.name ?? "");
  const [end, setEnd] = useState(() => presetName(preset?.end, dates) ?? (dates[1] ?? dates[0])?.name ?? "");
  const [event, setEvent] = useState(() => presetName(preset?.event, events) ?? (find(events, /status|event|death|died|dead|outcome|censor|relapse/i) ?? events[0])?.name ?? "");
  const [group, setGroup] = useState(() => presetName(preset?.group, groups) ?? find(groups, /^(trt|treat|arm|group|allocation)/i)?.name ?? "");
  const [chosen, setChosen] = useState<string[]>(() => presetLevels(preset?.event_values));
  const [bands, setBands] = useState(true);
  const svg = useRef<SVGSVGElement>(null);

  const spec = {
    ...(useDates ? { start, end } : { time }),
    event,
    event_values: chosen,
    group: group && group !== event ? group : null,
    missing_tokens: missingTokens(p),
  };
  const ready = !!event && (useDates ? !!start && !!end && start !== end : !!time);
  const { res, busy, error } = useTask<Survival>(file, "survival", spec, JSON.stringify(spec), ready);

  if (!file) return <div className="alert alert-secondary">Open a file to draw survival curves.</div>;
  const unit = useDates ? " days" : "";
  const sentences = res
    ? [
        `Of ${int(res.n)} participants, ${int(res.curves.reduce((a, c) => a + c.events, 0))} had the event (${res.event} = ${res.event_values.map((v) => `"${v}"`).join(" or ")}).`,
        ...res.curves.map((c) => `Median survival${res.curves.length > 1 ? ` for ${res.group_by} = ${c.group}` : ""} was ${med(c, unit)}.`),
        ...(res.logrank ? [`Survival differed ${res.logrank.p < 0.05 ? "significantly" : "not significantly"} between ${res.group_by} groups (log-rank χ²(${res.logrank.df}) = ${fx(res.logrank.statistic)}, ${pText(res.logrank.p)}).`] : []),
      ]
    : [];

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
          <div className="btn-group btn-group-sm" role="group" aria-label="Where follow-up time comes from" style={{ width: "fit-content" }}>
            <button type="button" className={`btn ${!useDates ? "btn-primary" : "btn-outline-primary"}`} onClick={() => setUseDates(false)} disabled={numbers.length === 0}>Time column</button>
            <button type="button" className={`btn ${useDates ? "btn-primary" : "btn-outline-primary"}`} onClick={() => setUseDates(true)} disabled={dates.length < 2}>From two dates</button>
          </div>
          <div className="row g-3">
            {useDates ? <>{sel("sv-start", "Start date", start, setStart, dates)}{sel("sv-end", "End date", end, setEnd, dates)}</> : sel("sv-time", "Follow-up time", time, setTime, numbers)}
            {sel("sv-event", "Event column", event, (v) => { setEvent(v); setChosen([]); }, events)}
            {sel("sv-group", "Compare groups (optional)", group, setGroup, groups.filter((v) => v.name !== event), "One curve")}
          </div>
          {res && <YesChips label="Values that mean the event happened (the rest are censored)" levels={res.event_levels} chosen={res.event_values} onChange={(v) => setChosen(v)} />}
        </div>
      </div>

      {error && <div className="alert alert-warning mb-0"><i className="bi bi-exclamation-triangle me-2" />{error}</div>}
      {res && (
        <div className={`row g-3${busy ? " is-busy" : ""}`}>
          <div className="col-xl-7 min-w-0">
            <div className="card shadow-sm h-100">
              <div className="card-header bg-body d-flex flex-wrap justify-content-between align-items-center gap-2">
                <h3 className="h6 mb-0 fw-semibold">Kaplan–Meier curves</h3>
                <div className="d-flex align-items-center gap-3">
                  <div className="form-check form-switch mb-0 small">
                    <input className="form-check-input" type="checkbox" id="sv-bands" checked={bands} onChange={(e) => setBands(e.target.checked)} />
                    <label className="form-check-label" htmlFor="sv-bands">95% bands</label>
                  </div>
                  <FigureExport svg={svg} name={`km-${res.event}`} widthMm={120} />
                </div>
              </div>
              <div className="card-body"><KMPlot r={res} svgRef={svg} bands={bands} /></div>
            </div>
          </div>
          <div className="col-xl-5 d-grid gap-3 align-content-start">
            <div className="card shadow-sm">
              <div className="table-responsive">
                <table className="table table-sm align-middle mb-0">
                  <thead><tr><th>Group</th><th className="text-end">n</th><th className="text-end">Events</th><th className="text-end">Median (95% CI)</th></tr></thead>
                  <tbody>
                    {res.curves.map((c, i) => (
                      <tr key={c.group}>
                        <td><span className="legend-dot me-2" style={{ background: groupColor(i) }} />{c.group}</td>
                        <td className="num text-end">{int(c.n)}</td>
                        <td className="num text-end">{int(c.events)}{res.curves.length > 1 && <span className="text-body-secondary"> / {fx(c.expected, 1)} exp.</span>}</td>
                        <td className="num text-end">{c.median === null ? "Not reached" : `${num(c.median)} (${c.median_ci[0] === null ? "–" : num(c.median_ci[0])}–${c.median_ci[1] === null ? "NR" : num(c.median_ci[1])})`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="card-footer bg-body small text-body-secondary">{int(res.n)} rows used{res.rows_left_out ? `, ${int(res.rows_left_out)} left out for a missing time, event or group` : ""}. Bands: Greenwood, log-log scale, as Stata.</div>
            </div>
            {res.logrank && <TestLine t={res.logrank} lead />}
            {res.warnings.map((w) => <div key={w} className="alert alert-warning py-2 small mb-0"><i className="bi bi-exclamation-triangle me-1" />{w}</div>)}
          </div>
          <div className="col-12"><DraftText lines={sentences} /></div>
        </div>
      )}
      {!res && busy && <div className="card shadow-sm"><div className="card-body text-body-secondary"><span className="spinner-border spinner-border-sm me-2" />Estimating survival…</div></div>}
    </div>
  );
}
