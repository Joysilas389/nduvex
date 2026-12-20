import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useState } from "react";
import type { ColumnModel, DatasetProfile } from "../types";
import { int, num, pct } from "../format";
import { TipRows, useTooltip } from "./charts/Tooltip";

/** A model's typical miss, in words a reader can use. */
export function missText(m: ColumnModel, e: number): string {
  if (m.kind === "label") return `gives the true label ${pct(Math.max(0, 1 - e), 0)} probability`;
  if (m.log_scale) return e < Math.LN2 ? `off by ${pct(Math.expm1(e), 1)}` : `off by a factor of ${Math.exp(e) >= 100 ? int(Math.exp(e)) : num(Math.exp(e), 2)}`;
  return `off by ${num(e)}`;
}

/** What the model reads, as a short phrase. */
export function fromText(m: ColumnModel, k = 3): string {
  const f = m.features.slice(0, k).map(([n]) => n);
  return f.join(", ") + (m.features.length > k ? ` and ${m.features.length - k} more` : "");
}

/**
 * Masked-cell prediction: each column is hidden in turn and guessed from the
 * rest of its row, like a masked word guessed from its sentence. Shows how
 * much better than knowing nothing each guess is, which values disagree with
 * their row beyond chance, and estimates for missing cells.
 */
export function ModelsCard({ p, openFinding }: { p: DatasetProfile; openFinding: (id: string) => void }) {
  const models = p.discovery?.models ?? [];
  const reduce = useReducedMotion();
  const { show, hide, node } = useTooltip();
  const first = models.find((m) => m.significant) ?? models.find((m) => m.suggestions.length > 0) ?? null;
  const [open, setOpen] = useState<string | null>(first?.column ?? null);
  if (models.length === 0) return null;
  return (
    <div className="card shadow-sm">
      <div className="card-header bg-body d-flex flex-wrap justify-content-between align-items-center gap-2">
        <h3 className="h6 mb-0 fw-semibold">Each value read against the rest of its row</h3>
        <small className="text-body-secondary">A column is hidden and guessed from the others, on rows the model never trained on</small>
      </div>
      <div className="card-body pb-2">
        <div className="legend mb-2" aria-hidden>
          <span className="legend-item"><i className="swatch" style={{ background: "var(--series-3)" }} />Typical miss of the model</span>
          <span className="legend-item"><i className="swatch" style={{ background: "var(--status-neutral)" }} />Typical miss when guessing the median or most common value</span>
        </div>
        <div className="chart position-relative" onPointerLeave={hide}>
          <div className="list-group list-group-flush">
            {models.map((m, i) => {
              const on = m.column === open;
              const scale = Math.max(m.baseline_error, m.model_error, 1e-12);
              const tip = (
                <TipRows
                  title={`${m.column} from ${fromText(m, 4)}`}
                  rows={[
                    ["Model", missText(m, m.model_error)],
                    ["Knowing nothing", missText(m, m.baseline_error)],
                    ["Rows where the model is closer", pct(m.beats_baseline)],
                    ["Rows scored", int(m.scored_rows)],
                  ]}
                />
              );
              return (
                <div key={m.column}>
                <button type="button" aria-expanded={on} className={`list-group-item list-group-item-action px-2 relation-row w-100 text-start${on ? " bg-body-tertiary" : ""}`} onClick={() => setOpen(on ? null : m.column)} onPointerMove={(e) => show(e, tip)} onFocus={(e) => show(e, tip)} onBlur={hide}>
                  <div className="d-flex flex-wrap align-items-center gap-2 mb-1">
                    <span className="fw-semibold text-break">{m.column}</span>
                    <span className="small text-body-secondary text-break flex-grow-1">from {fromText(m)}</span>
                    {m.significant && <span className="badge bg-warning-subtle text-warning-emphasis border border-warning-subtle">{int(m.beyond)} disagree with their row</span>}
                    {m.suggestions.length > 0 && <span className="badge bg-info-subtle text-info-emphasis border border-info-subtle">{int(m.missing_cells)} missing can be estimated</span>}
                    <i className={`bi bi-chevron-${on ? "up" : "down"} text-body-secondary`} />
                  </div>
                  <div className="relation-bars">
                    {[[m.model_error, "var(--series-3)"], [m.baseline_error, "var(--status-neutral)"]].map(([v, c], j) => (
                      <div key={j} className="relation-track">
                        <motion.span style={{ background: c as string, originX: 0 }} initial={reduce ? false : { scaleX: 0 }} animate={{ scaleX: Math.max(0.01, Math.min(1, (v as number) / scale)) }} transition={{ duration: 0.5, delay: reduce ? 0 : 0.04 * i }} />
                      </div>
                    ))}
                  </div>
                </button>
                <AnimatePresence initial={false}>
                  {on && (
                    <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.25 }} style={{ overflow: "hidden" }} onPointerMove={(e) => { e.stopPropagation(); hide(); }}>
                      <ModelDetail m={m} p={p} openFinding={openFinding} />
                    </motion.div>
                  )}
                </AnimatePresence>
                </div>
              );
            })}
          </div>
          {node}
        </div>
      </div>
    </div>
  );
}

