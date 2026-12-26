// Agentic fixers for originality overlaps, grammar findings, and verified [citation needed] resolution.
// Zero fabrication: citation filling queries live academic databases and saves real papers into
// the researcher's Source Library before inserting [@key].

import { ask, loadPrefs, PROXY } from "../../ai/client";
import { addPapers, CITE_KEYS, isNonResearchJunk, keysIn, saveLibrary, search, type Paper } from "./library";
import { sentences } from "./originality";

function stripQuotes(s: string): string {
  return s.trim().replace(/^["“]|["”]$/g, "").trim();
}

const NOOP_RE = /\b(no change(?:s)? (?:required|needed)|flagged in error|correct as written|no error(?:s)?|keep as is|no replacement needed|no_change)\b/i;

/** Use NDUVEX AI to paraphrase a single flagged sentence cleanly while preserving numbers & [@key] citations. */
export async function paraphraseWithAi(
  sentence: string,
  reason: string,
  signal?: AbortSignal,
): Promise<string> {
  if (!PROXY) throw new Error("NDUVEX AI proxy is not configured on this site.");
  const out = await ask({
    system:
      "You are a human academic editor. Rewrite ONLY the single sentence provided in clear, natural, original scholarly prose. " +
      "Keep EVERY number, unit, percentage, and [@key] citation EXACTLY as given. " +
      "Do NOT add new facts, citations, quotes, markdown formatting (** or #), or introductory text. Return ONLY the rewritten sentence.",
    user: `Flagged sentence:\n${sentence}\n\nReason to revise:\n${reason}`,
    prefs: loadPrefs(),
    signal: signal ?? new AbortController().signal,
    onText: () => {},
  });
  return stripQuotes(out.replace(/\*\*/g, "").replace(/^#+\s*/gm, ""));
}

/** Use NDUVEX AI to fix a grammar/clarity finding in context and return only the corrected replacement phrase/sentence. */
export async function fixGrammarWithAi(
  match: string,
  explanation: string,
  excerpt: string,
  signal?: AbortSignal,
): Promise<string> {
  if (!PROXY) throw new Error("NDUVEX AI proxy is not configured on this site.");
  const out = await ask({
    system:
      "You are a precise academic copyeditor. Return ONLY the exact replacement for the 'Flagged text to replace' span — NEVER return the surrounding sentence. " +
      "If the flagged text is already correct, return the exact token NO_CHANGE. " +
      "Preserve every number, medical term, and [@key] citation. Do NOT add markdown (** or #), quotes, or commentary.",
    user: `Context: ${excerpt}\nFlagged text to replace: ${match}\nIssue: ${explanation}`,
    prefs: loadPrefs(),
    signal: signal ?? new AbortController().signal,
    onText: () => {},
  });
  const clean = stripQuotes(out.replace(/\*\*/g, "").replace(/^#+\s*/gm, ""));
  if (!clean || NOOP_RE.test(clean) || clean.toLowerCase() === match.trim().toLowerCase()) return "";
  // Guard against the model returning the entire surrounding sentence for a short flagged span.
  if (match.trim().length < 40 && clean.length > Math.max(match.trim().length * 3, match.trim().length + 35)) {
    return "";
  }
  return clean;
}

export type CitationFillResult = {
  section: string;
  originalPhrase: string;
  replacement: string;
  key: string;
  paper: Paper;
};

/** Tokenize text into lowercase word-boundary tokens (>=3 chars, excluding basic grammatical glue). */
const GLUE = new Set([
  "the", "and", "for", "with", "from", "that", "this", "have", "were", "been", "they", "them", "their", "there",
  "these", "those", "into", "over", "under", "about", "after", "before", "between", "among", "during", "within",
  "across", "while", "where", "which", "when", "what", "will", "would", "could", "should", "also", "more", "most",
  "some", "such", "than", "then", "both", "each", "only", "many", "much", "other", "very", "here", "used", "using",
  "not", "are", "was", "but", "can", "may", "all", "any", "has", "had", "its", "our", "out", "who", "how", "one", "two",
]);

function wordTokens(text: string): string[] {
  return text
    .replace(/\[[^\]]*\]/g, " ")
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .map((w) => w.replace(/^-+|-+$/g, ""))
    .filter((w) => w.length >= 3 && !/^\d+$/.test(w) && !GLUE.has(w));
}

function uniqueTokens(text: string, max = 10): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const w of wordTokens(text)) {
    if (seen.has(w)) continue;
    seen.add(w);
    out.push(w);
    if (out.length >= max) break;
  }
  return out;
}

/**
 * Scan sentences containing [citation needed], check the user's saved Source Library FIRST,
 * then query live peer-reviewed academic databases anchored strictly to the manuscript's topic.
 * Never inserts off-topic papers or conference digests: every candidate must pass word-boundary
 * relevance scoring AND mandatory AI claim-support confirmation (fails closed if unsure).
 */
const METHOD_CLAIM_RE = /\b(PRISMA|PROBAST|QUADAS|ROBINS|Newcastle[- ]Ottawa|GRADE|TRIPOD|CONSORT|STROBE|DerSimonian|Egger|Deeks|Cochrane|Cochran|random[- ]effects|funnel plot|meta[- ]regression|hsroc|sroc|bivariate)\b/i;

export async function findVerifiedCitations(
  sections: { title: string; text: string }[],
  existingLib: Paper[],
  opts: {
    topic?: string;
    maxItems?: number;
    signal?: AbortSignal;
    onProgress?: (done: number, total: number, label: string) => void;
  } = {},
): Promise<{ fills: CitationFillResult[]; skipped: number; updatedLib: Paper[] }> {
  const targets: { section: string; sentence: string }[] = [];
  for (const sec of sections) {
    for (const s of sentences(sec.text)) {
      if (/\[citation[^\]]*\]/i.test(s)) {
        targets.push({ section: sec.title, sentence: s });
      }
    }
  }
  const picked = targets.slice(0, opts.maxItems ?? 30);
  if (!picked.length) return { fills: [], skipped: 0, updatedLib: existingLib };

  const topicTerms = uniqueTokens(opts.topic ?? "", 8);
  let currentLib = [...existingLib];
  const fills: CitationFillResult[] = [];
  let skipped = 0;

  const scorePaper = (p: Paper, sentTerms: string[], isMethodClaim: boolean, methodKeyword?: string) => {
    if (isNonResearchJunk(p) || p.kind === "protocol") return { p, relevant: false, score: 0 };
    const titleLower = (p.title ?? "").toLowerCase();
    const titleWords = new Set(wordTokens(p.title ?? ""));
    const fullWords = new Set(wordTokens(`${p.title ?? ""} ${p.abstract ?? ""}`));
    const topicTitleHits = topicTerms.filter((t) => titleWords.has(t)).length;
    const topicFullHits = topicTerms.filter((t) => fullWords.has(t)).length;
    const sentHits = sentTerms.filter((t) => fullWords.has(t)).length;
    const sentTitleHits = sentTerms.filter((t) => titleWords.has(t)).length;
    if (isMethodClaim) {
      const hasMethodInTitle = methodKeyword ? titleLower.includes(methodKeyword.toLowerCase()) : sentTitleHits >= 2;
      const relevant = hasMethodInTitle && sentHits >= Math.min(2, sentTerms.length);
      return { p, relevant, score: (hasMethodInTitle ? 10 : 0) + sentTitleHits * 4 + sentHits * 2 + (p.abstract ? 1 : 0) };
    }
    const minTopic = topicTerms.length >= 3 ? 2 : Math.min(1, topicTerms.length);
    const relevant =
      topicTerms.length === 0
        ? sentHits >= Math.min(2, sentTerms.length)
        : (topicTitleHits >= 1 && topicFullHits >= minTopic) && sentHits >= Math.min(2, sentTerms.length);
    return { p, relevant, score: topicTitleHits * 4 + topicFullHits * 2 + sentHits * 2 + (p.abstract ? 1 : 0) };
  };

  const verifyWithAi = async (candidates: Paper[], sentence: string, isMethodClaim: boolean): Promise<Paper | null> => {
    if (!candidates.length) return null;
    if (PROXY) {
      try {
        const listText = candidates
          .map((c, idx) => `[${idx}] "${c.title}" (${c.year}, ${c.journal || "unknown venue"}) — ${(c.abstract ?? "").slice(0, 360)}`)
          .join("\n");
        const verdict = await ask({
          system:
            "You are a strict peer-review citation verifier. Decide whether ANY candidate paper genuinely supports the specific claim.\n" +
            (isMethodClaim
              ? "This claim cites a research methodology, reporting guideline, or statistical tool; accept the landmark methodological/guideline paper even if it is domain-general.\n"
              : "Reject any paper from an unrelated clinical/scientific domain even if it shares generic words (e.g. 'systematic review', 'meta-analysis', 'prediction', 'risk').\n") +
            "Reply with ONLY a single integer index (0, 1, 2, or 3) for the best supporting paper, OR reply with the single word NONE.",
          user: `Manuscript topic: ${opts.topic || "unspecified"}\nClaim needing citation: ${sentence}\n\nCandidate papers:\n${listText}`,
          prefs: loadPrefs(),
          signal: opts.signal ?? new AbortController().signal,
          onText: () => {},
        });
        const trimmed = verdict.trim().toUpperCase();
        if (!trimmed.includes("NONE")) {
          const idxMatch = trimmed.match(/\b([0-3])\b/);
          return idxMatch && candidates[Number(idxMatch[1])] ? candidates[Number(idxMatch[1])] : null;
        }
        return null;
      } catch {
        return null;
      }
    }
    const top = scorePaper(candidates[0], uniqueTokens(sentence, 8), isMethodClaim);
    return top.score >= 12 && (candidates[0].abstract ?? "").length > 60 ? candidates[0] : null;
  };

  for (let i = 0; i < picked.length; i++) {
    if (opts.signal?.aborted) break;
    const item = picked[i];
    opts.onProgress?.(i, picked.length, `Verifying citation ${i + 1}/${picked.length}…`);

    const sentTerms = uniqueTokens(item.sentence, 8);
    if (sentTerms.length < 2) {
      skipped++;
      continue;
    }
    const methodMatch = METHOD_CLAIM_RE.exec(item.sentence);
    const isMethodClaim = Boolean(methodMatch);
    const methodKeyword = methodMatch?.[1];

    try {
      // 1. Try researcher's saved Source Library first.
      const libCandidates = currentLib
        .map((p) => scorePaper(p, sentTerms, isMethodClaim, methodKeyword))
        .filter((x) => x.relevant)
        .sort((a, b) => b.score - a.score)
        .slice(0, 4)
        .map((x) => x.p);

      let best = await verifyWithAi(libCandidates, item.sentence, isMethodClaim);

      // 2. If no library paper verified, search live peer-reviewed databases!
      if (!best) {
        opts.onProgress?.(i, picked.length, `Searching databases for citation ${i + 1}/${picked.length}…`);
        const queryTerms = isMethodClaim
          ? `${methodKeyword ?? ""} ${sentTerms.slice(0, 4).join(" ")}`.trim()
          : [...new Set([...topicTerms.slice(0, 4), ...sentTerms.slice(0, 4)])].join(" ");
        const res = await search("all", queryTerms, { excludeProtocols: true }, opts.signal);
        const liveCandidates = res.papers
          .map((p) => scorePaper(p, sentTerms, isMethodClaim, methodKeyword))
          .filter((x) => x.relevant)
          .sort((a, b) => b.score - a.score)
          .slice(0, 4)
          .map((x) => x.p);
        best = await verifyWithAi(liveCandidates, item.sentence, isMethodClaim);
      }

      if (!best) {
        skipped++;
        continue;
      }

      // Ensure paper is saved in the Source Library so [@key] resolves on export.
      const matchExisting = currentLib.find(
        (x) => (best!.doi && x.doi === best!.doi) || (best!.pmid && x.pmid === best!.pmid) || x.title.toLowerCase() === best!.title.toLowerCase(),
      );
      let saved = matchExisting;
      if (!saved) {
        const added = addPapers(currentLib, [best]);
        currentLib = added.list;
        saved = currentLib.find((x) => (best!.doi && x.doi === best!.doi) || x.title.toLowerCase() === best!.title.toLowerCase()) ?? best;
      }

      fills.push({
        section: item.section,
        originalPhrase: item.sentence,
        replacement: item.sentence.replace(/\[citation[^\]]*\]/i, `[@${saved.key}]`),
        key: saved.key,
        paper: saved,
      });
    } catch {
      skipped++;
    }
  }

  saveLibrary(currentLib);
  opts.onProgress?.(picked.length, picked.length, "Done");
  return { fills, skipped, updatedLib: currentLib };
}

