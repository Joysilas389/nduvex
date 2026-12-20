import { motion, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";
import type { CatData, ChartData, DistData, XYData } from "../../../engine/chartWorker";
import { int, num } from "../../../format";
import { TipRows, ticks, useTooltip } from "../../charts/Tooltip";
import { getJournalTheme, inkFor, type JournalTheme } from "../../../viz/theme";
import type { ChartKind } from "./catalogue";

export type Opts = {
  title: string;
  subtitle?: string;
  source?: string;
  theme?: JournalTheme;
  xLabel: string;
  yLabel: string;
  colors: string[];
  widthMm: number;
  labels: boolean;
  valueName: string;
};

const F = 11;
const charW = 6.2;
const clip = (s: string, n = 22) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

// ---------- small statistics helpers
const sum = (v: number[]) => v.reduce((s, x) => s + x, 0);
const mean = (v: number[]) => sum(v) / v.length;
function quant(sorted: number[], p: number) {
  if (!sorted.length) return NaN;
  const h = (sorted.length - 1) * p;
  const lo = Math.floor(h);
  return sorted[lo] + (h - lo) * ((sorted[Math.min(lo + 1, sorted.length - 1)] ?? sorted[lo]) - sorted[lo]);
}
function sd(v: number[]) { if (v.length <= 1) return 0; const m = mean(v); return Math.sqrt(sum(v.map((x) => (x - m) ** 2)) / (v.length - 1)); }
/** Inverse standard normal (Acklam's rational approximation). */
function qnorm(p: number) {
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const pl = 0.02425;
  if (p < pl) { const q = Math.sqrt(-2 * Math.log(p)); return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  if (p > 1 - pl) { const q = Math.sqrt(-2 * Math.log(1 - p)); return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  const q = p - 0.5, r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}
/** Two-sided 97.5% t quantile (Cornish–Fisher expansion; within 0.002 for df ≥ 3). */
function t975(df: number) {
  const z = 1.959963984540054;
  if (df > 1e6) return z;
  return z + (z ** 3 + z) / (4 * df) + (5 * z ** 5 + 16 * z ** 3 + 3 * z) / (96 * df * df) + (3 * z ** 7 + 19 * z ** 5 + 17 * z ** 3 - 15 * z) / (384 * df ** 3);
}
function kde(v: number[], lo: number, hi: number, n = 80) {
  const s = sd(v);
  const iqr = quant([...v].sort((a, b) => a - b), 0.75) - quant([...v].sort((a, b) => a - b), 0.25);
  const h = 0.9 * Math.min(s, iqr / 1.34 || s) * Math.pow(v.length, -0.2) || 1;
  const xs = Array.from({ length: n }, (_, i) => lo + ((hi - lo) * i) / (n - 1));
  const k = 1 / (v.length * h * Math.sqrt(2 * Math.PI));
  return xs.map((x) => [x, k * sum(v.map((xi) => Math.exp(-0.5 * ((x - xi) / h) ** 2)))] as [number, number]);
}
function binsFor(all: number[]) {
  const s = [...all].sort((a, b) => a - b);
  const iqr = quant(s, 0.75) - quant(s, 0.25);
  const w0 = 2 * iqr * Math.pow(s.length, -1 / 3);
  const lo = s[0], hi = s[s.length - 1];
  let k = w0 > 0 ? Math.ceil((hi - lo) / w0) : Math.ceil(Math.log2(s.length) + 1);
  k = Math.max(5, Math.min(40, k));
  const step = (hi - lo) / k || 1;
  return { lo, step, k };
}

// ---------- the chart
export function BuilderSVG({ kind, data, o, svgRef }: { kind: ChartKind; data: ChartData; o: Opts; svgRef: React.RefObject<SVGSVGElement | null> }) {
  const reduce = !!useReducedMotion();
  const { show, hide, node } = useTooltip();
  const W = Math.round(o.widthMm * 3.78);
  const col = (i: number) => o.colors[i % o.colors.length];
  const anim = (i: number) => (reduce ? {} : { initial: { opacity: 0 }, animate: { opacity: 1 }, transition: { delay: Math.min(i * 0.02, 0.4), duration: 0.25 } });

  let legend: [string, string][] = [];
  if (data.shape === "cat" || data.shape === "time") {
    if (["pie", "donut", "rose", "treemap", "waffle", "funnel"].includes(kind.id)) legend = data.cats.slice(0, 12).map((c, i) => [c, col(i)]);
    else if (data.series.length > 1) legend = data.series.map((s, i) => [s, col(i)]);
  } else if (data.shape === "xy" && data.series.length > 1) legend = data.series.map((s, i) => [s, col(i)]);
  else if (data.shape === "dist" && data.groups.length > 1 && ["histogram", "freqpoly", "density", "ecdf"].includes(kind.id)) legend = data.groups.map((g, i) => [g.name, col(i)]);

  // Legend rows, wrapped to the width.
  const legendRows: { x: number; label: string; color: string }[][] = [[]];
  let lx = 8;
  for (const [label, color] of legend) {
    const w = 18 + clip(label, 24).length * charW + 12;
    if (lx + w > W - 8 && legendRows[legendRows.length - 1].length) { legendRows.push([]); lx = 8; }
    legendRows[legendRows.length - 1].push({ x: lx, label: clip(label, 24), color });
    lx += w;
  }
  const legendH = legend.length ? legendRows.length * 16 + 4 : 0;
  const theme = o.theme ?? getJournalTheme("editorial");
  const titleH = o.title ? (o.subtitle ? 44 : 28) : o.subtitle ? 22 : 12;
  const footH = o.source ? 18 : 0;
  const top = titleH + legendH + 8;

  const horizontal = ["bar", "grouped_bar", "stacked_bar", "percent_bar", "dot", "lollipop", "pyramid", "funnel"].includes(kind.id);
  const catCount = data.shape === "cat" || data.shape === "time" ? data.cats.length : data.shape === "dist" ? data.groups.length : 0;
  const polar = ["pie", "donut", "rose", "radar"].includes(kind.id);
  let H = Math.round(Math.max(250, W * 0.62)) + footH;
  if (horizontal) H = Math.max(210, top + 46 + footH + catCount * (kind.id.startsWith("grouped") ? Math.max(22, (data as CatData).series.length * 9 + 8) : 24));
  if (polar) H = Math.round(Math.max(260, W * 0.7)) + legendH + footH;
  if (kind.id === "heatmap") H = Math.max(220, top + 60 + footH + catCount * 22);

  const labelW = horizontal ? Math.min(W * 0.36, 16 + charW * Math.max(4, ...((data as CatData).cats ?? []).map((c) => clip(c).length))) : 56;
  const M = { t: top, r: kind.id === "pyramid" ? 16 : 20, b: (kind.id === "heatmap" ? 60 : 44) + footH, l: kind.id === "pyramid" ? 16 : labelW };
  const pw = W - M.l - M.r, ph = H - M.t - M.b;

  let body: ReactNode = null;
  let note = "";

  const linearAxis = (lo: number, hi: number, dir: "x" | "y", fmt = (v: number) => num(v)) => {
    const n = Math.max(3, Math.floor((dir === "y" ? ph : pw) / (dir === "y" ? 45 : 80)));
    const ts = ticks(lo, hi, n);
    const lo2 = Math.min(lo, ts[0]), hi2 = Math.max(hi, ts[ts.length - 1]);
    const s = (v: number) => (dir === "y" ? M.t + ph - ((v - lo2) / (hi2 - lo2 || 1)) * ph : M.l + ((v - lo2) / (hi2 - lo2 || 1)) * pw);
    const g = (
      <g className="axis" fontSize={F}>
        {ts.map((t) => dir === "y" ? (
          <g key={t}><line x1={M.l} x2={W - M.r} y1={s(t)} y2={s(t)} stroke="var(--grid)" /><text x={M.l - 6} y={s(t)} dy="0.32em" textAnchor="end" fill="var(--text-secondary)">{fmt(t)}</text></g>
        ) : (
          <g key={t}><line y1={M.t} y2={M.t + ph} x1={s(t)} x2={s(t)} stroke="var(--grid)" /><text y={M.t + ph + 16} x={s(t)} textAnchor="middle" fill="var(--text-secondary)">{fmt(t)}</text></g>
        ))}
      </g>
    );
    return { s, g, lo: lo2, hi: hi2 };
  };
  const bandLabels = (cats: string[], dir: "x" | "y", band: (i: number) => number, bw: number) => (
    <g fontSize={F} fill="var(--text-secondary)">
      {cats.map((c, i) => dir === "y"
        ? <text key={i} x={M.l - 6} y={band(i) + bw / 2} dy="0.32em" textAnchor="end">{clip(c)}</text>
        : <text key={i} x={band(i) + bw / 2} y={M.t + ph + 15} textAnchor={cats.length > 8 ? "end" : "middle"} transform={cats.length > 8 ? `rotate(-35 ${band(i) + bw / 2} ${M.t + ph + 15})` : undefined}>{clip(c, cats.length > 8 ? 14 : 18)}</text>)}
    </g>
  );
  const pctFmt = (v: number) => `${num(v)}%`;

  // ---------------- category and time charts
  if (data.shape === "cat" || data.shape === "time") {
    const d = data;
    const S = d.series.length, C = d.cats.length;
    const v = (g: number, c: number) => (Number.isFinite(d.values[g][c]) ? d.values[g][c] : 0);
    const catTotal = (c: number) => sum(d.series.map((_, g) => v(g, c)));
    const grand = sum(d.cats.map((_, c) => catTotal(c)));
    const tip = (c: number, g?: number) => (
      <TipRows title={d.cats[c]} rows={g === undefined
        ? d.series.map((s, k) => [S > 1 ? s : o.valueName, `${num(v(k, c))}${S > 1 && kind.share ? ` (${((v(k, c) / (catTotal(c) || 1)) * 100).toFixed(1)}%)` : ""}`] as [ReactNode, ReactNode])
        : [[S > 1 ? d.series[g] : o.valueName, num(v(g, c))], ["n", int(d.n[g][c])], ...(kind.share ? [["Share", `${((v(g, c) / (S > 1 ? catTotal(c) || 1 : grand || 1)) * 100).toFixed(1)}%`] as [ReactNode, ReactNode]] : [])]} />
    );
    const isStack = ["stacked_column", "stacked_bar", "percent_column", "percent_bar", "stacked_area", "epi_curve"].includes(kind.id);
    const isPct = kind.id === "percent_column" || kind.id === "percent_bar";
    const grouped = kind.id.startsWith("grouped");

    if (["column", "bar", "grouped_column", "grouped_bar", "stacked_column", "stacked_bar", "percent_column", "percent_bar", "lollipop", "dot", "epi_curve"].includes(kind.id)) {
      const vert = !horizontal;
      const max = isPct ? 100 : isStack ? Math.max(...d.cats.map((_, c) => catTotal(c)), 0) : Math.max(...d.values.flat().filter(Number.isFinite), 0);
      const min = isPct || isStack ? 0 : Math.min(0, ...d.values.flat().filter(Number.isFinite));
      const ax = linearAxis(min, max * (o.labels ? 1.08 : 1), vert ? "y" : "x", isPct ? pctFmt : undefined);
      const span = vert ? pw : ph;
      const band = span / Math.max(C, 1);
      const bw = Math.max(2, band * (kind.id === "epi_curve" ? 0.96 : 0.72));
      const pos = (c: number) => (vert ? M.l : M.t) + c * band + (band - bw) / 2;
      const marks: ReactNode[] = [];
      d.cats.forEach((_, c) => {
        let acc = 0;
        const tot = catTotal(c) || 1;
        d.series.forEach((_, g) => {
          const raw = v(g, c);
          const val = isPct ? (raw / tot) * 100 : raw;
          const key = `${g}-${c}`;
          const hit = { onPointerMove: (e: React.PointerEvent) => show(e, tip(c, g)), onPointerLeave: hide };
          if (kind.id === "dot" || kind.id === "lollipop") {
            const cx = vert ? pos(c) + bw / 2 : ax.s(val);
            const cy = vert ? ax.s(val) : pos(c) + bw / 2;
            if (kind.id === "lollipop") marks.push(<line key={`l${key}`} x1={vert ? cx : ax.s(0)} x2={cx} y1={vert ? ax.s(0) : cy} y2={cy} stroke={col(g)} strokeWidth={2} />);
            marks.push(<motion.circle key={key} cx={cx} cy={cy} r={5} fill={col(g)} stroke="var(--bs-body-bg)" strokeWidth={1.5} {...anim(c)} {...hit} />);
            if (o.labels && S === 1) marks.push(<text key={`t${key}`} x={vert ? cx : cx + 8} y={vert ? cy - 9 : cy} dy={vert ? 0 : "0.32em"} textAnchor={vert ? "middle" : "start"} fontSize={10} fill="var(--text-primary)">{num(val)}</text>);
            return;
          }
          let x0: number, x1: number;
          if (isStack) { x0 = acc; x1 = acc + val; acc = x1; } else { x0 = Math.min(0, val); x1 = Math.max(0, val); }
          const sub = grouped ? bw / S : bw;
          const off = grouped ? g * sub : 0;
          const a = ax.s(x0), b = ax.s(x1);
          const rect = vert
            ? { x: pos(c) + off + (grouped ? 1 : 0), width: Math.max(1, sub - (grouped ? 2 : 0)), y: Math.min(a, b), height: Math.abs(a - b) }
            : { y: pos(c) + off + (grouped ? 1 : 0), height: Math.max(1, sub - (grouped ? 2 : 0)), x: Math.min(a, b), width: Math.abs(a - b) };
          marks.push(<motion.rect key={key} {...rect} rx={isStack ? 0 : 2} fill={col(g)} stroke={isStack ? "var(--bs-body-bg)" : "none"} strokeWidth={isStack ? 1 : 0} {...anim(c)} {...hit} />);
          if (o.labels && !isStack && rect.width > 0) {
            marks.push(vert
              ? <text key={`t${key}`} x={rect.x + rect.width / 2} y={rect.y - 4} textAnchor="middle" fontSize={10} fill="var(--text-primary)">{num(val)}</text>
              : <text key={`t${key}`} x={rect.x + rect.width + 4} y={rect.y + rect.height / 2} dy="0.32em" fontSize={10} fill="var(--text-primary)">{num(val)}</text>);
          }
          if (o.labels && isStack && (vert ? rect.height : rect.width) > 22 && (vert ? rect.width : rect.height) > 14) {
            marks.push(<text key={`t${key}`} x={rect.x + rect.width / 2} y={rect.y + rect.height / 2} dy="0.32em" textAnchor="middle" fontSize={9.5} fill={inkFor(col(g))}>{isPct ? `${val.toFixed(0)}%` : num(val)}</text>);
          }
        });
      });
      body = <>{ax.g}<g>{marks}</g>{bandLabels(d.cats, vert ? "x" : "y", pos, bw)}<line x1={vert ? M.l : ax.s(0)} x2={vert ? W - M.r : ax.s(0)} y1={vert ? ax.s(0) : M.t} y2={vert ? ax.s(0) : M.t + ph} stroke="var(--text-secondary)" /></>;
    } else if (kind.id === "pyramid") {
      if (S !== 2) note = "A population pyramid needs a series with exactly two values (such as sex).";
      else {
        const max = Math.max(...d.values.flat().filter(Number.isFinite), 1);
        const midL = M.l + pw / 2 - 40, midR = M.l + pw / 2 + 40;
        const half = pw / 2 - 40 - (o.labels ? 34 : 0);
        const band = ph / C, bw = band * 0.78;
        const marks: ReactNode[] = [];
        d.cats.forEach((c, i) => {
          const y = M.t + i * band + (band - bw) / 2;
          const l = (v(0, i) / max) * half, r = (v(1, i) / max) * half;
          marks.push(<motion.rect key={`l${i}`} x={midL - l} y={y} width={l} height={bw} fill={col(0)} {...anim(i)} onPointerMove={(e) => show(e, tip(i))} onPointerLeave={hide} />);
          marks.push(<motion.rect key={`r${i}`} x={midR} y={y} width={r} height={bw} fill={col(1)} {...anim(i)} onPointerMove={(e) => show(e, tip(i))} onPointerLeave={hide} />);
          marks.push(<text key={`c${i}`} x={(midL + midR) / 2} y={y + bw / 2} dy="0.32em" textAnchor="middle" fontSize={F} fill="var(--text-secondary)">{clip(c, 12)}</text>);
          if (o.labels) {
            marks.push(<text key={`a${i}`} x={midL - l - 4} y={y + bw / 2} dy="0.32em" textAnchor="end" fontSize={9.5} fill="var(--text-primary)">{int(v(0, i))}</text>);
            marks.push(<text key={`b${i}`} x={midR + r + 4} y={y + bw / 2} dy="0.32em" fontSize={9.5} fill="var(--text-primary)">{int(v(1, i))}</text>);
          }
        });
        body = <g>{marks}<text x={midL} y={M.t + ph + 18} textAnchor="end" fontSize={F} fill="var(--text-secondary)">← {d.series[0]}</text><text x={midR} y={M.t + ph + 18} fontSize={F} fill="var(--text-secondary)">{d.series[1]} →</text></g>;
      }
    } else if (kind.id === "pareto") {
      const vals = d.cats.map((_, c) => catTotal(c));
      const order = vals.map((x, i) => [x, i] as const).sort((a, b) => b[0] - a[0]);
      const tot = sum(vals) || 1;
      const ax = linearAxis(0, 100, "y", pctFmt);
      const band = pw / C, bw = band * 0.72;
      let cum = 0;
      const pts: string[] = [];
      const marks = order.map(([x, i], k) => {
        const share = (x / tot) * 100;
        cum += share;
        const bx = M.l + k * band + (band - bw) / 2;
        pts.push(`${bx + bw / 2},${ax.s(cum)}`);
        return <motion.rect key={i} x={bx} width={bw} y={ax.s(share)} height={ax.s(0) - ax.s(share)} rx={2} fill={col(0)} {...anim(k)} onPointerMove={(e) => show(e, <TipRows title={d.cats[i]} rows={[["Share", `${share.toFixed(1)}%`], ["Cumulative", `${cum.toFixed(1)}%`], [o.valueName, num(x)]]} />)} onPointerLeave={hide} />;
      });
      body = <>{ax.g}{marks}<polyline points={pts.join(" ")} fill="none" stroke={col(1)} strokeWidth={2} />{pts.map((p, k) => { const [x, y] = p.split(","); return <circle key={k} cx={x} cy={y} r={3} fill={col(1)} />; })}{bandLabels(order.map(([, i]) => d.cats[i]), "x", (k) => M.l + k * band + (band - bw) / 2, bw)}</>;
      note = "Bars: share of the total. Line: cumulative share, on the same percent axis.";
    } else if (kind.id === "waterfall") {
      const vals = d.cats.map((_, c) => catTotal(c));
      let run = 0;
      const steps = vals.map((x) => { const a = run; run += x; return [a, run] as const; });
      const all = [0, ...steps.flat(), run];
      const ax = linearAxis(Math.min(...all), Math.max(...all), "y");
      const band = pw / (C + 1), bw = band * 0.7;
      const marks = steps.map(([a, b], i) => {
        const x = M.l + i * band + (band - bw) / 2;
        return <motion.rect key={i} x={x} width={bw} y={ax.s(Math.max(a, b))} height={Math.abs(ax.s(a) - ax.s(b))} fill={b >= a ? "var(--series-3)" : "var(--status-critical)"} {...anim(i)} onPointerMove={(e) => show(e, <TipRows title={d.cats[i]} rows={[["Change", num(b - a)], ["Running total", num(b)]]} />)} onPointerLeave={hide} />;
      });
      const tx = M.l + C * band + (band - bw) / 2;
      marks.push(<rect key="total" x={tx} width={bw} y={ax.s(Math.max(0, run))} height={Math.abs(ax.s(0) - ax.s(run))} fill={col(0)} />);
      body = <>{ax.g}{marks}{bandLabels([...d.cats, "Total"], "x", (i) => M.l + i * band + (band - bw) / 2, bw)}</>;
    } else if (kind.id === "heatmap") {
      const vals = d.values.flat().filter(Number.isFinite);
      const lo = Math.min(...vals), hi = Math.max(...vals);
      const cw = pw / Math.max(S, 1), chh = ph / Math.max(C, 1);
      const shade = (x: number) => `var(--seq-${Math.max(1, Math.min(7, Math.round(1 + ((x - lo) / (hi - lo || 1)) * 6)))})`;
      const marks: ReactNode[] = [];
      d.cats.forEach((c, i) => d.series.forEach((s, g) => {
        const x = v(g, i);
        const dark = (x - lo) / (hi - lo || 1) > 0.55;
        marks.push(<rect key={`${i}-${g}`} x={M.l + g * cw + 1} y={M.t + i * chh + 1} width={cw - 2} height={chh - 2} rx={2} fill={shade(x)} onPointerMove={(e) => show(e, <TipRows title={`${c} × ${s}`} rows={[[o.valueName, num(x)], ["n", int(d.n[g][i])]]} />)} onPointerLeave={hide} />);
        if (o.labels && cw > 30 && chh > 14) marks.push(<text key={`t${i}-${g}`} x={M.l + g * cw + cw / 2} y={M.t + i * chh + chh / 2} dy="0.32em" textAnchor="middle" fontSize={9.5} fill={dark ? "#fff" : "var(--text-primary)"}>{num(x)}</text>);
      }));
      body = <>{marks}{bandLabels(d.cats, "y", (i) => M.t + i * chh, chh)}{bandLabels(d.series, "x", (g) => M.l + g * cw, cw)}</>;
    } else if (["line", "time_line", "area", "stacked_area", "step", "cumulative"].includes(kind.id)) {
      const series = d.series.map((_, g) => {
        let run = 0;
        return d.cats.map((_, c) => (kind.id === "cumulative" ? (run += v(g, c)) : d.values[g][c]));
      });
      let stacked: number[][] = series;
      if (kind.id === "stacked_area") {
        const acc = d.cats.map(() => 0);
        stacked = series.map((s) => s.map((x, c) => (acc[c] += Number.isFinite(x) ? x : 0)));
      }
      const all = stacked.flat().filter(Number.isFinite);
      const area = kind.id === "area" || kind.id === "stacked_area";
      const ax = linearAxis(area ? 0 : Math.min(0, ...all), Math.max(...all, 0), "y");
      const step = C > 1 ? pw / (C - 1) : 0;
      const xs = (c: number) => M.l + (C > 1 ? c * step : pw / 2);
      const marks: ReactNode[] = [];
      stacked.forEach((s, g) => {
        const pts = s.map((y, c) => [xs(c), Number.isFinite(y) ? ax.s(y) : NaN] as const).filter(([, y]) => Number.isFinite(y));
        let dpath = "";
        pts.forEach(([x, y], k) => {
          if (!k) dpath = `M${x},${y}`;
          else if (kind.id === "step") dpath += `H${x}V${y}`;
          else dpath += `L${x},${y}`;
        });
        if (area) {
          const base = kind.id === "stacked_area" && g > 0 ? stacked[g - 1].map((y, c) => [xs(c), ax.s(Number.isFinite(y) ? y : 0)] as const).reverse() : [[pts[pts.length - 1]?.[0] ?? 0, ax.s(0)], [pts[0]?.[0] ?? 0, ax.s(0)]];
          marks.push(<motion.path key={`a${g}`} d={`${dpath}${base.map(([x, y]) => `L${x},${y}`).join("")}Z`} fill={col(g)} fillOpacity={kind.id === "stacked_area" ? 0.85 : 0.25} stroke="none" {...anim(g)} />);
        }
        marks.push(<motion.path key={`l${g}`} d={dpath} fill="none" stroke={col(g)} strokeWidth={2} strokeLinejoin="round" initial={reduce ? false : { pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.6 }} />);
        if (C <= 40 && kind.id !== "stacked_area") pts.forEach(([x, y], k) => marks.push(<circle key={`p${g}-${k}`} cx={x} cy={y} r={C <= 20 ? 3 : 2} fill={col(g)} />));
        if (o.labels && S > 1 && pts.length) { const [x, y] = pts[pts.length - 1]; marks.push(<text key={`n${g}`} x={x + 5} y={y} dy="0.32em" fontSize={10} fill="var(--text-primary)">{clip(d.series[g], 12)}</text>); }
      });
      // One hover target per category, with every series in the tooltip.
      const hits = d.cats.map((c, i) => <rect key={`h${i}`} x={xs(i) - (step || pw) / 2} width={step || pw} y={M.t} height={ph} fill="transparent" onPointerMove={(e) => show(e, <TipRows title={c} rows={d.series.map((s, g) => [S > 1 ? s : o.valueName, num(series[g][i])] as [ReactNode, ReactNode])} />)} onPointerLeave={hide} />);
      const every = Math.ceil(C / Math.max(2, Math.floor(pw / 70)));
      body = <>{ax.g}{marks}{hits}<g fontSize={F} fill="var(--text-secondary)">{d.cats.map((c, i) => (i % every === 0 ? <text key={i} x={xs(i)} y={M.t + ph + 16} textAnchor="middle">{clip(c, 12)}</text> : null))}</g></>;
    } else if (kind.id === "pie" || kind.id === "donut" || kind.id === "rose") {
      const vals = d.cats.map((_, c) => catTotal(c));
      const tot = sum(vals) || 1;
      const cx = W / 2, cy = M.t + (H - M.t - 10) / 2, R = Math.min(W / 2 - 20, (H - M.t - 20) / 2);
      const p = (a: number, r: number) => `${cx + r * Math.sin(a)},${cy - r * Math.cos(a)}`;
      let a0 = 0;
      const maxV = Math.max(...vals);
      const marks = vals.map((x, i) => {
        const a1 = kind.id === "rose" ? a0 + (2 * Math.PI) / vals.length : a0 + (x / tot) * 2 * Math.PI;
        const r = kind.id === "rose" ? R * Math.sqrt(x / (maxV || 1)) : R;
        const inner = kind.id === "donut" ? R * 0.58 : 0;
        const large = a1 - a0 > Math.PI ? 1 : 0;
        const path = inner
          ? `M${p(a0, r)}A${r},${r} 0 ${large} 1 ${p(a1, r)}L${p(a1, inner)}A${inner},${inner} 0 ${large} 0 ${p(a0, inner)}Z`
          : `M${cx},${cy}L${p(a0, r)}A${r},${r} 0 ${large} 1 ${p(a1, r)}Z`;
        const mid = (a0 + a1) / 2;
        const share = (x / tot) * 100;
        const el = (
          <g key={i}>
            <motion.path d={vals.length === 1 && !inner ? `M${cx - r},${cy}a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0` : path} fill={col(i)} stroke="var(--bs-body-bg)" strokeWidth={2} {...anim(i)} onPointerMove={(e) => show(e, <TipRows title={d.cats[i]} rows={[[o.valueName, num(x)], ["Share", `${share.toFixed(1)}%`]]} />)} onPointerLeave={hide} />
            {o.labels && share >= 4 && <text x={cx + (inner ? (R + inner) / 2 : r * 0.62) * Math.sin(mid)} y={cy - (inner ? (R + inner) / 2 : r * 0.62) * Math.cos(mid)} dy="0.32em" textAnchor="middle" fontSize={10} fill={inkFor(col(i))} fontWeight={600}>{share.toFixed(0)}%</text>}
          </g>
        );
        a0 = a1;
        return el;
      });
      body = <>{marks}{kind.id === "donut" && <><text x={cx} y={cy - 4} textAnchor="middle" fontSize={18} fontWeight={700} fill="var(--text-primary)">{num(tot)}</text><text x={cx} y={cy + 14} textAnchor="middle" fontSize={F} fill="var(--text-secondary)">Total</text></>}</>;
      if (vals.length > 6 && kind.id !== "rose") note = "More than six slices are hard to compare; a sorted bar chart reads better.";
    } else if (kind.id === "radar") {
      const cx = W / 2, cy = M.t + (H - M.t - 10) / 2, R = Math.min(W / 2 - 70, (H - M.t - 30) / 2);
      const max = Math.max(...d.values.flat().filter(Number.isFinite), 1);
      const ang = (i: number) => (2 * Math.PI * i) / C;
      const pt = (i: number, r: number) => [cx + r * Math.sin(ang(i)), cy - r * Math.cos(ang(i))] as const;
      const rings = [0.25, 0.5, 0.75, 1].map((f) => <polygon key={f} points={d.cats.map((_, i) => pt(i, R * f).join(",")).join(" ")} fill="none" stroke="var(--grid)" />);
      const spokes = d.cats.map((c, i) => { const [x, y] = pt(i, R); const [lx2, ly2] = pt(i, R + 14); return <g key={i}><line x1={cx} y1={cy} x2={x} y2={y} stroke="var(--grid)" /><text x={lx2} y={ly2} dy="0.32em" textAnchor={Math.abs(Math.sin(ang(i))) < 0.2 ? "middle" : Math.sin(ang(i)) > 0 ? "start" : "end"} fontSize={F} fill="var(--text-secondary)">{clip(c, 14)}</text></g>; });
      const shapes = d.series.map((s, g) => <motion.polygon key={g} points={d.cats.map((_, i) => pt(i, (R * v(g, i)) / max).join(",")).join(" ")} fill={col(g)} fillOpacity={0.18} stroke={col(g)} strokeWidth={2} {...anim(g)} onPointerMove={(e) => show(e, <TipRows title={S > 1 ? s : o.valueName} rows={d.cats.map((c, i) => [c, num(v(g, i))] as [ReactNode, ReactNode])} />)} onPointerLeave={hide} />);
      body = <>{rings}{spokes}{shapes}<text x={cx + 3} y={cy - R - 2} fontSize={9} fill="var(--text-secondary)">{num(max)}</text></>;
    } else if (kind.id === "treemap") {
      const items = d.cats.map((c, i) => ({ c, i, v: catTotal(i) })).filter((x) => x.v > 0).sort((a, b) => b.v - a.v);
      const tot = sum(items.map((x) => x.v)) || 1;
      const rects: { c: string; i: number; v: number; x: number; y: number; w: number; h: number }[] = [];
      // Squarified layout (Bruls, Huizing and van Wijk).
      let x = M.l, y = M.t, w = pw, h = ph, rest = items.slice();
      const scale = (pw * ph) / tot;
      while (rest.length) {
        const short = Math.min(w, h);
        let row: typeof items = [];
        let best = Infinity;
        for (const it of rest) {
          const trial = [...row, it];
          const s = sum(trial.map((t) => t.v * scale));
          const worst = Math.max(...trial.map((t) => Math.max((short * short * t.v * scale) / (s * s), (s * s) / (short * short * t.v * scale))));
          if (worst > best) break;
          best = worst;
          row = trial;
        }
        const s = sum(row.map((t) => t.v * scale));
        const thick = s / short;
        let off = 0;
        for (const it of row) {
          const len = (it.v * scale) / thick;
          rects.push(w >= h ? { ...it, x, y: y + off, w: thick, h: len } : { ...it, x: x + off, y, w: len, h: thick });
          off += len;
        }
        if (w >= h) { x += thick; w -= thick; } else { y += thick; h -= thick; }
        rest = rest.slice(row.length);
      }
      body = rects.map((r, k) => (
        <g key={r.c}>
          <motion.rect x={r.x + 1} y={r.y + 1} width={Math.max(0, r.w - 2)} height={Math.max(0, r.h - 2)} rx={3} fill={col(k)} {...anim(k)} onPointerMove={(e) => show(e, <TipRows title={r.c} rows={[[o.valueName, num(r.v)], ["Share", `${((r.v / tot) * 100).toFixed(1)}%`]]} />)} onPointerLeave={hide} />
          {o.labels && r.w > 50 && r.h > 28 && <text x={r.x + 7} y={r.y + 17} fontSize={10.5} fill={inkFor(col(k))} fontWeight={600}>{clip(r.c, Math.floor(r.w / 6.5))}<tspan x={r.x + 7} dy={13} fontWeight={400}>{((r.v / tot) * 100).toFixed(1)}%</tspan></text>}
        </g>
      ));
    } else if (kind.id === "waffle") {
      const vals = d.cats.map((_, c) => catTotal(c));
      const tot = sum(vals) || 1;
      // Largest-remainder rounding so the squares add to exactly 100.
      const raw = vals.map((x) => (x / tot) * 100);
      const sq = raw.map(Math.floor);
      raw.map((r, i) => [r - Math.floor(r), i] as const).sort((a, b) => b[0] - a[0]).slice(0, 100 - sum(sq)).forEach(([, i]) => sq[i]++);
      const cell = Math.min(pw, ph) / 10;
      const ox = M.l + (pw - cell * 10) / 2;
      const owners = sq.flatMap((n, i) => Array(n).fill(i) as number[]);
      body = owners.map((i, k) => <motion.rect key={k} x={ox + (k % 10) * cell + 1.5} y={M.t + Math.floor(k / 10) * cell + 1.5} width={cell - 3} height={cell - 3} rx={2} fill={col(i)} {...anim(k / 3)} onPointerMove={(e) => show(e, <TipRows title={d.cats[i]} rows={[["Share", `${raw[i].toFixed(1)}%`], [o.valueName, num(vals[i])]]} />)} onPointerLeave={hide} />);
      note = "Each square is 1% of the total.";
    } else if (kind.id === "funnel") {
      const vals = d.cats.map((_, c) => catTotal(c));
      const max = Math.max(...vals, 1);
      const band = ph / C, bw = band * 0.8;
      const cx = M.l + pw / 2;
      body = vals.map((x, i) => {
        const w = (x / max) * pw;
        const y = M.t + i * band + (band - bw) / 2;
        return (
          <g key={i}>
            <motion.rect x={cx - w / 2} y={y} width={w} height={bw} rx={3} fill={col(i)} {...anim(i)} onPointerMove={(e) => show(e, <TipRows title={d.cats[i]} rows={[[o.valueName, num(x)], ["Of first stage", `${((x / (vals[0] || 1)) * 100).toFixed(1)}%`], ...(i ? [["Of previous", `${((x / (vals[i - 1] || 1)) * 100).toFixed(1)}%`] as [ReactNode, ReactNode]] : [])]} />)} onPointerLeave={hide} />
            <text x={M.l - 6} y={y + bw / 2} dy="0.32em" textAnchor="end" fontSize={F} fill="var(--text-secondary)">{clip(d.cats[i])}</text>
            {o.labels && <text x={cx} y={y + bw / 2} dy="0.32em" textAnchor="middle" fontSize={10} fill={w > 60 ? "#fff" : "var(--text-primary)"} fontWeight={600}>{num(x)}{i ? ` (${((x / (vals[0] || 1)) * 100).toFixed(0)}%)` : ""}</text>}
          </g>
        );
      });
      note = "Stages follow the order chosen (sort by label or by value).";
    }
  }

  // ---------------- relationship charts
  if (data.shape === "xy") {
    const d: XYData = data;
    const xs = d.points.map((p) => p.x), ys = d.points.map((p) => p.y);
    if (!d.points.length) note = "No rows have numbers in both columns.";
    else {
      const axX = linearAxis(Math.min(...xs), Math.max(...xs), "x");
      const axY = linearAxis(Math.min(...ys), Math.max(...ys), "y");
      const smax = Math.max(...d.points.map((p) => p.s ?? 0), 1);
      const many = d.points.length > 2000;
      const marks: ReactNode[] = [];
      if (kind.id === "connected") {
        d.series.forEach((_, g) => {
          const pts = d.points.filter((p) => p.g === g).sort((a, b) => a.x - b.x);
          marks.push(<path key={`c${g}`} d={pts.map((p, k) => `${k ? "L" : "M"}${axX.s(p.x)},${axY.s(p.y)}`).join("")} fill="none" stroke={col(g)} strokeWidth={1.5} />);
        });
      }
      d.points.slice(0, 20000).forEach((p, k) => {
        const r = kind.id === "bubble" ? 3 + 17 * Math.sqrt((p.s ?? 0) / smax) : many ? 2 : 3.5;
        marks.push(<circle key={k} cx={axX.s(p.x)} cy={axY.s(p.y)} r={r} fill={col(p.g)} fillOpacity={kind.id === "bubble" ? 0.45 : many ? 0.35 : 0.65} stroke={kind.id === "bubble" ? col(p.g) : "none"} onPointerMove={many ? undefined : (e) => show(e, <TipRows rows={[[o.xLabel || "x", num(p.x)], [o.yLabel || "y", num(p.y)], ...(p.s !== undefined ? [["Size", num(p.s)] as [ReactNode, ReactNode]] : []), ...(d.series.length > 1 ? [["Group", d.series[p.g]] as [ReactNode, ReactNode]] : [])]} />)} onPointerLeave={hide} />);
      });
      if (kind.id === "scatter_fit" && d.points.length > 2) {
        const mx = mean(xs), my = mean(ys);
        const sxy = sum(d.points.map((p) => (p.x - mx) * (p.y - my))), sxx = sum(xs.map((x) => (x - mx) ** 2)), syy = sum(ys.map((y) => (y - my) ** 2));
        const b = sxy / sxx, a = my - b * mx, r = sxy / Math.sqrt(sxx * syy);
        const x0 = Math.min(...xs), x1 = Math.max(...xs);
        marks.push(<line key="fit" x1={axX.s(x0)} x2={axX.s(x1)} y1={axY.s(a + b * x0)} y2={axY.s(a + b * x1)} stroke="var(--status-critical)" strokeWidth={2} />);
        note = `Least-squares line: y = ${num(a)} + ${num(b)}x; Pearson r = ${r.toFixed(3)}, n = ${int(d.points.length)}.`;
      }
      if (d.points.length > 20000) note = `Showing the first 20,000 of ${int(d.points.length)} points.`;
      body = <>{axX.g}{axY.g}{marks}</>;
    }
  }

  // ---------------- distribution and uncertainty charts
  if (data.shape === "dist") {
    const d: DistData = data;
    const groups = d.groups.filter((g) => g.values.length);
    const all = groups.flatMap((g) => g.values);
    if (!all.length) note = "No numeric values in this column.";
    else if (["histogram", "freqpoly", "density", "ecdf", "qq"].includes(kind.id)) {
      const lo = Math.min(...all), hi = Math.max(...all);
      const marks: ReactNode[] = [];
      if (kind.id === "histogram" || kind.id === "freqpoly") {
        const { lo: b0, step, k } = binsFor(all);
        const counts = groups.map((g) => { const c = Array(k).fill(0); g.values.forEach((x) => c[Math.min(k - 1, Math.floor((x - b0) / step))]++); return c as number[]; });
        const axX = linearAxis(b0, b0 + step * k, "x");
        const axY = linearAxis(0, Math.max(...counts.flat()), "y", (v) => int(v));
        counts.forEach((c, g) => {
          if (kind.id === "histogram") c.forEach((n, i) => marks.push(<motion.rect key={`${g}-${i}`} x={axX.s(b0 + i * step) + 0.5} width={Math.max(0.5, axX.s(b0 + (i + 1) * step) - axX.s(b0 + i * step) - 1)} y={axY.s(n)} height={axY.s(0) - axY.s(n)} fill={col(g)} fillOpacity={groups.length > 1 ? 0.45 : 1} {...anim(i)} onPointerMove={(e) => show(e, <TipRows title={`${num(b0 + i * step)} – ${num(b0 + (i + 1) * step)}`} rows={[[groups[g].name, int(n)]]} />)} onPointerLeave={hide} />));
          else marks.push(<motion.path key={g} d={c.map((n, i) => `${i ? "L" : "M"}${axX.s(b0 + (i + 0.5) * step)},${axY.s(n)}`).join("")} fill="none" stroke={col(g)} strokeWidth={2} initial={reduce ? false : { pathLength: 0 }} animate={{ pathLength: 1 }} />);
        });
        body = <>{axX.g}{axY.g}{marks}</>;
        note = `Bin width ${num(step)} (Freedman–Diaconis).`;
      } else if (kind.id === "density") {
        const pad = (hi - lo) * 0.08;
        const curves = groups.map((g) => (g.values.length > 1 ? kde(g.values, lo - pad, hi + pad) : []));
        const axX = linearAxis(lo - pad, hi + pad, "x");
        const axY = linearAxis(0, Math.max(...curves.flat().map(([, y]) => y), 1e-9), "y");
        curves.forEach((c, g) => {
          const path = c.map(([x, y], i) => `${i ? "L" : "M"}${axX.s(x)},${axY.s(y)}`).join("");
          marks.push(<motion.path key={`f${g}`} d={`${path}L${axX.s(c[c.length - 1]?.[0] ?? 0)},${axY.s(0)}L${axX.s(c[0]?.[0] ?? 0)},${axY.s(0)}Z`} fill={col(g)} fillOpacity={0.15} {...anim(g)} />);
          marks.push(<path key={`l${g}`} d={path} fill="none" stroke={col(g)} strokeWidth={2} />);
        });
        body = <>{axX.g}{axY.g}{marks}</>;
        note = "Gaussian kernel density, Silverman bandwidth.";
      } else if (kind.id === "ecdf") {
        const axX = linearAxis(lo, hi, "x");
        const axY = linearAxis(0, 1, "y", (v) => `${Math.round(v * 100)}%`);
        groups.forEach((g, k) => {
          const s = [...g.values].sort((a, b) => a - b);
          const path = s.map((x, i) => `${i ? `H${axX.s(x)}` : `M${axX.s(x)},${axY.s(0)}`}V${axY.s((i + 1) / s.length)}`).join("");
          marks.push(<path key={k} d={path} fill="none" stroke={col(k)} strokeWidth={2} />);
        });
        body = <>{axX.g}{axY.g}{marks}</>;
      } else {
        const s = [...groups[0].values].sort((a, b) => a - b);
        const n = s.length;
        const th = s.map((_, i) => qnorm((i + 0.5) / n));
        const m = mean(s), sdev = sd(s);
        const axX = linearAxis(Math.min(...th), Math.max(...th), "x");
        const axY = linearAxis(s[0], s[n - 1], "y");
        s.slice(0, 5000).forEach((y, i) => marks.push(<circle key={i} cx={axX.s(th[i])} cy={axY.s(y)} r={2.5} fill={col(0)} fillOpacity={0.6} />));
        const t0 = th[0], t1 = th[n - 1];
        marks.push(<line key="ref" x1={axX.s(t0)} x2={axX.s(t1)} y1={axY.s(m + sdev * t0)} y2={axY.s(m + sdev * t1)} stroke="var(--status-critical)" strokeWidth={1.5} />);
        body = <>{axX.g}{axY.g}{marks}</>;
        note = "Points on the line mean the values follow a normal distribution; curves at the ends show skew or heavy tails.";
      }
    } else {
      // Box, violin, strip, means and medians: one band per group.
      const G = groups.length;
      const stats = groups.map((g) => {
        const s = [...g.values].sort((a, b) => a - b);
        const n = s.length, m = mean(s), sdev = n > 1 ? sd(s) : 0;
        const h = n > 1 ? t975(n - 1) * sdev / Math.sqrt(n) : 0;
        const q1 = quant(s, 0.25), q3 = quant(s, 0.75), iqr = q3 - q1;
        const wl = s.find((x) => x >= q1 - 1.5 * iqr) ?? s[0];
        const wh = [...s].reverse().find((x) => x <= q3 + 1.5 * iqr) ?? s[n - 1];
        return { name: g.name, s, n, m, lo: m - h, hi: m + h, q1, med: quant(s, 0.5), q3, wl, wh };
      });
      let lo = Math.min(...all), hi = Math.max(...all);
      if (kind.id === "mean_ci" || kind.id === "bar_ci") { lo = Math.min(...stats.map((x) => x.lo)); hi = Math.max(...stats.map((x) => x.hi)); }
      if (kind.id === "median_iqr") { lo = Math.min(...stats.map((x) => x.q1)); hi = Math.max(...stats.map((x) => x.q3)); }
      if (kind.id === "bar_ci") lo = Math.min(0, lo);
      const ax = linearAxis(lo, hi, "y");
      const band = pw / G, bw = Math.min(70, band * 0.6);
      const cxs = (g: number) => M.l + g * band + band / 2;
      const marks: ReactNode[] = [];
      stats.forEach((st, g) => {
        const cx = cxs(g);
        const tipRows: [ReactNode, ReactNode][] = [["n", int(st.n)], ["Mean", num(st.m)], ["95% CI", `${num(st.lo)} to ${num(st.hi)}`], ["Median", num(st.med)], ["IQR", `${num(st.q1)} to ${num(st.q3)}`]];
        const hit = { onPointerMove: (e: React.PointerEvent) => show(e, <TipRows title={st.name} rows={tipRows} />), onPointerLeave: hide };
        if (kind.id === "box") {
          marks.push(<line key={`w${g}`} x1={cx} x2={cx} y1={ax.s(st.wl)} y2={ax.s(st.wh)} stroke="var(--text-secondary)" />);
          marks.push(<motion.rect key={`b${g}`} x={cx - bw / 2} width={bw} y={ax.s(st.q3)} height={ax.s(st.q1) - ax.s(st.q3)} rx={3} fill={col(g)} fillOpacity={0.3} stroke={col(g)} strokeWidth={1.5} {...anim(g)} {...hit} />);
          marks.push(<line key={`m${g}`} x1={cx - bw / 2} x2={cx + bw / 2} y1={ax.s(st.med)} y2={ax.s(st.med)} stroke={col(g)} strokeWidth={2.5} />);
          st.s.filter((x) => x < st.wl || x > st.wh).slice(0, 300).forEach((x, k) => marks.push(<circle key={`o${g}-${k}`} cx={cx} cy={ax.s(x)} r={2.5} fill="none" stroke={col(g)} />));
        } else if (kind.id === "violin") {
          const c = st.n > 1 ? kde(st.s, st.s[0], st.s[st.n - 1], 60) : [];
          const dm = Math.max(...c.map(([, y]) => y), 1e-9);
          const half = bw / 2 + 6;
          const right = c.map(([x, y]) => `${cx + (y / dm) * half},${ax.s(x)}`);
          const left = c.map(([x, y]) => `${cx - (y / dm) * half},${ax.s(x)}`).reverse();
          marks.push(<motion.polygon key={`v${g}`} points={[...right, ...left].join(" ")} fill={col(g)} fillOpacity={0.35} stroke={col(g)} {...anim(g)} {...hit} />);
          marks.push(<rect key={`i${g}`} x={cx - 3} width={6} y={ax.s(st.q3)} height={ax.s(st.q1) - ax.s(st.q3)} fill="var(--text-primary)" />);
          marks.push(<circle key={`m${g}`} cx={cx} cy={ax.s(st.med)} r={3} fill="var(--bs-body-bg)" />);
        } else if (kind.id === "strip") {
          let seed = 7 + g;
          const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
          st.s.slice(0, 3000).forEach((x, k) => marks.push(<circle key={`s${g}-${k}`} cx={cx + (rnd() - 0.5) * bw} cy={ax.s(x)} r={2.5} fill={col(g)} fillOpacity={0.55} />));
          marks.push(<line key={`m${g}`} x1={cx - bw / 2} x2={cx + bw / 2} y1={ax.s(st.med)} y2={ax.s(st.med)} stroke="var(--text-primary)" strokeWidth={2} {...hit} />);
        } else if (kind.id === "bar_ci") {
          marks.push(<motion.rect key={`b${g}`} x={cx - bw / 2} width={bw} y={ax.s(Math.max(0, st.m))} height={Math.abs(ax.s(0) - ax.s(st.m))} rx={2} fill={col(g)} {...anim(g)} {...hit} />);
          marks.push(<path key={`e${g}`} d={`M${cx},${ax.s(st.lo)}V${ax.s(st.hi)}M${cx - 8},${ax.s(st.lo)}h16M${cx - 8},${ax.s(st.hi)}h16`} stroke="var(--text-primary)" strokeWidth={1.5} fill="none" />);
        } else {
          const [a, b, c] = kind.id === "median_iqr" ? [st.q1, st.q3, st.med] : [st.lo, st.hi, st.m];
          marks.push(<path key={`e${g}`} d={`M${cx},${ax.s(a)}V${ax.s(b)}M${cx - 8},${ax.s(a)}h16M${cx - 8},${ax.s(b)}h16`} stroke={col(g)} strokeWidth={2} fill="none" />);
          marks.push(<motion.circle key={`p${g}`} cx={cx} cy={ax.s(c)} r={5.5} fill={col(g)} stroke="var(--bs-body-bg)" strokeWidth={1.5} {...anim(g)} {...hit} />);
          if (o.labels) marks.push(<text key={`t${g}`} x={cx + 10} y={ax.s(c)} dy="0.32em" fontSize={10} fill="var(--text-primary)">{num(c)}</text>);
        }
      });
      body = <>{ax.g}{marks}{bandLabels(groups.map((g) => (G === 1 ? `n = ${int(g.values.length)}` : `${g.name} (n=${int(g.values.length)})`)), "x", (g) => cxs(g) - bw / 2, bw)}</>;
      if (kind.id === "mean_ci" || kind.id === "bar_ci") note = "Error bars: 95% confidence interval of the mean (t distribution).";
      if (kind.id === "median_iqr") note = "Points: medians; bars: interquartile range.";
      if (kind.id === "box") note = "Box: quartiles; line: median; whiskers: 1.5 × IQR; circles: values beyond.";
    }
  }

  const showAxisTitles = !polar && !["treemap", "waffle", "funnel", "pyramid", "heatmap"].includes(kind.id);
  return (
    <div className="chart position-relative">
      <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} width="100%" style={{ maxWidth: W, display: "block", fontFamily: theme.font, fontVariantNumeric: "tabular-nums" }} role="img" aria-label={`${kind.name}${o.title ? `: ${o.title}` : ""}`} onPointerLeave={hide}>
        <rect width={W} height={H} fill={theme.bg} />
        {(o.title || o.subtitle) && <rect x={12} y={4} width={38} height={3} fill={theme.accent} rx={1} />}
        {o.title && <text x={12} y={24} fontSize={14.5} fontWeight={700} fill={theme.ink}>{o.title}</text>}
        {o.subtitle && <text x={12} y={o.title ? 40 : 22} fontSize={11} fontWeight={400} fill={theme.muted}>{o.subtitle}</text>}
        {legendRows.map((row, r) => row.map((it, k) => (
          <g key={`${r}-${k}`} transform={`translate(${it.x + 4},${titleH + r * 16 + 6})`}>
            <rect width={10} height={10} rx={2} fill={it.color} />
            <text x={15} y={9} fontSize={F} fill={theme.ink}>{it.label}</text>
          </g>
        )))}
        {body}
        {showAxisTitles && o.xLabel && <text x={M.l + pw / 2} y={H - footH - 8} textAnchor="middle" fontSize={F} fill={theme.ink} fontWeight={500}>{o.xLabel}</text>}
        {showAxisTitles && !horizontal && o.yLabel && <text transform={`translate(14,${M.t + ph / 2}) rotate(-90)`} textAnchor="middle" fontSize={F} fill={theme.ink} fontWeight={500}>{o.yLabel}</text>}
        {o.source && <text x={12} y={H - 6} fontSize={9.5} fill={theme.muted}>{o.source}</text>}
      </svg>
      {node}
      {note && <div className="small text-body-secondary mt-1">{note}</div>}
    </div>
  );
}