function ModelDetail({ m, p, openFinding }: { m: ColumnModel; p: DatasetProfile; openFinding: (id: string) => void }) {
  const f = p.findings.find((x) => x.method.id === "consistency.row_model" && x.variables[0] === m.column);
  const maxShare = Math.max(...m.features.map(([, s]) => s), 1e-9);
  return (
    <div className="border rounded bg-body my-2 p-3">
      <div className="row g-4">
        <div className="col-lg-4">
          <h4 className="small text-uppercase fw-semibold text-body-secondary mb-2">What the guess for {m.column} relies on</h4>
          <div className="d-grid gap-1">
            {m.features.slice(0, 8).map(([n, s]) => (
              <div key={n} className="d-grid align-items-center gap-2 small" style={{ gridTemplateColumns: "minmax(70px, 40%) 1fr 44px" }}>
                <span className="text-truncate" title={n}>{n}</span>
                <span className="relation-track"><span style={{ background: "var(--series-3)", transform: `scaleX(${s / maxShare})`, transformOrigin: "left" }} /></span>
                <span className="num text-end text-body-secondary">{pct(s, 0)}</span>
              </div>
            ))}
          </div>
          <p className="small text-body-secondary mt-2 mb-0">
            A value is flagged only when {m.kind === "label" ? <>its row gives it less than {pct(Math.max(0, 1 - m.threshold), 2)} probability</> : <>it is {missText(m, m.threshold)} or more</>}. That line comes from the tail of misses on {int(m.calibration_rows)} held-out rows, set so that chance alone would flag a single cell in fewer than one file in a thousand.
          </p>
        </div>
        <div className="col-lg-8 d-grid gap-3">
          {m.disagreements.length > 0 && (
            <div>
              <h4 className="small text-uppercase fw-semibold text-body-secondary mb-2">{m.significant ? `Values that disagree with their row (${int(m.beyond)})` : "Largest misses (within chance)"}</h4>
              <div className="table-responsive">
                <table className="table table-sm small align-middle mb-0">
                  <thead><tr><th>Row</th><th>Recorded</th><th>The row suggests</th></tr></thead>
                  <tbody>
                    {m.disagreements.slice(0, 10).map((d) => {
                      const beyond = d.error === null || d.error > m.threshold;
                      return (
                        <tr key={d.row} className={beyond ? "" : "text-body-secondary"}>
                          <td className="num">{int(d.row + 1)}</td>
                          <td className="font-monospace">{beyond && <i className="bi bi-exclamation-diamond-fill me-1" style={{ color: "var(--status-serious)" }} aria-label="beyond chance" />}{d.value}</td>
                          <td className="font-monospace">{d.predicted}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {m.suggestions.length > 0 && (
            <div>
              <h4 className="small text-uppercase fw-semibold text-body-secondary mb-2">Estimates for missing cells ({int(m.missing_cells)} missing)</h4>
              <div className="table-responsive">
                <table className="table table-sm small align-middle mb-0">
                  <thead><tr><th>Row</th><th>Estimate</th><th>{m.kind === "label" ? "Probability" : "Range (95% of ordinary rows)"}</th></tr></thead>
                  <tbody>
                    {m.suggestions.slice(0, 10).map((s) => (
                      <tr key={s.row}>
                        <td className="num">{int(s.row + 1)}</td>
                        <td className="font-monospace">{s.predicted}</td>
                        <td className="num">{s.probability !== null ? pct(s.probability, 0) : `${num(s.low)} – ${num(s.high)}`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="small text-body-secondary mt-1 mb-0"><i className="bi bi-shield-lock me-1" />Estimates are shown, never written into the data.</p>
            </div>
          )}
          {m.gaps_by_design && <p className="small mb-0"><i className="bi bi-info-circle me-1 text-body-secondary" />Its {int(m.missing_cells)} missing cells are missing by design ({m.gaps_by_design}), so nothing is estimated for them.</p>}
          {m.disagreements.length === 0 && m.suggestions.length === 0 && !m.gaps_by_design && <p className="small text-body-secondary mb-0">Every value of {m.column} agrees with its row, and none is missing.</p>}
          {f && <div><button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => openFinding(f.id)}>Open the evidence</button></div>}
        </div>
      </div>
    </div>
  );
}
