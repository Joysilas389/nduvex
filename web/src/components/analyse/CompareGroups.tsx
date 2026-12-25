import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { CompareRow, Comparison, DatasetProfile, NumStats } from "../../types";
import { family, int, num } from "../../format";
import { compareGroups } from "../../engine/analyse";
import { familyColor } from "../charts/KindsBar";
import { TipRows, ticks, useTooltip } from "../charts/Tooltip";
import { presetName, presetNames, type Preset } from "./preset";
import { copyTable, downloadCsv, downloadSvg } from "./exporting";

const MAX_GROUPS = 12;
const DEFAULT_VARS = 15;

/** Colour follows the group, in fixed order; groups past the fifth share a neutral. */
export const groupColor = (i: number) => (i < 5 ? `var(--series-${i + 1})` : "var(--status-neutral)");

export function fmtP(p: number | null | undefined): string {
  if (p === null || p === undefined || !Number.isFinite(p)) return "–";
  return p < 0.001 ? "<0.001" : p.toFixed(3);
}

/** Decimal places that fit a column recorded in steps of `res`. */
function places(res: number | null | undefined): number {
  if (!res || !(res > 0) || res >= 1) return 0;
  return Math.min(4, Math.max(0, Math.ceil(-Math.log10(res) - 1e-9)));
}

const fx = (v: number | null | undefined, d: number) => (v === null || v === undefined || !Number.isFinite(v) ? "–" : v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }));

function numCell(s: NumStats, display: string, d: number): string {
  if (!s.n) return "–";
  return display === "mean_sd" ? `${fx(s.mean, d + 1)} (${fx(s.sd, d + 1)})` : `${fx(s.median, d)} [${fx(s.q1, d)}–${fx(s.q3, d)}]`;
}

const pctOf = (n: number, of: number) => (of ? `${((n / of) * 100).toFixed(1)}%` : "–");

/** Flatten a comparison into the rows of a journal table. */
export function tableRows(c: Comparison, dec: (col: string) => number): { cells: string[]; head?: boolean; sub?: boolean }[] {
  const out: { cells: string[]; head?: boolean; sub?: boolean }[] = [];
  const k = c.groups.length;
  for (const r of c.rows) {
    const holm = r.p_holm !== null && r.test ? ` [${fmtP(r.p_holm)}]` : "";
    if (r.kind === "number") {
      const d = dec(r.column);
      out.push({ cells: [`${r.column}, ${r.display === "mean_sd" ? "mean (SD)" : "median [IQR]"}`, ...r.groups.map((g) => numCell(g, r.display, d)), r.test ? fmtP(r.test.p) + holm : "–"] });
      if (r.groups.some((g) => g.missing + g.unreadable > 0)) out.push({ sub: true, cells: ["Missing, n", ...r.groups.map((g) => int(g.missing + g.unreadable)), ""] });
    } else {
      out.push({ head: true, cells: [`${r.column}, n (%)`, ...Array(k).fill(""), r.test ? fmtP(r.test.p) + holm : "–"] });
      const tot = c.groups.map((_, j) => r.counts.reduce((a, row) => a + row[j], 0));
      const ranked = r.levels
        .map((l, i) => ({ l, row: r.counts[i], sum: r.counts[i].reduce((a, b) => a + b, 0) }))
        .sort((a, b) => b.sum - a.sum);
      const MAX_LEVELS = 6;
      const shown = ranked.length > MAX_LEVELS ? ranked.slice(0, 5) : ranked;
      const collapsed = ranked.length > MAX_LEVELS ? ranked.slice(5) : [];
      shown.forEach(({ l, row }) => out.push({ sub: true, cells: [l, ...row.map((n, j) => `${int(n)} (${pctOf(n, tot[j])})`), ""] }));
      if (collapsed.length) {
        const otherCounts = c.groups.map((_, j) => collapsed.reduce((a, item) => a + item.row[j], 0));
        out.push({
          sub: true,
          cells: [
            `Other (${collapsed.length} categories)`,
            ...otherCounts.map((n, j) => `${int(n)} (${pctOf(n, tot[j])})`),
            "",
          ],
        });
      }
      if (r.missing.some((m) => m > 0)) out.push({ sub: true, cells: ["Missing", ...r.missing.map((m) => int(m)), ""] });
    }
  }
  return out;
}

