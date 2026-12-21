import { useMemo, useState } from "react";
import { useProject } from "../../project/store";

function wilson(k: number, n: number): [number, number] {
  if (n <= 0) return [0, 0];
  const z = 1.959963984540054;
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const h = (z * Math.sqrt((p * (1 - p) + (z * z) / (4 * n)) / n)) / d;
  return [Math.max(0, c - h) * 100, Math.min(1, c + h) * 100];
}

const fmtPct = (v: number) => `${v.toFixed(1)}%`;
const fmtNum = (v: number, dp = 2) => (Number.isFinite(v) ? v.toFixed(dp) : "—");

export function EpiCalcTool() {
  const { publishAsset, sendAssetToPaper } = useProject();
  const [a, setA] = useState(85);
  const [b, setB] = useState(15);
  const [c, setC] = useState(20);
  const [d, setD] = useState(180);

  const [ev1, setEv1] = useState(42);
  const [py1, setPy1] = useState(1250);
  const [ev0, setEv0] = useState(24);
  const [py0, setPy0] = useState(1400);

  const res = useMemo(() => {
    const n1 = a + b;
    const n0 = c + d;
    const dis = a + c;
    const nodis = b + d;
    const N = n1 + n0;

    // Diagnostic accuracy (Wilson 95% CI)
    const sens = dis ? (a / dis) * 100 : 0;
    const sensCi = wilson(a, dis);
    const spec = nodis ? (d / nodis) * 100 : 0;
    const specCi = wilson(d, nodis);
    const ppv = n1 ? (a / n1) * 100 : 0;
    const ppvCi = wilson(a, n1);
    const npv = n0 ? (d / n0) * 100 : 0;
    const npvCi = wilson(d, n0);
    const acc = N ? ((a + d) / N) * 100 : 0;
    const prev = N ? (dis / N) * 100 : 0;
    const lrPos = spec < 100 ? (sens / 100) / (1 - spec / 100) : Infinity;
    const lrNeg = spec > 0 ? (1 - sens / 100) / (spec / 100) : Infinity;

    // Cohort / RCT 2x2 effect measures (Wald 95% CI)
    const r1 = n1 ? a / n1 : 0;
    const r0 = n0 ? c / n0 : 0;
    const rr = r0 > 0 ? r1 / r0 : Infinity;
    const lnRrSe = a > 0 && c > 0 && n1 > 0 && n0 > 0 ? Math.sqrt((1 - r1) / a + (1 - r0) / c) : NaN;
    const rrLo = Number.isFinite(lnRrSe) ? Math.exp(Math.log(rr) - 1.96 * lnRrSe) : NaN;
    const rrHi = Number.isFinite(lnRrSe) ? Math.exp(Math.log(rr) + 1.96 * lnRrSe) : NaN;

    const or = b > 0 && c > 0 ? (a * d) / (b * c) : Infinity;
    const lnOrSe = a > 0 && b > 0 && c > 0 && d > 0 ? Math.sqrt(1 / a + 1 / b + 1 / c + 1 / d) : NaN;
    const orLo = Number.isFinite(lnOrSe) ? Math.exp(Math.log(or) - 1.96 * lnOrSe) : NaN;
    const orHi = Number.isFinite(lnOrSe) ? Math.exp(Math.log(or) + 1.96 * lnOrSe) : NaN;

    const rd = (r1 - r0) * 100;
    const nnt = rd !== 0 ? 100 / Math.abs(rd) : Infinity;
    const afe = rr > 1 && Number.isFinite(rr) ? ((rr - 1) / rr) * 100 : 0;

    // Person-time incidence rates (Byar approx 95% CI)
    const ir1 = py1 > 0 ? (ev1 / py1) * 1000 : 0;
    const ir0 = py0 > 0 ? (ev0 / py0) * 1000 : 0;
    const irr = ir0 > 0 ? ir1 / ir0 : Infinity;
    const lnIrrSe = ev1 > 0 && ev0 > 0 ? Math.sqrt(1 / ev1 + 1 / ev0) : NaN;
    const irrLo = Number.isFinite(lnIrrSe) ? Math.exp(Math.log(irr) - 1.96 * lnIrrSe) : NaN;
    const irrHi = Number.isFinite(lnIrrSe) ? Math.exp(Math.log(irr) + 1.96 * lnIrrSe) : NaN;

    return { N, sens, sensCi, spec, specCi, ppv, ppvCi, npv, npvCi, acc, prev, lrPos, lrNeg, r1, r0, rr, rrLo, rrHi, or, orLo, orHi, rd, nnt, afe, ir1, ir0, irr, irrLo, irrHi };
  }, [a, b, c, d, ev1, py1, ev0, py0]);

  const sendSummary = () => {
    const text = [
      `Epidemiological 2×2 Summary (N = ${res.N})`,
      `- Sensitivity: ${fmtPct(res.sens)} (95% CI ${res.sensCi[0].toFixed(1)}–${res.sensCi[1].toFixed(1)}%)`,
      `- Specificity: ${fmtPct(res.spec)} (95% CI ${res.specCi[0].toFixed(1)}–${res.specCi[1].toFixed(1)}%)`,
      `- PPV: ${fmtPct(res.ppv)} | NPV: ${fmtPct(res.npv)} | LR+: ${fmtNum(res.lrPos)} | LR-: ${fmtNum(res.lrNeg)}`,
      `- Risk Ratio (RR): ${fmtNum(res.rr)} (95% CI ${fmtNum(res.rrLo)}–${fmtNum(res.rrHi)})`,
      `- Odds Ratio (OR): ${fmtNum(res.or)} (95% CI ${fmtNum(res.orLo)}–${fmtNum(res.orHi)})`,
      `- Risk Difference: ${res.rd.toFixed(1)} pp | NNT/NNH: ${fmtNum(res.nnt, 1)}`,
      `- Incidence Rate Ratio (IRR): ${fmtNum(res.irr)} (95% CI ${fmtNum(res.irrLo)}–${fmtNum(res.irrHi)}) per 1,000 person-years`,
    ].join("\n");
    const asset = publishAsset({
      kind: "stat_snippet",
      title: "Epi 2×2 & person-time estimates",
      caption: `Wilson & Wald 95% CIs (N = ${res.N}).`,
      sourceStudio: "analyse",
      targetSection: "Results",
      text,
    });
    if (asset) sendAssetToPaper(asset.id, "Results", asset.caption);
  };

  return (
    <div className="d-grid gap-3">
      <div className="card nd-card">
        <div className="card-header fw-semibold d-flex flex-wrap align-items-center justify-content-between gap-2">
          <span><i className="bi bi-calculator me-1 text-primary" />2×2 Epidemiology &amp; Diagnostic Accuracy Calculator</span>
          <button type="button" className="btn btn-primary btn-sm" onClick={sendSummary}><i className="bi bi-robot me-1" />Send to Paper</button>
        </div>
        <div className="card-body">
          <p className="small text-body-secondary mb-3">No dataset required. Enter counts for a diagnostic test (Test+ / Test− vs Disease+ / Disease−) or cohort exposure (Exposed / Unexposed vs Event / No event).</p>
          <div className="table-responsive mb-3">
            <table className="table table-bordered table-sm text-center align-middle mb-0 small" style={{ maxWidth: 460 }}>
              <thead className="table-light">
                <tr><th /><th>Outcome / Disease +</th><th>Outcome / Disease −</th><th>Total</th></tr>
              </thead>
              <tbody>
                <tr>
                  <th className="table-light">Exposed / Test +</th>
                  <td><input type="number" min={0} className="form-control form-control-sm text-center" value={a} onChange={(e) => setA(Math.max(0, Number(e.target.value) || 0))} /></td>
                  <td><input type="number" min={0} className="form-control form-control-sm text-center" value={b} onChange={(e) => setB(Math.max(0, Number(e.target.value) || 0))} /></td>
                  <td className="fw-semibold">{a + b}</td>
                </tr>
                <tr>
                  <th className="table-light">Unexposed / Test −</th>
                  <td><input type="number" min={0} className="form-control form-control-sm text-center" value={c} onChange={(e) => setC(Math.max(0, Number(e.target.value) || 0))} /></td>
                  <td><input type="number" min={0} className="form-control form-control-sm text-center" value={d} onChange={(e) => setD(Math.max(0, Number(e.target.value) || 0))} /></td>
                  <td className="fw-semibold">{c + d}</td>
                </tr>
                <tr className="table-light">
                  <th>Total</th><td className="fw-semibold">{a + c}</td><td className="fw-semibold">{b + d}</td><td className="fw-bold">{res.N}</td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="row g-2 small">
            <div className="col-md-6">
              <div className="border rounded p-3 h-100">
                <div className="fw-semibold text-primary mb-2">Diagnostic Accuracy (Wilson 95% CI)</div>
                <div className="d-grid gap-1">
                  <div>Sensitivity: <strong>{fmtPct(res.sens)}</strong> ({res.sensCi[0].toFixed(1)}–{res.sensCi[1].toFixed(1)}%)</div>
                  <div>Specificity: <strong>{fmtPct(res.spec)}</strong> ({res.specCi[0].toFixed(1)}–{res.specCi[1].toFixed(1)}%)</div>
                  <div>PPV: <strong>{fmtPct(res.ppv)}</strong> ({res.ppvCi[0].toFixed(1)}–{res.ppvCi[1].toFixed(1)}%)</div>
                  <div>NPV: <strong>{fmtPct(res.npv)}</strong> ({res.npvCi[0].toFixed(1)}–{res.npvCi[1].toFixed(1)}%)</div>
                  <div>LR+: <strong>{fmtNum(res.lrPos)}</strong> · LR−: <strong>{fmtNum(res.lrNeg)}</strong> · Prev: <strong>{fmtPct(res.prev)}</strong></div>
                </div>
              </div>
            </div>
            <div className="col-md-6">
              <div className="border rounded p-3 h-100">
                <div className="fw-semibold text-success mb-2">Cohort / RCT Effect Measures (95% CI)</div>
                <div className="d-grid gap-1">
                  <div>Risk Ratio (RR): <strong>{fmtNum(res.rr)}</strong> ({fmtNum(res.rrLo)}–{fmtNum(res.rrHi)})</div>
                  <div>Odds Ratio (OR): <strong>{fmtNum(res.or)}</strong> ({fmtNum(res.orLo)}–{fmtNum(res.orHi)})</div>
                  <div>Risk Difference (RD): <strong>{res.rd.toFixed(1)} pp</strong> ({fmtPct(res.r1 * 100)} vs {fmtPct(res.r0 * 100)})</div>
                  <div>{res.rd >= 0 ? "NNH" : "NNT"}: <strong>{fmtNum(res.nnt, 1)}</strong></div>
                  <div>Attributable Fraction (exposed): <strong>{fmtPct(res.afe)}</strong></div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="card nd-card">
        <div className="card-header fw-semibold"><i className="bi bi-clock-history me-1 text-primary" />Incidence Rate &amp; Person-Time Ratio (IRR)</div>
        <div className="card-body">
          <div className="row g-2 mb-3 small">
            <div className="col-6 col-md-3"><label className="form-label mb-1">Exposed events</label><input type="number" min={0} className="form-control form-control-sm" value={ev1} onChange={(e) => setEv1(Math.max(0, Number(e.target.value) || 0))} /></div>
            <div className="col-6 col-md-3"><label className="form-label mb-1">Exposed person-years</label><input type="number" min={1} className="form-control form-control-sm" value={py1} onChange={(e) => setPy1(Math.max(1, Number(e.target.value) || 1))} /></div>
            <div className="col-6 col-md-3"><label className="form-label mb-1">Unexposed events</label><input type="number" min={0} className="form-control form-control-sm" value={ev0} onChange={(e) => setEv0(Math.max(0, Number(e.target.value) || 0))} /></div>
            <div className="col-6 col-md-3"><label className="form-label mb-1">Unexposed person-years</label><input type="number" min={1} className="form-control form-control-sm" value={py0} onChange={(e) => setPy0(Math.max(1, Number(e.target.value) || 1))} /></div>
          </div>
          <div className="d-flex flex-wrap gap-4 small">
            <div>IR (exposed): <strong>{res.ir1.toFixed(2)}</strong> / 1,000 PY</div>
            <div>IR (unexposed): <strong>{res.ir0.toFixed(2)}</strong> / 1,000 PY</div>
            <div>IRR: <strong>{fmtNum(res.irr)}</strong> (95% CI {fmtNum(res.irrLo)}–{fmtNum(res.irrHi)})</div>
          </div>
        </div>
      </div>
    </div>
  );
}
