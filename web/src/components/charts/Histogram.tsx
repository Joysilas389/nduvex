import { motion, useReducedMotion } from "motion/react";
import { useState } from "react";
import type { Histogram as H } from "../../types";
import { dayToDate, int, num, pct } from "../../format";
import { TipRows, ticks, useTooltip, useWidth } from "./Tooltip";

interface Props {
  hist: H;
  isDate?: boolean;
  markers?: { median: number; q1: number; q3: number };
  height?: number;
  label: string;
}

const M = { top: 12, right: 12, bottom: 28, left: 44 };

export function Histogram({ hist, isDate, markers, height = 220, label }: Props) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const { show, hide, node } = useTooltip();
  const [hover, setHover] = useState<number | null>(null);
  const [asTable, setAsTable] = useState(false);
  const reduce = useReducedMotion();
  const fmt = (v: number) => (isDate ? dayToDate(v) : num(v));
  const total = hist.counts.reduce((a, b) => a + b, 0) + hist.below + hist.above || 1;
  const lo = hist.edges[0];
  const hi = hist.edges[hist.edges.length - 1];
  const maxC = Math.max(...hist.counts, 1);
  const w = Math.max(0, width - M.left - M.right);
  const h = height - M.top - M.bottom;
  const x = (v: number) => (hi > lo ? ((v - lo) / (hi - lo)) * w : 0);
  const yTicks = ticks(0, maxC, 4);
  const yMax = Math.max(maxC, yTicks[yTicks.length - 1] ?? maxC);
  const y = (c: number) => h - (c / yMax) * h;
  const xTicks = ticks(lo, hi, Math.max(2, Math.floor(w / 90)));
  const gap = hist.counts.length > 1 ? 2 : 0;
  const unitBins = !isDate && hist.edges.length > 1 && hist.edges[1] - hist.edges[0] === 1;

  return (
    <div>
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
        <div className="legend" aria-hidden={asTable}>
          <span className="legend-item"><i className="swatch" style={{ background: "var(--series-1)" }} />Values per bin</span>
          {markers && (
            <>
              <span className="legend-item"><i className="swatch" style={{ background: "var(--text-primary)", height: 2, width: 12, borderRadius: 1 }} />Median</span>
              <span className="legend-item"><i className="swatch" style={{ background: "color-mix(in srgb, var(--series-1) 18%, transparent)", border: "1px dashed var(--series-1)" }} />Interquartile range</span>
            </>
          )}
        </div>
        <button className="btn btn-outline-secondary btn-sm" onClick={() => setAsTable(!asTable)} aria-pressed={asTable}>
          {asTable ? <><i className="bi bi-bar-chart" /> Chart</> : <><i className="bi bi-table" /> Table</>}
        </button>
      </div>
      {!hist.exact && <p className="note" style={{ marginBottom: 6 }}>Approximate: scaled from a uniform sample of the values.</p>}
      {(hist.below > 0 || hist.above > 0) && (
        <div className="d-flex flex-wrap gap-2 mb-2">
          {hist.below > 0 && <span className="badge bg-body-secondary text-body-secondary border fw-normal text-wrap text-start">◂ {int(hist.below)} values below {fmt(hist.edges[0])} not drawn (far outside the bulk)</span>}
          {hist.above > 0 && <span className="badge bg-body-secondary text-body-secondary border fw-normal text-wrap text-start">{int(hist.above)} values above {fmt(hist.edges[hist.edges.length - 1])} not drawn ▸</span>}
        </div>
      )}
      {asTable ? (
        <div className="table-responsive table-scroll border rounded" style={{ maxHeight: 260 }}>
          <table className="table table-sm table-hover mb-0 small">
            <thead><tr><th>From</th><th>To</th><th>Count</th><th>Share</th></tr></thead>
            <tbody>
              {hist.counts.map((c, i) => (
                <tr key={i}><td className="text-end num">{fmt(hist.edges[i])}</td><td className="text-end num">{fmt(hist.edges[i + 1])}</td><td className="text-end num">{int(c)}</td><td className="text-end num">{pct(c / total)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="chart" ref={ref} onPointerLeave={() => { hide(); setHover(null); }}>
          {width > 0 && (
            <svg width={width} height={height} role="img" aria-label={`Distribution of ${label}`}>
              <g transform={`translate(${M.left},${M.top})`}>
                {yTicks.map((t) => (
                  <g key={t} className="axis">
                    <line className="gridline" x1={0} x2={w} y1={y(t)} y2={y(t)} />
                    <text x={-8} y={y(t)} dy="0.32em" textAnchor="end">{num(t)}</text>
                  </g>
                ))}
                {markers && (
                  <motion.rect
                    x={x(markers.q1)} y={0} width={Math.max(1, x(markers.q3) - x(markers.q1))} height={h}
                    fill="color-mix(in srgb, var(--series-1) 10%, transparent)" stroke="var(--series-1)" strokeDasharray="3 3" strokeOpacity={0.5}
                    initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: reduce ? 0 : 0.5, duration: 0.4 }}
                  />
                )}
                {hist.counts.map((c, i) => {
                  const x0 = x(hist.edges[i]);
                  const bw = Math.max(1, x(hist.edges[i + 1]) - x0 - gap);
                  const bh = Math.max(c > 0 ? 1.5 : 0, h - y(c));
                  const r = Math.min(4, bw / 2, bh);
                  const yTop = h - bh;
                  const d = `M${x0},${h} V${yTop + r} Q${x0},${yTop} ${x0 + r},${yTop} H${x0 + bw - r} Q${x0 + bw},${yTop} ${x0 + bw},${yTop + r} V${h} Z`;
                  const range = unitBins ? fmt((hist.edges[i] + hist.edges[i + 1]) / 2) : `${fmt(hist.edges[i])} – ${fmt(hist.edges[i + 1])}`;
                  return (
                    <g key={i}>
                      <motion.path
                        d={d}
                        fill="var(--series-1)"
                        opacity={hover === null || hover === i ? 1 : 0.45}
                        style={{ originY: 1, transformBox: "fill-box" }}
                        initial={reduce ? false : { scaleY: 0 }}
                        animate={{ scaleY: 1 }}
                        transition={{ duration: 0.55, delay: reduce ? 0 : i * 0.012, ease: [0.2, 0.8, 0.2, 1] }}
                      />
                      <rect
                        x={x0} y={0} width={bw + gap} height={h} fill="transparent" tabIndex={0}
                        aria-label={`${range}: ${int(c)} values`}
                        onPointerMove={(e) => { setHover(i); show(e, <TipRows title={range} rows={[["Count", int(c)], ["Share", pct(c / total)]]} />); }}
                        onFocus={(e) => { setHover(i); show(e, <TipRows title={range} rows={[["Count", int(c)], ["Share", pct(c / total)]]} />); }}
                        onBlur={() => { hide(); setHover(null); }}
                      />
                    </g>
                  );
                })}
                {markers && (
                  <motion.line
                    x1={x(markers.median)} x2={x(markers.median)} y1={-4} y2={h} stroke="var(--text-primary)" strokeWidth={2}
                    initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ delay: reduce ? 0 : 0.6, duration: 0.4 }}
                  />
                )}
                <g className="axis" transform={`translate(0,${h})`}>
                  <line x1={0} x2={w} y1={0} y2={0} />
                  {xTicks.map((t) => (
                    <text key={t} x={x(t)} y={18} textAnchor="middle">{isDate ? dayToDate(t).slice(0, 7) : num(t)}</text>
                  ))}
                </g>
              </g>
            </svg>
          )}
          {node}
        </div>
      )}
    </div>
  );
}
