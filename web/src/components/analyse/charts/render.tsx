import { motion, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";
import type { ChartResult, Dist } from "../../../types";
import { int, num } from "../../../format";
import { TipRows, ticks, useTooltip } from "../../charts/Tooltip";
import type { ChartType } from "./suggest";

export interface ChartOpts { title: string; xLabel: string; yLabel: string; colors: string[]; widthMm: number }

const FONT = 11;
const ease = [0.2, 0.8, 0.2, 1] as const;

/** A journal-ready SVG chart drawn from engine results. Sizes are in CSS pixels at 96 dpi. */
export function ChartSVG({ r, type, o, svgRef }: { r: ChartResult; type: ChartType; o: ChartOpts; svgRef: React.RefObject<SVGSVGElement | null> }) {
  const reduce = !!useReducedMotion();
  const { show, hide, node } = useTooltip();
  const W = Math.round(o.widthMm * 3.78);
  const d = r.data;
  const k = r.groups.length;
  const col = (i: number) => o.colors[i % o.colors.length];
  const horizontalCounts = d.shape === "counts" && type !== "donut";
  const nBands = d.shape === "counts" ? (type === "stacked_percent" ? k : d.levels.length) : 0;
  const H = horizontalCounts ? Math.max(180, 70 + nBands * Math.max(18, (type === "stacked_percent" ? 1 : Math.min(k, 4)) * 9 + 8)) : type === "donut" ? Math.round(W * 0.62) : Math.round(Math.max(200, W * 0.68));
  const titleH = o.title ? 22 : 4;
  const legendItems: [string, string][] =
    d.shape === "counts" && (type === "stacked_percent" || type === "donut") ? d.levels.slice(0, 8).map((l, i) => [l, col(i)]) : k > 1 ? r.groups.map((g, i) => [g, col(i)]) : [];
  const legendH = legendItems.length ? 18 : 0;
  const M = { t: titleH + legendH + 8, r: 14, b: 40, l: horizontalCounts ? Math.min(W * 0.38, 18 + 6.2 * Math.max(...(type === "stacked_percent" ? r.groups : d.shape === "counts" ? d.levels : [""]).map((s) => Math.min(s.length, 22)))) : 50 };
  const pw = W - M.l - M.r, ph = H - M.t - M.b;
  const yText = (s: string) => (s.length > 22 ? s.slice(0, 21) + "…" : s);
  let body: ReactNode = null;
  let axes: ReactNode = null;

  const yAxis = (lo: number, hi: number, fmt = (v: number) => num(v)) => {
    const ys = (v: number) => M.t + ph - ((v - lo) / (hi - lo || 1)) * ph;
    axes = (
      <g>
        {ticks(lo, hi, Math.max(3, Math.floor(ph / 45))).map((t) => (
          <g key={t}>
            <line x1={M.l} x2={W - M.r} y1={ys(t)} y2={ys(t)} stroke="var(--grid)" />
            <text x={M.l - 6} y={ys(t) + 3.5} textAnchor="end" fontSize={FONT - 1} fill="var(--text-secondary)">{fmt(t)}</text>
          </g>
        ))}
        <text transform={`translate(12 ${M.t + ph / 2}) rotate(-90)`} textAnchor="middle" fontSize={FONT} fill="var(--text-primary)">{o.yLabel}</text>
      </g>
    );
    return ys;
  };
  const xAxisLabel = <text x={M.l + pw / 2} y={H - 6} textAnchor="middle" fontSize={FONT} fill="var(--text-primary)">{o.xLabel}</text>;

  if (d.shape === "numbers") {
    const banded = d.categories.length > 0 || (k > 1 && !["histogram", "density"].includes(type));
    if (!banded) {
      // Histogram or density over the value axis.
      const lo = d.edges[0], hi = d.edges[d.edges.length - 1];
      const xs = (v: number) => M.l + ((v - lo) / (hi - lo || 1)) * pw;
      const xt = ticks(lo, hi, Math.max(3, Math.floor(pw / 70)));
      const xTicks = <g>{xt.map((t) => <g key={t}><line x1={xs(t)} x2={xs(t)} y1={M.t + ph} y2={M.t + ph + 4} stroke="var(--text-secondary)" /><text x={xs(t)} y={M.t + ph + 16} textAnchor="middle" fontSize={FONT - 1} fill="var(--text-secondary)">{num(t)}</text></g>)}</g>;
      if (type === "density") {
        const maxD = Math.max(...d.panels.flatMap((p) => p.dist.density), 1e-12);
        const ys = yAxis(0, maxD, (v) => num(v, 2));
        const gx = (v: number) => M.l + ((v - lo) / (hi - lo || 1)) * pw;
        body = d.panels.map((p, i) => {
          const pts = d.grid.map((g, j) => `${Math.max(M.l, Math.min(W - M.r, gx(g)))},${ys(p.dist.density[j])}`);
          return (
            <g key={i}>
              <motion.path d={`M${pts.join("L")}L${W - M.r},${M.t + ph}L${M.l},${M.t + ph}Z`} fill={col(p.group)} fillOpacity={0.15} initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: reduce ? 0 : 0.4 }} />
              <motion.path d={`M${pts.join("L")}`} fill="none" stroke={col(p.group)} strokeWidth={2} initial={reduce ? false : { pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.8, delay: reduce ? 0 : i * 0.1, ease }} />
            </g>
          );
        });
      } else {
        const maxC = Math.max(...d.panels.flatMap((p) => p.dist.hist), 1);
        const ys = yAxis(0, maxC, (v) => int(v));
        const bw = pw / (d.edges.length - 1);
        body = d.panels.map((p, gi) => (
          <g key={gi}>
            {p.dist.hist.map((c, i) => {
              const h = M.t + ph - ys(c);
              return (
                <g key={i}>
                  <motion.rect x={M.l + i * bw + 0.5} width={Math.max(0.5, bw - 1)} y={ys(c)} height={h} fill={col(p.group)} fillOpacity={k > 1 ? 0.55 : 1} initial={reduce ? false : { scaleY: 0 }} animate={{ scaleY: 1 }} style={{ originY: 1, transformBox: "fill-box" }} transition={{ duration: 0.45, delay: reduce ? 0 : i * 0.012, ease }} />
                  <rect x={M.l + i * bw} width={bw} y={M.t} height={ph} fill="transparent" onPointerMove={(e) => show(e, <TipRows title={`${num(d.edges[i])} – ${num(d.edges[i + 1])}`} rows={[[r.groups[p.group], int(c)]]} />)} />
                </g>
              );
            })}
          </g>
        ));
      }
      axes = <g>{axes}{xTicks}{xAxisLabel}</g>;
    } else {
      // Banded: categories (or groups) along x, values up the y axis.
      const cats = d.categories.length ? d.categories : r.groups;
      const sub = d.categories.length ? k : 1;
      const panelAt = (ci: number, g: number) => d.panels.find((p) => (d.categories.length ? p.category === cats[ci] && p.group === g : p.group === ci));
      const all = d.panels.map((p) => p.dist);
      const bar = type === "bar_mean";
      let lo: number, hi: number;
      if (type === "mean_ci" || bar) {
        lo = Math.min(...all.map((x) => x.ci_low)); hi = Math.max(...all.map((x) => x.ci_high));
        if (bar) { lo = Math.min(0, lo); hi = Math.max(0, hi); }
      } else if (type === "violin") {
        lo = d.grid[0]; hi = d.grid[d.grid.length - 1];
      } else {
        lo = Math.min(...all.map((x) => Math.min(x.whisker_low, ...x.outliers))); hi = Math.max(...all.map((x) => Math.max(x.whisker_high, ...x.outliers)));
      }
      const padv = (hi - lo) * 0.05 || 1;
      if (!bar || lo < 0) lo -= padv;
      hi += padv;
      const ys = yAxis(lo, hi);
      const band = pw / cats.length;
      const slot = (band * 0.8) / sub;
      const cx = (ci: number, g: number) => M.l + ci * band + band * 0.1 + slot * (g + 0.5);
      const maxD = Math.max(...all.flatMap((x) => x.density), 1e-12);
      const shapes: ReactNode[] = [];
      cats.forEach((cat, ci) => {
        for (let g = 0; g < sub; g++) {
          const p = panelAt(ci, g);
          if (!p) continue;
          const s: Dist = p.dist;
          const c = col(d.categories.length ? g : ci);
          const x = cx(ci, g);
          const w = Math.min(slot * 0.7, 46);
          const delay = reduce ? 0 : (ci * sub + g) * 0.06;
          const tip = <TipRows title={`${cat}${d.categories.length && k > 1 ? ` · ${r.groups[g]}` : ""}`} rows={[["n", int(s.n)], ["Median [IQR]", `${num(s.median)} [${num(s.q1)}–${num(s.q3)}]`], ["Mean (95% CI)", `${num(s.mean)} (${num(s.ci_low)}–${num(s.ci_high)})`]]} />;
          const hit = <rect x={x - slot / 2} width={slot} y={M.t} height={ph} fill="transparent" onPointerMove={(e) => show(e, tip)} />;
          if (type === "box") {
            shapes.push(
              <motion.g key={`${ci}-${g}`} initial={reduce ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, delay }}>
                <line x1={x} x2={x} y1={ys(s.whisker_low)} y2={ys(s.q1)} stroke="var(--text-primary)" />
                <line x1={x} x2={x} y1={ys(s.q3)} y2={ys(s.whisker_high)} stroke="var(--text-primary)" />
                <line x1={x - w / 4} x2={x + w / 4} y1={ys(s.whisker_low)} y2={ys(s.whisker_low)} stroke="var(--text-primary)" />
                <line x1={x - w / 4} x2={x + w / 4} y1={ys(s.whisker_high)} y2={ys(s.whisker_high)} stroke="var(--text-primary)" />
                <rect x={x - w / 2} width={w} y={ys(s.q3)} height={Math.max(1, ys(s.q1) - ys(s.q3))} rx={3} fill={c} fillOpacity={0.8} stroke="var(--text-primary)" strokeWidth={1} />
                <line x1={x - w / 2} x2={x + w / 2} y1={ys(s.median)} y2={ys(s.median)} stroke="var(--text-primary)" strokeWidth={2} />
                {s.outliers.map((v, j) => <circle key={j} cx={x} cy={ys(v)} r={2} fill="none" stroke={c} />)}
                {hit}
              </motion.g>,
            );
          } else if (type === "violin") {
            const half = slot * 0.45;
            const pts = d.grid.map((gv, j) => [x + (s.density[j] / maxD) * half, ys(gv)] as const);
            const left = [...pts].reverse().map(([px, py]) => `${2 * x - px},${py}`);
            shapes.push(
              <g key={`${ci}-${g}`}>
                <motion.path d={`M${pts.map(([a, b]) => `${a},${b}`).join("L")}L${left.join("L")}Z`} fill={c} fillOpacity={0.7} stroke={c} initial={reduce ? false : { scaleX: 0 }} animate={{ scaleX: 1 }} style={{ originX: 0.5, transformBox: "fill-box" }} transition={{ duration: 0.5, delay, ease }} />
                <rect x={x - 3} width={6} y={ys(s.q3)} height={Math.max(1, ys(s.q1) - ys(s.q3))} fill="var(--text-primary)" />
                <circle cx={x} cy={ys(s.median)} r={2.5} fill="var(--bs-body-bg)" />
                {hit}
              </g>,
            );
          } else {
            const y0 = ys(bar ? 0 : s.mean);
            shapes.push(
              <g key={`${ci}-${g}`}>
                {bar && <motion.rect x={x - w / 2} width={w} y={Math.min(ys(s.mean), ys(0))} height={Math.abs(ys(0) - ys(s.mean))} rx={2} fill={c} initial={reduce ? false : { scaleY: 0 }} animate={{ scaleY: 1 }} style={{ originY: s.mean >= 0 ? 1 : 0, transformBox: "fill-box" }} transition={{ duration: 0.5, delay, ease }} />}
                <motion.line x1={x} x2={x} y1={ys(s.ci_low)} y2={ys(s.ci_high)} stroke={bar ? "var(--text-primary)" : c} strokeWidth={bar ? 1.25 : 2.5} strokeLinecap="round" initial={reduce ? false : { pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.4, delay: delay + 0.2 }} />
                <line x1={x - 5} x2={x + 5} y1={ys(s.ci_low)} y2={ys(s.ci_low)} stroke={bar ? "var(--text-primary)" : c} strokeWidth={1.25} />
                <line x1={x - 5} x2={x + 5} y1={ys(s.ci_high)} y2={ys(s.ci_high)} stroke={bar ? "var(--text-primary)" : c} strokeWidth={1.25} />
                {!bar && <motion.circle cx={x} cy={y0} r={4.5} fill={c} stroke="var(--bs-body-bg)" strokeWidth={1.5} initial={reduce ? false : { scale: 0 }} animate={{ scale: 1 }} style={{ transformBox: "fill-box", originX: 0.5, originY: 0.5 }} transition={{ delay: delay + 0.3 }} />}
                {hit}
              </g>,
            );
          }
        }
      });
      body = shapes;
      axes = (
        <g>
          {axes}
          {cats.map((c, ci) => <text key={c} x={M.l + ci * band + band / 2} y={M.t + ph + 16} textAnchor="middle" fontSize={FONT - 1} fill="var(--text-primary)">{c.length > Math.max(4, band / 6.5) ? c.slice(0, Math.max(3, Math.floor(band / 6.5) - 1)) + "…" : c}</text>)}
          {xAxisLabel}
        </g>
      );
    }
  } else if (d.shape === "counts") {
    const tot = r.groups.map((_, g) => d.counts.reduce((a, row) => a + row[g], 0));
    if (type === "donut") {
      const t = d.counts.map((row) => row.reduce((a, b) => a + b, 0));
      const all = t.reduce((a, b) => a + b, 0) || 1;
      const R = Math.min(W, H - M.t) * 0.36, cx0 = W / 2, cy0 = M.t + (H - M.t) / 2;
      let acc = 0;
      body = t.map((v, i) => {
        const a0 = (acc / all) * Math.PI * 2 - Math.PI / 2;
        acc += v;
        const a1 = (acc / all) * Math.PI * 2 - Math.PI / 2;
        const large = a1 - a0 > Math.PI ? 1 : 0;
        const p = (a: number, rr: number) => `${cx0 + rr * Math.cos(a)},${cy0 + rr * Math.sin(a)}`;
        return <motion.path key={i} d={`M${p(a0, R)}A${R},${R} 0 ${large} 1 ${p(a1, R)}L${p(a1, R * 0.58)}A${R * 0.58},${R * 0.58} 0 ${large} 0 ${p(a0, R * 0.58)}Z`} fill={col(i)} stroke="var(--bs-body-bg)" strokeWidth={2} initial={reduce ? false : { opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} style={{ transformBox: "view-box", originX: `${cx0}px`, originY: `${cy0}px` }} transition={{ delay: reduce ? 0 : i * 0.07 }} onPointerMove={(e) => show(e, <TipRows title={d.levels[i]} rows={[["n", int(v)], ["Share", `${((v / all) * 100).toFixed(1)}%`]]} />)} />;
      });
    } else if (type === "stacked_percent") {
      const band = ph / k;
      const xs = (v: number) => M.l + v * pw;
      body = r.groups.map((g, gi) => {
        let acc = 0;
        return (
          <g key={g}>
            <text x={M.l - 6} y={M.t + gi * band + band / 2 + 4} textAnchor="end" fontSize={FONT} fill="var(--text-primary)">{yText(g)}</text>
            {d.levels.map((l, li) => {
              const s = tot[gi] ? d.counts[li][gi] / tot[gi] : 0;
              const x0 = xs(acc);
              acc += s;
              return <motion.rect key={l} x={x0} width={Math.max(0, xs(acc) - x0 - (s > 0 ? 1 : 0))} y={M.t + gi * band + band * 0.18} height={band * 0.64} fill={col(li)} initial={reduce ? false : { scaleX: 0 }} animate={{ scaleX: 1 }} style={{ originX: 0, transformBox: "fill-box" }} transition={{ duration: 0.45, delay: reduce ? 0 : gi * 0.08 + li * 0.04 }} onPointerMove={(e) => show(e, <TipRows title={`${g} · ${l}`} rows={[["n", int(d.counts[li][gi])], ["Share", `${(s * 100).toFixed(1)}%`]]} />)} />;
            })}
          </g>
        );
      });
      axes = <g>{[0, 0.25, 0.5, 0.75, 1].map((t) => <g key={t}><line x1={xs(t)} x2={xs(t)} y1={M.t} y2={M.t + ph} stroke="var(--grid)" /><text x={xs(t)} y={M.t + ph + 14} textAnchor="middle" fontSize={FONT - 1} fill="var(--text-secondary)">{t * 100}%</text></g>)}<text x={M.l + pw / 2} y={H - 6} textAnchor="middle" fontSize={FONT} fill="var(--text-primary)">{o.xLabel}</text></g>;
    } else {
      const pct = type === "bar_percent";
      const val = (li: number, g: number) => (pct ? (tot[g] ? d.counts[li][g] / tot[g] : 0) : d.counts[li][g]);
      const max = Math.max(...d.levels.flatMap((_, li) => r.groups.map((__, g) => val(li, g))), pct ? 0.01 : 1);
      const xs = (v: number) => M.l + (v / max) * pw;
      const band = ph / d.levels.length;
      const bh = (band * 0.76) / k;
      const xt = ticks(0, max, Math.max(3, Math.floor(pw / 70)));
      axes = <g>{xt.map((t) => <g key={t}><line x1={xs(t)} x2={xs(t)} y1={M.t} y2={M.t + ph} stroke="var(--grid)" /><text x={xs(t)} y={M.t + ph + 14} textAnchor="middle" fontSize={FONT - 1} fill="var(--text-secondary)">{pct ? `${Math.round(t * 100)}%` : int(t)}</text></g>)}<text x={M.l + pw / 2} y={H - 6} textAnchor="middle" fontSize={FONT} fill="var(--text-primary)">{o.xLabel}</text></g>;
      body = d.levels.map((l, li) => (
        <g key={l}>
          <text x={M.l - 6} y={M.t + li * band + band / 2 + 4} textAnchor="end" fontSize={FONT} fill="var(--text-primary)">{yText(l)}</text>
          {r.groups.map((g, gi) => {
            const v = val(li, gi);
            return <motion.rect key={g} x={M.l} width={Math.max(0.5, xs(v) - M.l)} y={M.t + li * band + band * 0.12 + gi * bh} height={Math.max(1, bh - 1)} rx={2} fill={col(gi)} initial={reduce ? false : { scaleX: 0 }} animate={{ scaleX: 1 }} style={{ originX: 0, transformBox: "fill-box" }} transition={{ duration: 0.5, delay: reduce ? 0 : li * 0.04 + gi * 0.03, ease }} onPointerMove={(e) => show(e, <TipRows title={k > 1 ? `${l} · ${g}` : l} rows={[["n", int(d.counts[li][gi])], ["Share", tot[gi] ? `${((d.counts[li][gi] / tot[gi]) * 100).toFixed(1)}%` : "–"]]} />)} />;
          })}
        </g>
      ));
    }
  } else if (d.shape === "scatter") {
    const xsV = d.points.map((p) => p[0]), ysV = d.points.map((p) => p[1]);
    const [xl, xh] = [Math.min(...xsV), Math.max(...xsV)], [yl, yh] = [Math.min(...ysV), Math.max(...ysV)];
    const px = (xh - xl) * 0.04 || 1, py = (yh - yl) * 0.04 || 1;
    const lo = xl - px, hi = xh + px;
    const ys = yAxis(yl - py, yh + py);
    const xs = (v: number) => M.l + ((v - lo) / (hi - lo || 1)) * pw;
    const xt = ticks(lo, hi, Math.max(3, Math.floor(pw / 70)));
    axes = <g>{axes}{xt.map((t) => <g key={t}><line x1={xs(t)} x2={xs(t)} y1={M.t} y2={M.t + ph} stroke="var(--grid)" /><text x={xs(t)} y={M.t + ph + 16} textAnchor="middle" fontSize={FONT - 1} fill="var(--text-secondary)">{num(t)}</text></g>)}{xAxisLabel}</g>;
    const rr = d.points.length > 1500 ? 1.6 : 2.4;
    body = (
      <g>
        <motion.g initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.6 }}>
          {d.points.map((p, i) => <circle key={i} cx={xs(p[0])} cy={ys(p[1])} r={rr} fill={col(p[2])} fillOpacity={0.55} />)}
        </motion.g>
        {type === "scatter_fit" && d.fits.filter((f) => (k > 1 ? f.group !== null : true)).map((f, i) => (
          <motion.line key={i} x1={xs(lo)} x2={xs(hi)} y1={ys(f.intercept + f.slope * lo)} y2={ys(f.intercept + f.slope * hi)} stroke={k > 1 && f.group !== null ? col(f.group) : "var(--text-primary)"} strokeWidth={2} initial={reduce ? false : { pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.7, delay: reduce ? 0 : 0.4 + i * 0.1 }} />
        ))}
        {type === "scatter_fit" && (() => {
          const f = d.fits.find((x) => x.group === null) ?? d.fits[0];
          return f ? <text x={W - M.r - 4} y={M.t + 12} textAnchor="end" fontSize={FONT - 1} fill="var(--text-secondary)">r = {f.r.toFixed(2)}, n = {int(f.n)}</text> : null;
        })()}
      </g>
    );
  } else if (d.shape === "series") {
    const n = d.periods.length;
    const epi = type === "epi_curve";
    const vals = d.values.map((row) => row.map((v) => (v === null || !Number.isFinite(v) ? NaN : v)));
    const totals = d.periods.map((_, j) => vals.reduce((a, row) => a + (Number.isFinite(row[j]) ? row[j] : 0), 0));
    const hi = epi ? Math.max(...totals, 1) : Math.max(...vals.flat().filter(Number.isFinite), 1);
    const lo = epi || !d.value ? 0 : Math.min(0, ...vals.flat().filter(Number.isFinite));
    const ys = yAxis(lo, hi * 1.05, (v) => (d.value ? num(v) : int(v)));
    const bw = pw / n;
    const xs = (j: number) => M.l + j * bw + bw / 2;
    // Space ticks by the widest label so dates never touch, and drop a label that would run off the right edge.
    const labelW = Math.max(...d.periods.map((p) => p.length), 1) * (FONT - 1.5) * 0.58;
    const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(pw / (labelW + 12)))));
    axes = <g>{axes}{d.periods.map((p, j) => (j % every === 0 && xs(j) + labelW / 2 <= W - 1 ? <text key={p} x={xs(j)} y={M.t + ph + 16} textAnchor="middle" fontSize={FONT - 1.5} fill="var(--text-secondary)">{p}</text> : null))}{xAxisLabel}</g>;
    if (epi) {
      body = d.periods.map((p, j) => {
        let acc = 0;
        return (
          <g key={p} onPointerMove={(e) => show(e, <TipRows title={`${d.period} of ${p}`} rows={r.groups.map((g, gi) => [g, int(vals[gi][j] || 0)] as [string, string])} />)}>
            {vals.map((row, gi) => {
              const v = Number.isFinite(row[j]) ? row[j] : 0;
              const y1 = ys(acc), y2 = ys(acc + v);
              acc += v;
              return v > 0 ? <motion.rect key={gi} x={M.l + j * bw} width={Math.max(0.5, bw - 0.5)} y={y2} height={y1 - y2} fill={col(gi)} stroke="var(--bs-body-bg)" strokeWidth={0.5} initial={reduce ? false : { scaleY: 0 }} animate={{ scaleY: 1 }} style={{ originY: 1, transformBox: "fill-box" }} transition={{ duration: 0.4, delay: reduce ? 0 : j * (0.6 / n) }} /> : null;
            })}
            <rect x={M.l + j * bw} width={bw} y={M.t} height={ph} fill="transparent" />
          </g>
        );
      });
    } else {
      body = vals.map((row, gi) => {
        const pts = row.map((v, j) => (Number.isFinite(v) ? `${xs(j)},${ys(v)}` : null)).filter(Boolean);
        return <motion.path key={gi} d={`M${pts.join("L")}`} fill="none" stroke={col(gi)} strokeWidth={2} strokeLinejoin="round" initial={reduce ? false : { pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.9, delay: reduce ? 0 : gi * 0.12, ease }} />;
      });
    }
  }

  return (
    <div className="chart position-relative" onPointerLeave={hide}>
      <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={o.title || `${type} chart`} xmlns="http://www.w3.org/2000/svg" fontFamily="Arial, Helvetica, sans-serif" style={{ maxWidth: Math.max(W * 1.6, 520) }}>
        <rect width={W} height={H} fill="var(--bs-body-bg)" />
        {o.title && <text x={6} y={16} fontSize={FONT + 2} fontWeight={700} fill="var(--text-primary)">{o.title}</text>}
        {legendItems.length > 0 && (
          <g transform={`translate(${M.l} ${titleH + 10})`}>
            {(() => {
              let x = 0;
              return legendItems.map(([l, c]) => {
                const el = <g key={l} transform={`translate(${x} 0)`}><rect width={9} height={9} y={-8} rx={2} fill={c} /><text x={13} fontSize={FONT - 1} fill="var(--text-primary)">{l.length > 16 ? l.slice(0, 15) + "…" : l}</text></g>;
                x += 22 + Math.min(16, l.length) * 6;
                return el;
              });
            })()}
          </g>
        )}
        {axes}
        {body}
        {d.shape !== "counts" && type !== "donut" && <line x1={M.l} x2={W - M.r} y1={M.t + ph} y2={M.t + ph} stroke="var(--text-secondary)" />}
      </svg>
      {node}
    </div>
  );
}
