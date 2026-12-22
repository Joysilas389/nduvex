import type { CSSProperties, ReactNode } from "react";
import { FONTS, PALETTES, chartColours, type Palette, LAYOUTS } from "./posterThemes";
import { qrMatrix, qrSvgPath } from "./qr";

// The poster: five designed A0 layouts built from the same blocks. A header with a choice of
// background pattern, the key numbers, a "flow" (every record as a dot, a zoom onto the
// flagged ones, what happened to them, and an end number), up to three chart cards, the
// reasons and methods, a conclusion with actions, and a footer. Charts are drawn in HTML and SVG so they print sharp at A0.
// Colours reach the stylesheet (.pv in styles.css) as CSS variables.

export type ChartKind = "waffle" | "columns" | "donut" | "bars" | "image";
export type Stat = { value: string; label: string };
export type Outcome = { n: string; label: string; desc: string };
export type Figure = { title: string; kind: ChartKind; data: string; note: string; src: string };
export type Poster = {
  kicker: string; title: string; titleHi: string; authors: string;
  stats: Stat[];
  flowEyebrow: string; flowTitle: string; total: string; flagged: string; dotCaption: string;
  outcomes: Outcome[]; endValue: string; endLabel: string;
  figures: Figure[];
  intro: string; methods: string; conclusion: string; conclusionHi: string; actions: string;
  refs: string; ack: string; qr: string;
  palette: number; font: number; square: boolean; layout: number; motif: number;
};

export const W = 1190, H = 1684; // A0 portrait in CSS px

const lines = (t: string) => t.split("\n").map((x) => x.trim()).filter(Boolean);
const num = (t: string) => { const v = Number(String(t).replace(/[^0-9.]/g, "")); return Number.isFinite(v) ? v : 0; };
const fmt = (x: number) => (Number.isInteger(x) ? x.toLocaleString("en-GB") : x.toLocaleString("en-GB", { maximumFractionDigits: 1 }));

/** Rows of "Label, value[, value]"; a first line starting with "#" names the series. */
export function parseRows(t: string): { heads: string[]; rows: { label: string; v: number[] }[] } {
  const heads: string[] = [];
  const rows: { label: string; v: number[] }[] = [];
  for (const raw of t.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("#")) { if (!rows.length) heads.push(...line.slice(1).split(",").map((x) => x.trim()).filter(Boolean)); continue; }
    const parts = line.split(",").map((x) => x.trim());
    const v = parts.slice(1).map((x) => Number(x.replace(/[^0-9.\-]/g, ""))).filter((x) => Number.isFinite(x));
    if (parts[0] && v.length) rows.push({ label: parts[0], v });
  }
  return { heads, rows };
}

const i = (n: number): CSSProperties => ({ ["--i" as string]: n } as CSSProperties);

