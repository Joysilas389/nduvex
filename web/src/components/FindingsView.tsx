import { AnimatePresence, motion } from "motion/react";
import { Fragment, useEffect, useMemo, useState } from "react";
import type { DatasetProfile, Finding, Status } from "../types";
import { STATUS_LABEL, STATUS_ORDER, SUPPORT_LABEL, evidenceText, int } from "../format";
import { StatusIcon } from "./Icons";

const TONE: Record<Status, string> = { confirmed_problem: "danger", suspicious: "warning", unusual: "info", observation: "secondary", undetermined: "light" };
export function StatusBadge({ s }: { s: Status }) {
  const t = TONE[s];
  return <span className={`badge bg-${t}-subtle text-${t}-emphasis border border-${t}-subtle fw-medium d-inline-flex align-items-center gap-1`}><StatusIcon status={s} />{STATUS_LABEL[s]}</span>;
}

export function FindingsView({ p, focus }: { p: DatasetProfile; focus: string | null }) {
  const [filter, setFilter] = useState<Status | "all">("all");
  const [open, setOpen] = useState<Set<string>>(new Set(focus ? [focus] : []));
  useEffect(() => {
    if (!focus) return;
    setOpen((o) => new Set(o).add(focus));
    setFilter("all");
    setTimeout(() => document.getElementById(focus)?.scrollIntoView({ behavior: "smooth", block: "center" }), 80);
  }, [focus]);
  const counts = useMemo(() => Object.fromEntries(STATUS_ORDER.map((s) => [s, p.findings.filter((f) => f.status === s).length])) as Record<Status, number>, [p]);
  const list = [...p.findings]
    .filter((f) => filter === "all" || f.status === filter)
    .sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status));
  const toggle = (id: string) => setOpen((o) => { const n = new Set(o); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <div>
      <div className="d-flex flex-wrap align-items-center gap-2 mb-3">
        <div className="btn-group flex-wrap" role="group" aria-label="Filter by status">
          <button className={`btn btn-sm btn-outline-secondary${filter === "all" ? " active" : ""}`} aria-pressed={filter === "all"} onClick={() => setFilter("all")}>All <span className="badge rounded-pill text-bg-secondary ms-1">{p.findings.length}</span></button>
          {STATUS_ORDER.filter((s) => counts[s] > 0).map((s) => (
            <button key={s} className={`btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1${filter === s ? " active" : ""}`} aria-pressed={filter === s} onClick={() => setFilter(s)}><StatusIcon status={s} />{STATUS_LABEL[s]} <span className="badge rounded-pill text-bg-secondary">{counts[s]}</span></button>
          ))}
        </div>
        <small className="text-body-secondary ms-md-auto d-none d-md-inline">Open a finding to inspect its method, evidence and alternatives.</small>
      </div>
      {list.length === 0 && <div className="alert alert-secondary">No findings.</div>}
      <div className="accordion shadow-sm">
        {list.map((f, i) => (
          <motion.div key={f.id} id={f.id} className="accordion-item" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(0.3, i * 0.025) }}>
            <h2 className="accordion-header">
              <button className={`accordion-button finding-btn gap-3${open.has(f.id) ? "" : " collapsed"}`} aria-expanded={open.has(f.id)} onClick={() => toggle(f.id)}>
                <span className="flex-shrink-0 d-inline-flex"><StatusIcon status={f.status} size={18} /></span>
                <span className="flex-grow-1 min-w-0">
                  <span className="d-block fw-semibold text-break">{f.title}</span>
                  <small className="text-body-secondary text-break">{f.variables.slice(0, 6).join(", ")}{f.variables.length > 6 ? ` +${f.variables.length - 6}` : ""}{f.rows_total ? ` · ${int(f.rows_total)} rows` : ""}</small>
                </span>
                <span className="d-none d-sm-inline"><StatusBadge s={f.status} /></span>
              </button>
            </h2>
            <AnimatePresence initial={false}>
              {open.has(f.id) && (
                <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.25 }} style={{ overflow: "hidden" }}>
                  <div className="accordion-body bg-body-tertiary"><GlassBox f={f} /></div>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        ))}
      </div>
    </div>
  );
}

function GlassBox({ f }: { f: Finding }) {
  const params = Object.entries(f.method.parameters);
  const kv = "row small mb-0 g-0";
  return (
    <div className="row g-3">
      <Sec title="Method" icon="bi-gear">
        <dl className={kv}>
          <dt className="col-5 fw-normal text-body-secondary">Method</dt><dd className="col-7 font-monospace text-break">{f.method.id}</dd>
          <dt className="col-5 fw-normal text-body-secondary">Version</dt><dd className="col-7 font-monospace">{f.method.version}</dd>
          <dt className="col-5 fw-normal text-body-secondary">Approximate</dt><dd className="col-7 font-monospace">{f.method.approximate ? "yes (sampled or sketched)" : "no (exact)"}</dd>
          {params.map(([k, v]) => (<Fragment key={k}><dt className="col-5 fw-normal text-body-secondary text-break">{k}</dt><dd className="col-7 font-monospace text-break">{evidenceText(v)}</dd></Fragment>))}
          <dt className="col-5 fw-normal text-body-secondary">Finding id</dt><dd className="col-7 font-monospace text-break">{f.id}</dd>
        </dl>
      </Sec>
      <Sec title="Evidence" icon="bi-clipboard-data">
        <dl className={kv}>
          {f.evidence.map((e, i) => (<Fragment key={i}><dt className="col-5 fw-normal text-body-secondary text-break">{e.label}</dt><dd className="col-7 font-monospace text-break">{evidenceText(e.value)}</dd></Fragment>))}
        </dl>
      </Sec>
      <Sec title={`Support: ${SUPPORT_LABEL[f.support]}`} icon="bi-bar-chart-steps">
        <p className="small mb-0">{f.support_rationale}</p>
        {f.next_action && (<><h4 className="small text-uppercase fw-semibold text-body-secondary mt-3 mb-1">Recommended next step</h4><p className="small mb-0">{f.next_action}</p></>)}
      </Sec>
      <Sec title="Other explanations and limits" icon="bi-signpost-split">
        {f.alternative_explanations.length > 0 && <ul className="small ps-3 mb-2">{f.alternative_explanations.map((a, i) => <li key={i}>{a}</li>)}</ul>}
        {f.limitations.length > 0 && (<><h4 className="small text-uppercase fw-semibold text-body-secondary mt-2 mb-1">Limitations</h4><ul className="small ps-3 mb-0">{f.limitations.map((a, i) => <li key={i}>{a}</li>)}</ul></>)}
      </Sec>
      {f.rows.length > 0 && (
        <Sec wide title={`Affected rows ${f.rows_total > f.rows.length ? `(first ${int(f.rows.length)} of ${int(f.rows_total)})` : `(${int(f.rows_total)})`}`} icon="bi-list-ol">
          <p className="small font-monospace text-body-secondary text-break mb-1">{f.rows.slice(0, 200).map((r) => r + 1).join(", ")}{f.rows.length > 200 ? " …" : ""}</p>
          <p className="small text-body-tertiary mb-0">Row numbers count data rows from 1, excluding the header, matching the Data tab.</p>
        </Sec>
      )}
    </div>
  );
}

function Sec({ title, icon, children, wide }: { title: string; icon: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? "col-12" : "col-md-6"}>
      <div className="card h-100"><div className="card-body">
        <h4 className="small text-uppercase fw-semibold text-body-secondary mb-2"><i className={`bi ${icon} me-1`} />{title}</h4>
        {children}
      </div></div>
    </div>
  );
}
