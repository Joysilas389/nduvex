import { useState } from "react";
import { BASE_RULES } from "../ai/AiAssist";
import { GUIDE_SYSTEM_PROMPT, buildBlueprintFromTopic, type FieldBlueprint } from "../ai/guideEngine";
import { AiError, PROXY, ask, loadPrefs } from "../ai/client";
import { useProject } from "../project/store";
import { generateQuestionnaire } from "../project/studyTemplates";
import type { StudioId } from "../project/types";

type Msg = {
  id: string;
  role: "user" | "assistant";
  text: string;
  blueprint?: FieldBlueprint;
};

const QUICK_PROMPTS = [
  "Systematic review of prediction of IUFD in chronic and GDM patients",
  "Cross-sectional study of hypertension in adults",
  "Cohort study of malaria prevention in children under 5",
  "Where do I start if I have no data yet?",
];

export function GuideChat({ onClose }: { onClose: () => void }) {
  const { createProject, setQuestionnaire, navigateStudio, logAgent } = useProject();
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState("");
  const [createdId, setCreatedId] = useState("");
  const [messages, setMessages] = useState<Msg[]>([
    {
      id: "welcome",
      role: "assistant",
      text: "Tell me your topic, research question, or ask where to click. I will suggest exact text for every field (Project name, Study type, Population, Exposure, Outcome, Research question), give you a ready-to-paste search query for all 7 research databases, and guide you step by step.",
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

  const send = async (raw: string) => {
    const q = raw.trim();
    if (!q || busy) return;
    setInput("");
    const userMsg: Msg = { id: `u_${Date.now()}`, role: "user", text: q };
    setMessages((prev) => [...prev, userMsg]);

    // Always produce an instant, accurate local blueprint with clickable field auto-fill!
    const isHelpOnly = /where do i start|how do i|what to click|no data/i.test(q);
    if (isHelpOnly) {
      setMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: "assistant",
          text: "No data? Totally fine! Here is where to start:\n\n1. Type your research topic here (for example, “systematic review of prediction of IUFD in chronic and GDM patients”).\n2. I will fill out every box in the Project Blueprint for you with one click.\n3. Next, click Research → Sources to search real papers (Europe PMC & OpenAlex).\n4. Use Research → Screening (for reviews) or Research → Questionnaire (for surveys).\n5. Write inside Research → Paper, run Originality & Integrity, and export Word (.docx) or an A0 Poster.",
        },
      ]);
      return;
    }

    const bp = buildBlueprintFromTopic(q);
    const localReply: Msg = {
      id: `a_${Date.now()}`,
      role: "assistant",
      text: `Here is a plain-language plan for your **${bp.studyTypeLabel} (${bp.guideline})**. Review each field below — click **Create & fill project folder** to apply them all automatically.`,
      blueprint: bp,
    };
    setMessages((prev) => [...prev, localReply]);

    // If external AI proxy is configured and user already consented, also append a tailored coaching note!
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
      <div className="p-2 px-3 border-bottom bg-body-tertiary">
        <div className="small text-body-secondary mb-1">Try a topic or question:</div>
        <div className="d-flex flex-wrap gap-1">
          {QUICK_PROMPTS.map((q) => (
            <button
              key={q}
              type="button"
              className="btn btn-outline-secondary btn-sm py-0 px-2 text-start"
              style={{ fontSize: "0.7rem" }}
              onClick={() => send(q)}
            >
              {q}
            </button>
          ))}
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