// Header patterns. They sit behind the title at low contrast, and each group drifts slowly.
function Motif({ k }: { k: number }) {
  if (k === 5) return null;
  const svg = (kids: ReactNode) => <svg className="cells" viewBox="0 0 520 460" aria-hidden="true">{kids}</svg>;
  if (k === 1) {
    // Molecules: ring structures joined by bonds, with atoms at the corners.
    const rings: [number, number, number][] = [[370, 140, 58], [470, 290, 42], [300, 320, 36], [470, 60, 26]];
    const hex = (x: number, y: number, r: number) => Array.from({ length: 6 }, (_, j) => [x + r * Math.cos((Math.PI / 3) * j + Math.PI / 6), y + r * Math.sin((Math.PI / 3) * j + Math.PI / 6)] as const);
    return svg(<>
      <g><path d="M370 140 L470 290 M370 140 L300 320 M370 140 L470 60" stroke="var(--onInk)" strokeWidth="3" opacity=".12" /></g>
      {rings.map(([x, y, r], j) => {
        const pts = hex(x, y, r);
        return <g key={j}><polygon points={pts.map((q) => q.join(",")).join(" ")} fill="none" stroke="var(--onInk)" strokeWidth="3" opacity=".16" />
          <circle cx={x} cy={y} r={r * 0.5} fill="none" stroke="var(--onInk)" strokeWidth="2" opacity=".1" />
          {pts.map(([px, py], m) => <circle key={m} cx={px} cy={py} r={m % 3 ? 5 : 8} fill={m % 3 ? "var(--onInk)" : "var(--hl)"} opacity={m % 3 ? 0.22 : 0.75} />)}</g>;
      })}
    </>);
  }
  if (k === 2) {
    // Network: nodes linked to their near neighbours.
    const n: [number, number][] = [[300, 60], [390, 30], [470, 90], [360, 140], [450, 190], [280, 200], [380, 250], [490, 290], [320, 330], [420, 370], [250, 110], [500, 400], [340, 420]];
    const e: [number, number][] = [];
    n.forEach((a, x) => n.forEach((b, y) => { if (x < y && Math.hypot(a[0] - b[0], a[1] - b[1]) < 125) e.push([x, y]); }));
    return svg(<>
      <g>{e.map(([x, y], j) => <line key={j} x1={n[x][0]} y1={n[x][1]} x2={n[y][0]} y2={n[y][1]} stroke="var(--onInk)" strokeWidth="2" opacity=".14" />)}</g>
      <g>{n.map(([x, y], j) => <circle key={j} cx={x} cy={y} r={j % 4 === 0 ? 11 : 6} fill={j % 4 === 0 ? "var(--hl)" : "var(--onInk)"} opacity={j % 4 === 0 ? 0.75 : 0.25} />)}</g>
    </>);
  }
  if (k === 3) {
    // Waves: stacked curves, one in the highlight colour.
    return svg(<>{Array.from({ length: 7 }, (_, j) => {
      const y = 70 + j * 52, a = 26 + j * 3;
      return <g key={j}><path d={`M220 ${y} C280 ${y - a} 260 ${y + a} 340 ${y} S480 ${y - a} 560 ${y}`} fill="none" stroke={j === 3 ? "var(--hl)" : "var(--onInk)"} strokeWidth={j === 3 ? 4 : 2.5} opacity={j === 3 ? 0.7 : 0.14} /></g>;
    })}</>);
  }
  if (k === 4) {
    // Grid: a field of dots that fades towards the title, a few picked out.
    const pts: ReactNode[] = [];
    for (let r = 0; r < 11; r++) for (let c = 0; c < 9; c++) {
      const x = 190 + c * 38, y = 30 + r * 40, f = Math.max(0, Math.min(1, (x - 190) / 300));
      const hi = (r * 9 + c) % 17 === 5;
      pts.push(<circle key={`${r}-${c}`} cx={x} cy={y} r={hi ? 7 : 3.5} fill={hi ? "var(--hl)" : "var(--onInk)"} opacity={hi ? 0.4 + 0.4 * f : 0.06 + 0.22 * f} />);
    }
    return svg(<g>{pts}</g>);
  }
  // Cells: red cells, a few sickled ones in the highlight colour.
  const discs: [number, number, number][] = [[360, 130, 62], [470, 260, 48], [340, 310, 40], [480, 50, 30], [500, 400, 26], [390, 420, 34]];
  const sick: [number, number, number, number][] = [[440, 190, 0.9, -25], [380, 40, 0.7, 30], [300, 230, 0.8, 160]];
  return svg(<>
    {discs.map(([x, y, r], j) => <g key={`d${j}`}><circle cx={x} cy={y} r={r} fill="var(--onInk)" opacity=".09" /><circle cx={x} cy={y} r={Math.round(r * 0.45)} fill="var(--ink)" opacity=".55" /></g>)}
    {sick.map(([x, y, sc, a], j) => <g key={`s${j}`}><path transform={`translate(${x} ${y}) rotate(${a}) scale(${sc})`} d="M-60 0 C-40 -38 40 -38 60 0 C38 -18 -38 -18 -60 0 Z" fill="var(--hl)" opacity=".75" /></g>)}
  </>);
}

