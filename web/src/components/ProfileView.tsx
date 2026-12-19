import { motion } from "motion/react";
import { useState } from "react";
import type { DatasetProfile } from "../types";
import { bytes, int, pct } from "../format";
import { Overview } from "./Overview";
import { ColumnsView } from "./ColumnsView";
import { FindingsView } from "./FindingsView";
import { MissingnessView } from "./MissingnessView";
import { CorrelationView } from "./CorrelationView";
import { PreviewView } from "./PreviewView";
import { Back, Download, Lock } from "./Icons";

type Tab = "overview" | "columns" | "findings" | "missing" | "correlations" | "preview";

export function ProfileView({ p, ms, onReset }: { p: DatasetProfile; ms: number; onReset: () => void }) {
  const [tab, setTab] = useState<Tab>("overview");
  const [col, setCol] = useState(0);
  const [focus, setFocus] = useState<string | null>(null);
  const missingCells = p.columns.reduce((a, c) => a + c.missing, 0);
  const cells = p.rows * p.columns.length;
  const suspicious = p.findings.filter((f) => f.status === "suspicious" || f.status === "confirmed_problem").length;
  const tabs: { key: Tab; label: string; count?: number }[] = [
    { key: "overview", label: "Overview" },
    { key: "columns", label: "Columns", count: p.columns.length },
    { key: "findings", label: "Findings", count: p.findings.length },
    { key: "missing", label: "Missingness" },
    { key: "correlations", label: "Correlations", count: p.correlations.columns.length || undefined },
    { key: "preview", label: "Data preview" },
  ];
  const tiles: [string, string, string][] = [
    ["Rows", int(p.rows), `read in ${int(p.run.batches)} ${p.run.batches === 1 ? "batch" : "batches"}`],
    ["Columns", int(p.columns.length), `${p.columns.filter((c) => c.numeric).length} numeric`],
    ["Missing cells", pct(missingCells / Math.max(1, cells)), `${int(missingCells)} of ${int(cells)}`],
    ["Duplicate rows", int(p.duplicates.duplicate_rows), p.duplicates.groups ? `${int(p.duplicates.groups)} repeated contents` : "exact comparison"],
    ["Findings", int(p.findings.length), `${suspicious} need investigation`],
    ["Analysed in", ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`, "on this device"],
  ];
  const download = () => {
    const blob = new Blob([JSON.stringify(p, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${p.source.name}.nduvex-profile.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const openFinding = (id: string) => { setFocus(id); setTab("findings"); };
  const openColumn = (i: number) => { setCol(i); setTab("columns"); };

  return (
    <div>
      <div className="profile-head">
        <button className="icon-btn" onClick={onReset} aria-label="Analyse another file"><Back /></button>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h1>{p.source.name}</h1>
          <div className="chips">
            <span className="chip">{p.source.format === "parquet" ? "Parquet" : `Delimited text, “${p.source.delimiter === "\t" ? "tab" : p.source.delimiter}”`}</span>
            <span className="chip">{bytes(p.source.size_bytes)}</span>
            <span className="chip mono" title="BLAKE3 fingerprint of the exact file bytes">blake3 {p.source.fingerprint.slice(0, 16)}…</span>
            <span className="chip">{p.run.engine} {p.run.engine_version}</span>
            <span className="chip"><Lock size={12} /> processed locally</span>
          </div>
        </div>
        <button className="btn" onClick={download}><Download /> Export profile (JSON)</button>
      </div>

      <div className="tiles">
        {tiles.map(([label, value, sub], i) => (
          <motion.div key={label} className="card tile" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05, duration: 0.35 }}>
            <div className="label">{label}</div>
            <div className="value num">{value}</div>
            <div className="sub">{sub}</div>
          </motion.div>
        ))}
      </div>

      <div className="tabs" role="tablist">
        {tabs.map((t) => (
          <button key={t.key} role="tab" className="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)}>
            {t.label}{t.count !== undefined && <span className="count num">{t.count}</span>}
            {tab === t.key && <motion.span layoutId="tab-underline" className="tab-underline" transition={{ type: "spring", stiffness: 500, damping: 40 }} />}
          </button>
        ))}
      </div>

      <motion.div key={tab} role="tabpanel" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }}>
        {tab === "overview" && <Overview p={p} openFinding={openFinding} openColumn={openColumn} />}
        {tab === "columns" && <ColumnsView p={p} selected={col} onSelect={setCol} openFinding={openFinding} />}
        {tab === "findings" && <FindingsView p={p} focus={focus} />}
        {tab === "missing" && <MissingnessView p={p} />}
        {tab === "correlations" && <CorrelationView p={p} />}
        {tab === "preview" && <PreviewView p={p} />}
      </motion.div>
    </div>
  );
}