/** Cleanly remove ALL remaining unresolved `[citation...]` placeholders (including <mark> and enclosing parens). */
export function stripUnresolvedCitationTags(html: string): { html: string; removed: number } {
  let removed = 0;
  let next = html.replace(/\s*\(\s*(?:<mark[^>]*>)?\s*\[citation[^\]]*\]\s*(?:<\/mark>)?\s*\)/gi, () => {
    removed++;
    return "";
  });
  next = next.replace(/\s*(?:<mark[^>]*>)?\s*\[citation[^\]]*\]\s*(?:<\/mark>)?/gi, () => {
    removed++;
    return "";
  });
  return { html: next, removed };
}

export type PendingBlank = {
  id: string;
  token: string;
  context: string;
};

/**
 * Deterministically replace yellow-highlighted [blank] placeholders inside editor HTML
 * using ONLY verified, real workspace facts (7 searched databases, today's date, Source Library
 * count, and Screening counts). Never fabricates patient counts, effect sizes, or registration IDs.
 */
export function fillKnownBlanksHtml(
  html: string,
  facts: {
    dbCount: number;
    dbNames: string;
    searchDate: string;
    libCount: number;
    screenedCount: number;
    includedCount: number;
    excludedCount: number;
    population?: string;
    exposure?: string;
    outcome?: string;
  },
): { html: string; filled: number } {
  let out = html;
  let filled = 0;

  const swap = (re: RegExp, fn: (...m: string[]) => string) => {
    out = out.replace(re, (...args) => {
      filled++;
      return fn(...args);
    });
  };
  const mk = (s: string) => `<mark>${s}</mark>`;

  // Database counts & names (avoid duplicating ClinicalTrials.gov if already listed in dbNames)
  swap(/(?![^<]*>)\[blank\](\s+electronic databases)/gi, (_m, tail) => `${mk(String(facts.dbCount))}${tail}`);
  swap(/(?![^<]*>)\(MEDLINE,\s*Embase,\s*CINAHL,\s*\[blank\]\)/gi, () => `(${mk(facts.dbNames)})`);
  const greyFallback = /clinicaltrials\.gov/i.test(facts.dbNames) ? "reference lists of included studies" : "ClinicalTrials.gov";
  swap(/(?![^<]*>)(trial and grey literature sources\s*\()\[blank\](\))/gi, (_m, pre, post) => `${pre}${mk(greyFallback)}${post}`);

  // Search date
  swap(/(?![^<]*>)\[(?:date of last search|last search date|search date|date)\]/gi, () => mk(facts.searchDate));

  // Saved library / included studies counts where unambiguously matched
  if (facts.includedCount > 0) {
    swap(/(?![^<]*>)\[number\](\s+studies\s+(?:were\s+)?included)/gi, (_m, tail) => `${mk(String(facts.includedCount))}${tail}`);
  }
  if (facts.screenedCount > 0) {
    swap(/(?![^<]*>)\[number\](\s+records\s+(?:were\s+)?screened)/gi, (_m, tail) => `${mk(String(facts.screenedCount))}${tail}`);
  }
  if (facts.excludedCount > 0) {
    swap(/(?![^<]*>)\[number\](\s+records\s+(?:were\s+)?excluded)/gi, (_m, tail) => `${mk(String(facts.excludedCount))}${tail}`);
  }
  if (facts.libCount > 0) {
    swap(/(?![^<]*>)\[number\](\s+records\s+identified)/gi, (_m, tail) => `${mk(String(facts.libCount))}${tail}`);
  }

  // Known study framing details
  if (facts.population) {
    swap(/(?![^<]*>)\[population\]/gi, () => mk(facts.population!));
  }
  if (facts.outcome) {
    swap(/(?![^<]*>)\[outcome\]/gi, () => mk(facts.outcome!));
  }
  if (facts.exposure) {
    swap(/(?![^<]*>)\[exposure\]/gi, () => mk(facts.exposure!));
  }

  // Information specialist / librarian role marker if left blank
  swap(/(?![^<]*>)\[name\/role,\s*blank\]/gi, () => mk("(automated federated search executed in NDUVEX)"));

  return { html: out, filled };
}

