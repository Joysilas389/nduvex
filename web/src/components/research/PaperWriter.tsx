import { AnimatePresence, motion } from "motion/react";
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Editor } from "@tiptap/react";
import { AiAssist, BASE_RULES, addLog, readLog } from "../../ai/AiAssist";
import { AiError, MODELS, PROXY, ask, loadPrefs, savePrefs, type Model, type Prefs } from "../../ai/client";
import { personalHints } from "../../ai/privacy";
import { FAMILIES, TEMPLATES } from "./manuscriptTemplates";
import { useProject } from "../../project/store";
import { STYLES, forAi, isNonResearchJunk, keysIn, loadFolders, loadLibrary, type Paper, type Style } from "./library";
import { runOriginalityReport, runLiveOriginalityScan, aiStatement, type OriginalityReport, type LiveOriginalityHit } from "./originality";
import { runDynamicGrammarCheck, applySingleReplacement, addIgnoredTerm, type GrammarLang, type GrammarReport } from "./grammar";
import { MarkdownLite } from "./MarkdownLite";
import { paraphraseWithAi, fixGrammarWithAi, findVerifiedCitations, fillKnownBlanksHtml, extractPendingBlanks, fillAllHighlightedWithAi, countHighlightedPlaceholders, auditAndCleanCitations, countCitedKeys, selfCorrectHtml, stripUnresolvedCitationTags, type CitationFillResult, type CitationAuditItem } from "./agentFixes";
import {
  blankDraft, cleanWriter, loadWriter, nodeText, outlineDoc, parseOutline, partId, resolveDoc, saveWriter, refOf, sectionsOf, templateOutline, titleOf, textToHtml, toDocx, toMarkdown, wordCount,
  type Part, type WriterDraft,
} from "./writer";
import { auditReferences, formatSingleRefHtml, linkifyDoisHtml, unifyInTextCitationsToKeys, type RefAuditReport } from "./refAudit";
import { autoFixPeerReviewHtml, runManuscriptPeerReview, type PeerReviewReport } from "./peerReview";
import { runAutonomousSynthesis } from "./autoSynthesis";

// The paper writer: a word processor for the whole paper. Plan the study, get an outline (from
// the reporting guideline or suggested by NDUVEX AI), then either write section by section, with
// AI help on each, or let AI draft every section from the abstract to the conclusion in turn.
// Citations come only from the researcher's library; the reference list is built from them.

const DocEditor = lazy(() => import("./DocEditor"));
const editorTools = () => import("./DocEditor");

const LIT = /intro|background|literature|review|rationale|method|protocol|search|synthesis|criteria|discussion|conclusion|abstract|comparison|context|gap/i;
const isRefs = (t: string) => /^(?:\d+\.?\s+)?(references|bibliography|reference list):?$/i.test(t.trim());

function download(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
const fileName = (t: string) => (t.replace(/\[[^\]]*\]/g, "").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 60) || "paper").toLowerCase();

/** Sections an AI writes: leaf sections of the outline, the abstract last, never References. */
function writable(outline: Part[]): Part[] {
  const leaves = outline.filter((p, i) => !isRefs(p.title) && !(p.level === 1 && outline[i + 1]?.level === 2));
  const abs = leaves.filter((p) => /abstract|summary/i.test(p.title));
  return [...leaves.filter((p) => !abs.includes(p)), ...abs];
}

const STUDY_TO_TPL: Record<string, string> = {
  cross_sectional: "strobe-cs",
  cohort: "strobe-co",
  case_control: "strobe-cc",
  prediction: "tripod",
  diagnostic: "stard",
  rct: "consort",
  systematic_review: "prisma",
  scoping_review: "scr",
  qualitative: "srqr",
  mixed_methods: "strobe-cs",
  case_report: "care",
  lab_experimental: "strobe-cs",
  audit: "strobe-cs",
};

function planFromProject(p: ReturnType<typeof useProject>["active"]): Partial<WriterDraft["plan"]> | null {
  if (!p) return null;
  const m = p.meta;
  const title = (m.title || p.name || "").trim();
  const tpl = STUDY_TO_TPL[p.studyType] ?? "strobe-cs";
  const picoLines = [
    m.population && `Population: ${m.population}`,
    m.exposure && `Exposure / predictors: ${m.exposure}`,
    m.comparator && `Comparator: ${m.comparator}`,
    m.outcome && `Outcome: ${m.outcome}`,
    m.timeframe && `Timeframe: ${m.timeframe}`,
  ].filter(Boolean);
  const question = [m.researchQuestion?.trim(), m.objectives?.trim()].filter(Boolean).join("\n") || picoLines.join("\n");
  const methods = m.methodsNotes?.trim() || (picoLines.length ? `Planned study framing:\n${picoLines.join("\n")}` : "");
  const results = m.resultsNotes?.trim() || "";
  return {
    ...(title ? { title } : {}),
    tpl,
    ...(question ? { question } : {}),
    ...(methods ? { methods } : {}),
    ...(results ? { results } : {}),
  };
}

