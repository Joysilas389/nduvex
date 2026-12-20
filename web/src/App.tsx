import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { profileFile } from "./engine/client";
import { excelToCsv, isExcel, isOldExcel } from "./engine/xlsx";
import type { DatasetProfile } from "./types";
import { Landing } from "./components/Landing";
import { LogoMark, Wordmark } from "./components/Logo";
import { ProgressView, overall, type ProgressState } from "./components/ProgressView";
import { ProfileView, type Version } from "./components/ProfileView";
import { StudioSwitch, type Studio } from "./components/StudioSwitch";
import { AnalyseStudio } from "./components/analyse/AnalyseStudio";
import { ResearchStudio } from "./components/research/ResearchStudio";
import { CodeStudio } from "./code/CodeStudio";

type View =
  | { kind: "landing" }
  | { kind: "working"; p: ProgressState }
  | { kind: "done"; profile: DatasetProfile; ms: number; file: File }
  | { kind: "error"; message: string; file: string };

function useTheme(): [string, () => void] {
  const [theme, setTheme] = useState<string>(() => localStorage.getItem("nduvex-theme") ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"));
  useEffect(() => {
    document.documentElement.dataset.bsTheme = theme;
    localStorage.setItem("nduvex-theme", theme);
  }, [theme]);
  return [theme, () => setTheme((t) => (t === "dark" ? "light" : "dark"))];
}

export default function App() {
  const [view, setView] = useState<View>({ kind: "landing" });
  const [studio, setStudio] = useState<Studio>("clean");
  // The original file, then each cleaned copy, newest last.
  const [versions, setVersions] = useState<Version[]>([]);
  const [theme, toggle] = useTheme();
  const cancel = useRef<(() => void) | null>(null);

  const run = (input: File) => {
    setVersions([]);
    cancel.current?.();
    cancel.current = null;
    if (isOldExcel(input)) {
      setView({ kind: "error", message: "Old Excel files (.xls) cannot be read here. Open the file in Excel or LibreOffice and save it as .xlsx or CSV, then try again.", file: input.name });
      return;
    }
    // Unpack an Excel workbook to CSV first; a newer file chosen meanwhile wins.
    let live = true;
    cancel.current = () => { live = false; };
    const fail = (e: unknown) => { if (live) setView({ kind: "error", message: e instanceof Error ? e.message : "This Excel file could not be read.", file: input.name }); };
    isExcel(input).then((xl) => {
      if (!live) return;
      if (!xl) { profile(input); return; }
      setView({ kind: "working", p: { stage: "loading", fraction: 0, rows: 0, fileName: input.name, size: input.size, startedAt: performance.now() } });
      excelToCsv(input).then((x) => { if (live) profile(x.file); }, fail);
    }, fail);
  };

  const profile = (file: File) => {
    const startedAt = performance.now();
    const base: ProgressState = { stage: "loading", fraction: 0, rows: 0, fileName: file.name, size: file.size, startedAt };
    setView({ kind: "working", p: base });
    cancel.current = profileFile(file, (m) => {
      if (m.type === "progress") {
        // Discovery streams the file more than once; progress never moves back.
        setView((v) => {
          const next: ProgressState = { ...base, stage: m.stage, fraction: m.total ? m.done / m.total : 0, rows: m.rows };
          if (v.kind === "working" && overall(next) < overall(v.p)) return v;
          return { kind: "working", p: next };
        });
      } else if (m.type === "done") {
        setVersions((v) => (v.length && v[v.length - 1].file === file ? v : [...v, { file, log: null }]));
        setView({ kind: "done", profile: m.profile, ms: m.ms, file });
      } else {
        setView({ kind: "error", message: m.message, file: file.name });
      }
    });
  };

  return (
    <div className="d-flex flex-column min-vh-100">
      <nav className="navbar bg-body border-bottom shadow-sm sticky-top">
        <div className="container-xl flex-nowrap">
          <button className="navbar-brand btn btn-link text-decoration-none text-body d-flex align-items-center gap-2 p-0 m-0" onClick={() => { setStudio("clean"); setView({ kind: "landing" }); }} aria-label="NDUVEX home">
            <span className="brand-mark"><LogoMark size={30} color="#fff" /></span>
            <Wordmark className="fw-bold" />
            <span className="text-body-secondary small d-none d-md-inline">Natural Data Understanding</span>
          </button>
          <div className="d-flex align-items-center gap-2">
            <span className="badge rounded-pill bg-success-subtle text-success-emphasis border border-success-subtle py-2 px-3" title="The engine runs in your browser. Files are never uploaded; NDUVEX AI sends only text you review and approve.">
              <i className="bi bi-shield-lock-fill me-1" />
              <span className="d-none d-sm-inline">Your data stays on this device</span><span className="d-sm-none">Local only</span>
            </span>
            <button className="btn btn-outline-secondary btn-sm" onClick={toggle} aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}>
              <i className={`bi ${theme === "dark" ? "bi-sun" : "bi-moon-stars"}`} />
            </button>
          </div>
        </div>
      </nav>
      <main className="container-xl py-4 flex-grow-1">
        <StudioSwitch value={studio} onChange={setStudio} />
        <AnimatePresence mode="wait">
          <motion.div key={studio === "clean" ? view.kind : (studio === "analyse" || studio === "code") && view.kind === "working" ? "working" : studio} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
            {studio === "research" ? <ResearchStudio /> : view.kind === "working" ? <ProgressView p={view.p} /> : view.kind === "error" ? (
              <div className="row justify-content-center"><div className="col-md-8 col-lg-6">
                <div className="alert alert-danger">
                  <h2 className="h5 alert-heading text-break">NDUVEX could not read {view.file}</h2>
                  <p className="mb-3">{view.message}</p>
                  <button className="btn btn-primary" onClick={() => setView({ kind: "landing" })}>Try another file</button>
                </div>
              </div></div>
            ) : studio === "analyse" ? (
              <AnalyseStudio p={view.kind === "done" ? view.profile : null} file={view.kind === "done" ? view.file : null} onFile={run} />
            ) : studio === "code" ? (
              <CodeStudio p={view.kind === "done" ? view.profile : null} file={view.kind === "done" ? view.file : null} onFile={run}
                onApply={(f, log) => { setVersions((v) => [...v, { file: f, log }]); profile(f); }} />
            ) : view.kind === "done" ? (
              <ProfileView p={view.profile} ms={view.ms} file={view.file} onReset={() => setView({ kind: "landing" })} versions={versions}
                onApply={(f, log) => { setVersions((v) => [...v, { file: f, log }]); profile(f); }}
                onUndo={versions.length > 1 ? () => { const prev = versions[versions.length - 2]; setVersions((v) => v.slice(0, -1)); profile(prev.file); } : undefined} />
            ) : (
              <Landing onFile={run} />
            )}
          </motion.div>
        </AnimatePresence>
      </main>
      <footer className="border-top bg-body-tertiary py-3">
        <div className="container-xl d-flex flex-column flex-md-row justify-content-between gap-1 small text-body-secondary">
          <span>NDUVEX · open source under Apache 2.0</span>
          <span>Understand before cleaning · investigate before correcting · prove before transforming</span>
        </div>
      </footer>
    </div>
  );
}