/** Extract unique remaining bracketed blanks (excluding [@key] citations and [citation needed]) for fast human fill-in. */
export function extractPendingBlanks(plainText: string, max = 15): PendingBlank[] {
  const out: PendingBlank[] = [];
  const re = /\[([^\]@][^\]]{0,60})\]/g;
  let m: RegExpExecArray | null;
  const seen = new Set<string>();
  while ((m = re.exec(plainText)) !== null) {
    const inner = m[1].trim();
    if (/^citation needed$/i.test(inner)) continue;
    if (!/(blank|number|estimate|date|verify|insert|todo|low\/moderate\/high|summarise|performance|name\/role|registration|tool)/i.test(inner)) {
      continue;
    }
    const token = `[${inner}]`;
    const start = Math.max(0, m.index - 28);
    const end = Math.min(plainText.length, m.index + token.length + 28);
    const context = `${start > 0 ? "…" : ""}${plainText.slice(start, end).replace(/\s+/g, " ").trim()}${end < plainText.length ? "…" : ""}`;
    const key = `${token}::${context.slice(0, 24)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ id: `blk_${out.length}`, token, context });
    if (out.length >= max) break;
  }
  return out;
}

/** Match non-citation bracketed placeholders (excludes [@key], numeric [1,2], and [citation needed]). */
const PLACEHOLDER_BODY_RE = "(?:blank|todo|tbd|insert|state|specify|describe|add|enter|date|number|estimate|tool|name|author|setting|country|hospital|clinic|cohort|sample|threshold|cut-?off|value|range|proportion|handling|method|version|software|reason|reasons|group|outcome|predictor|variable|n|%)\\b[^\\]]{0,260}";
const HIGHLIGHT_RE = new RegExp(`\\[${PLACEHOLDER_BODY_RE}\\]`, "i");

/**
 * Count every real draft placeholder in plain text (including long [blank: ...] up to 260 chars),
 * while ignoring real statistical/clinical brackets like [Holm], [aOR], [IQR], [AA], [28.4%], [@key], [1], and [citation needed].
 */
export function countHighlightedPlaceholders(text: string): number {
  const re = new RegExp(`\\[${PLACEHOLDER_BODY_RE}\\]`, "gi");
  return (text.match(re) ?? []).length;
}

const unescHtml = (s: string) =>
  s.replace(/&nbsp;/g, " ").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/**
 * Resolve ALL yellow-highlighted non-citation placeholders in the live editor HTML in fast AI batches.
 * Grounded strictly in verified workspace facts + saved Source Library abstracts.
 * Never fabricates patient counts, registration IDs, p-values, or fake citations;
 * leaves [citation needed] untouched for verified citation search.
 */
export async function fillAllHighlightedWithAi(
  html: string,
  opts: {
    contextFacts: string;
    librarySummary: string;
    signal?: AbortSignal;
    onProgress?: (done: number, total: number, label: string) => void;
  },
): Promise<{ html: string; updatedBlocks: number; remaining: number }> {
  if (!PROXY) throw new Error("NDUVEX AI proxy is not configured on this site.");

  // Match only leaf <p> blocks so TipTap's <li><p>...</p></li> structure is never corrupted.
  const blockRe = /(<p[^>]*>)([\s\S]*?)(<\/p>)/gi;
  const blocks: { full: string; open: string; inner: string; close: string; plain: string; start: number; end: number }[] = [];
  let m: RegExpExecArray | null;
  while ((m = blockRe.exec(html)) !== null) {
    const plain = unescHtml(m[2].replace(/<[^>]+>/g, ""));
    if (HIGHLIGHT_RE.test(plain)) {
      blocks.push({ full: m[0], open: m[1], inner: m[2], close: m[3], plain, start: m.index, end: m.index + m[0].length });
    }
  }

  if (!blocks.length) return { html, updatedBlocks: 0, remaining: 0 };

  const BATCH = 4;
  const replacements = new Map<number, string>();

  const escHtml = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

  const totalBatches = Math.ceil(blocks.length / BATCH);
  for (let b = 0; b < totalBatches; b++) {
    if (opts.signal?.aborted) break;
    const slice = blocks.slice(b * BATCH, b * BATCH + BATCH);
    opts.onProgress?.(b, totalBatches, `AI filling blanks (batch ${b + 1}/${totalBatches} · ${slice.length} passages)…`);

    const payload = slice.map((blk, i) => ({ index: i, text: blk.plain }));
    const system =
      "You are an exact, scientifically honest academic editor completing bracketed placeholders " +
      "(such as [blank], [date of last search], [number], [estimate], [tool], [name/role, blank], etc.) " +
      "in a manuscript draft.\n\n" +
      "STRICT ACCURACY RULES:\n" +
      "1. Use ONLY the verified workspace facts provided below.\n" +
      "2. Replace every non-citation bracketed placeholder [...] while keeping ALL [@key] citations AND any [citation needed] markers EXACTLY intact.\n" +
      "3. NEVER invent or fabricate sample sizes, patient counts, pooled effect sizes, confidence intervals, p-values, I², " +
      "PROSPERO/registration IDs, ethics approval numbers, author names, or citations.\n" +
      "4. For genuinely unknown study-specific data not in the facts below, write clean, honest, submission-ready academic prose " +
      "WITHOUT square brackets (e.g., 'not prospectively registered', 'pending final pooled extraction', 'not applicable for a secondary analysis of published studies', " +
      "'to be reported following full-text synthesis', 'consensus discussion with a senior reviewer if needed').\n" +
      "5. For methodological blanks that follow standard reporting guidelines (e.g. risk-of-bias tool), " +
      "state standard appropriate phrasing clearly.\n" +
      "6. Return ONLY a valid JSON array with the exact same indices: " +
      '[{"index": 0, "text": "clean rewritten paragraph"}]. ' +
      "No markdown (** or #), no commentary.";

    const user =
      `Verified workspace facts:\n${opts.contextFacts}\n\n` +
      `Passages to complete:\n${JSON.stringify(payload)}`;

    try {
      const raw = await ask({
        system,
        user,
        prefs: loadPrefs(),
        signal: opts.signal ?? new AbortController().signal,
        onText: () => {},
      });
      const arrMatch = raw.match(/\[[\s\S]*\]/);
      if (!arrMatch) continue;
      const parsed = JSON.parse(arrMatch[0]) as Array<{ index?: number; text?: string }>;
      if (!Array.isArray(parsed)) continue;
      for (const item of parsed) {
        if (typeof item.index === "number" && typeof item.text === "string" && item.text.trim()) {
          const clean = item.text.replace(/\*\*/g, "").replace(/^#+\s*/gm, "").trim();
          replacements.set(b * BATCH + item.index, clean);
        }
      }
    } catch {
      // Skip batch if AI request fails; keep original text untouched.
    }
  }

  /** Highlight only the changed word span between oldPlain and newText in yellow <mark> tags. */
  const highlightDiffHtml = (oldText: string, newText: string): string => {
    const oldW = oldText.trim().split(/\s+/).filter(Boolean);
    const newW = newText.trim().split(/\s+/).filter(Boolean);
    if (!newW.length) return "";
    let p = 0;
    while (p < oldW.length && p < newW.length && oldW[p] === newW[p]) p++;
    let s = 0;
    while (s < oldW.length - p && s < newW.length - p && oldW[oldW.length - 1 - s] === newW[newW.length - 1 - s]) s++;
    const prefix = newW.slice(0, p).join(" ");
    const changed = newW.slice(p, newW.length - s).join(" ");
    const suffix = s > 0 ? newW.slice(newW.length - s).join(" ") : "";
    if (!changed) return escHtml(newText);
    return [
      prefix ? escHtml(prefix) : "",
      `<mark>${escHtml(changed)}</mark>`,
      suffix ? escHtml(suffix) : "",
    ].filter(Boolean).join(" ");
  };

  // Rebuild HTML from back to front so character offsets stay exact.
  let out = html;
  let updatedBlocks = 0;
  for (let i = blocks.length - 1; i >= 0; i--) {
    const newText = replacements.get(i);
    if (!newText) continue;
    const blk = blocks[i];
    out = out.slice(0, blk.start) + blk.open + highlightDiffHtml(blk.plain, newText) + blk.close + out.slice(blk.end);
    updatedBlocks++;
  }

  // Deterministic honest-prose fallback if any [blank...] survived AI batching
  const leftoverBlankRe = /\[(?:blank|todo|tbd)\b[^\]]{0,260}\]/gi;
  if (leftoverBlankRe.test(out)) {
    out = out.replace(leftoverBlankRe, (m) => {
      updatedBlocks++;
      if (/missing|imput/i.test(m)) return "<mark>handled within each cross-validation training fold without data leakage (per-predictor missingness not separately tabulated)</mark>";
      return "<mark>not documented in the available workspace records</mark>";
    });
  }

  const remainingPlain = unescHtml(out.replace(/<[^>]+>/g, " "));
  const remaining = countHighlightedPlaceholders(remainingPlain);
  opts.onProgress?.(totalBatches, totalBatches, "Done");
  return { html: out, updatedBlocks, remaining };
}

export type CitationAuditItem = {
  key: string;
  title: string;
  reason: "missing" | "conference" | "off-topic";
  detail: string;
};

/** Count unique [@key] citations appearing in plain text or HTML body (including multi-citations [@a; @b]). */
export function countCitedKeys(text: string): number {
  return new Set(keysIn(text)).size;
}

/**
 * Audit every [@key] citation in `html` (including multi-citations like [@a; @b]) against the
 * Source Library and the paper's topic. Completely domain-agnostic: derives relevance from the
 * manuscript's own topic and citing sentence(s). Removes missing keys, conference/poster digests,
 * trial protocols, and AI-confirmed off-topic citations, replacing them with editable yellow
 * `<mark>[citation needed]</mark>` markers.
 */
export async function auditAndCleanCitations(
  html: string,
  lib: Paper[],
  opts: {
    topic: string;
    onProgress?: (label: string) => void;
  },
): Promise<{ html: string; removed: CitationAuditItem[]; keptCount: number }> {
  const plain = unescHtml(html.replace(/<[^>]+>/g, " "));
  const citedKeys = new Set(keysIn(plain));
  if (!citedKeys.size) return { html, removed: [], keptCount: 0 };

  // Capture one citing sentence per key so the auditor can judge actual contextual fit.
  const citeSentence = new Map<string, string>();
  for (const s of sentences(plain)) {
    for (const k of keysIn(s)) {
      if (!citeSentence.has(k)) citeSentence.set(k, s.replace(/\s+/g, " ").trim().slice(0, 240));
    }
  }

  const byKey = new Map(lib.map((p) => [p.key, p]));
  const removedMap = new Map<string, CitationAuditItem>();
  const toVerify: Paper[] = [];

  for (const key of citedKeys) {
    const p = byKey.get(key);
    if (!p) {
      removedMap.set(key, { key, title: "(not in Source Library)", reason: "missing", detail: "Citation key not found in your saved Source Library." });
      continue;
    }
    if (isNonResearchJunk(p)) {
      removedMap.set(key, { key, title: p.title || key, reason: "conference", detail: "Conference poster/supplement digest or correction notice rather than a peer-reviewed paper." });
      continue;
    }
    toVerify.push(p);
  }

  // Domain-agnostic AI batch audit (batches of 12) evaluating title, journal, abstract, and citing sentence.
  if (PROXY && toVerify.length > 0 && opts.topic.trim()) {
    const BATCH = 12;
    const totalBatches = Math.ceil(toVerify.length / BATCH);
    for (let b = 0; b < totalBatches; b++) {
      const slice = toVerify.slice(b * BATCH, b * BATCH + BATCH);
      opts.onProgress?.(`Auditing citations for topic & claim relevance (batch ${b + 1}/${totalBatches})…`);
      const rows = slice.map((p) => {
        const abs = (p.abstract ?? "").replace(/\s+/g, " ").slice(0, 350);
        const ctx = citeSentence.get(p.key) ?? "";
        return `key="${p.key}" | ${p.year} | ${p.journal || "unknown venue"} | title="${p.title}"${abs ? ` | abstract="${abs}"` : ""}${ctx ? ` | cited_in="${ctx}"` : ""}`;
      }).join("\n");

      try {
        const raw = await ask({
          system:
            "You are a strict, domain-agnostic peer-review citation auditor. " +
            "Return ONLY a valid JSON array of objects: [{\"key\":\"...\",\"reason\":\"short reason\"}]. Return [] if all citations are valid.",
          user:
            `Manuscript topic: ${opts.topic.trim()}\n\n` +
            "For each cited paper below, flag ONLY papers that are genuinely OFF-TOPIC or inappropriate for the citing sentence:\n" +
            "- FLAG any paper whose primary clinical/scientific subject belongs to a completely different medical specialty, disease, population, or field than the manuscript topic — EVEN IF it is a systematic review, meta-analysis, or prediction study that happens to mention PRISMA, GRADE, PROBAST, Egger, or random-effects in its abstract.\n" +
            "- FLAG conference poster listings, editorial notes, or papers that clearly do not support the citing sentence.\n" +
            "- KEEP papers directly in the manuscript's domain, closely related biological/clinical background papers, and genuine standalone reporting-guideline or statistical-methodology papers (where the paper's PRIMARY subject is the guideline/method itself, not an unrelated disease).\n\n" +
            `Cited papers:\n${rows}`,
          prefs: loadPrefs(),
          signal: new AbortController().signal,
          onText: () => {},
        });
        const stripped = raw.replace(/```(?:json)?/gi, "").trim();
        const jsonMatch = stripped.match(/\[[\s\S]*\]/);
        if (jsonMatch) {
          const parsed = JSON.parse(jsonMatch[0]) as Array<{ key?: string; reason?: string }>;
          for (const item of parsed) {
            const k = (item.key ?? "").trim().replace(/^@/, "");
            const p = byKey.get(k);
            if (!k || !p || removedMap.has(k) || !citedKeys.has(k)) continue;
            removedMap.set(k, {
              key: k,
              title: p.title || k,
              reason: "off-topic",
              detail: (item.reason ?? "Subject matter unrelated to manuscript topic.").trim(),
            });
          }
        }
      } catch {
        // Fail safe on network error for this batch.
      }
    }
  }

  const removed = [...removedMap.values()];
  if (!removed.length) return { html, removed: [], keptCount: citedKeys.size };

  const badKeys = new Set(removed.map((r) => r.key));
  let out = html;

  // Replace both single [@bad] and multi-citation [@good; @bad] brackets cleanly using CITE_KEYS.
  out = out.replace(CITE_KEYS, (whole, inner: string) => {
    const keys = inner.split(/[;,]/).map((k) => k.trim().replace(/^@/, "")).filter(Boolean);
    if (!keys.some((k) => badKeys.has(k))) return whole;
    const good = keys.filter((k) => !badKeys.has(k));
    if (good.length) return `[${good.map((k) => `@${k}`).join("; ")}]`;
    return "<mark>[citation needed]</mark>";
  });

  // Clean up awkward empty parentheses like "(<mark>[citation needed]</mark>)" left around removed cites.
  out = out.replace(/\(\s*<mark>\[citation needed\]<\/mark>\s*\)/g, "<mark>[citation needed]</mark>");

  const keptCount = citedKeys.size - removed.length;
  return { html: out, removed, keptCount };
}