export function CompareGroups({ p, file, preset }: { p: DatasetProfile; file: File | null; preset?: Preset }) {
  const beh = p.discovery?.behaviour ?? [];
  const groupCols = useMemo(() => p.columns.filter((c) => beh[c.index]?.grouping && c.distinct >= 2 && c.distinct <= MAX_GROUPS), [p, beh]);
  const varCols = useMemo(
    () =>
      p.columns
        .map((c) => ({ c, f: family(beh[c.index]) }))
        .filter(({ f }) => f === "numbers" || f === "groups")
        .map(({ c, f }) => ({ name: c.name, kind: f === "numbers" ? ("number" as const) : ("label" as const), index: c.index })),
    [p, beh],
  );
  const defaultGroup = useMemo(() => {
    const clean = groupCols.filter((c) => !/^(?:no\.?|id)$|\b(entered|reviewed|created|updated|phone|name|address)\b/i.test(c.name));
    const pool = clean.length ? clean : groupCols;
    const by = [...pool].sort((a, b) => a.missing - b.missing || Math.abs(a.distinct - 3) - Math.abs(b.distinct - 3));
    return by[0]?.name ?? "";
  }, [groupCols]);
  const [group, setGroup] = useState(() => presetName(preset?.group, groupCols) ?? defaultGroup);
  const [chosen, setChosen] = useState<Set<string>>(() => {
    const pre = presetNames(preset?.variables, varCols);
    if (pre) return new Set(pre);
    const nonPii = varCols.filter((v) => !/^(?:no\.?|id|mrn)$|\b(first[\s_-]?name|last[\s_-]?name|full[\s_-]?name|phone|mobile|tel|contact|email|address|entered[\s_-]?by|reviewed[\s_-]?by|remarks?|notes?)\b/i.test(v.name));
    return new Set((nonPii.length ? nonPii : varCols).slice(0, DEFAULT_VARS + 1).map((v) => v.name));
  });
  const [picker, setPicker] = useState(false);
  const [q, setQ] = useState("");
  const [res, setRes] = useState<{ c: Comparison; ms: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const run = useRef(0);

  const vars = varCols.filter((v) => v.name !== group && chosen.has(v.name));
  const key = `${group}|${vars.map((v) => v.name).join(",")}`;

  useEffect(() => {
    if (!file || !group || vars.length === 0) return;
    const id = ++run.current;
    const t = setTimeout(() => {
      setBusy(true);
      setError(null);
      const t0 = performance.now();
      compareGroups<Comparison>(file, {
        group,
        numbers: vars.filter((v) => v.kind === "number").map((v) => v.name),
        labels: vars.filter((v) => v.kind === "label").map((v) => v.name),
        missing_tokens: p.markers?.learned.map((m) => m.token) ?? [],
      })
        .then((c) => { if (id === run.current) { setRes({ c, ms: performance.now() - t0 }); setOpen(null); } })
        .catch((e: Error) => { if (id === run.current) setError(e.message); })
        .finally(() => { if (id === run.current) setBusy(false); });
    }, 200);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, file]);

  const dec = (col: string) => {
    const c = p.columns.find((x) => x.name === col);
    return places(c ? beh[c.index]?.resolution : null);
  };

  if (!file) return <div className="alert alert-secondary">Open a file to compare groups.</div>;
  if (groupCols.length === 0) return <div className="alert alert-secondary">No column in this file splits the rows into 2 to {MAX_GROUPS} groups, so there is nothing to compare.</div>;

  const c = res?.c;
  const header = c ? ["Characteristic", ...c.groups.map((g) => `${g.label} (n = ${int(g.n)})`), "p-value"] : [];
  const flat = c ? tableRows(c, dec) : [];
  const shown = varCols.filter((v) => v.name !== group && v.name.toLowerCase().includes(q.toLowerCase()));

  return (
    <div className="d-grid gap-3">
      <div className="card shadow-sm">
        <div className="card-body">
          <div className="row g-3 align-items-end">
            <div className="col-sm-5">
              <label className="form-label small fw-semibold" htmlFor="cg-group">Compare rows grouped by</label>
              <select id="cg-group" className="form-select" value={group} onChange={(e) => setGroup(e.target.value)}>
                {groupCols.map((g) => <option key={g.index} value={g.name}>{g.name} · {g.distinct} groups</option>)}
              </select>
            </div>
            <div className="col-sm-7">
              <span className="form-label small fw-semibold d-block">Characteristics</span>
              <button type="button" className="btn btn-outline-secondary w-100 d-flex justify-content-between align-items-center" aria-expanded={picker} onClick={() => setPicker(!picker)}>
                <span className="text-truncate">{vars.length} of {varCols.length - (varCols.some((v) => v.name === group) ? 1 : 0)} columns</span>
                <i className={`bi bi-chevron-${picker ? "up" : "down"}`} />
              </button>
            </div>
          </div>
          <AnimatePresence initial={false}>
            {picker && (
              <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.22 }} style={{ overflow: "hidden" }}>
                <div className="border rounded mt-3 p-2">
                  <div className="d-flex flex-wrap gap-2 mb-2">
                    <input className="form-control form-control-sm" style={{ maxWidth: 240 }} placeholder="Filter columns" aria-label="Filter columns" value={q} onChange={(e) => setQ(e.target.value)} />
                    <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setChosen(new Set(varCols.map((v) => v.name)))}>All</button>
                    <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setChosen(new Set())}>None</button>
                  </div>
                  <div className="picker-grid">
                    {shown.map((v) => (
                      <label key={v.name} className="form-check d-flex align-items-center gap-2 mb-0 small">
                        <input type="checkbox" className="form-check-input mt-0" checked={chosen.has(v.name)} onChange={(e) => { const n = new Set(chosen); if (e.target.checked) n.add(v.name); else n.delete(v.name); setChosen(n); }} />
                        <i className="swatch" style={{ background: familyColor(v.kind === "number" ? "numbers" : "groups") }} />
                        <span className="text-truncate" title={v.name}>{v.name}</span>
                      </label>
                    ))}
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      {error && <div className="alert alert-warning mb-0"><i className="bi bi-exclamation-triangle me-2" />{error}</div>}
      {vars.length === 0 && <div className="alert alert-secondary mb-0">Choose at least one characteristic to compare.</div>}

      {c && vars.length > 0 && (
        <div className={`card shadow-sm position-relative${busy ? " is-busy" : ""}`}>
          <div className="card-header bg-body d-flex flex-wrap justify-content-between align-items-center gap-2">
            <h3 className="h6 mb-0 fw-semibold">Table 1. Characteristics by {c.group}</h3>
            <div className="d-flex flex-wrap gap-2">
              <button type="button" className="btn btn-sm btn-outline-secondary" onClick={async () => { await copyTable(header, flat); setCopied(true); setTimeout(() => setCopied(false), 1600); }}>
                <i className={`bi ${copied ? "bi-check2" : "bi-clipboard"} me-1`} />{copied ? "Copied" : "Copy for Word"}
              </button>
              <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => downloadCsv(`table1-${c.group}.csv`, header, flat)}><i className="bi bi-filetype-csv me-1" />CSV</button>
            </div>
          </div>
          <div className="table-responsive">
            <table className="table table-sm align-middle mb-0 table1">
              <thead>
                <tr>
                  <th scope="col">Characteristic</th>
                  {c.groups.map((g, i) => (
                    <th key={g.label} scope="col" className="text-end">
                      <span className="d-inline-flex align-items-center gap-1"><i className="swatch" style={{ background: groupColor(i) }} />{g.label}</span>
                      <div className="fw-normal text-body-secondary small">n = {int(g.n)}</div>
                    </th>
                  ))}
                  <th scope="col" className="text-end">p-value</th>
                  <th scope="col" className="d-none d-md-table-cell"><span className="visually-hidden">Shape</span></th>
                </tr>
              </thead>
              <tbody>
                {c.rows.map((r, ri) => (
                  <RowBlock key={r.column} r={r} c={c} d={dec(r.column)} index={ri} open={open === r.column} toggle={() => setOpen(open === r.column ? null : r.column)} />
                ))}
              </tbody>
            </table>
          </div>
          <div className="card-footer bg-body small text-body-secondary">
            Values are mean (SD) when every group's values are roughly symmetric, otherwise median [IQR] (D'Agostino skewness test, p &lt; 0.05); n (%) for labels.
            Tests: Welch's t-test or ANOVA, Mann–Whitney U or Kruskal–Wallis; chi-square, or Fisher's exact test for a small 2×2 table. Holm-adjusted p-values in brackets.
            {c.missing_group > 0 && <> {int(c.missing_group)} rows with no value for {c.group} are left out.</>} Computed in {res ? Math.round(res.ms) : 0} ms on this device. Select a row for its chart, effect size and both tests.
          </div>
          {busy && <div className="busy-veil" aria-live="polite"><span className="spinner-border spinner-border-sm me-2" />Updating</div>}
        </div>
      )}
      {!c && busy && <div className="card shadow-sm"><div className="card-body text-body-secondary"><span className="spinner-border spinner-border-sm me-2" />Reading the file and running the tests…</div></div>}
    </div>
  );
}

