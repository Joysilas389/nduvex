import { useMemo, useState } from "react";
import { readTab, writeTab } from "../../lib/tabState";
import { useProject } from "../../project/store";
import { computeEValue, computeNonInferiority, generateRandomization, groupSequentialBoundaries } from "./clinicalMath";

type Tab = "rand" | "noninf" | "evalue" | "interim";

const fmtP = (p: number) => (p < 0.001 ? "<0.001" : p.toFixed(4));

export function ClinicalTrialTool() {
  const { publishAsset, sendAssetToPaper } = useProject();
  const [tab, setTabState] = useState<Tab>(() => readTab("nduvex-tab-trials", ["rand", "noninf", "evalue", "interim"] as const, "rand"));
  const setTab = (t: Tab) => { writeTab("nduvex-tab-trials", t); setTabState(t); };

  // 1. Randomization state
  const [nPerStratum, setNPerStratum] = useState(24);
  const [armsText, setArmsText] = useState("Intervention, Control");
  const [blocksText, setBlocksText] = useState("4, 6");
  const [strataText, setStrataText] = useState("Site A - High Risk, Site A - Standard, Site B - High Risk, Site B - Standard");
  const [seed, setSeed] = useState(202604);

  const randRows = useMemo(() => {
    const arms = armsText.split(",").map((s) => s.trim()).filter(Boolean);
    const blocks = blocksText.split(",").map((s) => Number(s.trim())).filter((n) => Number.isFinite(n) && n >= 2);
    const strata = strataText.split(",").map((s) => s.trim()).filter(Boolean);
    return generateRandomization({ nPerStratum: Math.max(2, Math.min(500, nPerStratum)), arms, blockSizes: blocks, strata, seed });
  }, [nPerStratum, armsText, blocksText, strataText, seed]);

  const armCounts = useMemo(() => {
    const m: Record<string, number> = {};
    for (const r of randRows) m[r.arm] = (m[r.arm] ?? 0) + 1;
    return Object.entries(m);
  }, [randRows]);

  // 2. Non-inferiority / TOST state
  const [niMode, setNiMode] = useState<"noninferiority" | "equivalence">("noninferiority");
  const [niDiff, setNiDiff] = useState(-0.4);
  const [niSe, setNiSe] = useState(0.55);
  const [niMargin, setNiMargin] = useState(1.5);
  const [niAlpha, setNiAlpha] = useState(0.025);
  const [niSd, setNiSd] = useState(4.0);
  const [niPower, setNiPower] = useState(0.8);
  const niRes = useMemo(
    () => computeNonInferiority({ diff: niDiff, se: niSe, margin: niMargin, mode: niMode, alpha: niAlpha, sdOrP: niSd, power: niPower }),
    [niDiff, niSe, niMargin, niMode, niAlpha, niSd, niPower],
  );

  // 3. E-Value state
  const [evEst, setEvEst] = useState(2.35);
  const [evCi, setEvCi] = useState(1.48);
  const [evKind, setEvKind] = useState<"rr" | "or_common" | "hr_common">("rr");
  const evRes = useMemo(() => computeEValue(evEst, evCi, evKind), [evEst, evCi, evKind]);

  // 4. Group-sequential interim boundaries
  const [gsLooks, setGsLooks] = useState(4);
  const [gsAlpha, setGsAlpha] = useState(0.05);
  const [gsSpend, setGsSpend] = useState<"obf" | "pocock">("obf");
  const gsRows = useMemo(() => groupSequentialBoundaries(gsLooks, gsAlpha, gsSpend), [gsLooks, gsAlpha, gsSpend]);

  const downloadCsv = () => {
    const csv = ["Seq,AllocationCode,Stratum,Block,BlockSize,Arm", ...randRows.map((r) => `${r.seq},${r.code},"${r.stratum.replace(/"/g, '""')}",${r.block},${r.blockSize},"${r.arm.replace(/"/g, '""')}"`)].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `nduvex_randomization_seed_${seed}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const sendCurrentToPaper = () => {
    let title = "";
    let caption = "";
    let text = "";
    let section: "Methods" | "Results" = "Methods";
    if (tab === "rand") {
      title = "RCT Randomization & Allocation Concealment";
      caption = `Stratified permuted-block randomization (N=${randRows.length}, seed=${seed}).`;
      text = `Participants (total N = ${randRows.length}) were allocated across ${armCounts.map(([a, n]) => `${a} (n=${n})`).join(" and ")} using stratified permuted-block randomization (variable block sizes: ${blocksText}) across ${strataText.split(",").filter((s) => s.trim()).length} strata, generated with a deterministic audit seed (${seed}) to preserve allocation concealment in accordance with CONSORT guidelines.`;
    } else if (tab === "noninf") {
      section = "Results";
      title = niMode === "equivalence" ? "Equivalence (TOST) Analysis" : "Non-Inferiority Analysis";
      caption = `Diff ${niDiff.toFixed(2)}, ${niRes.ciLevel}% CI [${niRes.ciLow.toFixed(2)}, ${niRes.ciHigh.toFixed(2)}] vs margin ±${Math.abs(niMargin).toFixed(2)}.`;
      text = `${title}: observed treatment difference was ${niDiff.toFixed(2)} (SE ${niSe.toFixed(2)}, ${niRes.ciLevel}% CI ${niRes.ciLow.toFixed(2)} to ${niRes.ciHigh.toFixed(2)}) against the prespecified margin Δ = ${Math.abs(niMargin).toFixed(2)} (one-sided α = ${niAlpha}). Result: ${niRes.passed ? (niMode === "equivalence" ? "Equivalence established" : "Non-inferiority established") : "Margin not met"} (p = ${fmtP(niRes.pOverall)}). Estimated required sample size: ${niRes.nPerArm} per arm (${niRes.nPerArm * 2} total) at ${(niPower * 100).toFixed(0)}% power.`;
    } else if (tab === "evalue") {
      section = "Results";
      title = "Unmeasured Confounding Sensitivity (E-Value)";
      caption = `Point E-value = ${evRes.pointE.toFixed(2)}; CI bound E-value = ${evRes.ciE.toFixed(2)}.`;
      text = `Sensitivity analysis for unmeasured confounding (VanderWeele & Ding): for the observed effect estimate of ${evEst.toFixed(2)} (CI limit ${evCi.toFixed(2)}), the E-value was ${evRes.pointE.toFixed(2)} for the point estimate and ${evRes.ciE.toFixed(2)} for the confidence interval limit. An unmeasured confounder would need to be associated with both exposure and outcome by a risk ratio of at least ${evRes.pointE.toFixed(2)}-fold each, above and beyond measured covariates, to fully explain away the observed association.`;
    } else {
      title = "Group-Sequential Interim Stopping Boundaries";
      caption = `${gsSpend === "obf" ? "O'Brien–Fleming" : "Pocock"} boundaries across ${gsLooks} looks (α = ${gsAlpha}).`;
      text = `Interim monitoring plan (${gsSpend === "obf" ? "O'Brien–Fleming" : "Pocock"} α-spending, overall two-sided α = ${gsAlpha}, K = ${gsLooks} looks): ${gsRows.map((r) => `Look ${r.look} (${Math.round(r.infoFraction * 100)}% info): |z| ≥ ${r.zBoundary.toFixed(3)}, p ≤ ${fmtP(r.pBoundary)}`).join("; ")}.`;
    }
    const asset = publishAsset({ kind: "stat_snippet", title, caption, sourceStudio: "analyse", targetSection: section, text });
    if (asset) sendAssetToPaper(asset.id, section, caption);
  };

  // Scale helper for Non-Inferiority SVG
  const niSpan = Math.max(Math.abs(niMargin) * 1.6, Math.abs(niRes.ciLow) * 1.2, Math.abs(niRes.ciHigh) * 1.2, 1);
  const toNiX = (v: number) => 220 + (v / niSpan) * 170;

  return (
    <div className="d-grid gap-3">
      <div className="card nd-card">
        <div className="card-header fw-semibold d-flex flex-wrap align-items-center justify-content-between gap-2">
          <span><i className="bi bi-clipboard2-pulse me-1 text-primary" />Clinical Trials, Randomization &amp; Sensitivity Suite</span>
          <button type="button" className="btn btn-primary btn-sm" onClick={sendCurrentToPaper}><i className="bi bi-robot me-1" />Send to Paper</button>
        </div>
        <div className="card-body">
          <div className="btn-group btn-group-sm flex-wrap mb-3" role="tablist">
            {([
              ["rand", "RCT Randomization", "bi-shuffle"],
              ["noninf", "Non-Inferiority / TOST", "bi-arrows-collapse"],
              ["evalue", "E-Value Confounding", "bi-shield-exclamation"],
              ["interim", "Interim Stopping (OBF)", "bi-stoplights"],
            ] as const).map(([k, lbl, ic]) => (
              <button key={k} type="button" className={`btn ${tab === k ? "btn-primary" : "btn-outline-secondary"}`} onClick={() => setTab(k)}>
                <i className={`bi ${ic} me-1`} />{lbl}
              </button>
            ))}
          </div>

          {tab === "rand" && (
            <div className="d-grid gap-3">
              <div className="row g-2 small">
                <div className="col-md-4"><label className="form-label mb-1 fw-semibold">Treatment arms (comma-separated)</label><input className="form-control form-control-sm" value={armsText} onChange={(e) => setArmsText(e.target.value)} /></div>
                <div className="col-md-3"><label className="form-label mb-1 fw-semibold">Variable block sizes</label><input className="form-control form-control-sm" value={blocksText} onChange={(e) => setBlocksText(e.target.value)} /></div>
                <div className="col-md-2"><label className="form-label mb-1 fw-semibold">N per stratum</label><input type="number" min={2} max={500} className="form-control form-control-sm" value={nPerStratum} onChange={(e) => setNPerStratum(Number(e.target.value) || 12)} /></div>
                <div className="col-md-3"><label className="form-label mb-1 fw-semibold">Audit seed (reproducible)</label><input type="number" className="form-control form-control-sm" value={seed} onChange={(e) => setSeed(Number(e.target.value) || 1)} /></div>
                <div className="col-12"><label className="form-label mb-1 fw-semibold">Strata (comma-separated)</label><input className="form-control form-control-sm" value={strataText} onChange={(e) => setStrataText(e.target.value)} /></div>
              </div>
              <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 bg-body-tertiary rounded p-2 small">
                <div className="d-flex flex-wrap gap-2">
                  <span className="badge text-bg-primary">Total N = {randRows.length}</span>
                  {armCounts.map(([a, n]) => <span key={a} className="badge text-bg-secondary">{a}: {n}</span>)}
                </div>
                <button type="button" className="btn btn-outline-primary btn-sm" onClick={downloadCsv}><i className="bi bi-download me-1" />Export concealed CSV</button>
              </div>
              <div className="table-responsive" style={{ maxHeight: 260 }}>
                <table className="table table-sm table-striped small mb-0">
                  <thead className="sticky-top bg-body"><tr><th>Seq</th><th>Allocation Code</th><th>Stratum</th><th>Block</th><th>Assigned Arm</th></tr></thead>
                  <tbody>
                    {randRows.slice(0, 60).map((r) => (
                      <tr key={r.seq}><td>{r.seq}</td><td><code>{r.code}</code></td><td>{r.stratum}</td><td>#{r.block} (size {r.blockSize})</td><td className="fw-semibold">{r.arm}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {tab === "noninf" && (
            <div className="row g-3 align-items-center">
              <div className="col-md-5 d-grid gap-2 small">
                <div>
                  <label className="form-label mb-1 fw-semibold">Trial objective</label>
                  <select className="form-select form-select-sm" value={niMode} onChange={(e) => setNiMode(e.target.value as "noninferiority" | "equivalence")}>
                    <option value="noninferiority">Non-inferiority (CI lower &gt; −Δ)</option>
                    <option value="equivalence">Equivalence / TOST (CI inside [−Δ, +Δ])</option>
                  </select>
                </div>
                <div className="row g-2">
                  <div className="col-6"><label className="form-label mb-1">Observed diff (New − Ctrl)</label><input type="number" step="0.1" className="form-control form-control-sm" value={niDiff} onChange={(e) => setNiDiff(Number(e.target.value))} /></div>
                  <div className="col-6"><label className="form-label mb-1">Standard error (SE)</label><input type="number" step="0.05" min={0.01} className="form-control form-control-sm" value={niSe} onChange={(e) => setNiSe(Math.max(0.01, Number(e.target.value)))} /></div>
                  <div className="col-6"><label className="form-label mb-1">Clinical margin (Δ)</label><input type="number" step="0.1" min={0.05} className="form-control form-control-sm" value={niMargin} onChange={(e) => setNiMargin(Math.max(0.05, Number(e.target.value)))} /></div>
                  <div className="col-6"><label className="form-label mb-1">One-sided α</label><input type="number" step="0.005" min={0.001} max={0.1} className="form-control form-control-sm" value={niAlpha} onChange={(e) => setNiAlpha(Number(e.target.value) || 0.025)} /></div>
                  <div className="col-6"><label className="form-label mb-1">Assumed SD (for N)</label><input type="number" step="0.2" min={0.1} className="form-control form-control-sm" value={niSd} onChange={(e) => setNiSd(Number(e.target.value) || 1)} /></div>
                  <div className="col-6"><label className="form-label mb-1">Target power</label><input type="number" step="0.05" min={0.5} max={0.99} className="form-control form-control-sm" value={niPower} onChange={(e) => setNiPower(Number(e.target.value) || 0.8)} /></div>
                </div>
              </div>
              <div className="col-md-7">
                <div className={`alert ${niRes.passed ? "alert-success" : "alert-warning"} py-2 small mb-2`}>
                  <strong>{niRes.passed ? (niMode === "equivalence" ? "Equivalence Established" : "Non-Inferiority Established") : "Margin Not Met"}</strong> — {niRes.ciLevel}% CI: <strong>{niRes.ciLow.toFixed(3)} to {niRes.ciHigh.toFixed(3)}</strong> | p = <strong>{fmtP(niRes.pOverall)}</strong> | Protocol N ≈ <strong>{niRes.nPerArm} / arm</strong> ({niRes.nPerArm * 2} total)
                </div>
                <svg viewBox="0 0 440 120" className="w-100 border rounded bg-body-tertiary" role="img" aria-label="Non-inferiority confidence interval vs margin">
                  <line x1="30" y1="68" x2="410" y2="68" stroke="#94a3b8" strokeWidth="1" />
                  <line x1={toNiX(0)} y1="22" x2={toNiX(0)} y2="92" stroke="#64748b" strokeDasharray="3,3" strokeWidth="1" />
                  <line x1={toNiX(-Math.abs(niMargin))} y1="18" x2={toNiX(-Math.abs(niMargin))} y2="96" stroke="#dc2626" strokeWidth="2" />
                  {niMode === "equivalence" && <line x1={toNiX(Math.abs(niMargin))} y1="18" x2={toNiX(Math.abs(niMargin))} y2="96" stroke="#dc2626" strokeWidth="2" />}
                  <line x1={toNiX(niRes.ciLow)} y1="68" x2={toNiX(niRes.ciHigh)} y2="68" stroke={niRes.passed ? "#059669" : "#d97706"} strokeWidth="4" strokeLinecap="round" />
                  <circle cx={toNiX(niDiff)} cy="68" r="5.5" fill={niRes.passed ? "#059669" : "#d97706"} />
                  <text x={toNiX(-Math.abs(niMargin))} y="14" textAnchor="middle" fontSize="10" fill="#dc2626">−Δ ({(-Math.abs(niMargin)).toFixed(2)})</text>
                  {niMode === "equivalence" && <text x={toNiX(Math.abs(niMargin))} y="14" textAnchor="middle" fontSize="10" fill="#dc2626">+Δ ({Math.abs(niMargin).toFixed(2)})</text>}
                  <text x={toNiX(0)} y="108" textAnchor="middle" fontSize="10" fill="#475569">0 (Null)</text>
                </svg>
              </div>
            </div>
          )}

          {tab === "evalue" && (
            <div className="row g-3 align-items-center">
              <div className="col-md-5 d-grid gap-2 small">
                <div>
                  <label className="form-label mb-1 fw-semibold">Effect measure</label>
                  <select className="form-select form-select-sm" value={evKind} onChange={(e) => setEvKind(e.target.value as "rr" | "or_common" | "hr_common")}>
                    <option value="rr">Risk Ratio (RR) or Rare-Outcome OR/HR</option>
                    <option value="or_common">Odds Ratio (OR, common outcome &gt;15%)</option>
                    <option value="hr_common">Hazard Ratio (HR, common outcome &gt;15%)</option>
                  </select>
                </div>
                <div className="row g-2">
                  <div className="col-6"><label className="form-label mb-1">Point estimate</label><input type="number" step="0.05" min={0.01} className="form-control form-control-sm" value={evEst} onChange={(e) => setEvEst(Math.max(0.01, Number(e.target.value)))} /></div>
                  <div className="col-6"><label className="form-label mb-1">CI limit closest to 1.0</label><input type="number" step="0.05" min={0.01} className="form-control form-control-sm" value={evCi} onChange={(e) => setEvCi(Math.max(0.01, Number(e.target.value)))} /></div>
                </div>
              </div>
              <div className="col-md-7">
                <div className="row g-2 text-center">
                  <div className="col-6"><div className="border rounded p-3 bg-body-tertiary"><div className="small text-body-secondary">Point Estimate E-Value</div><div className="fs-3 fw-bold text-primary">{evRes.pointE.toFixed(2)}</div></div></div>
                  <div className="col-6"><div className="border rounded p-3 bg-body-tertiary"><div className="small text-body-secondary">CI Limit E-Value</div><div className="fs-3 fw-bold text-success">{evRes.ciE.toFixed(2)}</div></div></div>
                </div>
                <p className="small text-body-secondary mt-2 mb-0">
                  {evRes.crossesNull
                    ? "Because the confidence interval already includes 1.0, the CI E-value is 1.00 (no unmeasured confounding is needed to render the result non-significant)."
                    : `An unmeasured confounder would need an association of at least RR = ${evRes.pointE.toFixed(2)} with both exposure and outcome to explain away the estimate (and RR = ${evRes.ciE.toFixed(2)} to move the CI to include 1.0).`}
                </p>
              </div>
            </div>
          )}

          {tab === "interim" && (
            <div className="row g-3">
              <div className="col-md-4 d-grid gap-2 small">
                <div>
                  <label className="form-label mb-1 fw-semibold">Alpha-spending function</label>
                  <select className="form-select form-select-sm" value={gsSpend} onChange={(e) => setGsSpend(e.target.value as "obf" | "pocock")}>
                    <option value="obf">O'Brien–Fleming (conservative early)</option>
                    <option value="pocock">Pocock (constant z-boundary)</option>
                  </select>
                </div>
                <div><label className="form-label mb-1">Total planned looks (K = 2–6)</label><input type="number" min={2} max={6} className="form-control form-control-sm" value={gsLooks} onChange={(e) => setGsLooks(Math.max(2, Math.min(6, Number(e.target.value) || 3)))} /></div>
                <div><label className="form-label mb-1">Overall two-sided α</label><input type="number" step="0.01" min={0.005} max={0.2} className="form-control form-control-sm" value={gsAlpha} onChange={(e) => setGsAlpha(Number(e.target.value) || 0.05)} /></div>
              </div>
              <div className="col-md-8">
                <table className="table table-sm table-striped small mb-2">
                  <thead><tr><th>Look</th><th>Information Fraction</th><th>Stopping |z|</th><th>Two-sided p-boundary</th></tr></thead>
                  <tbody>
                    {gsRows.map((r) => (
                      <tr key={r.look}><td>Look {r.look}</td><td>{Math.round(r.infoFraction * 100)}%</td><td className="fw-semibold">{r.zBoundary.toFixed(3)}</td><td>{fmtP(r.pBoundary)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
