import { motion, useReducedMotion } from "motion/react";
import { useRef, useState } from "react";
import type { StudioId } from "../project/types";
import { EASE_SCI, InstrumentCard, SPRING_SNAPPY, ScientificMesh } from "./MotionPrimitives";

const SAMPLES = [
  { file: "clinical.csv", title: "Clinical visits", desc: "1,173 rows · repeated patients, units, censoring", icon: "bi-heart-pulse" },
  { file: "clinical_trial.csv", title: "Clinical trial", desc: "646 rows · 2-arm RCT, survival, duplicates, labels", icon: "bi-clipboard2-pulse" },
  { file: "epidemiology.csv", title: "Epidemiological outbreak", desc: "724 rows · exposures, incubation, lab & outcomes", icon: "bi-shield-plus" },
  { file: "clinical_ai_ml.csv", title: "Clinical AI / ML cohort", desc: "1,000 rows · train/val/test splits & predicted probs", icon: "bi-cpu" },
  { file: "genomics.csv", title: "Gene expression", desc: "121 × 300 genes · batches, duplicates, gaps", icon: "bi-diagram-3" },
];

const AREAS: {
  id: StudioId;
  name: string;
  agent: string;
  icon: string;
  color: string;
  desc: string;
  tools: string[];
}[] = [
  {
    id: "clean",
    name: "Clean",
    agent: "Data Agent",
    icon: "bi-database-check",
    color: "#0f766e",
    desc: "Understand and prepare messy spreadsheets before analysis.",
    tools: ["Anomaly discovery", "Unit & label fixes", "Readiness score"],
  },
  {
    id: "analyse",
    name: "Analyse",
    agent: "Analytic Agent",
    icon: "bi-bar-chart-line",
    color: "#1d4ed8",
    desc: "Run rigorous statistics and craft publication-ready figures.",
    tools: ["45+ statistical tests", "Chart builder", "Send to paper"],
  },
  {
    id: "code",
    name: "Code",
    agent: "Code Agent",
    icon: "bi-terminal",
    color: "#6d28d9",
    desc: "Reproducible in-browser notebooks connected to your data.",
    tools: ["Python · R · SQL", "Table outputs", "Use as working data"],
  },
  {
    id: "research",
    name: "Research",
    agent: "Research Agent",
    icon: "bi-journal-richtext",
    color: "#b45309",
    desc: "Design, write, cite, and publish from one project folder.",
    tools: ["Topic & questionnaire", "Paper writer & DOCX", "A0 QR posters"],
  },
];