function RowBlock({ r, c, d, index, open, toggle }: { r: CompareRow; c: Comparison; d: number; index: number; open: boolean; toggle: () => void }) {
  const k = c.groups.length;
  const reduce = useReducedMotion();
  const holm = r.p_holm !== null && r.test ? <span className="text-body-tertiary"> [{fmtP(r.p_holm)}]</span> : null;
  const sig = r.test && r.test.p < 0.05;
  const pCell = <td className={`num text-end text-nowrap${sig ? " fw-semibold" : ""}`}>{r.test ? fmtP(r.test.p) : "–"}{holm}</td>;
  const rowProps = { className: `t1-row${open ? " open" : ""}`, onClick: toggle, tabIndex: 0, onKeyDown: (e: React.KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } }, "aria-expanded": open };
  const detail = (
    <AnimatePresence initial={false}>
      {open && (
        <tr className="t1-detail">
          <td colSpan={k + 3} className="p-0">
            <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.25 }} style={{ overflow: "hidden" }}>
              <RowDetail r={r} c={c} d={d} />
            </motion.div>
          </td>
        </tr>
      )}
    </AnimatePresence>
  );
  if (r.kind === "number") {
    const missing = r.groups.some((g) => g.missing + g.unreadable > 0);
    return (
      <>
        <tr {...rowProps}>
          <th scope="row" className="fw-medium"><i className={`bi bi-chevron-${open ? "down" : "right"} me-1 text-body-tertiary small`} />{r.column}, <span className="text-body-secondary fw-normal">{r.display === "mean_sd" ? "mean (SD)" : "median [IQR]"}</span></th>
          {r.groups.map((g, j) => <td key={j} className="num text-end text-nowrap">{numCell(g, r.display, d)}</td>)}
          {pCell}
          <td className="d-none d-md-table-cell py-1"><Ridges r={r} w={128} lane={9} reduce={!!reduce} delay={index * 0.04} /></td>
        </tr>
        {missing && (
          <tr className="t1-sub">
            <td className="ps-4 text-body-secondary">Missing, n</td>
            {r.groups.map((g, j) => <td key={j} className="num text-end text-body-secondary">{int(g.missing + g.unreadable)}</td>)}
            <td /><td className="d-none d-md-table-cell" />
          </tr>
        )}
        {detail}
      </>
    );
  }
  const tot = c.groups.map((_, j) => r.counts.reduce((a, row) => a + row[j], 0));
  return (
    <>
      <tr {...rowProps}>
        <th scope="row" className="fw-medium"><i className={`bi bi-chevron-${open ? "down" : "right"} me-1 text-body-tertiary small`} />{r.column}, <span className="text-body-secondary fw-normal">n (%)</span></th>
        {c.groups.map((_, j) => <td key={j} />)}
        {pCell}
        <td className="d-none d-md-table-cell" />
      </tr>
      {r.levels.map((l, i) => (
        <tr key={l} className="t1-sub">
          <td className="ps-4 text-break">{l}</td>
          {r.counts[i].map((n, j) => <td key={j} className="num text-end text-nowrap">{int(n)} <span className="text-body-secondary">({pctOf(n, tot[j])})</span></td>)}
          <td />
          <td className="d-none d-md-table-cell py-1"><Shares shares={r.counts[i].map((n, j) => (tot[j] ? n / tot[j] : 0))} reduce={!!reduce} delay={index * 0.04 + i * 0.02} /></td>
        </tr>
      ))}
      {r.missing.some((m) => m > 0) && (
        <tr className="t1-sub">
          <td className="ps-4 text-body-secondary">Missing</td>
          {r.missing.map((m, j) => <td key={j} className="num text-end text-body-secondary">{int(m)}</td>)}
          <td /><td className="d-none d-md-table-cell" />
        </tr>
      )}
      {detail}
    </>
  );
}

