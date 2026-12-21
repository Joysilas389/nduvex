import { useMemo, useState } from "react";
import { useProject } from "../../project/store";
import { loadLibrary, type Paper } from "./library";

type Decision = "include" | "exclude" | "maybe" | "undecided";
type ReviewRow = {
  id: string;
  title: string;
  meta: string;
  revA: Decision;
  revB: Decision;
  final: Decision;
  reason: string;
};

const STORE = "nduvex-screening-v1";
const REASONS = ["Wrong population", "Wrong study design", "Wrong outcome", "Duplicate", "No full text", "Language", "Other"];

function loadSaved(): Record<string, Partial<ReviewRow>> {
  try { return JSON.parse(localStorage.getItem(STORE) ?? "{}") as Record<string, Partial<ReviewRow>>; } catch { return {}; }
}

function saveState(map: Record<string, Partial<ReviewRow>>) {
  try { localStorage.setItem(STORE, JSON.stringify(map)); } catch { /* quota */ }
}

/** Cohen's kappa for Include vs Exclude/Maybe decisions made by both reviewers. */
function cohensKappa(rows: ReviewRow[]): { agreement: number; kappa: number; n: number } {
  const paired = rows.filter((r) => r.revA !== "undecided" && r.revB !== "undecided");
  const n = paired.length;
  if (!n) return { agreement: 0, kappa: 0, n: 0 };
  const bin = (d: Decision) => (d === "include" ? 1 : 0);
  let agree = 0, a1 = 0, b1 = 0;
  for (const r of paired) {
    const a = bin(r.revA), b = bin(r.revB);
    if (a === b) agree++;
    a1 += a; b1 += b;
  }
  const po = agree / n;
  const pe = (a1 / n) * (b1 / n) + (1 - a1 / n) * (1 - b1 / n);
  const kappa = pe >= 1 ? 1 : (po - pe) / (1 - pe);
  return { agreement: po * 100, kappa, n };
}

