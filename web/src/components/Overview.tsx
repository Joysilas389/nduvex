import { motion } from "motion/react";
import type { DatasetProfile, Status } from "../types";
import { FAMILIES, STATUS_LABEL, STATUS_ORDER, family, int, pct, type Family } from "../format";
import { KindsBar } from "./charts/KindsBar";
import { BarList } from "./charts/BarList";
import { StatusIcon } from "./Icons";

const fade = (d: number) => ({ initial: { opacity: 0, y: 8 }, animate: { opacity: 1, y: 0 }, transition: { delay: d } });

export function Overview({ p, openFinding, openColumn }: { p: DatasetProfile; openFinding: (id: string) => void; openColumn: (i: number) => void }) {
  const fam = Object.fromEntries(FAMILIES.map((f) => [f.key, 0])) as Record<Family, number>;
  p.columns.forEach((c) => fam[family(c.semantic?.candidates[0]?.kind)]++);
  const byStatus = STATUS_ORDER.map((s) => [s, p.findings.filter((f) => f.status === s).length] as [Status, number]).filter(([, n]) => n > 0);
  const top = [...p.findings].sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status)).slice(0, 6);
  const unresolved = p.columns.flatMap((c) => (c.semantic?.unresolved ?? []).map((q) => ({ c, q }))).slice(0, 6);
  const mostMissing = [...p.columns].filter((c) => c.missing > 0).sort((a, b) => b.missing_fraction - a.missing_fraction).slice(0, 8);
  const missingCells = p.columns.reduce((a, c) => a + c.missing, 0);

  return (
    <div className="row g-3">
      <div className="col-lg-7 d-grid gap-3 align-content-start">
        <motion.div className="card shadow-sm" {...fade(0)}>
          <div className="card-header bg-body d-flex flex-wrap justify-content-between gap-2"><h2 className="h6 mb-0 fw-semibold">What the variables appear to be</h2><small className="text-body-secondary">Inferred from values first, names second</small></div>
          <div className="card-body"><KindsBar counts={fam} /></div>
        </motion.div>
        <motion.div className="card shadow-sm" {...fade(0.05)}>
          <div className="card-header bg-body d-flex justify-content-between gap-2"><h2 className="h6 mb-0 fw-semibold">Most important findings</h2><span className="badge rounded-pill text-bg-secondary align-self-center">{p.findings.length} total</span></div>
          {top.length === 0 ? <div className="card-body text-body-secondary">No integrity concerns were raised by the current checks.</div> : (
            <div className="list-group list-group-flush">
              {top.map((f) => (
                <button key={f.id} className="list-group-item list-group-item-action d-flex gap-3 align-items-start" onClick={() => openFinding(f.id)}>
                  <span className="pt-1"><StatusIcon status={f.status} size={16} /></span>
                  <span className="min-w-0"><span className="d-block fw-semibold">{f.title}</span><small className="text-body-secondary">{STATUS_LABEL[f.status]} · {f.method.id}</small></span>
                </button>
              ))}
            </div>
          )}
        </motion.div>
        {unresolved.length > 0 && (
          <motion.div className="card shadow-sm" {...fade(0.1)}>
            <div className="card-header bg-body"><h2 className="h6 mb-0 fw-semibold">Open questions NDUVEX cannot settle alone</h2></div>
            <div className="list-group list-group-flush">
              {unresolved.map(({ c, q }, i) => (
                <button key={i} className="list-group-item list-group-item-action d-flex gap-3 align-items-start" onClick={() => openColumn(c.index)}>
                  <span className="pt-1"><StatusIcon status="undetermined" size={16} /></span>
                  <span className="min-w-0"><b className="fw-semibold">{c.name}</b> <span className="text-body-secondary">{q}</span></span>
                </button>
              ))}
            </div>
          </motion.div>
        )}
      </div>
      <div className="col-lg-5 d-grid gap-3 align-content-start">
        <motion.div className="card shadow-sm" {...fade(0.08)}>
          <div className="card-header bg-body"><h2 className="h6 mb-0 fw-semibold">Findings by status</h2></div>
          {byStatus.length === 0 ? <div className="card-body text-body-secondary">None.</div> : (
            <>
              <ul className="list-group list-group-flush">
                {byStatus.map(([s, n]) => (
                  <li key={s} className="list-group-item d-flex align-items-center gap-2">
                    <StatusIcon status={s} size={16} /><span className="flex-grow-1">{STATUS_LABEL[s]}</span><span className="badge rounded-pill text-bg-light border num">{n}</span>
                  </li>
                ))}
              </ul>
              <div className="card-footer small text-body-secondary">Detection alone never produces "Confirmed problem". Suspicious findings need investigation before any change.</div>
            </>
          )}
        </motion.div>
        <motion.div className="card shadow-sm" {...fade(0.12)}>
          <div className="card-header bg-body d-flex justify-content-between gap-2"><h2 className="h6 mb-0 fw-semibold">Missing values by column</h2><small className="text-body-secondary">Share of rows</small></div>
          <div className="card-body">
            {mostMissing.length === 0 ? <p className="text-body-secondary mb-0">No missing values.</p> : (
              <>
                <BarList label="Missing values by column" items={mostMissing.map((c) => [c.name, c.missing])} total={p.rows} color="var(--series-1)" />
                <p className="small text-body-secondary mt-3 mb-0">{int(missingCells)} missing cells, {pct(missingCells / Math.max(1, p.rows * p.columns.length))} of all cells.</p>
              </>
            )}
          </div>
        </motion.div>
      </div>
    </div>
  );
}
