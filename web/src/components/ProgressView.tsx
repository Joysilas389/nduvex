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
  const R = 52;
  const C = 2 * Math.PI * R;
  const dash = useTransform(spring, (v) => C * (1 - v));
  const barW = useTransform(spring, (v) => `${v * 100}%`);
  const idx = STAGES.findIndex((s) => s.key === p.stage);
  const secs = (performance.now() - p.startedAt) / 1000;

  return (
    <div className="progress-wrap">
      <motion.div className="progress-card" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
        <div className="progress-top">
          <div className="ring-wrap" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(target * 100)} aria-label="Analysis progress">
            <svg width={132} height={132}>
              <circle cx={66} cy={66} r={R} fill="none" stroke="var(--surface-3)" strokeWidth={8} />
              {!reduce && (
                <motion.circle cx={66} cy={66} r={R + 9} fill="none" stroke="var(--border-strong)" strokeWidth={1} strokeDasharray="2 6"
                  animate={{ rotate: 360 }} style={{ originX: "66px", originY: "66px" }} transition={{ repeat: Infinity, duration: 14, ease: "linear" }} />
              )}
              <motion.circle cx={66} cy={66} r={R} fill="none" stroke="var(--ink)" strokeWidth={8} strokeDasharray={C} style={{ strokeDashoffset: dash }} />
            </svg>
            <div className="ring-label">
              <b><motion.span>{pctText}</motion.span><small>%</small></b>
            </div>
          </div>
          <div className="progress-file">
            <span className="label-m">{STAGES[idx]?.label ?? "Working"}</span>
            <h2>{p.fileName}</h2>
            <p>{bytes(p.size)} · read and analysed on this device</p>
          </div>
        </div>
        <div className="bar"><motion.div style={{ width: barW }} /></div>
        <div className="stages">
          {STAGES.map((s, i) => (
            <span key={s.key} className={i < idx ? "done" : i === idx ? "on" : ""}>{i < idx ? "✓ " : `${i + 1} · `}{s.label}</span>
          ))}
        </div>
        <div className="progress-meta">
          <div><span className="label-m">Rows processed</span><b>{int(p.rows)}</b></div>
          <div><span className="label-m">Elapsed</span><b>{secs.toFixed(1)} s</b></div>
        </div>
      </motion.div>
    </div>
  );
}
