import { useState } from "react";
import { useProject } from "../../project/store";
import { generateQuestionnaire, getStudyType } from "../../project/studyTemplates";
import type { QItem, QItemType, QSection, Questionnaire } from "../../project/types";

const ITEM_TYPES: { id: QItemType; label: string }[] = [
  { id: "single", label: "Single choice" },
  { id: "multi", label: "Multiple choice" },
  { id: "likert5", label: "Likert scale (1–5)" },
  { id: "likert7", label: "Likert scale (1–7)" },
  { id: "yes_no", label: "Yes / No" },
  { id: "numeric", label: "Numeric" },
  { id: "date", label: "Date" },
  { id: "text", label: "Short text" },
  { id: "long_text", label: "Open-ended" },
];

const mkId = (p: string) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

function downloadText(content: string, name: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function toCsvCodebook(q: Questionnaire): string {
  const esc = (s: string) => `"${String(s ?? "").replace(/"/g, '""')}"`;
  const rows = [["Section", "Code", "Prompt", "Type", "Required", "Construct", "Options", "Skip logic"].join(",")];
  for (const s of q.sections) {
    for (const it of s.items) {
      rows.push([s.title, it.code, it.prompt, it.type, it.required ? "Yes" : "No", it.construct ?? "", (it.options ?? []).join(" | "), it.skipLogic ?? ""].map(esc).join(","));
    }
  }
  return rows.join("\n");
}

function toMarkdownInstrument(q: Questionnaire): string {
  const lines = [
    `# ${q.title}`,
    "",
    `> ${q.intro}`,
    "",
    `**Estimated time:** ${q.estimatedMinutes} minutes`,
    "",
    `## ${q.consentTitle}`,
    "",
    q.consentBody,
    "",
    `[ ] I have read the information above and voluntarily agree to participate.`,
    "",
  ];
  for (const s of q.sections) {
    lines.push(`## ${s.title}`, "", s.description, "");
    for (const it of s.items) {
      const req = it.required ? " *(required)*" : "";
      lines.push(`**${it.code}. ${it.prompt}**${req}`);
      if (it.helper) lines.push(`*${it.helper}*`);
      if (it.options?.length) lines.push(...it.options.map((o) => `- ( ) ${o}`));
      else if (it.type === "yes_no") lines.push("- ( ) Yes", "- ( ) No");
      else if (it.type === "long_text") lines.push("\n________________________________________\n________________________________________");
      else lines.push("Response: ________________________");
      if (it.skipLogic) lines.push(`*Skip logic:* ${it.skipLogic}`);
      lines.push("");
    }
  }
  return lines.join("\n");
}

export function QuestionnaireBuilder() {
  const { active, setQuestionnaire, publishAsset, sendAssetToPaper } = useProject();
  const [notice, setNotice] = useState("");
  if (!active) return null;

  const q = active.questionnaire;
  const st = getStudyType(active.studyType);

  const flash = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(""), 2600);
  };

  const generate = () => {
    const next = generateQuestionnaire({
      title: active.meta.title || active.name,
      studyType: active.studyType,
      researchQuestion: active.meta.researchQuestion,
      population: active.meta.population,
      exposure: active.meta.exposure,
      outcome: active.meta.outcome,
    });
    setQuestionnaire(next);
    flash("Questionnaire generated from your research design.");
  };

  const patch = (fn: (cur: Questionnaire) => Questionnaire) => {
    if (!q) return;
    setQuestionnaire({ ...fn(q), updatedAt: new Date().toISOString() });
  };

  const addSection = () =>
    patch((cur) => {
      const letter = String.fromCharCode(65 + cur.sections.length);
      return {
        ...cur,
        sections: [
          ...cur.sections,
          { id: mkId("sec"), title: `Section ${letter}: New domain`, description: "Describe what this section measures.", items: [] },
        ],
      };
    });

  const addItem = (secId: string) =>
    patch((cur) => ({
      ...cur,
      sections: cur.sections.map((s) => {
        if (s.id !== secId) return s;
        const letter = s.title.match(/Section\s+([A-Z])/i)?.[1]?.toUpperCase() ?? "Q";
        const item: QItem = {
          id: mkId("q"),
          code: `${letter}${s.items.length + 1}`,
          prompt: "New question",
          type: "likert5",
          required: false,
          options: ["Strongly disagree", "Disagree", "Neutral", "Agree", "Strongly agree"],
        };
        return { ...s, items: [...s.items, item] };
      }),
    }));

  const updateItem = (secId: string, itemId: string, p: Partial<QItem>) =>
    patch((cur) => ({
      ...cur,
      sections: cur.sections.map((s) =>
        s.id === secId ? { ...s, items: s.items.map((it) => (it.id === itemId ? { ...it, ...p } : it)) } : s,
      ),
    }));

  const removeItem = (secId: string, itemId: string) =>
    patch((cur) => ({
      ...cur,
      sections: cur.sections.map((s) => (s.id === secId ? { ...s, items: s.items.filter((it) => it.id !== itemId) } : s)),
    }));

  const updateSection = (secId: string, p: Partial<QSection>) =>
    patch((cur) => ({ ...cur, sections: cur.sections.map((s) => (s.id === secId ? { ...s, ...p } : s)) }));

  const removeSection = (secId: string) =>
    patch((cur) => ({ ...cur, sections: cur.sections.filter((s) => s.id !== secId) }));

  const sendToPaper = () => {
    if (!q) return;
    const total = q.sections.reduce((n, s) => n + s.items.length, 0);
    const summary = `Data collection instrument: A structured ${st.label.toLowerCase()} questionnaire (“${q.title}”) comprising ${q.sections.length} sections and ${total} items (estimated completion time: ${q.estimatedMinutes} minutes) was prepared directly from the study objectives. Sections covered: ${q.sections.map((s) => `${s.title} (${s.items.length} items)`).join("; ")}.`;
    const asset = publishAsset({
      kind: "stat_snippet",
      title: `${q.title} (summary)`,
      caption: summary,
      sourceStudio: "research",
      targetSection: "Methods",
      text: summary,
    });
    if (asset) sendAssetToPaper(asset.id, "Methods", summary);
  };

  if (!q) {
    return (
      <div className="card nd-card p-4 p-md-5 text-center">
        <div className="nd-empty-icon mx-auto mb-3"><i className="bi bi-ui-checks-grid" /></div>
        <h3 className="h5 fw-bold mb-2">Generate a Questionnaire for this Study</h3>
        <p className="text-body-secondary mx-auto mb-4" style={{ maxWidth: 540 }}>
          Built directly from your <strong>{st.label}</strong> design ({st.guideline})
          {active.meta.researchQuestion ? <> and research question</> : null}. Includes informed consent, screening, demographics, validated-style Likert items, skip logic, and open-ended probes.
        </p>
        <div className="d-flex flex-wrap gap-2 justify-content-center">
          <button type="button" className="btn btn-primary" onClick={generate}>
            <i className="bi bi-magic me-2" />Generate questionnaire from research design
          </button>
        </div>
      </div>
    );
  }

  const totalItems = q.sections.reduce((n, s) => n + s.items.length, 0);

  return (
    <div className="d-flex flex-column gap-3">
      <div className="card nd-card">
        <div className="card-body d-flex flex-column flex-lg-row justify-content-between gap-3 align-items-lg-center">
          <div className="min-w-0">
            <div className="d-flex align-items-center gap-2 flex-wrap mb-1">
              <span className="badge text-bg-primary-subtle text-primary-emphasis">{st.guideline}</span>
              <span className="small text-body-secondary">{q.sections.length} sections · {totalItems} items · ~{q.estimatedMinutes} min</span>
              {notice && <span className="small text-success fw-medium"><i className="bi bi-check2-circle me-1" />{notice}</span>}
            </div>
            <input
              className="form-control form-control-sm fw-bold border-0 px-0 bg-transparent fs-5"
              value={q.title}
              aria-label="Questionnaire title"
              onChange={(e) => patch((c) => ({ ...c, title: e.target.value }))}
            />
          </div>
          <div className="d-flex flex-wrap gap-2 flex-shrink-0">
            <button type="button" className="btn btn-outline-secondary btn-sm" onClick={generate}>
              <i className="bi bi-arrow-clockwise me-1" />Regenerate
            </button>
            <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => downloadText(toCsvCodebook(q), `${active.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-codebook.csv`, "text/csv;charset=utf-8")}>
              <i className="bi bi-filetype-csv me-1" />CSV codebook
            </button>
            <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => downloadText(toMarkdownInstrument(q), `${active.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-questionnaire.md`, "text/markdown;charset=utf-8")}>
              <i className="bi bi-markdown me-1" />Markdown
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={sendToPaper}>
              <i className="bi bi-robot me-1" />Send summary to Methods
            </button>
          </div>
        </div>
      </div>

      {/* Consent block */}
      <div className="card nd-card">
        <div className="card-body">
          <div className="small fw-semibold text-uppercase text-body-secondary mb-1">Consent & Privacy Header</div>
          <textarea className="form-control form-control-sm" rows={3} value={q.consentBody} onChange={(e) => patch((c) => ({ ...c, consentBody: e.target.value }))} />
        </div>
      </div>

      {/* Sections */}
      {q.sections.map((sec) => (
        <div key={sec.id} className="card nd-card">
          <div className="card-header bg-transparent d-flex align-items-center gap-2 flex-wrap">
            <input className="form-control form-control-sm fw-semibold border-0 bg-transparent px-0 flex-grow-1" style={{ minWidth: 200 }} value={sec.title} onChange={(e) => updateSection(sec.id, { title: e.target.value })} />
            <button type="button" className="btn btn-outline-primary btn-sm" onClick={() => addItem(sec.id)}>
              <i className="bi bi-plus-lg me-1" />Add item
            </button>
            <button type="button" className="btn btn-outline-danger btn-sm" onClick={() => removeSection(sec.id)} aria-label={`Remove ${sec.title}`}>
              <i className="bi bi-trash" />
            </button>
          </div>
          <div className="card-body d-flex flex-column gap-2">
            <input className="form-control form-control-sm text-body-secondary mb-1" value={sec.description} placeholder="Section description" onChange={(e) => updateSection(sec.id, { description: e.target.value })} />
            {sec.items.map((it) => (
              <div key={it.id} className="p-2 p-md-3 rounded border bg-body-tertiary">
                <div className="row g-2 align-items-start">
                  <div className="col-auto">
                    <input className="form-control form-control-sm font-monospace fw-semibold text-center" style={{ width: 60 }} value={it.code} aria-label="Item code" onChange={(e) => updateItem(sec.id, it.id, { code: e.target.value })} />
                  </div>
                  <div className="col">
                    <input className="form-control form-control-sm fw-medium" value={it.prompt} aria-label="Question text" onChange={(e) => updateItem(sec.id, it.id, { prompt: e.target.value })} />
                  </div>
                  <div className="col-12 col-md-auto d-flex gap-2 align-items-center">
                    <select className="form-select form-select-sm w-auto" value={it.type} aria-label="Response type" onChange={(e) => {
                      const nextType = e.target.value as QItemType;
                      const options = nextType === "likert5" ? ["Strongly disagree", "Disagree", "Neutral", "Agree", "Strongly agree"]
                        : nextType === "likert7" ? ["1", "2", "3", "4", "5", "6", "7"]
                        : nextType === "single" || nextType === "multi" ? (it.options?.length ? it.options : ["Option 1", "Option 2", "Option 3"])
                        : undefined;
                      updateItem(sec.id, it.id, { type: nextType, options });
                    }}>
                      {ITEM_TYPES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
                    </select>
                    <div className="form-check form-check-inline mb-0 small">
                      <input className="form-check-input" type="checkbox" checked={it.required} id={`req-${it.id}`} onChange={(e) => updateItem(sec.id, it.id, { required: e.target.checked })} />
                      <label className="form-check-label" htmlFor={`req-${it.id}`}>Req</label>
                    </div>
                    <button type="button" className="btn btn-link btn-sm text-danger p-0" onClick={() => removeItem(sec.id, it.id)} aria-label="Delete item">
                      <i className="bi bi-x-lg" />
                    </button>
                  </div>
                </div>
                {(it.type === "single" || it.type === "multi" || it.type === "likert5" || it.type === "likert7") && (
                  <div className="mt-2">
                    <input
                      className="form-control form-control-sm"
                      placeholder="Options separated by |"
                      value={(it.options ?? []).join(" | ")}
                      onChange={(e) => updateItem(sec.id, it.id, { options: e.target.value.split("|").map((x) => x.trim()).filter(Boolean) })}
                    />
                  </div>
                )}
                <div className="d-flex flex-wrap gap-2 mt-2">
                  <input className="form-control form-control-sm" style={{ maxWidth: 220 }} placeholder="Construct / domain" value={it.construct ?? ""} onChange={(e) => updateItem(sec.id, it.id, { construct: e.target.value })} />
                  <input className="form-control form-control-sm flex-grow-1" style={{ minWidth: 180 }} placeholder="Skip logic (e.g. Ask if B1 = Yes)" value={it.skipLogic ?? ""} onChange={(e) => updateItem(sec.id, it.id, { skipLogic: e.target.value })} />
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}

      <div>
        <button type="button" className="btn btn-outline-primary btn-sm" onClick={addSection}>
          <i className="bi bi-plus-circle me-1" />Add section
        </button>
      </div>
    </div>
  );
}