function DotGrid({ total, flagged }: { total: number; flagged: number }) {
  // Above 600 records each dot stands for several, so the grid stays legible.
  const per = total > 600 ? Math.ceil(total / 600) : 1;
  const n = Math.max(0, Math.min(600, Math.ceil(total / per)));
  const f = Math.max(0, Math.min(n, Math.ceil(flagged / per)));
  const hi = new Set(Array.from({ length: f }, (_, k) => Math.floor(((k + 0.5) * n) / Math.max(f, 1))));
  return (
    <>
      <div className="dotgrid">{Array.from({ length: n }, (_, k) => <i key={k} className={hi.has(k) ? "x" : undefined} style={i(k)} />)}</div>
      {per > 1 && <div className="gcap" style={{ marginTop: 4 }}>Each dot is {per} records.</div>}
    </>
  );
}

function Outcomes({ list }: { list: Outcome[] }) {
  const fills = ["var(--chA)", "var(--chB)", "none"];
  let k = 0;
  return (
    <div className="eleven">
      {list.filter((o) => o.label.trim() || o.n.trim()).slice(0, 3).map((o, j) => {
        const count = Math.min(5, Math.max(0, Math.round(num(o.n))));
        return (
          <div className="row11" key={j}>
            <div className="ds">{Array.from({ length: count }, () => <i key={k} style={{ ...i(k++), ...(fills[j] === "none" ? { border: "3px dashed var(--muted)" } : { background: fills[j] }) }} />)}</div>
            <div className="t"><b>{o.n} · {o.label}</b>{o.desc}</div>
          </div>
        );
      })}
    </div>
  );
}

function Waffle({ data }: { data: string }) {
  const { rows } = parseRows(data);
  const total = rows.reduce((a, r) => a + Math.max(0, r.v[0]), 0);
  if (!total) return <Empty />;
  const fills = ["var(--chN)", "var(--chA)", "var(--chA);opacity:.55", "var(--chB)", "var(--accentText)"];
  // Largest-remainder rounding so the squares add to exactly 100.
  const raw = rows.map((r) => (100 * Math.max(0, r.v[0])) / total);
  const cells = raw.map(Math.floor);
  raw.map((x, j) => [x - Math.floor(x), j] as const).sort((a, b) => b[0] - a[0]).slice(0, 100 - cells.reduce((a, b) => a + b, 0)).forEach(([, j]) => { cells[j] += 1; });
  const style = (j: number): CSSProperties => { const [bg, op] = fills[Math.min(j, fills.length - 1)].split(";opacity:"); return { background: bg, opacity: op ? Number(op) : undefined }; };
  let k = 0;
  return (
    <div style={{ display: "flex", gap: 16, alignItems: "center" }}>
      <div className="waffle">{cells.flatMap((c, j) => Array.from({ length: c }, () => <i key={k} style={{ ...style(j), ...i(k++) }} />))}</div>
      <div className="leg" style={{ margin: 0, flex: 1 }}>
        {rows.map((r, j) => (
          <div key={r.label} style={{ alignItems: "flex-start" }}>
            <s style={{ ...style(j), marginTop: 4 }} />
            <span><b>{r.label}</b><br /><span style={{ color: "var(--muted)" }}>{fmt(r.v[0])} · {raw[j].toFixed(1)}%</span></span>
          </div>
        ))}
      </div>
    </div>
  );
}