export function Landing({ onFile, onNavigate }: { onFile: (f: File) => void; onNavigate?: (s: StudioId) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [loading, setLoading] = useState<string | null>(null);
  const reduce = useReducedMotion();

  const loadSample = async (name: string) => {
    setLoading(name);
    try {
      const res = await fetch(`${import.meta.env.BASE_URL}samples/${name}`);
      const blob = await res.blob();
      onFile(new window.File([blob], name, { type: "text/csv" }));
    } finally {
      setLoading(null);
    }
  };

  return (
    <div className="nd-landing position-relative">
      <ScientificMesh />

      {/* Hero + Dropzone */}
      <div className="row g-3 g-lg-4 align-items-stretch py-md-2 position-relative">
        <div className="col-12 col-lg-6 d-flex flex-column justify-content-center align-items-center align-items-lg-start text-center text-lg-start px-3 px-sm-4 px-lg-3 py-2 py-lg-0">
          <motion.span
            className="badge nd-live-pill rounded-pill px-3 py-2 mb-3 align-self-center align-self-lg-start text-wrap d-inline-flex align-items-center gap-2"
            initial={reduce ? undefined : { opacity: 0, y: -10, scale: 0.96 }}
            animate={reduce ? undefined : { opacity: 1, y: 0, scale: 1 }}
            transition={{ duration: 0.45, ease: EASE_SCI }}
          >
            <span className="nd-agent-pulse" />
            <span>Agentic Research Intelligence · Local WASM</span>
          </motion.span>

          <motion.h1
            className="nd-hero-title fw-bold mb-3"
            initial={reduce ? undefined : { opacity: 0, y: 20 }}
            animate={reduce ? undefined : { opacity: 1, y: 0 }}
            transition={{ duration: 0.55, delay: 0.06, ease: EASE_SCI }}
          >
            From raw data or a <span className="nd-accent-text">research question</span> to a publishable paper.
          </motion.h1>

          <motion.p
            className="text-body-secondary mb-4 nd-hero-lede mx-auto mx-lg-0"
            initial={reduce ? undefined : { opacity: 0, y: 16 }}
            animate={reduce ? undefined : { opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.14, ease: EASE_SCI }}
          >
            One connected workspace with four specialist agents—clean data, run statistics, write code, design questionnaires, and export papers or A0 posters.
          </motion.p>

          <motion.div
            className="d-grid gap-2 d-sm-flex flex-sm-wrap justify-content-center justify-content-lg-start w-100"
            initial={reduce ? undefined : { opacity: 0, y: 14 }}
            animate={reduce ? undefined : { opacity: 1, y: 0 }}
            transition={{ duration: 0.45, delay: 0.22, ease: EASE_SCI }}
          >
            <motion.button
              type="button"
              className="btn btn-primary btn-lg px-4 nd-btn-shimmer"
              whileHover={reduce ? undefined : { y: -2 }}
              whileTap={reduce ? undefined : { scale: 0.97 }}
              transition={SPRING_SNAPPY}
              onClick={() => input.current?.click()}
            >
              <i className="bi bi-cloud-arrow-up me-2" />Upload dataset
            </motion.button>
            {onNavigate && (
              <>
                <motion.button
                  type="button"
                  className="btn btn-outline-primary btn-lg px-4"
                  whileHover={reduce ? undefined : { y: -2 }}
                  whileTap={reduce ? undefined : { scale: 0.97 }}
                  transition={SPRING_SNAPPY}
                  onClick={() => onNavigate("research")}
                >
                  <i className="bi bi-journal-plus me-2" />Start with a topic
                </motion.button>
                <motion.button
                  type="button"
                  className="btn btn-outline-secondary btn-lg px-3"
                  whileHover={reduce ? undefined : { y: -2 }}
                  whileTap={reduce ? undefined : { scale: 0.97 }}
                  transition={SPRING_SNAPPY}
                  onClick={() => onNavigate("code")}
                >
                  <i className="bi bi-terminal me-2" />Open notebook
                </motion.button>
              </>
            )}
          </motion.div>

          {/* Compact animated telemetry strip (immediately visible on mobile & desktop) */}
          {!reduce && (
            <motion.div
              className="nd-telemetry mt-4 justify-content-center justify-content-lg-start"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 0.35, duration: 0.5 }}
              aria-hidden="true"
            >
              <div className="nd-eq">
                <i /><i /><i /><i /><i /><i /><i />
              </div>
              <span className="small text-body-secondary">4 specialist agents synced · zero server uploads</span>
            </motion.div>
          )}
        </div>

        <motion.div
          className="col-12 col-lg-6"
          initial={reduce ? undefined : { opacity: 0, y: 24, scale: 0.97 }}
          animate={reduce ? undefined : { opacity: 1, y: 0, scale: 1 }}
          transition={{ type: "spring", stiffness: 260, damping: 26, delay: 0.12 }}
        >
          <div className="card nd-card nd-drop-card h-100 overflow-hidden">
            <div className="card-body p-3">
              <motion.div
                className={`dropzone nd-drop-animated text-center p-3 p-sm-4${over ? " over" : ""}`}
                animate={reduce ? undefined : { scale: over ? 1.015 : 1 }}
                transition={SPRING_SNAPPY}
                role="button"
                tabIndex={0}
                aria-label="Choose a data file to profile"
                onClick={() => input.current?.click()}
                onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && input.current?.click()}
                onDragOver={(e) => { e.preventDefault(); setOver(true); }}
                onDragLeave={() => setOver(false)}
                onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f) onFile(f); }}
              >
                <motion.div
                  className="drop-icon mb-2"
                  animate={reduce ? undefined : { y: [0, -5, 0] }}
                  transition={{ duration: over ? 0.9 : 2.8, repeat: Infinity, ease: "easeInOut" }}
                >
                  <i className="bi bi-cloud-arrow-up" />
                </motion.div>
                <h2 className="h6 fw-semibold mb-1">Drop a dataset here</h2>
                <p className="text-body-secondary small mb-2">Stays private on your device.</p>
                <div className="d-flex flex-wrap justify-content-center gap-1">
                  {["Excel", "CSV", "TSV", "Parquet"].map((f) => (
                    <span key={f} className="badge bg-body-secondary text-body-secondary border fw-normal">{f}</span>
                  ))}
                </div>
                <input ref={input} type="file" hidden accept=".csv,.tsv,.txt,.parquet,.xlsx,.xlsm,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ""; }} />
              </motion.div>
            </div>
            <div className="card-header border-top bg-body-tertiary small fw-semibold text-body-secondary py-2">
              Or try a synthetic sample dataset
            </div>
            <div className="list-group list-group-flush">
              {SAMPLES.map((s, i) => (
                <motion.button
                  key={s.file}
                  type="button"
                  initial={reduce ? undefined : { opacity: 0, x: -8 }}
                  animate={reduce ? undefined : { opacity: 1, x: 0 }}
                  transition={{ delay: 0.16 + i * 0.045, duration: 0.3, ease: EASE_SCI }}
                  whileHover={reduce ? undefined : { x: 3 }}
                  whileTap={reduce ? undefined : { scale: 0.99 }}
                  className="list-group-item list-group-item-action d-flex align-items-center gap-3 py-2 px-3"
                  onClick={() => loadSample(s.file)}
                  disabled={loading !== null}
                >
                  <i className={`bi ${s.icon} fs-5 text-primary flex-shrink-0`} />
                  <span className="flex-grow-1 min-w-0">
                    <span className="d-block fw-semibold small">{s.title}</span>
                    <small className="text-body-secondary d-block text-truncate">{s.desc}</small>
                  </span>
                  {loading === s.file ? <span className="spinner-border spinner-border-sm text-primary" /> : <i className="bi bi-chevron-right text-body-tertiary" />}
                </motion.button>
              ))}
            </div>
          </div>
        </motion.div>
      </div>

      {/* Single unified 4-area hub with live animated data-flow divider */}
      <section className="mt-4 pt-1 position-relative" aria-label="Workspace areas">
        <div className="nd-flow-line mb-3" aria-hidden="true">
          {!reduce && <span className="nd-flow-runner" />}
        </div>

        <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
          <div className="d-flex align-items-center gap-2">
            <span className="nd-agent-pulse" />
            <h2 className="h6 fw-bold mb-0">Four connected areas</h2>
          </div>
          <span className="small text-body-secondary">Tap any area · agents pass work seamlessly</span>
        </div>

        <div className="row row-cols-1 row-cols-sm-2 row-cols-lg-4 g-3">
          {AREAS.map((area, i) => (
            <motion.div
              className="col"
              key={area.id}
              initial={reduce ? undefined : { opacity: 0, y: 20, scale: 0.96 }}
              animate={reduce ? undefined : { opacity: 1, y: 0, scale: 1 }}
              transition={{ type: "spring", stiffness: 280, damping: 24, delay: 0.16 + i * 0.07 }}
            >
              <InstrumentCard className="card nd-card nd-area-card h-100" onClick={() => onNavigate?.(area.id)}>
                <div className="card-body d-flex flex-column h-100 p-3">
                  <div className="nd-area-bar" style={{ background: area.color }} aria-hidden="true" />
                  <div className="d-flex align-items-center gap-2 mb-2 mt-1">
                    <span className="nd-pipe-ico" style={{ background: `${area.color}20`, color: area.color }}>
                      <i className={`bi ${area.icon}`} />
                    </span>
                    <div className="min-w-0">
                      <div className="fw-bold lh-sm">{area.name}</div>
                      <div className="text-body-secondary" style={{ fontSize: "0.72rem" }}>{area.agent}</div>
                    </div>
                    <i className="bi bi-arrow-right ms-auto text-body-tertiary small nd-area-arrow" />
                  </div>
                  <p className="small text-body-secondary mb-3">{area.desc}</p>
                  <div className="d-flex flex-wrap gap-1 mt-auto">
                    {area.tools.map((t) => (
                      <span key={t} className="badge rounded-pill bg-body-tertiary text-body-secondary border fw-normal" style={{ fontSize: "0.7rem" }}>
                        {t}
                      </span>
                    ))}
                  </div>
                </div>
              </InstrumentCard>
            </motion.div>
          ))}
        </div>
      </section>
    </div>
  );
}