function buildPrismaSvg(c: { identified: number; duplicates: number; screened: number; excluded: number; included: number; conflicts: number }) {
  const esc = (n: number) => n.toLocaleString();
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 760 440" font-family="Inter, Helvetica Neue, Arial, sans-serif">
  <rect width="760" height="440" fill="#ffffff"/>
  <rect x="24" y="16" width="44" height="4" fill="#16324f" rx="1"/>
  <text x="24" y="42" font-size="16" font-weight="700" fill="#182230">PRISMA 2020 Flow Diagram</text>
  <text x="24" y="60" font-size="10.5" fill="#5b6677">Generated locally by NDUVEX Screening Studio</text>
  <g stroke="#16324f" stroke-width="1.5" fill="#f2f6fa">
    <rect x="44" y="88" width="280" height="72" rx="6"/>
    <rect x="430" y="88" width="280" height="72" rx="6" fill="#fef3f2" stroke="#b23a2e"/>
    <rect x="44" y="204" width="280" height="72" rx="6"/>
    <rect x="430" y="204" width="280" height="72" rx="6" fill="#fef3f2" stroke="#b23a2e"/>
    <rect x="44" y="320" width="280" height="72" rx="6" fill="#eefaf6" stroke="#2a7b6f"/>
  </g>
  <g fill="#182230" font-size="12" font-weight="700">
    <text x="62" y="116">Records identified</text>
    <text x="448" y="116" fill="#991b1b">Duplicates removed</text>
    <text x="62" y="232">Records screened</text>
    <text x="448" y="232" fill="#991b1b">Records excluded</text>
    <text x="62" y="348" fill="#115e59">Studies included</text>
  </g>
  <g fill="#334155" font-size="22" font-weight="800">
    <text x="62" y="144">${esc(c.identified)}</text>
    <text x="448" y="144" fill="#b23a2e">${esc(c.duplicates)}</text>
    <text x="62" y="260">${esc(c.screened)}</text>
    <text x="448" y="260" fill="#b23a2e">${esc(c.excluded)}</text>
    <text x="62" y="376" fill="#2a7b6f">${esc(c.included)}</text>
  </g>
  <text x="430" y="352" font-size="11" fill="#5b6677">Unresolved conflicts: ${esc(c.conflicts)}</text>
  <g stroke="#16324f" stroke-width="1.6" fill="none">
    <line x1="324" y1="124" x2="424" y2="124"/><polyline points="418,119 426,124 418,129"/>
    <line x1="184" y1="160" x2="184" y2="198"/><polyline points="179,192 184,200 189,192"/>
    <line x1="324" y1="240" x2="424" y2="240"/><polyline points="418,235 426,240 418,245"/>
    <line x1="184" y1="276" x2="184" y2="314"/><polyline points="179,308 184,316 189,308"/>
  </g>
</svg>`;
}

export function ScreeningTool() {
  const { publishAsset, sendAssetToPaper } = useProject();
  const [saved, setSaved] = useState<Record<string, Partial<ReviewRow>>>(loadSaved);
  const [duplicates, setDuplicates] = useState(0);
  const [filter, setFilter] = useState<"all" | "conflicts" | "include" | "exclude">("all");
  const [flash, setFlash] = useState("");
  const lib = useMemo<Paper[]>(loadLibrary, []);

  const rows: ReviewRow[] = useMemo(() => {
    return lib.map((p) => {
      const s = saved[p.id] ?? {};
      const revA = s.revA ?? "undecided";
      const revB = s.revB ?? "undecided";
      const autoFinal: Decision =
        s.final && s.final !== "undecided"
          ? s.final
          : revA === revB && revA !== "undecided"
            ? revA
            : "undecided";
      return {
        id: p.id,
        title: p.title || "Untitled source",
        meta: `${p.authors[0]?.family ?? p.group ?? "Unknown"} ${p.year || ""}`.trim(),
        revA,
        revB,
        final: autoFinal,
        reason: s.reason ?? "",
      };
    });
  }, [lib, saved]);

  const patch = (id: string, p: Partial<ReviewRow>) => {
    setSaved((prev) => {
      const next = { ...prev, [id]: { ...prev[id], ...p } };
      saveState(next);
      return next;
    });
  };

  const stats = useMemo(() => {
    const conflicts = rows.filter((r) => r.revA !== "undecided" && r.revB !== "undecided" && r.revA !== r.revB && r.final === "undecided").length;
    const included = rows.filter((r) => r.final === "include").length;
    const excluded = rows.filter((r) => r.final === "exclude").length;
    const screened = rows.filter((r) => r.revA !== "undecided" || r.revB !== "undecided" || r.final !== "undecided").length;
    const k = cohensKappa(rows);
    return { identified: rows.length + duplicates, duplicates, screened, excluded, included, conflicts, ...k };
  }, [rows, duplicates]);

  const svg = useMemo(() => buildPrismaSvg(stats), [stats]);
  const visible = rows.filter((r) => {
    if (filter === "conflicts") return r.revA !== "undecided" && r.revB !== "undecided" && r.revA !== r.revB && r.final === "undecided";
    if (filter === "include") return r.final === "include";
    if (filter === "exclude") return r.final === "exclude";
    return true;
  });

  const downloadSvg = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    a.download = "prisma-2020-flow.svg";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
    setFlash("PRISMA SVG exported");
    setTimeout(() => setFlash(""), 2200);
  };

  const sendToPaper = () => {
    const dataUrl = `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svg)))}`;
    const asset = publishAsset({
      kind: "figure",
      title: "PRISMA 2020 flow diagram",
      caption: `PRISMA 2020 study selection flow: ${stats.identified} identified, ${stats.duplicates} duplicates removed, ${stats.screened} screened, ${stats.excluded} excluded, ${stats.included} included.`,
      sourceStudio: "research",
      targetSection: "Results",
      imageDataUrl: dataUrl,
      widthMm: 145,
    });
    if (asset) sendAssetToPaper(asset.id, "Results", asset.caption);
  };

  return (
    <div className="row g-3">
      <div className="col-lg-5">
        <div className="card nd-card mb-3">
          <div className="card-body">
            <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-2">
              <h2 className="h6 fw-bold mb-0"><i className="bi bi-diagram-3 me-1 text-primary" />PRISMA 2020 Flow Diagram</h2>
              {flash && <span className="small text-success">{flash}</span>}
            </div>
            <div className="border rounded bg-white p-2 mb-2" dangerouslySetInnerHTML={{ __html: svg }} />
            <div className="row g-2 align-items-center mb-2">
              <div className="col-auto"><label className="small text-body-secondary mb-0" htmlFor="pr-dup">Duplicates removed:</label></div>
              <div className="col-4"><input id="pr-dup" type="number" min={0} className="form-control form-control-sm" value={duplicates} onChange={(e) => setDuplicates(Math.max(0, Number(e.target.value) || 0))} /></div>
            </div>
            <div className="d-flex flex-wrap gap-2">
              <button type="button" className="btn btn-primary btn-sm" onClick={sendToPaper}><i className="bi bi-robot me-1" />Send to Paper / Poster</button>
              <button type="button" className="btn btn-outline-secondary btn-sm" onClick={downloadSvg}><i className="bi bi-download me-1" />Export SVG</button>
            </div>
          </div>
        </div>
        <div className="card nd-card">
          <div className="card-body small d-flex flex-wrap gap-3">
            <div><div className="text-body-secondary">Agreement</div><div className="h5 mb-0 fw-bold">{stats.n ? `${stats.agreement.toFixed(1)}%` : "—"}</div></div>
            <div><div className="text-body-secondary">Cohen&rsquo;s &kappa;</div><div className="h5 mb-0 fw-bold">{stats.n ? stats.kappa.toFixed(2) : "—"}</div></div>
            <div><div className="text-body-secondary">Conflicts</div><div className={`h5 mb-0 fw-bold ${stats.conflicts ? "text-danger" : "text-success"}`}>{stats.conflicts}</div></div>
            <div><div className="text-body-secondary">Included</div><div className="h5 mb-0 fw-bold text-primary">{stats.included}</div></div>
          </div>
        </div>
      </div>

      <div className="col-lg-7">
        <div className="card nd-card">
          <div className="card-header d-flex flex-wrap align-items-center gap-2">
            <span className="fw-semibold"><i className="bi bi-people me-1" />Dual-Reviewer Screening ({rows.length})</span>
            <div className="ms-auto btn-group btn-group-sm">
              {(["all", "conflicts", "include", "exclude"] as const).map((k) => (
                <button key={k} type="button" className={`btn ${filter === k ? "btn-primary" : "btn-outline-secondary"}`} onClick={() => setFilter(k)}>
                  {k === "all" ? "All" : k === "conflicts" ? `Conflicts (${stats.conflicts})` : k === "include" ? "Included" : "Excluded"}
                </button>
              ))}
            </div>
          </div>
          <div className="card-body p-0">
            {rows.length === 0 ? (
              <div className="p-4 text-center text-body-secondary small">Add records in the <strong>Sources</strong> tab first — they appear here automatically for dual-reviewer screening.</div>
            ) : (
              <div className="table-responsive">
                <table className="table table-sm table-hover align-middle mb-0 small">
                  <thead className="table-light">
                    <tr><th>Source</th><th style={{ width: 110 }}>Reviewer A</th><th style={{ width: 110 }}>Reviewer B</th><th style={{ width: 115 }}>Final / Reason</th></tr>
                  </thead>
                  <tbody>
                    {visible.map((r) => {
                      const conflict = r.revA !== "undecided" && r.revB !== "undecided" && r.revA !== r.revB && r.final === "undecided";
                      return (
                        <tr key={r.id} className={conflict ? "table-warning" : undefined}>
                          <td>
                            <div className="fw-semibold text-truncate" style={{ maxWidth: 260 }} title={r.title}>{r.title}</div>
                            <div className="text-body-secondary" style={{ fontSize: ".72rem" }}>{r.meta}</div>
                          </td>
                          <td>
                            <select className="form-select form-select-sm py-0" aria-label={`Reviewer A for ${r.title}`} value={r.revA} onChange={(e) => patch(r.id, { revA: e.target.value as Decision })}>
                              <option value="undecided">—</option><option value="include">Include</option><option value="maybe">Maybe</option><option value="exclude">Exclude</option>
                            </select>
                          </td>
                          <td>
                            <select className="form-select form-select-sm py-0" aria-label={`Reviewer B for ${r.title}`} value={r.revB} onChange={(e) => patch(r.id, { revB: e.target.value as Decision })}>
                              <option value="undecided">—</option><option value="include">Include</option><option value="maybe">Maybe</option><option value="exclude">Exclude</option>
                            </select>
                          </td>
                          <td>
                            <select className="form-select form-select-sm py-0 mb-1" aria-label={`Final decision for ${r.title}`} value={r.final} onChange={(e) => patch(r.id, { final: e.target.value as Decision })}>
                              <option value="undecided">{conflict ? "Resolve!" : "Pending"}</option><option value="include">Include</option><option value="exclude">Exclude</option>
                            </select>
                            {r.final === "exclude" && (
                              <select className="form-select form-select-sm py-0 text-body-secondary" style={{ fontSize: ".7rem" }} value={r.reason} onChange={(e) => patch(r.id, { reason: e.target.value })}>
                                <option value="">Reason…</option>
                                {REASONS.map((x) => <option key={x} value={x}>{x}</option>)}
                              </select>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
