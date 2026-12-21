import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { AgentDock } from "./components/AgentDock";
import { Landing } from "./components/Landing";
import { LogoMark, Wordmark } from "./components/Logo";
import { ScrollProgressBar } from "./components/MotionPrimitives";
import { ProfileView, type Version } from "./components/ProfileView";
import { ProgressView, overall, type ProgressState } from "./components/ProgressView";
import { StudioSwitch, type Studio } from "./components/StudioSwitch";
import { profileFile } from "./engine/client";
import { excelToCsv, isExcel, isOldExcel } from "./engine/xlsx";
import { ProjectProvider, useProject } from "./project/store";
import type { DatasetProfile } from "./types";

// Lazy-load heavy studios so the landing and Clean studio stay fast on mobile networks.
const AnalyseStudio = lazy(() => import("./components/analyse/AnalyseStudio").then((m) => ({ default: m.AnalyseStudio })));
const ResearchStudio = lazy(() => import("./components/research/ResearchStudio").then((m) => ({ default: m.ResearchStudio })));
const CodeStudio = lazy(() => import("./code/CodeStudio").then((m) => ({ default: m.CodeStudio })));

type CachedVersion = Version & { profile?: DatasetProfile; ms?: number };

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

function StudioFallback({ name }: { name: string }) {
  return (
    <div className="card nd-card p-5 text-center text-body-secondary">
      <span className="spinner-border spinner-border-sm text-primary mx-auto mb-2" aria-hidden="true" />
      <div className="small">Loading {name}…</div>
    </div>
  );
}

