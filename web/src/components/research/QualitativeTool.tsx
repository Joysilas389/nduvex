import { useMemo, useState } from "react";
import { useProject } from "../../project/store";

type ThemeCode = { id: string; name: string; color: string };
type Excerpt = { id: string; speaker: string; text: string; codes: string[] };

const STORE = "nduvex-qual-v1";
const COLORS = ["#1d4ed8", "#0f766e", "#b45309", "#b91c1c", "#6d28d9", "#0369a1", "#4d7c0f"];

const DEFAULT_CODES: ThemeCode[] = [
  { id: "c1", name: "Access barriers", color: "#b91c1c" },
  { id: "c2", name: "Staff workflow", color: "#1d4ed8" },
  { id: "c3", name: "Patient trust", color: "#0f766e" },
  { id: "c4", name: "Recommendations", color: "#b45309" },
];

type Saved = { codes: ThemeCode[]; excerpts: Excerpt[] };
function loadSaved(): Saved {
  try {
    const x = JSON.parse(localStorage.getItem(STORE) ?? "null") as Saved | null;
    if (x && Array.isArray(x.codes) && Array.isArray(x.excerpts)) return x;
  } catch { /* ignored */ }
  return { codes: DEFAULT_CODES, excerpts: [] };
}

export function QualitativeTool() {
  const { publishAsset, sendAssetToPaper } = useProject();
  const [state, setState] = useState<Saved>(loadSaved);
  const [newCode, setNewCode] = useState("");
  const [raw, setRaw] = useState("");
  const [speaker, setSpeaker] = useState("Participant 01");
  const [filter, setFilter] = useState<string>("");

  const persist = (next: Saved) => {
    setState(next);
    try { localStorage.setItem(STORE, JSON.stringify(next)); } catch { /* quota */ }
  };

  const addCode = (e: React.FormEvent) => {
    e.preventDefault();
    const name = newCode.trim();
    if (!name) return;
    persist({ ...state, codes: [...state.codes, { id: `c_${Date.now().toString(36)}`, name, color: COLORS[state.codes.length % COLORS.length] }] });
    setNewCode("");
  };

  const addExcerpts = () => {
    const paras = raw.split(/\n+/).map((x) => x.trim()).filter(Boolean);
    if (!paras.length) return;
    const added: Excerpt[] = paras.map((text, i) => ({ id: `e_${Date.now().toString(36)}_${i}`, speaker: speaker.trim() || "Transcript", text, codes: [] }));
    persist({ ...state, excerpts: [...added, ...state.excerpts] });
    setRaw("");
  };

  const toggleCode = (excerptId: string, codeId: string) => {
    persist({
      ...state,
      excerpts: state.excerpts.map((ex) =>
        ex.id !== excerptId ? ex : { ...ex, codes: ex.codes.includes(codeId) ? ex.codes.filter((c) => c !== codeId) : [...ex.codes, codeId] },
      ),
    });
  };

  const deleteExcerpt = (id: string) => persist({ ...state, excerpts: state.excerpts.filter((x) => x.id !== id) });

  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of state.codes) m.set(c.id, 0);
    for (const ex of state.excerpts) for (const cid of ex.codes) m.set(cid, (m.get(cid) ?? 0) + 1);
    return m;
  }, [state]);

  const maxCount = Math.max(1, ...counts.values());
  const visible = filter ? state.excerpts.filter((e) => e.codes.includes(filter)) : state.excerpts;

  const exportCsv = () => {
    const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
    const rows = [
      ["Participant", "Excerpt", "Themes"].join(","),
      ...state.excerpts.map((e) => [esc(e.speaker), esc(e.text), esc(e.codes.map((id) => state.codes.find((c) => c.id === id)?.name ?? "").filter(Boolean).join("; "))].join(",")),
    ];
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([rows.join("\n")], { type: "text/csv" }));
    a.download = "qualitative-coding-matrix.csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
  };

  const sendSummary = () => {
    const lines = [
      "Qualitative Theme Frequency Summary",
      "",
      "| Theme | Coded excerpts | Example quote |",
      "|---|---:|---|",
      ...state.codes.map((c) => {
        const ex = state.excerpts.find((e) => e.codes.includes(c.id));
        const q = ex ? `“${ex.text.slice(0, 90)}${ex.text.length > 90 ? "…" : ""}” (${ex.speaker})` : "—";
        return `| ${c.name} | ${counts.get(c.id) ?? 0} | ${q} |`;
      }),
    ].join("\n");
    const asset = publishAsset({
      kind: "table",
      title: "Qualitative theme matrix",
      caption: `${state.codes.length} themes across ${state.excerpts.length} excerpts.`,
      sourceStudio: "research",
      targetSection: "Results",
      text: lines,
    });
    if (asset) sendAssetToPaper(asset.id, "Results", asset.caption);
  };

  return (
    <div className="row g-3">
      <div className="col-lg-4">
        <div className="card nd-card mb-3">
          <div className="card-header fw-semibold"><i className="bi bi-tags me-1 text-primary" />Theme Codebook</div>
          <div className="card-body">
            <form onSubmit={addCode} className="input-group input-group-sm mb-3">
              <input className="form-control" placeholder="New theme / code…" value={newCode} onChange={(e) => setNewCode(e.target.value)} />
              <button type="submit" className="btn btn-primary">Add</button>
            </form>
            <div className="d-grid gap-2">
              {state.codes.map((c) => {
                const n = counts.get(c.id) ?? 0;
                return (
                  <button
                    key={c.id}
                    type="button"
                    className={`btn btn-sm text-start border d-flex flex-column gap-1 ${filter === c.id ? "border-primary bg-body-tertiary" : "bg-body"}`}
                    onClick={() => setFilter((f) => (f === c.id ? "" : c.id))}
                  >
                    <div className="d-flex w-100 align-items-center gap-2">
                      <span style={{ width: 10, height: 10, borderRadius: "50%", background: c.color, flex: "none" }} />
                      <span className="fw-semibold text-truncate">{c.name}</span>
                      <span className="ms-auto badge text-bg-light border">{n}</span>
                    </div>
                    <div className="progress w-100" style={{ height: 4 }}><div className="progress-bar" style={{ width: `${(n / maxCount) * 100}%`, background: c.color }} /></div>
                  </button>
                );
              })}
            </div>
            <div className="d-flex flex-wrap gap-2 mt-3 pt-2 border-top">
              <button type="button" className="btn btn-primary btn-sm" onClick={sendSummary} disabled={!state.excerpts.length}><i className="bi bi-robot me-1" />Send matrix to Paper</button>
              <button type="button" className="btn btn-outline-secondary btn-sm" onClick={exportCsv} disabled={!state.excerpts.length}><i className="bi bi-download me-1" />CSV</button>
            </div>
          </div>
        </div>
      </div>

      <div className="col-lg-8">
        <div className="card nd-card mb-3">
          <div className="card-body">
            <div className="row g-2 mb-2">
              <div className="col-sm-4"><input className="form-control form-control-sm" placeholder="Speaker / source ID" value={speaker} onChange={(e) => setSpeaker(e.target.value)} /></div>
              <div className="col-sm-8 text-end small text-body-secondary align-self-center">One paragraph per line creates separate codable excerpts.</div>
            </div>
            <textarea className="form-control form-control-sm mb-2" rows={3} placeholder="Paste de-identified interview transcript lines or open-ended survey responses…" value={raw} onChange={(e) => setRaw(e.target.value)} />
            <button type="button" className="btn btn-primary btn-sm" onClick={addExcerpts}><i className="bi bi-plus-lg me-1" />Add excerpts</button>
          </div>
        </div>

        {visible.length === 0 ? (
          <div className="card nd-card p-4 text-center text-body-secondary small">No coded excerpts yet. Paste transcript paragraphs above and tap theme chips to code them.</div>
        ) : (
          <div className="d-grid gap-2">
            {visible.map((ex) => (
              <div key={ex.id} className="card nd-card">
                <div className="card-body py-2 px-3">
                  <div className="d-flex align-items-center justify-content-between mb-1">
                    <span className="small fw-semibold text-primary">{ex.speaker}</span>
                    <button type="button" className="btn btn-link btn-sm text-danger p-0" aria-label="Delete excerpt" onClick={() => deleteExcerpt(ex.id)}><i className="bi bi-trash" /></button>
                  </div>
                  <p className="small mb-2">{ex.text}</p>
                  <div className="d-flex flex-wrap gap-1">
                    {state.codes.map((c) => {
                      const on = ex.codes.includes(c.id);
                      return (
                        <button key={c.id} type="button" className="btn btn-sm py-0 px-2 rounded-pill" style={{ fontSize: ".72rem", border: `1px solid ${c.color}`, background: on ? c.color : "transparent", color: on ? "#fff" : c.color }} onClick={() => toggleCode(ex.id, c.id)}>
                          {on ? "✓ " : "+ "}{c.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
