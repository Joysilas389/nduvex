import { motion } from "motion/react";

export type Studio = "clean" | "analyse" | "code" | "research";

const STUDIOS: { key: Studio; label: string; note: string; icon: string }[] = [
  { key: "clean", label: "Clean", note: "Understand the data", icon: "bi-stars" },
  { key: "analyse", label: "Analyse", note: "Tests, tables, sample size", icon: "bi-graph-up-arrow" },
  { key: "code", label: "Code", note: "Python, R and SQL", icon: "bi-code-square" },
  { key: "research", label: "Research", note: "Papers and posters", icon: "bi-journal-text" },
];

/** Switch between NDUVEX studios; the active pill slides between them. */
export function StudioSwitch({ value, onChange }: { value: Studio; onChange: (s: Studio) => void }) {
  return (
    <div className="studio-switch mb-4" role="tablist" aria-label="Studio">
      {STUDIOS.map((s) => {
        const on = s.key === value;
        return (
          <button key={s.key} type="button" role="tab" aria-selected={on} className={`studio-btn${on ? " on" : ""}`} onClick={() => onChange(s.key)}>
            {on && <motion.span layoutId="studio-pill" className="studio-pill" transition={{ type: "spring", stiffness: 420, damping: 34 }} />}
            <span className="studio-label">
              <i className={`bi ${s.icon}`} />
              <span>
                <span className="d-block fw-semibold">{s.label}<span className="d-none d-md-inline"> studio</span></span>
                <small className="d-none d-sm-block">{s.note}</small>
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
