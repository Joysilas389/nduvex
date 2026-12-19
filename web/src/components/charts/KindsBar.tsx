import { motion, useReducedMotion } from "motion/react";
import { FAMILIES, type Family } from "../../format";
import { TipRows, useTooltip } from "./Tooltip";

const COLOR: Record<Family, string> = {
  identifier: "var(--series-1)",
  categorical: "var(--series-2)",
  numeric: "var(--series-3)",
  temporal: "var(--series-4)",
  text: "var(--series-5)",
};
export const familyColor = (f: Family) => COLOR[f];

/** 100% stacked bar of variable families; the legend carries names and counts. */
export function KindsBar({ counts }: { counts: Record<Family, number> }) {
  const reduce = useReducedMotion();
  const { show, hide, node } = useTooltip();
  const total = Object.values(counts).reduce((a, b) => a + b, 0) || 1;
  const parts = FAMILIES.filter((f) => counts[f.key] > 0);
  return (
    <div>
      <div className="chart" onPointerLeave={hide} style={{ display: "flex", gap: 2, height: 34, borderRadius: 8, overflow: "hidden" }}>
        {parts.map((f, i) => {
          const share = counts[f.key] / total;
          const delay = reduce ? 0 : 0.1 + i * 0.08;
          return (
            <motion.div
              key={f.key}
              tabIndex={0}
              aria-label={`${f.label}: ${counts[f.key]} columns`}
              style={{ background: COLOR[f.key], height: "100%", minWidth: 4 }}
              initial={reduce ? false : { flexGrow: 0.0001, opacity: 0 }}
              animate={{ flexGrow: share, opacity: 1 }}
              transition={{ duration: 0.7, delay, ease: [0.2, 0.8, 0.2, 1] }}
              onPointerMove={(e) => show(e, <TipRows title={f.label} rows={[["Columns", counts[f.key]], ["Share", `${Math.round(share * 100)}%`]]} />)}
              onFocus={(e) => show(e, <TipRows title={f.label} rows={[["Columns", counts[f.key]]]} />)}
              onBlur={hide}
            />
          );
        })}
        {node}
      </div>
      <div className="legend" style={{ marginTop: 10 }}>
        {parts.map((f) => (
          <span key={f.key} className="legend-item"><i className="swatch" style={{ background: COLOR[f.key] }} />{f.label} <b className="num" style={{ color: "var(--text-primary)" }}>{counts[f.key]}</b></span>
        ))}
      </div>
    </div>
  );
}