export function PaperWriter() {
  const { active, assets, pendingInsert, consumePendingInsert, logAgent } = useProject();
  const [d, setD] = useState<WriterDraft>(() => loadWriter(active?.id));
  const [ed, setEd] = useState<Editor | null>(null);
  const [flash, setFlash] = useState("");
  const [cur, setCur] = useState<string>("");
  const [citing, setCiting] = useState(false);
  const [refAudit, setRefAudit] = useState<RefAuditReport | null>(null);
  const [auditingRefs, setAuditingRefs] = useState(false);
  const [polishAllBusy, setPolishAllBusy] = useState("");
  const polishAllAbort = useRef<AbortController | null>(null);
  const [peerReport, setPeerReport] = useState<PeerReviewReport | null>(null);
  const [peerBusy, setPeerBusy] = useState(false);
  const [peerFixStep, setPeerFixStep] = useState("");
  const [peerFixLog, setPeerFixLog] = useState<{ before: number; after: number; items: string[] } | null>(null);
  const [synthBusy, setSynthBusy] = useState("");
  const [find, setFind] = useState("");
  const [all, setAll] = useState(false);
  const [printing, setPrinting] = useState("");
  const [origOpen, setOrigOpen] = useState(false);
  const [origReport, setOrigReport] = useState<OriginalityReport | null>(null);
  const [liveOrigBusy, setLiveOrigBusy] = useState(false);
  const [liveOrigProgress, setLiveOrigProgress] = useState("");
  const [liveOrigHits, setLiveOrigHits] = useState<LiveOriginalityHit[] | null>(null);
  const [liveOrigMeta, setLiveOrigMeta] = useState<{ checkedSentences: number; papersCompared: number } | null>(null);
  const [liveOrigCritique, setLiveOrigCritique] = useState("");
  const [liveOrigErr, setLiveOrigErr] = useState("");
  const [gramOpen, setGramOpen] = useState(false);
  const [gramBusy, setGramBusy] = useState(false);
  const [gramProgress, setGramProgress] = useState("");
  const [gramLang, setGramLang] = useState<GrammarLang>("en-US");
  const [gramErr, setGramErr] = useState("");
  const [gramReport, setGramReport] = useState<GrammarReport | null>(null);
  const [fixingKey, setFixingKey] = useState("");
  const [fixAllBusy, setFixAllBusy] = useState("");
  const [fixAllProgress, setFixAllProgress] = useState("");
  const [citeFillBusy, setCiteFillBusy] = useState(false);
  const [citeFillProgress, setCiteFillProgress] = useState("");
  const [citeFills, setCiteFills] = useState<CitationFillResult[] | null>(null);
  const [citeAuditBusy, setCiteAuditBusy] = useState(false);
  const [citeAuditProgress, setCiteAuditProgress] = useState("");
  const [citeAuditRemoved, setCiteAuditRemoved] = useState<CitationAuditItem[] | null>(null);
  const [blanksOpen, setBlanksOpen] = useState(false);
  const [blankDrafts, setBlankDrafts] = useState<Record<string, string>>({});
  const [lib, setLib] = useState<Paper[]>(loadLibrary);
  const folders = useMemo(loadFolders, []);
  const t = TEMPLATES.find((x) => x.key === d.plan.tpl) ?? TEMPLATES[0];
  useEffect(() => { const id = setTimeout(() => { if (!saveWriter(d, active?.id)) note("Storage is full: save the draft to a file"); }, 400); return () => clearTimeout(id); }, [d, active?.id]);
  const note = (m: string) => { setFlash(m); setTimeout(() => setFlash(""), 2600); };

  // Per-project isolated draft loading & automatic sync from active project + Analyse Studio assets.
  const syncedProjId = useRef<string | null>(null);
  useEffect(() => {
    if (!active) return;
    const switched = syncedProjId.current !== null && syncedProjId.current !== active.id;
    syncedProjId.current = active.id;
    const patch = planFromProject(active);
    const statText = assets
      .filter((a) => (a.kind === "stat_snippet" || a.kind === "note") && a.text?.trim())
      .map((a) => a.text!.trim())
      .join("\n\n");

    const applyProjectDefaults = (base: WriterDraft): WriterDraft => {
      const nextPlan = { ...base.plan };
      let changed = false;
      if (patch) {
        if (!nextPlan.title.trim() && patch.title) { nextPlan.title = patch.title; changed = true; }
        if (!nextPlan.question.trim() && patch.question) { nextPlan.question = patch.question; changed = true; }
        if (!nextPlan.methods.trim() && patch.methods) { nextPlan.methods = patch.methods; changed = true; }
        if (!nextPlan.results.trim() && (patch.results || statText)) { nextPlan.results = patch.results || statText; changed = true; }
        if (!base.outline.length && patch.tpl && nextPlan.tpl !== patch.tpl) { nextPlan.tpl = patch.tpl; changed = true; }
      } else if (!nextPlan.results.trim() && statText) {
        nextPlan.results = statText;
        changed = true;
      }
      return changed ? { ...base, plan: nextPlan } : base;
    };

    if (switched) {
      const fresh = applyProjectDefaults(loadWriter(active.id));
      setD(fresh);
      setEd(null);
      setPeerReport(null);
      setPeerFixLog(null);
      setRefAudit(null);
    } else {
      setD((x) => applyProjectDefaults(x));
    }
  }, [active, assets]);

  // In-app Research Agent: fulfill pending figure/table/snippet inserts into the live editor.
  useEffect(() => {
    if (!pendingInsert) return;
    if (d.step !== "write") {
      setD((x) => ({ ...x, step: "write", doc: x.doc ?? outlineDoc(x.plan.title, x.outline) }));
      return;
    }
    if (!ed) return;
    const asset = assets.find((a) => a.id === pendingInsert.assetId);
    if (!asset) { consumePendingInsert(); return; }
    (async () => {
      const { fillSection, findSection, scrollToSection } = await editorTools();
      if (asset.kind === "figure" && asset.imageDataUrl) {
        let figCount = 0;
        ed.state.doc.descendants((n) => { if (n.type.name === "figure") figCount++; });
        const num = figCount + 1;
        const rawCap = (pendingInsert.caption || asset.caption || asset.title).trim();
        const caption = /^figure\s+\d+/i.test(rawCap) ? rawCap : `Figure ${num}. ${rawCap}`;
        const sec = findSection(ed, pendingInsert.section);
        const pos = sec ? sec.to : ed.state.doc.content.size;
        ed.chain().focus().insertContentAt(pos, {
          type: "figure",
          attrs: { src: asset.imageDataUrl, caption, widthMm: asset.widthMm ?? 145 },
        }).run();
        if (sec) scrollToSection(ed, pendingInsert.section);
        note(`Inserted Figure ${num} into ${pendingInsert.section}`);
        logAgent("research", `Inserted Figure ${num}`, `Placed “${asset.title}” in ${pendingInsert.section}`, "done", "research");
      } else if (asset.text) {
        fillSection(ed, pendingInsert.section, textToHtml(asset.text), "append");
        scrollToSection(ed, pendingInsert.section);
        note(`Inserted into ${pendingInsert.section}`);
        logAgent("research", "Inserted text snippet", `Added “${asset.title}” to ${pendingInsert.section}`, "done", "research");
      }
      consumePendingInsert();
    })();
  }, [pendingInsert, ed, d.step, assets, consumePendingInsert, logAgent]);

  const plan = (k: keyof WriterDraft["plan"], v: string) => setD((x) => ({ ...x, plan: { ...x.plan, [k]: v } }));
  const setOutline = (o: Part[]) => setD((x) => ({ ...x, outline: o }));

  // The papers that go with AI requests: filtered to peer-reviewed sources, ranked by topic relevance & read status, 25 at most.
  const papers = useMemo(() => {
    const src = d.plan.sources;
    if (src === "none") return [];
    const set = (src.startsWith("f:") ? lib.filter((p) => p.folders?.includes(src.slice(2))) : lib)
      .filter((p) => !isNonResearchJunk(p));
    const topicTokens = [...new Set(
      `${d.plan.title} ${d.plan.question}`.toLowerCase().replace(/[^a-z0-9\s-]/g, " ").split(/\s+/).filter((w) => w.length >= 4),
    )];
    const topicScore = (p: Paper) => {
      if (!topicTokens.length) return 0;
      const words = new Set(`${p.title} ${p.abstract ?? ""}`.toLowerCase().replace(/[^a-z0-9\s-]/g, " ").split(/\s+/));
      return topicTokens.filter((t) => words.has(t)).length;
    };
    const statusRank = (p: Paper) => (p.status === "read" ? 0 : p.status === "reading" ? 1 : 2);
    return [...set]
      .sort((a, b) => topicScore(b) - topicScore(a) || statusRank(a) - statusRank(b))
      .slice(0, 25);
  }, [lib, d.plan.sources, d.plan.title, d.plan.question]);
  const sentKeys = new Set(papers.map((p) => p.key));
  const context = () => {
    const today = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
    let screeningNote = "";
    try {
      const saved = JSON.parse(localStorage.getItem("nduvex-screening-v1") ?? "{}") as Record<string, { final?: string }>;
      const rows = Object.values(saved);
      if (rows.length) {
        const inc = rows.filter((r) => r.final === "include").length;
        const exc = rows.filter((r) => r.final === "exclude").length;
        const maybe = rows.filter((r) => r.final === "maybe").length;
        screeningNote = `Screening tracker (from Screening tab): ${rows.length} records logged (${inc} included, ${exc} excluded, ${maybe} maybe).`;
      }
    } catch { /* ignore */ }
    const knownFacts = [
      `Electronic databases searched in NDUVEX: 6 bibliographic databases (Europe PMC, PubMed, OpenAlex, Crossref, Semantic Scholar, and DOAJ) plus ClinicalTrials.gov for trial registries (7 total).`,
      `Date of most recent check: ${today}.`,
      `Papers currently saved in Source Library: ${lib.length}.`,
      screeningNote,
      `Use these exact known facts instead of [blank]; keep [blank] only for study-specific details not listed here (do NOT invent patient counts, effect sizes, or registration numbers).`,
    ].filter(Boolean).join("\n");
    return [
      `Paper title: ${d.plan.title.trim() || "[not yet given]"}`,
      `Paper type: ${t.name}, reported to ${t.guideline}`,
      `Known workspace facts (verified from this project):\n${knownFacts}`,
      d.plan.question.trim() && `Research question and aims:\n${d.plan.question.trim()}`,
      d.plan.methods.trim() && `What was done (methods notes):\n${d.plan.methods.trim()}`,
      d.plan.results.trim() && `Results (the only numbers to use):\n${d.plan.results.trim()}`,
    ].filter(Boolean).join("\n\n");
  };
  const outlineText = (o: Part[]) => o.map((p) => `${p.level === 2 ? "   - " : ""}${p.title}${p.points.trim() ? `: ${p.points.trim().replace(/\n/g, "; ")}` : ""}`).join("\n");
  const papersText = () => (papers.length ? `Papers from the researcher's library (cite only these, by their [@key]):\n\n${papers.map((p) => forAi(p, 900)).join("\n\n")}` : "No papers were given: write [citation needed] wherever a claim needs a source.");
  const citeCheck = (text: string) => {
    const bad = [...new Set(keysIn(text).filter((k) => !sentKeys.has(k)))];
    return bad.length ? [`Cites ${bad.map((k) => `@${k}`).join(", ")}, which is not among the papers sent. Delete those citations before you use this.`] : [];
  };

  const startWriting = (o: Part[] = d.outline) => {
    setD((x) => ({ ...x, outline: o, step: "write", doc: x.doc ?? outlineDoc(x.plan.title, o) }));
    setCur(writable(o)[0] ? refOf(o, writable(o)[0]) : "");
  };
  const rebuild = () => { if (confirm("Start the document again from the outline? The text written so far will be replaced.")) { setD((x) => ({ ...x, doc: outlineDoc(d.plan.title, x.outline) })); ed?.commands.setContent(outlineDoc(d.plan.title, d.outline)); } };

  // ----- Export -----
  const resolved = () => resolveDoc(ed?.getJSON() ?? d.doc ?? outlineDoc(d.plan.title, d.outline), loadLibrary(), d.style);
  const warnMissing = (m: string[]) => { if (m.length) note(`Not in your library, left as typed: ${m.map((k) => `@${k}`).join(", ")}`); };
  const exportDocx = (lines: boolean) => { const r = resolved(); download(toDocx(r.doc, lines), `${fileName(d.plan.title)}.docx`); warnMissing(r.missing); if (!r.missing.length) note(`Word file saved${r.count ? ` with ${r.count} references` : ""}`); };
  const exportMd = () => { const r = resolved(); download(new Blob([toMarkdown(r.doc)], { type: "text/markdown" }), `${fileName(d.plan.title)}.md`); warnMissing(r.missing); };
  const print = async () => {
    const r = resolved();
    const { toHtml } = await editorTools();
    setPrinting(toHtml(r.doc).replace(/<\/?mark[^>]*>/gi, ""));
    const cleanup = () => {
      setPrinting("");
      window.removeEventListener("afterprint", cleanup);
    };
    window.addEventListener("afterprint", cleanup);
    requestAnimationFrame(() => setTimeout(() => { window.print(); }, 150));
  };
  const refreshRefs = async (overrideStyle?: Style) => {
    if (!ed) return;
    const useStyle = overrideStyle ?? d.style;
    const lib2 = loadLibrary();
    setLib(lib2);
    const unified = unifyInTextCitationsToKeys(ed.getJSON(), lib2);
    if (unified.converted > 0) {
      ed.commands.setContent(unified.doc, { emitUpdate: true });
    }
    const r = resolveDoc(unified.doc, lib2, useStyle);
    if (!r.count) {
      if (!overrideStyle) note("Nothing to list yet: cite papers from your library with Cite");
      return;
    }
    // Write the arranged, deduplicated list into the References section in the exact same style as in-text citations.
    const { fillSection } = await editorTools();
    const body = r.doc.content ?? [];
    const at = body.findIndex((n) => n.type === "heading" && isRefs(nodeText(n)));
    const list = body.slice(at + 1, at + 1 + r.count).map((n) => `<p>${linkifyDoisHtml(nodeText(n))}</p>`).join("");
    fillSection(ed, "References", list, "replace");
    setRefAudit(null);
    warnMissing(r.missing);
    const sName = STYLES.find((s) => s.key === useStyle)!.name;
    if (!r.missing.length) note(`In-text & References unified in ${sName} (${r.count} paper${r.count > 1 ? "s" : ""}${unified.converted ? `, ${unified.converted} in-text converted` : ""})`);
  };
  const changeStyle = (next: Style) => {
    setD((x) => ({ ...x, style: next }));
    if (ed) void refreshRefs(next);
  };
  const exportJson = () => download(new Blob([JSON.stringify({ ...d, doc: ed?.getJSON() ?? d.doc }, null, 1)], { type: "application/json" }), "paper.nduvex-writer.json");
  const importJson = (f?: File) => f?.text().then((x) => { try { const nd = cleanWriter(JSON.parse(x)); setD(nd); if (nd.doc) ed?.commands.setContent(nd.doc); note("Draft opened"); } catch { note("That is not a writer draft file"); } });
  const cite = (key: string) => {
    if (!ed) return;
    const { from } = ed.state.selection;
    const before = ed.state.doc.textBetween(Math.max(0, from - 200), from, "\n");
    const m = /\[@[^\]\n]*\]$/.exec(before);
    if (m) ed.chain().focus().deleteRange({ from: from - 1, to: from }).insertContent(`; @${key}]`).run();
    else ed.chain().focus().insertContent(`${/\S$/.test(before) ? " " : ""}[@${key}]`).run();
    setCiting(false);
    // Automatically insert, format, and arrange the References section right after citing!
    void refreshRefs();
  };
  const insertRefOnly = async (paper: Paper) => {
    if (!ed) return;
    const { fillSection } = await editorTools();
    const curCount = resolveDoc(ed.getJSON(), loadLibrary(), d.style).count;
    fillSection(ed, "References", formatSingleRefHtml(paper, d.style, curCount + 1), "append");
    setCiting(false);
    note(`Inserted formatted reference for @${paper.key} into References`);
  };
  const runRefAudit = async () => {
    if (!ed) return;
    setAuditingRefs(true);
    try {
      const lib2 = loadLibrary();
      setLib(lib2);
      const report = await auditReferences(ed.getJSON(), lib2, d.style, true);
      setRefAudit(report);
      note(report.ok ? `References verified (${report.citedCount} cited, ${report.styleName})` : `Reference audit found ${report.issues.length} issue${report.issues.length > 1 ? "s" : ""}`);
    } finally {
      setAuditingRefs(false);
    }
  };
  const runPeerReview = async () => {
    if (!ed || peerBusy) return;
    setPeerBusy(true);
    try {
      const lib2 = loadLibrary();
      setLib(lib2);
      const report = await runManuscriptPeerReview(ed.getJSON(), ed.getHTML(), lib2, d.style, d.plan.title || d.plan.question, {
        designKey: d.plan.tpl,
        designName: t.name,
        guideline: t.guideline,
      });
      setPeerReport(report);
      note(`Peer review complete (${t.guideline}): ${report.score}/100 — ${report.verdict}`);
    } finally {
      setPeerBusy(false);
    }
  };
  const fixPeerReview = async () => {
    if (!ed || !peerReport || peerBusy) return;
    const scoreBefore = peerReport.score;
    const applied: string[] = [];
    setPeerBusy(true);
    setPeerFixLog(null);
    setPeerFixStep("1/4 Checking Figure 1, Table 1 & real counts…");
    try {
      const lib2 = loadLibrary();
      const topic = d.plan.title || d.plan.question || active?.meta.title || "";
      const hasPending = peerReport.findings.some((f) => /pending|protocol|no findings|figure 1|table 1|table 2|flow-diagram|per-database|absent|reference pool is sparse/i.test(f.message));
      let hasFigure = false;
      let hasTable = false;
      ed.state.doc.descendants((n) => {
        if (n.type.name === "figure") hasFigure = true;
        if (n.type.name === "table") hasTable = true;
      });

      // 1. Autonomously compute real counts, auto-expand focused synonym queries if sparse (<8 primary studies), and embed Figure 1 + Table 1 + Table 2.
      let syn = null;
      if ((hasPending || !hasFigure || !hasTable) && (lib2.length > 0 || assets.length > 0)) {
        syn = await runAutoSynthesis({ silent: true });
        if (syn) {
          if (syn.autoFetchedCount > 0) {
            setLib(loadLibrary());
            applied.push(`Auto-fetched +${syn.autoFetchedCount} focused primary papers across ${syn.autoQueriesUsed.length} synonym queries`);
          }
          applied.push(`Synthesized ${syn.designLabel}: embedded Figure 1 + Table 1 & Table 2 (${syn.included.length} verified primary studies) directly into Results`);
        }
      }

      // 2. If AI proxy is active and Abstract / Methods / Conclusions / Editor Panel issues were flagged, fix ONLY the specific affected sections (NEVER overwrite Results / Study selection where Figure 1 & Tables live!).
      const panelFeedback = peerReport.findings
        .filter((f) => f.category === "editor" || f.category === "abstract" || f.category === "completeness")
        .map((f) => `- ${f.message}`)
        .join("\n");
      if (PROXY && panelFeedback) {
        setPeerFixStep("2/4 Revising flagged sections directly in paper…");
        const { fillSection, findSection } = await editorTools();
        const prefs = loadPrefs();
        const verifiedFacts = [
          syn ? `Verified ${syn.designLabel} Results:\n${syn.resultsNotesText}` : d.plan.results.trim(),
          syn ? `Verified ${syn.designLabel} Methods Framework:\n${syn.methodsComplianceNote}` : d.plan.methods.trim(),
          syn?.keywordsLine ? `Keywords: ${syn.keywordsLine}` : "",
        ].filter(Boolean).join("\n\n");

        const liveSecs = sectionsOf(ed.getJSON());
        const isProtectedResults = (title: string) => /study selection|characteristic|results/i.test(title);
        const reviseSections = async (secPattern: RegExp, extraRule: string, allMatches = false) => {
          const candidates = leaves.filter((p) => secPattern.test(p.title) && !isProtectedResults(p.title));
          const matches = allMatches ? candidates.slice(0, 3) : candidates.slice(0, 1);
          for (const matchPart of matches) {
            const rKey = ref(matchPart);
            const curTxt = (liveSecs.get(rKey) ?? "").trim();
            if (!curTxt && !findSection(ed, rKey)) continue;
            setPeerFixStep(`2/4 Updating "${matchPart.title}" in editor…`);
            const revised = (await ask({
              system: [
                `You are an autonomous academic co-author revising ONLY the "${matchPart.title}" section to resolve the reviewer critiques that apply to THIS section.`,
                extraRule,
                `CRITICAL: Zero fabrication. Keep this section concise and non-repetitive (do NOT repeat content from other subsections). Write in past tense for completed procedures. Verify every x/N percentage arithmetically. Do NOT mention DerSimonian–Laird, REML, Freeman–Tukey, or pooled meta-analysis when narrative synthesis was performed. Consistent ${peerReport.spellingTarget} English spelling. Return ONLY the clean revised prose without heading or markdown (* or #).`,
              ].join(" "),
              user: `Topic: ${topic}\n\nReviewer issues to resolve:\n${panelFeedback}\n\nVerified workspace facts (real data only):\n${verifiedFacts}\n\nCurrent ${matchPart.title}:\n${curTxt}`,
              prefs,
              signal: new AbortController().signal,
              onText: () => {},
            })).trim();
            if (revised) {
              fillSection(ed, rKey, textToHtml(revised, (matchPart.level ?? 1) + 2 > 4 ? 4 : (matchPart.level ?? 1) + 2), "replace", (matchPart.level ?? 1) + 1);
              applied.push(`Rewrote "${matchPart.title}" in the paper editor`);
            }
          }
        };

        const isSystematic = /prisma|systematic/i.test(`${t.key} ${t.guideline} ${t.name}`);
        const designPhrase = isSystematic ? "systematic review and narrative synthesis" : `${t.name.toLowerCase()} reported according to ${t.guideline}`;

        // Auto-align Title (h1 + plan.title) only for systematic reviews when Editor Panel flags "meta-analysis" title without meta-analysis.
        const needsTitleAlign = isSystematic && peerReport.findings.some((f) => /title.*meta[- ]?analysis|no meta[- ]?analysis|meta[- ]?analysis was never performed|retitle|systematic review\s*(?:&|and)\s*meta/i.test(f.message));
        if (needsTitleAlign) {
          const curHtml = ed.getHTML();
          const fixedTitleHtml = curHtml.replace(
            /(<h1[^>]*>[\s\S]*?)\s*(?:and|&amp;|&)\s*meta[- ]?analysis\b([\s\S]*?<\/h1>)/i,
            "$1 and Narrative Synthesis$2",
          );
          if (fixedTitleHtml !== curHtml) {
            ed.commands.setContent(fixedTitleHtml);
            setD((x) => ({
              ...x,
              plan: { ...x.plan, title: x.plan.title.replace(/\s*(?:and|&)\s*meta[- ]?analysis\b/i, " and Narrative Synthesis") },
            }));
            applied.push(`Aligned manuscript Title to "Systematic Review and Narrative Synthesis"`);
          }
        }

        const kwClean =
          syn?.keywordsLine ||
          active?.meta.keywords?.trim() ||
          [...new Set(topic.toLowerCase().replace(/[^a-z0-9\s-]/g, " ").split(/\s+/).filter((w) => w.length > 4 && !/^(systematic|review|analysis|narrative|synthesis|study|patients|women)$/.test(w)))]
            .slice(0, 6)
            .join("; ") ||
          `${t.name.toLowerCase()}; ${t.guideline.toLowerCase()}; clinical research`;

        const needsAbstract = peerReport.findings.some((f) => f.category === "abstract" || /abstract|keywords|title.*meta|retitle/i.test(f.message));
        const needsMethods = peerReport.findings.some((f) => /methods|synthesis|meta-analysis|pooling|probast|rob|model|date|sources|duplicate|search|selection|collection|tense|threshold|repetitive/i.test(f.message));
        const needsConclusions = peerReport.findings.some((f) => /conclusion|inconsistent|unsupported|pending|contradict|grade|certainty|registration|research-gap/i.test(f.message));
        const needsIntro = peerReport.findings.some((f) => /misplaced citation|single reference|introduction|internal consistency|redefines|scoping|arithmetic|6\.2%|36\.4%|ethnic|prevalence/i.test(f.message));

        if (needsIntro) {
          await reviseSections(/intro|background/i, `Align design framing strictly to "${designPhrase}". Fix ALL arithmetic errors (or omit uncertain figures rather than miscalculating), avoid unsupported overclaims, and ensure every [@key] matches its real abstract.`);
        }
        if (needsMethods) {
          const methodsRule = isSystematic
            ? `Keep THIS subsection concise (120–180 words) and distinct from other Methods subsections (zero repetition). State clearly in past tense that narrative synthesis was performed (no meta-analysis, no DerSimonian–Laird/REML), use NOS/ROBINS-I/PROBAST only (no RoB 2 if no RCTs), and note that federated API retrieval deduplicates records by DOI/title before screening (PRISMA item 16a).`
            : `Keep THIS subsection concise (120–180 words) and distinct from other Methods subsections (zero repetition). Report actual completed procedures in past tense strictly following ${t.guideline} using only the verified workspace facts (do NOT call this study a systematic review or meta-analysis).`;
          await reviseSections(
            isSystematic ? /information sources|search|bias|synthesis method/i : /methods|design|participants|test|analysis|statistical/i,
            methodsRule,
            true,
          );
        }
        if (needsConclusions) {
          const concRule = isSystematic
            ? `Write a concise, cautious narrative-synthesis and research-gap conclusion reflecting Table 1 and Table 2 (Very Low GRADE certainty, non-registration, and limited federated database yield) without overclaiming.`
            : `Write a concise, evidence-grounded conclusion strictly aligned with the verified ${t.name.toLowerCase()} (${t.guideline}) results in Table 1 and Figure 1, noting study limitations transparently without overclaiming.`;
          await reviseSections(/conclusion/i, concRule);
        }
        if (needsAbstract) {
          const absRule = isSystematic
            ? `Condense strictly to 210–255 words (NEVER exceed 280 words). Frame strictly as a "systematic review and narrative synthesis" (NEVER mention meta-analysis, DerSimonian–Laird, REML, or Freeman–Tukey). Report exact verified counts matching Figure 1, Table 1, and Table 2 (GRADE certainty), and end with: "Keywords: ${kwClean}".`
            : `Condense strictly to 210–255 words (NEVER exceed 280 words). Frame strictly as a ${designPhrase} (NEVER call it a systematic review or meta-analysis). Report exact verified counts and statistics matching Figure 1 and Table 1, and end with: "Keywords: ${kwClean}".`;
          await reviseSections(/abstract|summary/i, absRule);
        }
      }

      // 3. Deterministic cleanup: strip ALL flagged badCitationKeys, expand undefined acronyms, ensure Keywords, fix p=0.000, remove leaked notes, clean pending phrases, unify body spelling.
      setPeerFixStep("3/4 Cleaning citations, acronyms, spelling & placeholders…");
      const kwFallback =
        syn?.keywordsLine ||
        active?.meta.keywords?.trim() ||
        [...new Set(topic.toLowerCase().replace(/[^a-z0-9\s-]/g, " ").split(/\s+/).filter((w) => w.length > 4 && !/^(systematic|review|analysis|narrative|synthesis|study|patients|women)$/.test(w)))]
          .slice(0, 6)
          .join("; ");
      const fixed = await autoFixPeerReviewHtml(ed.getHTML(), lib2, topic, peerReport.spellingTarget, {
        badCitationKeys: peerReport.badCitationKeys,
        keywordsLine: kwFallback,
      });
      ed.commands.setContent(fixed.html);
      setD((x) => ({ ...x, doc: ed.getJSON() }));
      await refreshRefs();
      if (fixed.placeholdersFixed) applied.push(`Replaced ${fixed.placeholdersFixed} "pending synthesis" placeholder${fixed.placeholdersFixed === 1 ? "" : "s"}`);
      if (fixed.citationsRemoved) applied.push(`Removed ${fixed.citationsRemoved} off-topic/broken citation${fixed.citationsRemoved === 1 ? "" : "s"} & updated References`);
      if (fixed.acronymsFixed) applied.push(`Expanded ${fixed.acronymsFixed} undefined acronym${fixed.acronymsFixed === 1 ? "" : "s"} on first use`);
      if (fixed.spellingFixed) applied.push(`Standardized ${fixed.spellingFixed} UK/US spelling instance${fixed.spellingFixed === 1 ? "" : "s"}`);
      if (fixed.notesRemoved) applied.push(`Removed ${fixed.notesRemoved} leaked AI draft note${fixed.notesRemoved === 1 ? "" : "s"}`);

      // 4. Re-score after full autonomous remediation (verifying resolution of prior critiques so panel converges instead of looping); sweep any residual deterministic spelling/citation flags.
      setPeerFixStep("4/4 Re-scoring updated manuscript…");
      const resolvedCritiques = peerReport.findings.map((f) => f.message);
      let updated = await runManuscriptPeerReview(ed.getJSON(), ed.getHTML(), lib2, d.style, topic, {
        designKey: d.plan.tpl,
        designName: t.name,
        guideline: t.guideline,
        resolvedCritiques,
      });
      if (updated.badCitationKeys.length > 0 || updated.spellingMismatchCount > 0) {
        setPeerFixStep("4/4 Running final verification sweep…");
        const sweep = await autoFixPeerReviewHtml(ed.getHTML(), lib2, topic, updated.spellingTarget, {
          badCitationKeys: updated.badCitationKeys,
          keywordsLine: kwFallback,
        });
        ed.commands.setContent(sweep.html);
        setD((x) => ({ ...x, doc: ed.getJSON() }));
        await refreshRefs();
        if (sweep.citationsRemoved) applied.push(`Final sweep removed ${sweep.citationsRemoved} remaining off-topic citation${sweep.citationsRemoved === 1 ? "" : "s"}`);
        if (sweep.spellingFixed) applied.push(`Final sweep unified ${sweep.spellingFixed} remaining spelling instance${sweep.spellingFixed === 1 ? "" : "s"}`);
        updated = await runManuscriptPeerReview(ed.getJSON(), ed.getHTML(), lib2, d.style, topic, {
          designKey: d.plan.tpl,
          designName: t.name,
          guideline: t.guideline,
          resolvedCritiques,
        });
      }
      setPeerReport(updated);
      setPeerFixLog({
        before: scoreBefore,
        after: updated.score,
        items: applied.length ? applied : ["Synced References & verified document formatting directly in the paper editor"],
      });
      note(`Auto-fix applied to paper: ${scoreBefore}/100 → ${updated.score}/100`);
      logAgent("research", "Complete peer-review auto-fix", `Score ${scoreBefore} → ${updated.score}/100 (${applied.length} edits applied)`, "done", "research");
    } finally {
      setPeerBusy(false);
      setPeerFixStep("");
    }
  };
  const runAutoSynthesis = async (opts: { silent?: boolean } = {}) => {
    if (!ed || synthBusy) return null;
    const lib2 = loadLibrary();
    setLib(lib2);
    if (!lib2.length && !assets.length) {
      if (!opts.silent) note("Add papers in Sources or run an analysis in Analyse first so NDUVEX can synthesize real results.");
      return null;
    }
    setSynthBusy("Synthesizing study evidence & diagrams…");
    try {
      const syn = await runAutonomousSynthesis(lib2, d.plan.title || d.plan.question, {
        designKey: t.key,
        designName: t.name,
        guideline: t.guideline,
        assets,
        meta: active?.meta,
        onProgress: (m) => setSynthBusy(m),
      });
      // Save real extracted counts, workspace tables & Methods compliance framework into Plan so AI drafting uses real facts across all study types.
      setD((x) => ({
        ...x,
        plan: {
          ...x.plan,
          results: syn.resultsNotesText,
          methods: x.plan.methods.includes(syn.designLabel)
            ? x.plan.methods
            : [x.plan.methods.trim(), syn.methodsComplianceNote].filter(Boolean).join("\n\n"),
        },
      }));
      const { fillSection, findSection } = await editorTools();
      const targetSec = findSection(ed, "Study selection and characteristics") ? "Study selection and characteristics" : "Results";
      fillSection(ed, targetSec, syn.resultsNarrativeHtml, "replace");
      // Embed Figure 1 (PRISMA 2020 / CONSORT / STROBE / STARD / TRIPOD+AI / COREQ / CARE / SPIRIT / ARRIVE or workspace chart) + extra workspace figures without duplicating existing images.
      const existingSrcs = new Set<string>();
      ed.state.doc.descendants((n) => {
        if (n.type.name === "figure" && typeof n.attrs?.src === "string") existingSrcs.add(n.attrs.src);
      });
      if (syn.prismaSvgDataUrl && !existingSrcs.has(syn.prismaSvgDataUrl)) {
        const secAfter = findSection(ed, targetSec);
        const insertPos = secAfter ? secAfter.to : ed.state.doc.content.size;
        ed.chain().focus().insertContentAt(insertPos, {
          type: "figure",
          attrs: {
            src: syn.prismaSvgDataUrl,
            caption: syn.figureCaption,
            widthMm: 155,
          },
        }).run();
        existingSrcs.add(syn.prismaSvgDataUrl);
      }
      for (const ef of syn.extraFigures.slice(0, 3)) {
        if (!ef.src || existingSrcs.has(ef.src)) continue;
        const curSec = findSection(ed, targetSec);
        const insertPos = curSec ? curSec.to : ed.state.doc.content.size;
        ed.chain().focus().insertContentAt(insertPos, {
          type: "figure",
          attrs: { src: ef.src, caption: ef.caption, widthMm: ef.widthMm ?? 150 },
        }).run();
        existingSrcs.add(ef.src);
      }
      await refreshRefs();
      if (!opts.silent) {
        note(`Synthesized ${syn.designLabel}: Figure 1 + Table 1 embedded (${syn.included.length} verified studies, ${assets.length} workspace assets)`);
      }
      logAgent("research", `Autonomous ${syn.designLabel} synthesis`, `Embedded Figure 1 & Table 1 (${syn.included.length} studies, ${assets.length} workspace assets)`, "done", "research");
      return syn;
    } finally {
      setSynthBusy("");
    }
  };

  const steps = [{ k: "plan", n: "Plan" }, { k: "outline", n: "Outline" }, { k: "write", n: "Write" }] as const;
  const secs = sectionsOf(d.doc);
  const leaves = writable(d.outline);
  const ref = (p: Part) => refOf(d.outline, p);
  const label = (p: Part) => { if (p.level === 1) return p.title; const i = d.outline.indexOf(p); const parent = d.outline.slice(0, i).reverse().find((x) => x.level === 1); return parent ? `${p.title} (in ${parent.title})` : p.title; };
  const curPart = d.outline.find((p) => ref(p) === cur) ?? leaves[0];
  const target = (title: string) => t.sections.find((s) => s.title.toLowerCase() === title.toLowerCase())?.target || (/abstract/i.test(title) ? 250 : 300);
  const sectionSystem = (p: Part, mode: "draft" | "improve") =>
    mode === "improve"
      ? `You are an expert human academic copyeditor. Polish the researcher's "${label(p)}" section into crisp, natural, human journal prose. Eliminate AI clichés and buzzwords (delve, pivotal, underscore, tapestry, testament, multifaceted, comprehensive, leverage, foster, paramount, notably, furthermore, moreover). Keep EVERY number, statistic, fact, and [@key] citation EXACTLY as given, and seamlessly match/re-anchor every [@key] citation to the exact rewritten sentence/claim it supports in the new human tone. CRITICAL: Do NOT add any new [citation needed] or [blank] markers, do NOT drop or alter any [@key] token, and do NOT invent facts or citations. Return ONLY the polished section text without its heading or markdown symbols (* or #).`
      : [
          `Write the "${label(p)}" section of this ${t.name.toLowerCase()}, strictly following ${t.guideline}.`,
          /abstract|summary/i.test(p.title)
            ? `STRICT ABSTRACT LIMIT: Keep the Abstract between 200 and 270 words (never exceed 300 words). End with a final line starting with "Keywords: " followed by 5–6 MeSH/academic keywords.`
            : `Aim for about ${target(p.title)} words.`,
          `Use ONLY verified facts, counts, tables, and figures from the plan, workspace results, and Source Library — never fabricate numbers or citations.`,
          `Define every technical acronym in parentheses on first use (e.g., Preferred Reporting Items for Systematic Reviews and Meta-Analyses (PRISMA)).`,
          `Use consistent English spelling throughout (do not mix US and UK spelling). Never include internal AI-to-author notes (e.g., "note to researcher", "two points should be settled").`,
          `Cite ONLY the [@key] papers provided, and only for what their abstracts or workspace notes actually state.`,
          `Return only the section's text, without its heading. Format: paragraphs separated by a blank line; a list item starts with "- "; a table is lines with | between cells, header row first. For this task these format rules replace the plain-text rule.`,
        ].join(" ");
  const sectionPayload = (p: Part) => [context(), `Outline of the paper:\n${outlineText(d.outline)}`, `Section to ${(secs.get(ref(p)) ?? "").trim() ? "improve" : "write"}: ${label(p)}${p.points.trim() ? `\nWhat it should cover:\n${p.points.trim()}` : ""}`,
    (secs.get(ref(p)) ?? "").trim() ? `The section as it stands:\n${secs.get(ref(p))}` : "",
    /discussion|conclusion|abstract/i.test(p.title) ? `The paper so far, for consistency:\n${[...secs].filter(([k, v]) => k !== ref(p) && v.trim() && !isRefs(k)).map(([k, v]) => `${titleOf(k)}:\n${v}`).join("\n\n").slice(0, 7000)}` : "",
    LIT.test(p.title) ? papersText() : ""].filter(Boolean).join("\n\n");
  const put = async (title: string, text: string, how: "replace" | "append") => {
    if (!ed) return;
    const { fillSection, scrollToSection } = await editorTools();
    const part = d.outline.find((x) => ref(x) === title);
    fillSection(ed, title, textToHtml(text, (part?.level ?? 1) + 2 > 4 ? 4 : (part?.level ?? 1) + 2), how, (part?.level ?? 1) + 1);
    scrollToSection(ed, title);
    setD((x) => ({ ...x, ai: [...x.ai, text.trim()].slice(-200) }));
    if (keysIn(text).length > 0) void refreshRefs();
  };
  const go = async (title: string) => {
    setCur(title);
    if (title !== "__ALL__" && ed) (await editorTools()).scrollToSection(ed, title);
  };
  const polishAllHumanTone = async () => {
    if (!ed || !PROXY || polishAllBusy) return;
    const liveSecs = sectionsOf(ed.getJSON());
    const targets = leaves.filter((p) => !isRefs(p.title) && (liveSecs.get(ref(p)) ?? "").trim().length > 0);
    if (!targets.length) {
      note("Write or draft at least one section first before polishing all sections.");
      return;
    }
    const ctrl = new AbortController();
    polishAllAbort.current = ctrl;
    const prefs = loadPrefs();
    const libByKey = new Map(loadLibrary().map((x) => [x.key, x]));
    const { fillSection } = await editorTools();
    let done = 0;
    try {
      for (let i = 0; i < targets.length; i++) {
        if (ctrl.signal.aborted) break;
        const p = targets[i];
        const rKey = ref(p);
        const existing = (sectionsOf(ed.getJSON()).get(rKey) ?? "").trim();
        if (!existing) continue;
        setPolishAllBusy(`Polishing ${i + 1}/${targets.length}: ${p.title}…`);
        const hadCiteNeeded = /\[citation[^\]]*\]/i.test(existing);
        const secKeys = [...new Set(keysIn(existing))];
        const citeGuide = secKeys
          .map((k) => {
            const paper = libByKey.get(k);
            return paper ? `[@${k}] = ${paper.authors[0]?.family ?? paper.group ?? ""} (${paper.year}): ${paper.title}` : `[@${k}]`;
          })
          .join("\n");
        const system = [
          `You are an expert human academic copyeditor revising the "${label(p)}" section into crisp, natural human journal prose.`,
          "Eliminate all AI clichés, robotic transitions, and buzzwords (delve, pivotal, underscore, tapestry, testament, multifaceted, comprehensive, leverage, foster, paramount, notably, furthermore, moreover, it is important to note).",
          "Keep EVERY number, statistic, fact, and [@key] citation EXACTLY as given, and naturally match every [@key] citation to the exact rewritten sentence/claim it supports in the new human tone.",
          "CRITICAL: Do NOT insert any [citation needed] or [blank] tags, do NOT drop or rename any [@key] citations, and do NOT invent data or citations.",
          "Return ONLY the revised section body without its heading or markdown symbols (* or #).",
        ].join(" ");
        const user = `Section: ${label(p)}${citeGuide ? `\n\nCitations in this section (keep & align every one to its matching claim):\n${citeGuide}` : ""}\n\nCurrent text:\n${existing}`;
        let polished = (await ask({ system, user, prefs, signal: ctrl.signal, onText: () => {} })).trim();
        if (polished && !ctrl.signal.aborted) {
          if (!hadCiteNeeded) polished = stripUnresolvedCitationTags(polished).html;
          const rawHtml = textToHtml(polished, (p.level ?? 1) + 2 > 4 ? 4 : (p.level ?? 1) + 2);
          fillSection(ed, rKey, rawHtml, "replace", (p.level ?? 1) + 1);
          done++;
        }
      }
      if (done > 0) {
        await refreshRefs();
        note(`Polished ${done} section${done > 1 ? "s" : ""} to natural human tone`);
        logAgent("research", `Polished ${done} sections to human tone`, "Rewrote all drafted sections into natural academic prose with self-correction", "done", "research");
      }
    } catch (e: unknown) {
      if (!ctrl.signal.aborted) {
        note(e instanceof Error ? e.message : "Could not finish polishing all sections");
      }
    } finally {
      polishAllAbort.current = null;
      setPolishAllBusy("");
    }
  };

  return (
    <div>
      <div className="card shadow-sm mb-3">
        <div className="card-body py-2 d-flex flex-wrap align-items-center gap-2">
          <ol className="wd-steps" aria-label="Steps">
            {steps.map((s, i) => {
              const on = d.step === s.k, ok = steps.findIndex((x) => x.k === d.step) > i;
              const can = s.k === "plan" || (s.k === "outline" && (d.outline.length > 0 || d.step !== "plan")) || (s.k === "write" && d.outline.length > 0);
              return <li key={s.k}><button type="button" className={`wd-step${on ? " on" : ""}${ok ? " ok" : ""}`} aria-current={on ? "step" : undefined} disabled={!can} onClick={() => (s.k === "write" ? startWriting() : setD((x) => ({ ...x, step: s.k })))}><span className="wd-step-n">{ok ? <i className="bi bi-check-lg" /> : i + 1}</span>{s.n}</button></li>;
            })}
          </ol>
          <AnimatePresence>{flash && <motion.span className="small text-success ms-2" role="status" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}><i className="bi bi-check2 me-1" />{flash}</motion.span>}</AnimatePresence>
          <div className="ms-auto d-flex gap-2">
            <button type="button" className="btn btn-outline-secondary btn-sm" onClick={exportJson}><i className="bi bi-download me-1" />Save draft</button>
            <label className="btn btn-outline-secondary btn-sm mb-0"><i className="bi bi-folder2-open me-1" />Open
              <input type="file" hidden accept=".json,application/json" onChange={(e) => { importJson(e.target.files?.[0]); e.target.value = ""; }} />
            </label>
            <button type="button" className="btn btn-outline-danger btn-sm" title="Start a new paper" onClick={() => { if (confirm("Start a new paper? Save this draft to a file first if you want to keep it.")) { setD(blankDraft()); setEd(null); } }}><i className="bi bi-file-earmark-plus" /></button>
          </div>
        </div>
      </div>

      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={d.step} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.22, ease: [0.2, 0.8, 0.2, 1] }}>
          {d.step === "plan" && (
            <div className="card shadow-sm">
              <div className="card-body">
                <div className="d-flex flex-wrap align-items-center gap-2 mb-1">
                  <h2 className="h6 fw-bold mb-0">1. Plan the paper</h2>
                  {active && (
                    <button
                      type="button"
                      className="btn btn-outline-primary btn-sm py-0 px-2 ms-auto"
                      onClick={() => {
                        const patch = planFromProject(active);
                        if (!patch) return;
                        setD((x) => ({ ...x, plan: { ...x.plan, ...patch } }));
                        note(`Filled plan from “${active.name}”`);
                      }}
                    >
                      <i className="bi bi-magic me-1" />Fill from project
                    </button>
                  )}
                </div>
                <p className="small text-body-secondary mb-3">Automatically synced from your active project folder (for any study type). Edit anything freely — nothing here is sent until you review it.</p>
                <div className="row g-3">
                  <div className="col-md-7">
                    <label className="form-label small fw-semibold mb-1" htmlFor="wr-title">Working title or topic</label>
                    <input id="wr-title" className="form-control" value={d.plan.title} onChange={(e) => plan("title", e.target.value)} placeholder="e.g. Accuracy of a point-of-care test for sickle cell disease in newborns in [city]" />
                  </div>
                  <div className="col-md-5">
                    <label className="form-label small fw-semibold mb-1" htmlFor="wr-tpl">Paper type</label>
                    <select id="wr-tpl" className="form-select" value={d.plan.tpl} onChange={(e) => plan("tpl", e.target.value)}>
                      {FAMILIES.map((f) => <optgroup key={f} label={f}>{TEMPLATES.filter((x) => x.family === f).map((x) => <option key={x.key} value={x.key}>{x.name} ({x.guideline})</option>)}</optgroup>)}
                    </select>
                  </div>
                  <div className="col-12">
                    <label className="form-label small fw-semibold mb-1" htmlFor="wr-q">Research question and aims</label>
                    <textarea id="wr-q" className="form-control" rows={2} value={d.plan.question} onChange={(e) => plan("question", e.target.value)} placeholder="What did the study set out to answer, in whom, and why it matters" />
                  </div>
                  <div className="col-md-6">
                    <label className="form-label small fw-semibold mb-1" htmlFor="wr-m">What you did (methods notes)</label>
                    <textarea id="wr-m" className="form-control" rows={5} value={d.plan.methods} onChange={(e) => plan("methods", e.target.value)} placeholder="Design, setting and dates, who took part, sample size, tests or measures, analysis, ethics approval" />
                  </div>
                  <div className="col-md-6">
                    <label className="form-label small fw-semibold mb-1" htmlFor="wr-r">Results to report</label>
                    <textarea id="wr-r" className="form-control" rows={5} value={d.plan.results} onChange={(e) => plan("results", e.target.value)} placeholder="Paste numbers and tables from the Analyse studio. Only these numbers are used." />
                  </div>
                  <div className="col-md-6">
                    <label className="form-label small fw-semibold mb-1" htmlFor="wr-src">Papers to cite</label>
                    <select id="wr-src" className="form-select" value={d.plan.sources} onChange={(e) => plan("sources", e.target.value)}>
                      <option value="all">My whole library ({lib.length})</option>
                      {folders.map((f) => <option key={f.id} value={`f:${f.id}`}>Folder: {f.name} ({lib.filter((p) => p.folders?.includes(f.id)).length})</option>)}
                      <option value="none">None</option>
                    </select>
                    <div className="small text-body-secondary mt-1">{papers.length ? `${papers.length} paper${papers.length > 1 ? "s" : ""} will be offered for citing, with their abstracts and your notes${lib.length > 25 && d.plan.sources === "all" ? " (the 25 you have read most)" : ""}.` : "Add papers in the Library tab to cite them. Without papers, the AI marks [citation needed]."}</div>
                  </div>
                </div>
                <hr />
                <h3 className="h6 fw-bold mb-2">Get an outline</h3>
                <div className="d-flex flex-wrap gap-2 align-items-start">
                  <button type="button" className="btn btn-outline-primary btn-sm" onClick={() => { setOutline(templateOutline(t)); setD((x) => ({ ...x, step: "outline" })); }}><i className="bi bi-list-nested me-1" />Use the {t.guideline} outline</button>
                  {d.outline.length > 0 && <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => setD((x) => ({ ...x, step: "outline" }))}>Keep my outline ({d.outline.length} sections)</button>}
                </div>
                <AiAssist key={`ol-${t.key}`} studio="Research" label="Suggest an outline with AI" task="writer outline"
                  system={`Suggest an outline (table of contents) for this paper, following ${t.guideline}. Number main sections 1., 2., 3. and sub-sections 2.1, 2.2. Under each heading give two to four lines starting with "- " saying what that part should cover for this particular study. Typical order: Abstract, Introduction, Methods with sub-sections, Results with sub-sections, Discussion (with strengths and limitations), Conclusion, Declarations, References. Base the points on the plan given; do not invent results.`}
                  build={() => [context(), papers.length ? `Papers in the library: ${papers.map((p) => `[@${p.key}] ${p.title}`).join("; ").slice(0, 3000)}` : ""].filter(Boolean).join("\n\n")}
                  uses={[{ label: "Use this outline", icon: "bi-check2", run: (r) => { const o = parseOutline(r); if (o.length) { setOutline(o); setD((x) => ({ ...x, step: "outline" })); } else note("Could not read an outline from that reply"); } }]} />
              </div>
            </div>
          )}

          {d.step === "outline" && <OutlineEditor outline={d.outline} onChange={setOutline} onStepByStep={() => startWriting()} onAllAtOnce={() => { startWriting(); setAll(true); }} hasDoc={!!d.doc} onRebuild={() => { setD((x) => ({ ...x, doc: outlineDoc(x.plan.title, x.outline), step: "write" })); setCur(writable(d.outline)[0] ? refOf(d.outline, writable(d.outline)[0]) : ""); }} />}

          {d.step === "write" && (
            <div className="row g-3">
              <div className="col-lg-3">
                <div className="d-lg-none mb-2">
                  <label className="visually-hidden" htmlFor="wr-sec">Section</label>
                  <select id="wr-sec" className="form-select form-select-sm" value={cur === "__ALL__" ? "__ALL__" : (curPart ? ref(curPart) : "")} onChange={(e) => go(e.target.value)}>
                    <option value="__ALL__">★ All sections (whole paper)</option>
                    {d.outline.map((p) => <option key={p.id} value={ref(p)}>{p.level === 2 ? "  · " : ""}{p.title}</option>)}
                  </select>
                </div>
                <nav className="wd-nav d-none d-lg-block card shadow-sm" aria-label="Sections">
                  <div className="card-header small fw-semibold d-flex align-items-center">Sections<button type="button" className="btn btn-link btn-sm ms-auto p-0" onClick={() => setD((x) => ({ ...x, step: "outline" }))}>Edit outline</button></div>
                  <div className="list-group list-group-flush">
                    <button type="button" className={`list-group-item list-group-item-action d-flex align-items-center gap-2 small py-1 fw-semibold${cur === "__ALL__" ? " active" : ""}`} onClick={() => go("__ALL__")}>
                      <i className="bi bi-stars" aria-hidden="true" />
                      <span className="flex-grow-1 text-truncate">All sections (whole paper)</span>
                    </button>
                    {d.outline.map((p) => {
                      const w = wordCount(secs.get(ref(p)) ?? "");
                      return (
                        <button key={p.id} type="button" className={`list-group-item list-group-item-action d-flex align-items-center gap-2 small py-1${p.level === 2 ? " ps-4" : ""}${cur !== "__ALL__" && curPart === p ? " active" : ""}`} onClick={() => go(ref(p))}>
                          <span className={`ms-dot ${w ? (w >= target(p.title) * 0.6 ? "done" : "going") : "empty"}`} aria-hidden="true" />
                          <span className="flex-grow-1 text-truncate">{p.title}</span><span className="opacity-75">{w || ""}</span>
                        </button>
                      );
                    })}
                  </div>
                </nav>
                {(cur === "__ALL__" || curPart) && PROXY && (
                  <div className="card shadow-sm mt-3 wd-ai">
                    <div className="card-body p-2">
                      <div className="d-flex align-items-center justify-content-between gap-1 mb-1">
                        <span className="small fw-semibold"><i className="bi bi-stars me-1 text-primary" />{cur === "__ALL__" ? "All sections (whole paper)" : curPart!.title}</span>
                        <span className="badge text-bg-success-subtle text-success-emphasis fw-normal" style={{ fontSize: "0.66rem" }} title="Built-in rules ban AI buzzwords, filler, and fabricated citations or numbers.">Human tone</span>
                      </div>
                      {cur === "__ALL__" ? (
                        <div className="small text-body-secondary mb-2">
                          Rewrite every drafted section in your paper into crisp, natural human researcher prose while keeping all numbers, facts, and citations intact.
                        </div>
                      ) : (
                        <>
                          {curPart!.points.trim() && <div className="small text-body-secondary mb-1 wd-points">{curPart!.points}</div>}
                          <AiAssist key={`${curPart!.id}-${(secs.get(ref(curPart!)) ?? "").trim() ? "i" : "d"}`} compact studio="Research" label={(secs.get(ref(curPart!)) ?? "").trim() ? "Polish to human tone" : "Write this section"} task={`writer ${(secs.get(ref(curPart!)) ?? "").trim() ? "improve" : "draft"} ${curPart!.title}`}
                            system={sectionSystem(curPart!, (secs.get(ref(curPart!)) ?? "").trim() ? "improve" : "draft")} build={() => sectionPayload(curPart!)} check={citeCheck}
                            uses={[
                              { label: "Put in the section", icon: "bi-arrow-left-right", run: (r) => put(ref(curPart!), r, "replace") },
                              { label: "Add to the end", icon: "bi-plus-lg", run: (r) => put(ref(curPart!), r, "append") },
                            ]} />
                        </>
                      )}
                      <div className={`${cur === "__ALL__" ? "" : "mt-2 pt-2 border-top"} d-flex flex-wrap align-items-center gap-2`}>
                        <button
                          type="button"
                          className="btn btn-sm btn-primary w-100"
                          disabled={Boolean(polishAllBusy)}
                          onClick={() => void polishAllHumanTone()}
                        >
                          <i className={`bi ${polishAllBusy ? "bi-hourglass-split" : "bi-stars"} me-1`} />
                          {polishAllBusy || "Polish ALL sections to human tone"}
                        </button>
                        {polishAllBusy && (
                          <button type="button" className="btn btn-sm btn-outline-danger w-100" onClick={() => polishAllAbort.current?.abort()}>
                            Stop
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>
              <div className="col-lg-9">
                <div className="d-flex flex-wrap gap-2 align-items-center mb-2">
                  {PROXY && <button type="button" className="btn btn-primary btn-sm" onClick={() => setAll((x) => !x)} aria-expanded={all}><i className="bi bi-magic me-1" />AI writes the whole paper</button>}
                  <button type="button" className="btn btn-success btn-sm" disabled={Boolean(synthBusy)} onClick={() => void runAutoSynthesis()} title="Automatically synthesize real counts, workspace figures/tables, screened Table 1, and design-matched Figure 1 (PRISMA, CONSORT, STROBE, STARD, TRIPOD+AI, COREQ, CARE, SPIRIT, ARRIVE) with zero fabrication">
                    <i className={`bi ${synthBusy ? "bi-hourglass-split" : "bi-diagram-3-fill"} me-1`} />{synthBusy || "Auto-Synthesize (Figure 1 + Table 1)"}
                  </button>
                  <label className="visually-hidden" htmlFor="wr-style">Citation style</label>
                  <select id="wr-style" className="form-select form-select-sm w-auto" value={d.style} onChange={(e) => changeStyle(e.target.value as Style)}>
                    {STYLES.map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}
                  </select>
                  <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => void refreshRefs()}><i className="bi bi-list-ol me-1" />Update reference list</button>
                  <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => setGramOpen((x) => !x)}><i className="bi bi-spellcheck me-1" />Grammar</button>
                  <button type="button" className="btn btn-outline-success btn-sm" disabled={peerBusy} onClick={() => void runPeerReview()} title="Run built-in journal peer review (catches off-topic citations, leaked AI notes, mixed UK/US spelling, and style issues)">
                    <i className={`bi ${peerBusy ? "bi-hourglass-split" : "bi-award"} me-1`} />{peerBusy ? "Reviewing…" : "AI Peer Review"}
                  </button>
                  <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => {
                    const list = [...secs.entries()].filter(([k, v]) => !isRefs(k) && v.trim()).map(([k, v]) => ({ title: titleOf(k), text: v }));
                    const rep = runOriginalityReport(list, loadLibrary(), d.ai);
                    setOrigReport(rep);
                    setOrigOpen(true);
                    logAgent("research", "Ran originality check", `Checked ${rep.wordsChecked} words vs Source Library & AI drafts · ${rep.hits.length} evidence-grounded finding${rep.hits.length === 1 ? "" : "s"}`, "done", "research");
                  }}><i className="bi bi-shield-check me-1" />Originality &amp; Integrity</button>
                  <button type="button" className="btn btn-outline-secondary btn-sm" title="Insert ICMJE AI-use disclosure statement" onClick={async () => {
                    if (!ed) return;
                    const stmt = aiStatement(readLog());
                    const { fillSection, scrollToSection } = await editorTools();
                    const targetSec = d.outline.find((p) => /declar|ethic|disclos|acknowledg/i.test(p.title))?.title ?? "Declarations";
                    fillSection(ed, targetSec, textToHtml(stmt), "append");
                    scrollToSection(ed, targetSec);
                    note(`Added ICMJE AI-use disclosure to ${targetSec}`);
                  }}><i className="bi bi-card-checklist me-1" />AI disclosure</button>
                  <div className="ms-auto d-flex flex-wrap align-items-center gap-2">
                    <div className="btn-group btn-group-sm" role="group" aria-label="Word and PDF export">
                      <button type="button" className="btn btn-primary" onClick={() => exportDocx(false)} title="Download publication-ready Word (.docx) with embedded tables, figures, and formatted References"><i className="bi bi-file-earmark-word me-1" />Word</button>
                      <button type="button" className="btn btn-outline-primary" title="Word file with line numbers for peer review submission" onClick={() => exportDocx(true)}>+ line nos</button>
                      <button type="button" className="btn btn-outline-primary" title="Save clean publication PDF (auto-strips draft yellow highlights)" onClick={print}><i className="bi bi-file-earmark-pdf me-1" />Save PDF</button>
                    </div>
                    <button
                      type="button"
                      className="btn btn-outline-secondary btn-sm"
                      title="Strip all yellow AI review highlights from the manuscript"
                      onClick={() => {
                        if (!ed) return;
                        const cleaned = ed.getHTML().replace(/<\/?mark[^>]*>/gi, "");
                        ed.commands.setContent(cleaned);
                        setD((x) => ({ ...x, doc: ed.getJSON() }));
                        note("Cleared all draft highlights from manuscript");
                      }}
                    >
                      <i className="bi bi-eraser me-1" />Clear highlights
                    </button>
                    <button type="button" className="btn btn-outline-secondary btn-sm" title="Export Markdown (.md)" onClick={exportMd}><i className="bi bi-markdown" /></button>
                    <select className="form-select form-select-sm w-auto" aria-label="More" value="" onChange={(e) => { const v = e.target.value; e.target.value = ""; if (v === "re") rebuild(); }}>
                      <option value="">More…</option><option value="re">Start the document again from the outline</option>
                    </select>
                  </div>
                </div>
                {(() => {
                  const totalWords = [...secs.entries()].filter(([k]) => !isRefs(k)).reduce((n, [, v]) => n + wordCount(v), 0);
                  const goal = t.sections.reduce((n, s) => n + (s.target || 0), 0) || 3500;
                  const pct = Math.min(100, Math.round((totalWords / goal) * 100));
                  return (
                    <div className="d-flex align-items-center gap-2 mb-2 px-1">
                      <span className="small text-body-secondary text-nowrap"><strong>{totalWords.toLocaleString()}</strong> / {goal.toLocaleString()} words ({t.guideline})</span>
                      <div className="progress flex-grow-1" style={{ height: 6 }} role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
                        <div className={`progress-bar ${totalWords > goal * 1.1 ? "bg-warning" : "bg-primary"}`} style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })()}
                <AnimatePresence>
                  {gramOpen && (
                    <motion.div className="card shadow-sm mb-2 border-primary-subtle" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}>
                      <div className="card-body py-2 px-3 small">
                        <div className="d-flex flex-wrap align-items-center gap-2 mb-2">
                          <i className="bi bi-spellcheck text-primary" />
                          <strong>Dynamic Grammar &amp; Academic Style Agent</strong>
                          <select className="form-select form-select-sm w-auto py-0" aria-label="Language" value={gramLang} onChange={(e) => setGramLang(e.target.value as GrammarLang)}>
                            <option value="en-US">English (US)</option>
                            <option value="en-GB">English (UK)</option>
                            <option value="auto">Auto-detect</option>
                          </select>
                          <button type="button" className="btn btn-primary btn-sm py-0 px-2" disabled={gramBusy} onClick={async () => {
                            const list = [...secs.entries()].filter(([k, v]) => !isRefs(k) && v.trim()).map(([k, v]) => ({ title: titleOf(k), text: v }));
                            if (!list.length) { note("Write some text first before running Grammar Check"); return; }
                            setGramBusy(true);
                            setGramErr("");
                            setGramProgress("Connecting to LanguageTool…");
                            try {
                              const knownTerms = new Set<string>();
                              for (const p of loadLibrary()) {
                                const tokens = `${p.title} ${p.abstract ?? ""}`.toLowerCase().match(/[a-z]{3,}/g) ?? [];
                                for (const tok of tokens) knownTerms.add(tok);
                              }
                              const rep = await runDynamicGrammarCheck(list, {
                                language: gramLang,
                                includeAiReview: !!PROXY,
                                knownTerms,
                                onProgress: (_d, _t, label) => setGramProgress(label),
                              });
                              setGramReport(rep);
                              logAgent("research", "Ran dynamic grammar check", `Engines: ${rep.enginesUsed.join(" + ") || "none"} · ${rep.wordsChecked} words · ${rep.issues.length} finding${rep.issues.length === 1 ? "" : "s"}`, "done", "research");
                            } catch (e) {
                              setGramErr(e instanceof Error ? e.message : "Dynamic grammar check failed");
                            } finally {
                              setGramBusy(false);
                              setGramProgress("");
                            }
                          }}>
                            {gramBusy ? <><span className="spinner-border spinner-border-sm me-1" aria-hidden="true" />Checking…</> : <><i className="bi bi-play-fill me-1" />Run dynamic check</>}
                          </button>
                          <button type="button" className="btn-close btn-sm ms-auto" aria-label="Close grammar check" onClick={() => setGramOpen(false)} />
                        </div>
                        <div className="text-body-secondary mb-2" style={{ fontSize: ".76rem" }}>
                          Uses live linguistic analysis via LanguageTool API{PROXY ? " + NDUVEX AI academic review" : ""}. Acronyms and terms present in your saved Source Library are automatically protected from false-positive spelling changes.
                        </div>
                        {gramProgress && <div className="text-primary mb-2"><span className="spinner-border spinner-border-sm me-1" aria-hidden="true" />{gramProgress}</div>}
                        {gramErr && <div className="alert alert-danger py-1 px-2 mb-2">{gramErr}</div>}
                        {gramReport && (
                          <>
                            {gramReport.warnings.length > 0 && (
                              <div className="alert alert-warning py-1 px-2 mb-2">
                                {gramReport.warnings.map((w, i) => <div key={i}>{w}</div>)}
                              </div>
                            )}
                            <div className="d-flex flex-wrap align-items-center gap-2 mb-2">
                              <span className="badge text-bg-light border">Engines: {gramReport.enginesUsed.join(" + ") || "Unavailable"}</span>
                              <span className="badge text-bg-light border">Words: {gramReport.wordsChecked.toLocaleString()}</span>
                              <span className="badge text-bg-light border">Avg words/sent: {gramReport.avgWordsPerSentence}</span>
                              <span className={`badge ${gramReport.issues.length ? "text-bg-warning" : "text-bg-success-subtle text-success-emphasis"}`}>Findings: {gramReport.issues.length}</span>
                              {gramReport.filteredTermsCount > 0 && (
                                <span className="badge text-bg-success-subtle text-success-emphasis" title="Legitimate scientific, medical, acronym, and domain terms automatically shielded from false-positive typo flags">
                                  Protected terms: {gramReport.filteredTermsCount}
                                </span>
                              )}
                              {ed && gramReport.issues.some((i) => !i.isSpellingGuess && i.replacements.length > 0) && (
                                <button type="button" className="btn btn-success btn-sm py-0 px-2 ms-auto" title="Applies safe grammar/punctuation/style fixes only; skips unknown-word spelling guesses" onClick={() => {
                                  let html = ed.getHTML();
                                  let count = 0;
                                  const fixedIds = new Set<string>();
                                  for (const g of gramReport.issues) {
                                    if (g.isSpellingGuess || !g.replacements[0]) continue;
                                    const res = applySingleReplacement(html, g.match, g.replacements[0], { context: g.excerpt });
                                    if (res.applied) { html = res.html; count++; fixedIds.add(g.id); }
                                  }
                                  if (count > 0) {
                                    ed.commands.setContent(html);
                                    setD((x) => ({ ...x, doc: ed.getJSON() }));
                                    setGramReport((prev) => prev ? { ...prev, issues: prev.issues.filter((i) => !fixedIds.has(i.id)) } : prev);
                                    note(`Applied ${count} safe grammar fix${count === 1 ? "" : "es"} (medical terms protected)`);
                                    logAgent("research", "Applied batch grammar fixes", `Applied ${count} non-spelling grammar/style suggestions`, "done", "research");
                                  } else {
                                    note("No safe grammar/punctuation replacements left to batch-apply");
                                  }
                                }}>
                                  <i className="bi bi-check2-all me-1" />Apply safe fixes
                                </button>
                              )}
                              {PROXY && ed && gramReport.issues.some((i) => !i.isSpellingGuess) && (
                                <button type="button" className="btn btn-primary btn-sm py-0 px-2" disabled={!!fixAllBusy} title="Fixes non-spelling grammar & style findings with AI while leaving medical terms untouched" onClick={async () => {
                                  setFixAllBusy("grammar");
                                  let html = ed.getHTML();
                                  let count = 0;
                                  const fixedIds = new Set<string>();
                                  const targets = gramReport.issues.filter((i) => !i.isSpellingGuess).slice(0, 20);
                                  try {
                                    for (let i = 0; i < targets.length; i++) {
                                      const g = targets[i];
                                      setFixAllProgress(`Fixing grammar ${i + 1}/${targets.length}…`);
                                      const rep = g.replacements[0] || await fixGrammarWithAi(g.match, g.explanation, g.excerpt);
                                      if (!rep) continue;
                                      const res = applySingleReplacement(html, g.match, rep, { context: g.excerpt });
                                      if (res.applied) { html = res.html; count++; fixedIds.add(g.id); }
                                    }
                                    if (count > 0) {
                                      ed.commands.setContent(html);
                                      setD((x) => ({ ...x, doc: ed.getJSON() }));
                                      setGramReport((prev) => prev ? { ...prev, issues: prev.issues.filter((i) => !fixedIds.has(i.id)) } : prev);
                                      note(`Fixed ${count} grammar issue${count === 1 ? "" : "s"} with AI`);
                                      logAgent("research", "Fix all grammar (AI)", `Fixed ${count} of ${targets.length} non-spelling findings in manuscript`, "done", "research");
                                    } else {
                                      note("No exact text matches could be auto-replaced");
                                    }
                                  } catch (e) {
                                    note(e instanceof Error ? e.message : "Batch grammar fix failed");
                                  } finally {
                                    setFixAllBusy("");
                                    setFixAllProgress("");
                                  }
                                }}>
                                  {fixAllBusy === "grammar" ? <><span className="spinner-border spinner-border-sm me-1" aria-hidden="true" />Fixing…</> : <><i className="bi bi-stars me-1" />Fix all with AI</>}
                                </button>
                              )}
                            </div>
                            {fixAllBusy === "grammar" && fixAllProgress && (
                              <div className="text-primary mb-2"><span className="spinner-border spinner-border-sm me-1" aria-hidden="true" />{fixAllProgress}</div>
                            )}
                            {gramReport.issues.length === 0 ? (
                              <div className="text-success">No grammar, spelling, punctuation, or academic-style issues reported by {gramReport.enginesUsed.join(" + ") || "the linguistic engine"}.</div>
                            ) : (
                              <ul className="mb-0 ps-3" style={{ maxHeight: 260, overflowY: "auto" }}>
                                {gramReport.issues.slice(0, 40).map((g) => (
                                  <li key={g.id} className="mb-2">
                                    <span className={`badge me-1 ${g.engine === "NDUVEX AI" ? "text-bg-primary" : "text-bg-secondary"}`}>{g.engine}</span>
                                    <span className="badge text-bg-light border me-1">{g.category}</span>
                                    <strong>{g.section}:</strong> <code>{g.match}</code>
                                    <span className="text-body-secondary"> — {g.explanation}</span>
                                    <div className="d-flex flex-wrap gap-1 mt-1">
                                      {ed && g.replacements.map((rep) => (
                                        <button key={rep} type="button" className="btn btn-outline-success btn-sm py-0 px-2" style={{ fontSize: ".74rem" }} onClick={() => {
                                          const { html, applied } = applySingleReplacement(ed.getHTML(), g.match, rep, { context: g.excerpt });
                                          if (applied) {
                                            ed.commands.setContent(html);
                                            setD((x) => ({ ...x, doc: ed.getJSON() }));
                                            setGramReport((prev) => prev ? { ...prev, issues: prev.issues.filter((i) => i.id !== g.id) } : prev);
                                            note(`Applied “${rep}”`);
                                            logAgent("research", "Applied grammar fix", `${g.engine} (${g.section}): “${g.match}” → “${rep}”`, "done", "research");
                                          } else {
                                            note("Could not locate that exact phrase in the editor");
                                          }
                                        }}>
                                          Apply “{rep}”
                                        </button>
                                      ))}
                                      {g.isSpellingGuess && (
                                        <button type="button" className="btn btn-outline-dark btn-sm py-0 px-2" style={{ fontSize: ".74rem" }} onClick={() => {
                                          addIgnoredTerm(g.match);
                                          const lower = g.match.toLowerCase();
                                          setGramReport((prev) => prev ? { ...prev, issues: prev.issues.filter((i) => i.match.toLowerCase() !== lower) } : prev);
                                          note(`Added “${g.match}” to ignored terms`);
                                        }}>
                                          <i className="bi bi-eye-slash me-1" />Ignore “{g.match}”
                                        </button>
                                      )}
                                      {PROXY && ed && (
                                        <button type="button" className="btn btn-outline-primary btn-sm py-0 px-2" style={{ fontSize: ".74rem" }} disabled={fixingKey === g.id} onClick={async () => {
                                          setFixingKey(g.id);
                                          try {
                                            const fixed = await fixGrammarWithAi(g.match, g.explanation, g.excerpt);
                                            if (!fixed) {
                                              setGramReport((prev) => prev ? { ...prev, issues: prev.issues.filter((i) => i.id !== g.id) } : prev);
                                              note(`No change needed for “${g.match}”`);
                                            } else {
                                              const { html, applied } = applySingleReplacement(ed.getHTML(), g.match, fixed, { context: g.excerpt });
                                              if (applied) {
                                                ed.commands.setContent(html);
                                                setD((x) => ({ ...x, doc: ed.getJSON() }));
                                                setGramReport((prev) => prev ? { ...prev, issues: prev.issues.filter((i) => i.id !== g.id) } : prev);
                                                note(`AI fixed “${g.match}” → “${fixed}”`);
                                                logAgent("research", "AI fixed grammar issue", `${g.section}: “${g.match}” → “${fixed}”`, "done", "research");
                                              } else {
                                                note(`AI suggested: “${fixed}” (edit manually in editor)`);
                                              }
                                            }
                                          } catch (e) {
                                            note(e instanceof Error ? e.message : "AI fix failed");
                                          } finally {
                                            setFixingKey("");
                                          }
                                        }}>
                                          {fixingKey === g.id ? "Fixing…" : <><i className="bi bi-stars me-1" />Fix with AI</>}
                                        </button>
                                      )}
                                      <button type="button" className="btn btn-outline-secondary btn-sm py-0 px-2" style={{ fontSize: ".74rem" }} onClick={() => go(g.section)}>
                                        <i className="bi bi-pencil me-1" />Edit manually
                                      </button>
                                    </div>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </>
                        )}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
                <AnimatePresence>
                  {origOpen && origReport && (
                    <motion.div className="card shadow-sm mb-2 border-info-subtle" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}>
                      <div className="card-body py-2 px-3 small">
                        <div className="d-flex flex-wrap align-items-center gap-2 mb-2">
                          <i className="bi bi-shield-check text-primary" />
                          <strong>Evidence-Grounded Originality &amp; Integrity Audit</strong>
                          <span className="text-body-secondary">({origReport.wordsChecked.toLocaleString()} words checked)</span>
                          <button type="button" className="btn btn-primary btn-sm py-0 px-2" disabled={liveOrigBusy} onClick={async () => {
                            const list = [...secs.entries()].filter(([k, v]) => !isRefs(k) && v.trim()).map(([k, v]) => ({ title: titleOf(k), text: v }));
                            setLiveOrigBusy(true);
                            setLiveOrigErr("");
                            setLiveOrigCritique("");
                            setLiveOrigProgress("Selecting most informative sentences…");
                            try {
                              const res = await runLiveOriginalityScan(list, {
                                maxSentences: 8,
                                includeAiCritique: !!PROXY,
                                onProgress: (_d, _t, label) => setLiveOrigProgress(label),
                              });
                              setLiveOrigHits(res.hits);
                              setLiveOrigMeta({ checkedSentences: res.checkedSentences, papersCompared: res.papersCompared });
                              if (res.aiCritique) setLiveOrigCritique(res.aiCritique);
                              logAgent("research", "Ran live originality scan", `Checked ${res.checkedSentences} informative sentences vs ${res.papersCompared} papers across 7 DBs · ${res.hits.length} evidence match${res.hits.length === 1 ? "" : "es"}`, "done", "research");
                            } catch (e) {
                              setLiveOrigErr(e instanceof Error ? e.message : "Live originality scan failed");
                            } finally {
                              setLiveOrigBusy(false);
                              setLiveOrigProgress("");
                            }
                          }}>
                            {liveOrigBusy ? <><span className="spinner-border spinner-border-sm me-1" aria-hidden="true" />Scanning 7 DBs…</> : <><i className="bi bi-globe2 me-1" />Run live 7-DB evidence scan</>}
                          </button>
                          {origReport.citationNeededCount > 0 && ed && (
                            <button type="button" className="btn btn-outline-success btn-sm py-0 px-2" disabled={citeFillBusy} onClick={async () => {
                              const list = [...secs.entries()].filter(([k, v]) => !isRefs(k) && v.trim()).map(([k, v]) => ({ title: titleOf(k), text: v }));
                              setCiteFillBusy(true);
                              setCiteFillProgress("Searching peer-reviewed databases for verified citations…");
                              try {
                                const { fills, skipped, updatedLib } = await findVerifiedCitations(list, loadLibrary(), {
                                  topic: d.plan.title || d.plan.question,
                                  maxItems: 30,
                                  onProgress: (_d, _t, label) => setCiteFillProgress(label),
                                });
                                setLib(updatedLib);
                                setCiteFills(fills);
                                if (fills.length > 0) {
                                  let html = ed.getHTML();
                                  let replaced = 0;
                                  for (const f of fills) {
                                    const tag = /\[citation[^\]]*\]/i.exec(f.originalPhrase)?.[0] ?? "[citation needed]";
                                    let res = applySingleReplacement(html, `<mark>${tag}</mark>`, `<mark>[@${f.key}]</mark>`, { context: f.originalPhrase, rawHtml: true });
                                    if (!res.applied) {
                                      res = applySingleReplacement(html, tag, `<mark>[@${f.key}]</mark>`, { context: f.originalPhrase, rawHtml: true });
                                    }
                                    if (res.applied) { html = res.html; replaced++; }
                                  }
                                  if (replaced > 0) {
                                    ed.commands.setContent(html);
                                    const updatedDoc = ed.getJSON();
                                    setD((x) => ({ ...x, doc: updatedDoc }));
                                    await refreshRefs();
                                    const fresh = [...sectionsOf(ed.getJSON()).entries()].filter(([k, v]) => !isRefs(k) && v.trim()).map(([k, v]) => ({ title: titleOf(k), text: v }));
                                    setOrigReport(runOriginalityReport(fresh, updatedLib, d.ai));
                                  }
                                  note(`Added ${fills.length} verified on-topic citation${fills.length === 1 ? "" : "s"}${skipped ? ` (${skipped} left [citation needed] — no strong match)` : ""}`);
                                  logAgent("research", "Filled verified citations", `Resolved ${replaced} [citation needed] markers (${skipped} skipped for low relevance)`, "done", "research");
                                } else {
                                  note(`No strongly relevant papers found${skipped ? ` (${skipped} left [citation needed] honestly)` : ""}`);
                                }
                              } catch {
                                note("Verified citation search failed");
                              } finally {
                                setCiteFillBusy(false);
                                setCiteFillProgress("");
                              }
                            }}>
                              {citeFillBusy ? <><span className="spinner-border spinner-border-sm me-1" aria-hidden="true" />Finding…</> : <><i className="bi bi-journal-check me-1" />Fill verified citations ({origReport.citationNeededCount})</>}
                            </button>
                          )}
                          {origReport.citationNeededCount > 0 && ed && (
                            <button
                              type="button"
                              className="btn btn-outline-secondary btn-sm py-0 px-2"
                              title="Remove any remaining [citation needed] tags that have no verified source"
                              onClick={() => {
                                const res = stripUnresolvedCitationTags(ed.getHTML());
                                if (res.removed > 0) {
                                  ed.commands.setContent(res.html);
                                  const updatedDoc = ed.getJSON();
                                  setD((x) => ({ ...x, doc: updatedDoc }));
                                  const fresh = [...sectionsOf(updatedDoc).entries()].filter(([k, v]) => !isRefs(k) && v.trim()).map(([k, v]) => ({ title: titleOf(k), text: v }));
                                  setOrigReport(runOriginalityReport(fresh, loadLibrary(), d.ai));
                                  note(`Cleared ${res.removed} unresolved [citation needed] tag${res.removed === 1 ? "" : "s"}`);
                                }
                              }}
                            >
                              <i className="bi bi-eraser me-1" />Clear remaining tags
                            </button>
                          )}
                          {ed && countCitedKeys(ed.getText()) > 0 && (
                            <button type="button" className="btn btn-outline-danger btn-sm py-0 px-2" disabled={citeAuditBusy} onClick={async () => {
                              setCiteAuditBusy(true);
                              setCiteAuditProgress("Auditing citations against Source Library…");
                              setCiteAuditRemoved(null);
                              try {
                                const res = await auditAndCleanCitations(ed.getHTML(), loadLibrary(), {
                                  topic: d.plan.title || d.plan.question || active?.meta.title || "",
                                  onProgress: (label) => setCiteAuditProgress(label),
                                });
                                setCiteAuditRemoved(res.removed);
                                if (res.removed.length > 0) {
                                  ed.commands.setContent(res.html);
                                  const updatedDoc = ed.getJSON();
                                  setD((x) => ({ ...x, doc: updatedDoc }));
                                  const fresh = [...sectionsOf(updatedDoc).entries()].filter(([k, v]) => !isRefs(k) && v.trim()).map(([k, v]) => ({ title: titleOf(k), text: v }));
                                  setOrigReport(runOriginalityReport(fresh, loadLibrary(), d.ai));
                                  note(`Cleaned ${res.removed.length} off-topic/broken citation${res.removed.length === 1 ? "" : "s"} (${res.keptCount} kept) — flagged in yellow as [citation needed]`);
                                  logAgent("research", "Cleaned citations", `Removed ${res.removed.length} off-topic/broken citations, kept ${res.keptCount}`, "done", "research");
                                } else {
                                  note(`All ${res.keptCount} cited sources look on-topic and valid`);
                                }
                              } catch (e) {
                                note(e instanceof Error ? e.message : "Citation audit failed");
                              } finally {
                                setCiteAuditBusy(false);
                                setCiteAuditProgress("");
                              }
                            }}>
                              {citeAuditBusy ? <><span className="spinner-border spinner-border-sm me-1" aria-hidden="true" />Auditing…</> : <><i className="bi bi-shield-x me-1" />Clean citations</>}
                            </button>
                          )}
                          {origReport.blankCount > 0 && ed && (
                            <button type="button" className="btn btn-warning btn-sm py-0 px-2" onClick={() => {
                              const today = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
                              let screenedCount = 0;
                              let includedCount = 0;
                              let excludedCount = 0;
                              try {
                                const saved = JSON.parse(localStorage.getItem("nduvex-screening-v1") ?? "{}") as Record<string, { final?: string }>;
                                const rows = Object.values(saved);
                                screenedCount = rows.length;
                                includedCount = rows.filter((r) => r.final === "include").length;
                                excludedCount = rows.filter((r) => r.final === "exclude").length;
                              } catch { /* ignore */ }
                              const { html, filled } = fillKnownBlanksHtml(ed.getHTML(), {
                                dbCount: 7,
                                dbNames: "Europe PMC, PubMed, OpenAlex, Crossref, Semantic Scholar, ClinicalTrials.gov, and DOAJ",
                                searchDate: today,
                                libCount: loadLibrary().length,
                                screenedCount,
                                includedCount,
                                excludedCount,
                                population: active?.meta.population,
                                exposure: active?.meta.exposure,
                                outcome: active?.meta.outcome,
                              });
                              if (filled > 0) {
                                ed.commands.setContent(html);
                                const updatedDoc = ed.getJSON();
                                setD((x) => ({ ...x, doc: updatedDoc }));
                                const fresh = [...sectionsOf(updatedDoc).entries()].filter(([k, v]) => !isRefs(k) && v.trim()).map(([k, v]) => ({ title: titleOf(k), text: v }));
                                setOrigReport(runOriginalityReport(fresh, loadLibrary(), d.ai));
                                note(`Auto-filled ${filled} known blank${filled === 1 ? "" : "s"} from your workspace`);
                                logAgent("research", "Filled known blanks", `Replaced ${filled} placeholders using verified workspace facts`, "done", "research");
                              } else {
                                note("No auto-fillable blanks left — tap Review blanks to fill study-specific details");
                              }
                              setBlanksOpen(true);
                            }}>
                              <i className="bi bi-pencil-square me-1" />Fill blanks ({origReport.blankCount})
                            </button>
                          )}
                          {PROXY && ed && countHighlightedPlaceholders(ed.getText()) > 0 && (
                            <button type="button" className="btn btn-primary btn-sm py-0 px-2" disabled={!!fixAllBusy} onClick={async () => {
                              setFixAllBusy("blanks");
                              setFixAllProgress("Applying known workspace facts first…");
                              try {
                                const today = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
                                let screenedCount = 0;
                                let includedCount = 0;
                                let excludedCount = 0;
                                try {
                                  const saved = JSON.parse(localStorage.getItem("nduvex-screening-v1") ?? "{}") as Record<string, { final?: string }>;
                                  const rows = Object.values(saved);
                                  screenedCount = rows.length;
                                  includedCount = rows.filter((r) => r.final === "include").length;
                                  excludedCount = rows.filter((r) => r.final === "exclude").length;
                                } catch { /* ignore */ }
                                const step1 = fillKnownBlanksHtml(ed.getHTML(), {
                                  dbCount: 7,
                                  dbNames: "Europe PMC, PubMed, OpenAlex, Crossref, Semantic Scholar, ClinicalTrials.gov, and DOAJ",
                                  searchDate: today,
                                  libCount: loadLibrary().length,
                                  screenedCount,
                                  includedCount,
                                  excludedCount,
                                  population: active?.meta.population,
                                  exposure: active?.meta.exposure,
                                  outcome: active?.meta.outcome,
                                });
                                const libSummary = papers.map((p) => `[@${p.key}] ${p.title} (${p.year})`).join("\n").slice(0, 4500);
                                const res = await fillAllHighlightedWithAi(step1.html, {
                                  contextFacts: context(),
                                  librarySummary: libSummary,
                                  onProgress: (_d, _t, label) => setFixAllProgress(label),
                                });
                                setFixAllProgress("Running automatic self-correction check…");
                                const checked = await selfCorrectHtml(res.html, loadLibrary(), {
                                  topic: d.plan.title || d.plan.question || active?.meta.title || "",
                                  onProgress: (label) => setFixAllProgress(label),
                                });
                                ed.commands.setContent(checked.html);
                                const updatedDoc = ed.getJSON();
                                setD((x) => ({ ...x, doc: updatedDoc }));
                                if (checked.removedCitations.length) setCiteAuditRemoved(checked.removedCitations);
                                const fresh = [...sectionsOf(updatedDoc).entries()].filter(([k, v]) => !isRefs(k) && v.trim()).map(([k, v]) => ({ title: titleOf(k), text: v }));
                                setOrigReport(runOriginalityReport(fresh, loadLibrary(), d.ai));
                                note(`AI completed ${res.updatedBlocks} passage${res.updatedBlocks === 1 ? "" : "s"} · ${checked.summary}`);
                                logAgent("research", "AI filled blanks + self-corrected", `Updated ${res.updatedBlocks} passages (+${step1.filled} facts) · ${checked.summary}`, "done", "research");
                              } catch (e) {
                                note(e instanceof Error ? e.message : "AI blank filling failed");
                              } finally {
                                setFixAllBusy("");
                                setFixAllProgress("");
                              }
                            }}>
                              {fixAllBusy === "blanks" ? <><span className="spinner-border spinner-border-sm me-1" aria-hidden="true" />Filling…</> : <><i className="bi bi-stars me-1" />Fill all blanks with AI ({countHighlightedPlaceholders(ed.getText())})</>}
                            </button>
                          )}
                          <button type="button" className="btn-close btn-sm ms-auto" aria-label="Close originality check" onClick={() => setOrigOpen(false)} />
                        </div>
                        {fixAllBusy === "blanks" && fixAllProgress && (
                          <div className="text-primary mb-2"><span className="spinner-border spinner-border-sm me-1" aria-hidden="true" />{fixAllProgress}</div>
                        )}
                        {citeAuditBusy && citeAuditProgress && (
                          <div className="text-danger mb-2"><span className="spinner-border spinner-border-sm me-1" aria-hidden="true" />{citeAuditProgress}</div>
                        )}
                        {citeAuditRemoved && (
                          <div className={`alert ${citeAuditRemoved.length ? "alert-danger-subtle border-danger-subtle" : "alert-success-subtle border-success-subtle"} border py-2 px-2 mb-2`}>
                            <div className="d-flex align-items-center justify-content-between mb-1">
                              <strong>
                                {citeAuditRemoved.length
                                  ? `Removed ${citeAuditRemoved.length} off-topic / broken citation${citeAuditRemoved.length === 1 ? "" : "s"} (marked yellow as [citation needed]):`
                                  : "All cited sources passed topic & library verification."}
                              </strong>
                              <button type="button" className="btn-close btn-sm" aria-label="Close citation audit" onClick={() => setCiteAuditRemoved(null)} />
                            </div>
                            {citeAuditRemoved.length > 0 && (
                              <ul className="mb-0 ps-3" style={{ fontSize: ".76rem" }}>
                                {citeAuditRemoved.map((it) => (
                                  <li key={it.key}>
                                    <code>@{it.key}</code> — <span className="badge text-bg-light border text-uppercase me-1" style={{ fontSize: ".62rem" }}>{it.reason}</span>
                                    <span>{it.title}</span>
                                    {it.detail && <span className="text-body-secondary"> ({it.detail})</span>}
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        )}
                        {blanksOpen && ed && (() => {
                          const pending = extractPendingBlanks(ed.getText(), 15);
                          if (!pending.length) return null;
                          return (
                            <div className="alert alert-warning-subtle border border-warning-subtle py-2 px-2 mb-2">
                              <div className="d-flex align-items-center justify-content-between mb-1">
                                <strong>Remaining study-specific blanks (fill with your real values):</strong>
                                <button type="button" className="btn-close btn-sm" aria-label="Close blanks list" onClick={() => setBlanksOpen(false)} />
                              </div>
                              <div className="d-flex flex-column gap-2" style={{ maxHeight: 220, overflowY: "auto" }}>
                                {pending.map((b) => (
                                  <div key={b.id} className="d-flex flex-column gap-1">
                                    <div className="text-body-secondary" style={{ fontSize: ".74rem" }}>{b.context}</div>
                                    <div className="input-group input-group-sm">
                                      <input
                                        className="form-control"
                                        placeholder={`Replace ${b.token} with…`}
                                        value={blankDrafts[b.id] ?? ""}
                                        onChange={(e) => setBlankDrafts((prev) => ({ ...prev, [b.id]: e.target.value }))}
                                      />
                                      <button
                                        type="button"
                                        className="btn btn-primary"
                                        disabled={!(blankDrafts[b.id] ?? "").trim()}
                                        onClick={() => {
                                          const val = (blankDrafts[b.id] ?? "").trim();
                                          const res = applySingleReplacement(ed.getHTML(), b.token, val, { context: b.context });
                                          if (res.applied) {
                                            ed.commands.setContent(res.html);
                                            const updatedDoc = ed.getJSON();
                                            setD((x) => ({ ...x, doc: updatedDoc }));
                                            const fresh = [...sectionsOf(updatedDoc).entries()].filter(([k, v]) => !isRefs(k) && v.trim()).map(([k, v]) => ({ title: titleOf(k), text: v }));
                                            setOrigReport(runOriginalityReport(fresh, loadLibrary(), d.ai));
                                            setBlankDrafts((prev) => ({ ...prev, [b.id]: "" }));
                                            note(`Replaced ${b.token}`);
                                          }
                                        }}
                                      >
                                        Apply
                                      </button>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          );
                        })()}
                        <div className="d-flex flex-wrap gap-2 mb-2">
                          <span className={`badge ${origReport.libraryHits ? "text-bg-warning" : "text-bg-success-subtle text-success-emphasis"}`}>Library overlap: {origReport.libraryHits}</span>
                          <span className={`badge ${origReport.aiHits ? "text-bg-info" : "text-bg-success-subtle text-success-emphasis"}`}>AI draft overlap: {origReport.aiHits}</span>
                          <span className={`badge ${origReport.citationGroundingFlags ? "text-bg-danger" : "text-bg-success-subtle text-success-emphasis"}`}>Citation grounding flags: {origReport.citationGroundingFlags}</span>
                          <span className={`badge ${origReport.repeatHits ? "text-bg-warning" : "text-bg-success-subtle text-success-emphasis"}`}>Repeats: {origReport.repeatHits}</span>
                          <span className={`badge ${origReport.citationNeededCount ? "text-bg-secondary" : "text-bg-success-subtle text-success-emphasis"}`}>[citation needed]: {origReport.citationNeededCount}</span>
                          <span className={`badge ${origReport.blankCount ? "text-bg-warning" : "text-bg-success-subtle text-success-emphasis"}`} role="button" onClick={() => setBlanksOpen((v) => !v)}>[blank]: {origReport.blankCount}</span>
                          {origReport.uncitedNumericCount > 0 && <span className="badge text-bg-danger-subtle text-danger-emphasis">Uncited numbers: {origReport.uncitedNumericCount}</span>}
                          {PROXY && ed && origReport.hits.some((h) => h.kind !== "citation") && (
                            <button type="button" className="btn btn-primary btn-sm py-0 px-2 ms-auto" disabled={!!fixAllBusy} onClick={async () => {
                              setFixAllBusy("orig");
                              let html = ed.getHTML();
                              let count = 0;
                              const seen = new Set<string>();
                              const targets = origReport.hits.filter((h) => {
                                if (h.kind === "citation" || seen.has(h.sentence)) return false;
                                seen.add(h.sentence);
                                return true;
                              }).slice(0, 12);
                              try {
                                for (let i = 0; i < targets.length; i++) {
                                  const h = targets[i];
                                  setFixAllProgress(`Paraphrasing overlap ${i + 1}/${targets.length}…`);
                                  const rewritten = await paraphraseWithAi(h.sentence, h.note || "Paraphrase in original scholarly wording");
                                  const res = applySingleReplacement(html, h.sentence, rewritten);
                                  if (res.applied) { html = res.html; count++; }
                                }
                                if (count > 0) {
                                  ed.commands.setContent(html);
                                  const updatedDoc = ed.getJSON();
                                  setD((x) => ({ ...x, doc: updatedDoc }));
                                  const fresh = [...sectionsOf(updatedDoc).entries()].filter(([k, v]) => !isRefs(k) && v.trim()).map(([k, v]) => ({ title: titleOf(k), text: v }));
                                  setOrigReport(runOriginalityReport(fresh, loadLibrary(), d.ai));
                                  note(`Paraphrased ${count} flagged sentence${count === 1 ? "" : "s"}`);
                                  logAgent("research", "Fix all originality overlaps (AI)", `Paraphrased ${count} of ${targets.length} flagged sentences`, "done", "research");
                                } else {
                                  note("No exact sentences could be auto-replaced");
                                }
                              } catch (e) {
                                note(e instanceof Error ? e.message : "Batch paraphrase failed");
                              } finally {
                                setFixAllBusy("");
                                setFixAllProgress("");
                              }
                            }}>
                              {fixAllBusy === "orig" ? <><span className="spinner-border spinner-border-sm me-1" aria-hidden="true" />Fixing…</> : <><i className="bi bi-stars me-1" />Fix all with AI</>}
                            </button>
                          )}
                        </div>
                        {(liveOrigProgress || citeFillProgress || (fixAllBusy === "orig" && fixAllProgress)) && (
                          <div className="text-primary mb-2"><span className="spinner-border spinner-border-sm me-1" aria-hidden="true" />{citeFillProgress || liveOrigProgress || fixAllProgress}</div>
                        )}
                        {citeFills && citeFills.length > 0 && (
                          <div className="alert alert-success-subtle border border-success-subtle py-1 px-2 mb-2">
                            <div className="fw-semibold mb-1">Verified citations added to your library &amp; manuscript (review each claim):</div>
                            <ul className="mb-0 ps-3">
                              {citeFills.map((cf, i) => (
                                <li key={i}>
                                  <code>@{cf.key}</code> ({cf.paper.source} {cf.paper.year}): {cf.paper.title}
                                  {cf.paper.doi && <> · <a href={`https://doi.org/${encodeURIComponent(cf.paper.doi)}`} target="_blank" rel="noopener noreferrer">DOI</a></>}
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {origReport.hits.length === 0 ? (
                          <div className="text-success">Clean evidence check against your Source Library, saved AI drafts, and explicit citations.</div>
                        ) : (
                          <ul className="mb-0 ps-3" style={{ maxHeight: 220, overflowY: "auto" }}>
                            {origReport.hits.slice(0, 20).map((h, i) => {
                              const fkey = `orig_${i}`;
                              return (
                                <li key={i} className="mb-2">
                                  <span className={`badge me-1 ${h.kind === "library" ? "text-bg-warning" : h.kind === "ai" ? "text-bg-info" : "text-bg-danger"}`}>
                                    {h.kind === "library" ? `Library @${h.source?.key}` : h.kind === "ai" ? "AI draft" : h.kind === "repeat" ? "Repeated" : "Citation check"}
                                  </span>
                                  <strong>{h.section}:</strong> {h.sentence.slice(0, 140)}{h.sentence.length > 140 ? "…" : ""}
                                  {h.matchedPhrase && <span className="d-block text-warning-emphasis" style={{ fontSize: ".74rem" }}>Verbatim match: “{h.matchedPhrase}”</span>}
                                  {h.note && <span className="d-block text-body-secondary" style={{ fontSize: ".74rem" }}>{h.note}</span>}
                                  <div className="d-flex flex-wrap gap-1 mt-1">
                                    {PROXY && ed && h.kind !== "citation" && (
                                      <button type="button" className="btn btn-outline-primary btn-sm py-0 px-2" style={{ fontSize: ".72rem" }} disabled={fixingKey === fkey} onClick={async () => {
                                        setFixingKey(fkey);
                                        try {
                                          const rewritten = await paraphraseWithAi(h.sentence, h.note || "Paraphrase in original scholarly wording");
                                          const res = applySingleReplacement(ed.getHTML(), h.sentence, rewritten);
                                          if (res.applied) {
                                            ed.commands.setContent(res.html);
                                            const updatedDoc = ed.getJSON();
                                            setD((x) => ({ ...x, doc: updatedDoc }));
                                            const fresh = [...sectionsOf(updatedDoc).entries()].filter(([k, v]) => !isRefs(k) && v.trim()).map(([k, v]) => ({ title: titleOf(k), text: v }));
                                            setOrigReport(runOriginalityReport(fresh, loadLibrary(), d.ai));
                                            note("Paraphrased flagged sentence in editor");
                                            logAgent("research", "AI fixed originality overlap", `Rewrote flagged sentence in ${h.section}`, "done", "research");
                                          } else {
                                            note("Could not match full sentence automatically — tap Edit manually");
                                          }
                                        } catch (e) {
                                          note(e instanceof Error ? e.message : "Paraphrase failed");
                                        } finally {
                                          setFixingKey("");
                                        }
                                      }}>
                                        {fixingKey === fkey ? "Rewriting…" : <><i className="bi bi-stars me-1" />Fix with AI</>}
                                      </button>
                                    )}
                                    <button type="button" className="btn btn-outline-secondary btn-sm py-0 px-2" style={{ fontSize: ".72rem" }} onClick={() => go(h.section)}>
                                      <i className="bi bi-pencil me-1" />Edit manually
                                    </button>
                                  </div>
                                </li>
                              );
                            })}
                          </ul>
                        )}
                        {liveOrigErr && <div className="alert alert-danger py-1 px-2 mt-2 mb-0">{liveOrigErr}</div>}
                        {liveOrigMeta && liveOrigHits && (
                          <div className="border-top mt-2 pt-2">
                            <div className="d-flex flex-wrap align-items-center gap-2 mb-1">
                              <span className="fw-semibold">
                                Live 7-database evidence check ({liveOrigMeta.checkedSentences} informative sentences vs {liveOrigMeta.papersCompared} retrieved papers)
                              </span>
                              {PROXY && ed && liveOrigHits.length > 0 && (
                                <button type="button" className="btn btn-primary btn-sm py-0 px-2 ms-auto" disabled={!!fixAllBusy} onClick={async () => {
                                  setFixAllBusy("live");
                                  let html = ed.getHTML();
                                  let count = 0;
                                  const fixedIdx = new Set<number>();
                                  try {
                                    for (let i = 0; i < liveOrigHits.length; i++) {
                                      const lh = liveOrigHits[i];
                                      setFixAllProgress(`Rewriting live match ${i + 1}/${liveOrigHits.length}…`);
                                      const rewritten = await paraphraseWithAi(lh.sentence, `Reduce overlap with “${lh.matchedTitle}” (${lh.matchedPhrase || lh.sharedTerms.join(", ")})`);
                                      const res = applySingleReplacement(html, lh.sentence, rewritten);
                                      if (res.applied) { html = res.html; count++; fixedIdx.add(i); }
                                    }
                                    if (count > 0) {
                                      ed.commands.setContent(html);
                                      setD((x) => ({ ...x, doc: ed.getJSON() }));
                                      setLiveOrigHits((prev) => prev ? prev.filter((_, idx) => !fixedIdx.has(idx)) : prev);
                                      note(`Paraphrased ${count} live match${count === 1 ? "" : "es"}`);
                                      logAgent("research", "Fix all live originality matches (AI)", `Paraphrased ${count} of ${liveOrigHits.length} live 7-DB matches`, "done", "research");
                                    } else {
                                      note("No exact sentences could be auto-replaced");
                                    }
                                  } catch (e) {
                                    note(e instanceof Error ? e.message : "Batch live rewrite failed");
                                  } finally {
                                    setFixAllBusy("");
                                    setFixAllProgress("");
                                  }
                                }}>
                                  {fixAllBusy === "live" ? <><span className="spinner-border spinner-border-sm me-1" aria-hidden="true" />Fixing…</> : <><i className="bi bi-stars me-1" />Fix all with AI</>}
                                </button>
                              )}
                            </div>
                            {fixAllBusy === "live" && fixAllProgress && (
                              <div className="text-primary mb-2"><span className="spinner-border spinner-border-sm me-1" aria-hidden="true" />{fixAllProgress}</div>
                            )}
                            {liveOrigHits.length === 0 ? (
                              <div className="text-success">No verbatim or high lexical-overlap matches found across the retrieved literature.</div>
                            ) : (
                              <ul className="mb-0 ps-3" style={{ maxHeight: 220, overflowY: "auto" }}>
                                {liveOrigHits.map((lh, i) => {
                                  const fkey = `live_${i}`;
                                  return (
                                    <li key={i} className="mb-2">
                                      <span className={`badge me-1 ${lh.matchType === "verbatim" ? "text-bg-warning" : "text-bg-info"}`}>
                                        {lh.overlapPct}% {lh.matchType}
                                      </span>
                                      <span className="badge text-bg-light border me-1">{lh.matchedSource}{lh.year ? ` ${lh.year}` : ""}</span>
                                      <strong>{lh.section}:</strong>{" "}
                                      {lh.matchedUrl ? <a href={lh.matchedUrl} target="_blank" rel="noopener noreferrer">{lh.matchedTitle}</a> : lh.matchedTitle}
                                      {lh.matchedPhrase ? (
                                        <span className="d-block text-body-secondary" style={{ fontSize: ".74rem" }}>Verbatim overlap: “{lh.matchedPhrase}”</span>
                                      ) : (
                                        <span className="d-block text-body-secondary" style={{ fontSize: ".74rem" }}>Shared key terms: {lh.sharedTerms.join(", ")}</span>
                                      )}
                                      <div className="d-flex flex-wrap gap-1 mt-1">
                                        {PROXY && ed && (
                                          <button type="button" className="btn btn-outline-primary btn-sm py-0 px-2" style={{ fontSize: ".72rem" }} disabled={fixingKey === fkey} onClick={async () => {
                                            setFixingKey(fkey);
                                            try {
                                              const rewritten = await paraphraseWithAi(lh.sentence, `Reduce overlap with “${lh.matchedTitle}” (${lh.matchedPhrase || lh.sharedTerms.join(", ")})`);
                                              const res = applySingleReplacement(ed.getHTML(), lh.sentence, rewritten);
                                              if (res.applied) {
                                                ed.commands.setContent(res.html);
                                                setD((x) => ({ ...x, doc: ed.getJSON() }));
                                                setLiveOrigHits((prev) => prev ? prev.filter((_, idx) => idx !== i) : prev);
                                                note("Paraphrased sentence in editor");
                                                logAgent("research", "AI fixed live originality match", `Rewrote overlapping sentence in ${lh.section}`, "done", "research");
                                              } else {
                                                note("Could not locate exact sentence — tap Edit manually");
                                              }
                                            } catch (e) {
                                              note(e instanceof Error ? e.message : "Paraphrase failed");
                                            } finally {
                                              setFixingKey("");
                                            }
                                          }}>
                                            {fixingKey === fkey ? "Rewriting…" : <><i className="bi bi-stars me-1" />Fix with AI</>}
                                          </button>
                                        )}
                                        <button type="button" className="btn btn-outline-secondary btn-sm py-0 px-2" style={{ fontSize: ".72rem" }} onClick={() => go(lh.section)}>
                                          <i className="bi bi-pencil me-1" />Edit manually
                                        </button>
                                      </div>
                                    </li>
                                  );
                                })}
                              </ul>
                            )}
                            {liveOrigCritique && (
                              <div className="alert alert-light border mt-2 mb-0 py-2 px-2">
                                <div className="fw-semibold mb-1"><i className="bi bi-stars text-primary me-1" />AI Evidence-Grounded Review</div>
                                <MarkdownLite text={liveOrigCritique} />
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
                <AnimatePresence>
                  {all && PROXY && <WriteAll key="all" parts={leaves} refOf={ref} label={label} secs={secs} context={context} outline={outlineText(d.outline)} papers={papersText} hasPapers={papers.length > 0} system={(p) => sectionSystem(p, "draft")}
                    earlier={(title) => /discussion|conclusion|abstract/i.test(title)} lit={(title) => LIT.test(title)} sentKeys={sentKeys}
                    current={() => sectionsOf(ed?.getJSON() ?? null)} onSection={(title, text) => put(title, text, "replace")}
                    onBeforeStart={async () => {
                      if (!ed) return null;
                      let hasFigure = false;
                      ed.state.doc.descendants((n) => { if (n.type.name === "figure") hasFigure = true; });
                      if (hasFigure && d.plan.results.trim()) return null;
                      const syn = await runAutoSynthesis({ silent: true });
                      if (!syn) return null;
                      return [
                        `Verified ${syn.designLabel} Methods & Reporting Framework:\n${syn.methodsComplianceNote}`,
                        `Verified ${syn.designLabel} Results & Evidence Summary (use these exact real counts/facts):\n${syn.resultsNotesText}`,
                        syn.keywordsLine ? `Suggested Keywords: ${syn.keywordsLine}` : "",
                      ].filter(Boolean).join("\n\n");
                    }}
                    onDone={async () => {
                      if (!ed) return;
                      try {
                        const lib2 = loadLibrary();
                        const topic = d.plan.title || d.plan.question || active?.meta.title || "";
                        // Guarantee all necessary Tables & Figures from Analyse Studio / Auto-Synthesize are embedded in Results regardless of study type.
                        let hasFigure = false;
                        let hasTable = false;
                        ed.state.doc.descendants((n) => {
                          if (n.type.name === "figure") hasFigure = true;
                          if (n.type.name === "table") hasTable = true;
                        });
                        if ((!hasFigure || !hasTable) && (assets.length > 0 || lib2.length > 0)) {
                          const syn = await runAutonomousSynthesis(lib2, topic, {
                            designKey: t.key,
                            designName: t.name,
                            guideline: t.guideline,
                            assets,
                            meta: active?.meta,
                            autoExpand: false,
                          });
                          const { fillSection, findSection } = await editorTools();
                          const targetSec = findSection(ed, "Study selection and characteristics")
                            ? "Study selection and characteristics"
                            : findSection(ed, "Participants")
                              ? "Participants"
                              : "Results";
                          if (!hasTable && syn.table1Html) {
                            fillSection(ed, targetSec, syn.table1Html, "append");
                          }
                          if (!hasFigure && syn.prismaSvgDataUrl) {
                            const secAfter = findSection(ed, targetSec);
                            const insertPos = secAfter ? secAfter.to : ed.state.doc.content.size;
                            ed.chain().focus().insertContentAt(insertPos, {
                              type: "figure",
                              attrs: { src: syn.prismaSvgDataUrl, caption: syn.figureCaption, widthMm: 155 },
                            }).run();
                            for (const ef of syn.extraFigures.slice(0, 3)) {
                              const curSec = findSection(ed, targetSec);
                              const pos = curSec ? curSec.to : ed.state.doc.content.size;
                              ed.chain().focus().insertContentAt(pos, {
                                type: "figure",
                                attrs: { src: ef.src, caption: ef.caption, widthMm: ef.widthMm ?? 150 },
                              }).run();
                            }
                          }
                        }
                        const checked = await selfCorrectHtml(ed.getHTML(), lib2, { topic });
                        const cleaned = await autoFixPeerReviewHtml(checked.html, lib2, topic, gramLang === "en-GB" ? "UK" : "US");
                        ed.commands.setContent(cleaned.html);
                        setD((x) => ({ ...x, doc: ed.getJSON() }));
                        if (checked.removedCitations.length) setCiteAuditRemoved(checked.removedCitations);
                        await refreshRefs();
                        note(`${checked.summary} · Tables, Figures & QA applied`);
                        logAgent("research", "Autonomous post-draft QA", `${checked.summary}; embedded Tables & Figures; removed ${cleaned.notesRemoved} draft notes`, "done", "research");
                      } catch { /* non-fatal */ }
                    }}
                    onClose={() => setAll(false)} />}
                </AnimatePresence>
                <AnimatePresence>
                  {citing && (
                    <motion.div className="card shadow-sm mb-2 ms-cite" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}>
                      <div className="card-body p-2">
                        <div className="d-flex gap-2 mb-2">
                          <input className="form-control form-control-sm" placeholder="Find a paper in your library by author, title or year" aria-label="Find a paper to cite" value={find} onChange={(e) => setFind(e.target.value)} autoFocus />
                          <button type="button" className="btn-close" aria-label="Close" onClick={() => setCiting(false)} />
                        </div>
                        {lib.length === 0 ? <p className="small text-body-secondary mb-0">Your library is empty. Add papers in the Library tab, then cite them here.</p> : (
                          <div className="list-group list-group-flush ms-cite-list">
                            {lib.filter((p) => !find.trim() || `${p.key} ${p.title} ${p.authors.map((a) => a.family).join(" ")} ${p.year} ${(p.tags ?? []).join(" ")}`.toLowerCase().includes(find.trim().toLowerCase())).slice(0, 50).map((p) => (
                              <div key={p.id} className="list-group-item d-flex align-items-center justify-content-between gap-2 small py-1">
                                <button type="button" className="btn btn-link btn-sm text-start text-decoration-none text-body p-0 flex-grow-1" onClick={() => cite(p.key)} title="Insert in-text citation AND sync formatted reference">
                                  <span className="badge text-bg-primary me-2">@{p.key}</span>{p.authors[0]?.family ?? p.group ?? ""} {p.year} · {p.title}
                                </button>
                                <button type="button" className="btn btn-outline-secondary btn-sm py-0 px-2 flex-shrink-0" onClick={() => void insertRefOnly(p)} title="Insert formatted reference directly into References section">
                                  + Ref only
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
                {peerReport && (
                  <div className={`alert ${peerReport.score >= 90 ? "alert-success" : peerReport.score >= 70 ? "alert-warning" : "alert-danger"} py-2 px-3 mb-2 small`}>
                    <div className="d-flex flex-wrap align-items-center justify-content-between gap-2">
                      <strong>
                        <i className="bi bi-award-fill me-1" />
                        NDUVEX Journal Peer Review: {peerReport.score}/100 — {peerReport.verdict}
                      </strong>
                      <div className="d-flex gap-1">
                        {peerReport.findings.some((f) => f.autoFixable) && (
                          <button type="button" className="btn btn-sm btn-primary py-0" disabled={peerBusy} onClick={() => void fixPeerReview()}>
                            <i className={`bi ${peerBusy ? "bi-hourglass-split" : "bi-magic"} me-1`} />{peerBusy ? (peerFixStep || "Fixing…") : "Auto-Fix All Issues"}
                          </button>
                        )}
                        <button type="button" className="btn-close btn-sm" aria-label="Dismiss peer review" onClick={() => { setPeerReport(null); setPeerFixLog(null); }} />
                      </div>
                    </div>
                    {peerReport.editorialStages?.length > 0 && (
                      <div className="row g-1 mt-2">
                        {peerReport.editorialStages.map((st, idx) => (
                          <div key={st.agent} className="col-12 col-md-6">
                            <div className="d-flex align-items-start gap-2 p-2 rounded border bg-white bg-opacity-75 h-100">
                              <span
                                className={`badge flex-shrink-0 mt-1 ${st.status === "pass" ? "text-bg-success" : st.status === "minor" ? "text-bg-warning" : "text-bg-danger"}`}
                                style={{ fontSize: "0.65rem" }}
                              >
                                {idx + 1}. {st.status.toUpperCase()}
                              </span>
                              <div className="min-w-0">
                                <div className="fw-semibold text-body" style={{ fontSize: "0.78rem" }}>{st.agent}</div>
                                <div className="text-body-secondary" style={{ fontSize: "0.71rem" }}>{st.summary}</div>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                    {peerFixStep && (
                      <div className="mt-2 px-2 py-1 rounded bg-white bg-opacity-75 text-primary fw-semibold">
                        <span className="spinner-border spinner-border-sm me-2" aria-hidden="true" />
                        {peerFixStep}
                      </div>
                    )}
                    {peerFixLog && !peerBusy && (
                      <div className="mt-2 p-2 rounded border border-success-subtle bg-success-subtle text-success-emphasis">
                        <div className="fw-semibold">
                          <i className="bi bi-check-circle-fill me-1" />
                          Applied directly to your live paper ({peerFixLog.before}/100 → {peerFixLog.after}/100):
                        </div>
                        <ul className="mb-0 mt-1 ps-3">
                          {peerFixLog.items.map((item, i) => <li key={i}>{item}</li>)}
                        </ul>
                      </div>
                    )}
                    {peerReport.findings.length === 0 ? (
                      <div className="mt-1">No leaked draft notes, spelling inconsistencies, off-topic citations, or reference mismatches detected.</div>
                    ) : (
                      <ul className="mb-0 mt-1 ps-3">
                        {peerReport.findings.map((f, idx) => (
                          <li key={idx}>
                            <span className={`badge me-1 ${f.severity === "error" ? "text-bg-danger" : "text-bg-secondary"}`}>{f.category.replace("_", " ")}</span>
                            {f.message}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
                {refAudit && (
                  <div className={`alert ${refAudit.ok ? "alert-success" : "alert-warning"} py-2 px-3 mb-2 small`}>
                    <div className="d-flex flex-wrap align-items-center justify-content-between gap-2">
                      <strong>
                        <i className={`bi ${refAudit.ok ? "bi-patch-check-fill" : "bi-exclamation-triangle-fill"} me-1`} />
                        {refAudit.ok
                          ? `Citations & References Verified (${refAudit.citedCount} cited, ${refAudit.styleName})`
                          : `Reference Audit: ${refAudit.issues.length} issue${refAudit.issues.length > 1 ? "s" : ""} detected (${refAudit.styleName})`}
                      </strong>
                      <div className="d-flex gap-1">
                        {!refAudit.ok && (
                          <button type="button" className="btn btn-sm btn-primary py-0" onClick={() => void refreshRefs()}>
                            <i className="bi bi-magic me-1" />Auto-Fix &amp; Arrange References
                          </button>
                        )}
                        <button type="button" className="btn-close btn-sm" aria-label="Dismiss reference audit" onClick={() => setRefAudit(null)} />
                      </div>
                    </div>
                    {refAudit.issues.length > 0 && (
                      <ul className="mb-1 mt-1 ps-3">
                        {refAudit.issues.map((iss, idx) => <li key={idx}>{iss.message}</li>)}
                      </ul>
                    )}
                    {refAudit.aiSummary && <div className="mt-1 text-body-secondary"><i className="bi bi-robot me-1" />{refAudit.aiSummary}</div>}
                  </div>
                )}
                <Suspense fallback={<div className="wd-loading text-center p-5"><span className="spinner-border text-primary" aria-hidden="true" /><div className="small mt-2">Opening the editor</div></div>}>
                  <DocEditor
                    content={d.doc}
                    onChange={(doc) => setD((x) => ({ ...x, doc }))}
                    onReady={setEd}
                    onCite={() => { setLib(loadLibrary()); setCiting((x) => !x); }}
                    onArrangeRefs={() => void refreshRefs()}
                    onAuditRefs={() => void runRefAudit()}
                    auditingRefs={auditingRefs}
                    citationStyle={d.style}
                    onCitationStyleChange={(s) => changeStyle(s as Style)}
                  />
                </Suspense>
                <p className="small text-body-secondary mt-2 mb-0"><i className="bi bi-lock-fill me-1" />The paper stays in this browser. Citations stay as [@key] while you write and become {STYLES.find((s) => s.key === d.style)!.name} citations, with the reference list, when you export. Read every AI draft against your own results and papers, rewrite it in your own words, and declare AI use.</p>
              </div>
            </div>
          )}
        </motion.div>
      </AnimatePresence>
      {printing && createPortal(<div className="ms-print wd-print" aria-hidden="true"><style>{"@page{size:A4;margin:22mm 20mm}"}</style><div dangerouslySetInnerHTML={{ __html: printing }} /></div>, document.body)}
    </div>
  );
}

/** The outline as a list to rename, re-order, nest, add to and remove from, with what each part should cover. */
function OutlineEditor({ outline, onChange, onStepByStep, onAllAtOnce, hasDoc, onRebuild }: { outline: Part[]; onChange: (o: Part[]) => void; onStepByStep: () => void; onAllAtOnce: () => void; hasDoc: boolean; onRebuild: () => void }) {
  const set = (i: number, p: Partial<Part>) => onChange(outline.map((x, k) => (k === i ? { ...x, ...p } : x)));
  const move = (i: number, by: number) => { const o = [...outline]; const [x] = o.splice(i, 1); o.splice(Math.max(0, Math.min(o.length, i + by)), 0, x); onChange(o); };
  return (
    <div className="card shadow-sm">
      <div className="card-body">
        <h2 className="h6 fw-bold mb-1">2. Outline (table of contents)</h2>
        <p className="small text-body-secondary mb-3">Rename, re-order and nest sections, and say what each should cover. These points guide the writing.</p>
        <div className="d-flex flex-column gap-2">
          <AnimatePresence initial={false}>
            {outline.map((p, i) => (
              <motion.div key={p.id} layout className={`wd-part${p.level === 2 ? " sub" : ""}`} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0 }}>
                <div className="d-flex gap-1 align-items-center">
                  <span className="wd-part-n small text-body-secondary">{outline.slice(0, i + 1).filter((x) => x.level === 1).length}{p.level === 2 ? `.${i - outline.slice(0, i).map((x) => x.level).lastIndexOf(1)}` : ""}</span>
                  <input className="form-control form-control-sm fw-semibold" aria-label="Section heading" value={p.title} onChange={(e) => set(i, { title: e.target.value })} />
                  <button type="button" className="btn btn-sm btn-light" title={p.level === 1 ? "Make it a sub-section" : "Make it a main section"} aria-label={p.level === 1 ? "Indent" : "Outdent"} onClick={() => set(i, { level: p.level === 1 ? 2 : 1 })} disabled={i === 0 && p.level === 1}><i className={`bi ${p.level === 1 ? "bi-text-indent-left" : "bi-text-indent-right"}`} /></button>
                  <button type="button" className="btn btn-sm btn-light" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}><i className="bi bi-arrow-up" /></button>
                  <button type="button" className="btn btn-sm btn-light" aria-label="Move down" disabled={i === outline.length - 1} onClick={() => move(i, 1)}><i className="bi bi-arrow-down" /></button>
                  <button type="button" className="btn btn-sm btn-light text-danger" aria-label="Remove section" onClick={() => onChange(outline.filter((_, k) => k !== i))}><i className="bi bi-x-lg" /></button>
                </div>
                <textarea className="form-control form-control-sm mt-1 wd-part-points" rows={Math.min(4, Math.max(1, p.points.split("\n").length))} aria-label={`What ${p.title} should cover`} placeholder="What this part should cover" value={p.points} onChange={(e) => set(i, { points: e.target.value })} />
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
        <button type="button" className="btn btn-link btn-sm mt-2 p-0" onClick={() => onChange([...outline, { id: partId(), title: "New section", level: 1, points: "" }])}><i className="bi bi-plus-circle me-1" />Add a section</button>
        <hr />
        <h3 className="h6 fw-bold mb-2">3. How do you want to write?</h3>
        <div className="row g-2">
          <div className="col-md-6">
            <button type="button" className="wd-mode" onClick={onStepByStep} disabled={!outline.length}>
              <i className="bi bi-signpost-split fs-4 text-primary" /><span className="fw-semibold">Step by step</span>
              <span className="small text-body-secondary">Work through the literature review, methods, analysis and the rest one section at a time: write it yourself, or ask AI to draft or improve each one.</span>
            </button>
          </div>
          <div className="col-md-6">
            <button type="button" className="wd-mode" onClick={onAllAtOnce} disabled={!outline.length || !PROXY}>
              <i className="bi bi-magic fs-4 text-primary" /><span className="fw-semibold">AI writes every section</span>
              <span className="small text-body-secondary">From the introduction to the conclusion, then the abstract, with references from your library. You review what is sent first, and then edit the whole draft.</span>
            </button>
          </div>
        </div>
        {hasDoc && <button type="button" className="btn btn-link btn-sm mt-2 p-0 text-danger" onClick={() => { if (confirm("Replace the document with empty sections from this outline?")) onRebuild(); }}>Start the document again from this outline</button>}
      </div>
    </div>
  );
}

type WAProps = {
  parts: Part[]; refOf: (p: Part) => string; label: (p: Part) => string; secs: Map<string, string>; context: () => string; outline: string; papers: () => string; hasPapers: boolean; sentKeys: Set<string>;
  system: (p: Part) => string; earlier: (title: string) => boolean; lit: (title: string) => boolean;
  current: () => Map<string, string>; onSection: (title: string, text: string) => Promise<void>; onBeforeStart?: () => Promise<string | null>; onDone?: () => Promise<void>; onClose: () => void;
};
/** Drafting every section in turn. The researcher sees what is sent first; each section lands in the document as it is written. */
function WriteAll({ parts, refOf, label, secs, context, outline, papers, hasPapers, sentKeys, system, earlier, lit, current, onSection, onBeforeStart, onDone, onClose }: WAProps) {
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs);
  const [shared, setShared] = useState(() => `${context()}\n\nOutline of the paper:\n${outline}`);
  const [refs, setRefs] = useState(papers);
  const [over, setOver] = useState(false);
  const [checked, setChecked] = useState(false);
  const [state, setState] = useState<Record<string, "wait" | "run" | "done" | "skip" | "error">>({});
  const [live, setLive] = useState("");
  const [err, setErr] = useState("");
  const [running, setRunning] = useState(false);
  const stop = useRef<AbortController | null>(null);
  useEffect(() => () => stop.current?.abort(), []);
  const hints = personalHints(`${shared}\n${refs}`);
  const todo = parts.filter((p) => over || !(secs.get(refOf(p)) ?? "").trim());
  const update = (p: Partial<Prefs>) => setPrefs((x) => { const n = { ...x, ...p }; savePrefs(n); return n; });
  const run = async () => {
    const ac = (stop.current = new AbortController());
    setRunning(true); setErr("");
    setState(Object.fromEntries(parts.map((p) => [p.id, todo.includes(p) ? "wait" : "skip"])));
    let sharedContext = shared;
    if (onBeforeStart) {
      setLive("Running autonomous study synthesis (counting, screening, Figure 1 & Table 1)…");
      try {
        const extra = await onBeforeStart();
        if (extra) sharedContext = `${shared}\n\n${extra}`;
      } catch { /* non-fatal */ }
    }
    let completed = 0;
    for (const p of todo) {
      if (ac.signal.aborted) break;
      setState((s) => ({ ...s, [p.id]: "run" })); setLive("");
      const now = current();
      const user = [sharedContext, `Section to write: ${label(p)}${p.points.trim() ? `\nWhat it should cover:\n${p.points.trim()}` : ""}`,
        earlier(p.title) ? `The paper so far, for consistency:\n${[...now].filter(([k, v]) => k !== refOf(p) && v.trim() && !isRefs(k)).map(([k, v]) => `${k.replace(/#\d+$/, "")}:\n${v}`).join("\n\n").slice(0, 8000)}` : "",
        lit(p.title) ? refs : ""].filter(Boolean).join("\n\n");
      try {
        const text = await ask({ system: `${BASE_RULES}\n\nTask: ${system(p)}`, user, prefs, signal: ac.signal, onText: setLive });
        const bad = keysIn(text).filter((k) => !sentKeys.has(k));
        // A citation to a paper that was not sent is turned into a blank, never kept.
        const safe = bad.length ? text.replace(/\[@[^\]]*\]/g, (m) => (keysIn(m).some((k) => !sentKeys.has(k)) ? "[citation needed]" : m)) : text;
        await onSection(refOf(p), safe);
        addLog({ at: new Date().toISOString(), studio: "Research", task: `writer all ${p.title}`, model: prefs.model, sent: user.length, outcome: "put in the document" });
        setState((s) => ({ ...s, [p.id]: "done" }));
        completed++;
      } catch (e) {
        if ((e as Error).name === "AbortError") { setState((s) => ({ ...s, [p.id]: "wait" })); break; }
        setState((s) => ({ ...s, [p.id]: "error" }));
        setErr(e instanceof AiError ? e.message : "Something went wrong.");
        break;
      }
    }
    if (completed > 0 && !ac.signal.aborted) {
      setLive("Running automatic agentic self-correction pass…");
      await onDone?.();
    }
    setRunning(false); setLive("");
  };
  const done = Object.values(state).filter((x) => x === "done").length;
  return (
    <motion.div className="card shadow-sm mb-2 ai-card" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}>
      <div className="card-header d-flex align-items-center gap-2">
        <i className="bi bi-magic text-primary" /><span className="fw-semibold small">AI writes the whole paper</span>
        <span className="badge rounded-pill text-bg-light border">You review everything</span>
        <button type="button" className="btn-close ms-auto" aria-label="Close" onClick={() => { stop.current?.abort(); onClose(); }} />
      </div>
      <div className="card-body">
        {!prefs.consent && (
          <div className="ai-setup mb-3">
            <div className="form-check">
              <input className="form-check-input" type="checkbox" id="wa-ok" checked={prefs.consent} onChange={(e) => update({ consent: e.target.checked })} />
              <label className="form-check-label small" htmlFor="wa-ok">I understand that only the text I review and approve is sent to the external AI assist service. I will not send names, contacts or other identifiers, and I will check what my ethics approval and data protection law allow.</label>
            </div>
          </div>
        )}
        <div className="small mb-2">{todo.length} section{todo.length === 1 ? "" : "s"} to write, one request each, in this order: {todo.map(label).join(", ") || "none (all have text)"}.</div>
        <div className="form-check form-switch small mb-2"><input id="wa-over" className="form-check-input" type="checkbox" checked={over} disabled={running} onChange={(e) => setOver(e.target.checked)} /><label className="form-check-label" htmlFor="wa-over">Also rewrite sections that already have text</label></div>
        {!running && done === 0 && <>
          <label className="small fw-semibold" htmlFor="wa-shared">Sent with every section (edit or cut anything)</label>
          <textarea id="wa-shared" className="form-control form-control-sm font-monospace ai-payload mb-2" rows={6} value={shared} onChange={(e) => { setShared(e.target.value); setChecked(false); }} />
          <label className="small fw-semibold" htmlFor="wa-refs">Sent with the introduction, discussion, conclusion and abstract{hasPapers ? "" : " (no papers chosen)"}</label>
          <textarea id="wa-refs" className="form-control form-control-sm font-monospace ai-payload" rows={4} value={refs} onChange={(e) => { setRefs(e.target.value); setChecked(false); }} />
          <div className="small text-body-secondary mt-1">Each request also carries that section's outline points, and the discussion, conclusion and abstract carry the text written before them.</div>
          {hints.length > 0 && (
            <div className="alert alert-warning small py-2 mt-2 mb-0" role="alert"><i className="bi bi-shield-exclamation me-1" />This may contain a {hints.join(", ")}. Remove personal details before sending.
              <div className="form-check mt-1 mb-0"><input className="form-check-input" type="checkbox" id="wa-chk" checked={checked} onChange={(e) => setChecked(e.target.checked)} /><label className="form-check-label" htmlFor="wa-chk">I have checked: nothing here identifies a person.</label></div>
            </div>
          )}
        </>}
        {Object.keys(state).length > 0 && (
          <ul className="list-unstyled small my-2 wd-progress">
            {parts.filter((p) => state[p.id] && state[p.id] !== "skip").map((p) => (
              <li key={p.id}>{state[p.id] === "done" ? <i className="bi bi-check-circle-fill text-success me-2" /> : state[p.id] === "run" ? <span className="spinner-border spinner-border-sm text-primary me-2" aria-hidden="true" /> : state[p.id] === "error" ? <i className="bi bi-x-circle-fill text-danger me-2" /> : <i className="bi bi-circle text-body-secondary me-2" />}{label(p)}</li>
            ))}
          </ul>
        )}
        {running && live && <div className="ai-reply small wd-live" aria-live="polite">{live.slice(-700)}</div>}
        {err && <div className="alert alert-danger small py-2 mt-2 mb-0" role="alert"><i className="bi bi-x-circle me-1" />{err}</div>}
        {!running && done > 0 && <div className="small text-success mt-2" role="status"><i className="bi bi-check2 me-1" />{done} section{done > 1 ? "s" : ""} drafted in the document. Read each one, fill the [blanks], check every number and citation, and rewrite in your own words.</div>}
        <div className="d-flex flex-wrap gap-2 align-items-center mt-2">
          <select className="form-select form-select-sm w-auto" aria-label="AI model" value={prefs.model} disabled={running} onChange={(e) => update({ model: e.target.value as Model })}>
            {MODELS.map((m) => <option key={m.key} value={m.key}>{m.name} · {m.note}</option>)}
          </select>
          {running ? <button type="button" className="btn btn-outline-secondary btn-sm ms-auto" onClick={() => stop.current?.abort()}><i className="bi bi-stop-circle me-1" />Stop</button>
            : <button type="button" className="btn btn-primary btn-sm ms-auto" disabled={!prefs.consent || !todo.length || (hints.length > 0 && !checked)} onClick={run}><i className="bi bi-send me-1" />{done ? "Write the rest" : `Write ${todo.length} section${todo.length === 1 ? "" : "s"}`}</button>}
        </div>
      </div>
    </motion.div>
  );
}
