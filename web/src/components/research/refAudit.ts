import type { JSONContent } from "@tiptap/core";
import { ask, loadPrefs, PROXY } from "../../ai/client";
import { STYLES, formatRef, keysIn, type Paper, type Style } from "./library";
import { nodeText, resolveDoc } from "./writer";

export interface RefAuditIssue {
  severity: "error" | "warn";
  code: "missing_key" | "empty_refs" | "out_of_sync" | "wrong_order" | "duplicate_ref" | "incomplete_meta" | "style_mismatch" | "ai_style";
  message: string;
}

export interface RefAuditReport {
  ok: boolean;
  styleName: string;
  citedCount: number;
  listedCount: number;
  issues: RefAuditIssue[];
  aiSummary?: string;
}

const isRefsHeading = (t: string) => /^(?:\d+\.?\s*)?(?:references|bibliography|works cited)$/i.test(t.trim());

/** Hardcoded author-year in-text citations like (Smith et al., 2024) or (Adams & Lee, 2023). */
const AUTHOR_YEAR_RE = /\(([A-Z][A-Za-z'-]{1,30})(?:\s+(?:et\s+al\.?|(?:&|and)\s+[A-Z][A-Za-z'-]{1,30}))?,?\s*((?:19|20)\d{2}[a-z]?)\)/g;
/** Hardcoded numbered in-text citations like [1] or [1,2] or [1–3]. */
const NUMBERED_INTEXT_RE = /\[(\d+(?:\s*[,–-]\s*\d+)*)\]/g;

/** Extract current paragraph lines inside the manuscript's References section. */
export function extractCurrentRefLines(doc: JSONContent | null): string[] {
  if (!doc?.content) return [];
  const idx = doc.content.findIndex((n) => n.type === "heading" && isRefsHeading(nodeText(n)));
  if (idx < 0) return [];
  const lines: string[] = [];
  for (let i = idx + 1; i < doc.content.length; i++) {
    const node = doc.content[i];
    if (node.type === "heading") break;
    const txt = nodeText(node).trim();
    if (txt) lines.push(txt);
  }
  return lines;
}

/**
 * Convert hardcoded author-year in-text citations like `(Smith et al., 2024)` that match a paper in `lib`
 * into canonical `[@key]` tokens so in-text citations and References ALWAYS share the exact same style.
 */
export function unifyInTextCitationsToKeys(doc: JSONContent, lib: Paper[]): { doc: JSONContent; converted: number } {
  if (!doc.content || !lib.length) return { doc, converted: 0 };
  const lookup = new Map<string, string>();
  for (const p of lib) {
    const fam = (p.authors[0]?.family ?? p.group ?? "").trim().toLowerCase();
    const yr = (p.year ?? "").trim();
    if (fam && yr) {
      const k = `${fam}|${yr}`;
      if (!lookup.has(k)) lookup.set(k, p.key);
    }
  }
  let converted = 0;
  let inRefs = false;
  const walk = (node: JSONContent): JSONContent => {
    if (node.type === "text" && node.text && !inRefs) {
      const next = node.text.replace(AUTHOR_YEAR_RE, (whole, fam: string, yr: string) => {
        const key = lookup.get(`${fam.toLowerCase()}|${yr.slice(0, 4)}`);
        if (!key) return whole;
        converted++;
        return `[@${key}]`;
      });
      return next === node.text ? node : { ...node, text: next };
    }
    if (!node.content) return node;
    return { ...node, content: node.content.map(walk) };
  };
  const nextContent = doc.content.map((block) => {
    if (block.type === "heading") inRefs = isRefsHeading(nodeText(block));
    return inRefs ? block : walk(block);
  });
  return { doc: converted ? { ...doc, content: nextContent } : doc, converted };
}

