import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { EASE_SCI, SPRING_SNAPPY } from "./MotionPrimitives";
import type { DatasetProfile } from "../types";
import { bytes, int, pct } from "../format";
import { Overview } from "./Overview";
import { ColumnsView } from "./ColumnsView";
import { FindingsView } from "./FindingsView";
import { MissingnessView } from "./MissingnessView";
import { CorrelationView } from "./CorrelationView";
import { PreviewView } from "./PreviewView";
import { SheetView } from "./SheetView";
import { StructureView } from "./StructureView";
import { GalleryView } from "./GalleryView";
import { CleanView, type CleanLog } from "./CleanView";
import { ReportView } from "./ReportView";
import { TypesView } from "./TypesView";
import { AiAssist } from "../ai/AiAssist";
import { profileSummary } from "../ai/payloads";

type Tab = "overview" | "types" | "report" | "clean" | "gallery" | "data" | "structure" | "columns" | "findings" | "missing" | "correlations" | "preview";

export type Version = { file: File; log: CleanLog | null };

export function ProfileView({ p, ms, file, onReset, versions = [], onApply, onUndo }: { p: DatasetProfile; ms: number; file: File | null; onReset: () => void; versions?: Version[]; onApply?: (f: File, log: CleanLog) => void; onUndo?: () => void }) {
  const [tab, setTab] = useState<Tab>("overview");
  const [col, setCol] = useState(0);
  const [focus, setFocus] = useState<string | null>(null);
  const missingCells = p.columns.reduce((a, c) => a + c.missing, 0);
  const cells = p.rows * p.columns.length;
  const suspicious = p.findings.filter((f) => f.status === "suspicious" || f.status === "confirmed_problem").length;
  const tabs: { key: Tab; label: string; icon: string; count?: number }[] = [
    { key: "overview", label: "Overview", icon: "bi-speedometer2" },
    { key: "report", label: "Readiness", icon: "bi-clipboard2-check" },
    { key: "gallery", label: "Gallery", icon: "bi-grid-1x2" },
    { key: "data", label: "Data", icon: "bi-table" },
    { key: "structure", label: "Structure", icon: "bi-diagram-3", count: p.discovery?.relationships.length || undefined },
    { key: "columns", label: "Columns", icon: "bi-layout-three-columns", count: p.columns.length },
    { key: "types", label: "Types", icon: "bi-type" },
    { key: "findings", label: "Findings", icon: "bi-flag", count: p.findings.length },
    ...(onApply ? [{ key: "clean" as Tab, label: "Cleaning plan", icon: "bi-magic" }] : []),
    { key: "missing", label: "Missingness", icon: "bi-grid-3x3" },
    { key: "correlations", label: "Correlations", icon: "bi-bezier2", count: p.correlations.columns.length || undefined },
    { key: "preview", label: "Raw preview", icon: "bi-file-earmark-text" },
  ];
  const tiles: [string, string, string, string][] = [
    ["Rows", int(p.rows), `read in ${int(p.run.batches)} ${p.run.batches === 1 ? "batch" : "batches"}`, "bi-list-ol"],
    ["Columns", int(p.columns.length), `${p.columns.filter((c) => c.numeric).length} numeric`, "bi-layout-three-columns"],
    ["Missing cells", pct(missingCells / Math.max(1, cells)), `${int(missingCells)} of ${int(cells)}`, "bi-question-square"],
    ["Duplicate rows", int(p.duplicates.duplicate_rows), p.duplicates.groups ? `${int(p.duplicates.groups)} repeated contents` : "exact comparison", "bi-files"],
    ["Findings", int(p.findings.length), `${suspicious} need investigation`, "bi-flag"],
    ["Analysed in", ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`, "on this device", "bi-stopwatch"],
  ];
  const download = () => {
    const blob = new Blob([JSON.stringify(p, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${p.source.name}.nduvex-profile.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const save = (b: Blob, name: string) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(b);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const openFinding = (id: string) => { setFocus(id); setTab("findings"); };
  const openColumn = (i: number) => { setCol(i); setTab("columns"); };
  const meta = [
    p.source.format === "parquet" ? "Parquet" : `Delimited, “${p.source.delimiter === "\t" ? "tab" : p.source.delimiter}”`,
    bytes(p.source.size_bytes),
    `blake3 ${p.source.fingerprint.slice(0, 12)}…`,
    `${p.run.engine} ${p.run.engine_version}`,
  ];

  return (
    <div>
      <div className="d-flex flex-wrap align-items-start gap-3 mb-4">
        <button className="btn btn-outline-secondary" onClick={onReset} aria-label="Analyse another file"><i className="bi bi-arrow-left" /></button>
        <div className="flex-grow-1 min-w-0" style={{ flexBasis: 220 }}>
          <h1 className="h3 fw-bold text-break mb-2">{p.source.name}</h1>
          <div className="d-flex flex-wrap gap-1">
            {meta.map((m) => <span key={m} className="badge bg-body-secondary text-body-secondary border fw-normal">{m}</span>)}
            <span className="badge bg-success-subtle text-success-emphasis border border-success-subtle fw-normal"><i className="bi bi-lock-fill me-1" />processed locally</span>
          </div>
        </div>
        <button className="btn btn-primary" onClick={download}><i className="bi bi-download me-2" />Export profile</button>
      </div>

      {versions.length > 1 && file && (
        <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} className="alert alert-success d-flex flex-wrap align-items-center gap-2 py-2 small">
          <i className="bi bi-check2-circle fs-5" />
          <span className="me-auto">Cleaned copy, version {versions.length} of {versions.length}. Every studio now uses it; your original file is unchanged.</span>
          <button className="btn btn-sm btn-outline-success" onClick={() => save(file, file.name)}><i className="bi bi-download me-1" />Cleaned CSV</button>
          <button className="btn btn-sm btn-outline-success" onClick={() => save(new Blob([cleaningLog(versions)], { type: "text/plain" }), `${p.source.name}.cleaning-log.txt`)}><i className="bi bi-journal-text me-1" />Cleaning log</button>
          {onUndo && <button className="btn btn-sm btn-outline-secondary" onClick={onUndo}><i className="bi bi-arrow-counterclockwise me-1" />Undo</button>}
        </motion.div>
      )}

      <div className="mb-3">
        <AiAssist studio="Clean" label="Explain this data with AI" task="explain profile" compact
          system="Explain this dataset profile to the researcher. First, in two or three sentences, what the data appears to hold. Then the data-quality problems that matter most for analysis, in order of importance, each with why it matters and a cleaning step the researcher could consider. Never advise deleting records without a stated reason, and say which steps need a check against source records."
          build={() => profileSummary(p)} />
        <div className="mt-2">
          <AiAssist studio="Clean" label="Suggest study questions and paper types with AI" task="suggest study" compact
            system="From this dataset profile, suggest three to five research questions the data could answer, ordered from most to least feasible. For each: the question in one sentence; the study design it fits (cross-sectional, cohort, case-control, diagnostic accuracy, trial or qualitative) and the reporting guideline (STROBE, STARD, CONSORT or SRQR); the outcome and main exposure columns by name; the analysis to run; and one limitation the data imposes. Then say which question would make the strongest paper and why. Use only columns that appear in the profile; if a needed variable is missing, say so."
            build={() => profileSummary(p)} />
        </div>
      </div>

      <div className="row row-cols-2 row-cols-md-3 row-cols-xl-6 g-3 mb-4">
        {tiles.map(([label, value, sub, icon], i) => (
          <motion.div key={label} className="col" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.04, duration: 0.3 }}>
            <div className="card h-100 shadow-sm">
              <div className="card-body py-3">
                <div className="d-flex justify-content-between text-body-secondary small"><span>{label}</span><i className={`bi ${icon}`} /></div>
                <div className="fs-4 fw-bold num text-break">{value}</div>
                <div className="small text-body-tertiary">{sub}</div>
              </div>
            </div>
          </motion.div>
        ))}
      </div>

      <ul className="nav nav-tabs tabs-scroll mb-4" role="tablist">
        {tabs.map((t) => {
          const active = tab === t.key;
          return (
            <li className="nav-item" key={t.key} role="presentation">
              <button type="button" role="tab" className={`nav-link position-relative${active ? " active fw-semibold" : ""}`} aria-selected={active} onClick={() => setTab(t.key)}>
                <i className={`bi ${t.icon} me-1`} />{t.label}
                {t.count !== undefined && <span className="badge rounded-pill bg-secondary-subtle text-secondary-emphasis ms-2">{t.count}</span>}
                {active && <motion.span layoutId="profile-tab-underline" className="nd-tab-underline" transition={SPRING_SNAPPY} aria-hidden="true" />}
              </button>
            </li>
          );
        })}
      </ul>

      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={tab} role="tabpanel" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.2, ease: EASE_SCI }}>
          {tab === "overview" && <Overview p={p} openFinding={openFinding} openColumn={openColumn} />}
          {tab === "data" && <SheetView p={p} file={file} />}
          {tab === "gallery" && <GalleryView p={p} openColumn={openColumn} />}
          {tab === "structure" && <StructureView p={p} openFinding={openFinding} />}
          {tab === "columns" && <ColumnsView p={p} selected={col} onSelect={setCol} openFinding={openFinding} />}
          {tab === "findings" && <FindingsView p={p} focus={focus} />}
          {tab === "types" && <TypesView key={p.source.fingerprint} p={p} file={file} onApply={onApply ? (f, log) => { onApply(f, log); setTab("overview"); } : undefined} />}
          {tab === "report" && <ReportView p={p} log={versions.length > 1 ? cleaningLog(versions) : ""} openFinding={openFinding} />}
          {tab === "clean" && onApply && <CleanView key={p.source.fingerprint} p={p} file={file} onApply={(f, log) => { onApply(f, log); setTab("overview"); }} />}
          {tab === "missing" && <MissingnessView p={p} />}
          {tab === "correlations" && <CorrelationView p={p} />}
          {tab === "preview" && <PreviewView p={p} />}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

/** A plain-text record of every cleaning step, for a methods section or an audit. */
export function cleaningLog(versions: Version[]): string {
  const out = ["NDUVEX cleaning log", ""];
  versions.forEach((v, i) => {
    if (!v.log) { out.push(`Version 1: original file ${v.file.name}`, ""); return; }
    const l = v.log;
    out.push(`Version ${i + 1}: ${v.file.name}, made ${l.at}`, `From ${l.source} (blake3 ${l.fingerprint}). Rows: ${l.rows_in} in, ${l.rows_out} out.`);
    l.steps.forEach((s, k) => {
      if (s.step.op === "code") {
        out.push(`  ${k + 1}. ${s.summary}. The result has ${s.changed} rows. Code:`);
        for (const line of s.step.code.split("\n")) out.push(`       ${line}`);
        return;
      }
      out.push(`  ${k + 1}. ${s.summary}: ${s.changed} ${s.step.op === "drop_duplicates" ? "rows removed" : "changed"}.`);
      for (const w of s.warnings) out.push(`     Note: ${w}`);
      out.push(`     Settings: ${JSON.stringify(s.step)}`);
    });
    out.push("");
  });
  return out.join("\n");
}
