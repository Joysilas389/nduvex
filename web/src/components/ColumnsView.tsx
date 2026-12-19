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
    <div className="columns-layout">
      <div className="card col-list">
        <div className="col-search">
          <label className="sr-only" htmlFor="colsearch">Filter columns</label>
          <input id="colsearch" placeholder={`Filter ${p.columns.length} columns…`} value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="col-items" role="listbox" aria-label="Columns">
          {list.map((c) => {
            const k = c.semantic?.candidates[0]?.kind;
            return (
              <button key={c.index} role="option" aria-selected={c.index === col.index} className="col-item" onClick={() => onSelect(c.index)}>
                <i className="swatch" style={{ background: familyColor(family(k)) }} />
                <span style={{ minWidth: 0 }}>
                  <span className="name" style={{ display: "block" }}>{c.name || `(column ${c.index + 1})`}</span>
                  <span className="kind">{k ? KIND_LABEL[k] : "–"}</span>
                </span>
                <span title={`${pct(c.missing_fraction)} missing`} style={{ display: "grid", justifyItems: "end", gap: 2 }}>
                  <span className="minibar"><div style={{ width: `${c.missing_fraction * 100}%` }} /></span>
                  <span className="faint num" style={{ fontSize: 10.5 }}>{c.missing ? pct(c.missing_fraction, 0) : ""}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
      <div className="col-select">
        <label className="label-m" htmlFor="colselect">Column</label>
        <select id="colselect" value={col.index} onChange={(e) => onSelect(Number(e.target.value))}>
          {p.columns.map((c) => (
            <option key={c.index} value={c.index}>{c.index + 1}. {c.name || `(column ${c.index + 1})`}{c.semantic?.candidates[0] ? ` · ${KIND_LABEL[c.semantic.candidates[0].kind]}` : ""}</option>
          ))}
        </select>
      </div>
      <AnimatePresence mode="wait">
        <motion.div key={col.index} className="col-detail" initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -8 }} transition={{ duration: 0.22 }}>
          <ColumnDetail c={col} p={p} openFinding={openFinding} />
        </motion.div>
      </AnimatePresence>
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

  return (
    <>
      <div className="card card-pad">
        <div className="detail-head">
          <h2 style={{ fontSize: 22 }}>{c.name || `(column ${c.index + 1})`}</h2>
          {primary && (
            <span className="kind-badge"><i className="swatch" style={{ background: familyColor(family(primary.kind)) }} />{KIND_LABEL[primary.kind]}</span>
          )}
          {s?.unit_hint && <span className="chip">Unit from name: <b>{s.unit_hint}</b></span>}
          <span className="spacer" />
          <span className="faint">Column {c.index + 1} of {p.columns.length}</span>
        </div>
        <div className="stats" style={{ marginTop: 14 }}>
          {stats.map(([k, v]) => (
            <div className="stat" key={k}><div className="k">{k}</div><div className="v">{v}</div></div>
          ))}
        </div>
      </div>

      <div className="two">
        <div className="card card-pad">
          <div className="card-head"><h3>Interpretation</h3><span className="note">Ranked by support</span></div>
          <div className="candidates">
            {s?.candidates.map((cand, i) => (
              <motion.div key={i} className={`candidate${i === 0 ? " primary" : ""}`} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.06 }}>
                <div className="candidate-head">
                  <b>{KIND_LABEL[cand.kind]}</b>
                  <Meter level={SUPPORT_LEVEL[cand.support]} />
                  <span className="meter-label">{SUPPORT_LABEL[cand.support]}</span>
                </div>
                <dl className="evidence">
                  {cand.evidence.map((e, j) => (
                    <div key={j}><dt>{e.label}</dt><dd>{evidenceText(e.value)}</dd></div>
                  ))}
                </dl>
              </motion.div>
            ))}
          </div>
          {s && s.unresolved.length > 0 && (
            <div style={{ display: "grid", gap: 8, marginTop: 12 }}>
              {s.unresolved.map((u, i) => (
                <div className="question" key={i}><Question size={16} /><span>{u}</span></div>
              ))}
            </div>
          )}
          {s && s.name_hints.length > 0 && (
            <p className="note" style={{ marginTop: 10 }}>Name tokens: {s.name_hints.map((h) => `“${h.token}” → ${h.suggests}`).join(", ")}. Names are weak evidence and never override values.</p>
          )}
        </div>

        <div className="card card-pad">
          <div className="card-head"><h3>How values parse</h3><span className="note">{int(kindsTotal)} present values</span></div>
          <BarList
            label="Value kinds"
            items={([["Integer", c.kinds.integer], ["Decimal", c.kinds.float], ["Date", c.kinds.date], ["Boolean", c.kinds.boolean], ["Text", c.kinds.text]] as [string, number][]).filter(([, v]) => v > 0)}
            total={kindsTotal}
            color="var(--series-3)"
          />
          {Object.keys(c.missing_by_token).length > 0 && (
            <>
              <h4 style={{ marginTop: 18, marginBottom: 8 }}>Missing-value markers</h4>
              <BarList label="Missing markers" items={Object.entries(c.missing_by_token)} total={c.rows} color="var(--series-1)" />
            </>
          )}
          {c.text_examples.length > 0 && (
            <>
              <h4 style={{ marginTop: 18, marginBottom: 8 }}>Values that are not {c.kinds.integer + c.kinds.float >= c.kinds.date ? "numbers" : "dates"}</h4>
              <div className="chips">{c.text_examples.map((e) => <span key={e.row} className="chip mono">row {int(e.row)}: {e.value}</span>)}</div>
            </>
          )}
          {c.dates && Object.keys(c.dates.layouts).length > 0 && (
            <>
              <h4 style={{ marginTop: 18, marginBottom: 8 }}>Date layouts</h4>
              <BarList label="Date layouts" items={Object.entries(c.dates.layouts).map(([k, v]) => [k.replace(/_/g, " "), v])} total={c.dates.count} color="var(--series-4)" />
            </>
          )}
        </div>
      </div>

      {(showHistogram || c.dates) && (
        <div className="card card-pad">
          <div className="card-head"><h3>Distribution</h3>{n && <span className="note">{n.quantiles_exact ? "Exact quantiles" : "Quantiles from a uniform sample"}</span>}</div>
          {n && showHistogram && <QuantileStrip s={n} range={[n.histogram.edges[0], n.histogram.edges[n.histogram.edges.length - 1]]} />}
          {n && showHistogram && <Histogram hist={n.histogram} markers={{ median: n.median, q1: n.q1, q3: n.q3 }} label={c.name} />}
          {!showHistogram && c.dates && <Histogram hist={c.dates.histogram} isDate label={c.name} />}
        </div>
      )}

      {isCat && c.top_values.length > 0 && (
        <div className="card card-pad">
          <div className="card-head"><h3>Most frequent values</h3><span className="note">Top {c.top_values.length} of {c.distinct_is_exact ? "" : "≈"}{int(c.distinct)}</span></div>
          <BarList label="Most frequent values" items={c.top_values} total={c.present} />
          {c.shapes.length > 0 && (
            <>
              <h4 style={{ marginTop: 18, marginBottom: 8 }}>Value shapes</h4>
              <p className="note" style={{ marginBottom: 8 }}>9 = digits, A = letters, _ = spaces. A dominant shape suggests a code or identifier format.</p>
              <BarList label="Value shapes" items={c.shapes} total={c.present} color="var(--series-5)" />
            </>
          )}
        </div>
      )}

      {findings.length > 0 && (
        <div className="card card-pad">
          <div className="card-head"><h3>Findings involving this column</h3></div>
          <div className="understanding-list">
            {findings.map((f) => (
              <button key={f.id} className="understanding-item" onClick={() => openFinding(f.id)}>
                <StatusIcon status={f.status} size={16} /><span>{f.title}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