/** Deterministic + optional AI audit of in-text citations and References formatting/arrangement. */
export async function auditReferences(
  doc: JSONContent,
  lib: Paper[],
  style: Style,
  useAi = true,
): Promise<RefAuditReport> {
  const styleMeta = STYLES.find((s) => s.key === style) ?? STYLES[0];
  const resolved = resolveDoc(doc, lib, style);
  const issues: RefAuditIssue[] = [];

  // 0. Check strict style consistency between in-text citations and References
  const bodyBlocks: JSONContent[] = [];
  for (const n of doc.content ?? []) {
    if (n.type === "heading" && isRefsHeading(nodeText(n))) break;
    bodyBlocks.push(n);
  }
  const bodyText = bodyBlocks.map((n) => nodeText(n)).join(" ");
  const currentLines = extractCurrentRefLines(doc);

  if (styleMeta.numbered) {
    const GUIDELINE_TOKEN_RE = /^(?:STARD|PRISMA|CONSORT|STROBE|TRIPOD|SPIRIT|CARE|COREQ|SRQR|ARRIVE|MIQE|SQUIRE|GRAMMS|GRADE|PROBAST|ROBINS|QUADAS|MOOSE|CHEERS|RECORD|TIDieR)$/i;
    const ayHits = [...bodyText.matchAll(AUTHOR_YEAR_RE)]
      .filter((m) => !GUIDELINE_TOKEN_RE.test(m[1] ?? ""))
      .map((m) => m[0]);
    if (ayHits.length > 0) {
      issues.push({
        severity: "error",
        code: "style_mismatch",
        message: `Style mismatch: found ${ayHits.length} author-year in-text citation${ayHits.length > 1 ? "s" : ""} (e.g., ${ayHits[0]}) while your selected style is ${styleMeta.name} (numbered [1]). Both in-text and References must use ${styleMeta.name}.`,
      });
    }
    const unnumberedRefs = currentLines.filter((l) => !/^\d+\.\s+/.test(l));
    if (currentLines.length > 0 && unnumberedRefs.length > 0) {
      issues.push({
        severity: "error",
        code: "style_mismatch",
        message: `Style mismatch: ${unnumberedRefs.length} reference entr${unnumberedRefs.length > 1 ? "ies are" : "y is"} unnumbered, but ${styleMeta.name} requires numbered references (1., 2., 3.) matching numbered in-text citations.`,
      });
    }
  } else {
    const numHits = [...bodyText.matchAll(NUMBERED_INTEXT_RE)].map((m) => m[0]);
    if (numHits.length > 0) {
      issues.push({
        severity: "error",
        code: "style_mismatch",
        message: `Style mismatch: found ${numHits.length} numbered in-text citation${numHits.length > 1 ? "s" : ""} (e.g., ${numHits[0]}) while your selected style is ${styleMeta.name} (author-year). Both in-text and References must use ${styleMeta.name}.`,
      });
    }
    const numberedRefs = currentLines.filter((l) => /^\d+\.\s+/.test(l));
    if (currentLines.length > 0 && numberedRefs.length > 0) {
      issues.push({
        severity: "error",
        code: "style_mismatch",
        message: `Style mismatch: ${numberedRefs.length} reference entr${numberedRefs.length > 1 ? "ies are" : "y is"} numbered (1., 2., ...), but ${styleMeta.name} requires unnumbered alphabetical author-year references.`,
      });
    }
  }

  // 1. Missing library keys cited in text
  if (resolved.missing.length) {
    issues.push({
      severity: "error",
      code: "missing_key",
      message: `Unresolved in-text citation key${resolved.missing.length > 1 ? "s" : ""} not found in your library: ${resolved.missing.map((k) => `@${k}`).join(", ")}.`,
    });
  }

  // 2. Compare current References section against expected arranged list
  const expectedLines = extractCurrentRefLines(resolved.doc);

  if (resolved.count > 0 && currentLines.length === 0) {
    issues.push({
      severity: "error",
      code: "empty_refs",
      message: `You have ${resolved.count} cited paper${resolved.count > 1 ? "s" : ""} in the text, but your References section is empty. Click "Auto-Fix & Arrange References" to populate it.`,
    });
  } else if (resolved.count > 0) {
    // Check duplicates in current References
    const normSeen = new Set<string>();
    let dupes = 0;
    for (const line of currentLines) {
      const norm = line.replace(/^\d+\.\s*/, "").toLowerCase().replace(/[^a-z0-9]+/g, "");
      if (normSeen.has(norm)) dupes++;
      else normSeen.add(norm);
    }
    if (dupes > 0) {
      issues.push({
        severity: "error",
        code: "duplicate_ref",
        message: `Found ${dupes} duplicate entr${dupes > 1 ? "ies" : "y"} in the References section.`,
      });
    }

    // Check count mismatch (uncited orphans or missing cited refs)
    if (currentLines.length !== expectedLines.length) {
      issues.push({
        severity: "error",
        code: "out_of_sync",
        message: `References section has ${currentLines.length} entries, but ${expectedLines.length} unique cited papers should be listed for ${styleMeta.name}.`,
      });
    } else {
      // Check exact arrangement / numbering / style order
      const normLine = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
      let mismatchIdx = -1;
      for (let i = 0; i < expectedLines.length; i++) {
        if (normLine(currentLines[i]) !== normLine(expectedLines[i])) {
          mismatchIdx = i;
          break;
        }
      }
      if (mismatchIdx >= 0) {
        issues.push({
          severity: "warn",
          code: "wrong_order",
          message: `Reference #${mismatchIdx + 1} is out of order or does not match ${styleMeta.name} (${styleMeta.numbered ? "order of first appearance" : "alphabetical by surname"}). Click "Auto-Fix & Arrange References".`,
        });
      }
    }
  }

  // 3. Check metadata completeness on cited papers
  const byKey = new Map(lib.map((p) => [p.key, p]));
  const citedKeys = [...new Set(keysIn(bodyText))];
  const incomplete: string[] = [];
  for (const k of citedKeys) {
    const p = byKey.get(k);
    if (!p) continue;
    if (!p.year || !p.authors.length || (!p.journal && !p.doi)) incomplete.push(`@${k}`);
  }
  if (incomplete.length) {
    issues.push({
      severity: "warn",
      code: "incomplete_meta",
      message: `Incomplete bibliographic metadata (missing author, year, or journal/DOI) for: ${incomplete.slice(0, 6).join(", ")}.`,
    });
  }

  // 4. Optional live AI academic copy-editor verification of References section
  let aiSummary: string | undefined;
  if (useAi && PROXY && currentLines.length > 0) {
    try {
      const prompt = [
        `Citation style required for BOTH in-text citations AND References: ${styleMeta.name} (${styleMeta.numbered ? "numbered [1] in-text + numbered References in order of appearance" : "author-year (Author, Year) in-text + unnumbered alphabetical References"}).`,
        `Unique cited papers expected: ${expectedLines.length}.`,
        `Current References section (${currentLines.length} lines):`,
        currentLines.slice(0, 25).join("\n"),
        "",
        `Inspect whether the in-text citations and References strictly use the SAME style (${styleMeta.name}), are properly numbered/alphabetized, and are free of stray brackets, conference junk, or malformed entries. Reply in 2 concise sentences: start with "PASS:" if properly formatted and arranged, or "NEEDS FIX:" followed by the specific issue.`,
      ].join("\n");
      const reply = (await ask({
        system: "You are an academic journal copyeditor verifying that a manuscript's in-text citations and References section strictly use the same style.",
        user: prompt,
        prefs: loadPrefs(),
        signal: new AbortController().signal,
        onText: () => {},
      })).trim();
      aiSummary = reply;
      if (/^NEEDS FIX:/i.test(reply)) {
        issues.push({ severity: "warn", code: "ai_style", message: reply.replace(/^NEEDS FIX:\s*/i, "") });
      }
    } catch {
      // Fall back silently to deterministic verification if AI proxy is unreachable.
    }
  }

  return {
    ok: issues.length === 0,
    styleName: styleMeta.name,
    citedCount: resolved.count,
    listedCount: currentLines.length,
    issues,
    aiSummary,
  };
}

/** Escape HTML and convert every URL (`https://...` / `http://...`) and bare `doi:10.xxxx/...` into a clickable hyperlink. */
export function linkifyDoisHtml(raw: string): string {
  const esc = raw.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  return esc
    .replace(
      /(https?:\/\/[^\s<]+?)(?=[.,;)\]]*(?:\s|$))/gi,
      '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>',
    )
    .replace(
      /\bdoi:\s*(10\.\d{4,9}\/[^\s<]+?)(?=[.,;)\]]*(?:\s|$))/gi,
      '<a href="https://doi.org/$1" target="_blank" rel="noopener noreferrer">https://doi.org/$1</a>',
    );
}

/** Format a single library paper as an HTML paragraph with clickable DOI hyperlink. */
export function formatSingleRefHtml(paper: Paper, style: Style, index: number): string {
  const numbered = STYLES.find((s) => s.key === style)?.numbered ?? false;
  const raw = `${numbered ? `${index}. ` : ""}${formatRef(paper, style)}`;
  return `<p>${linkifyDoisHtml(raw)}</p>`;
}
