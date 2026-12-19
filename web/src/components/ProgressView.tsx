import { motion, useReducedMotion, useSpring, useTransform } from "motion/react";
import { useEffect } from "react";
import { bytes, int } from "../format";

export interface ProgressState { stage: "loading" | "reading" | "profiling" | "analysing"; fraction: number; rows: number; fileName: string; size: number; startedAt: number }

const STAGES: { key: ProgressState["stage"]; label: string }[] = [
  { key: "loading", label: "Starting engine" },
  { key: "reading", label: "Reading file" },
  { key: "profiling", label: "Profiling" },
  { key: "analysing", label: "Investigating" },
];

/** Overall progress: reading 0–30%, profiling 30–95%, investigating 95–100%. */
export function overall(p: ProgressState): number {
  switch (p.stage) {
    case "loading": return 0.02;
    case "reading": return 0.02 + 0.28 * p.fraction;
    case "profiling": return 0.3 + 0.65 * p.fraction;
    default: return 0.97;
  }
}

export function ProgressView({ p }: { p: ProgressState }) {
  const target = overall(p);
  const reduce = useReducedMotion();
  const spring = useSpring(0, { stiffness: 90, damping: 20 });
  useEffect(() => { spring.set(target); }, [target, spring]);
  const pctText = useTransform(spring, (v) => `${Math.round(v * 100)}`);
  const R = 74;
  const C = 2 * Math.PI * R;
  const dash = useTransform(spring, (v) => C * (1 - v));
  const barW = useTransform(spring, (v) => `${v * 100}%`);
  const idx = STAGES.findIndex((s) => s.key === p.stage);
  const secs = (performance.now() - p.startedAt) / 1000;

  return (
    <div className="progress-wrap">
      <motion.div className="card progress-card" initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }}>
        <div className="ring-wrap" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(target * 100)} aria-label="Analysis progress">
          <svg width={168} height={168}>
            <circle cx={84} cy={84} r={R} fill="none" stroke="var(--surface-3)" strokeWidth={10} />
            <motion.circle cx={84} cy={84} r={R} fill="none" stroke="var(--accent)" strokeWidth={10} strokeLinecap="round" strokeDasharray={C} style={{ strokeDashoffset: dash }} />
            {!reduce && (
              <motion.circle cx={84} cy={84} r={R} fill="none" stroke="var(--accent)" strokeOpacity={0.25} strokeWidth={10} strokeDasharray={`12 ${C}`}
                animate={{ strokeDashoffset: [0, -C] }} transition={{ repeat: Infinity, duration: 2.2, ease: "linear" }} />
            )}
          </svg>
          <div className="ring-label">
            <b><motion.span>{pctText}</motion.span>%</b>
            <small>{STAGES[idx]?.label}</small>
          </div>
        </div>
        <h2 style={{ wordBreak: "break-all" }}>{p.fileName}</h2>
        <p className="muted" style={{ marginTop: 4 }}>{bytes(p.size)} · analysed on this device</p>
        <div className="bar"><motion.div style={{ width: barW }} /></div>
        <div className="stages">
          {STAGES.map((s, i) => (
            <span key={s.key} className={i < idx ? "done" : i === idx ? "on" : ""}>{i < idx ? "✓ " : ""}{s.label}</span>
          ))}
        </div>
        <div className="progress-meta">
          <span><b className="num">{int(p.rows)}</b> rows processed</span>
          <span><b className="num">{secs.toFixed(1)}</b> s</span>
        </div>
      </motion.div>
    </div>
  );
}
