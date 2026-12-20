import { motion, useReducedMotion } from "motion/react";
import type { AnomalyReport, DatasetProfile, Relationship } from "../types";
import { int, num, pct } from "../format";
import { TipRows, ticks, useTooltip, useWidth } from "./charts/Tooltip";
import { relFinding } from "./ColumnsView";
import { ModelsCard } from "./ModelsCard";

const KIND_LABEL: Record<Relationship["kind"], string> = {
  copy: "Copy",
  identity: "Formula",
  order: "Order",
  determines: "Dependency",
  missing_depends_on: "Missingness",
  shifts_with: "Group difference",
};

const SECTIONS: { title: string; note: string; kinds: Relationship["kind"][] }[] = [
  { title: "Rules the data follows", note: "Found by searching formulas, copies, orders and dependencies; kept only when they beat random pairing of rows", kinds: ["copy", "identity", "order", "determines"] },
  { title: "What missing values depend on", note: "Tested against every other column", kinds: ["missing_depends_on"] },
  { title: "Differences between groups", note: "Numbers whose distribution changes with a label", kinds: ["shifts_with"] },
];

export function StructureView({ p, openFinding }: { p: DatasetProfile; openFinding: (id: string) => void }) {
  const d = p.discovery;
  if (!d) return <div className="alert alert-secondary">This profile has no discovery results.</div>;
  return (
    <div className="d-grid gap-3">
      {SECTIONS.map((s) => {
        const rels = d.relationships.filter((r) => s.kinds.includes(r.kind));
        if (rels.length === 0) return null;
        return <RelationCard key={s.title} title={s.title} note={s.note} rels={rels} p={p} openFinding={openFinding} />;
      })}
      {d.relationships.length === 0 && <div className="alert alert-secondary mb-0">No relationship between columns held beyond chance.</div>}
      <ModelsCard p={p} openFinding={openFinding} />
      <div className="row g-3">
        <div className="col-xl-7">{d.anomalies ? <AnomalyCard a={d.anomalies} p={p} openFinding={openFinding} /> : null}</div>
        <div className="col-xl-5">
          <div className="card shadow-sm h-100">
            <div className="card-header bg-body d-flex flex-wrap justify-content-between gap-2"><h3 className="h6 mb-0 fw-semibold">Columns that move together</h3><small className="text-body-secondary">Cut where correlation stops being significant</small></div>
            {d.groups.length === 0 ? <div className="card-body text-body-secondary">No group of columns moves together beyond chance.</div> : (
              <ul className="list-group list-group-flush">
                {d.groups.map((g, i) => (
                  <li key={i} className="list-group-item">
                    <div className="d-flex justify-content-between small text-body-secondary mb-1"><span>Group {i + 1} · {g.columns.length} columns</span><span className="num">average |ρ| {num(g.mean_abs_rho, 2)}</span></div>
                    <div className="d-flex flex-wrap gap-1">{g.columns.slice(0, 12).map((c) => <span key={c} className="badge bg-body-secondary text-body border fw-normal">{c}</span>)}{g.columns.length > 12 && <span className="badge text-body-secondary fw-normal">+{g.columns.length - 12} more</span>}</div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function RelationCard({ title, note, rels, p, openFinding }: { title: string; note: string; rels: Relationship[]; p: DatasetProfile; openFinding: (id: string) => void }) {
  const reduce = useReducedMotion();
  const { show, hide, node } = useTooltip();
  const share = rels[0].kind === "missing_depends_on" || rels[0].kind === "shifts_with";
  return (
    <div className="card shadow-sm">
      <div className="card-header bg-body d-flex flex-wrap justify-content-between align-items-center gap-2">
        <h3 className="h6 mb-0 fw-semibold">{title}</h3>
        <small className="text-body-secondary">{note}</small>
      </div>
      <div className="card-body pb-2">
        <div className="legend mb-2" aria-hidden>
          <span className="legend-item"><i className="swatch" style={{ background: "var(--series-1)" }} />{share ? "Strength in the data" : "Rows where it holds"}</span>
          <span className="legend-item"><i className="swatch" style={{ background: "var(--status-neutral)" }} />Same with rows paired at random</span>
        </div>
        <div className="chart position-relative" onPointerLeave={hide}>
          <div className="list-group list-group-flush">
            {rels.map((r, i) => {
              const f = relFinding(p, r);
              const tip = (
                <TipRows
                  title={r.statement}
                  rows={[
                    [share ? "Strength" : "Holds on", share ? num(r.holds, 3) : pct(r.holds)],
                    ["By chance", share ? num(r.null_holds, 3) : pct(r.null_holds)],
                    ...(share ? [] : ([["Rows checked", int(r.checked_rows)], ["Rows that break it", int(r.violations)]] as [string, string][])),
                  ]}
                />
              );
              const scale = share ? Math.max(...rels.map((x) => x.holds), 1e-9) : 1;
              return (
                <div key={i} className="list-group-item px-0 relation-row" tabIndex={0} onPointerMove={(e) => show(e, tip)} onFocus={(e) => show(e, tip)} onBlur={hide}>
                  <div className="d-flex flex-wrap align-items-center gap-2 mb-1">
                    <span className="badge bg-body-secondary text-body-secondary border fw-normal">{KIND_LABEL[r.kind]}</span>
                    <span className="fw-semibold font-monospace small text-break flex-grow-1">{r.statement}</span>
                    {r.violations > 0 && <span className="badge bg-warning-subtle text-warning-emphasis border border-warning-subtle">{int(r.violations)} rows break it</span>}
                    {f && <button type="button" className="btn btn-sm btn-outline-secondary py-0" onClick={() => openFinding(f.id)}>Evidence</button>}
                  </div>
                  <div className="relation-bars">
                    {[[r.holds, "var(--series-1)"], [r.null_holds, "var(--status-neutral)"]].map(([v, c], j) => (
                      <div key={j} className="relation-track">
                        <motion.span style={{ background: c as string, originX: 0 }} initial={reduce ? false : { scaleX: 0 }} animate={{ scaleX: Math.max(0, Math.min(1, (v as number) / scale)) }} transition={{ duration: 0.5, delay: reduce ? 0 : 0.05 * i }} />
                      </div>
                    ))}
                  </div>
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

function AnomalyCard({ a, p, openFinding }: { a: AnomalyReport; p: DatasetProfile; openFinding: (id: string) => void }) {
  const reduce = useReducedMotion();
  const [ref, w] = useWidth<HTMLDivElement>();
  const { show, hide, node } = useTooltip();
  const f = p.findings.find((x) => x.method.id === "anomaly.isolation_forest");
  const bins = a.histogram.length;
  const firstPos = a.histogram.findIndex((c) => c > 0);
  const lastRevPos = [...a.histogram].reverse().findIndex((c) => c > 0);
  let lo = firstPos === -1 ? 0 : firstPos;
  let hi = lastRevPos === -1 ? Math.max(0, bins - 1) : bins - 1 - lastRevPos;
  const tbin = Math.floor(a.threshold * bins);
  lo = Math.max(0, Math.min(lo, tbin) - 1);
  hi = Math.min(Math.max(0, bins - 1), Math.max(hi, tbin) + 1);
  const shown = a.histogram.slice(lo, hi + 1);
  const max = Math.max(...shown, 1);
  const H = 170, padL = 44, padB = 26, padT = 10;
  const W = Math.max(w, 260);
  const bw = (W - padL - 8) / shown.length;
  const x0 = lo / bins, x1 = (hi + 1) / bins;
  const xs = (v: number) => padL + ((v - x0) / (x1 - x0)) * (W - padL - 8);
  const ys = (c: number) => padT + (1 - Math.sqrt(c / max)) * (H - padT - padB);
  const yt = ticks(0, max, 3).filter((t) => t > 0);
  return (
    <div className="card shadow-sm h-100">
      <div className="card-header bg-body d-flex flex-wrap justify-content-between align-items-center gap-2">
        <h3 className="h6 mb-0 fw-semibold">Rows that stand apart</h3>
        <small className="text-body-secondary">Isolation forest on {a.features.length} columns, threshold learned from a shuffled copy</small>
      </div>
      <div className="card-body">
        <div className="legend mb-2" aria-hidden>
          <span className="legend-item"><i className="swatch" style={{ background: "var(--series-1)" }} />Rows within the threshold</span>
          <span className="legend-item"><i className="swatch" style={{ background: "var(--status-critical)" }} />Rows above it ({int(a.above)})</span>
        </div>
        <div ref={ref} className="chart position-relative" onPointerLeave={hide}>
          <svg width={W} height={H} role="img" aria-label={`Score distribution of ${int(a.scored_rows)} rows; ${int(a.above)} above the learned threshold ${num(a.threshold, 3)}`}>
            {yt.map((t) => (
              <g key={t} className="axis">
                <line x1={padL} x2={W - 8} y1={ys(t)} y2={ys(t)} stroke="var(--grid)" />
                <text x={padL - 6} y={ys(t) + 4} textAnchor="end">{int(t)}</text>
              </g>
            ))}
            {shown.map((c, i) => {
              const b = lo + i;
              const v0 = b / bins;
              const above = v0 >= a.threshold;
              const h = c > 0 ? H - padB - ys(c) : 0;
              return (
                <g key={b}>
                  <motion.rect x={padL + i * bw + 1} width={Math.max(1, bw - 2)} y={H - padB - h} height={h} rx={Math.min(4, bw / 3)} fill={above ? "var(--status-critical)" : "var(--series-1)"} initial={reduce ? false : { scaleY: 0 }} animate={{ scaleY: 1 }} style={{ originY: 1, transformBox: "fill-box" }} transition={{ duration: 0.4, delay: reduce ? 0 : i * 0.01 }} />
                  <rect x={padL + i * bw} width={bw} y={padT} height={H - padT - padB} fill="transparent" onPointerMove={(e) => show(e, <TipRows title={`Score ${num(v0, 2)}–${num((b + 1) / bins, 2)}`} rows={[["Rows", int(c)]]} />)} />
                </g>
              );
            })}
            <line x1={xs(a.threshold)} x2={xs(a.threshold)} y1={padT} y2={H - padB} stroke="var(--bs-body-color)" strokeDasharray="4 3" strokeWidth={1.5} />
            <g className="axis">
              <text x={Math.min(xs(a.threshold) + 4, W - 150)} y={padT + 10}>learned threshold {num(a.threshold, 3)}</text>
              {ticks(x0, x1, 5).map((t) => (
                <text key={t} x={xs(t)} y={H - 8} textAnchor="middle">{num(t, 2)}</text>
              ))}
            </g>
          </svg>
          {node}
        </div>
        <p className="small text-body-secondary mt-1 mb-3">Height is on a square-root scale so the few high-scoring rows stay visible. Score: how quickly a row is isolated by random splits (higher = more unusual).</p>
        {a.top.length > 0 && (
          <div className="table-responsive">
            <table className="table table-sm align-middle small mb-0">
              <thead><tr><th>Row</th><th className="text-end">Score</th><th>What sets it apart</th></tr></thead>
              <tbody>
                {a.top.slice(0, 10).map((t) => (
                  <tr key={t.row} className={t.score > a.threshold ? "" : "text-body-secondary"}>
                    <td className="num">{int(t.row + 1)}</td>
                    <td className="num text-end">{num(t.score, 3)}</td>
                    <td>{t.drivers.map((dr) => <span key={dr.column} className="d-inline-block me-2"><b className="fw-semibold">{dr.column}</b> = <span className="font-monospace">{dr.value}</span> <span className="text-body-tertiary">(typical {dr.typical})</span></span>)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {f && <button type="button" className="btn btn-sm btn-outline-secondary mt-3" onClick={() => openFinding(f.id)}>Open the evidence</button>}
      </div>
    </div>
  );
}
