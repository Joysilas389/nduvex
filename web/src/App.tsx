import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { profileFile } from "./engine/client";
import type { DatasetProfile } from "./types";
import { Landing } from "./components/Landing";
import { ProgressView, type ProgressState } from "./components/ProgressView";
import { ProfileView } from "./components/ProfileView";
import { Lock, Moon, Sun } from "./components/Icons";

type View =
  | { kind: "landing" }
  | { kind: "working"; p: ProgressState }
  | { kind: "done"; profile: DatasetProfile; ms: number }
  | { kind: "error"; message: string; file: string };

function useTheme(): [string, () => void] {
  const [theme, setTheme] = useState<string>(() => localStorage.getItem("nduvex-theme") ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"));
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("nduvex-theme", theme);
  }, [theme]);
  return [theme, () => setTheme((t) => (t === "dark" ? "light" : "dark"))];
}

export default function App() {
  const [view, setView] = useState<View>({ kind: "landing" });
  const [theme, toggle] = useTheme();
  const cancel = useRef<(() => void) | null>(null);

  const run = (file: File) => {
    cancel.current?.();
    const startedAt = performance.now();
    const base: ProgressState = { stage: "loading", fraction: 0, rows: 0, fileName: file.name, size: file.size, startedAt };
    setView({ kind: "working", p: base });
    cancel.current = profileFile(file, (m) => {
      if (m.type === "progress") {
        setView({ kind: "working", p: { ...base, stage: m.stage, fraction: m.total ? m.done / m.total : 0, rows: m.rows } });
      } else if (m.type === "done") {
        setView({ kind: "done", profile: m.profile, ms: m.ms });
      } else {
        setView({ kind: "error", message: m.message, file: file.name });
      }
    });
  };

  return (
    <div className="app">
      <header className="topbar">
        <button className="brand" onClick={() => setView({ kind: "landing" })} aria-label="NDUVEX home">
          <span className="brand-mark">
            <svg width="16" height="16" viewBox="0 0 32 32" aria-hidden><path d="M8 25V7l16 18V7" stroke="currentColor" strokeWidth="3.5" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </span>
          NDUVEX <small>Discover what data conceals</small>
        </button>
        <span className="spacer" />
        <span className="privacy-pill" title="The engine runs in your browser. Files are never uploaded."><Lock size={14} /> Data never leaves this device</span>
        <button className="icon-btn" onClick={toggle} aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}>{theme === "dark" ? <Sun /> : <Moon />}</button>
      </header>
      <main>
        <AnimatePresence mode="wait">
          <motion.div key={view.kind} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
            {view.kind === "landing" && <Landing onFile={run} />}
            {view.kind === "working" && <ProgressView p={view.p} />}
            {view.kind === "done" && <ProfileView p={view.profile} ms={view.ms} onReset={() => setView({ kind: "landing" })} />}
            {view.kind === "error" && (
              <div className="card error-card">
                <h2>NDUVEX could not read {view.file}</h2>
                <p className="muted">{view.message}</p>
                <button className="btn primary" style={{ marginTop: 16 }} onClick={() => setView({ kind: "landing" })}>Try another file</button>
              </div>
            )}
          </motion.div>
        </AnimatePresence>
      </main>
      <footer>
        NDUVEX is open source (Apache 2.0). Natural Data Understanding: understand before cleaning, investigate before correcting, prove before transforming.
      </footer>
    </div>
  );
}
