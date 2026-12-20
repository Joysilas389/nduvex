import { motion, useReducedMotion } from "motion/react";
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ColumnProfile, DatasetProfile, Histogram } from "../types";
import { FAMILIES, behaviourLabel, dayToDate, family, int, num, pct, type Family } from "../format";
import { familyColor } from "./charts/KindsBar";
import { TipRows, useTooltip } from "./charts/Tooltip";

type Show = (e: React.PointerEvent | React.FocusEvent, content: ReactNode) => void;
type Sort = "file" | "missing" | "findings" | "name";

/** True once the element has scrolled near the viewport; then stays true. */
function useSeen<T extends Element>(): [React.RefObject<T | null>, boolean] {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    if (typeof IntersectionObserver === "undefined") { setSeen(true); return; }
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { setSeen(true); io.disconnect(); } }, { rootMargin: "200px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);
  return [ref, seen];
}

/** Merge neighbouring bins so a card never draws more than `max` bars. */
function coarsen(h: Histogram, max = 28): { lo: number; hi: number; c: number }[] {
  const n = h.counts.length;
  const k = Math.max(1, Math.ceil(n / max));
  const out: { lo: number; hi: number; c: number }[] = [];
  for (let i = 0; i < n; i += k) {
    let c = 0;
    for (let j = i; j < Math.min(n, i + k); j++) c += h.counts[j];
    out.push({ lo: h.edges[i], hi: h.edges[Math.min(n, i + k)], c });
  }
  return out;
}

/**
 * Column portraits: one living card per column. All numbers come from the
 * Rust engine's profile; the browser only draws a few dozen SVG shapes per
 * card, and only once the card scrolls into view.
 */
export function GalleryView({ p, openColumn }: { p: DatasetProfile; openColumn: (i: number) => void }) {
  const [q, setQ] = useState("");
  const [fam, setFam] = useState<Family | "all">("all");
  const [sort, setSort] = useState<Sort>("file");
  const { show, hide, node } = useTooltip();
  const fams = useMemo(() => p.columns.map((c) => family(p.discovery?.behaviour[c.index])), [p]);
  const flags = useMemo(() => {
    const m = new Map<string, number>();
    for (const f of p.findings) for (const v of f.variables) m.set(v, (m.get(v) ?? 0) + 1);
    return m;
  }, [p]);
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const f of fams) c[f] = (c[f] ?? 0) + 1;
    return c;
  }, [fams]);
  const list = useMemo(() => {
    const ql = q.toLowerCase();
    const l = p.columns.filter((c) => (fam === "all" || fams[c.index] === fam) && c.name.toLowerCase().includes(ql));
    if (sort === "missing") l.sort((a, b) => b.missing_fraction - a.missing_fraction);
    if (sort === "findings") l.sort((a, b) => (flags.get(b.name) ?? 0) - (flags.get(a.name) ?? 0));
    if (sort === "name") l.sort((a, b) => a.name.localeCompare(b.name));
    return l;
  }, [p, q, fam, sort, fams, flags]);

  return (
    <div>
      <div className="d-flex flex-wrap align-items-center gap-2 mb-3">
        <div className="input-group input-group-sm" style={{ maxWidth: 260 }}>
          <span className="input-group-text"><i className="bi bi-search" /></span>
          <input className="form-control" aria-label="Filter columns" placeholder={`Filter ${p.columns.length} columns`} value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="d-flex flex-wrap gap-1" role="group" aria-label="Show columns that behave as">
          <button type="button" className={`btn btn-sm rounded-pill ${fam === "all" ? "btn-secondary" : "btn-outline-secondary"}`} onClick={() => setFam("all")}>All <span className="opacity-75">{p.columns.length}</span></button>
          {FAMILIES.filter((f) => counts[f.key]).map((f) => (
            <button key={f.key} type="button" className={`btn btn-sm rounded-pill d-inline-flex align-items-center gap-1 ${fam === f.key ? "btn-secondary" : "btn-outline-secondary"}`} onClick={() => setFam(f.key)}>
              <i className="swatch" style={{ background: familyColor(f.key) }} />{f.label} <span className="opacity-75">{counts[f.key]}</span>
            </button>
          ))}
        </div>
        <select className="form-select form-select-sm ms-auto" style={{ width: "auto" }} aria-label="Order" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
          <option value="file">File order</option>
          <option value="findings">Most findings first</option>
          <option value="missing">Most missing first</option>
          <option value="name">By name</option>
        </select>
      </div>
      <div className="row row-cols-1 row-cols-sm-2 row-cols-lg-3 row-cols-xxl-4 g-3 chart position-relative" onPointerLeave={hide}>
        {list.map((c) => (
          <div className="col" key={c.index}>
            <Portrait c={c} f={fams[c.index]} p={p} flags={flags.get(c.name) ?? 0} show={show} onOpen={openColumn} />
          </div>
        ))}
        {node}
      </div>
      {list.length === 0 && <div className="alert alert-secondary">No column matches.</div>}
    </div>
  );
}

