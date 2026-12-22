import type { JSONContent } from "@tiptap/core";
import { ask, loadPrefs, PROXY } from "../../ai/client";
import { auditAndCleanCitations, stripUnresolvedCitationTags } from "./agentFixes";
import type { Paper, Style } from "./library";
import { auditReferences, type RefAuditReport } from "./refAudit";
import { nodeText } from "./writer";

export interface PeerReviewFinding {
  category: "citation" | "ai_note" | "spelling" | "completeness" | "style";
  severity: "error" | "warn";
  message: string;
  autoFixable: boolean;
}

export interface PeerReviewReport {
  score: number;
  verdict: "Ready for submission" | "Minor revisions needed" | "Major revisions needed";
  findings: PeerReviewFinding[];
  leakedNoteCount: number;
  spellingTarget: "UK" | "US";
  spellingMismatchCount: number;
  badCitationKeys: string[];
  refAudit: RefAuditReport;
}

/** Patterns of internal AI-to-author draft commentary that must never appear in a submitted paper. */
const LEAKED_NOTE_RE = [
  /two points should be settled before this section is finaliz/i,
  /rather than state figures that were not provided,\s*we record the gaps below for the researcher/i,
  /for the researcher to complete\b/i,
  /note to (?:the )?(?:author|researcher):/i,
  /before this section is finalis?ed/i,
];

/** Common UK/US medical & academic spelling pairs: [UK, US]. */
const SPELLING_PAIRS: [string, string][] = [
  ["foetal", "fetal"],
  ["haemoglobin", "hemoglobin"],
  ["hyperglycaemia", "hyperglycemia"],
  ["hypoglycaemia", "hypoglycemia"],
  ["glycaemic", "glycemic"],
  ["aetiology", "etiology"],
  ["aetiological", "etiological"],
  ["anaemia", "anemia"],
  ["oedema", "edema"],
  ["paediatric", "pediatric"],
  ["synthesised", "synthesized"],
  ["summarised", "summarized"],
  ["randomised", "randomized"],
  ["standardised", "standardized"],
  ["finalised", "finalized"],
  ["analysed", "analyzed"],
  ["centre", "center"],
  ["centres", "centers"],
];

function matchCase(source: string, target: string): string {
  if (source === source.toUpperCase()) return target.toUpperCase();
  if (source[0] === source[0].toUpperCase()) return target[0].toUpperCase() + target.slice(1);
  return target;
}

export function detectSpellingConsistency(text: string): { target: "UK" | "US"; mismatches: { from: string; to: string; count: number }[] } {
  let ukTotal = 0;
  let usTotal = 0;
  const counts = SPELLING_PAIRS.map(([uk, us]) => {
    const cUk = (text.match(new RegExp(`\\b${uk}\\b`, "gi")) ?? []).length;
    const cUs = (text.match(new RegExp(`\\b${us}\\b`, "gi")) ?? []).length;
    ukTotal += cUk;
    usTotal += cUs;
    return { uk, us, cUk, cUs };
  });
  const target: "UK" | "US" = ukTotal >= usTotal ? "UK" : "US";
  const mismatches: { from: string; to: string; count: number }[] = [];
  for (const row of counts) {
    if (target === "UK" && row.cUs > 0 && ukTotal > 0) mismatches.push({ from: row.us, to: row.uk, count: row.cUs });
    if (target === "US" && row.cUk > 0 && usTotal > 0) mismatches.push({ from: row.uk, to: row.us, count: row.cUk });
  }
  return { target, mismatches };
}

