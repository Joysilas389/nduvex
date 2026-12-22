import type { JSONContent } from "@tiptap/core";
import { ask, loadPrefs, PROXY } from "../../ai/client";
import { auditAndCleanCitations, stripUnresolvedCitationTags } from "./agentFixes";
import type { Paper, Style } from "./library";
import { auditReferences, type RefAuditReport } from "./refAudit";
import { nodeText, sectionsOf } from "./writer";

export interface PeerReviewFinding {
  category: "citation" | "ai_note" | "spelling" | "completeness" | "style" | "statistics" | "abstract" | "acronyms" | "structure" | "editor";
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

/** Common AI clichés / buzzwords flagged by journal editors. */
const AI_BUZZWORDS_RE = /\b(delve|delving|pivotal|underscore[sd]?|tapestry|testament|multifaceted|leverage[sd]?|foster(?:ing|ed)?|paramount|notably|furthermore|moreover|realm|intricate)\b/gi;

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
  ["tumour", "tumor"],
  ["behaviour", "behavior"],
];

const IGNORE_ACRONYMS = new Set([
  "DOI", "URL", "PDF", "USA", "UK", "WHO", "CDC", "NIH", "FDA", "SPSS", "SQL", "CSV", "HTTP", "HTTPS", "PMC", "DOAJ", "MEDLINE", "NDUVEX", "SD", "IQR", "SE", "CI", "OR", "RR", "HR", "MD", "AUC", "ROC", "BMI",
]);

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

/** Detect acronyms (2-6 uppercase letters) used >= 2 times without a prior parenthetical definition `(ACRONYM)`. */
export function findUndefinedAcronyms(text: string): string[] {
  const counts = new Map<string, number>();
  for (const m of text.matchAll(/\b([A-Z]{3,6})\b/g)) {
    const ac = m[1];
    if (IGNORE_ACRONYMS.has(ac)) continue;
    counts.set(ac, (counts.get(ac) ?? 0) + 1);
  }
  const undefinedList: string[] = [];
  for (const [ac, n] of counts) {
    if (n < 2) continue;
    const defined = new RegExp(`\\(${ac}\\)`).test(text);
    if (!defined) undefinedList.push(ac);
  }
  return undefinedList.slice(0, 8);
}