function Columns({ data }: { data: string }) {
  const { heads, rows } = parseRows(data);
  if (!rows.length) return <Empty />;
  const tot = rows.map((r) => r.v.slice(0, 2).reduce((a, b) => a + Math.max(0, b), 0));
  const max = Math.max(...tot, 1);
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000].find((s) => max / s <= 4) ?? Math.ceil(max / 4);
  const top = Math.ceil(max / step) * step;
  const Wd = 300, Hh = 172, pl = 26, ph = Hh - 22 - 14, bw = (Wd - pl) / rows.length;
  const every = Math.max(1, Math.ceil(rows.length / 7));
  const two = rows.some((r) => r.v.length > 1);
  const names = heads.length ? heads : two ? ["Series 1", "Series 2"] : [];
  return (
    <>
      {names.length > 0 && <div className="leg" style={{ flexDirection: "row", gap: 16, margin: "0 0 8px" }}>{names.slice(0, 2).map((n, j) => <div key={n}><s style={{ background: j ? "var(--chB)" : "var(--chA)" }} />{n}</div>)}</div>}
      <svg viewBox={`0 0 ${Wd} ${Hh}`} width="100%" role="img" aria-label={names.join(" and ") || "Columns"}>
        {Array.from({ length: Math.floor(top / step) }, (_, k) => (k + 1) * step).map((v) => {
          const y = 14 + ph - (ph * v) / top;
          return <g key={v}><line x1={pl} x2={Wd} y1={y} y2={y} stroke="var(--line)" /><text x={pl - 5} y={y + 4} fontSize="10.5" textAnchor="end" fill="var(--muted)">{fmt(v)}</text></g>;
        })}
        {rows.map((r, k) => {
          const x = pl + k * bw + 1.2, w = bw - 2.4, base = 14 + ph;
          const a = (ph * Math.max(0, r.v[0])) / top, b = (ph * Math.max(0, r.v[1] ?? 0)) / top;
          return (
            <g key={k}>
              {a > 0 && <rect className="bar" style={i(k)} x={x} y={base - a} width={w} height={a} fill="var(--chA)" rx="1.5" />}
              {b > 0 && <rect className="bar" style={i(k)} x={x} y={base - a - b} width={w} height={Math.max(b - 1, 0.8)} fill="var(--chB)" rx="1.5" />}
              {tot[k] >= max * 0.6 && <text x={x + w / 2} y={base - a - b - 4} fontSize="10.5" fontWeight="700" textAnchor="middle" fill="var(--text)">{fmt(tot[k])}</text>}
              {k % every === 0 && <text x={x + w / 2} y={Hh - 4} fontSize="11" textAnchor="middle" fill="var(--muted)">{r.label}</text>}
            </g>
          );
        })}
        <line x1={pl} x2={Wd} y1={14 + ph} y2={14 + ph} stroke="var(--muted)" />
      </svg>
    </>
  );
}

function Donut({ data }: { data: string }) {
  const { rows } = parseRows(data);
  const total = rows.reduce((a, r) => a + Math.max(0, r.v[0]), 0);
  if (!total || !rows.length) return <Empty />;
  const f = Math.max(0, rows[0].v[0]) / total;
  const r = 66, C = 2 * Math.PI * r;
  return (
    <>
      <div style={{ display: "flex", justifyContent: "center" }}>
        <svg viewBox="0 0 200 200" width="170" height="170" role="img" aria-label={`${Math.round(f * 100)}% ${rows[0].label}`}>
          <circle cx="100" cy="100" r={r} fill="none" stroke="var(--chN)" strokeWidth="24" opacity=".45" />
          <circle className="arc" style={{ ["--len" as string]: C * f } as CSSProperties} cx="100" cy="100" r={r} fill="none" stroke="var(--chA)" strokeWidth="24" strokeDasharray={`${C * f} ${C}`} transform="rotate(-90 100 100)" />
          <text x="100" y="104" textAnchor="middle" fontSize="44" fontWeight="700" fill="var(--num)" style={{ fontFamily: "var(--fh)" }}>{Math.round(f * 100)}%</text>
          <text x="100" y="128" textAnchor="middle" fontSize="13" fill="var(--muted)">{fmt(rows[0].v[0])} of {fmt(total)}</text>
        </svg>
      </div>
      <div className="leg">{rows.slice(0, 3).map((x, j) => <div key={x.label}><s style={{ background: j ? "var(--chN)" : "var(--chA)", opacity: j ? 0.45 : 1 }} />{x.label}<em>{fmt(x.v[0])}</em></div>)}</div>
    </>
  );
}

function Bars({ data }: { data: string }) {
  const { rows } = parseRows(data);
  const total = rows.reduce((a, r) => a + Math.max(0, r.v[0]), 0);
  const max = Math.max(...rows.map((r) => r.v[0]), 1);
  if (!rows.length) return <Empty />;
  return (
    <div className="hbars">
      {rows.slice(0, 10).map((r, k) => (
        <div className="r" key={r.label}>
          <b>{r.label}</b>
          <span className="t"><i style={{ width: `${(100 * Math.max(0, r.v[0])) / max}%`, background: k ? "var(--chA)" : "var(--chB)", ...i(k) }} /></span>
          <span style={{ textAlign: "right", whiteSpace: "nowrap" }}><b>{total ? `${((100 * r.v[0]) / total).toFixed(1)}%` : ""}</b> <span style={{ color: "var(--muted)" }}>{fmt(r.v[0])}</span></span>
        </div>
      ))}
    </div>
  );
}

