import { motion, useReducedMotion, useSpring, useTransform } from "motion/react";
import { useEffect } from "react";
import { bytes, int } from "../format";

export interface ProgressState { stage: "loading" | "reading" | "profiling" | "discovering"; fraction: number; rows: number; fileName: string; size: number; startedAt: number }

const STAGES: { key: ProgressState["stage"]; label: string }[] = [
  { key: "loading", label: "Starting engine" },
  { key: "reading", label: "Reading file" },
  { key: "profiling", label: "Profiling" },
  { key: "discovering", label: "Discovering" },
];

/** Overall progress: reading 0–25%, profiling 25–65%, discovering 65–98%. */
export function overall(p: ProgressState): number {
  switch (p.stage) {
    case "loading": return 0.02;
    case "reading": return 0.02 + 0.23 * p.fraction;
    case "profiling": return 0.25 + 0.4 * p.fraction;
    default: return 0.65 + 0.33 * p.fraction;
  }
}

export function ProgressView({ p }: { p: ProgressState }) {
  const target = overall(p);
  const reduce = useReducedMotion();
  const spring = useSpring(0, { stiffness: 90, damping: 20 });
  useEffect(() => { spring.set(target); }, [target, spring]);
  const pctText = useTransform(spring, (v) => `${Math.round(v * 100)}`);
  const R = 64;
  const C = 2 * Math.PI * R;
  const dash = useTransform(spring, (v) => C * (1 - v));
  const barW = useTransform(spring, (v) => `${v * 100}%`);
  const idx = STAGES.findIndex((s) => s.key === p.stage);
  const secs = (performance.now() - p.startedAt) / 1000;

  return (
    <div className="row justify-content-center py-lg-5">
      <div className="col-md-9 col-lg-7 col-xl-6">
        <motion.div className="card shadow-sm" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
          <div className="card-body p-4 text-center">
            <div className="ring-wrap mx-auto mb-3" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(target * 100)} aria-label="Analysis progress">
              <svg width={150} height={150}>
                <circle cx={75} cy={75} r={R} fill="none" stroke="var(--bs-secondary-bg)" strokeWidth={10} />
                <motion.circle cx={75} cy={75} r={R} fill="none" stroke="var(--bs-primary)" strokeWidth={10} strokeLinecap="round" strokeDasharray={C} style={{ strokeDashoffset: dash }} />
              </svg>
              <div className="ring-label">
                <span className="fs-2 fw-bold num"><motion.span>{pctText}</motion.span>%</span>
                <small className="text-body-secondary">{STAGES[idx]?.label}</small>
              </div>
            </div>
            <h2 className="h5 text-break mb-1">{p.fileName}</h2>
            <p className="text-body-secondary small mb-3">{bytes(p.size)} · analysed on this device</p>
            <div className="progress mb-3" style={{ height: 10 }}>
              <motion.div className={`progress-bar${reduce ? "" : " progress-bar-striped progress-bar-animated"}`} style={{ width: barW }} />
            </div>
            <div className="row row-cols-2 row-cols-sm-4 g-2 small">
              {STAGES.map((s, i) => (
                <div className="col" key={s.key}>
                  <div className={`rounded border px-2 py-1 h-100 ${i < idx ? "bg-success-subtle text-success-emphasis border-success-subtle" : i === idx ? "bg-primary-subtle text-primary-emphasis border-primary-subtle fw-semibold" : "text-body-tertiary"}`}>
                    {i < idx ? <i className="bi bi-check-lg me-1" /> : i === idx ? <span className="spinner-grow spinner-grow-sm me-1" style={{ width: 8, height: 8 }} /> : null}{s.label}
                  </div>
                </div>
              ))}
            </div>
          </div>
          <div className="card-footer d-flex justify-content-around small text-body-secondary">
            <span><b className="text-body num">{int(p.rows)}</b> rows processed</span>
            <span><b className="text-body num">{secs.toFixed(1)}</b> s elapsed</span>
          </div>
        </motion.div>
      </div>
    </div>
  );
}
