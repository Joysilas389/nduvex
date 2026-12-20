import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import type { SampleDesign, SampleSizeResult, SampleSizeSpec } from "../../types";
import { int } from "../../format";
import { sampleSize } from "../../engine/analyse";

type Key = SampleDesign["design"];

const DESIGNS: { key: Key; label: string; note: string; icon: string }[] = [
  { key: "one_proportion", label: "Estimate a proportion", note: "Prevalence survey, coverage", icon: "bi-pie-chart" },
  { key: "one_mean", label: "Estimate a mean", note: "Average level in a population", icon: "bi-rulers" },
  { key: "two_proportions", label: "Compare two proportions", note: "Trial arms, exposed vs unexposed", icon: "bi-bar-chart-steps" },
  { key: "two_means", label: "Compare two means", note: "Difference in a measured outcome", icon: "bi-arrow-left-right" },
];

const DEFAULTS: Record<Key, SampleDesign> = {
  one_proportion: { design: "one_proportion", p: 0.5, margin: 0.05, confidence: 0.95, population: null },
  one_mean: { design: "one_mean", sd: 10, margin: 2, confidence: 0.95, population: null },
  two_proportions: { design: "two_proportions", p1: 0.3, p2: 0.2, alpha: 0.05, power: 0.8, ratio: 1 },
  two_means: { design: "two_means", sd: 10, difference: 5, alpha: 0.05, power: 0.8, ratio: 1 },
};

type Field = { k: string; label: string; help: string; pct?: boolean; optional?: boolean; step?: number };
const FIELDS: Record<Key, Field[]> = {
  one_proportion: [
    { k: "p", label: "Expected proportion", help: "From earlier studies; 50% if unknown gives the largest sample", pct: true },
    { k: "margin", label: "Margin of error (±)", help: "How close the estimate must be", pct: true },
    { k: "confidence", label: "Confidence level", help: "Usually 95%", pct: true },
    { k: "population", label: "Population size", help: "Leave empty for a large population", optional: true, step: 1 },
  ],
  one_mean: [
    { k: "sd", label: "Standard deviation", help: "From a pilot or earlier studies" },
    { k: "margin", label: "Margin of error (±)", help: "In the outcome's own units" },
    { k: "confidence", label: "Confidence level", help: "Usually 95%", pct: true },
    { k: "population", label: "Population size", help: "Leave empty for a large population", optional: true, step: 1 },
  ],
  two_proportions: [
    { k: "p1", label: "Proportion in group 1", help: "e.g. outcome among the exposed or the intervention arm", pct: true },
    { k: "p2", label: "Proportion in group 2", help: "e.g. outcome among the unexposed or the control arm", pct: true },
    { k: "alpha", label: "Significance level (α)", help: "Two-sided; usually 5%", pct: true },
    { k: "power", label: "Power", help: "Usually 80% or 90%", pct: true },
    { k: "ratio", label: "Group 2 per group 1", help: "1 for equal groups" },
  ],
  two_means: [
    { k: "sd", label: "Standard deviation", help: "Common SD of the outcome" },
    { k: "difference", label: "Difference to detect", help: "Smallest difference that matters clinically" },
    { k: "alpha", label: "Significance level (α)", help: "Two-sided; usually 5%", pct: true },
    { k: "power", label: "Power", help: "Usually 80% or 90%", pct: true },
    { k: "ratio", label: "Group 2 per group 1", help: "1 for equal groups" },
  ],
};

function useCount(target: number) {
  const reduce = useReducedMotion();
  const [v, setV] = useState(target);
  const from = useRef(target);
  useEffect(() => {
    if (reduce) { setV(target); from.current = target; return; }
    const a = from.current, t0 = performance.now(), dur = 650;
    let raf = 0;
    const tick = (t: number) => {
      const k = Math.min(1, (t - t0) / dur);
      const e = 1 - Math.pow(1 - k, 3);
      setV(a + (target - a) * e);
      if (k < 1) raf = requestAnimationFrame(tick); else from.current = target;
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); from.current = target; };
  }, [target, reduce]);
  return Math.round(v);
}

