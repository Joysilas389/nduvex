import { motion } from "motion/react";
import type { DatasetProfile, Status } from "../types";
import { FAMILIES, STATUS_LABEL, STATUS_ORDER, family, int, pct, type Family } from "../format";
import { KindsBar } from "./charts/KindsBar";
import { BarList } from "./charts/BarList";
import { StatusIcon } from "./Icons";

const fade = (d: number) => ({ initial: { opacity: 0, y: 8 }, animate: { opacity: 1, y: 0 }, transition: { delay: d } });

export function Overview({ p, openFinding, openColumn: _openColumn }: { p: DatasetProfile; openFinding: (id: string) => void; openColumn: (i: number) => void }) {
  const fam = Object.fromEntries(FAMILIES.map((f) => [f.key, 0])) as Record<Family, number>;
  p.columns.forEach((c) => fam[family(p.discovery?.behaviour[c.index])]++);
  const byStatus = STATUS_ORDER.map((s) => [s, p.findings.filter((f) => f.status === s).length] as [Status, number]).filter(([, n]) => n > 0);
  const top = [...p.findings].sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status)).slice(0, 6);
  const mostMissing = [...p.columns].filter((c) => c.missing > 0).sort((a, b) => b.missing_fraction - a.missing_fraction).slice(0, 8);
  const missingCells = p.columns.reduce((a, c) => a + c.missing, 0);

  return (
    <div className="row g-3">
      <div className="col-lg-7 d-grid gap-3 align-content-start">
        <ReadingCard p={p} openFinding={openFinding} />
        <motion.div className="card shadow-sm" {...fade(0.04)}>
          <div className="card-header bg-body d-flex flex-wrap justify-content-between gap-2"><h2 className="h6 mb-0 fw-semibold">How the columns behave</h2><small className="text-body-secondary">Measured from the values, not looked up from a list of types</small></div>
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

/** The data described in plain language. Each sentence links to the findings it rests on. */
function ReadingCard({ p, openFinding }: { p: DatasetProfile; openFinding: (id: string) => void }) {
  const paras = p.reading?.paragraphs ?? [];
  if (paras.length === 0) return null;
  let k = 0;
  return (
    <motion.div className="card shadow-sm border-primary-subtle" {...fade(0)}>
      <div className="card-header bg-primary-subtle d-flex flex-wrap justify-content-between align-items-center gap-2">
        <h2 className="h6 mb-0 fw-semibold text-primary-emphasis"><i className="bi bi-chat-square-text me-2" />What the data says</h2>
        <small className="text-primary-emphasis">Written on this device from measured results</small>
      </div>
      <div className="card-body reading">
        {paras.map((para) => (
          <section key={para.heading} className="mb-3">
            <h3 className="small text-uppercase fw-semibold text-body-secondary mb-2">{para.heading}</h3>
            {para.sentences.map((sn) => {
              const i = k++;
              return (
                <motion.p key={i} className="mb-2" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.1 + Math.min(i, 20) * 0.04 }}>
                  {sn.text}
                  {sn.findings.slice(0, 3).map((id, j) => (
                    <button key={id} type="button" className="btn btn-link btn-sm p-0 ms-1 align-baseline evidence-link" onClick={() => openFinding(id)} aria-label={`Open the evidence for: ${sn.text}`}>
                      <i className="bi bi-box-arrow-up-right" />{sn.findings.length > 1 ? <sup>{j + 1}</sup> : null}
                    </button>
                  ))}
                </motion.p>
              );
            })}
          </section>
        ))}
      </div>
      <div className="card-footer small text-body-secondary"><i className="bi bi-info-circle me-1" />Every sentence states only what a finding established. Open the link beside it to see the evidence and rows.</div>
    </motion.div>
  );
}