const Portrait = memo(function Portrait({ c, f, p, flags, show, onOpen }: { c: ColumnProfile; f: Family; p: DatasetProfile; flags: number; show: Show; onOpen: (i: number) => void }) {
  const [ref, seen] = useSeen<HTMLDivElement>();
  const b = p.discovery?.behaviour[c.index];
  const model = p.discovery?.models?.find((m) => m.column === c.name);
  const color = familyColor(f);
  const n = c.numeric;
  const facts: [string, string][] =
    f === "numbers" && n ? [["Median", num(n.median)], ["Range", `${num(n.min)} – ${num(n.max)}`]]
      : f === "dates" && c.dates ? [["From", c.dates.min], ["To", c.dates.max]]
        : [["Distinct", `${c.distinct_is_exact ? "" : "≈ "}${int(c.distinct)}`], ["Most common", c.top_values[0] ? `${c.top_values[0][0] || "(empty)"} · ${pct(c.top_values[0][1] / Math.max(1, c.present), 0)}` : "–"]];
  return (
    <div ref={ref} className="card h-100 shadow-sm portrait" style={{ "--fam": color } as React.CSSProperties} role="button" tabIndex={0} aria-label={`${c.name}: open column profile`} onClick={() => onOpen(c.index)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(c.index); } }}>
      <div className="card-body d-flex flex-column gap-2 p-3">
        <div className="d-flex align-items-start gap-2">
          <div className="flex-grow-1 min-w-0">
            <div className="fw-semibold text-truncate" title={c.name}>{c.name || `(column ${c.index + 1})`}</div>
            <small className="text-body-secondary d-inline-flex align-items-center gap-1"><i className="swatch" style={{ background: color }} />{behaviourLabel(b)}</small>
          </div>
          <Ring present={c.present} rows={c.rows} seen={seen} />
        </div>
        <div className="portrait-chart">
          {seen && <Picture c={c} f={f} color={color} show={show} />}
        </div>
        <div className="d-flex flex-wrap gap-3 small">
          {facts.map(([k, v]) => <div key={k} className="min-w-0"><div className="text-body-secondary" style={{ fontSize: 11 }}>{k}</div><div className="fw-semibold num text-truncate" style={{ maxWidth: 160 }} title={v}>{v}</div></div>)}
        </div>
        <div className="d-flex flex-wrap gap-1 mt-auto">
          {flags > 0 && <span className="badge bg-warning-subtle text-warning-emphasis border border-warning-subtle fw-normal"><i className="bi bi-flag me-1" />{flags} {flags === 1 ? "finding" : "findings"}</span>}
          {model && <span className="badge bg-body-secondary text-body border fw-normal" title={`Guessed from ${model.features.slice(0, 3).map((x) => x[0]).join(", ")}`}><i className="bi bi-magic me-1" />predictable from its row</span>}
          {model?.significant && <span className="badge bg-danger-subtle text-danger-emphasis border border-danger-subtle fw-normal">{int(model.beyond)} disagree</span>}
        </div>
      </div>
    </div>
  );
});

/** Share of cells present, drawn as a ring that fills when the card appears. */
function Ring({ present, rows, seen }: { present: number; rows: number; seen: boolean }) {
  const reduce = useReducedMotion();
  const share = rows ? present / rows : 0;
  const r = 17, C = 2 * Math.PI * r;
  return (
    <svg width={44} height={44} viewBox="0 0 44 44" role="img" aria-label={`${pct(share)} of cells present`} className="flex-shrink-0">
      <circle cx={22} cy={22} r={r} fill="none" stroke="var(--surface-2)" strokeWidth={5} />
      <motion.circle cx={22} cy={22} r={r} fill="none" stroke={share < 1 ? "var(--status-warning)" : "var(--status-good)"} strokeWidth={5} strokeLinecap="round" strokeDasharray={C} transform="rotate(-90 22 22)"
        initial={reduce ? false : { strokeDashoffset: C }} animate={{ strokeDashoffset: seen || reduce ? C * (1 - share) : C }} transition={{ duration: 0.9, ease: [0.2, 0.8, 0.2, 1] }} />
      <text x={22} y={25.5} textAnchor="middle" fontSize={share < 1 && share >= 0.995 ? 8.5 : 10} fontWeight={600} fill="var(--text-primary)">{share >= 0.995 && share < 1 ? ">99%" : `${Math.floor(share * 100)}%`}</text>
    </svg>
  );
}

const W = 240, H = 72;