/** One small area per group over a shared axis: the shape behind each summary. */
function Ridges({ r, w, lane, reduce, delay }: { r: Extract<CompareRow, { kind: "number" }>; w: number; lane: number; reduce: boolean; delay: number }) {
  const k = r.counts.length;
  const H = k * lane + 4;
  const bins = r.edges.length - 1;
  return (
    <svg width={w} height={H} viewBox={`0 0 ${w} ${H}`} aria-hidden>
      {r.counts.map((cs, j) => {
        const m = Math.max(...cs, 1);
        const y0 = (j + 1) * lane + 2;
        const pts = cs.map((v, i) => `${((i + 0.5) / bins) * w},${y0 - (v / m) * (lane * 1.6)}`);
        const d = `M0,${y0}L${pts.join("L")}L${w},${y0}Z`;
        return <motion.path key={j} d={d} fill={groupColor(j)} fillOpacity={0.55} stroke={groupColor(j)} strokeWidth={1} initial={reduce ? false : { scaleY: 0, opacity: 0 }} animate={{ scaleY: 1, opacity: 1 }} style={{ originY: 1, transformBox: "fill-box" }} transition={{ duration: 0.5, delay: reduce ? 0 : delay + j * 0.05, ease: [0.2, 0.8, 0.2, 1] }} />;
      })}
    </svg>
  );
}