/** Run a comprehensive 10-point human journal peer review right inside NDUVEX. */
export async function runManuscriptPeerReview(
  doc: JSONContent,
  html: string,
  lib: Paper[],
  style: Style,
  topic: string,
): Promise<PeerReviewReport> {
  const findings: PeerReviewFinding[] = [];
  const fullText = (doc.content ?? []).map((n) => nodeText(n)).join("\n");
  const secs = sectionsOf(doc);
  const secNames = [...secs.keys()].map((k) => k.toLowerCase());

  // 1. Title-page & Front-matter completeness
  const firstHeading = (doc.content ?? []).find((n) => n.type === "heading");
  const titleTxt = firstHeading ? nodeText(firstHeading).trim() : "";
  if (!titleTxt || /\[title\]/i.test(titleTxt)) {
    findings.push({ category: "structure", severity: "error", message: "Manuscript title is missing or still a placeholder.", autoFixable: false });
  } else if (titleTxt.split(/\s+/).length > 28) {
    findings.push({ category: "structure", severity: "warn", message: `Title is ${titleTxt.split(/\s+/).length} words; most medical journals recommend ≤25 words.`, autoFixable: false });
  }
  if (!/\bkeywords\s*:/i.test(fullText)) {
    findings.push({ category: "completeness", severity: "warn", message: "Missing Keywords line below Abstract (and Author/Affiliation block on Page 1).", autoFixable: false });
  }

  // 2. Abstract completeness & journal word-count check
  const absEntry = [...secs.entries()].find(([k]) => /^abstract\b/i.test(k));
  if (!absEntry || !absEntry[1].trim()) {
    findings.push({ category: "abstract", severity: "error", message: "Abstract section is missing or empty.", autoFixable: false });
  } else {
    const absWords = (absEntry[1].match(/\S+/g) ?? []).length;
    if (absWords > 350) {
      findings.push({ category: "abstract", severity: "warn", message: `Abstract is ${absWords} words (most journals cap abstracts at 250–350 words).`, autoFixable: false });
    } else if (absWords < 120) {
      findings.push({ category: "abstract", severity: "warn", message: `Abstract is short (${absWords} words); ensure Background, Methods, Results, and Conclusions are covered.`, autoFixable: false });
    }
  }

  // 3. IMRaD, Limitations & Declarations structure check
  const requiredSecs: [RegExp, string][] = [
    [/intro|background/i, "Introduction"],
    [/method/i, "Methods"],
    [/result/i, "Results"],
    [/discussion/i, "Discussion"],
    [/conclusion/i, "Conclusion"],
    [/declaration|ethics|funding/i, "Declarations (Ethics, Funding, Conflicts of Interest)"],
    [/reference|bibliography/i, "References"],
  ];
  for (const [re, lbl] of requiredSecs) {
    if (!secNames.some((s) => re.test(s))) {
      findings.push({ category: "structure", severity: "error", message: `Missing required manuscript section: ${lbl}.`, autoFixable: false });
    }
  }
  if (!/\blimitation/i.test(fullText)) {
    findings.push({ category: "structure", severity: "warn", message: "Discussion does not explicitly address study limitations (required by PRISMA/STROBE/CONSORT).", autoFixable: false });
  }

  // 4. Statistical & numerical reporting integrity
  if (/\bp\s*=\s*0\.000\b/i.test(fullText)) {
    findings.push({ category: "statistics", severity: "error", message: 'Invalid statistical notation "p = 0.000" detected — journals require "p < 0.001".', autoFixable: true });
  }
  const hasEffectRatio = /\b(?:OR|aOR|RR|aRR|HR|aHR)\s*=\s*\d+(?:\.\d+)?/i.test(fullText);
  if (hasEffectRatio && !/\b95%\s*CI\b/i.test(fullText)) {
    findings.push({ category: "statistics", severity: "warn", message: "Effect estimates (OR/RR/HR) reported without 95% confidence intervals (95% CI).", autoFixable: false });
  }

  // 5. Leaked AI-to-author draft notes & AI buzzwords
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
  const buzzMatches = [...new Set((fullText.match(AI_BUZZWORDS_RE) ?? []).map((w) => w.toLowerCase()))];
  if (buzzMatches.length >= 3) {
    findings.push({
      category: "ai_note",
      severity: "warn",
      message: `AI-style buzzwords detected (${buzzMatches.slice(0, 5).join(", ")}) — run "Polish ALL sections to human tone" for cleaner journal prose.`,
      autoFixable: false,
    });
  }

  // 6. UK vs US medical spelling consistency & stray markdown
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
  if (/\*\*[^*]+\*\*|^\s*#{1,4}\s+/m.test(fullText)) {
    findings.push({ category: "style", severity: "error", message: "Raw markdown symbols (** or #) found in manuscript text.", autoFixable: true });
  }

  // 7. Undefined acronyms check
  const undefAcronyms = findUndefinedAcronyms(fullText);
  if (undefAcronyms.length > 0) {
    findings.push({
      category: "acronyms",
      severity: "warn",
      message: `Acronyms used multiple times without parenthetical definition on first use: ${undefAcronyms.join(", ")}.`,
      autoFixable: false,
    });
  }

  // 8. Sentence-to-citation alignment audit (catches off-topic/misplaced citations)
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

  // 9. Reference list & unified style audit + leftover placeholders
  const refAudit = await auditReferences(doc, lib, style, false);
  for (const iss of refAudit.issues) {
    findings.push({
      category: "style",
      severity: iss.severity,
      message: iss.message,
      autoFixable: iss.code !== "missing_key" && iss.code !== "incomplete_meta",
    });
  }
  const citeTagCount = (fullText.match(/\[citation[^\]]*\]/gi) ?? []).length;
  if (citeTagCount > 0) {
    findings.push({ category: "citation", severity: "error", message: `${citeTagCount} unresolved [citation needed] tag${citeTagCount > 1 ? "s" : ""} remain in the manuscript.`, autoFixable: true });
  }
  const pendingHits = (fullText.match(/pending final pooled extraction|will be reported following full[- ]text synthesis|to be reported following full[- ]text synthesis/gi) ?? []).length;
  if (pendingHits > 0) {
    findings.push({
      category: "completeness",
      severity: "warn",
      message: `Manuscript contains ${pendingHits} "pending full-text synthesis / extraction" placeholder${pendingHits > 1 ? "s" : ""} — reads as a Protocol until real extracted numbers and plots from Screening & Meta-Analysis are inserted.`,
      autoFixable: false,
    });
  }

  // 10. Senior Journal Editor AI review (internal consistency, methods rigor, clinical soundness)
  if (PROXY) {
    try {
      const reply = (await ask({
        system:
          "You are a senior peer reviewer for a top medical journal (Lancet/BMJ/JAMA). Review this manuscript excerpt for: (1) internal numerical consistency between Abstract and Results, (2) methodological or bias blind spots, and (3) any misplaced citations or unsupported conclusions. Reply with 'PASS' if strong, OR 1–2 concise bullet points of the highest-impact reviewer comments.",
        user: `Topic: ${topic}\n\nManuscript excerpt:\n${fullText.slice(0, 6500)}`,
        prefs: loadPrefs(),
        signal: new AbortController().signal,
        onText: () => {},
      })).trim();
      if (reply && !/^pass\b/i.test(reply)) {
        const lines = reply.split(/\r?\n/).map((l) => l.replace(/^[-*•\d.)\s]+/, "").trim()).filter(Boolean).slice(0, 2);
        for (const l of lines) {
          findings.push({ category: "editor", severity: "warn", message: `Senior Reviewer: ${l}`, autoFixable: false });
        }
      }
    } catch {
      // Offline / proxy unavailable: deterministic 9-point review still complete.
    }
  }

  const errors = findings.filter((f) => f.severity === "error").length;
  const warns = findings.filter((f) => f.severity === "warn").length;
  const score = Math.max(0, Math.min(100, 100 - errors * 12 - warns * 4));
  const verdict = errors === 0 && warns <= 1 ? "Ready for submission" : errors <= 2 ? "Minor revisions needed" : "Major revisions needed";

  return { score, verdict, findings, leakedNoteCount, spellingTarget: sp.target, spellingMismatchCount, badCitationKeys, refAudit };
}

/** One-click auto-fixer for all auto-fixable peer-review issues (leaked AI notes, UK/US spelling, p = 0.000, stray markdown, bad citations). */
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

  // 2. Fix invalid statistical notation (p = 0.000 -> p < 0.001) and raw markdown bold (**text**)
  out = out.replace(/(?![^<]*>)\bp\s*=\s*0\.000\b/gi, "p &lt; 0.001");
  out = out.replace(/(?![^<]*>)\*\*([^*\n]{1,120})\*\*/g, "<strong>$1</strong>");

  // 3. Unify UK/US medical spelling outside HTML tags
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

  // 4. Remove off-topic / unsupported citations and any remaining [citation...] placeholders
  const cleaned = await auditAndCleanCitations(out, lib, { topic });
  const citationsRemoved = cleaned.removed.length;
  out = stripUnresolvedCitationTags(citationsRemoved > 0 ? cleaned.html : out).html;

  return { html: out, notesRemoved, spellingFixed, citationsRemoved };
}
