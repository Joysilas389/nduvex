// Live DOI, title-integrity, metadata-freshness & retraction validator.
// Queries Crossref Works API directly from the browser (free, CORS-enabled, zero API key).

import type { Paper } from "./library";

export type DoiStatus = "ok" | "retracted" | "updated" | "mismatch" | "broken" | "error";

export type DoiCheckResult = {
  paperId: string;
  key: string;
  doi: string;
  status: DoiStatus;
  summary: string;
  updateType?: string;
  crossrefTitle?: string;
  patch?: Partial<Pick<Paper, "title" | "year" | "journal" | "volume" | "issue" | "pages">>;
};

const normTitle = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

function tokenOverlap(a: string, b: string): number {
  const ta = new Set(normTitle(a).split(" ").filter((w) => w.length >= 3));
  const tb = new Set(normTitle(b).split(" ").filter((w) => w.length >= 3));
  if (!ta.size || !tb.size) return 1;
  let common = 0;
  for (const w of ta) if (tb.has(w)) common++;
  return common / Math.max(ta.size, tb.size);
}

type CrossrefMessage = {
  title?: string[];
  "container-title"?: string[];
  volume?: string;
  issue?: string;
  page?: string;
  published?: { "date-parts"?: number[][] };
  "published-print"?: { "date-parts"?: number[][] };
  "published-online"?: { "date-parts"?: number[][] };
  "update-to"?: { type?: string; label?: string; updated?: { "date-parts"?: number[][] } }[];
  "updated-by"?: { type?: string; label?: string; updated?: { "date-parts"?: number[][] } }[];
  relation?: Record<string, unknown[]>;
};

/** Check a single paper's DOI against Crossref live. */
export async function checkDoi(paper: Paper, signal?: AbortSignal): Promise<DoiCheckResult> {
  const doi = paper.doi.trim().replace(/^https?:\/\/(dx\.)?doi\.org\//i, "");
  const url = `https://api.crossref.org/works/${encodeURIComponent(doi)}`;
  try {
    const res = await fetch(url, { signal, headers: { Accept: "application/json" } });
    if (res.status === 404) {
      return { paperId: paper.id, key: paper.key, doi, status: "broken", summary: "DOI not found on Crossref (404)." };
    }
    if (!res.ok) {
      return { paperId: paper.id, key: paper.key, doi, status: "error", summary: `Crossref returned HTTP ${res.status}.` };
    }
    const json = (await res.json()) as { message?: CrossrefMessage };
    const m = json.message;
    if (!m) return { paperId: paper.id, key: paper.key, doi, status: "error", summary: "Empty Crossref response." };

    const crossrefTitle = (m.title?.[0] ?? "").trim();

    // 1. Check retraction / expression of concern / correction notices
    const notices = [...(m["updated-by"] ?? []), ...(m["update-to"] ?? [])];
    const retraction = notices.find((u) => /retract|withdraw/i.test(`${u.type ?? ""} ${u.label ?? ""}`));
    if (retraction) {
      return {
        paperId: paper.id,
        key: paper.key,
        doi,
        status: "retracted",
        updateType: retraction.label || retraction.type || "Retraction",
        crossrefTitle,
        summary: `Notice on Crossref: ${retraction.label || retraction.type || "Retracted"}. Do not cite as valid evidence without explanation.`,
      };
    }
    const concern = notices.find((u) => /concern|erratum|corrigendum|correction/i.test(`${u.type ?? ""} ${u.label ?? ""}`));

    // 2. Check title mismatch (catches wrong-DOI bugs)
    if (crossrefTitle && paper.title && tokenOverlap(paper.title, crossrefTitle) < 0.45) {
      return {
        paperId: paper.id,
        key: paper.key,
        doi,
        status: "mismatch",
        crossrefTitle,
        summary: `Title mismatch — DOI resolves to “${crossrefTitle.slice(0, 110)}${crossrefTitle.length > 110 ? "…" : ""}”.`,
      };
    }

    // 3. Check for missing / ahead-of-print bibliographic metadata updates
    const yearParts =
      m["published-print"]?.["date-parts"]?.[0]?.[0] ??
      m["published-online"]?.["date-parts"]?.[0]?.[0] ??
      m.published?.["date-parts"]?.[0]?.[0];
    const crYear = yearParts ? String(yearParts) : "";
    const crVol = m.volume ?? "";
    const crIssue = m.issue ?? "";
    const crPages = m.page ?? "";
    const crJournal = m["container-title"]?.[0] ?? "";

    const patch: NonNullable<DoiCheckResult["patch"]> = {};
    const updates: string[] = [];
    if (crVol && !paper.volume) { patch.volume = crVol; updates.push(`vol ${crVol}`); }
    if (crIssue && !paper.issue) { patch.issue = crIssue; updates.push(`issue ${crIssue}`); }
    if (crPages && !paper.pages) { patch.pages = crPages; updates.push(`pp. ${crPages}`); }
    if (crYear && !paper.year) { patch.year = crYear; updates.push(`year ${crYear}`); }
    if (crJournal && !paper.journal) { patch.journal = crJournal; updates.push("journal"); }

    if (updates.length > 0 || concern) {
      const parts: string[] = [];
      if (concern) parts.push(`Crossref notice: ${concern.label || concern.type}`);
      if (updates.length) parts.push(`New metadata available: ${updates.join(", ")}`);
      return {
        paperId: paper.id,
        key: paper.key,
        doi,
        status: "updated",
        updateType: concern?.label || concern?.type,
        crossrefTitle,
        patch: updates.length ? patch : undefined,
        summary: parts.join(" · "),
      };
    }

    return { paperId: paper.id, key: paper.key, doi, status: "ok", crossrefTitle, summary: "Verified on Crossref (no retraction notice)." };
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    return { paperId: paper.id, key: paper.key, doi, status: "error", summary: "Network error reaching Crossref." };
  }
}

/** Batch-validate all papers with DOIs (capped gently to respect polite Crossref rate limits). */
export async function validateLibraryDois(
  papers: Paper[],
  opts: {
    signal?: AbortSignal;
    onProgress?: (done: number, total: number, current: DoiCheckResult) => void;
  } = {},
): Promise<DoiCheckResult[]> {
  const withDoi = papers.filter((p) => p.doi && p.doi.trim().length > 0);
  const results: DoiCheckResult[] = [];
  for (let i = 0; i < withDoi.length; i++) {
    if (opts.signal?.aborted) break;
    const res = await checkDoi(withDoi[i], opts.signal);
    results.push(res);
    opts.onProgress?.(i + 1, withDoi.length, res);
  }
  return results;
}
