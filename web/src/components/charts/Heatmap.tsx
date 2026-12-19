import { motion, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";
import { useTooltip, useWidth } from "./Tooltip";

interface Props {
  xLabels: string[];
  yLabels: string[];
  /** value(xi, yi) */
  value: (x: number, y: number) => number | null;
  color: (v: number | null) => string;
  tip: (x: number, y: number) => ReactNode;
  label: string;
  cellH?: number;
  showYLabels?: boolean;
  yAxisTitle?: string;
  /** Upper bound on cell width, to keep matrices square-ish. */
  maxCell?: number;
  /** Lower bound on cell width; narrower screens scroll sideways instead. */
  minCell?: number;
  /** Text shown inside each cell (only drawn when cells are large enough). */
  cellText?: (x: number, y: number) => string;
  /** Ink for cell text, chosen for contrast against the cell fill. */
  cellInk?: (x: number, y: number) => string;
}

/** Matrix of cells. Labels sit on the axes; colour scale has its own key. */
export function Heatmap({ xLabels, yLabels, value, color, tip, label, cellH, showYLabels = true, yAxisTitle, maxCell, minCell = 0, cellText, cellInk }: Props) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const { show, hide, node } = useTooltip();
  const reduce = useReducedMotion();
  const left = showYLabels ? Math.min(160, 12 + Math.max(...yLabels.map((l) => l.length), 4) * 6.6) : 34;
  const maxLabel = Math.min(18, Math.max(...xLabels.map((l) => l.length), 2));
  const top = 8;
  const bottom = Math.min(120, 16 + maxLabel * 5.6);
  const w = Math.max(0, width - left - 8);
  const cw = xLabels.length ? Math.max(minCell, Math.min(maxCell ?? Infinity, w / xLabels.length)) : 0;
  const svgW = Math.max(width, left + cw * xLabels.length + 8);
  const ch = cellH ?? Math.max(4, Math.min(maxCell ?? 28, cw));
  const h = ch * yLabels.length;
  const gap = cw > 8 ? 2 : 0;
  const gapY = ch > 8 ? 2 : 0;
  const showText = cellText && cw >= 40 && ch >= 22;
  const labelEvery = Math.ceil(12 / Math.max(cw, 0.1));
  const trunc = (s: string) => (s.length > 18 ? s.slice(0, 17) + "…" : s);
  return (
    <div className="chart" ref={ref} onPointerLeave={hide}>
      {width > 0 && (
        <div className="chart-scroll">
        <svg width={svgW} height={top + h + bottom} role="img" aria-label={label}>
          <g transform={`translate(${left},${top})`}>
            {yLabels.map((yl, yi) => (
              <g key={yi}>
                {showYLabels && ch >= 9 && (
                  <text x={-8} y={yi * ch + ch / 2} dy="0.32em" textAnchor="end" fontSize={11} fill="var(--text-secondary)">{trunc(yl)}</text>
                )}
                {xLabels.map((_, xi) => {
                  const v = value(xi, yi);
                  return (
                    <motion.rect
                      key={xi}
                      x={xi * cw} y={yi * ch} width={Math.max(0.5, cw - gap)} height={Math.max(0.5, ch - gapY)} rx={cw > 10 && ch > 10 ? 3 : 0}
                      fill={color(v)}
                      initial={reduce ? false : { opacity: 0 }}
                      animate={{ opacity: 1 }}
                      transition={{ duration: 0.35, delay: reduce ? 0 : Math.min(0.8, (xi + yi) * 0.006) }}
                      onPointerMove={(e) => show(e, tip(xi, yi))}
                    />
                  );
                })}
                {showText &&
                  xLabels.map((_, xi) => (
                    <text key={`t${xi}`} x={xi * cw + (cw - gap) / 2} y={yi * ch + (ch - gapY) / 2} dy="0.32em" textAnchor="middle" fontSize={11.5} fill={cellInk ? cellInk(xi, yi) : "var(--text-primary)"} pointerEvents="none" style={{ fontVariantNumeric: "tabular-nums" }}>
                      {cellText!(xi, yi)}
                    </text>
                  ))}
              </g>
            ))}
            {yAxisTitle && !showYLabels && (
              <text transform={`translate(-14,${h / 2}) rotate(-90)`} textAnchor="middle" fontSize={11} fill="var(--text-tertiary)">{yAxisTitle}</text>
            )}
            {xLabels.map((xl, xi) =>
              xi % labelEvery === 0 ? (
                <text key={xi} transform={`translate(${xi * cw + cw / 2},${h + 8}) rotate(-50)`} textAnchor="end" fontSize={11} fill="var(--text-secondary)">{trunc(xl)}</text>
              ) : null,
            )}
          </g>
        </svg>
        </div>
      )}
      {node}
    </div>
  );
}

/** Sequential single-hue scale (0..1) using the theme's ramp steps. */
export function seqColor(f: number | null): string {
  if (f === null || f <= 0) return "var(--seq-0)";
  const steps = ["--seq-1", "--seq-2", "--seq-3", "--seq-4", "--seq-5", "--seq-6", "--seq-7"];
  const i = Math.min(steps.length - 1, Math.floor(Math.sqrt(f) * steps.length));
  return `var(${steps[i]})`;
}

/** Diverging scale for -1..1: blue arm, grey midpoint, red arm. */
export function divColor(v: number | null): string {
  if (v === null || Number.isNaN(v)) return "var(--surface-2)";
  const a = Math.min(1, Math.abs(v));
  const pole = v < 0 ? "var(--div-neg)" : "var(--div-pos)";
  return `color-mix(in oklab, ${pole} ${Math.round(a * 100)}%, var(--div-mid))`;
}
