import { motion, useReducedMotion } from "motion/react";
import type { NumericSummary } from "../../types";
import { num } from "../../format";
import { TipRows, useTooltip, useWidth } from "./Tooltip";

/** Box-and-whisker strip: whiskers p1–p99, box Q1–Q3, median line, min/max dots. */
export function QuantileStrip({ s, range }: { s: NumericSummary; range?: [number, number] }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const { show, hide, node } = useTooltip();
  const reduce = useReducedMotion();
  const pad = 10;
  const w = Math.max(0, width - pad * 2);
  const lo = range ? Math.max(s.min, range[0]) : s.min;
  const hi = range ? Math.min(s.max, range[1]) : s.max;
  const span = hi - lo || 1;
  const x = (v: number) => pad + ((Math.min(hi, Math.max(lo, v)) - lo) / span) * w;
  const minOut = s.min < lo;
  const maxOut = s.max > hi;
  const H = 58;
  const cy = 22;
  const marks: [string, number][] = [["Minimum", s.min], ["1st percentile", s.p01], ["Q1", s.q1], ["Median", s.median], ["Q3", s.q3], ["99th percentile", s.p99], ["Maximum", s.max]];
  return (
    <div className="chart" ref={ref} onPointerLeave={hide}>
      {width > 0 && (
        <svg width={width} height={H} role="img" aria-label="Quantile summary">
          <motion.g initial={reduce ? false : { opacity: 0, scaleX: 0.6 }} animate={{ opacity: 1, scaleX: 1 }} style={{ originX: 0.5 }} transition={{ duration: 0.6, ease: [0.2, 0.8, 0.2, 1] }}>
            <line x1={x(s.p01)} x2={x(s.p99)} y1={cy} y2={cy} stroke="var(--text-tertiary)" strokeWidth={2} />
            <line x1={x(s.p01)} x2={x(s.p01)} y1={cy - 6} y2={cy + 6} stroke="var(--text-tertiary)" strokeWidth={2} />
            <line x1={x(s.p99)} x2={x(s.p99)} y1={cy - 6} y2={cy + 6} stroke="var(--text-tertiary)" strokeWidth={2} />
            <rect x={x(s.q1)} y={cy - 11} width={Math.max(2, x(s.q3) - x(s.q1))} height={22} rx={4} fill="color-mix(in srgb, var(--series-1) 25%, var(--surface-1))" stroke="var(--series-1)" strokeWidth={1.5} />
            <line x1={x(s.median)} x2={x(s.median)} y1={cy - 11} y2={cy + 11} stroke="var(--text-primary)" strokeWidth={2.5} />
            {minOut ? <path d={`M${x(s.min) + 7},${cy - 6} L${x(s.min) - 1},${cy} L${x(s.min) + 7},${cy + 6}`} fill="none" stroke="var(--status-serious)" strokeWidth={2} /> : <circle cx={x(s.min)} cy={cy} r={4} fill="var(--surface-1)" stroke="var(--text-secondary)" strokeWidth={2} />}
            {maxOut ? <path d={`M${x(s.max) - 7},${cy - 6} L${x(s.max) + 1},${cy} L${x(s.max) - 7},${cy + 6}`} fill="none" stroke="var(--status-serious)" strokeWidth={2} /> : <circle cx={x(s.max)} cy={cy} r={4} fill="var(--surface-1)" stroke="var(--text-secondary)" strokeWidth={2} />}
          </motion.g>
          <text x={x(s.min)} y={H - 4} fontSize={11} fill="var(--text-tertiary)" textAnchor="start">{minOut ? `min ${num(s.min)} ◂` : num(s.min)}</text>
          <text x={x(s.median)} y={H - 4} fontSize={11} fill="var(--text-primary)" textAnchor="middle" fontWeight={600}>{num(s.median)}</text>
          <text x={x(s.max)} y={H - 4} fontSize={11} fill="var(--text-tertiary)" textAnchor="end">{maxOut ? `▸ max ${num(s.max)}` : num(s.max)}</text>
          <rect x={0} y={0} width={width} height={H - 14} fill="transparent" tabIndex={0} aria-label="Quantiles"
            onPointerMove={(e) => show(e, <TipRows title={s.quantiles_exact ? "Quantiles (exact)" : "Quantiles (from sample)"} rows={marks.map(([k, v]) => [k, num(v)])} />)}
            onFocus={(e) => show(e, <TipRows rows={marks.map(([k, v]) => [k, num(v)])} />)} onBlur={hide} />
        </svg>
      )}
      {node}
    </div>
  );
}