/** A sentence a protocol can use as it stands. */
function protocolText(d: SampleDesign, deff: number, nr: number, r: SampleSizeResult): string {
  const pc = (x: number) => `${+(x * 100).toFixed(2)}%`;
  const tail = `${deff > 1 ? ` A design effect of ${deff} was applied for cluster sampling.` : ""}${nr > 0 ? ` Allowing for ${pc(nr)} non-response, the` : " The"}`;
  const end = r.groups.length === 1 ? ` required sample size is ${int(r.total)}.` : ` required sample size is ${int(r.groups[0])} in group 1 and ${int(r.groups[1])} in group 2 (${int(r.total)} in total).`;
  switch (d.design) {
    case "one_proportion":
      return `The sample size was calculated to estimate a proportion, assuming an expected proportion of ${pc(d.p)}, a margin of error of ±${pc(d.margin)} and ${pc(d.confidence)} confidence (n = z²p(1 − p)/d²)${d.population ? `, with a finite population correction for a population of ${int(d.population)}` : ""}.${tail}${end}`;
    case "one_mean":
      return `The sample size was calculated to estimate a mean, assuming a standard deviation of ${d.sd}, a margin of error of ±${d.margin} and ${pc(d.confidence)} confidence (n = (zσ/d)²)${d.population ? `, with a finite population correction for a population of ${int(d.population)}` : ""}.${tail}${end}`;
    case "two_proportions":
      return `The sample size was calculated to detect a difference between proportions of ${pc(d.p1)} and ${pc(d.p2)}, with a two-sided significance level of ${pc(d.alpha)} and ${pc(d.power)} power${d.ratio !== 1 ? `, allocating ${d.ratio} participants to group 2 for each in group 1` : ""}.${tail}${end}`;
    case "two_means":
      return `The sample size was calculated to detect a difference in means of ${d.difference}, assuming a standard deviation of ${d.sd}, with a two-sided significance level of ${pc(d.alpha)} and ${pc(d.power)} power${d.ratio !== 1 ? `, allocating ${d.ratio} participants to group 2 for each in group 1` : ""}.${tail}${end}`;
  }
}

