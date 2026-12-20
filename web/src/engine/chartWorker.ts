/// <reference lib="webworker" />
// Chart builder data: reads the working file once, keeps only the columns a chart asks for,
// and aggregates them for the chosen chart. Runs off the main thread; nothing leaves the device.

declare const self: DedicatedWorkerGlobalScope;

export type Agg = "count" | "sum" | "mean" | "median" | "min" | "max";
export type Period = "day" | "week" | "month" | "quarter" | "year";
export type Shape = "cat" | "xy" | "dist" | "time";
export type ChartSpec = {
  shape: Shape;
  x: string;
  y?: string;
  series?: string;
  size?: string;
  agg: Agg;
  period?: Period;
  /** Fold categories past this many into "Other". */
  maxCats: number;
  maxSeries: number;
  sort: "value" | "label" | "none";
  missing: string[];
};
export type CatData = { shape: "cat" | "time"; cats: string[]; series: string[]; values: number[][]; n: number[][]; total: number; dropped: number };
export type XYData = { shape: "xy"; series: string[]; points: { x: number; y: number; s?: number; g: number }[]; total: number; dropped: number };
export type DistData = { shape: "dist"; groups: { name: string; values: number[] }[]; total: number; dropped: number };
export type ChartData = CatData | XYData | DistData;

type In = { id: number; file: File; delimiter: string; spec: ChartSpec };

let cacheKey = "";
let header: string[] = [];
let rows: string[][] = [];

function parse(text: string, delim: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [];
  let f = "";
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; }
      else f += c;
    } else if (c === '"' && f === "") q = true;
    else if (c === delim) { row.push(f); f = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(f); out.push(row); row = []; f = "";
    } else f += c;
  }
  if (f !== "" || row.length) { row.push(f); out.push(row); }
  return out;
}

async function load(file: File, delim: string) {
  const key = `${file.name}|${file.size}|${file.lastModified}`;
  if (key === cacheKey) return;
  const all = parse((await file.text()).replace(/^\ufeff/, ""), delim);
  header = all[0] ?? [];
  rows = all.slice(1).filter((r) => r.length > 1 || (r[0] ?? "") !== "");
  cacheKey = key;
}

const DATE_RE = [
  /^(\d{4})-(\d{1,2})-(\d{1,2})/, // ISO
  /^(\d{1,2})\/(\d{1,2})\/(\d{4})/, // d/m/y (day first, as most health data outside the US)
];
function toDate(s: string): number | null {
  const a = DATE_RE[0].exec(s);
  if (a) return Date.UTC(+a[1], +a[2] - 1, +a[3]);
  const b = DATE_RE[1].exec(s);
  if (b) {
    let d = +b[1], m = +b[2];
    if (m > 12 && d <= 12) [d, m] = [m, d];
    return Date.UTC(+b[3], m - 1, d);
  }
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : null;
}
function periodKey(t: number, p: Period): string {
  const d = new Date(t);
  const y = d.getUTCFullYear(), m = d.getUTCMonth() + 1;
  if (p === "year") return `${y}`;
  if (p === "quarter") return `${y} Q${Math.ceil(m / 3)}`;
  if (p === "month") return `${y}-${String(m).padStart(2, "0")}`;
  if (p === "week") {
    const day = (d.getUTCDay() + 6) % 7;
    const monday = new Date(t - day * 86400000);
    return monday.toISOString().slice(0, 10);
  }
  return d.toISOString().slice(0, 10);
}

function aggregate(v: number[], a: Agg): number {
  if (a === "count") return v.length;
  if (!v.length) return NaN;
  if (a === "sum") return v.reduce((s, x) => s + x, 0);
  if (a === "mean") return v.reduce((s, x) => s + x, 0) / v.length;
  if (a === "min") { let m = v[0]; for (let i = 1; i < v.length; i++) if (v[i] < m) m = v[i]; return m; }
  if (a === "max") { let m = v[0]; for (let i = 1; i < v.length; i++) if (v[i] > m) m = v[i]; return m; }
  const s = [...v].sort((p, q) => p - q);
  const h = (s.length - 1) / 2;
  return (s[Math.floor(h)] + s[Math.ceil(h)]) / 2;
}

