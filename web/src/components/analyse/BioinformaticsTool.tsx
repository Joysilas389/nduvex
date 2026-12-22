import { useMemo, useState } from "react";
import { readTab, writeTab } from "../../lib/tabState";
import { useProject } from "../../project/store";
import { adjustPValues, computeHweAndGenetics, computeQpcrDdCt, fitDoseResponse4PL } from "./clinicalMath";

type Tab = "hwe" | "qpcr" | "volcano" | "ic50";

const DEFAULT_VOLCANO = `BRCA1, 2.45, 0.00012
TP53, -1.85, 0.00045
IL6, 3.10, 0.00002
TNF, 1.92, 0.0018
VEGFA, 1.45, 0.009
STAT3, 0.35, 0.42
MYC, -2.20, 0.0003
GAPDH, 0.08, 0.81
EGFR, 1.68, 0.0042
BCL2, -1.35, 0.015
KRAS, 0.55, 0.24
PTEN, -2.65, 0.00008`;

const DEFAULT_IC50 = `0.01, 98.5
0.03, 96.2
0.1, 91.0
0.3, 78.4
1.0, 52.1
3.0, 26.8
10.0, 11.4
30.0, 5.2
100.0, 3.1`;

const fmtP = (p: number) => (p < 0.001 ? "<0.001" : p.toFixed(4));
const parseNums = (s: string) => s.split(/[\s,;]+/).map(Number).filter(Number.isFinite);

