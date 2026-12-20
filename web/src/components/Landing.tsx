import { motion } from "motion/react";
import { useRef, useState } from "react";
import type { StudioId } from "../project/types";
import { AgentPipelineRibbon, InstrumentCard, RevealGroup, RevealItem } from "./MotionPrimitives";

const SAMPLES = [
  { file: "clinical.csv", title: "Clinical visits", desc: "1,173 visits · repeated patients, units, censoring, placeholders", icon: "bi-heart-pulse" },
  { file: "genomics.csv", title: "Gene expression", desc: "121 samples × 300 genes · batches, duplicates, gaps", icon: "bi-diagram-3" },
  { file: "orders.csv", title: "Retail orders", desc: "3,003 orders · arithmetic relations, duplicates, label variants", icon: "bi-cart3" },
];

const PIPELINE = [
  { icon: "bi-database-check", agent: "Data Agent", title: "Clean & verify", desc: "Rule-free anomaly discovery, unit harmonization, cleaning log & readiness score." },
  { icon: "bi-bar-chart-line", agent: "Analytic Agent", title: "Analyse & chart", desc: "45+ statistical tests, survival, epidemiology & publication-grade figures." },
  { icon: "bi-terminal", agent: "Code Agent", title: "Python, R & SQL", desc: "In-browser notebooks tied directly to your active dataset and outputs." },
  { icon: "bi-journal-richtext", agent: "Research Agent", title: "Design & publish", desc: "Project folders, topic ideas, questionnaires, source library, papers & A0 posters." },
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
    <>
      <div className="row g-4 align-items-stretch py-lg-4">
        <motion.div className="col-lg-6 d-flex flex-column justify-content-center" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35 }}>
          <span className="badge bg-primary-subtle text-primary-emphasis rounded-pill px-3 py-2 mb-3 align-self-start text-wrap text-start">
            <i className="bi bi-shield-lock-fill me-1" />100% browser-native · connected agents
          </span>
          <h1 className="display-5 fw-bold lh-sm mb-3">
            From raw data or a <span className="text-primary">research question</span> to a publishable paper.
          </h1>
          <p className="lead text-body-secondary mb-4">
            Four connected specialist agents—Data, Analytic, Code, and Research—inside one fast, private workspace. No spreadsheets lost, no standalone tools to juggle.
          </p>
          <div className="d-flex flex-wrap gap-2">
            <button type="button" className="btn btn-primary btn-lg px-4" onClick={() => input.current?.click()}>
              <i className="bi bi-cloud-arrow-up me-2" />Upload dataset
            </button>
            {onNavigate && (
              <button type="button" className="btn btn-outline-primary btn-lg px-4" onClick={() => onNavigate("research")}>
                <i className="bi bi-folder-plus me-2" />Start a study / paper
              </button>
            )}
          </div>
          <div className="d-flex flex-wrap gap-3 mt-4 small text-body-secondary">
            <span><i className="bi bi-check-circle-fill text-success me-1" />Project folders & outlines</span>
            <span><i className="bi bi-check-circle-fill text-success me-1" />Questionnaire generator</span>
            <span><i className="bi bi-check-circle-fill text-success me-1" />Real offline QR posters</span>
          </div>
        </motion.div>

        <motion.div className="col-lg-6" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35, delay: 0.08 }}>
          <div className="card nd-card h-100 overflow-hidden">
            <div className="card-body p-3 p-sm-4">
              <div
                className={`dropzone text-center p-4 p-sm-5${over ? " over" : ""}`}
                role="button"
                tabIndex={0}
                aria-label="Choose a data file to profile"
                onClick={() => input.current?.click()}
                onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && input.current?.click()}
                onDragOver={(e) => { e.preventDefault(); setOver(true); }}
                onDragLeave={() => setOver(false)}
                onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f) onFile(f); }}
              >
                <div className="drop-icon mb-3"><i className="bi bi-cloud-arrow-up" /></div>
                <h2 className="h5 fw-semibold">Drop your dataset to begin</h2>
                <p className="text-body-secondary small mb-3">Analysed locally via WebAssembly. Your files never leave this device.</p>
                <div className="d-flex flex-wrap justify-content-center gap-1">
                  {["Excel", "CSV", "TSV", "TXT", "Parquet"].map((f) => <span key={f} className="badge bg-body-secondary text-body-secondary border fw-normal">{f}</span>)}
                </div>
                <input ref={input} type="file" hidden accept=".csv,.tsv,.txt,.parquet,.xlsx,.xlsm,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ""; }} />
              </div>
            </div>
            <div className="card-header border-top bg-body-tertiary small fw-semibold text-body-secondary">Or try a synthetic dataset with known problems</div>
            <div className="list-group list-group-flush">
              {SAMPLES.map((s) => (
                <button key={s.file} className="list-group-item list-group-item-action d-flex align-items-center gap-3 py-3" onClick={() => loadSample(s.file)} disabled={loading !== null}>
                  <i className={`bi ${s.icon} fs-4 text-primary`} />
                  <span className="flex-grow-1 min-w-0"><span className="d-block fw-semibold">{s.title}</span><small className="text-body-secondary">{s.desc}</small></span>
                  {loading === s.file ? <span className="spinner-border spinner-border-sm text-primary" /> : <i className="bi bi-chevron-right text-body-tertiary" />}
                </button>
              ))}
            </div>
          </div>
        </motion.div>
      </div>

      <AgentPipelineRibbon onSelect={onNavigate} />

      <RevealGroup className="row row-cols-1 row-cols-sm-2 row-cols-lg-4 g-3 mt-1">
        {PIPELINE.map((item) => (
          <RevealItem className="col" key={item.agent}>
            <InstrumentCard className="card nd-card h-100" onClick={() => onNavigate?.(item.agent.startsWith("Data") ? "clean" : item.agent.startsWith("Analytic") ? "analyse" : item.agent.startsWith("Code") ? "code" : "research")}>
              <div className="card-body">
                <div className="d-flex align-items-center gap-2 mb-2">
                  <div className="d-inline-grid rounded-3 bg-primary-subtle text-primary-emphasis" style={{ width: 38, height: 38, placeItems: "center" }}>
                    <i className={`bi ${item.icon} fs-5`} />
                  </div>
                  <span className="small fw-semibold text-primary">{item.agent}</span>
                </div>
                <h3 className="h6 fw-bold mb-1">{item.title}</h3>
                <p className="small text-body-secondary mb-0">{item.desc}</p>
              </div>
            </InstrumentCard>
          </RevealItem>
        ))}
      </RevealGroup>
    </>
  );
}
