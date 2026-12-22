import type { JSONContent } from "@tiptap/core";
import { ask, loadPrefs, PROXY } from "../../ai/client";
import { STYLES, formatRef, keysIn, type Paper, type Style } from "./library";
import { nodeText, resolveDoc } from "./writer";

export interface RefAuditIssue {
  severity: "error" | "warn";
  code: "missing_key" | "empty_refs" | "out_of_sync" | "wrong_order" | "duplicate_ref" | "incomplete_meta" | "ai_style";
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

  // 1. Missing library keys cited in text
  if (resolved.missing.length) {
    issues.push({
      severity: "error",
      code: "missing_key",
      message: `Unresolved in-text citation key${resolved.missing.length > 1 ? "s" : ""} not found in your library: ${resolved.missing.map((k) => `@${k}`).join(", ")}.`,
    });
  }

  // 2. Compare current References section against expected arranged list
  const currentLines = extractCurrentRefLines(doc);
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
  const bodyText = (doc.content ?? [])
    .filter((n) => !(n.type === "heading" && isRefsHeading(nodeText(n))))
    .map((n) => nodeText(n))
    .join(" ");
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
        `Citation style required: ${styleMeta.name} (${styleMeta.numbered ? "numbered in order of appearance" : "alphabetical author-year"}).`,
        `Unique cited papers expected: ${expectedLines.length}.`,
        `Current References section (${currentLines.length} lines):`,
        currentLines.slice(0, 25).join("\n"),
        "",
        `Inspect whether the References are correctly formatted, numbered/alphabetized, and free of stray brackets, conference junk, or malformed entries. Reply in 2 concise sentences: start with "PASS:" if properly formatted and arranged, or "NEEDS FIX:" followed by the specific issue.`,
      ].join("\n");
      const reply = (await ask({
        system: "You are an academic journal copyeditor verifying a manuscript's References section.",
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

/** Format a single library paper as an HTML paragraph for direct reference insertion. */
export function formatSingleRefHtml(paper: Paper, style: Style, index: number): string {
  const numbered = STYLES.find((s) => s.key === style)?.numbered ?? false;
  const raw = `${numbered ? `${index}. ` : ""}${formatRef(paper, style)}`;
  const txt = raw.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  return `<p>${txt}</p>`;
}
