import { useMemo, useState } from "react";
import { useProject } from "../../project/store";

const TRIPOD_ITEMS = [
  "Prediction model purpose, target population & intended clinical use defined",
  "Training / validation / external test split separated before preprocessing",
  "Outcome definition, horizon (e.g. 30-day) & blind assessment described",
  "Missing data handling reported separately for train and test sets",
  "Discrimination (AUROC) AND calibration (slope/intercept/plot) reported",
  "Decision-curve or clinical-utility threshold justified",
  "Subgroup fairness checked (sex, age, site, ethnicity where appropriate)",
  "Code, model card & limitations / failure modes documented",
];

export function MlEvalTool() {
  const { publishAsset, sendAssetToPaper } = useProject();
  const [tp, setTp] = useState(112);
  const [fp, setFp] = useState(34);
  const [fn, setFn] = useState(28);
  const [tn, setTn] = useState(326);
  const [ticks, setTicks] = useState<Record<number, boolean>>({});

  const m = useMemo(() => {
    const N = tp + fp + fn + tn;
    const sens = tp + fn ? tp / (tp + fn) : 0;
    const spec = tn + fp ? tn / (tn + fp) : 0;
    const ppv = tp + fp ? tp / (tp + fp) : 0;
    const npv = tn + fn ? tn / (tn + fn) : 0;
    const f1 = ppv + sens ? (2 * ppv * sens) / (ppv + sens) : 0;
    const balAcc = (sens + spec) / 2;
    const youden = sens + spec - 1;
    const acc = N ? (tp + tn) / N : 0;
    const denom = Math.sqrt((tp + fp) * (tp + fn) * (tn + fp) * (tn + fn));
    const mcc = denom ? (tp * tn - fp * fn) / denom : 0;
    const nns = ppv > 0 ? 1 / ppv : Infinity;
    const prev = N ? (tp + fn) / N : 0;
    return { N, sens, spec, ppv, npv, f1, balAcc, youden, acc, mcc, nns, prev };
  }, [tp, fp, fn, tn]);

  const sendSummary = () => {
    const done = Object.values(ticks).filter(Boolean).length;
    const text = [
      `Clinical AI/ML Model Evaluation (N = ${m.N}, prevalence ${(m.prev * 100).toFixed(1)}%)`,
      `- Confusion matrix: TP=${tp}, FP=${fp}, FN=${fn}, TN=${tn}`,
      `- Sensitivity (Recall): ${(m.sens * 100).toFixed(1)}% | Specificity: ${(m.spec * 100).toFixed(1)}%`,
      `- PPV (Precision): ${(m.ppv * 100).toFixed(1)}% | NPV: ${(m.npv * 100).toFixed(1)}%`,
      `- F1-score: ${m.f1.toFixed(3)} | Balanced Accuracy: ${(m.balAcc * 100).toFixed(1)}% | MCC: ${m.mcc.toFixed(3)}`,
      `- Youden's J: ${m.youden.toFixed(3)} | Number Needed to Screen (1/PPV): ${Number.isFinite(m.nns) ? m.nns.toFixed(1) : "—"}`,
      `- TRIPOD+AI checklist progress: ${done}/${TRIPOD_ITEMS.length} items ticked`,
    ].join("\n");
    const asset = publishAsset({
      kind: "stat_snippet",
      title: "Clinical AI/ML evaluation summary",
      caption: `F1 ${m.f1.toFixed(3)}, MCC ${m.mcc.toFixed(3)}, balanced acc ${(m.balAcc * 100).toFixed(1)}%.`,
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
          <span><i className="bi bi-cpu me-1 text-primary" />Clinical AI / ML Confusion Matrix &amp; TRIPOD+AI Evaluator</span>
          <button type="button" className="btn btn-primary btn-sm" onClick={sendSummary}><i className="bi bi-robot me-1" />Send to Paper</button>
        </div>
        <div className="card-body">
          <p className="small text-body-secondary mb-3">No dataset required. Enter binary classification counts at your chosen operating threshold — ideal alongside the new <code>clinical_ai_ml.csv</code> sample cohort.</p>
          <div className="row g-3 align-items-center">
            <div className="col-md-5">
              <div className="row g-2 small">
                <div className="col-6"><label className="form-label mb-1 fw-semibold text-success">True Positives (TP)</label><input type="number" min={0} className="form-control form-control-sm" value={tp} onChange={(e) => setTp(Math.max(0, Number(e.target.value) || 0))} /></div>
                <div className="col-6"><label className="form-label mb-1 fw-semibold text-warning">False Positives (FP)</label><input type="number" min={0} className="form-control form-control-sm" value={fp} onChange={(e) => setFp(Math.max(0, Number(e.target.value) || 0))} /></div>
                <div className="col-6"><label className="form-label mb-1 fw-semibold text-danger">False Negatives (FN)</label><input type="number" min={0} className="form-control form-control-sm" value={fn} onChange={(e) => setFn(Math.max(0, Number(e.target.value) || 0))} /></div>
                <div className="col-6"><label className="form-label mb-1 fw-semibold text-primary">True Negatives (TN)</label><input type="number" min={0} className="form-control form-control-sm" value={tn} onChange={(e) => setTn(Math.max(0, Number(e.target.value) || 0))} /></div>
              </div>
            </div>
            <div className="col-md-7">
              <div className="row g-2 text-center small">
                {[
                  ["Sensitivity", `${(m.sens * 100).toFixed(1)}%`],
                  ["Specificity", `${(m.spec * 100).toFixed(1)}%`],
                  ["F1-score", m.f1.toFixed(3)],
                  ["MCC", m.mcc.toFixed(3)],
                  ["Balanced Acc", `${(m.balAcc * 100).toFixed(1)}%`],
                  ["Youden’s J", m.youden.toFixed(3)],
                  ["PPV (Prec)", `${(m.ppv * 100).toFixed(1)}%`],
                  ["NNS (1/PPV)", Number.isFinite(m.nns) ? m.nns.toFixed(1) : "—"],
                ].map(([lbl, val]) => (
                  <div key={lbl} className="col-6 col-sm-3">
                    <div className="border rounded p-2 bg-body-tertiary">
                      <div className="text-body-secondary" style={{ fontSize: ".7rem" }}>{lbl}</div>
                      <div className="fw-bold fs-6">{val}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="card nd-card">
        <div className="card-header fw-semibold d-flex align-items-center justify-content-between">
          <span><i className="bi bi-check2-square me-1 text-success" />TRIPOD+AI Reporting Checklist</span>
          <span className="badge text-bg-light border">{Object.values(ticks).filter(Boolean).length} / {TRIPOD_ITEMS.length}</span>
        </div>
        <div className="card-body small">
          <div className="d-grid gap-2">
            {TRIPOD_ITEMS.map((item, idx) => (
              <label key={idx} className="form-check d-flex align-items-start gap-2 mb-0">
                <input className="form-check-input mt-1" type="checkbox" checked={!!ticks[idx]} onChange={(e) => setTicks((t) => ({ ...t, [idx]: e.target.checked }))} />
                <span>{item}</span>
              </label>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
