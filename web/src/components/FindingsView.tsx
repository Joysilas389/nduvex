import { AnimatePresence, motion } from "motion/react";
import { Fragment, useEffect, useMemo, useState } from "react";
import type { DatasetProfile, Finding, Status } from "../types";
import { STATUS_LABEL, STATUS_ORDER, SUPPORT_LABEL, evidenceText, int } from "../format";
import { Chevron, StatusIcon } from "./Icons";

export function StatusBadge({ s }: { s: Status }) {
  return <span className="status"><StatusIcon status={s} />{STATUS_LABEL[s]}</span>;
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
      <div className="filters">
        <div className="seg" role="group" aria-label="Filter by status">
          <button aria-pressed={filter === "all"} onClick={() => setFilter("all")}>All <span className="faint num">{p.findings.length}</span></button>
          {STATUS_ORDER.filter((s) => counts[s] > 0).map((s) => (
            <button key={s} aria-pressed={filter === s} onClick={() => setFilter(s)}><StatusIcon status={s} />{STATUS_LABEL[s]} <span className="faint num">{counts[s]}</span></button>
          ))}
        </div>
        <span className="spacer" />
        <span className="note">Open a finding to inspect its method, evidence and alternatives (GlassBox).</span>
      </div>
      {list.length === 0 && <div className="card card-pad muted">No findings.</div>}
      {list.map((f, i) => (
        <motion.div key={f.id} id={f.id} className="finding" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(0.3, i * 0.025) }}>
          <button className="finding-head" aria-expanded={open.has(f.id)} onClick={() => toggle(f.id)}>
            <StatusIcon status={f.status} size={18} />
            <span>
              <div className="finding-title">{f.title}</div>
              <div className="finding-sub">{f.variables.slice(0, 6).join(", ")}{f.variables.length > 6 ? ` +${f.variables.length - 6}` : ""}{f.rows_total ? ` · ${int(f.rows_total)} rows` : ""}</div>
            </span>
            <StatusBadge s={f.status} />
            <motion.span animate={{ rotate: open.has(f.id) ? 90 : 0 }} style={{ display: "inline-flex", color: "var(--text-tertiary)" }}><Chevron /></motion.span>
          </button>
          <AnimatePresence initial={false}>
            {open.has(f.id) && (
              <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.25 }} style={{ overflow: "hidden" }}>
                <GlassBox f={f} />
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>
      ))}
    </div>
  );
}

function GlassBox({ f }: { f: Finding }) {
  const params = Object.entries(f.method.parameters);
  return (
    <div className="glassbox">
      <div className="glassbox-grid">
        <section>
          <h4>Method</h4>
          <dl className="kv">
            <dt>Method</dt><dd>{f.method.id}</dd>
            <dt>Version</dt><dd>{f.method.version}</dd>
            <dt>Approximate</dt><dd>{f.method.approximate ? "yes (sampled or sketched)" : "no (exact)"}</dd>
            {params.map(([k, v]) => (<Fragment key={k}><dt>{k}</dt><dd>{evidenceText(v)}</dd></Fragment>))}
            <dt>Finding id</dt><dd>{f.id}</dd>
          </dl>
        </section>
        <section>
          <h4>Evidence</h4>
          <dl className="kv">
            {f.evidence.map((e, i) => (<Fragment key={i}><dt>{e.label}</dt><dd>{evidenceText(e.value)}</dd></Fragment>))}
          </dl>
        </section>
        <section>
          <h4>Support: {SUPPORT_LABEL[f.support]}</h4>
          <p style={{ marginTop: 6 }}>{f.support_rationale}</p>
          {f.next_action && (<><h4 style={{ marginTop: 12 }}>Recommended next step</h4><p style={{ marginTop: 6 }}>{f.next_action}</p></>)}
        </section>
        <section>
          {f.alternative_explanations.length > 0 && (<><h4>Other possible explanations</h4><ul>{f.alternative_explanations.map((a, i) => <li key={i}>{a}</li>)}</ul></>)}
          {f.limitations.length > 0 && (<><h4 style={{ marginTop: 12 }}>Limitations</h4><ul>{f.limitations.map((a, i) => <li key={i}>{a}</li>)}</ul></>)}
        </section>
      </div>
      {f.rows.length > 0 && (
        <section>
          <h4>Affected rows {f.rows_total > f.rows.length ? `(first ${int(f.rows.length)} of ${int(f.rows_total)})` : `(${int(f.rows_total)})`}</h4>
          <p className="rows-list" style={{ marginTop: 6 }}>{f.rows.slice(0, 200).map((r) => r + 1).join(", ")}{f.rows.length > 200 ? " …" : ""}</p>
          <p className="note" style={{ marginTop: 4 }}>Row numbers count data rows from 1, excluding the header.</p>
        </section>
      )}
    </div>
  );
}
