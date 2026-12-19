import { motion } from "motion/react";
import { useRef, useState } from "react";
import { Upload } from "./Icons";

const SAMPLES = [
  { file: "clinical.csv", title: "Clinical visits", desc: "1,173 visits · repeated patients, units, censoring, placeholders" },
  { file: "genomics.csv", title: "Gene expression", desc: "121 samples × 300 genes · batches, duplicates, gaps" },
  { file: "orders.csv", title: "Retail orders", desc: "3,003 orders · arithmetic relations, duplicates, label variants" },
];

const rise = (d: number) => ({ initial: { opacity: 0, y: 10 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.45, delay: d, ease: [0.2, 0.7, 0.2, 1] as const } });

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
    <div className="landing">
      <section className="hero">
        <div className="hero-copy">
          <motion.p className="eyebrow" {...rise(0)}><b>Data profiler</b><span>/</span><span>runs in your browser</span></motion.p>
          <motion.h1 {...rise(0.05)}>Understand your data <mark>before</mark> you clean it.</motion.h1>
          <motion.p className="lede" {...rise(0.1)}>
            Drop in an unfamiliar dataset. NDUVEX works out what each column most likely measures, where values are missing and in what pattern,
            which records look wrong and which are only unusual, and what it cannot settle without you. Every finding carries its evidence.
          </motion.p>
          <motion.ol className="tenets" {...rise(0.15)}>
            <li><span>01</span><span>Understand before cleaning</span></li>
            <li><span>02</span><span>Investigate before correcting</span></li>
            <li><span>03</span><span>Prove before transforming</span></li>
          </motion.ol>
        </div>
        <motion.div className="intake" {...rise(0.1)}>
          <div
            className={`tray${over ? " over" : ""}`}
            role="button"
            tabIndex={0}
            aria-label="Choose a data file to profile"
            onClick={() => input.current?.click()}
            onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && input.current?.click()}
            onDragOver={(e) => { e.preventDefault(); setOver(true); }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f) onFile(f); }}
          >
            <i className="corner tl" /><i className="corner tr" /><i className="corner bl" /><i className="corner br" />
            <div className="tray-inner">
              <h2>Drop a dataset</h2>
              <p>The file is read on this device. Nothing is uploaded, and the page cannot contact other servers.</p>
              <span className="btn primary"><Upload size={16} /> Choose file</span>
              <div className="formats"><span>CSV</span><span>TSV</span><span>TXT</span><span>PARQUET</span></div>
            </div>
            <input ref={input} type="file" hidden accept=".csv,.tsv,.txt,.parquet,text/csv" onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ""; }} />
          </div>
          <div className="samples-head"><span className="label-m">Or open a sample</span><span className="label-m faint">known problems injected</span></div>
          {SAMPLES.map((s, i) => (
            <button key={s.file} className="sample" onClick={() => loadSample(s.file)} disabled={loading !== null}>
              <span className="idx">S{i + 1}</span>
              <span><b>{s.title}</b><small>{s.desc}</small></span>
              <span className="go">{loading === s.file ? "Loading…" : "Open →"}</span>
            </button>
          ))}
        </motion.div>
      </section>
      <motion.div className="spec" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.25, duration: 0.5 }}>
        <section>
          <span className="n">A · PRIVACY</span>
          <h3>Your data stays with you</h3>
          <p>The engine runs inside this tab. Files are read locally and never sent anywhere, including to us. The page's security policy blocks connections to other sites, and you can check that in your browser's network panel.</p>
        </section>
        <section>
          <span className="n">B · ENGINE</span>
          <h3>The real engine, compiled for the web</h3>
          <p>The same Rust engine as the NDUVEX command line, built to WebAssembly. One streaming pass, exact counts, and approximations labelled as such.</p>
        </section>
        <section>
          <span className="n">C · EVIDENCE</span>
          <h3>Every finding can be inspected</h3>
          <p>Each finding states its method, parameters, evidence, other explanations and what the method cannot tell. Your data is never changed.</p>
        </section>
      </motion.div>
    </div>
  );
}
