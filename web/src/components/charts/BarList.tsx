import { motion, useReducedMotion } from "motion/react";
import { int, pct } from "../../format";

/** Horizontal bars for the most frequent values; one series, one hue. */
export function BarList({ items, total, color = "var(--series-2)", label }: { items: [string, number][]; total: number; color?: string; label: string }) {
  const reduce = useReducedMotion();
  const max = Math.max(...items.map((i) => i[1]), 1);
  return (
    <div role="table" aria-label={label} style={{ display: "grid", gap: 6 }}>
      {items.map(([k, v], i) => (
        <div role="row" key={k + i} style={{ display: "grid", gridTemplateColumns: "minmax(90px, 34%) 1fr 92px", gap: 10, alignItems: "center", fontSize: 13 }}>
          <span role="cell" title={k} style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontFamily: "var(--mono)", fontSize: 12.5 }}>{k === "" ? "(empty)" : k}</span>
          <span role="cell" style={{ height: 14, background: "var(--surface-2)", borderRadius: 4, overflow: "hidden" }}>
            <motion.span
              style={{ display: "block", height: "100%", background: color, borderRadius: 4, originX: 0 }}
              initial={reduce ? false : { scaleX: 0 }}
              animate={{ scaleX: v / max }}
              transition={{ duration: 0.6, delay: reduce ? 0 : i * 0.04, ease: [0.2, 0.8, 0.2, 1] }}
            />
          </span>
          <span role="cell" className="num" style={{ textAlign: "right", color: "var(--text-secondary)", fontSize: 12.5 }}>
            {int(v)} <span className="faint">· {pct(v / Math.max(total, 1))}</span>
          </span>
        </div>
      ))}
    </div>
  );
}
