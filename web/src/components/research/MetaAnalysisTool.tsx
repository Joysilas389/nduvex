import { useMemo, useState } from "react";
import { useProject } from "../../project/store";

type Measure = "OR" | "RR" | "MD";

type StudyRow = {
  id: string;
  label: string;
  year: string;
  // Direct effect + 95% CI input
  effect: string;
  low: string;
  high: string;
};

type ComputedStudy = {
  id: string;
  label: string;
  year: string;
  theta: number; // log(OR/RR) or MD
  se: number;
  wFixed: number;
  wRandom: number;
  weightPct: number;
  est: number;
  lo: number;
  hi: number;
};

const EXAMPLES: StudyRow[] = [
  { id: "ex1", label: "Example A (illustrative)", year: "2020", effect: "1.82", low: "1.18", high: "2.81" },
  { id: "ex2", label: "Example B (illustrative)", year: "2021", effect: "1.45", low: "0.96", high: "2.19" },
  { id: "ex3", label: "Example C (illustrative)", year: "2022", effect: "2.15", low: "1.39", high: "3.33" },
  { id: "ex4", label: "Example D (illustrative)", year: "2023", effect: "1.64", low: "1.10", high: "2.44" },
  { id: "ex5", label: "Example E (illustrative)", year: "2024", effect: "1.95", low: "1.22", high: "3.12" },
];

// Normal CDF approximation (Abramowitz & Stegun) for two-sided p-value
function pFromZ(z: number): number {
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const erf = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return Math.max(0, Math.min(1, 1 - erf));
}

function fmtP(p: number): string {
  return p < 0.0001 ? "< 0.0001" : p.toFixed(4);
}

