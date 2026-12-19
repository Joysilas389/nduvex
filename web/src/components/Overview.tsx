import { motion } from "motion/react";
import type { DatasetProfile, Status } from "../types";
import { FAMILIES, STATUS_LABEL, STATUS_ORDER, family, int, pct, type Family } from "../format";
import { KindsBar } from "./charts/KindsBar";
import { BarList } from "./charts/BarList";
import { StatusIcon } from "./Icons";

export function Overview({ p, openFinding, openColumn }: { p: DatasetProfile; openFinding: (id: string) => void; openColumn: (i: number) => void }) {
  const fam = Object.fromEntries(FAMILIES.map((f) => [f.key, 0])) as Record<Family, number>;
  p.columns.forEach((c) => fam[family(c.semantic?.candidates[0]?.kind)]++);
  const byStatus = STATUS_ORDER.map((s) => [s, p.findings.filter((f) => f.status === s).length] as [Status, number]).filter(([, n]) => n > 0);
  const top = [...p.findings].sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status)).slice(0, 6);
  const unresolved = p.columns.flatMap((c) => (c.semantic?.unresolved ?? []).map((q) => ({ c, q }))).slice(0, 6);
  const mostMissing = [...p.columns].filter((c) => c.missing > 0).sort((a, b) => b.missing_fraction - a.missing_fraction).slice(0, 8);

  return (
    <div className="overview">
      <div className="grid">
        <motion.div className="card card-pad" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
          <div className="card-head"><h2>What the variables appear to be</h2><span className="note">Inferred from values first, names second</span></div>
          <KindsBar counts={fam} />
        </motion.div>
        <motion.div className="card card-pad" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.05 }}>
          <div className="card-head"><h2>Most important findings</h2><span className="note">{p.findings.length} in total</span></div>
          {top.length === 0 ? <p className="muted">No integrity concerns were raised by the current checks.</p> : (
            <div className="understanding-list">
              {top.map((f) => (
                <button key={f.id} className="understanding-item" style={{ background: "none", border: 0, padding: 0, cursor: "pointer", textAlign: "left" }} onClick={() => openFinding(f.id)}>
                  <StatusIcon status={f.status} size={16} />
                  <span><b style={{ fontWeight: 600 }}>{f.title}</b><br /><span className="faint" style={{ fontSize: 12 }}>{STATUS_LABEL[f.status]} · {f.method.id}</span></span>
                </button>
              ))}
            </div>
          )}
        </motion.div>
        {unresolved.length > 0 && (
          <motion.div className="card card-pad" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }}>
            <div className="card-head"><h2>Open questions NDUVEX cannot settle alone</h2></div>
            <div className="understanding-list">
              {unresolved.map(({ c, q }, i) => (
                <button key={i} className="understanding-item" style={{ background: "none", border: 0, padding: 0, cursor: "pointer", textAlign: "left" }} onClick={() => openColumn(c.index)}>
                  <StatusIcon status="undetermined" size={16} />
                  <span><b style={{ fontWeight: 600 }}>{c.name}</b> <span className="muted">{q}</span></span>
                </button>
              ))}
            </div>
          </motion.div>
        )}
      </div>
      <div className="grid">
        <motion.div className="card card-pad" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.08 }}>
          <div className="card-head"><h2>Findings by status</h2></div>
          {byStatus.length === 0 ? <p className="muted">None.</p> : (
            <div style={{ display: "grid", gap: 8 }}>
              {byStatus.map(([s, n]) => (
                <div key={s} style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <StatusIcon status={s} size={16} /><span style={{ flex: 1 }}>{STATUS_LABEL[s]}</span><b className="num">{n}</b>
                </div>
              ))}
              <p className="note" style={{ marginTop: 6 }}>Detection alone never produces "Confirmed problem". Suspicious findings need investigation before any change.</p>
            </div>
          )}
        </motion.div>
        <motion.div className="card card-pad" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.12 }}>
          <div className="card-head"><h2>Missing values by column</h2><span className="note">Share of rows</span></div>
          {mostMissing.length === 0 ? <p className="muted">No missing values.</p> : (
            <BarList label="Missing values by column" items={mostMissing.map((c) => [c.name, c.missing])} total={p.rows} color="var(--series-1)" />
          )}
          {mostMissing.length > 0 && <p className="note" style={{ marginTop: 10 }}>{int(p.columns.reduce((a, c) => a + c.missing, 0))} missing cells, {pct(p.columns.reduce((a, c) => a + c.missing, 0) / Math.max(1, p.rows * p.columns.length))} of all cells.</p>}
        </motion.div>
      </div>
    </div>
  );
}
