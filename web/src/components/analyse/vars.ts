import type { DatasetProfile } from "../../types";
import { family } from "../../format";

export interface AVar { name: string; kind: "number" | "label" | "date"; distinct: number; index: number; /** Share of rows with a value, 0 to 1. */ filled: number }

/** Columns the analysis tools can use, with the role their behaviour suggests. */
export function analysisVars(p: DatasetProfile): AVar[] {
  const beh = p.discovery?.behaviour ?? [];
  return p.columns.flatMap((c) => {
    const f = family(beh[c.index]);
    const kind = f === "numbers" ? "number" : f === "groups" ? "label" : f === "dates" ? "date" : null;
    return kind ? [{ name: c.name, kind, distinct: c.distinct, index: c.index, filled: 1 - c.missing_fraction } as AVar] : [];
  });
}

export const missingTokens = (p: DatasetProfile) => p.markers?.learned.map((m) => m.token) ?? [];
