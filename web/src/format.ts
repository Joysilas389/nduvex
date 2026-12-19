import type { ColumnBehaviour, Status, Support } from "./types";

const nf = new Intl.NumberFormat("en-US");
export const int = (n: number) => nf.format(Math.round(n));

export function num(n: number | null | undefined, digits = 3): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "–";
  if (!Number.isFinite(n)) return n > 0 ? "∞" : "−∞";
  const a = Math.abs(n);
  if (a !== 0 && (a >= 1e9 || a < 1e-4)) return n.toExponential(2);
  if (Number.isInteger(n)) return int(n);
  return n.toLocaleString("en-US", { maximumSignificantDigits: Math.max(digits, Math.ceil(Math.log10(a + 1)) + 2) });
}

export const pct = (f: number, digits = 1) => `${(f * 100).toFixed(f > 0 && f < 0.001 ? 2 : digits)}%`;

export function bytes(b: number): string {
  const u = ["B", "KB", "MB", "GB"];
  let i = 0;
  while (b >= 1000 && i < u.length - 1) {
    b /= 1000;
    i++;
  }
  return `${b.toFixed(i ? 1 : 0)} ${u[i]}`;
}

export function dayToDate(d: number): string {
  return new Date(Math.round(d) * 86400000).toISOString().slice(0, 10);
}

/** Five behaviour families for colour, measured from values; identity follows the family, in fixed slot order. */
export type Family = "key" | "groups" | "numbers" | "dates" | "text";
export const FAMILIES: { key: Family; label: string }[] = [
  { key: "key", label: "Row keys" },
  { key: "groups", label: "Labels that group rows" },
  { key: "numbers", label: "Numbers" },
  { key: "dates", label: "Dates" },
  { key: "text", label: "Other text" },
];
const QUANT = 0.95;
export function family(b: ColumnBehaviour | undefined): Family {
  if (!b) return "text";
  if (b.index_like) return "key";
  if (b.dated) return "dates";
  if (b.quantitative_share >= QUANT) return "numbers";
  if (b.grouping) return "groups";
  return "text";
}
/** A short description of how a column behaves, e.g. "Numbers, step 0.1". */
export function behaviourLabel(b: ColumnBehaviour | undefined): string {
  if (!b) return "–";
  const f = family(b);
  if (f === "numbers") return b.resolution !== null ? `Numbers, step ${num(b.resolution)}` : "Numbers";
  if (f === "dates") return "Dates";
  if (f === "key") return "Unique per row";
  if (f === "groups") return "Repeating labels";
  return b.uniqueness >= 0.95 ? "Text, nearly unique" : "Text";
}

export const SUPPORT_LEVEL: Record<Support, number> = { insufficient: 0, weak: 1, moderate: 2, strong: 3 };
export const SUPPORT_LABEL: Record<Support, string> = { insufficient: "Insufficient", weak: "Weak", moderate: "Moderate", strong: "Strong" };

export const STATUS_LABEL: Record<Status, string> = {
  observation: "Observation",
  unusual: "Unusual",
  suspicious: "Suspicious",
  confirmed_problem: "Confirmed problem",
  undetermined: "Undetermined",
};
export const STATUS_ORDER: Status[] = ["confirmed_problem", "suspicious", "unusual", "undetermined", "observation"];

const isPair = (x: unknown): x is [unknown, number] => Array.isArray(x) && x.length === 2 && typeof x[1] === "number" && !Array.isArray(x[0]);

export function evidenceText(v: unknown): string {
  if (v === null || v === undefined) return "–";
  if (typeof v === "number") return num(v, 4);
  if (typeof v === "string") return v;
  if (typeof v === "boolean") return v ? "yes" : "no";
  // [[label, count], …] → "label (count), …"; groups of those → separated by " | ".
  if (Array.isArray(v) && v.length > 0 && v.every(isPair) && typeof v[0][0] === "string") {
    return v.map(([k, n]) => `${k} (${int(n)})`).join(", ");
  }
  if (Array.isArray(v) && v.length > 0 && v.every((g) => Array.isArray(g) && g.every(isPair))) {
    return (v as [unknown, number][][]).map((g) => g.map(([k, n]) => `${k} (${int(n)})`).join(", ")).join("  |  ");
  }
  if (Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === "number")) return `${num(v[0], 4)} to ${num(v[1], 4)}`;
  if (Array.isArray(v) && v.every((x) => typeof x === "number" || typeof x === "string")) return v.map((x) => (typeof x === "number" ? num(x, 4) : x)).join(", ");
  return JSON.stringify(v, (_, x) => (typeof x === "number" && !Number.isInteger(x) ? Number(x.toPrecision(5)) : x));
}