function AppShell({ studio, setStudio }: { studio: Studio; setStudio: (s: Studio) => void }) {
  const { assets, active } = useProject();
  const [view, setView] = useState<View>({ kind: "landing" });
  const [versions, setVersions] = useState<CachedVersion[]>([]);
  const [agentsOpen, setAgentsOpen] = useState(false);
  const [sheetInfo, setSheetInfo] = useState<{ loaded: string; all: string[]; fileName: string; rawFile: File } | null>(null);
  const [theme, toggle] = useTheme();
  const cancel = useRef<(() => void) | null>(null);

  const goHome = () => {
    cancel.current?.();
    cancel.current = null;
    setSheetInfo(null);
    setStudio("clean");
    setView({ kind: "landing" });
  };

  const switchSheet = (sheetName: string) => {
    if (!sheetInfo || sheetName === sheetInfo.loaded) return;
    cancel.current?.();
    let live = true;
    cancel.current = () => { live = false; };
    setView({ kind: "working", p: { stage: "loading", fraction: 0, rows: 0, fileName: `${sheetInfo.fileName} (${sheetName})`, size: sheetInfo.rawFile.size, startedAt: performance.now() } });
    excelToCsv(sheetInfo.rawFile, sheetName).then(
      (x) => {
        if (!live) return;
        setSheetInfo({ loaded: x.sheet, all: x.sheetNames, fileName: sheetInfo.fileName, rawFile: sheetInfo.rawFile });
        profile(x.file);
      },
      (e: unknown) => {
        if (live) setView({ kind: "error", message: e instanceof Error ? e.message : "Could not load that sheet.", file: sheetInfo.fileName });
      },
    );
  };

  const run = (input: File) => {
    setVersions([]);
    setSheetInfo(null);
    cancel.current?.();
    cancel.current = null;
    if (isOldExcel(input)) {
      setView({ kind: "error", message: "Old Excel files (.xls) cannot be read here. Open the file in Excel or LibreOffice and save it as .xlsx or CSV, then try again.", file: input.name });
      return;
    }
    let live = true;
    cancel.current = () => { live = false; };
    const fail = (e: unknown) => { if (live) setView({ kind: "error", message: e instanceof Error ? e.message : "This Excel file could not be read.", file: input.name }); };
    isExcel(input).then((xl) => {
      if (!live) return;
      if (!xl) { profile(input); return; }
      setView({ kind: "working", p: { stage: "loading", fraction: 0, rows: 0, fileName: input.name, size: input.size, startedAt: performance.now() } });
      excelToCsv(input).then((x) => {
        if (!live) return;
        if (x.sheets > 1) setSheetInfo({ loaded: x.sheet, all: x.sheetNames, fileName: input.name, rawFile: input });
        profile(x.file);
      }, fail);
    }, fail);
  };

  const profile = (file: File, pendingLog: Version["log"] = null) => {
    const startedAt = performance.now();
    const base: ProgressState = { stage: "loading", fraction: 0, rows: 0, fileName: file.name, size: file.size, startedAt };
    setView({ kind: "working", p: base });
    cancel.current = profileFile(file, (m) => {
      if (m.type === "progress") {
        setView((v) => {
          const next: ProgressState = { ...base, stage: m.stage, fraction: m.total ? m.done / m.total : 0, rows: m.rows };
          if (v.kind === "working" && overall(next) < overall(v.p)) return v;
          return { kind: "working", p: next };
        });
      } else if (m.type === "done") {
        setVersions((v) => (v.length && v[v.length - 1].file === file ? v : [...v, { file, log: pendingLog, profile: m.profile, ms: m.ms }]));
        setView({ kind: "done", profile: m.profile, ms: m.ms, file });
      } else {
        setView({ kind: "error", message: m.message, file: file.name });
      }
    });
  };

  const undo = versions.length > 1 ? () => {
    const prev = versions[versions.length - 2];
    setVersions((v) => v.slice(0, -1));
    if (prev.profile && prev.ms !== undefined) {
      setView({ kind: "done", profile: prev.profile, ms: prev.ms, file: prev.file });
    } else {
      profile(prev.file, prev.log);
    }
  } : undefined;

  return (
    <div className="d-flex flex-column min-vh-100">
      <nav className="navbar bg-body border-bottom sticky-top nd-navbar">
        <div className="container-xl flex-nowrap gap-2">
          <button className="navbar-brand btn btn-link text-decoration-none text-body d-flex align-items-center gap-2 p-0 m-0" onClick={goHome} aria-label="NDUVEX home">
            <span className="brand-mark"><LogoMark size={28} color="#fff" /></span>
            <Wordmark className="fw-bold" />
            <span className="text-body-secondary small d-none d-lg-inline">Research Intelligence</span>
          </button>

          <div className="d-flex align-items-center gap-2 ms-auto">
            {active && (
              <button type="button" className="btn btn-light border btn-sm d-none d-md-inline-flex align-items-center gap-1 text-truncate" style={{ maxWidth: 210 }} onClick={() => setStudio("research")} title="Open active project folder">
                <i className="bi bi-folder2 text-primary" />
                <span className="text-truncate">{active.name}</span>
              </button>
            )}
            <motion.button
              type="button"
              className="btn btn-primary btn-sm d-inline-flex align-items-center gap-1"
              onClick={() => setAgentsOpen(true)}
              whileTap={{ scale: 0.96 }}
            >
              <i className="bi bi-cpu" />
              <span>Agents</span>
              {assets.length > 0 && (
                <motion.span key={assets.length} initial={{ scale: 0.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="badge text-bg-light text-primary ms-1">
                  {assets.length}
                </motion.span>
              )}
            </motion.button>
            <button className="btn btn-outline-secondary btn-sm" onClick={toggle} aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}>
              <i className={`bi ${theme === "dark" ? "bi-sun" : "bi-moon-stars"}`} />
            </button>
          </div>
        </div>
        <ScrollProgressBar />
      </nav>

      <main className="container-xl py-3 py-md-4 flex-grow-1">
        <div className="d-flex flex-column flex-lg-row align-items-stretch align-items-lg-center justify-content-between gap-2 mb-3">
          <StudioSwitch value={studio} onChange={setStudio} />
          <span className="badge rounded-pill bg-success-subtle text-success-emphasis border border-success-subtle py-2 px-3 d-none d-lg-inline-flex align-items-center align-self-center" title="The engine runs in your browser. Files stay on your device.">
            <i className="bi bi-shield-lock-fill me-1" />Local & private
          </span>
        </div>

        {sheetInfo && studio !== "research" && view.kind === "done" && (
          <div className="alert alert-info alert-dismissible d-flex flex-wrap align-items-center gap-2 py-2 px-3 small mb-3" role="status">
            <i className="bi bi-file-earmark-spreadsheet-fill" />
            <span>
              <strong>{sheetInfo.fileName}</strong> has <strong>{sheetInfo.all.length} sheets</strong>. Active:
            </span>
            <select
              className="form-select form-select-sm w-auto py-0"
              aria-label="Switch Excel sheet"
              value={sheetInfo.loaded}
              onChange={(e) => switchSheet(e.target.value)}
            >
              {sheetInfo.all.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
            <button type="button" className="btn-close py-2" aria-label="Dismiss sheet notice" onClick={() => setSheetInfo(null)} />
          </div>
        )}

        <AnimatePresence mode="wait">
          <motion.div key={studio === "clean" ? view.kind : (studio === "analyse" || studio === "code") && view.kind === "working" ? "working" : studio} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }}>
            {studio === "research" ? (
              <Suspense fallback={<StudioFallback name="Research studio" />}><ResearchStudio profile={view.kind === "done" ? view.profile : null} /></Suspense>
            ) : view.kind === "working" ? (
              <ProgressView p={view.p} />
            ) : view.kind === "error" ? (
              <div className="row justify-content-center"><div className="col-md-8 col-lg-6">
                <div className="alert alert-danger">
                  <h2 className="h5 alert-heading text-break">NDUVEX could not read {view.file}</h2>
                  <p className="mb-3">{view.message}</p>
                  <button className="btn btn-primary" onClick={() => setView({ kind: "landing" })}>Try another file</button>
                </div>
              </div></div>
            ) : studio === "analyse" ? (
              <Suspense fallback={<StudioFallback name="Analyse studio" />}>
                <AnalyseStudio p={view.kind === "done" ? view.profile : null} file={view.kind === "done" ? view.file : null} onFile={run} />
              </Suspense>
            ) : studio === "code" ? (
              <Suspense fallback={<StudioFallback name="Code studio" />}>
                <CodeStudio p={view.kind === "done" ? view.profile : null} file={view.kind === "done" ? view.file : null} onFile={run}
                  onApply={(f, log) => profile(f, log)} />
              </Suspense>
            ) : view.kind === "done" ? (
              <ProfileView p={view.profile} ms={view.ms} file={view.file} onReset={goHome} versions={versions}
                onApply={(f, log) => profile(f, log)}
                onUndo={undo} />
            ) : (
              <Landing onFile={run} onNavigate={setStudio} />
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

      <AgentDock open={agentsOpen} onClose={() => setAgentsOpen(false)} hasData={view.kind === "done"} />
    </div>
  );
}

export default function App() {
  const [studio, setStudio] = useState<Studio>("clean");
  return (
    <MotionConfig reducedMotion="user">
      <ProjectProvider onNavigateStudio={setStudio}>
        <AppShell studio={studio} setStudio={setStudio} />
      </ProjectProvider>
    </MotionConfig>
  );
}
