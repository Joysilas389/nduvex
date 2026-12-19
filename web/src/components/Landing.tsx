import { motion } from "motion/react";
import { useRef, useState } from "react";
import { Cpu, Eye, File, Lock, Shield, Upload } from "./Icons";

const SAMPLES = [
  { file: "clinical.csv", title: "Clinical visits", desc: "1,173 visits · repeated patients, units, censoring, placeholders" },
  { file: "genomics.csv", title: "Gene expression", desc: "121 samples × 300 genes · batches, duplicates, gaps" },
  { file: "orders.csv", title: "Retail orders", desc: "3,003 orders · arithmetic relations, duplicates, label variants" },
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
      <section className="hero">
        <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }}>
          <h1>Understand your data <em>before</em> you clean it.</h1>
          <p className="lede">
            NDUVEX investigates an unfamiliar dataset: what each variable most likely represents, where values are missing and why that might be,
            which observations look wrong and which are just unusual, and what it cannot yet establish. Every finding shows its evidence.
          </p>
          <div className="principles">
            <span>Understand before cleaning</span>
            <span>Investigate before correcting</span>
            <span>Prove before transforming</span>
          </div>
        </motion.div>
        <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, delay: 0.1 }}>
          <div
            className={`drop${over ? " over" : ""}`}
            role="button"
            tabIndex={0}
            aria-label="Choose a data file to profile"
            onClick={() => input.current?.click()}
            onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && input.current?.click()}
            onDragOver={(e) => { e.preventDefault(); setOver(true); }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f) onFile(f); }}
          >
            <div className="drop-icon"><Upload size={26} /></div>
            <h2>Drop a dataset here, or choose a file</h2>
            <p>It is analysed on this device. Nothing is uploaded.</p>
            <div className="formats"><span>.csv</span><span>.tsv</span><span>.txt</span><span>.parquet</span></div>
            <input ref={input} type="file" hidden accept=".csv,.tsv,.txt,.parquet,text/csv" onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ""; }} />
          </div>
          <div className="samples">
            <span className="faint" style={{ fontSize: 12.5 }}>Or explore a sample dataset with known, injected problems:</span>
            {SAMPLES.map((s) => (
              <button key={s.file} className="sample" onClick={() => loadSample(s.file)} disabled={loading !== null}>
                <File size={18} />
                <span><b>{s.title}</b><small>{s.desc}</small></span>
                <span className="tag">{loading === s.file ? "Loading…" : s.file}</span>
              </button>
            ))}
          </div>
        </motion.div>
      </section>
      <motion.section className="trust" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.25, duration: 0.5 }}>
        <div className="card">
          <h3><Lock size={16} /> Your data stays with you</h3>
          <p>The analysis engine runs inside your browser. Files are read locally and never sent to any server, including ours. The page's security policy blocks connections to any other site.</p>
        </div>
        <div className="card">
          <h3><Cpu size={16} /> A real engine, not a demo</h3>
          <p>The same Rust engine as the NDUVEX command line, compiled to WebAssembly: one streaming pass, exact counts, and clearly marked approximations.</p>
        </div>
        <div className="card">
          <h3><Eye size={16} /> Every finding is inspectable</h3>
          <p>Each finding states the method, its parameters, the evidence, other possible explanations and what the method cannot tell. Nothing is changed.</p>
        </div>
      </motion.section>
      <p className="note" style={{ marginTop: 18, display: "flex", gap: 6, alignItems: "center" }}><Shield size={14} /> Open source under Apache 2.0. You can verify the no-upload claim in your browser's network panel.</p>
    </>
  );
}
