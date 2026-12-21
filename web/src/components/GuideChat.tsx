import { useState } from "react";
import { BASE_RULES } from "../ai/AiAssist";
import { analyseGapsFromPapers, discoverLiveResearchGaps, type GapScanResult } from "../ai/gapAgent";
import { GUIDE_SYSTEM_PROMPT, buildBlueprintFromTopic, type FieldBlueprint } from "../ai/guideEngine";
import { AiError, PROXY, ask, loadPrefs } from "../ai/client";
import { useProject } from "../project/store";
import { generateQuestionnaire } from "../project/studyTemplates";
import type { StudioId } from "../project/types";
import { loadLibrary } from "./research/library";

type Msg = {
  id: string;
  role: "user" | "assistant";
  text: string;
  blueprint?: FieldBlueprint;
  gapScan?: GapScanResult;
};

export function GuideChat({ onClose }: { onClose: () => void }) {
  const { createProject, setQuestionnaire, navigateStudio, logAgent } = useProject();
  const [input, setInput] = useState("");
  const [gapDomain, setGapDomain] = useState("");
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState("");
  const [createdId, setCreatedId] = useState("");
  const [messages, setMessages] = useState<Msg[]>([
    {
      id: "welcome",
      role: "assistant",
      text: "Give me any research field above to **discover real research gaps** across 7 live academic databases (or your own Source Library), and I will generate custom agentic prompts tailored to what is actually missing. Or type a specific topic below and I will fill every form field for you.",
    },
  ]);

  const copyText = (val: string, key: string) => {
    navigator.clipboard?.writeText(val).catch(() => {});
    setCopied(key);
    setTimeout(() => setCopied(""), 1800);
  };

  const applyBlueprint = (bp: FieldBlueprint, kickoff = false) => {
    const p = createProject({
      name: bp.projectName,
      studyType: bp.studyType,
      description: `Guided blueprint for: ${bp.topic}`,
      researchQuestion: bp.researchQuestion,
      population: bp.population,
      exposure: bp.exposure,
      outcome: bp.outcome,
    });
    if (kickoff) {
      const q = generateQuestionnaire({
        title: bp.projectName,
        studyType: bp.studyType,
        population: bp.population,
        exposure: bp.exposure,
        outcome: bp.outcome,
        researchQuestion: bp.researchQuestion,
      });
      setQuestionnaire(q);
      try { sessionStorage.setItem("nduvex-pending-search", bp.searchQuery); } catch { /* blocked */ }
      logAgent("research", "Agentic kickoff completed", `Created “${p.name}”, generated questionnaire (${q.sections.length} sections), queued 7-DB search query.`, "done", "research");
    } else {
      logAgent("research", "Auto-filled project blueprint", `“${p.name}” (${bp.guideline})`, "done", "research");
    }
    setCreatedId(p.id);
    navigateStudio("research");
  };

  const runLiveGapScan = async () => {
    const q = gapDomain.trim() || input.trim();
    if (!q || scanning) return;
    setScanning(true);
    setMessages((prev) => [
      ...prev,
      { id: `u_${Date.now()}`, role: "user", text: `Discover real research gaps in: ${q}` },
    ]);
    try {
      const scan = await discoverLiveResearchGaps(q);
      logAgent("research", "Discovered research gaps", `Scanned ${scan.papersScanned} records across 7 live DBs for “${scan.domain}”`, "done", "research");
      setMessages((prev) => [
        ...prev,
        {
          id: `g_${Date.now()}`,
          role: "assistant",
          text: `Scanned **${scan.papersScanned} real records** across ${scan.sourceLabel} (${scan.recentCount} recent, ${scan.reviewCount} reviews, ${scan.trialCount} trials). Pick any gap-based agentic prompt below to launch a full project:`,
          gapScan: scan,
        },
      ]);
      setGapDomain("");
    } catch (e) {
      setMessages((prev) => [
        ...prev,
        { id: `e_${Date.now()}`, role: "assistant", text: e instanceof Error ? e.message : "Could not reach live databases right now. Try “Gaps from my library” or enter a topic below." },
      ]);
    } finally {
      setScanning(false);
    }
  };

  const runLibraryGapScan = () => {
    const lib = loadLibrary();
    if (!lib.length) {
      setMessages((prev) => [
        ...prev,
        { id: `e_${Date.now()}`, role: "assistant", text: "Your Source Library is empty right now. Save a few papers in **Research → Sources**, or use **Discover live gaps** above to scan 7 live databases directly." },
      ]);
      return;
    }
    const label = gapDomain.trim() || lib[0].title.split(/\s+/).slice(0, 4).join(" ");
    const scan = analyseGapsFromPapers(label, lib, "your saved Source Library");
    logAgent("research", "Discovered library gaps", `Analysed ${scan.papersScanned} saved papers`, "done", "research");
    setMessages((prev) => [
      ...prev,
      { id: `u_${Date.now()}`, role: "user", text: "Discover research gaps from my saved library" },
      {
        id: `g_${Date.now()}`,
        role: "assistant",
        text: `Analysed **${scan.papersScanned} saved papers** in your library (${scan.recentCount} recent, ${scan.reviewCount} reviews, ${scan.trialCount} trials). Choose any gap-based agentic prompt below:`,
        gapScan: scan,
      },
    ]);
  };

  const send = async (raw: string) => {
    const q = raw.trim();
    if (!q || busy) return;
    setInput("");
    const userMsg: Msg = { id: `u_${Date.now()}`, role: "user", text: q };
    setMessages((prev) => [...prev, userMsg]);

    const isHelpOnly = /where do i start|how do i|what to click|no data/i.test(q);
    if (isHelpOnly) {
      setMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: "assistant",
          text: "No data? Totally fine! Here is where to start:\n\n1. Enter a broad subject in **Discover Research Gaps** above to get dynamic prompts based on real missing evidence across 7 live databases.\n2. Click any gap prompt to auto-fill every box in the Project Blueprint with one click.\n3. Next, click Research → Sources to search all 7 databases and save real papers.\n4. Use Research → Screening (for reviews) or Research → Questionnaire (for surveys).\n5. Write inside Research → Paper, run Originality & Integrity, and export Word (.docx) or an A0 Poster.",
        },
      ]);
      return;
    }

    const bp = buildBlueprintFromTopic(q);
    const localReply: Msg = {
      id: `a_${Date.now()}`,
      role: "assistant",
      text: `Here is a plain-language plan for your **${bp.studyTypeLabel} (${bp.guideline})**. Review each field below — click **Run full agentic kickoff** to set up everything automatically.`,
      blueprint: bp,
    };
    setMessages((prev) => [...prev, localReply]);

    const prefs = loadPrefs();
    if (PROXY && prefs.consent) {
      setBusy(true);
      const streamId = `s_${Date.now()}`;
      setMessages((prev) => [...prev, { id: streamId, role: "assistant", text: "Thinking through extra tips for your topic…" }]);
      try {
        const ac = new AbortController();
        await ask({
          system: `${BASE_RULES}\n\n${GUIDE_SYSTEM_PROMPT}`,
          user: `Give 4 short, practical plain-language coaching tips for a researcher starting this study inside NDUVEX: "${q}". Include which studio tabs to click next and what real concepts/guidelines to search for in Sources. Do not fabricate citations.`,
          prefs,
          signal: ac.signal,
          onText: (t) => setMessages((prev) => prev.map((m) => (m.id === streamId ? { ...m, text: t } : m))),
        });
      } catch (e) {
        if (!(e instanceof AiError)) {
          setMessages((prev) => prev.filter((m) => m.id !== streamId));
        } else {
          setMessages((prev) => prev.map((m) => (m.id === streamId ? { ...m, text: e.message } : m)));
        }
      } finally {
        setBusy(false);
      }
    }
  };

  const jump = (s: StudioId) => {
    navigateStudio(s);
    onClose();
  };

  return (
    <div className="d-flex flex-column flex-grow-1 overflow-hidden">
      {/* Live Research-Gap Agentic Prompt Generator */}
      <div className="p-2 px-3 border-bottom bg-body-tertiary">
        <div className="small fw-semibold mb-1 d-flex align-items-center gap-1">
          <i className="bi bi-radar text-primary" />Discover live research gaps (dynamic prompts)
        </div>
        <form
          className="d-flex gap-1 mb-1"
          onSubmit={(e) => { e.preventDefault(); void runLiveGapScan(); }}
        >
          <input
            className="form-control form-control-sm"
            placeholder="Any field, e.g. diabetes in pregnancy, malaria…"
            value={gapDomain}
            onChange={(e) => setGapDomain(e.target.value)}
          />
          <button type="submit" className="btn btn-primary btn-sm flex-shrink-0" disabled={scanning || (!gapDomain.trim() && !input.trim())}>
            {scanning ? <span className="spinner-border spinner-border-sm" aria-hidden="true" /> : "Scan 7 DBs"}
          </button>
        </form>
        <div className="d-flex flex-wrap gap-1">
          <button type="button" className="btn btn-outline-primary btn-sm py-0 px-2" style={{ fontSize: "0.7rem" }} onClick={runLibraryGapScan}>
            <i className="bi bi-journal-bookmark me-1" />Gaps from my library
          </button>
          <button type="button" className="btn btn-outline-secondary btn-sm py-0 px-2" style={{ fontSize: "0.7rem" }} onClick={() => send("Where do I start if I have no data yet?")}>
            Where do I start?
          </button>
        </div>
      </div>

      <div className="flex-grow-1 overflow-auto p-3 d-flex flex-column gap-3">
        {messages.map((m) => (
          <div key={m.id} className={`d-flex flex-column ${m.role === "user" ? "align-items-end" : "align-items-start"}`}>
            <div
              className={`rounded-3 px-3 py-2 small ${m.role === "user" ? "bg-primary text-white" : "bg-body-tertiary border"}`}
              style={{ maxWidth: "96%", whiteSpace: "pre-line", lineHeight: 1.45 }}
            >
              {m.text}
            </div>

            {m.gapScan && (
              <div className="d-flex flex-column gap-2 mt-2 w-100">
                {m.gapScan.prompts.map((gp) => (
                  <div key={gp.id} className="border rounded-3 p-2 bg-body shadow-sm small">
                    <div className="d-flex flex-wrap align-items-center gap-1 mb-1">
                      <span className="badge text-bg-warning-subtle text-warning-emphasis border border-warning-subtle" style={{ fontSize: ".65rem" }}>{gp.category}</span>
                      <span className="text-body-secondary ms-auto" style={{ fontSize: ".66rem" }}>{gp.recommendedStudyType}</span>
                    </div>
                    <div className="fw-semibold mb-1" style={{ fontSize: ".78rem" }}>{gp.title}</div>
                    <div className="text-body-secondary mb-2" style={{ fontSize: ".72rem" }}>{gp.signal}</div>
                    <div className="d-flex flex-wrap gap-1">
                      <button
                        type="button"
                        className="btn btn-primary btn-sm py-0 px-2"
                        style={{ fontSize: ".72rem" }}
                        onClick={() => void send(gp.prompt)}
                      >
                        <i className="bi bi-stars me-1" />Use this agentic prompt
                      </button>
                      <button
                        type="button"
                        className="btn btn-outline-secondary btn-sm py-0 px-2"
                        style={{ fontSize: ".72rem" }}
                        onClick={() => setInput(gp.prompt)}
                      >
                        Edit first
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {m.blueprint && (
              <div className="border rounded-3 p-2 bg-body mt-2 w-100 small shadow-sm">
                <div className="fw-bold text-primary mb-2">
                  <i className="bi bi-magic me-1" />Suggested values for every field
                </div>
                <div className="d-grid gap-1 mb-2" style={{ fontSize: "0.76rem" }}>
                  <div><strong>Project name:</strong> {m.blueprint.projectName}</div>
                  <div><strong>Study type:</strong> {m.blueprint.studyTypeLabel} ({m.blueprint.guideline})</div>
                  <div><strong>Topic / field:</strong> {m.blueprint.topic}</div>
                  <div><strong>Population (P):</strong> {m.blueprint.population}</div>
                  <div><strong>Exposure / factor (E/I):</strong> {m.blueprint.exposure}</div>
                  <div><strong>Outcome (O):</strong> {m.blueprint.outcome}</div>
                  <div><strong>Research question:</strong> {m.blueprint.researchQuestion}</div>
                </div>

                <div className="d-flex flex-wrap gap-2 mb-2">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => applyBlueprint(m.blueprint!, true)}
                    title="Creates project folder, generates starter questionnaire, queues 7-database search query, and logs steps in the audit trail."
                  >
                    <i className="bi bi-rocket-takeoff me-1" />Run full agentic kickoff
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline-primary btn-sm"
                    onClick={() => applyBlueprint(m.blueprint!, false)}
                  >
                    <i className="bi bi-folder-plus me-1" />Project only
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline-secondary btn-sm"
                    onClick={() => copyText(m.blueprint!.searchQuery, `q_${m.id}`)}
                  >
                    <i className="bi bi-clipboard me-1" />{copied === `q_${m.id}` ? "Copied!" : "Copy query"}
                  </button>
                </div>
                {createdId && (
                  <div className="text-success mb-2" style={{ fontSize: "0.74rem" }}>
                    <i className="bi bi-check-circle-fill me-1" />Project folder created in Research Studio with outline ready!
                  </div>
                )}

                <div className="bg-body-tertiary rounded p-2 mb-2">
                  <div className="fw-semibold mb-1" style={{ fontSize: "0.72rem" }}>Search query for Research → Sources:</div>
                  <code className="d-block text-break" style={{ fontSize: "0.72rem" }}>{m.blueprint.searchQuery}</code>
                </div>

                <div className="fw-semibold mb-1" style={{ fontSize: "0.74rem" }}>Exact next clicks:</div>
                <ol className="ps-3 mb-2 d-grid gap-1" style={{ fontSize: "0.74rem" }}>
                  {m.blueprint.steps.map((st, idx) => (
                    <li key={idx}>
                      <strong>{st.title}</strong>{" "}
                      {st.studio ? (
                        <button type="button" className="btn btn-link btn-sm p-0 align-baseline text-decoration-none" style={{ fontSize: "0.72rem" }} onClick={() => jump(st.studio!)}>
                          [{st.where}]
                        </button>
                      ) : (
                        <span className="text-body-secondary">[{st.where}]</span>
                      )}
                      <span className="d-block text-body-secondary">{st.detail}</span>
                    </li>
                  ))}
                </ol>

                <div className="fw-semibold mb-1" style={{ fontSize: "0.74rem" }}>What citations to search &amp; verify:</div>
                <ul className="ps-3 mb-0 text-body-secondary" style={{ fontSize: "0.72rem" }}>
                  {m.blueprint.citationChecklist.map((c, idx) => <li key={idx}>{c}</li>)}
                </ul>
              </div>
            )}
          </div>
        ))}
      </div>

      <form
        onSubmit={(e) => { e.preventDefault(); void send(input); }}
        className="p-2 px-3 border-top bg-body d-flex gap-2"
      >
        <input
          className="form-control form-control-sm"
          placeholder="Type any topic or ask where to click…"
          value={input}
          onChange={(e) => setInput(e.target.value)}
        />
        <button type="submit" className="btn btn-primary btn-sm flex-shrink-0" disabled={busy || !input.trim()}>
          {busy ? "…" : "Guide me"}
        </button>
      </form>
    </div>
  );
}