function build(spec: ChartSpec): ChartData {
  const idx = (c?: string) => (c ? header.indexOf(c) : -1);
  const xi = idx(spec.x), yi = idx(spec.y), si = idx(spec.series), zi = idx(spec.size);
  if (xi < 0) throw new Error(`Column ${spec.x} was not found.`);
  const miss = new Set(spec.missing.map((m) => m.trim()));
  const val = (r: string[], i: number) => {
    if (i < 0) return null;
    const t = (r[i] ?? "").trim();
    return t === "" || miss.has(t) ? null : t;
  };
  const numv = (t: string | null) => {
    if (t === null) return null;
    const n = Number(t.replace(/,/g, ""));
    return Number.isFinite(n) ? n : null;
  };
  let dropped = 0;

  // Series: most frequent first, the rest folded into "Other".
  const seriesOrder = (() => {
    if (si < 0) return null;
    const c = new Map<string, number>();
    for (const r of rows) { const s = val(r, si); if (s !== null) c.set(s, (c.get(s) ?? 0) + 1); }
    const sorted = [...c.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], undefined, { numeric: true }));
    const keep = sorted.slice(0, spec.maxSeries).map(([k]) => k);
    keep.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    return { keep: new Set(keep), list: sorted.length > spec.maxSeries ? [...keep, "Other"] : keep };
  })();
  const seriesOf = (r: string[]) => {
    if (!seriesOrder) return 0;
    const s = val(r, si);
    if (s === null) return -1;
    return seriesOrder.keep.has(s) ? seriesOrder.list.indexOf(s) : seriesOrder.list.length - 1;
  };
  const series = seriesOrder?.list ?? [spec.y && spec.agg !== "count" ? spec.y : "Count"];

  if (spec.shape === "xy") {
    const points: XYData["points"] = [];
    for (const r of rows) {
      const x = numv(val(r, xi)), y = numv(val(r, yi)), g = seriesOf(r);
      const s = zi >= 0 ? numv(val(r, zi)) : undefined;
      if (x === null || y === null || g < 0 || s === null) { dropped++; continue; }
      points.push({ x, y, g, ...(s !== undefined ? { s } : {}) });
    }
    return { shape: "xy", series, points, total: rows.length, dropped };
  }

  if (spec.shape === "dist") {
    const groups = series.map((name) => ({ name, values: [] as number[] }));
    for (const r of rows) {
      const x = numv(val(r, xi)), g = seriesOf(r);
      if (x === null || g < 0) { dropped++; continue; }
      groups[g].values.push(x);
    }
    return { shape: "dist", groups: seriesOrder ? groups : [{ name: spec.x, values: groups[0].values }], total: rows.length, dropped };
  }

  // Categories (or time periods) × series → aggregated value.
  const cells = new Map<string, number[][]>();
  for (const r of rows) {
    let k = val(r, xi);
    if (k !== null && spec.shape === "time") {
      const t = toDate(k);
      k = t === null ? null : periodKey(t, spec.period ?? "month");
    }
    const g = seriesOf(r);
    const y = spec.agg === "count" ? 0 : numv(val(r, yi));
    if (k === null || g < 0 || y === null) { dropped++; continue; }
    let c = cells.get(k);
    if (!c) { c = series.map(() => []); cells.set(k, c); }
    c[g].push(y);
  }
  let cats = [...cells.keys()];
  const totalOf = (k: string) => cells.get(k)!.reduce((s, v) => s + v.length, 0);
  if (spec.shape === "time" || spec.sort === "label") cats.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  else if (spec.sort === "value") cats.sort((a, b) => totalOf(b) - totalOf(a) || a.localeCompare(b, undefined, { numeric: true }));
  if (spec.shape === "cat" && cats.length > spec.maxCats) {
    const byCount = [...cats].sort((a, b) => totalOf(b) - totalOf(a));
    const keep = new Set(byCount.slice(0, spec.maxCats - 1));
    const other = series.map(() => [] as number[]);
    for (const k of cats) if (!keep.has(k)) cells.get(k)!.forEach((v, g) => other[g].push(...v));
    cats = cats.filter((k) => keep.has(k));
    cells.set("Other", other);
    cats.push("Other");
  }
  const values = series.map((_, g) => cats.map((k) => aggregate(cells.get(k)![g], spec.agg)));
  const n = series.map((_, g) => cats.map((k) => cells.get(k)![g].length));
  return { shape: spec.shape, cats, series, values, n, total: rows.length, dropped };
}

self.onmessage = async (ev: MessageEvent<In>) => {
  const { id, file, delimiter, spec } = ev.data;
  try {
    await load(file, delimiter || ",");
    self.postMessage({ id, data: build(spec) });
  } catch (e) {
    self.postMessage({ id, error: e instanceof Error ? e.message : String(e) });
  }
};