const Empty = () => <div className="ph">Type the chart's data: one line per group, as “Label, value”.</div>;

export function PosterChart({ x }: { x: Figure }) {
  if (x.kind === "image") return x.src ? <img className="figimg" src={x.src} alt={x.title} /> : <div className="ph">Add a picture</div>;
  if (x.kind === "columns") return <Columns data={x.data} />;
  if (x.kind === "donut") return <Donut data={x.data} />;
  if (x.kind === "bars") return <Bars data={x.data} />;
  return <Waffle data={x.data} />;
}
const Chart = PosterChart;

function Icon({ k }: { k: number }) {
  const p: ReactNode[] = [
    <><rect x="7" y="10" width="26" height="23" rx="4" fill="none" stroke="var(--accentText)" strokeWidth="2.4" /><path d="M7 17 H33 M14 6 V12 M26 6 V12" stroke="var(--accentText)" strokeWidth="2.4" strokeLinecap="round" /></>,
    <path d="M20 6 C26 14 31 20 31 25 A11 11 0 0 1 9 25 C9 20 14 14 20 6 Z" fill="none" stroke="var(--accentText)" strokeWidth="2.4" strokeLinejoin="round" />,
    <path d="M8 32 H33 M12 28 V19 M19 28 V12 M26 28 V22" stroke="var(--accentText)" strokeWidth="3" strokeLinecap="round" />,
  ];
  return <svg viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="19" fill="var(--soft)" />{p[k % 3]}</svg>;
}

/** CSS variables for a palette and type pairing. */
export function sheetVars(c: Palette, font: number, square: boolean): CSSProperties {
  const f = FONTS[font] ?? FONTS[0];
  const k = chartColours(c);
  const v: Record<string, string> = {
    "--ink": c.ink, "--onInk": c.onInk, "--hl": c.hl, "--accent": c.accent, "--onAccent": c.onAccent, "--accentText": c.accentText,
    "--paper": c.paper, "--card": c.card, "--line": c.line, "--text": c.text, "--muted": c.muted, "--head": c.head, "--num": c.num, "--soft": c.soft,
    "--chA": k.a, "--chB": k.b, "--chN": k.n, "--fh": f.head, "--fb": f.body, "--r": square ? "0px" : "14px",
  };
  return v as CSSProperties;
}

type Parts = { d: Poster; figs: Figure[]; steps: string[]; acts: string[] };

function Head({ d }: { d: Poster }) {
  return (
    <>
      {d.kicker.trim() && <div className="kick">{d.kicker}</div>}
      <h1>{d.title} {d.titleHi.trim() && <em>{d.titleHi}</em>}</h1>
      <div className="auth">{d.authors}</div>
    </>
  );
}

function Kpis({ d, cls }: { d: Poster; cls: string }) {
  const list = d.stats.filter((s) => s.value.trim());
  return (
    <div className={cls} style={cls === "skpis" ? undefined : { gridTemplateColumns: `repeat(${Math.max(1, list.length)}, 1fr)` }}>
      {list.map((s, k) => <div className="kpi" key={k}><b>{s.value}</b><span>{s.label}</span></div>)}
    </div>
  );
}

const FlowHead = ({ d }: { d: Poster }) => <>{d.flowEyebrow.trim() && <div className="eyebrow">{d.flowEyebrow}</div>}<h2>{d.flowTitle}</h2></>;
const Dots = ({ d }: { d: Poster }) => <><DotGrid total={num(d.total)} flagged={num(d.flagged)} /><div className="gcap">{d.dotCaption}</div></>;
const Arrow = () => (
  <div style={{ display: "flex", justifyContent: "center" }}>
    <svg viewBox="0 0 64 40" width="64" height="40" aria-hidden="true"><path d="M6 20 H52 M40 8 L54 20 L40 32" stroke="var(--muted)" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
  </div>
);
const Zero = ({ d }: { d: Poster }) => <div className="zero"><b>{d.endValue}</b><span>{d.endLabel}</span></div>;
const Zoom = () => (
  <div>
    <svg viewBox="0 0 76 300" width="56" height="210" preserveAspectRatio="none" aria-hidden="true">
      <path d="M0 120 L76 0 L76 300 L0 180 Z" fill="var(--chB)" opacity=".12" />
      <path d="M0 120 L76 0 M0 180 L76 300" stroke="var(--chB)" strokeWidth="1.5" opacity=".45" fill="none" />
    </svg>
  </div>
);