export function BioinformaticsTool() {
  const { publishAsset, sendAssetToPaper } = useProject();
  const [tab, setTabState] = useState<Tab>(() => readTab("nduvex-tab-bioinfo", ["hwe", "qpcr", "volcano", "ic50"] as const, "hwe"));
  const setTab = (t: Tab) => { writeTab("nduvex-tab-bioinfo", t); setTabState(t); };

  // 1. HWE & Genetic Association
  const [cAA, setCAA] = useState(48);
  const [cAa, setCAa] = useState(82);
  const [caa, setCaa] = useState(30);
  const [uAA, setUAA] = useState(95);
  const [uAa, setUAa] = useState(70);
  const [uaa, setUaa] = useState(15);
  const hwe = useMemo(() => computeHweAndGenetics(cAA, cAa, caa, uAA, uAa, uaa), [cAA, cAa, caa, uAA, uAa, uaa]);

  // 2. qPCR ΔΔCt
  const [ctrlT, setCtrlT] = useState("24.1, 24.3, 24.0, 24.4");
  const [ctrlR, setCtrlR] = useState("18.2, 18.1, 18.3, 18.2");
  const [trtT, setTrtT] = useState("21.4, 21.6, 21.2, 21.5");
  const [trtR, setTrtR] = useState("18.1, 18.3, 18.0, 18.2");
  const qpcr = useMemo(() => computeQpcrDdCt(parseNums(ctrlT), parseNums(ctrlR), parseNums(trtT), parseNums(trtR)), [ctrlT, ctrlR, trtT, trtR]);

  // 3. FDR & Volcano
  const [volText, setVolText] = useState(DEFAULT_VOLCANO);
  const [fdrAlpha, setFdrAlpha] = useState(0.05);
  const volRows = useMemo(() => {
    const parsed = volText.split(/\r?\n/).map((line) => {
      const parts = line.split(/[,\t;]+/).map((s) => s.trim());
      if (parts.length < 3) return null;
      const lfc = Number(parts[1]);
      const p = Number(parts[2]);
      if (!Number.isFinite(lfc) || !Number.isFinite(p) || p <= 0 || p > 1) return null;
      return { gene: parts[0], lfc, p };
    }).filter((x): x is { gene: string; lfc: number; p: number } => Boolean(x));
    const adj = adjustPValues(parsed.map((x) => x.p));
    return parsed.map((x, i) => ({
      ...x,
      bh: adj[i]?.bh ?? x.p,
      holm: adj[i]?.holm ?? x.p,
      status: (adj[i]?.bh ?? 1) < fdrAlpha && Math.abs(x.lfc) >= 1 ? (x.lfc > 0 ? "Up" : "Down") : "NS",
    })).sort((a, b) => a.p - b.p);
  }, [volText, fdrAlpha]);

  // 4. Dose-Response 4PL IC50
  const [icText, setIcText] = useState(DEFAULT_IC50);
  const icData = useMemo(() => {
    const pts = icText.split(/\r?\n/).map((line) => {
      const [c, r] = line.split(/[,\t;]+/).map((s) => Number(s.trim()));
      return Number.isFinite(c) && c > 0 && Number.isFinite(r) ? { conc: c, resp: r } : null;
    }).filter((x): x is { conc: number; resp: number } => Boolean(x)).sort((a, b) => a.conc - b.conc);
    return { pts, fit: fitDoseResponse4PL(pts) };
  }, [icText]);

  const sendCurrentToPaper = () => {
    let title = "";
    let caption = "";
    let text = "";
    if (tab === "hwe") {
      title = "Hardy–Weinberg Equilibrium & Genetic Association";
      caption = `Controls HWE p = ${fmtP(hwe.controls.p)}, Allelic OR = ${hwe.models[0].or.toFixed(2)}.`;
      text = `Hardy–Weinberg Equilibrium & Genetic Association:\n- Controls (n=${hwe.controls.n}, MAF ${(hwe.controls.maf * 100).toFixed(1)}%): HWE χ² = ${hwe.controls.chi2.toFixed(2)}, p = ${fmtP(hwe.controls.p)}.\n- Cases (n=${hwe.cases.n}, MAF ${(hwe.cases.maf * 100).toFixed(1)}%): HWE χ² = ${hwe.cases.chi2.toFixed(2)}, p = ${fmtP(hwe.cases.p)}.\n` +
        hwe.models.map((m) => `- ${m.model}: OR = ${m.or.toFixed(2)} (95% CI ${m.ciLow.toFixed(2)}–${m.ciHigh.toFixed(2)}, p = ${fmtP(m.p)})`).join("\n");
    } else if (tab === "qpcr") {
      title = "RT-qPCR Relative Expression (ΔΔCt)";
      caption = `Fold-change = ${qpcr.foldChange.toFixed(2)} (95% CI ${qpcr.fcLow.toFixed(2)}–${qpcr.fcHigh.toFixed(2)}, p = ${fmtP(qpcr.pValue)}).`;
      text = `RT-qPCR Livak (2^-ΔΔCt) analysis: mean ΔCt was ${qpcr.ctrlMeanDct.toFixed(2)} in controls vs. ${qpcr.trtMeanDct.toFixed(2)} in treated samples (ΔΔCt = ${qpcr.ddCt.toFixed(2)}), corresponding to a ${qpcr.foldChange.toFixed(2)}-fold change in expression (95% CI ${qpcr.fcLow.toFixed(2)} to ${qpcr.fcHigh.toFixed(2)}, p = ${fmtP(qpcr.pValue)}).`;
    } else if (tab === "volcano") {
      const nUp = volRows.filter((r) => r.status === "Up").length;
      const nDn = volRows.filter((r) => r.status === "Down").length;
      title = "Differential Expression & BH-FDR Summary";
      caption = `${nUp} upregulated, ${nDn} downregulated features (BH-FDR < ${fdrAlpha}, |log2FC| ≥ 1).`;
      text = `Differential expression screening across ${volRows.length} features identified ${nUp} upregulated and ${nDn} downregulated hits at Benjamini–Hochberg FDR < ${fdrAlpha} and |log2FC| ≥ 1. Top hits: ${volRows.slice(0, 5).map((r) => `${r.gene} (log2FC ${r.lfc.toFixed(2)}, FDR ${fmtP(r.bh)})`).join("; ")}.`;
    } else {
      title = "4PL Dose–Response Curve (IC50 / EC50)";
      caption = `IC50/EC50 = ${icData.fit.ic50.toPrecision(3)}, Hill slope = ${icData.fit.hillSlope.toFixed(2)}, R² = ${icData.fit.r2.toFixed(3)}.`;
      text = `Four-parameter log-logistic dose–response modeling (n = ${icData.pts.length} concentrations) estimated IC50/EC50 = ${icData.fit.ic50.toPrecision(3)} with Hill slope = ${icData.fit.hillSlope.toFixed(2)} (bottom ${icData.fit.bottom.toFixed(1)}, top ${icData.fit.top.toFixed(1)}, goodness-of-fit R² = ${icData.fit.r2.toFixed(3)}).`;
    }
    const asset = publishAsset({ kind: "stat_snippet", title, caption, sourceStudio: "analyse", targetSection: "Results", text });
    if (asset) sendAssetToPaper(asset.id, "Results", caption);
  };

  // Volcano SVG coordinates
  const maxLfc = Math.max(2, ...volRows.map((r) => Math.abs(r.lfc)));
  const maxNegLogP = Math.max(3, ...volRows.map((r) => -Math.log10(Math.max(r.p, 1e-12))));
  const vx = (lfc: number) => 220 + (lfc / (maxLfc * 1.12)) * 175;
  const vy = (p: number) => 205 - (-Math.log10(Math.max(p, 1e-12)) / (maxNegLogP * 1.12)) * 175;

  // Dose-response SVG coordinates
  const icLogMin = icData.pts.length ? Math.log10(icData.pts[0].conc) : -2;
  const icLogMax = icData.pts.length ? Math.log10(icData.pts[icData.pts.length - 1].conc) : 2;
  const icYMin = Math.min(0, icData.fit.bottom - 5);
  const icYMax = Math.max(100, icData.fit.top + 5);
  const ix = (c: number) => 55 + ((Math.log10(Math.max(c, 1e-12)) - icLogMin) / Math.max(icLogMax - icLogMin, 0.5)) * 345;
  const iy = (r: number) => 200 - ((r - icYMin) / Math.max(icYMax - icYMin, 1)) * 170;
  const curvePath = Array.from({ length: 60 }, (_, k) => {
    const c = Math.pow(10, icLogMin + (k / 59) * (icLogMax - icLogMin));
    return `${k === 0 ? "M" : "L"}${ix(c).toFixed(1)},${iy(icData.fit.predict(c)).toFixed(1)}`;
  }).join(" ");

  return (
    <div className="d-grid gap-3">
      <div className="card nd-card">
        <div className="card-header fw-semibold d-flex flex-wrap align-items-center justify-content-between gap-2">
          <span><i className="bi bi-dna me-1 text-primary" />Molecular Biology, Genetics &amp; Bioinformatics Suite</span>
          <button type="button" className="btn btn-primary btn-sm" onClick={sendCurrentToPaper}><i className="bi bi-robot me-1" />Send to Paper</button>
        </div>
        <div className="card-body">
          <div className="btn-group btn-group-sm flex-wrap mb-3" role="tablist">
            {([
              ["hwe", "HWE & Genetics", "bi-diagram-3"],
              ["qpcr", "qPCR ΔΔCt", "bi-eyedropper"],
              ["volcano", "BH-FDR & Volcano", "bi-stars"],
              ["ic50", "Dose-Response IC50", "bi-bezier2"],
            ] as const).map(([k, lbl, ic]) => (
              <button key={k} type="button" className={`btn ${tab === k ? "btn-primary" : "btn-outline-secondary"}`} onClick={() => setTab(k)}>
                <i className={`bi ${ic} me-1`} />{lbl}
              </button>
            ))}
          </div>

          {tab === "hwe" && (
            <div className="row g-3">
              <div className="col-md-5 small">
                <div className="fw-semibold mb-1">Cases genotype counts</div>
                <div className="row g-2 mb-2">
                  <div className="col-4"><label className="form-label mb-0">AA</label><input type="number" min={0} className="form-control form-control-sm" value={cAA} onChange={(e) => setCAA(Math.max(0, Number(e.target.value) || 0))} /></div>
                  <div className="col-4"><label className="form-label mb-0">Aa</label><input type="number" min={0} className="form-control form-control-sm" value={cAa} onChange={(e) => setCAa(Math.max(0, Number(e.target.value) || 0))} /></div>
                  <div className="col-4"><label className="form-label mb-0">aa</label><input type="number" min={0} className="form-control form-control-sm" value={caa} onChange={(e) => setCaa(Math.max(0, Number(e.target.value) || 0))} /></div>
                </div>
                <div className="fw-semibold mb-1">Controls genotype counts</div>
                <div className="row g-2">
                  <div className="col-4"><label className="form-label mb-0">AA</label><input type="number" min={0} className="form-control form-control-sm" value={uAA} onChange={(e) => setUAA(Math.max(0, Number(e.target.value) || 0))} /></div>
                  <div className="col-4"><label className="form-label mb-0">Aa</label><input type="number" min={0} className="form-control form-control-sm" value={uAa} onChange={(e) => setUAa(Math.max(0, Number(e.target.value) || 0))} /></div>
                  <div className="col-4"><label className="form-label mb-0">aa</label><input type="number" min={0} className="form-control form-control-sm" value={uaa} onChange={(e) => setUaa(Math.max(0, Number(e.target.value) || 0))} /></div>
                </div>
              </div>
              <div className="col-md-7">
                <table className="table table-sm small mb-2">
                  <thead><tr><th>Group</th><th>N</th><th>MAF</th><th>HWE χ²</th><th>HWE p</th></tr></thead>
                  <tbody>
                    {[["Cases", hwe.cases], ["Controls", hwe.controls], ["Combined", hwe.combined]].map(([lbl, g]: any) => (
                      <tr key={lbl}><td>{lbl}</td><td>{g.n}</td><td>{(g.maf * 100).toFixed(1)}%</td><td>{g.chi2.toFixed(2)}</td><td className={g.p < 0.05 ? "text-danger fw-semibold" : ""}>{fmtP(g.p)}</td></tr>
                    ))}
                  </tbody>
                </table>
                <table className="table table-sm table-striped small mb-0">
                  <thead><tr><th>Genetic Model</th><th>OR</th><th>95% CI</th><th>p</th></tr></thead>
                  <tbody>
                    {hwe.models.map((m) => (
                      <tr key={m.model}><td>{m.model}</td><td className="fw-semibold">{m.or.toFixed(2)}</td><td>{m.ciLow.toFixed(2)}–{m.ciHigh.toFixed(2)}</td><td>{fmtP(m.p)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {tab === "qpcr" && (
            <div className="row g-3 align-items-center">
              <div className="col-md-6 d-grid gap-2 small">
                <div><label className="form-label mb-1 fw-semibold">Control — Target gene Ct replicates</label><input className="form-control form-control-sm" value={ctrlT} onChange={(e) => setCtrlT(e.target.value)} /></div>
                <div><label className="form-label mb-1 fw-semibold">Control — Reference (housekeeping) Ct</label><input className="form-control form-control-sm" value={ctrlR} onChange={(e) => setCtrlR(e.target.value)} /></div>
                <div><label className="form-label mb-1 fw-semibold">Treated — Target gene Ct replicates</label><input className="form-control form-control-sm" value={trtT} onChange={(e) => setTrtT(e.target.value)} /></div>
                <div><label className="form-label mb-1 fw-semibold">Treated — Reference (housekeeping) Ct</label><input className="form-control form-control-sm" value={trtR} onChange={(e) => setTrtR(e.target.value)} /></div>
              </div>
              <div className="col-md-6">
                <div className="row g-2 text-center">
                  <div className="col-6"><div className="border rounded p-2 bg-body-tertiary"><div className="small text-body-secondary">Fold Change (2⁻ΔΔCt)</div><div className="fs-4 fw-bold text-primary">{qpcr.foldChange.toFixed(2)}×</div></div></div>
                  <div className="col-6"><div className="border rounded p-2 bg-body-tertiary"><div className="small text-body-secondary">p-value</div><div className="fs-4 fw-bold text-success">{fmtP(qpcr.pValue)}</div></div></div>
                  <div className="col-6"><div className="border rounded p-2"><div className="small text-body-secondary">ΔΔCt</div><div className="fw-semibold">{qpcr.ddCt.toFixed(2)}</div></div></div>
                  <div className="col-6"><div className="border rounded p-2"><div className="small text-body-secondary">95% CI (Fold)</div><div className="fw-semibold">{qpcr.fcLow.toFixed(2)}–{qpcr.fcHigh.toFixed(2)}</div></div></div>
                </div>
              </div>
            </div>
          )}

          {tab === "volcano" && (
            <div className="row g-3">
              <div className="col-md-5 d-grid gap-2 small">
                <div className="d-flex align-items-center justify-content-between">
                  <label className="form-label mb-0 fw-semibold">Paste <code>gene, log2FC, p-value</code></label>
                  <div className="d-flex align-items-center gap-1">
                    <span>FDR:</span>
                    <input type="number" step="0.01" min={0.001} max={0.5} style={{ width: 72 }} className="form-control form-control-sm" value={fdrAlpha} onChange={(e) => setFdrAlpha(Number(e.target.value) || 0.05)} />
                  </div>
                </div>
                <textarea rows={9} className="form-control form-control-sm font-monospace" value={volText} onChange={(e) => setVolText(e.target.value)} />
              </div>
              <div className="col-md-7 d-grid gap-2">
                <svg viewBox="0 0 440 235" className="w-100 border rounded bg-body-tertiary" role="img" aria-label="Volcano plot">
                  <line x1="40" y1="205" x2="405" y2="205" stroke="#94a3b8" strokeWidth="1" />
                  <line x1={vx(0)} y1="20" x2={vx(0)} y2="205" stroke="#cbd5e1" strokeDasharray="3,3" />
                  <line x1={vx(-1)} y1="20" x2={vx(-1)} y2="205" stroke="#cbd5e1" strokeDasharray="2,3" />
                  <line x1={vx(1)} y1="20" x2={vx(1)} y2="205" stroke="#cbd5e1" strokeDasharray="2,3" />
                  <line x1="40" y1={vy(fdrAlpha)} x2="405" y2={vy(fdrAlpha)} stroke="#64748b" strokeDasharray="4,3" />
                  {volRows.map((r) => (
                    <g key={r.gene}>
                      <circle cx={vx(r.lfc)} cy={vy(r.p)} r="4.5" fill={r.status === "Up" ? "#dc2626" : r.status === "Down" ? "#1d4ed8" : "#94a3b8"} opacity="0.88" />
                      {r.status !== "NS" && <text x={vx(r.lfc) + 6} y={vy(r.p) + 3} fontSize="9" fill="#0f172a">{r.gene}</text>}
                    </g>
                  ))}
                  <text x="220" y="226" textAnchor="middle" fontSize="10" fill="#475569">log₂ Fold Change</text>
                  <text x="14" y="115" textAnchor="middle" fontSize="10" fill="#475569" transform="rotate(-90 14 115)">−log₁₀(p)</text>
                </svg>
                <div className="table-responsive" style={{ maxHeight: 170 }}>
                  <table className="table table-sm table-striped small mb-0">
                    <thead><tr><th>Feature</th><th>log₂FC</th><th>Raw p</th><th>BH-FDR</th><th>Holm</th><th>Call</th></tr></thead>
                    <tbody>
                      {volRows.map((r) => (
                        <tr key={r.gene}><td className="fw-semibold">{r.gene}</td><td>{r.lfc.toFixed(2)}</td><td>{fmtP(r.p)}</td><td>{fmtP(r.bh)}</td><td>{fmtP(r.holm)}</td><td><span className={`badge ${r.status === "Up" ? "text-bg-danger" : r.status === "Down" ? "text-bg-primary" : "text-bg-secondary"}`}>{r.status}</span></td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {tab === "ic50" && (
            <div className="row g-3">
              <div className="col-md-4 d-grid gap-2 small">
                <label className="form-label mb-0 fw-semibold">Paste <code>concentration, response</code></label>
                <textarea rows={9} className="form-control form-control-sm font-monospace" value={icText} onChange={(e) => setIcText(e.target.value)} />
                <div className="border rounded p-2 bg-body-tertiary">
                  <div><strong>IC₅₀ / EC₅₀:</strong> {icData.fit.ic50.toPrecision(3)}</div>
                  <div><strong>Hill slope:</strong> {icData.fit.hillSlope.toFixed(2)}</div>
                  <div><strong>Fit R²:</strong> {icData.fit.r2.toFixed(4)}</div>
                </div>
              </div>
              <div className="col-md-8">
                <svg viewBox="0 0 430 230" className="w-100 border rounded bg-body-tertiary" role="img" aria-label="4PL dose response curve">
                  <line x1="55" y1="200" x2="405" y2="200" stroke="#94a3b8" />
                  <line x1="55" y1="25" x2="55" y2="200" stroke="#94a3b8" />
                  <path d={curvePath} fill="none" stroke="#1d4ed8" strokeWidth="2.4" />
                  <line x1={ix(icData.fit.ic50)} y1="25" x2={ix(icData.fit.ic50)} y2="200" stroke="#dc2626" strokeDasharray="4,3" />
                  {icData.pts.map((pt, i) => <circle key={i} cx={ix(pt.conc)} cy={iy(pt.resp)} r="4" fill="#0f172a" />)}
                  <text x={ix(icData.fit.ic50) + 5} y="38" fontSize="10" fill="#dc2626">IC₅₀ = {icData.fit.ic50.toPrecision(3)}</text>
                  <text x="230" y="222" textAnchor="middle" fontSize="10" fill="#475569">log₁₀(Concentration)</text>
                  <text x="16" y="115" textAnchor="middle" fontSize="10" fill="#475569" transform="rotate(-90 16 115)">Response (%)</text>
                </svg>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
