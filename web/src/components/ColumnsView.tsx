import { AnimatePresence, motion } from "motion/react";
import { useMemo, useState } from "react";
import type { ColumnProfile, DatasetProfile } from "../types";
import { KIND_LABEL, SUPPORT_LABEL, SUPPORT_LEVEL, evidenceText, family, int, num, pct } from "../format";
import { Histogram } from "./charts/Histogram";
import { BarList } from "./charts/BarList";
import { QuantileStrip } from "./charts/QuantileStrip";
import { familyColor } from "./charts/KindsBar";
import { Question, StatusIcon } from "./Icons";

export function ColumnsView({ p, selected, onSelect, openFinding }: { p: DatasetProfile; selected: number; onSelect: (i: number) => void; openFinding: (id: string) => void }) {
  const [q, setQ] = useState("");
  const list = useMemo(() => p.columns.filter((c) => c.name.toLowerCase().includes(q.toLowerCase())), [p, q]);
  const col = p.columns[selected] ?? p.columns[0];
  return (
    <div className="row g-3">
      <div className="col-lg-4 col-xl-3 d-none d-lg-block">
        <div className="card shadow-sm col-sticky">
          <div className="card-header bg-body p-2">
            <label className="visually-hidden" htmlFor="colsearch">Filter columns</label>
            <div className="input-group input-group-sm">
              <span className="input-group-text"><i className="bi bi-search" /></span>
              <input id="colsearch" className="form-control" placeholder={`Filter ${p.columns.length} columns`} value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
          </div>
          <div className="list-group list-group-flush col-scroll" role="listbox" aria-label="Columns">
            {list.map((c) => {
              const k = c.semantic?.candidates[0]?.kind;
              const on = c.index === col.index;
              return (
                <button key={c.index} role="option" aria-selected={on} className={`list-group-item list-group-item-action d-flex align-items-center gap-2 py-2${on ? " active" : ""}`} onClick={() => onSelect(c.index)}>
                  <i className="swatch" style={{ background: familyColor(family(k)) }} />
                  <span className="flex-grow-1 min-w-0">
                    <span className="d-block text-truncate fw-medium">{c.name || `(column ${c.index + 1})`}</span>
                    <small className={on ? "" : "text-body-secondary"}>{k ? KIND_LABEL[k] : "–"}</small>
                  </span>
                  <span title={`${pct(c.missing_fraction)} missing`} className="d-grid justify-items-end gap-1 text-end">
                    <span className="minibar"><div style={{ width: `${c.missing_fraction * 100}%` }} /></span>
                    <small className="num" style={{ fontSize: 10.5 }}>{c.missing ? pct(c.missing_fraction, 0) : ""}</small>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
      <div className="col-12 d-lg-none">
        <label className="form-label small fw-semibold" htmlFor="colselect">Column</label>
        <select id="colselect" className="form-select" value={col.index} onChange={(e) => onSelect(Number(e.target.value))}>
          {p.columns.map((c) => (
            <option key={c.index} value={c.index}>{c.index + 1}. {c.name || `(column ${c.index + 1})`}{c.semantic?.candidates[0] ? ` · ${KIND_LABEL[c.semantic.candidates[0].kind]}` : ""}</option>
          ))}
        </select>
      </div>
      <div className="col-lg-8 col-xl-9 min-w-0">
        <AnimatePresence mode="wait">
          <motion.div key={col.index} className="d-grid gap-3" initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -8 }} transition={{ duration: 0.22 }}>
            <ColumnDetail c={col} p={p} openFinding={openFinding} />
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}

function Meter({ level }: { level: number }) {
  return (
    <span className="meter" aria-hidden>
      {[1, 2, 3].map((i) => <i key={i} className={i <= level ? "on" : ""} />)}
    </span>
  );
}

function ColumnDetail({ c, p, openFinding }: { c: ColumnProfile; p: DatasetProfile; openFinding: (id: string) => void }) {
  const s = c.semantic;
  const primary = s?.candidates[0];
  const findings = p.findings.filter((f) => f.variables.includes(c.name));
  const n = c.numeric;
  const kindsTotal = c.kinds.integer + c.kinds.float + c.kinds.boolean + c.kinds.date + c.kinds.text;
  const isCat = primary && ["categorical", "binary", "categorical_code", "ordinal_score", "identifier", "numeric_code", "free_text", "mixed"].includes(primary.kind);
  const showHistogram = n && n.count > 1 && !(primary && ["identifier", "binary"].includes(primary.kind));

  const stats: [string, string][] = [
    ["Rows", int(c.rows)],
    ["Present", int(c.present)],
    ["Missing", `${int(c.missing)} (${pct(c.missing_fraction)})`],
    ["Distinct", `${c.distinct_is_exact ? "" : "≈ "}${int(c.distinct)}`],
    ["Stored as", c.physical_type],
  ];
  if (n) {
    stats.push(["Mean", num(n.mean)], ["Std. deviation", num(n.std_dev)], ["Median", num(n.median)], ["MAD", num(n.mad)], ["Min", num(n.min)], ["Max", num(n.max)], ["Skewness", num(n.skewness, 3)], ["Excess kurtosis", num(n.excess_kurtosis, 3)], ["Zeros", int(n.zeros)], ["Negatives", int(n.negatives)]);
  }
  if (c.dates) stats.push(["Earliest", c.dates.min], ["Latest", c.dates.max], ["Median date", c.dates.median]);
  if (c.text_length) stats.push(["Length", `${c.text_length[0]}–${c.text_length[1]} chars`]);
  if (c.leading_zero_numerals) stats.push(["Leading zeros", int(c.leading_zero_numerals)]);
  if (c.whitespace_padded) stats.push(["Padded with spaces", int(c.whitespace_padded)]);

  const sub = (t: string) => <h4 className="small text-uppercase fw-semibold text-body-secondary mt-4 mb-2">{t}</h4>;

  return (
    <>
      <div className="card shadow-sm">
        <div className="card-body">
          <div className="d-flex flex-wrap align-items-center gap-2 mb-3">
            <h2 className="h4 fw-bold text-break mb-0 me-1">{c.name || `(column ${c.index + 1})`}</h2>
            {primary && <span className="badge bg-body-secondary text-body border fw-medium d-inline-flex align-items-center gap-1"><i className="swatch" style={{ background: familyColor(family(primary.kind)) }} />{KIND_LABEL[primary.kind]}</span>}
            {s?.unit_hint && <span className="badge bg-info-subtle text-info-emphasis border border-info-subtle fw-normal">Unit from name: <b>{s.unit_hint}</b></span>}
            <span className="ms-auto small text-body-secondary">Column {c.index + 1} of {p.columns.length}</span>
          </div>
          <div className="row row-cols-2 row-cols-sm-3 row-cols-xl-5 g-2">
            {stats.map(([k, v]) => (
              <div className="col" key={k}><div className="border rounded px-2 py-1 h-100 bg-body-tertiary"><div className="small text-body-secondary">{k}</div><div className="fw-semibold num text-break">{v}</div></div></div>
            ))}
          </div>
        </div>
      </div>

      <div className="row g-3">
        <div className="col-xl-6">
          <Card title="Interpretation" note="Ranked by support">
            <div className="d-grid gap-2">
              {s?.candidates.map((cand, i) => (
                <motion.div key={i} className={`border rounded p-3${i === 0 ? " border-primary bg-primary-subtle bg-opacity-25" : ""}`} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.06 }}>
                  <div className="d-flex flex-wrap align-items-center gap-2">
                    <b className="flex-grow-1">{KIND_LABEL[cand.kind]}</b>
                    <Meter level={SUPPORT_LEVEL[cand.support]} />
                    <small className="text-body-secondary">{SUPPORT_LABEL[cand.support]}</small>
                  </div>
                  <dl className="row small mb-0 mt-2">
                    {cand.evidence.map((e, j) => (
                      <div key={j} className="col-12 d-flex flex-wrap column-gap-2"><dt className="fw-normal text-body-secondary">{e.label}</dt><dd className="mb-1 font-monospace text-break">{evidenceText(e.value)}</dd></div>
                    ))}
                  </dl>
                </motion.div>
              ))}
            </div>
            {s && s.unresolved.length > 0 && s.unresolved.map((u, i) => (
              <div className="alert alert-secondary d-flex gap-2 small py-2 mt-2 mb-0" key={i}><Question size={16} /><span>{u}</span></div>
            ))}
            {s && s.name_hints.length > 0 && (
              <p className="small text-body-secondary mt-3 mb-0">Name tokens: {s.name_hints.map((h) => `“${h.token}” → ${h.suggests}`).join(", ")}. Names are weak evidence and never override values.</p>
            )}
          </Card>
        </div>
        <div className="col-xl-6">
          <Card title="How values parse" note={`${int(kindsTotal)} present values`}>
            <BarList
              label="Value kinds"
              items={([["Integer", c.kinds.integer], ["Decimal", c.kinds.float], ["Date", c.kinds.date], ["Boolean", c.kinds.boolean], ["Text", c.kinds.text]] as [string, number][]).filter(([, v]) => v > 0)}
              total={kindsTotal}
              color="var(--series-3)"
            />
            {Object.keys(c.missing_by_token).length > 0 && (<>{sub("Missing-value markers")}<BarList label="Missing markers" items={Object.entries(c.missing_by_token)} total={c.rows} color="var(--series-1)" /></>)}
            {c.text_examples.length > 0 && (
              <>
                {sub(`Values that are not ${c.kinds.integer + c.kinds.float >= c.kinds.date ? "numbers" : "dates"}`)}
                <div className="d-flex flex-wrap gap-1">{c.text_examples.map((e) => <span key={e.row} className="badge bg-body-secondary text-body border fw-normal font-monospace">row {int(e.row)}: {e.value}</span>)}</div>
              </>
            )}
            {c.dates && Object.keys(c.dates.layouts).length > 0 && (<>{sub("Date layouts")}<BarList label="Date layouts" items={Object.entries(c.dates.layouts).map(([k, v]) => [k.replace(/_/g, " "), v])} total={c.dates.count} color="var(--series-4)" /></>)}
          </Card>
        </div>
      </div>

      {(showHistogram || c.dates) && (
        <Card title="Distribution" note={n ? (n.quantiles_exact ? "Exact quantiles" : "Quantiles from a uniform sample") : undefined}>
          {n && showHistogram && <QuantileStrip s={n} range={[n.histogram.edges[0], n.histogram.edges[n.histogram.edges.length - 1]]} />}
          {n && showHistogram && <Histogram hist={n.histogram} markers={{ median: n.median, q1: n.q1, q3: n.q3 }} label={c.name} />}
          {!showHistogram && c.dates && <Histogram hist={c.dates.histogram} isDate label={c.name} />}
        </Card>
      )}

      {isCat && c.top_values.length > 0 && (
        <Card title="Most frequent values" note={`Top ${c.top_values.length} of ${c.distinct_is_exact ? "" : "≈"}${int(c.distinct)}`}>
          <BarList label="Most frequent values" items={c.top_values} total={c.present} />
          {c.shapes.length > 0 && (
            <>
              {sub("Value shapes")}
              <p className="small text-body-secondary mb-2">9 = digits, A = letters, _ = spaces. A dominant shape suggests a code or identifier format.</p>
              <BarList label="Value shapes" items={c.shapes} total={c.present} color="var(--series-5)" />
            </>
          )}
        </Card>
      )}

      {findings.length > 0 && (
        <div className="card shadow-sm">
          <div className="card-header bg-body"><h3 className="h6 mb-0 fw-semibold">Findings involving this column</h3></div>
          <div className="list-group list-group-flush">
            {findings.map((f) => (
              <button key={f.id} className="list-group-item list-group-item-action d-flex gap-2 align-items-start" onClick={() => openFinding(f.id)}>
                <span className="pt-1"><StatusIcon status={f.status} size={16} /></span><span>{f.title}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  );
}

function Card({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <div className="card shadow-sm">
      <div className="card-header bg-body d-flex flex-wrap justify-content-between gap-2"><h3 className="h6 mb-0 fw-semibold">{title}</h3>{note && <small className="text-body-secondary">{note}</small>}</div>
      <div className="card-body">{children}</div>
    </div>
  );
}