/** The flow across one row: dots, zoom, outcomes and, unless the header holds it, the end number. */
function FlowRow({ d, end = true }: { d: Poster; end?: boolean }) {
  return (
    <section>
      <FlowHead d={d} />
      <div className="cascade" style={end ? undefined : { gridTemplateColumns: "396px 56px 1fr" }}>
        <div><Dots d={d} /></div><Zoom /><Outcomes list={d.outcomes} />
        {end && <><Arrow /><Zero d={d} /></>}
      </div>
    </section>
  );
}
/** The flow stacked: dots across the width, then outcomes and the end number. */
function FlowStack({ d }: { d: Poster }) {
  return (
    <section className="fstack">
      <FlowHead d={d} />
      <div className="fdots"><Dots d={d} /></div>
      <div className="frow"><Outcomes list={d.outcomes} /><Arrow /><Zero d={d} /></div>
    </section>
  );
}

const Card = ({ x }: { x: Figure }) => <div className="pcard"><h3>{x.title}</h3><Chart x={x} />{x.note.trim() && <div className="note">{x.note}</div>}</div>;
function Cards({ figs, cls = "three" }: { figs: Figure[]; cls?: string }) {
  if (!figs.length) return null;
  return <section className={cls} style={cls === "three" ? { gridTemplateColumns: `repeat(${figs.length}, 1fr)` } : undefined}>{figs.map((x, k) => <Card x={x} key={k} />)}</section>;
}