/** Share of a level in each group, as short bars. */
function Shares({ shares, reduce, delay }: { shares: number[]; reduce: boolean; delay: number }) {
  const w = 128, bh = 5, gap = 2;
  const H = shares.length * (bh + gap);
  return (
    <svg width={w} height={H} viewBox={`0 0 ${w} ${H}`} aria-hidden>
      {shares.map((s, j) => (
        <g key={j}>
          <rect x={0} y={j * (bh + gap)} width={w} height={bh} rx={2} fill="var(--surface-2)" />
          <motion.rect x={0} y={j * (bh + gap)} height={bh} rx={2} fill={groupColor(j)} initial={reduce ? false : { width: 0 }} animate={{ width: Math.max(1, s * w) }} transition={{ duration: 0.5, delay: reduce ? 0 : delay + j * 0.04 }} />
        </g>
      ))}
    </svg>
  );
}

function RowDetail({ r, c, d }: { r: CompareRow; c: Comparison; d: number }) {
  const svg = useRef<SVGSVGElement>(null);
  const tests = r.kind === "number" ? [r.test, r.other].filter(Boolean) : [r.test].filter(Boolean);
  const stat = (t: NonNullable<CompareRow["test"]>) => {
    const s = t.statistic !== null && Number.isFinite(t.statistic) ? `${t.name.startsWith("Mann") ? "U" : t.name.startsWith("Kruskal") ? "H" : t.name.startsWith("Chi") ? "χ²" : t.name.includes("ANOVA") ? "F" : "t"} = ${num(t.statistic, 4)}` : "";
    const df = t.df.length ? `df = ${t.df.map((x) => num(x, 3)).join(", ")}` : "";
    return [s, df, `p = ${fmtP(t.p)}`].filter(Boolean).join(", ");
  };
  return (
    <div className="p-3 bg-body-tertiary border-top t1-detail-inner">
      <div className="row g-3">
        <div className="col-lg-7 min-w-0">
          <div className="d-flex justify-content-between align-items-center mb-2">
            <h4 className="small text-uppercase fw-semibold text-body-secondary mb-0">{r.column} by {c.group}</h4>
            <button type="button" className="btn btn-sm btn-link p-0" onClick={() => svg.current && downloadSvg(svg.current, `${r.column}-by-${c.group}.svg`)}><i className="bi bi-download me-1" />SVG</button>
          </div>
          {r.kind === "number" ? <BigRidges r={r} c={c} svgRef={svg} d={d} /> : <LevelBars r={r} c={c} svgRef={svg} />}
        </div>
        <div className="col-lg-5">
          {r.kind === "number" && r.effect && (
            <div className="mb-3">
              <div className="small text-body-secondary">{r.effect.name} ({c.groups[0].label} − {c.groups[1].label})</div>
              <div className="fs-5 fw-semibold num">{fx(r.effect.estimate, d + 1)}{r.effect.low !== null && <span className="fs-6 fw-normal text-body-secondary"> ({fx(r.effect.low, d + 1)} to {fx(r.effect.high, d + 1)})</span>}</div>
            </div>
          )}
          {r.kind === "label" && r.effect && (
            <div className="mb-3">
              <div className="small text-body-secondary">{r.effect.name}, {c.groups[0].label} vs {c.groups[1].label}</div>
              <div className="fs-5 fw-semibold num">{num(r.effect.estimate, 3)}<span className="fs-6 fw-normal text-body-secondary"> ({num(r.effect.low, 3)} to {num(r.effect.high, 3)})</span></div>
            </div>
          )}
          <ul className="list-unstyled small mb-2">
            {tests.map((t, i) => t && (
              <li key={t.name} className="mb-1"><i className={`bi ${i === 0 ? "bi-check2-circle text-success" : "bi-circle text-body-tertiary"} me-1`} /><b className="fw-semibold">{t.name}</b>{i === 0 ? " (reported)" : " (for comparison)"}: <span className="num">{stat(t)}</span></li>
            ))}
            {r.p_holm !== null && <li className="text-body-secondary">After Holm's correction for {c.rows.filter((x) => x.test).length} comparisons: p = {fmtP(r.p_holm)}</li>}
          </ul>
          {r.kind === "number" && <p className="small text-body-secondary mb-2">{r.skewed ? "At least one group's values are skewed, so medians and a rank test are reported." : "Each group's values are roughly symmetric, so means and Welch's test are reported."}</p>}
          {r.warning && <div className="alert alert-warning py-2 small mb-0"><i className="bi bi-exclamation-triangle me-1" />{r.warning}</div>}
        </div>
      </div>
    </div>
  );
}

function BigRidges({ r, c, svgRef, d }: { r: Extract<CompareRow, { kind: "number" }>; c: Comparison; svgRef: React.RefObject<SVGSVGElement | null>; d: number }) {
  const reduce = useReducedMotion();
  const { show, hide, node } = useTooltip();
  const W = 600, L = 110, R = 16, lane = 46, top = 12, bottom = 30;
  const k = r.counts.length;
  const H = top + k * lane + bottom;
  const lo = r.edges[0], hi = r.edges[r.edges.length - 1];
  const x = (v: number) => L + ((v - lo) / (hi - lo || 1)) * (W - L - R);
  const bins = r.edges.length - 1;
  const bw = (W - L - R) / bins;
  return (
    <div className="chart position-relative" onPointerLeave={hide}>
      <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={`Distribution of ${r.column} in each group of ${c.group}`} xmlns="http://www.w3.org/2000/svg" fontFamily="system-ui, sans-serif">
        {ticks(lo, hi, 6).map((t) => (
          <g key={t}>
            <line x1={x(t)} x2={x(t)} y1={top} y2={H - bottom} stroke="var(--grid)" />
            <text x={x(t)} y={H - 10} textAnchor="middle" fontSize={11} fill="var(--text-secondary)">{num(t)}</text>
          </g>
        ))}
        {r.counts.map((cs, j) => {
          const m = Math.max(...cs, 1);
          const base = top + (j + 1) * lane;
          const pts = cs.map((v, i) => `${L + (i + 0.5) * bw},${base - (v / m) * (lane * 1.25)}`);
          const g = r.groups[j];
          const center = r.display === "mean_sd" ? g.mean : g.median;
          return (
            <g key={j}>
              <line x1={L} x2={W - R} y1={base} y2={base} stroke="var(--grid)" />
              <motion.path d={`M${L},${base}L${pts.join("L")}L${W - R},${base}Z`} fill={groupColor(j)} fillOpacity={0.45} stroke={groupColor(j)} strokeWidth={1.5} initial={reduce ? false : { scaleY: 0 }} animate={{ scaleY: 1 }} style={{ originY: 1, transformBox: "fill-box" }} transition={{ duration: 0.6, delay: reduce ? 0 : j * 0.08, ease: [0.2, 0.8, 0.2, 1] }} />
              {center !== null && Number.isFinite(center) && center >= lo && center <= hi && <line x1={x(center)} x2={x(center)} y1={base - lane * 0.9} y2={base} stroke="var(--text-primary)" strokeWidth={2} strokeDasharray="3 2" />}
              <text x={L - 8} y={base - 14} textAnchor="end" fontSize={12} fontWeight={600} fill="var(--text-primary)">{c.groups[j].label}</text>
              <text x={L - 8} y={base - 1} textAnchor="end" fontSize={11} fill="var(--text-secondary)">{numCell(g, r.display, d)}</text>
              {cs.map((v, i) => <rect key={i} x={L + i * bw} y={base - lane} width={bw} height={lane} fill="transparent" onPointerMove={(e) => show(e, <TipRows title={`${c.groups[j].label}: ${num(r.edges[i])}–${num(r.edges[i + 1])}`} rows={[["Values", int(v)]]} />)} />)}
            </g>
          );
        })}
      </svg>
      {node}
      <p className="small text-body-secondary mb-0">Dashed line: {r.display === "mean_sd" ? "mean" : "median"}. Shapes cover the 1st to 99th percentile of all values.</p>
    </div>
  );
}

function LevelBars({ r, c, svgRef }: { r: Extract<CompareRow, { kind: "label" }>; c: Comparison; svgRef: React.RefObject<SVGSVGElement | null> }) {
  const reduce = useReducedMotion();
  const W = 600, L = 140, R = 56, k = c.groups.length, bh = 10, gap = 3, block = k * (bh + gap) + 14, top = 8;
  const levels = r.levels.slice(0, 12);
  const H = top + levels.length * block + 8;
  const tot = c.groups.map((_, j) => r.counts.reduce((a, row) => a + row[j], 0));
  return (
    <div>
      <div className="legend mb-2">{c.groups.map((g, j) => <span key={g.label} className="legend-item"><i className="swatch" style={{ background: groupColor(j) }} />{g.label}</span>)}</div>
      <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={`Share of each value of ${r.column} in each group of ${c.group}`} xmlns="http://www.w3.org/2000/svg" fontFamily="system-ui, sans-serif">
        {levels.map((l, i) => (
          <g key={l}>
            <text x={L - 8} y={top + i * block + (k * (bh + gap)) / 2 + 4} textAnchor="end" fontSize={12} fill="var(--text-primary)">{l.length > 20 ? l.slice(0, 19) + "…" : l}</text>
            {r.counts[i].map((n, j) => {
              const s = tot[j] ? n / tot[j] : 0;
              const y = top + i * block + j * (bh + gap);
              return (
                <g key={j}>
                  <rect x={L} y={y} width={W - L - R} height={bh} rx={3} fill="var(--surface-2)" />
                  <motion.rect x={L} y={y} height={bh} rx={3} fill={groupColor(j)} initial={reduce ? false : { width: 0 }} animate={{ width: Math.max(1, s * (W - L - R)) }} transition={{ duration: 0.55, delay: reduce ? 0 : i * 0.05 + j * 0.03 }} />
                  <text x={W - R + 6} y={y + bh - 1} fontSize={10.5} fill="var(--text-secondary)">{(s * 100).toFixed(1)}%</text>
                </g>
              );
            })}
          </g>
        ))}
      </svg>
      {r.levels.length > 12 && <p className="small text-body-secondary mb-0">The 12 most common values are drawn; the table lists all.</p>}
    </div>
  );
}

