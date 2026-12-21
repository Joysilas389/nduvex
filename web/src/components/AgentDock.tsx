import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { useProject } from "../project/store";
import { getStudyType } from "../project/studyTemplates";
import type { AgentId, StudioId } from "../project/types";
import { GuideChat } from "./GuideChat";

const AGENT_META: Record<AgentId, { name: string; role: string; icon: string; color: string; studio: StudioId }> = {
  data: { name: "Data Agent", role: "Cleaning, readiness & schema", icon: "bi-database-check", color: "#0f766e", studio: "clean" },
  analytic: { name: "Analytic Agent", role: "Statistics, tables & charts", icon: "bi-bar-chart-line", color: "#1d4ed8", studio: "analyse" },
  code: { name: "Code Agent", role: "Python, R & SQL notebooks", icon: "bi-terminal", color: "#6d28d9", studio: "code" },
  research: { name: "Research Agent", role: "Outlines, questionnaires & papers", icon: "bi-journal-richtext", color: "#b45309", studio: "research" },
};

const SECTIONS = ["Abstract", "Introduction", "Literature Review", "Methods", "Results", "Discussion", "Conclusion", "Declarations"];

export function AgentDock({ open, onClose, hasData }: { open: boolean; onClose: () => void; hasData: boolean }) {
  const { active, assets, agentLog, sendAssetToPaper, deleteAsset, queueCodeCell, navigateStudio, logAgent } = useProject();
  const [tab, setTab] = useState<"chat" | "actions">("chat");
  const [command, setCommand] = useState("");
  const [targetSection, setTargetSection] = useState("Results");
  const [feedback, setFeedback] = useState("");

  const runCommand = (raw: string) => {
    const cmd = raw.trim().toLowerCase();
    if (!cmd) return;
    setCommand("");

    // Detect target section if mentioned
    const matchedSection = SECTIONS.find((s) => cmd.includes(s.toLowerCase())) ?? targetSection;

    if ((cmd.includes("chart") || cmd.includes("figure") || cmd.includes("plot") || cmd.includes("graph") || cmd.includes("table")) && (cmd.includes("paper") || cmd.includes("copy") || cmd.includes("send") || cmd.includes("insert") || cmd.includes("analysis") || cmd.includes("result"))) {
      const wantTable = cmd.includes("table");
      const pick = assets.find((a) => (wantTable ? a.kind === "table" : a.kind === "figure")) ?? assets[0];
      if (pick) {
        sendAssetToPaper(pick.id, matchedSection === "Results" && cmd.includes("analysis") ? "Results" : matchedSection);
        setFeedback(`Research Agent queued “${pick.title}” for ${matchedSection}.`);
        onClose();
      } else {
        setFeedback("No chart or table saved yet. Create one in Analyse Studio and click “Send to Paper”.");
      }
      return;
    }

    if (cmd.includes("questionnaire") || cmd.includes("survey") || cmd.includes("instrument")) {
      logAgent("research", "Opened Questionnaire Builder", active ? `Project: ${active.name}` : "Research studio", "done", "research");
      navigateStudio("research");
      setFeedback("Opened Research Studio → switch to Questionnaire tab.");
      onClose();
      return;
    }

    if (cmd.includes("poster")) {
      logAgent("research", "Opened Poster Studio", "Ready to pull content from active paper", "done", "research");
      navigateStudio("research");
      setFeedback("Opened Research Studio → switch to Poster tab.");
      onClose();
      return;
    }

    if (cmd.includes("python") || cmd.includes("sql") || cmd.includes("code") || cmd.includes("script")) {
      const lang = cmd.includes("sql") ? "sql" : cmd.includes(" r ") ? "r" : "python";
      const snippet = lang === "sql"
        ? "SELECT * FROM data LIMIT 20;"
        : lang === "r"
        ? "summary(df)"
        : "df.describe(include='all')";
      queueCodeCell(lang, snippet, "Quick inspection");
      onClose();
      return;
    }

    if (cmd.includes("clean") || cmd.includes("data") || cmd.includes("missing") || cmd.includes("readiness")) {
      logAgent("data", "Focused Data Studio", hasData ? "Inspecting working dataset" : "Waiting for dataset upload", "done", "clean");
      navigateStudio("clean");
      onClose();
      return;
    }

    if (cmd.includes("analy") || cmd.includes("test") || cmd.includes("regress") || cmd.includes("survival")) {
      logAgent("analytic", "Focused Analyse Studio", "Ready to run statistics or build charts", "done", "analyse");
      navigateStudio("analyse");
      onClose();
      return;
    }

    setFeedback("Try: “copy latest chart to Results”, “send table to Methods”, “generate questionnaire”, “open Python summary”, or “clean data”.");
  };

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            className="nd-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
          />
          <motion.aside
            className="nd-agent-dock bg-body border-start shadow-lg d-flex flex-column"
            role="dialog"
            aria-label="NDUVEX AI Guide & Specialist Agents"
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ type: "spring", stiffness: 360, damping: 34 }}
          >
            <div className="p-3 border-bottom d-flex align-items-center gap-2">
              <span className="nd-agent-pulse" />
              <div className="min-w-0">
                <div className="fw-bold small lh-sm">NDUVEX AI Guide &amp; Agents</div>
                <div className="text-body-secondary" style={{ fontSize: "0.75rem" }}>
                  {active ? `Project: ${active.name}` : "Local in-app workflow"}
                </div>
              </div>
              <button type="button" className="btn-close ms-auto" aria-label="Close agents panel" onClick={onClose} />
            </div>

            <div className="px-3 py-2 border-bottom bg-body-tertiary d-flex gap-2">
              <button type="button" className={`btn btn-sm flex-grow-1 ${tab === "chat" ? "btn-primary" : "btn-outline-secondary"}`} onClick={() => setTab("chat")}>
                <i className="bi bi-chat-dots me-1" />AI Guide Chat
              </button>
              <button type="button" className={`btn btn-sm flex-grow-1 ${tab === "actions" ? "btn-primary" : "btn-outline-secondary"}`} onClick={() => setTab("actions")}>
                <i className="bi bi-cpu me-1" />Agents ({assets.length})
              </button>
            </div>

            {tab === "chat" ? (
              <GuideChat onClose={onClose} />
            ) : (
            <>
            <div className="p-3 border-bottom bg-body-tertiary">
              <form onSubmit={(e) => { e.preventDefault(); runCommand(command); }} className="d-flex gap-2">
                <input
                  className="form-control form-control-sm"
                  placeholder="Tell an agent: “copy chart to Results”"
                  value={command}
                  onChange={(e) => setCommand(e.target.value)}
                />
                <button type="submit" className="btn btn-primary btn-sm flex-shrink-0">Run</button>
              </form>
              <div className="d-flex flex-wrap gap-1 mt-2">
                {["Copy chart to Results", "Open questionnaire", "Python summary", "Open poster"].map((q) => (
                  <button key={q} type="button" className="btn btn-outline-secondary btn-sm py-0 px-2" style={{ fontSize: "0.72rem" }} onClick={() => runCommand(q)}>
                    {q}
                  </button>
                ))}
              </div>
              {feedback && <div className="small text-primary mt-2">{feedback}</div>}
            </div>

            <div className="flex-grow-1 overflow-auto p-3 d-flex flex-column gap-4">
              {/* Four specialist agents */}
              <section>
                <div className="small fw-semibold text-uppercase text-body-secondary mb-2" style={{ fontSize: "0.7rem", letterSpacing: ".06em" }}>Connected engineers</div>
                <div className="d-grid gap-2" style={{ gridTemplateColumns: "1fr 1fr" }}>
                  {(Object.entries(AGENT_META) as [AgentId, (typeof AGENT_META)[AgentId]][]).map(([id, m]) => (
                    <button
                      key={id}
                      type="button"
                      className="btn text-start border rounded-3 p-2 bg-body nd-agent-tile"
                      onClick={() => { navigateStudio(m.studio); onClose(); }}
                    >
                      <div className="d-flex align-items-center gap-2 mb-1">
                        <span className="nd-agent-ico" style={{ background: `${m.color}1a`, color: m.color }}>
                          <i className={`bi ${m.icon}`} />
                        </span>
                        <span className="fw-semibold small">{m.name}</span>
                      </div>
                      <div className="text-body-secondary" style={{ fontSize: "0.72rem", lineHeight: 1.25 }}>{m.role}</div>
                    </button>
                  ))}
                </div>
              </section>

              {/* Saved artifacts ready to copy into Paper */}
              <section>
                <div className="d-flex align-items-center justify-content-between mb-2">
                  <span className="small fw-semibold text-uppercase text-body-secondary" style={{ fontSize: "0.7rem", letterSpacing: ".06em" }}>
                    Ready to insert ({assets.length})
                  </span>
                  <select className="form-select form-select-sm w-auto py-0" style={{ fontSize: "0.75rem" }} value={targetSection} aria-label="Target paper section" onChange={(e) => setTargetSection(e.target.value)}>
                    {SECTIONS.map((s) => <option key={s} value={s}>→ {s}</option>)}
                  </select>
                </div>
                {assets.length === 0 ? (
                  <div className="small text-body-secondary border rounded-3 p-3 text-center bg-body-tertiary">
                    Charts, tables, and summaries you send from Analyse, Code, or Clean studio appear here so agents can copy them straight into any paper section.
                  </div>
                ) : (
                  <div className="d-flex flex-column gap-2">
                    {assets.map((a) => (
                      <div key={a.id} className="border rounded-3 p-2 bg-body">
                        <div className="d-flex align-items-start gap-2">
                          <i className={`bi ${a.kind === "figure" ? "bi-image text-primary" : a.kind === "table" ? "bi-table text-success" : "bi-card-text text-warning-emphasis"} mt-1`} />
                          <div className="min-w-0 flex-grow-1">
                            <div className="fw-semibold small text-truncate">{a.title}</div>
                            <div className="text-body-secondary" style={{ fontSize: "0.72rem" }}>{a.kind} · from {a.sourceStudio}</div>
                          </div>
                          <button type="button" className="btn btn-link btn-sm text-danger p-0" aria-label={`Delete ${a.title}`} onClick={() => deleteAsset(a.id)}>
                            <i className="bi bi-x" />
                          </button>
                        </div>
                        {a.imageDataUrl && (
                          <div className="mt-2 border rounded bg-white p-1 text-center">
                            <img src={a.imageDataUrl} alt={a.title} style={{ maxWidth: "100%", maxHeight: 110, objectFit: "contain" }} />
                          </div>
                        )}
                        <div className="d-flex gap-2 mt-2">
                          <button type="button" className="btn btn-primary btn-sm flex-grow-1 py-1" style={{ fontSize: "0.75rem" }} onClick={() => { sendAssetToPaper(a.id, targetSection); onClose(); }}>
                            <i className="bi bi-arrow-right-circle me-1" />Copy to {targetSection}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Recent activity log */}
              <section>
                <div className="small fw-semibold text-uppercase text-body-secondary mb-2" style={{ fontSize: "0.7rem", letterSpacing: ".06em" }}>Agent activity</div>
                {agentLog.length === 0 ? (
                  <div className="small text-body-secondary">
                    {active ? `Active study type: ${getStudyType(active.studyType).label}. Actions across studios will log here.` : "No agent actions yet."}
                  </div>
                ) : (
                  <div className="d-flex flex-column gap-2">
                    {agentLog.slice(0, 12).map((l) => (
                      <div key={l.id} className="d-flex gap-2 small border-bottom pb-2">
                        <i className={`bi ${AGENT_META[l.agent].icon} mt-1`} style={{ color: AGENT_META[l.agent].color }} />
                        <div className="min-w-0">
                          <div className="fw-medium">{l.action}</div>
                          <div className="text-body-secondary text-truncate" style={{ fontSize: "0.72rem" }}>{l.detail}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
            </>
            )}
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}