const Why = ({ d }: { d: Poster }) => (d.intro.trim() ? <><h3>Why this study</h3><p>{d.intro}</p></> : null);
const Steps = ({ steps }: { steps: string[] }) => (steps.length ? <><h3>What we did</h3><div className="steps">{steps.map((s, k) => <div className="step" key={k}><Icon k={k} /><span>{s}</span></div>)}</div></> : null);
const Quote = ({ d }: { d: Poster }) => <><div className="eyebrow">What this means</div><div className="q">{d.conclusion} {d.conclusionHi.trim() && <em>{d.conclusionHi}</em>}</div></>;
const Acts = ({ acts, cls = "acts" }: { acts: string[]; cls?: string }) => (acts.length ? <><div className="eyebrow">What would change it</div><div className={cls}>{acts.slice(0, 4).map((a, k) => <div key={k}>{a}</div>)}</div></> : null);
const Panel = ({ d, acts }: { d: Poster; acts: string[] }) => <div className="panel"><Quote d={d} /><Acts acts={acts} /></div>;
const Low = ({ d, steps, acts }: Parts) => <section className="low"><div className="why"><Why d={d} /><Steps steps={steps} /></div><Panel d={d} acts={acts} /></section>;
function Foot({ d }: { d: Poster }) {
  const mat = d.qr.trim() ? qrMatrix(d.qr.trim()) : null;
  const svg = mat ? qrSvgPath(mat) : null;
  return (
    <footer className="ft">
      <div>{d.refs}</div>
      <div>{d.ack}</div>
      {svg ? (
        <div className="nd-qr-wrap" title={d.qr}>
          <svg viewBox={`-4 -4 ${svg.size + 8} ${svg.size + 8}`} width="96" height="96" shapeRendering="crispEdges" role="img" aria-label={`QR code: ${d.qr}`}>
            <rect x="-4" y="-4" width={svg.size + 8} height={svg.size + 8} fill="#ffffff" />
            <path d={svg.d} fill="#111827" />
          </svg>
          <span className="nd-qr-label">{d.qr.replace(/^https?:\/\//, "").slice(0, 26)}</span>
        </div>
      ) : (
        <div className="qr">{d.qr || "Add DOI or URL for QR"}</div>
      )}
    </footer>
  );
}

/** Cascade: the flow as the hero, under a header with the numbers on a floating card. */
function Cascade(p: Parts) {
  const { d } = p;
  return (
    <>
      <header className="hd"><Motif k={d.motif} /><Head d={d} /></header>
      <Kpis d={d} cls="kpis" />
      <div className="body"><FlowRow d={d} /><Cards figs={p.figs} /><Low {...p} /></div>
      <Foot d={d} />
    </>
  );
}
/** Sidebar: a coloured column with the title, numbers and conclusion; the evidence beside it. */
function Sidebar(p: Parts) {
  const { d, figs, steps, acts } = p;
  return (
    <>
      <aside className="side">
        <Motif k={d.motif} /><Head d={d} /><Kpis d={d} cls="skpis" />
        <div className="sconc"><Quote d={d} /></div>
      </aside>
      <div className="main">
        <FlowStack d={d} />
        <Cards figs={figs.slice(0, 2)} cls="two" />
        <section className="two">{figs[2] ? <Card x={figs[2]} /> : <div className="why"><Why d={d} /></div>}<div className="why"><Steps steps={steps} /></div></section>
        <section className="two"><div className="why">{figs[2] && <Why d={d} />}</div><div><Acts acts={acts} cls="acts1" /></div></section>
        <Foot d={d} />
      </div>
    </>
  );
}
/** Big number: the end number as a large badge in the header, the numbers on a coloured band. */
function BigNumber(p: Parts) {
  const { d } = p;
  return (
    <>
      <header className="hd">
        <Motif k={d.motif} />
        <div style={{ position: "relative" }}><Head d={d} /></div>
        <div className="big"><b>{d.endValue}</b><span>{d.endLabel}</span>{d.flagged.trim() && <small>of {d.flagged} flagged</small>}</div>
      </header>
      <Kpis d={d} cls="kband" />
      <div className="body"><FlowRow d={d} end={false} /><Cards figs={p.figs} /><Low {...p} /></div>
      <Foot d={d} />
    </>
  );
}
/** Editorial: a light, rule-led header and two columns, like a journal page. */
function Editorial(p: Parts) {
  const { d, figs, steps, acts } = p;
  return (
    <>
      <header className="hd"><Head d={d} /><Kpis d={d} cls="kline" /></header>
      <div className="body">
        <div className="cols">
          <div className="lcol"><div className="why"><Why d={d} /></div><div className="why"><Steps steps={steps} /></div>{figs[2] && <Card x={figs[2]} />}</div>
          <div className="rcol"><FlowStack d={d} /><Cards figs={figs.slice(0, 2)} cls="two" /><Panel d={d} acts={acts} /></div>
        </div>
      </div>
      <Foot d={d} />
    </>
  );
}
/** Bands: full-width bands: a header with the numbers, a tinted flow band, then charts and text. */
function Bands(p: Parts) {
  const { d } = p;
  return (
    <>
      <header className="hd"><Motif k={d.motif} /><Head d={d} /><Kpis d={d} cls="hk" /></header>
      <div className="band"><FlowRow d={d} /></div>
      <div className="body"><Cards figs={p.figs} /><Low {...p} /></div>
      <Foot d={d} />
    </>
  );
}

const VIEWS = [Cascade, Sidebar, BigNumber, Editorial, Bands];
const CLS = ["la", "lb", "lc", "ld", "le"];

export function Sheet({ d, still = false }: { d: Poster; still?: boolean }) {
  const c = PALETTES[d.palette] ?? PALETTES[0];
  const lay = LAYOUTS[d.layout] ?? LAYOUTS[0];
  const View = VIEWS[lay.base];
  const parts: Parts = { d, figs: d.figures.filter((x) => x.title.trim() || x.data.trim() || x.src), steps: lines(d.methods), acts: lines(d.actions) };
  return (
    <div className={`pv ${CLS[lay.base]}${lay.v ? ` ${lay.v}` : ""}${still ? " still" : ""}`} style={sheetVars(c, d.font, d.square)}>
      <View {...parts} />
    </div>
  );
}
