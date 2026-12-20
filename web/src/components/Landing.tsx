import { motion } from "motion/react";
import { useRef, useState } from "react";

const SAMPLES = [
  { file: "clinical.csv", title: "Clinical visits", desc: "1,173 visits · repeated patients, units, censoring, placeholders", icon: "bi-heart-pulse" },
  { file: "genomics.csv", title: "Gene expression", desc: "121 samples × 300 genes · batches, duplicates, gaps", icon: "bi-diagram-3" },
  { file: "orders.csv", title: "Retail orders", desc: "3,003 orders · arithmetic relations, duplicates, label variants", icon: "bi-cart3" },
];

const FEATURES = [
  { icon: "bi-shield-lock", title: "Your data stays with you", text: "The engine runs inside this browser tab. Files are read locally and never sent to any server, including ours. You can confirm it in your browser's network panel." },
  { icon: "bi-cpu", title: "A real engine", text: "The same Rust engine as the NDUVEX command line, compiled to WebAssembly: one streaming pass, exact counts, approximations clearly labelled." },
  { icon: "bi-search", title: "Every finding explained", text: "Each finding shows its method, parameters, evidence, other possible explanations and limits. Your data is never changed." },
];

export function Landing({ onFile }: { onFile: (f: File) => void }) {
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
      <div className="row g-4 align-items-center py-lg-4">
        <motion.div className="col-lg-6" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4 }}>
          <span className="badge bg-primary-subtle text-primary-emphasis rounded-pill px-3 py-2 mb-3"><i className="bi bi-lightning-charge-fill me-1" />Data profiling in your browser</span>
          <h1 className="display-5 fw-bold lh-sm mb-3">Understand your data <span className="text-primary">before</span> you clean it.</h1>
          <p className="lead text-body-secondary mb-4">
            NDUVEX investigates an unfamiliar dataset: how its columns relate, where values are missing and why, which records break the patterns the data itself follows, and what it cannot settle without you.
          </p>
          <ul className="list-group list-group-flush border-top border-bottom">
            {["Understand before cleaning", "Investigate before correcting", "Prove before transforming"].map((t, i) => (
              <li key={t} className="list-group-item bg-transparent d-flex align-items-center gap-3 px-0">
                <span className="badge rounded-circle text-bg-primary d-inline-grid" style={{ width: 28, height: 28, placeItems: "center" }}>{i + 1}</span>{t}
              </li>
            ))}
          </ul>
        </motion.div>
        <motion.div className="col-lg-6" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, delay: 0.1 }}>
          <div className="card shadow-sm">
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
                <h2 className="h5 fw-semibold">Drag and drop a dataset here</h2>
                <p className="text-body-secondary small mb-3">It is analysed on this device. Nothing is uploaded.</p>
                <span className="btn btn-primary btn-lg px-4"><i className="bi bi-folder2-open me-2" />Choose file</span>
                <div className="d-flex flex-wrap justify-content-center gap-1 mt-3">
                  {["Excel", "CSV", "TSV", "TXT", "Parquet"].map((f) => <span key={f} className="badge bg-body-secondary text-body-secondary border fw-normal">{f}</span>)}
                </div>
                <input ref={input} type="file" hidden accept=".csv,.tsv,.txt,.parquet,.xlsx,.xlsm,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ""; }} />
              </div>
            </div>
            <div className="card-header border-top bg-body-tertiary small fw-semibold text-body-secondary">Or try a sample dataset with known problems</div>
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
      <motion.div className="row row-cols-1 row-cols-md-3 g-3 mt-2" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.25, duration: 0.4 }}>
        {FEATURES.map((f) => (
          <div className="col" key={f.title}>
            <div className="card h-100 border-0 bg-body-tertiary">
              <div className="card-body">
                <div className="d-inline-grid rounded-3 bg-primary-subtle text-primary-emphasis mb-3" style={{ width: 44, height: 44, placeItems: "center" }}><i className={`bi ${f.icon} fs-5`} /></div>
                <h3 className="h6 fw-semibold">{f.title}</h3>
                <p className="small text-body-secondary mb-0">{f.text}</p>
              </div>
            </div>
          </div>
        ))}
      </motion.div>
    </>
  );
}
