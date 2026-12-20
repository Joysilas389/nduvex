import { AnimatePresence, motion } from "motion/react";
import { useMemo, useState } from "react";
import type { ColumnProfile, DatasetProfile, Relationship } from "../types";
import { behaviourLabel, family, int, num, pct } from "../format";
import { Histogram } from "./charts/Histogram";
import { BarList } from "./charts/BarList";
import { QuantileStrip } from "./charts/QuantileStrip";
import { familyColor } from "./charts/KindsBar";
import { StatusIcon } from "./Icons";
import { fromText, missText } from "./ModelsCard";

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
              const b = p.discovery?.behaviour[c.index];
              const on = c.index === col.index;
              return (
                <button key={c.index} role="option" aria-selected={on} className={`list-group-item list-group-item-action d-flex align-items-center gap-2 py-2${on ? " active" : ""}`} onClick={() => onSelect(c.index)}>
                  <i className="swatch" style={{ background: familyColor(family(b)) }} />
                  <span className="flex-grow-1 min-w-0">
                    <span className="d-block text-truncate fw-medium">{c.name || `(column ${c.index + 1})`}</span>
                    <small className={on ? "" : "text-body-secondary"}>{behaviourLabel(b)}</small>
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
            <option key={c.index} value={c.index}>{c.index + 1}. {c.name || `(column ${c.index + 1})`} · {behaviourLabel(p.discovery?.behaviour[c.index])}</option>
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

function ColumnDetail({ c, p, openFinding }: { c: ColumnProfile; p: DatasetProfile; openFinding: (id: string) => void }) {
  const b = p.discovery?.behaviour[c.index];
  const fam = family(b);
  const findings = p.findings.filter((f) => f.variables.includes(c.name));
  const n = c.numeric;
  const kindsTotal = c.kinds.integer + c.kinds.float + c.kinds.boolean + c.kinds.date + c.kinds.text;
  const isCat = fam === "groups" || fam === "text" || fam === "key";
  const showHistogram = n && n.count > 1 && fam === "numbers";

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
            <span className="badge bg-body-secondary text-body border fw-medium d-inline-flex align-items-center gap-1"><i className="swatch" style={{ background: familyColor(fam) }} />{behaviourLabel(b)}</span>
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
          <Card title="What the data shows" note="Learned from this dataset">
            <ColumnFacts c={c} p={p} openFinding={openFinding} />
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

function Fact({ icon, children, onOpen }: { icon: string; children: React.ReactNode; onOpen?: () => void }) {
  return (
    <li className="list-group-item px-0 d-flex gap-2 align-items-start">
      <i className={`bi ${icon} text-body-secondary pt-1`} />
      <span className="flex-grow-1 min-w-0">{children}</span>
      {onOpen && <button type="button" className="btn btn-link btn-sm p-0 evidence-link" onClick={onOpen} aria-label="Open evidence"><i className="bi bi-box-arrow-up-right" /></button>}
    </li>
  );
}

/** The finding that reports a relationship. */
export function relFinding(p: DatasetProfile, r: Relationship) {
  return p.findings.find((f) => f.title.includes(r.statement) || f.evidence.some((e) => e.label === "statement" && e.value === r.statement));
}

function relText(r: Relationship): string {
  if (r.kind === "copy") return `${r.statement} on every row`;
  if (r.violations === 0) return `${r.statement} holds on every row`;
  return `${r.statement}: holds on ${pct(r.holds)} of rows (${pct(r.null_holds)} by chance), ${int(r.violations)} break it`;
}

/** Measured facts about one column: behaviour, relationships, learned detectors, written forms. */
function ColumnFacts({ c, p, openFinding }: { c: ColumnProfile; p: DatasetProfile; openFinding: (id: string) => void }) {
  const d = p.discovery;
  if (!d) return <p className="text-body-secondary mb-0">No discovery results in this profile.</p>;
  const b = d.behaviour[c.index];
  const find = (method: string) => p.findings.find((f) => f.method.id === method && f.variables.includes(c.name));
  const findFor = (pred: (f: (typeof p.findings)[number]) => boolean) => p.findings.find(pred);
  const open = (f: { id: string } | undefined) => (f ? () => openFinding(f.id) : undefined);
  const rels = d.relationships.filter((r) => r.columns.includes(c.name));
  const spikes = d.spikes.filter((s) => s.column === c.name);
  const sep = d.separations.find((s) => s.column === c.name);
  const out = d.outside.find((o) => o.column === c.name);
  const pats = d.patterns.find((x) => x.column === c.name);
  const group = d.groups.find((g) => g.columns.includes(c.name));
  const model = d.models?.find((m) => m.column === c.name);
  return (
    <ul className="list-group list-group-flush small">
      {b && (
        <Fact icon="bi-rulers">
          {pct(b.quantitative_share, 0)} of values read as numbers or dates
          {b.resolution !== null && !b.dated ? <>, recorded in steps of <b className="num">{num(b.resolution)}</b></> : null}; {pct(b.uniqueness, 0)} of values are distinct
          {b.grouping ? ", so it sorts rows into groups" : b.index_like ? ", one per row" : ""}.
        </Fact>
      )}
      {rels.map((r, i) => (
        <Fact key={i} icon={r.violations ? "bi-exclamation-diamond" : "bi-link-45deg"} onOpen={open(relFinding(p, r))}>
          {relText(r)}
        </Fact>
      ))}
      {spikes.map((s) => (
        <Fact key={s.value_text} icon="bi-pin-angle" onOpen={open(findFor((f) => f.variables.includes(c.name) && (f.method.id === "integrity.placeholder_candidate" || f.method.id === "distribution.value_heaping") && f.evidence.some((e) => e.label === "value" && e.value === s.value)))}>
          <b className="font-monospace">{s.value_text}</b> occurs {int(s.count)} times where the column's own spread predicts about {num(s.expected, 2)}
          {s.isolated ? ", far from every other value" : ""}.
        </Fact>
      ))}
      {sep && (
        <Fact icon="bi-distribute-horizontal" onOpen={open(find("distribution.separated_groups"))}>
          Two separate groups of values (medians {num(sep.lower_median)} and {num(sep.upper_median)}{sep.ratio ? `, ${num(sep.ratio, 2)}× apart` : ""}); {int(sep.minority_count)} rows in the smaller group.
        </Fact>
      )}
      {out && (
        <Fact icon="bi-input-cursor-text" onOpen={open(find("structure.outside_values"))}>
          {int(out.outside)} cells are not numbers or dates: {out.tokens.slice(0, 4).map(([t, n]) => `“${t}” ×${int(n)}`).join(", ")}.
        </Fact>
      )}
      {pats && pats.patterns.length > 0 && (
        <Fact icon="bi-braces" onOpen={open(find("structure.value_patterns"))}>
          Written forms: {pats.patterns.slice(0, 4).map((x) => <span key={x.pattern} className="badge bg-body-secondary text-body border fw-normal font-monospace me-1">{x.pattern} · {pct(x.coverage, 0)}</span>)}
        </Fact>
      )}
      {model && (
        <Fact icon="bi-magic" onOpen={open(find("consistency.row_model"))}>
          Can be guessed from {fromText(model)}: {model.kind === "label" ? `the row typically gives the recorded label ${pct(Math.max(0, 1 - model.model_error), 0)} probability, against ${pct(Math.max(0, 1 - model.baseline_error), 0)} from how common it is` : `typically ${missText(model, model.model_error)}, against ${missText(model, model.baseline_error)} knowing nothing`}
          {model.significant ? <>; <b>{int(model.beyond)}</b> values disagree with their row beyond chance</> : ""}
          {model.suggestions.length > 0 ? <>; estimates are offered for its {int(model.missing_cells)} missing cells</> : ""}
          {model.gaps_by_design ? <>; its gaps are missing by design, so none is estimated</> : ""}.
        </Fact>
      )}
      {group && (
        <Fact icon="bi-diagram-3" onOpen={open(p.findings.find((f) => f.method.id === "structure.column_groups"))}>
          Rises and falls with {group.columns.filter((x) => x !== c.name).slice(0, 6).join(", ")}{group.columns.length > 7 ? ` and ${group.columns.length - 7} more` : ""}.
        </Fact>
      )}
      {Object.keys(p.markers?.learned ?? {}).length > 0 && p.markers.learned.some((m) => m.columns[c.name]) && (
        <Fact icon="bi-slash-circle">Treated as missing here because the file uses it that way across columns: {p.markers.learned.filter((m) => m.columns[c.name]).map((m) => `“${m.token}”`).join(", ")}.</Fact>
      )}
    </ul>
  );
}
