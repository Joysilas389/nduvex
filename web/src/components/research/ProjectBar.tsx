import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { buildBlueprintFromTopic, detectStudyType } from "../../ai/guideEngine";
import { useProject } from "../../project/store";
import { STUDY_TYPES, generateTopicIdeas, getStudyType } from "../../project/studyTemplates";
import type { StudyTypeId } from "../../project/types";

export function ProjectBar() {
  const { projects, active, createProject, selectProject, deleteProject, exportProjectArchive, importProjectArchive } = useProject();
  const [creating, setCreating] = useState(false);
  const [archiveMsg, setArchiveMsg] = useState("");
  const [quickTopic, setQuickTopic] = useState("");
  const [name, setName] = useState("");
  const [studyType, setStudyType] = useState<StudyTypeId>("cross_sectional");
  const [manualStudyType, setManualStudyType] = useState(false);
  const [domain, setDomain] = useState("");
  const [population, setPopulation] = useState("");
  const [exposure, setExposure] = useState("");
  const [outcome, setOutcome] = useState("");
  const [question, setQuestion] = useState("");

  const autoFill = () => {
    if (!quickTopic.trim()) return;
    const bp = buildBlueprintFromTopic(quickTopic);
    setName(bp.projectName);
    setStudyType(bp.studyType);
    setManualStudyType(false);
    setDomain(bp.topic);
    setPopulation(bp.population);
    setExposure(bp.exposure);
    setOutcome(bp.outcome);
    setQuestion(bp.researchQuestion);
    flashMsg(`Suggested values filled (${bp.guideline})`);
  };

  const flashMsg = (m: string) => { setArchiveMsg(m); setTimeout(() => setArchiveMsg(""), 3200); };

  const exportArchive = () => {
    const json = exportProjectArchive();
    if (!json || !active) return;
    const slug = (active.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "project").slice(0, 50);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([json], { type: "application/json" }));
    a.download = `${slug}.nduvex.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    flashMsg("Project archive exported");
  };

  const importArchive = (file?: File) => {
    if (!file) return;
    file.text().then((raw) => {
      const res = importProjectArchive(raw);
      flashMsg(res.ok ? `Imported “${res.name}” (${res.assets} asset${res.assets === 1 ? "" : "s"})` : res.error);
    }).catch(() => flashMsg("Could not read archive file"));
  };

  const ideas = creating && (domain.trim() || population.trim() || outcome.trim())
    ? generateTopicIdeas({ domain, population, exposure, outcome, studyType })
    : [];

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    createProject({
      name: name.trim() || (domain.trim() ? `Study on ${domain.trim()}` : "Untitled Research Study"),
      studyType,
      researchQuestion: question,
      population,
      exposure,
      outcome,
    });
    setName(""); setDomain(""); setPopulation(""); setExposure(""); setOutcome(""); setQuestion("");
    setCreating(false);
  };

  const st = active ? getStudyType(active.studyType) : null;

  return (
    <div className="mb-3">
      <div className="card nd-card">
        <div className="card-body py-2 px-3 d-flex flex-wrap align-items-center gap-2">
          <i className="bi bi-folder2-open text-primary fs-5" />
          <label className="small text-body-secondary mb-0 d-none d-sm-inline" htmlFor="nd-proj-sel">Project:</label>
          <select
            id="nd-proj-sel"
            className="form-select form-select-sm fw-semibold w-auto"
            style={{ maxWidth: 280 }}
            value={active?.id ?? ""}
            onChange={(e) => selectProject(e.target.value)}
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
          {st && (
            <span className="badge text-bg-light border text-body-secondary fw-normal d-none d-md-inline">
              {st.label} · {st.guideline}
            </span>
          )}
          {archiveMsg && <span className="small text-success" role="status"><i className="bi bi-check2 me-1" />{archiveMsg}</span>}
          <div className="ms-auto d-flex flex-wrap gap-2">
            <button type="button" className="btn btn-outline-secondary btn-sm" title="Export full project folder (.nduvex.json)" onClick={exportArchive} disabled={!active}>
              <i className="bi bi-box-arrow-down me-1 d-none d-sm-inline" />Export
            </button>
            <label className="btn btn-outline-secondary btn-sm mb-0" title="Import a .nduvex.json project archive">
              <i className="bi bi-box-arrow-in-up me-1 d-none d-sm-inline" />Import
              <input type="file" hidden accept=".json,.nduvex,application/json" onChange={(e) => { importArchive(e.target.files?.[0]); e.target.value = ""; }} />
            </label>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setCreating((v) => !v)}>
              <i className={`bi ${creating ? "bi-x-lg" : "bi-folder-plus"} me-1`} />
              {creating ? "Close" : "New project folder"}
            </button>
            {projects.length > 1 && active && (
              <button
                type="button"
                className="btn btn-outline-danger btn-sm"
                aria-label="Delete active project"
                onClick={() => { if (confirm(`Delete project folder “${active.name}”?`)) deleteProject(active.id); }}
              >
                <i className="bi bi-trash" />
              </button>
            )}
          </div>
        </div>
      </div>

      <AnimatePresence>
        {creating && (
          <motion.form
            onSubmit={submit}
            className="card nd-card mt-2 border-primary-subtle"
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.2 }}
          >
            <div className="card-body">
              <div className="d-flex align-items-center gap-2 mb-2">
                <i className="bi bi-stars text-primary" />
                <h2 className="h6 mb-0 fw-bold">Create a Project Folder &amp; Generate Study Blueprint</h2>
              </div>
              <div className="p-2 px-3 rounded border bg-body-tertiary mb-3">
                <div className="small fw-semibold mb-1">Not sure what to fill in? Type one plain sentence and let NDUVEX fill every field:</div>
                <div className="input-group input-group-sm">
                  <input
                    className="form-control"
                    placeholder="e.g. systematic review of prediction of IUFD in chronic and gdm patients"
                    value={quickTopic}
                    onChange={(e) => {
                      const v = e.target.value;
                      setQuickTopic(v);
                      if (!manualStudyType && v.trim().length >= 5) setStudyType(detectStudyType(v));
                    }}
                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); autoFill(); } }}
                  />
                  <button type="button" className="btn btn-primary" onClick={autoFill} disabled={!quickTopic.trim()}>
                    <i className="bi bi-magic me-1" />Auto-fill fields
                  </button>
                </div>
              </div>
              <div className="row g-2">
                <div className="col-12 col-md-6">
                  <label className="form-label small fw-semibold mb-1">Project name</label>
                  <input
                    className="form-control form-control-sm"
                    placeholder="e.g. Maternal Nutrition Cohort 2026"
                    value={name}
                    onChange={(e) => {
                      const v = e.target.value;
                      setName(v);
                      if (!manualStudyType && v.trim().length >= 5) setStudyType(detectStudyType(v));
                    }}
                  />
                </div>
                <div className="col-12 col-md-6">
                  <label className="form-label small fw-semibold mb-1">Study type (auto-detected — edit anytime)</label>
                  <select className="form-select form-select-sm" value={studyType} onChange={(e) => { setManualStudyType(true); setStudyType(e.target.value as StudyTypeId); }}>
                    {STUDY_TYPES.map((s) => (
                      <option key={s.id} value={s.id}>{s.label} ({s.guideline})</option>
                    ))}
                  </select>
                </div>
                <div className="col-12 col-sm-6 col-md-3">
                  <label className="form-label small mb-1">Topic / field</label>
                  <input className="form-control form-control-sm" placeholder="e.g. antenatal care" value={domain} onChange={(e) => setDomain(e.target.value)} />
                </div>
                <div className="col-12 col-sm-6 col-md-3">
                  <label className="form-label small mb-1">Population (P)</label>
                  <input className="form-control form-control-sm" placeholder="e.g. adults aged 18–65" value={population} onChange={(e) => setPopulation(e.target.value)} />
                </div>
                <div className="col-12 col-sm-6 col-md-3">
                  <label className="form-label small mb-1">Exposure / factor (E/I)</label>
                  <input className="form-control form-control-sm" placeholder="e.g. community screening" value={exposure} onChange={(e) => setExposure(e.target.value)} />
                </div>
                <div className="col-12 col-sm-6 col-md-3">
                  <label className="form-label small mb-1">Outcome (O)</label>
                  <input className="form-control form-control-sm" placeholder="e.g. early detection rate" value={outcome} onChange={(e) => setOutcome(e.target.value)} />
                </div>
                <div className="col-12">
                  <label className="form-label small mb-1">Research question (optional — or pick a generated idea below)</label>
                  <input className="form-control form-control-sm" placeholder="What specific question will this study answer?" value={question} onChange={(e) => setQuestion(e.target.value)} />
                </div>
              </div>

              {ideas.length > 0 && (
                <div className="mt-3">
                  <div className="small fw-semibold text-body-secondary mb-2">Generated topic & research question ideas (click to use):</div>
                  <div className="row g-2">
                    {ideas.map((idea, i) => (
                      <div key={i} className="col-12 col-md-6">
                        <button
                          type="button"
                          className="btn btn-sm text-start w-100 h-100 border rounded-3 p-2 bg-body-tertiary nd-idea-btn"
                          onClick={() => { setName(idea.title); setQuestion(idea.question); }}
                        >
                          <div className="fw-semibold small mb-1">{idea.title}</div>
                          <div className="text-body-secondary" style={{ fontSize: "0.75rem" }}>{idea.question}</div>
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="d-flex flex-wrap gap-2 align-items-center mt-3 pt-2 border-top">
                <span className="small text-body-secondary">
                  Creates dynamic outline: {getStudyType(studyType).outline.filter((o) => o.level === 1).map((o) => o.title).join(" → ")}
                </span>
                <button type="submit" className="btn btn-primary btn-sm ms-auto">
                  <i className="bi bi-check2-circle me-1" />Create project folder
                </button>
              </div>
            </div>
          </motion.form>
        )}
      </AnimatePresence>
    </div>
  );
}