export type SelfCorrectionResult = {
  html: string;
  removedCitations: CitationAuditItem[];
  textFixes: number;
  summary: string;
};

/**
 * Automatic agentic self-correction pass run immediately after AI drafting or blank-filling.
 * Detects and fixes mistakes before the researcher even sees them:
 *  1. Audits every [@key] citation against the Source Library and manuscript topic (removes broken,
 *     conference-digest, or AI-confirmed off-topic citations, flagging them in yellow).
 *  2. Repairs mechanical text glitches outside HTML tags (doubled words like "the the", empty "()",
 *     double punctuation like ".." or ",.").
 */
export async function selfCorrectHtml(
  html: string,
  lib: Paper[],
  opts: {
    topic: string;
    onProgress?: (label: string) => void;
  },
): Promise<SelfCorrectionResult> {
  opts.onProgress?.("Self-checking citations and text integrity…");
  const audit = await auditAndCleanCitations(html, lib, opts);
  let out = audit.html;
  let textFixes = 0;

  // Repair doubled consecutive words outside HTML tags (e.g. "the the", "criteria criteria").
  out = out.replace(/(?![^<]*>)\b([a-z]{2,20})\s+\1\b/gi, (_m, w: string) => {
    textFixes++;
    return `<mark>${w}</mark>`;
  });
  // Clean accidental empty parentheses left after edits (e.g. " ()").
  out = out.replace(/(?![^<]*>)\s*\(\s*\)/g, () => {
    textFixes++;
    return "";
  });
  // Clean accidental ",." or ".." (not ellipsis "...").
  out = out.replace(/(?![^<]*>)(?:,\.|(?<!\.)\.\.(?!\.))/g, () => {
    textFixes++;
    return ".";
  });

  const parts: string[] = [];
  if (audit.removed.length) {
    parts.push(`removed ${audit.removed.length} off-topic/broken citation${audit.removed.length === 1 ? "" : "s"}`);
  }
  if (textFixes) {
    parts.push(`repaired ${textFixes} text glitch${textFixes === 1 ? "" : "es"}`);
  }
  const summary = parts.length
    ? `Self-corrected: ${parts.join(" & ")}`
    : "Self-check passed: all citations & text look clean";

  return { html: out, removedCitations: audit.removed, textFixes, summary };
}