export function SampleSizeTool() {
  const [design, setDesign] = useState<Key>("one_proportion");
  const [vals, setVals] = useState<Record<Key, SampleDesign>>(DEFAULTS);
  const [deff, setDeff] = useState(1);
  const [nr, setNr] = useState(0);
  const [res, setRes] = useState<SampleSizeResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const d = vals[design];
  const spec: SampleSizeSpec = { ...d, design_effect: deff, non_response: nr };
  const key = JSON.stringify(spec);
  useEffect(() => {
    let live = true;
    sampleSize<SampleSizeResult>(spec).then((r) => { if (live) { setRes(r); setError(null); } }).catch((e: Error) => { if (live) setError(e.message); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const total = useCount(res?.total ?? 0);
  const set = (k: string, v: number | null) => setVals({ ...vals, [design]: { ...d, [k]: v } as SampleDesign });
  const rec = d as unknown as Record<string, number | null>;

  return (
    <div className="d-grid gap-3">
      <div className="row row-cols-2 row-cols-xl-4 g-2" role="radiogroup" aria-label="Study design">
        {DESIGNS.map((x) => (
          <div className="col" key={x.key}>
            <button type="button" role="radio" aria-checked={design === x.key} className={`design-card w-100 h-100${design === x.key ? " on" : ""}`} onClick={() => setDesign(x.key)}>
              <i className={`bi ${x.icon}`} />
              <span className="fw-semibold d-block">{x.label}</span>
              <small>{x.note}</small>
            </button>
          </div>
        ))}
      </div>
      <div className="row g-3">
        <div className="col-lg-6">
          <div className="card shadow-sm h-100">
            <div className="card-header bg-body"><h3 className="h6 mb-0 fw-semibold">Assumptions</h3></div>
            <div className="card-body d-grid gap-3">
              {FIELDS[design].map((f) => (
                <div key={f.k}>
                  <label className="form-label small fw-semibold mb-1" htmlFor={`ss-${f.k}`}>{f.label}</label>
                  <div className="input-group input-group-sm">
                    <input id={`ss-${f.k}`} type="number" className="form-control" step={f.step ?? (f.pct ? 0.1 : "any")} min={0}
                      value={rec[f.k] === null ? "" : f.pct ? +((rec[f.k] as number) * 100).toFixed(4) : (rec[f.k] as number)}
                      placeholder={f.optional ? "Large" : undefined}
                      onChange={(e) => { const raw = e.target.value; if (raw === "") { set(f.k, f.optional ? null : 0); return; } const v = Number(raw); if (Number.isFinite(v)) set(f.k, f.pct ? v / 100 : v); }} />
                    {f.pct && <span className="input-group-text">%</span>}
                  </div>
                  <div className="form-text mt-1">{f.help}</div>
                </div>
              ))}
              <div className="row g-2">
                <div className="col-6">
                  <label className="form-label small fw-semibold mb-1" htmlFor="ss-deff">Design effect</label>
                  <input id="ss-deff" type="number" className="form-control form-control-sm" min={1} step={0.1} value={deff} onChange={(e) => setDeff(Number(e.target.value) || 1)} />
                  <div className="form-text mt-1">1 for simple random sampling; often 1.5–2 for cluster surveys</div>
                </div>
                <div className="col-6">
                  <label className="form-label small fw-semibold mb-1" htmlFor="ss-nr">Non-response</label>
                  <div className="input-group input-group-sm">
                    <input id="ss-nr" type="number" className="form-control" min={0} max={99} step={1} value={+(nr * 100).toFixed(2)} onChange={(e) => setNr((Number(e.target.value) || 0) / 100)} />
                    <span className="input-group-text">%</span>
                  </div>
                  <div className="form-text mt-1">Expected refusals or drop-outs</div>
                </div>
              </div>
            </div>
          </div>
        </div>
        <div className="col-lg-6">
          <div className="card shadow-sm h-100">
            <div className="card-header bg-body"><h3 className="h6 mb-0 fw-semibold">Sample size</h3></div>
            <div className="card-body">
              {error ? <div className="alert alert-warning mb-0">{error}</div> : res && (
                <>
                  <div className="text-center my-2">
                    <div className="display-4 fw-bold num lh-1" aria-live="polite">{int(total)}</div>
                    <div className="text-body-secondary">{res.groups.length === 1 ? "participants to recruit" : "participants to recruit in all"}</div>
                  </div>
                  {res.groups.length === 2 && <GroupBars groups={res.groups} />}
                  <ol className="small mt-3 mb-3 ps-3 ss-steps">
                    <AnimatePresence initial={false}>
                      {res.steps.map((s) => <motion.li key={s} initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} className="num mb-1">{s}</motion.li>)}
                    </AnimatePresence>
                  </ol>
                  <div className="small text-body-secondary mb-2">Formula: <span className="font-monospace">{res.formula}</span></div>
                  <div className="border rounded p-2 small bg-body-tertiary mb-2">{protocolText(d, deff, nr, res)}</div>
                  <button type="button" className="btn btn-sm btn-outline-secondary" onClick={async () => { await navigator.clipboard.writeText(protocolText(d, deff, nr, res)); setCopied(true); setTimeout(() => setCopied(false), 1600); }}>
                    <i className={`bi ${copied ? "bi-check2" : "bi-clipboard"} me-1`} />{copied ? "Copied" : "Copy for the protocol"}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function GroupBars({ groups }: { groups: number[] }) {
  const reduce = useReducedMotion();
  const max = Math.max(...groups, 1);
  return (
    <div className="d-grid gap-2 mt-3">
      {groups.map((g, i) => (
        <div key={i} className="d-grid align-items-center gap-2 small" style={{ gridTemplateColumns: "64px 1fr 56px" }}>
          <span className="text-body-secondary">Group {i + 1}</span>
          <span className="relation-track" style={{ height: 12 }}>
            <motion.span style={{ background: `var(--series-${i + 1})`, originX: 0 }} initial={reduce ? false : { scaleX: 0 }} animate={{ scaleX: g / max }} transition={{ duration: 0.5, ease: [0.2, 0.8, 0.2, 1] }} />
          </span>
          <span className="num text-end fw-semibold">{int(g)}</span>
        </div>
      ))}
    </div>
  );
}