export function MetaAnalysisTool() {
  const { publishAsset, sendAssetToPaper, logAgent } = useProject();
  const [measure, setMeasure] = useState<Measure>("OR");
  const [rows, setRows] = useState<StudyRow[]>([
    { id: "r1", label: "Study 1", year: "2022", effect: "", low: "", high: "" },
    { id: "r2", label: "Study 2", year: "2023", effect: "", low: "", high: "" },
    { id: "r3", label: "Study 3", year: "2024", effect: "", low: "", high: "" },
  ]);
  const [title, setTitle] = useState("Pooled effect estimate (random-effects model)");
  const [flash, setFlash] = useState("");
  const isRatio = measure === "OR" || measure === "RR";

  const note = (m: string) => {
    setFlash(m);
    setTimeout(() => setFlash(""), 2600);
  };

  const result = useMemo(() => {
    const parsed: { id: string; label: string; year: string; theta: number; se: number }[] = [];
    for (const r of rows) {
      const est = Number(r.effect);
      const lo = Number(r.low);
      const hi = Number(r.high);
      if (!Number.isFinite(est) || !Number.isFinite(lo) || !Number.isFinite(hi)) continue;
      if (isRatio && (est <= 0 || lo <= 0 || hi <= 0)) continue;
      if (hi <= lo) continue;
      const theta = isRatio ? Math.log(est) : est;
      const se = isRatio ? (Math.log(hi) - Math.log(lo)) / (2 * 1.96) : (hi - lo) / (2 * 1.96);
      if (se <= 0) continue;
      parsed.push({ id: r.id, label: r.label.trim() || "Unnamed study", year: r.year.trim(), theta, se });
    }
    if (parsed.length < 2) return null;

    // Fixed-effect inverse variance
    const wF = parsed.map((p) => 1 / (p.se * p.se));
    const sumWF = wF.reduce((a, b) => a + b, 0);
    const thetaF = parsed.reduce((a, p, i) => a + wF[i] * p.theta, 0) / sumWF;
    const seF = Math.sqrt(1 / sumWF);

    // Cochran's Q, I^2, DerSimonian-Laird tau^2
    const Q = parsed.reduce((a, p, i) => a + wF[i] * (p.theta - thetaF) ** 2, 0);
    const df = parsed.length - 1;
    const I2 = Q > df ? Math.round(((Q - df) / Q) * 1000) / 10 : 0;
    const C = sumWF - wF.reduce((a, w) => a + w * w, 0) / sumWF;
    const tau2 = Math.max(0, (Q - df) / (C || 1));

    // Random-effects DerSimonian-Laird
    const wR = parsed.map((p) => 1 / (p.se * p.se + tau2));
    const sumWR = wR.reduce((a, b) => a + b, 0);
    const thetaR = parsed.reduce((a, p, i) => a + wR[i] * p.theta, 0) / sumWR;
    const seR = Math.sqrt(1 / sumWR);

    const tx = (v: number) => (isRatio ? Math.exp(v) : v);

    const studies: ComputedStudy[] = parsed.map((p, i) => ({
      ...p,
      wFixed: wF[i],
      wRandom: wR[i],
      weightPct: Math.round((wR[i] / sumWR) * 1000) / 10,
      est: tx(p.theta),
      lo: tx(p.theta - 1.96 * p.se),
      hi: tx(p.theta + 1.96 * p.se),
    }));

    return {
      studies,
      fixed: { est: tx(thetaF), lo: tx(thetaF - 1.96 * seF), hi: tx(thetaF + 1.96 * seF), z: thetaF / seF, p: pFromZ(thetaF / seF) },
      random: { est: tx(thetaR), lo: tx(thetaR - 1.96 * seR), hi: tx(thetaR + 1.96 * seR), z: thetaR / seR, p: pFromZ(thetaR / seR), theta: thetaR, se: seR },
      Q,
      df,
      I2,
      tau2,
    };
  }, [rows, isRatio]);

  const forestSvg = useMemo(() => {
    if (!result) return "";
    const W = 720;
    const rowH = 28;
    const top = 56;
    const H = top + result.studies.length * rowH + 64;
    const x0 = 260;
    const x1 = 540;
    const nullVal = isRatio ? 0 : 0;

    const allLo = Math.min(...result.studies.map((s) => s.theta - 1.96 * s.se), result.random.theta - 1.96 * result.random.se, nullVal);
    const allHi = Math.max(...result.studies.map((s) => s.theta + 1.96 * s.se), result.random.theta + 1.96 * result.random.se, nullVal);
    const pad = (allHi - allLo) * 0.12 || 0.5;
    const minT = allLo - pad;
    const maxT = allHi + pad;
    const sx = (t: number) => x0 + ((t - minT) / (maxT - minT)) * (x1 - x0);
    const nullX = sx(nullVal);

    const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const lines: string[] = [
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="font-family:Inter,system-ui,sans-serif;background:#ffffff">`,
      `<text x="16" y="24" font-size="14" font-weight="700" fill="#0f172a">${esc(title)}</text>`,
      `<text x="16" y="44" font-size="11" font-weight="600" fill="#475569">Study (Year)</text>`,
      `<text x="556" y="44" font-size="11" font-weight="600" fill="#475569">${measure} (95% CI)</text>`,
      `<text x="664" y="44" font-size="11" font-weight="600" fill="#475569">Wt %</text>`,
      `<line x1="16" y1="50" x2="${W - 16}" y2="50" stroke="#cbd5e1" stroke-width="1"/>`,
      `<line x1="${nullX.toFixed(1)}" y1="50" x2="${nullX.toFixed(1)}" y2="${H - 36}" stroke="#64748b" stroke-width="1" stroke-dasharray="4 3"/>`,
    ];

    result.studies.forEach((s, i) => {
      const y = top + i * rowH + 18;
      const cx = sx(s.theta);
      const lx = sx(s.theta - 1.96 * s.se);
      const hx = sx(s.theta + 1.96 * s.se);
      const box = Math.max(5, Math.min(13, Math.sqrt(s.weightPct) * 2.1));
      lines.push(
        `<text x="16" y="${y + 4}" font-size="11" fill="#0f172a">${esc(s.label)}${s.year ? ` (${esc(s.year)})` : ""}</text>`,
        `<line x1="${lx.toFixed(1)}" y1="${y}" x2="${hx.toFixed(1)}" y2="${y}" stroke="#1e293b" stroke-width="1.4"/>`,
        `<rect x="${(cx - box / 2).toFixed(1)}" y="${(y - box / 2).toFixed(1)}" width="${box.toFixed(1)}" height="${box.toFixed(1)}" fill="#2563eb" rx="1"/>`,
        `<text x="556" y="${y + 4}" font-size="10.5" fill="#0f172a">${s.est.toFixed(2)} (${s.lo.toFixed(2)}–${s.hi.toFixed(2)})</text>`,
        `<text x="664" y="${y + 4}" font-size="10.5" fill="#475569">${s.weightPct.toFixed(1)}%</text>`,
      );
    });

    const dy = top + result.studies.length * rowH + 22;
    const dx = sx(result.random.theta);
    const dlx = sx(result.random.theta - 1.96 * result.random.se);
    const dhx = sx(result.random.theta + 1.96 * result.random.se);
    lines.push(
      `<line x1="16" y1="${dy - 14}" x2="${W - 16}" y2="${dy - 14}" stroke="#cbd5e1" stroke-width="1"/>`,
      `<text x="16" y="${dy + 4}" font-size="11.5" font-weight="700" fill="#0f172a">Random-effects pooled</text>`,
      `<polygon points="${dlx.toFixed(1)},${dy} ${dx.toFixed(1)},${dy - 7} ${dhx.toFixed(1)},${dy} ${dx.toFixed(1)},${dy + 7}" fill="#0f766e"/>`,
      `<text x="556" y="${dy + 4}" font-size="10.5" font-weight="700" fill="#0f766e">${result.random.est.toFixed(2)} (${result.random.lo.toFixed(2)}–${result.random.hi.toFixed(2)})</text>`,
      `<text x="664" y="${dy + 4}" font-size="10.5" font-weight="700" fill="#0f172a">100%</text>`,
      `<text x="16" y="${H - 12}" font-size="10" fill="#64748b">Heterogeneity: Q = ${result.Q.toFixed(2)} (df = ${result.df}), I² = ${result.I2}%, τ² = ${result.tau2.toFixed(4)} · p = ${fmtP(result.random.p)}</text>`,
      `</svg>`,
    );
    return lines.join("");
  }, [result, title, measure, isRatio]);

  const funnelSvg = useMemo(() => {
    if (!result) return "";
    const W = 420;
    const H = 260;
    const padL = 52;
    const padR = 20;
    const padT = 28;
    const padB = 40;
    const maxSe = Math.max(...result.studies.map((s) => s.se), 0.25) * 1.15;
    const mu = result.random.theta;
    const halfW = Math.max(1.96 * maxSe, ...result.studies.map((s) => Math.abs(s.theta - mu))) * 1.15;
    const sx = (t: number) => padL + ((t - (mu - halfW)) / (2 * halfW)) * (W - padL - padR);
    const sy = (se: number) => padT + (se / maxSe) * (H - padT - padB);

    const pts = result.studies
      .map((s) => `<circle cx="${sx(s.theta).toFixed(1)}" cy="${sy(s.se).toFixed(1)}" r="4.5" fill="#2563eb" fill-opacity="0.85" stroke="#fff" stroke-width="1"/>`)
      .join("");
    return [
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="font-family:Inter,system-ui,sans-serif;background:#ffffff">`,
      `<text x="${padL}" y="18" font-size="12" font-weight="700" fill="#0f172a">Funnel plot (95% pseudo-CI)</text>`,
      `<polygon points="${sx(mu).toFixed(1)},${sy(0).toFixed(1)} ${sx(mu - 1.96 * maxSe).toFixed(1)},${sy(maxSe).toFixed(1)} ${sx(mu + 1.96 * maxSe).toFixed(1)},${sy(maxSe).toFixed(1)}" fill="#f1f5f9" stroke="#94a3b8" stroke-dasharray="4 3"/>`,
      `<line x1="${sx(mu).toFixed(1)}" y1="${sy(0)}" x2="${sx(mu).toFixed(1)}" y2="${sy(maxSe)}" stroke="#0f766e" stroke-width="1.2"/>`,
      `<line x1="${padL}" y1="${H - padB}" x2="${W - padR}" y2="${H - padB}" stroke="#334155"/>`,
      `<line x1="${padL}" y1="${padT}" x2="${padL}" y2="${H - padB}" stroke="#334155"/>`,
      pts,
      `<text x="${(padL + W - padR) / 2}" y="${H - 12}" text-anchor="middle" font-size="10.5" fill="#475569">${isRatio ? `log(${measure})` : measure}</text>`,
      `<text x="14" y="${(padT + H - padB) / 2}" text-anchor="middle" font-size="10.5" fill="#475569" transform="rotate(-90 14 ${(padT + H - padB) / 2})">Standard error</text>`,
      `</svg>`,
    ].join("");
  }, [result, measure, isRatio]);

  const sendForestToPaper = () => {
    if (!forestSvg || !result) return;
    const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(forestSvg)}`;
    const caption = `${title}. Pooled random-effects ${measure} = ${result.random.est.toFixed(2)} (95% CI ${result.random.lo.toFixed(2)}–${result.random.hi.toFixed(2)}), I² = ${result.I2}%, p = ${fmtP(result.random.p)}.`;
    const asset = publishAsset({
      kind: "figure",
      title: `Forest plot (${measure})`,
      sourceStudio: "research",
      imageDataUrl: dataUrl,
      caption,
      widthMm: 160,
    });
    if (asset) sendAssetToPaper(asset.id, "Results", caption);
    logAgent("research", "Sent forest plot to Paper", `Embedded ${measure} forest plot (${result.studies.length} studies, I² = ${result.I2}%) in Results`, "done", "research");
    note("Forest plot sent to Results section in Paper Writer");
  };

  const downloadSvg = (svg: string, name: string) => {
    const blob = new Blob([svg], { type: "image/svg+xml" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  };

  return (
    <div className="d-flex flex-column gap-3">
      <div className="card shadow-sm">
        <div className="card-body">
          <div className="row g-2 align-items-end mb-2">
            <div className="col-md-5">
              <label className="form-label small fw-semibold mb-1" htmlFor="ma-title">Plot title</label>
              <input id="ma-title" className="form-control form-control-sm" value={title} onChange={(e) => setTitle(e.target.value)} />
            </div>
            <div className="col-md-3">
              <label className="form-label small fw-semibold mb-1" htmlFor="ma-m">Effect measure</label>
              <select id="ma-m" className="form-select form-select-sm" value={measure} onChange={(e) => setMeasure(e.target.value as Measure)}>
                <option value="OR">Odds ratio (OR)</option>
                <option value="RR">Risk ratio (RR)</option>
                <option value="MD">Mean difference (MD)</option>
              </select>
            </div>
            <div className="col-md-4 d-flex flex-wrap gap-2">
              <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => setRows(EXAMPLES)}>Load example</button>
              <button type="button" className="btn btn-outline-primary btn-sm" onClick={() => setRows((r) => [...r, { id: `r_${Date.now()}`, label: `Study ${r.length + 1}`, year: "", effect: "", low: "", high: "" }])}><i className="bi bi-plus-lg me-1" />Add study</button>
            </div>
          </div>

          <div className="table-responsive">
            <table className="table table-sm align-middle mb-0 small">
              <thead>
                <tr>
                  <th>Study</th>
                  <th style={{ width: 90 }}>Year</th>
                  <th style={{ width: 110 }}>{measure}</th>
                  <th style={{ width: 110 }}>95% CI low</th>
                  <th style={{ width: 110 }}>95% CI high</th>
                  <th style={{ width: 40 }} />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td><input className="form-control form-control-sm" value={r.label} onChange={(e) => setRows((rs) => rs.map((x) => (x.id === r.id ? { ...x, label: e.target.value } : x)))} /></td>
                    <td><input className="form-control form-control-sm" value={r.year} onChange={(e) => setRows((rs) => rs.map((x) => (x.id === r.id ? { ...x, year: e.target.value } : x)))} /></td>
                    <td><input className="form-control form-control-sm" type="number" step="any" value={r.effect} onChange={(e) => setRows((rs) => rs.map((x) => (x.id === r.id ? { ...x, effect: e.target.value } : x)))} /></td>
                    <td><input className="form-control form-control-sm" type="number" step="any" value={r.low} onChange={(e) => setRows((rs) => rs.map((x) => (x.id === r.id ? { ...x, low: e.target.value } : x)))} /></td>
                    <td><input className="form-control form-control-sm" type="number" step="any" value={r.high} onChange={(e) => setRows((rs) => rs.map((x) => (x.id === r.id ? { ...x, high: e.target.value } : x)))} /></td>
                    <td><button type="button" className="btn btn-sm btn-link text-danger p-0" aria-label="Remove study" onClick={() => setRows((rs) => rs.filter((x) => x.id !== r.id))}><i className="bi bi-x-lg" /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {flash && <div className="small text-success mt-2"><i className="bi bi-check2 me-1" />{flash}</div>}
        </div>
      </div>

      {!result ? (
        <div className="alert alert-light border small mb-0">
          Enter at least <strong>2 studies</strong> with valid {measure} and 95% CI bounds (or click <strong>Load example</strong>) to compute DerSimonian–Laird random-effects synthesis, forest plot, and funnel plot.
        </div>
      ) : (
        <>
          <div className="row g-2">
            <div className="col-md-4"><div className="card shadow-sm h-100"><div className="card-body py-2 px-3 small">
              <div className="text-body-secondary">Random-effects {measure}</div>
              <div className="fs-5 fw-bold text-primary">{result.random.est.toFixed(2)}</div>
              <div>95% CI: {result.random.lo.toFixed(2)} – {result.random.hi.toFixed(2)} · p = {fmtP(result.random.p)}</div>
            </div></div></div>
            <div className="col-md-4"><div className="card shadow-sm h-100"><div className="card-body py-2 px-3 small">
              <div className="text-body-secondary">Fixed-effect {measure}</div>
              <div className="fs-5 fw-bold">{result.fixed.est.toFixed(2)}</div>
              <div>95% CI: {result.fixed.lo.toFixed(2)} – {result.fixed.hi.toFixed(2)} · p = {fmtP(result.fixed.p)}</div>
            </div></div></div>
            <div className="col-md-4"><div className="card shadow-sm h-100"><div className="card-body py-2 px-3 small">
              <div className="text-body-secondary">Heterogeneity</div>
              <div className="fs-5 fw-bold">I² = {result.I2}%</div>
              <div>Q = {result.Q.toFixed(2)} (df = {result.df}) · τ² = {result.tau2.toFixed(4)}</div>
            </div></div></div>
          </div>

          <div className="row g-3">
            <div className="col-lg-8">
              <div className="card shadow-sm h-100">
                <div className="card-header py-2 d-flex flex-wrap align-items-center gap-2 small">
                  <strong>Forest plot</strong>
                  <button type="button" className="btn btn-primary btn-sm py-0 px-2 ms-auto" onClick={sendForestToPaper}><i className="bi bi-send me-1" />Send to Paper Results</button>
                  <button type="button" className="btn btn-outline-secondary btn-sm py-0 px-2" onClick={() => downloadSvg(forestSvg, "forest-plot.svg")}><i className="bi bi-download me-1" />SVG</button>
                </div>
                <div className="card-body p-2 overflow-auto" dangerouslySetInnerHTML={{ __html: forestSvg }} />
              </div>
            </div>
            <div className="col-lg-4">
              <div className="card shadow-sm h-100">
                <div className="card-header py-2 d-flex align-items-center gap-2 small">
                  <strong>Funnel plot</strong>
                  <button type="button" className="btn btn-outline-secondary btn-sm py-0 px-2 ms-auto" onClick={() => downloadSvg(funnelSvg, "funnel-plot.svg")}><i className="bi bi-download me-1" />SVG</button>
                </div>
                <div className="card-body p-2 overflow-auto" dangerouslySetInnerHTML={{ __html: funnelSvg }} />
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
