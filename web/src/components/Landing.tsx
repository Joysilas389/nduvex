import { motion } from "motion/react";
import { useRef, useState } from "react";
import type { StudioId } from "../project/types";
import { EASE_SCI, InstrumentCard, RevealGroup, RevealItem } from "./MotionPrimitives";

const SAMPLES = [
  { file: "clinical.csv", title: "Clinical visits", desc: "1,173 rows · repeated patients, units, censoring", icon: "bi-heart-pulse" },
  { file: "genomics.csv", title: "Gene expression", desc: "121 × 300 genes · batches, duplicates, gaps", icon: "bi-diagram-3" },
  { file: "orders.csv", title: "Retail orders", desc: "3,003 rows · formulas, duplicates, labels", icon: "bi-cart3" },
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
    <div className="nd-landing">
      {/* Hero + Dropzone */}
      <div className="row g-3 g-lg-4 align-items-stretch py-md-2">
        <motion.div
          className="col-12 col-lg-6 d-flex flex-column justify-content-center"
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, ease: EASE_SCI }}
        >
          <span className="badge bg-primary-subtle text-primary-emphasis rounded-pill px-3 py-2 mb-3 align-self-start text-wrap text-start">
            <i className="bi bi-shield-lock-fill me-1" />Private · runs in your browser
          </span>
          <h1 className="nd-hero-title fw-bold mb-3">
            From raw data or a <span className="text-primary">research question</span> to a publishable paper.
          </h1>
          <p className="text-body-secondary mb-4 nd-hero-lede">
            One connected workspace with four specialist agents—clean data, run statistics, write code, design questionnaires, and export papers or A0 posters.
          </p>
          <div className="d-grid gap-2 d-sm-flex flex-sm-wrap">
            <button type="button" className="btn btn-primary btn-lg px-4" onClick={() => input.current?.click()}>
              <i className="bi bi-cloud-arrow-up me-2" />Upload dataset
            </button>
            {onNavigate && (
              <button type="button" className="btn btn-outline-primary btn-lg px-4" onClick={() => onNavigate("research")}>
                <i className="bi bi-folder-plus me-2" />Start a study
              </button>
            )}
          </div>
        </motion.div>

        <motion.div
          className="col-12 col-lg-6"
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, delay: 0.06, ease: EASE_SCI }}
        >
          <div className="card nd-card h-100 overflow-hidden">
            <div className="card-body p-3">
              <div
                className={`dropzone text-center p-3 p-sm-4${over ? " over" : ""}`}
                role="button"
                tabIndex={0}
                aria-label="Choose a data file to profile"
                onClick={() => input.current?.click()}
                onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && input.current?.click()}
                onDragOver={(e) => { e.preventDefault(); setOver(true); }}
                onDragLeave={() => setOver(false)}
                onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f) onFile(f); }}
              >
                <div className="drop-icon mb-2"><i className="bi bi-cloud-arrow-up" /></div>
                <h2 className="h6 fw-semibold mb-1">Drop a dataset here</h2>
                <p className="text-body-secondary small mb-2">Files stay on this device. Nothing is uploaded.</p>
                <div className="d-flex flex-wrap justify-content-center gap-1">
                  {["Excel", "CSV", "TSV", "Parquet"].map((f) => (
                    <span key={f} className="badge bg-body-secondary text-body-secondary border fw-normal">{f}</span>
                  ))}
                </div>
                <input ref={input} type="file" hidden accept=".csv,.tsv,.txt,.parquet,.xlsx,.xlsm,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ""; }} />
              </div>
            </div>
            <div className="card-header border-top bg-body-tertiary small fw-semibold text-body-secondary py-2">
              Or try a synthetic sample dataset
            </div>
            <div className="list-group list-group-flush">
              {SAMPLES.map((s) => (
                <button key={s.file} className="list-group-item list-group-item-action d-flex align-items-center gap-3 py-2 px-3" onClick={() => loadSample(s.file)} disabled={loading !== null}>
                  <i className={`bi ${s.icon} fs-5 text-primary flex-shrink-0`} />
                  <span className="flex-grow-1 min-w-0">
                    <span className="d-block fw-semibold small">{s.title}</span>
                    <small className="text-body-secondary d-block text-truncate">{s.desc}</small>
                  </span>
                  {loading === s.file ? <span className="spinner-border spinner-border-sm text-primary" /> : <i className="bi bi-chevron-right text-body-tertiary" />}
                </button>
              ))}
            </div>
          </div>
        </motion.div>
      </div>

      {/* Single unified 4-area hub (zero duplication!) */}
      <section className="mt-4 pt-1" aria-label="Workspace areas">
        <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-2">
          <div className="d-flex align-items-center gap-2">
            <span className="nd-agent-pulse" />
            <h2 className="h6 fw-bold mb-0">Four connected areas</h2>
          </div>
          <span className="small text-body-secondary">Tap any area to open · agents pass work between them</span>
        </div>

        <RevealGroup className="row row-cols-1 row-cols-sm-2 row-cols-lg-4 g-3">
          {AREAS.map((area) => (
            <RevealItem className="col" key={area.id}>
              <InstrumentCard className="card nd-card h-100" onClick={() => onNavigate?.(area.id)}>
                <div className="card-body d-flex flex-column h-100 p-3">
                  <div className="d-flex align-items-center gap-2 mb-2">
                    <span className="nd-pipe-ico" style={{ background: `${area.color}18`, color: area.color }}>
                      <i className={`bi ${area.icon}`} />
                    </span>
                    <div className="min-w-0">
                      <div className="fw-bold lh-sm">{area.name}</div>
                      <div className="text-body-secondary" style={{ fontSize: "0.72rem" }}>{area.agent}</div>
                    </div>
                    <i className="bi bi-arrow-right ms-auto text-body-tertiary small" />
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
            </RevealItem>
          ))}
        </RevealGroup>
      </section>
    </div>
  );
}