function Picture({ c, f, color, show }: { c: ColumnProfile; f: Family; color: string; show: Show }) {
  const reduce = useReducedMotion();
  if (f === "numbers" && c.numeric && c.numeric.count > 1) {
    const n = c.numeric;
    const bins = coarsen(n.histogram);
    const max = Math.max(...bins.map((x) => x.c), 1);
    const lo = n.histogram.edges[0], hi = n.histogram.edges[n.histogram.edges.length - 1];
    const bw = W / bins.length;
    const xm = hi > lo ? ((n.median - lo) / (hi - lo)) * W : W / 2;
    return (
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" width="100%" height={H} role="img" aria-label={`Distribution of ${c.name}, median ${num(n.median)}`}>
        {bins.map((x, i) => {
          const h = x.c > 0 ? Math.max(1.5, (x.c / max) * (H - 4)) : 0;
          return (
            <g key={i}>
              <motion.rect x={i * bw + 1} width={Math.max(1, bw - 2)} y={H - h} height={h} rx={1.5} fill={color} initial={reduce ? false : { scaleY: 0 }} animate={{ scaleY: 1 }} style={{ originY: 1, transformBox: "fill-box" }} transition={{ duration: 0.5, delay: reduce ? 0 : i * 0.018, ease: [0.2, 0.8, 0.2, 1] }} />
              <rect x={i * bw} width={bw} y={0} height={H} fill="transparent" onPointerMove={(e) => show(e, <TipRows title={`${c.name}: ${num(x.lo)} – ${num(x.hi)}`} rows={[["Values", int(x.c)]]} />)} />
            </g>
          );
        })}
        <motion.line x1={xm} x2={xm} y1={0} y2={H} stroke="var(--text-primary)" strokeWidth={1.5} strokeDasharray="3 2" vectorEffect="non-scaling-stroke" initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 0.7 }} transition={{ delay: reduce ? 0 : 0.5 }} pointerEvents="none" />
      </svg>
    );
  }
  if (f === "dates" && c.dates) {
    const bins = coarsen(c.dates.histogram, 48);
    const max = Math.max(...bins.map((x) => x.c), 1);
    const step = W / Math.max(1, bins.length - 1);
    const pts = bins.map((x, i) => [i * step, H - 2 - (x.c / max) * (H - 6)] as const);
    const line = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join("");
    const gid = `g${c.index}`;
    return (
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" width="100%" height={H} role="img" aria-label={`Timeline of ${c.name} from ${c.dates.min} to ${c.dates.max}`}>
        <defs><linearGradient id={gid} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor={color} stopOpacity={0.35} /><stop offset="1" stopColor={color} stopOpacity={0.02} /></linearGradient></defs>
        <motion.path d={`${line}L${W},${H}L0,${H}Z`} fill={`url(#${gid})`} initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.8, delay: reduce ? 0 : 0.3 }} />
        <motion.path d={line} fill="none" stroke={color} strokeWidth={2} vectorEffect="non-scaling-stroke" initial={reduce ? false : { pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.9, ease: "easeOut" }} />
        {bins.map((x, i) => (
          <rect key={i} x={i * step - step / 2} width={step} y={0} height={H} fill="transparent" onPointerMove={(e) => show(e, <TipRows title={`${c.name}: ${dayToDate(x.lo)} – ${dayToDate(x.hi)}`} rows={[["Rows", int(x.c)]]} />)} />
        ))}
      </svg>
    );
  }
  // Labels, keys and text: the share of the most common values (or written shapes for keys).
  const src = f === "key" && c.shapes.length ? c.shapes : c.top_values;
  const top = src.slice(0, 4);
  const total = Math.max(1, c.present);
  const rest = Math.max(0, total - top.reduce((a, [, v]) => a + v, 0));
  const parts: [string, number, string][] = top.map(([k, v], i) => [k === "" ? "(empty)" : k, v, `var(--series-${(i % 5) + 1})`]);
  if (rest > 0) parts.push([f === "key" ? "Other shapes" : "Everything else", rest, "var(--status-neutral)"]);
  let acc = 0;
  return (
    <div>
      <div className="text-body-secondary mb-1" style={{ fontSize: 11 }}>{f === "key" ? "Written shapes (9 = digit, A = letter)" : "Most common values"}</div>
      <div className="d-flex gap-1" style={{ height: 18 }}>
        {parts.map(([k, v, col], i) => {
          const w = v / total;
          const delay = acc;
          acc += w;
          return (
            <motion.div key={i} tabIndex={-1} style={{ background: col, borderRadius: 4, flexBasis: `${w * 100}%`, minWidth: 3, originX: 0 }} initial={reduce ? false : { scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ duration: 0.45, delay: reduce ? 0 : delay * 0.6 }}
              onPointerMove={(e) => show(e, <TipRows title={k} rows={[["Rows", int(v)], ["Share", pct(w)]]} />)} />
          );
        })}
      </div>
      <div className="d-grid gap-1 mt-2" style={{ fontSize: 11.5 }}>
        {parts.slice(0, 3).map(([k, v, col]) => (
          <div key={k} className="d-flex align-items-center gap-1 min-w-0">
            <i className="swatch flex-shrink-0" style={{ background: col }} />
            <span className="text-truncate font-monospace flex-grow-1" title={k}>{k}</span>
            <span className="num text-body-secondary">{pct(v / total, 0)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