/** Run a comprehensive built-in journal peer review right inside NDUVEX. */
export async function runManuscriptPeerReview(
  doc: JSONContent,
  html: string,
  lib: Paper[],
  style: Style,
  topic: string,
): Promise<PeerReviewReport> {
  const findings: PeerReviewFinding[] = [];
  const fullText = (doc.content ?? []).map((n) => nodeText(n)).join("\n");

  // 1. Check leaked AI-to-author draft notes
  let leakedNoteCount = 0;
  for (const node of doc.content ?? []) {
    if (node.type === "paragraph") {
      const txt = nodeText(node);
      if (LEAKED_NOTE_RE.some((re) => re.test(txt))) {
        leakedNoteCount++;
        findings.push({
          category: "ai_note",
          severity: "error",
          message: `Internal draft note found in manuscript: "${txt.slice(0, 95)}…" — must be removed before submission.`,
          autoFixable: true,
        });
      }
    }
  }

  // 2. Check UK vs US medical spelling consistency
  const sp = detectSpellingConsistency(fullText);
  const spellingMismatchCount = sp.mismatches.reduce((s, m) => s + m.count, 0);
  if (spellingMismatchCount > 0) {
    const sample = sp.mismatches.slice(0, 4).map((m) => `${m.from} → ${m.to}`).join(", ");
    findings.push({
      category: "spelling",
      severity: "warn",
      message: `Mixed UK/US spelling detected (${spellingMismatchCount} instance${spellingMismatchCount > 1 ? "s" : ""}): standardize to ${sp.target} English (${sample}).`,
      autoFixable: true,
    });
  }

  // 3. Audit every in-text citation against its cited paper & manuscript topic (deterministic + AI)
  const citeAudit = await auditAndCleanCitations(html, lib, { topic });
  const badCitationKeys = [...new Set(citeAudit.removed.map((x) => x.key))];
  for (const r of citeAudit.removed) {
    findings.push({
      category: "citation",
      severity: "error",
      message: `Off-topic or unsupported citation [@${r.key}]: ${r.reason}`,
      autoFixable: true,
    });
  }

  // 4. Reference & style consistency audit
  const refAudit = await auditReferences(doc, lib, style, false);
  for (const iss of refAudit.issues) {
    findings.push({
      category: "style",
      severity: iss.severity,
      message: iss.message,
      autoFixable: iss.code !== "missing_key" && iss.code !== "incomplete_meta",
    });
  }

  // 5. Protocol / pending extraction & title-page readiness checks
  const pendingHits = (fullText.match(/pending final pooled extraction|will be reported following full[- ]text synthesis|to be reported following full[- ]text synthesis/gi) ?? []).length;
  if (pendingHits > 0) {
    findings.push({
      category: "completeness",
      severity: "warn",
      message: `Manuscript contains ${pendingHits} "pending full-text synthesis / extraction" placeholder${pendingHits > 1 ? "s" : ""} — reads as a Protocol until real extracted numbers and plots from Screening & Meta-Analysis are inserted.`,
      autoFixable: false,
    });
  }
  if (!/\bkeywords\s*:/i.test(fullText)) {
    findings.push({
      category: "completeness",
      severity: "warn",
      message: "Missing Keywords line below Abstract (and Author/Affiliation block on Page 1).",
      autoFixable: false,
    });
  }

  // 6. Optional quick AI senior-editor scan for any remaining structural contradiction
  if (PROXY && findings.filter((f) => f.severity === "error").length === 0) {
    try {
      const reply = (await ask({
        system: "You are a concise medical journal peer reviewer. Check this manuscript excerpt for any misplaced citation or internal note. Reply ONLY with 'OK' or one concise sentence describing the single highest-priority issue.",
        user: `Topic: ${topic}\n\nExcerpt:\n${fullText.slice(0, 4000)}`,
        prefs: loadPrefs(),
        signal: new AbortController().signal,
        onText: () => {},
      })).trim();
      if (reply && !/^ok\b/i.test(reply)) {
        findings.push({ category: "completeness", severity: "warn", message: `AI Reviewer: ${reply}`, autoFixable: false });
      }
    } catch {
      // Offline / proxy unavailable: deterministic peer review still complete.
    }
  }

  const errors = findings.filter((f) => f.severity === "error").length;
  const warns = findings.filter((f) => f.severity === "warn").length;
  const score = Math.max(0, Math.min(100, 100 - errors * 14 - warns * 5));
  const verdict = errors === 0 && warns <= 1 ? "Ready for submission" : errors <= 2 ? "Minor revisions needed" : "Major revisions needed";

  return { score, verdict, findings, leakedNoteCount, spellingTarget: sp.target, spellingMismatchCount, badCitationKeys, refAudit };
}

/** One-click auto-fixer for all auto-fixable peer-review issues (leaked AI notes, UK/US spelling, bad citations). */
export async function autoFixPeerReviewHtml(
  html: string,
  lib: Paper[],
  topic: string,
  spellingTarget: "UK" | "US",
): Promise<{ html: string; notesRemoved: number; spellingFixed: number; citationsRemoved: number }> {
  let out = html;
  let notesRemoved = 0;

  // 1. Remove leaked AI-to-author note paragraphs
  out = out.replace(/<p[^>]*>([\s\S]*?)<\/p>/gi, (whole, inner: string) => {
    const plain = inner.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (LEAKED_NOTE_RE.some((re) => re.test(plain))) {
      notesRemoved++;
      return "";
    }
    return whole;
  });

  // 2. Unify UK/US medical spelling outside HTML tags
  let spellingFixed = 0;
  for (const [uk, us] of SPELLING_PAIRS) {
    const from = spellingTarget === "UK" ? us : uk;
    const to = spellingTarget === "UK" ? uk : us;
    const re = new RegExp(`(?![^<]*>)\\b${from}\\b`, "gi");
    out = out.replace(re, (m) => {
      spellingFixed++;
      return matchCase(m, to);
    });
  }

  // 3. Remove off-topic / unsupported citations cleanly (and strip any resulting [citation needed] tag)
  const cleaned = await auditAndCleanCitations(out, lib, { topic });
  let citationsRemoved = cleaned.removed.length;
  if (citationsRemoved > 0) {
    out = stripUnresolvedCitationTags(cleaned.html).html;
  }

  return { html: out, notesRemoved, spellingFixed, citationsRemoved };
}
