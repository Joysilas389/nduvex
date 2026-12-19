import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { profileFile } from "./engine/client";
import type { DatasetProfile } from "./types";
import { Landing } from "./components/Landing";
import { ProgressView, type ProgressState } from "./components/ProgressView";
import { ProfileView } from "./components/ProfileView";
import { Moon, Sun } from "./components/Icons";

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
        <button className="wordmark" onClick={() => setView({ kind: "landing" })} aria-label="NDUVEX home">
          <span className="glyph" aria-hidden><i /><i className="o" /><i /><i /><i className="h" /><i /><i /><i className="o" /><i /></span>
          NDUVEX <small>Natural Data Understanding</small>
        </button>
        <span className="spacer" />
        <span className="local-flag" title="The engine runs in your browser. Files are never uploaded."><span className="led" aria-hidden />Local<span className="txt-long">&nbsp;only · nothing uploaded</span></span>
        <button className="icon-btn" onClick={toggle} aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}>{theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}</button>
      </header>
      <main>
        <AnimatePresence mode="wait">
          <motion.div key={view.kind} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
            {view.kind === "landing" && <Landing onFile={run} />}
            {view.kind === "working" && <ProgressView p={view.p} />}
            {view.kind === "done" && <ProfileView p={view.profile} ms={view.ms} onReset={() => setView({ kind: "landing" })} />}
            {view.kind === "error" && (
              <div className="error-card">
                <h2>NDUVEX could not read {view.file}</h2>
                <p className="muted">{view.message}</p>
                <button className="btn primary" style={{ marginTop: 16 }} onClick={() => setView({ kind: "landing" })}>Try another file</button>
              </div>
            )}
          </motion.div>
        </AnimatePresence>
      </main>
      <footer>
        <span>NDUVEX · open source, Apache 2.0</span>
        <span>Understand before cleaning · investigate before correcting · prove before transforming</span>
      </footer>
    </div>
  );
}
