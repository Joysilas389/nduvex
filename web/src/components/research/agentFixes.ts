// Agentic fixers for originality overlaps, grammar findings, and verified [citation needed] resolution.
// Zero fabrication: citation filling queries live academic databases and saves real papers into
// the researcher's Source Library before inserting [@key].

import { ask, loadPrefs, PROXY } from "../../ai/client";
import { addPapers, saveLibrary, search, type Paper } from "./library";
import { sentences } from "./originality";

function stripQuotes(s: string): string {
  return s.trim().replace(/^["“]|["”]$/g, "").trim();
}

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
      "You are a precise academic copyeditor. Return ONLY the corrected replacement for the flagged text snippet. " +
      "Preserve every number, medical term, and [@key] citation. Do NOT add markdown (** or #), quotes, or commentary.",
    user: `Context: ${excerpt}\nFlagged text to replace: ${match}\nIssue: ${explanation}`,
    prefs: loadPrefs(),
    signal: signal ?? new AbortController().signal,
    onText: () => {},
  });
  return stripQuotes(out.replace(/\*\*/g, "").replace(/^#+\s*/gm, ""));
}

export type CitationFillResult = {
  section: string;
  originalPhrase: string;
  replacement: string;
  key: string;
  paper: Paper;
};

const STOP = new Set([
  "with", "from", "that", "this", "have", "were", "been", "they", "them", "their", "there", "these", "those",
  "into", "over", "under", "about", "after", "before", "between", "among", "during", "within", "across",
  "while", "where", "which", "when", "what", "will", "would", "could", "should", "also", "more", "most",
  "some", "such", "than", "then", "both", "each", "only", "many", "much", "other", "very", "here", "used",
  "using", "reported", "study", "studies", "systematic", "review", "meta", "analysis", "results", "methods",
  "evidence", "associated", "conducted", "included", "including", "assessed", "background", "conclusion",
]);

function extractTerms(text: string, max = 8): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const w of text.replace(/\[[^\]]*\]/g, " ").replace(/[^a-zA-Z0-9\s-]/g, " ").split(/\s+/)) {
    const clean = w.trim().replace(/^-+|-+$/g, "");
    const lw = clean.toLowerCase();
    if (lw.length < 3 || STOP.has(lw) || /^\d+$/.test(lw) || seen.has(lw)) continue;
    seen.add(lw);
    out.push(lw);
    if (out.length >= max) break;
  }
  return out;
}

/**
 * Scan sentences containing [citation needed], check the user's saved Source Library FIRST,
 * then query all 7 live academic databases anchored strictly to the manuscript's topic.
 * Never inserts off-topic papers: every candidate must pass a strict relevance gate
 * (topic terms + sentence term overlap + optional AI support confirmation).
 */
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
      if (/\[citation needed\]/i.test(s)) {
        targets.push({ section: sec.title, sentence: s });
      }
    }
  }
  const picked = targets.slice(0, opts.maxItems ?? 6);
  if (!picked.length) return { fills: [], skipped: 0, updatedLib: existingLib };

  const topicTerms = extractTerms(opts.topic ?? "", 5);
  let currentLib = [...existingLib];
  const fills: CitationFillResult[] = [];
  let skipped = 0;

  const scorePaper = (p: Paper, sentTerms: string[]) => {
    const titleText = p.title.toLowerCase();
    const fullText = `${p.title} ${p.abstract ?? ""}`.toLowerCase();
    const topicTitleHits = topicTerms.filter((t) => titleText.includes(t)).length;
    const topicFullHits = topicTerms.filter((t) => fullText.includes(t)).length;
    const sentHits = sentTerms.filter((t) => fullText.includes(t)).length;
    const relevant =
      topicTerms.length === 0
        ? sentHits >= Math.min(3, sentTerms.length)
        : (topicTitleHits >= 1 || topicFullHits >= 2) && sentHits >= Math.min(2, sentTerms.length);
    return { p, relevant, score: topicTitleHits * 4 + topicFullHits * 2 + sentHits * 2 };
  };

  for (let i = 0; i < picked.length; i++) {
    if (opts.signal?.aborted) break;
    const item = picked[i];
    opts.onProgress?.(i, picked.length, `Verifying citation ${i + 1}/${picked.length}…`);

    const sentTerms = extractTerms(item.sentence, 7);
    if (sentTerms.length < 2) {
      skipped++;
      continue;
    }

    try {
      // 1. Check the researcher's already-saved Source Library first.
      const libCandidates = currentLib
        .map((p) => scorePaper(p, sentTerms))
        .filter((x) => x.relevant)
        .sort((a, b) => b.score - a.score)
        .slice(0, 3);

      let candidates = libCandidates.map((x) => x.p);

      // 2. If no strong library match, search 7 live databases anchored to the manuscript topic.
      if (!candidates.length) {
        const queryTerms = [...new Set([...topicTerms.slice(0, 3), ...sentTerms.slice(0, 5)])].join(" ");
        const res = await search("all", queryTerms, {}, opts.signal);
        candidates = res.papers
          .map((p) => scorePaper(p, sentTerms))
          .filter((x) => x.relevant)
          .sort((a, b) => b.score - a.score)
          .slice(0, 4)
          .map((x) => x.p);
      }

      if (!candidates.length) {
        skipped++;
        continue;
      }

      // 3. When AI proxy is configured, double-check which candidate ACTUALLY supports the sentence.
      let best: Paper | null = candidates[0];
      if (PROXY && candidates.length > 0) {
        try {
          const listText = candidates
            .map((c, idx) => `[${idx}] "${c.title}" (${c.year}) — ${(c.abstract ?? "").slice(0, 260)}`)
            .join("\n");
          const verdict = await ask({
            system:
              "You verify whether a real published paper genuinely supports a manuscript sentence. " +
              "Reply with ONLY a single integer index (0, 1, 2, or 3) of the best supporting ON-TOPIC paper, " +
              "OR reply with the single word NONE if none of them actually match the claim and topic.",
            user: `Manuscript topic: ${opts.topic || "unspecified"}\nClaim needing citation: ${item.sentence}\n\nCandidate papers:\n${listText}`,
            prefs: loadPrefs(),
            signal: opts.signal ?? new AbortController().signal,
            onText: () => {},
          });
          const trimmed = verdict.trim().toUpperCase();
          if (trimmed.includes("NONE")) {
            best = null;
          } else {
            const idxMatch = trimmed.match(/\b([0-3])\b/);
            best = idxMatch && candidates[Number(idxMatch[1])] ? candidates[Number(idxMatch[1])] : null;
          }
        } catch {
          // If AI check fails, keep only if strongly matched by topic + sentence score.
          best = scorePaper(candidates[0], sentTerms).score >= 8 ? candidates[0] : null;
        }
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
        replacement: item.sentence.replace(/\[citation needed\]/i, `[@${saved.key}]`),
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

  // Database counts & names
  swap(/(?![^<]*>)\[blank\](\s+electronic databases)/gi, (_m, tail) => `${mk(String(facts.dbCount))}${tail}`);
  swap(/(?![^<]*>)\(MEDLINE,\s*Embase,\s*CINAHL,\s*\[blank\]\)/gi, () => `(${mk(facts.dbNames)})`);
  swap(/(?![^<]*>)(trial and grey literature sources\s*\()\[blank\](\))/gi, (_m, pre, post) => `${pre}${mk("ClinicalTrials.gov")}${post}`);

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

const HIGHLIGHT_RE = /\[(?![@\d\]])[^\]]{1,120}\]/;

/**
 * Count every yellow-highlighted bracket placeholder in plain text
 * (matching DocEditor's exact rule: every [...] except [@key] and numeric [1,2]).
 */
export function countHighlightedPlaceholders(text: string): number {
  const re = /\[(?![@\d\]])[^\]]{1,120}\]/g;
  return (text.match(re) ?? []).length;
}

/**
 * Resolve ALL yellow-highlighted placeholders in the live editor HTML in fast AI batches.
 * Grounded strictly in verified workspace facts + saved Source Library abstracts.
 * Never fabricates patient counts, registration IDs, p-values, or fake citations:
 * where data genuinely do not exist yet, writes clean honest academic prose without brackets
 * and returns a count of resolved blocks.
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

  const blockRe = /(<(?:p|li)[^>]*>)([\s\S]*?)(<\/(?:p|li)>)/gi;
  const blocks: { full: string; open: string; inner: string; close: string; plain: string; start: number; end: number }[] = [];
  let m: RegExpExecArray | null;
  while ((m = blockRe.exec(html)) !== null) {
    const plain = m[2].replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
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
      "(such as [blank], [date of last search], [number], [estimate], [citation needed], [tool], [name/role, blank], etc.) " +
      "in a manuscript draft.\n\n" +
      "STRICT ACCURACY RULES:\n" +
      "1. Use ONLY the verified workspace facts and saved Source Library abstracts provided below.\n" +
      "2. Replace EVERY bracketed placeholder [...] (EXCEPT [@key] citations, which you MUST keep intact!).\n" +
      "3. NEVER invent or fabricate sample sizes, patient counts, pooled effect sizes, confidence intervals, p-values, I², " +
      "PROSPERO/registration IDs, ethics approval numbers, author names, or fake citations.\n" +
      "4. For genuinely unknown study-specific data not in the facts below, write clean, honest, submission-ready academic prose " +
      "WITHOUT square brackets (e.g., 'not prospectively registered', 'pending final pooled extraction', 'not applicable for a secondary analysis of published studies', " +
      "'to be reported following full-text synthesis', 'consensus discussion with a senior reviewer if needed').\n" +
      "5. For methodological blanks that follow standard reporting guidelines (e.g. risk-of-bias tool for a systematic review of observational studies), " +
      "state standard appropriate phrasing clearly (e.g., 'Newcastle–Ottawa Scale for observational studies or RoB 2 for trials').\n" +
      "6. Return ONLY a valid JSON array with the exact same indices: " +
      '[{"index": 0, "text": "clean rewritten paragraph with zero remaining [...] except [@key] citations"}]. ' +
      "No markdown (** or #), no commentary.";

    const user =
      `Verified workspace facts:\n${opts.contextFacts}\n\n` +
      `Saved Source Library papers (cite ONLY these [@key] keys when relevant):\n${opts.librarySummary || "(none)"}\n\n` +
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

  const remainingPlain = out.replace(/<[^>]+>/g, " ");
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

/** Count unique [@key] citations appearing in plain text or HTML body. */
export function countCitedKeys(text: string): number {
  const keys = new Set<string>();
  const re = /\[@([a-zA-Z0-9_.:-]+)\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) keys.add(m[1]);
  return keys.size;
}

const isPosterOrConferenceJunk = (p: Paper): boolean => {
  const t = (p.title ?? "").trim();
  const v = (p.journal ?? "").trim();
  if (/\b(poster session|oral presentation|meeting abstracts?|conference abstracts?|abstracts? of the)\b/i.test(t)) return true;
  if (!p.authors?.length && /\bsuppl(?:ement)?\b/i.test(v)) return true;
  return false;
};

const isMethodologicalPaper = (p: Paper): boolean =>
  /\b(prisma|grade|probast|newcastle[-–\s]?ottawa|rob\s*2|robins|cochrane|strobe|consort|tripod|cosmin|quada|meta-analysis methods|random[- ]effects|freeman[-–]tukey|egger)\b/i.test(
    `${p.title ?? ""} ${p.abstract ?? ""}`,
  );

/**
 * Audit every [@key] citation in `html` against the Source Library and the paper's topic.
 * Removes broken keys, conference/poster listings, and AI-confirmed off-topic citations,
 * replacing them with editable yellow `<mark>[citation needed]</mark>` markers.
 */
export async function auditAndCleanCitations(
  html: string,
  lib: Paper[],
  opts: {
    topic: string;
    onProgress?: (label: string) => void;
  },
): Promise<{ html: string; removed: CitationAuditItem[]; keptCount: number }> {
  const citedKeys = new Set<string>();
  const keyRe = /\[@([a-zA-Z0-9_.:-]+)\]/g;
  let km: RegExpExecArray | null;
  while ((km = keyRe.exec(html))) citedKeys.add(km[1]);

  if (!citedKeys.size) return { html, removed: [], keptCount: 0 };

  const byKey = new Map(lib.map((p) => [p.key, p]));
  const removedMap = new Map<string, CitationAuditItem>();
  const toVerify: Paper[] = [];

  for (const key of citedKeys) {
    const p = byKey.get(key);
    if (!p) {
      removedMap.set(key, { key, title: "(not in Source Library)", reason: "missing", detail: "Citation key not found in your saved Source Library." });
      continue;
    }
    if (isPosterOrConferenceJunk(p)) {
      removedMap.set(key, { key, title: p.title || key, reason: "conference", detail: "Conference poster/supplement digest rather than a peer-reviewed primary or review paper." });
      continue;
    }
    toVerify.push(p);
  }

  // Single fast AI batch check to catch genuinely off-topic papers (e.g., ACL basketball, Tai Chi, jaw surgery).
  if (PROXY && toVerify.length > 0 && opts.topic.trim()) {
    opts.onProgress?.(`Checking ${toVerify.length} citations for topic relevance…`);
    const rows = toVerify.map((p) => {
      const abs = (p.abstract ?? "").replace(/\s+/g, " ").slice(0, 200);
      return `key="${p.key}" | ${p.year} | ${p.title}${abs ? ` | ${abs}` : ""}`;
    }).join("\n");

    try {
      const raw = await ask({
        system: "You are a strict peer-review citation auditor. Return ONLY a JSON array of objects: [{\"key\":\"...\",\"reason\":\"short reason\"}].",
        user: `Manuscript topic: ${opts.topic.trim()}\n\nIdentify ONLY citations whose subject matter is CLEARLY UNRELATED (off-topic) to this manuscript's clinical/scientific domain.\n- KEEP all directly relevant papers, adjacent obstetric/maternal-fetal/diabetes/prediction papers, and genuine reporting-guideline or statistical-methods papers (e.g., PRISMA, GRADE, PROBAST, Newcastle-Ottawa, RoB 2, Cochrane).\n- FLAG clearly unrelated topics (e.g., orthopaedics/ACL, cancer rehabilitation, depression apps, dental/jaw surgery, oral leukoplakia, trauma mortality) even if they happen to mention "meta-analysis" or "prediction".\n- If all are relevant, return [].\n\nCited papers:\n${rows}`,
        prefs: loadPrefs(),
        signal: new AbortController().signal,
        onText: () => {},
      });
      const jsonMatch = raw.match(/\[[\s\S]*\]/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]) as Array<{ key?: string; reason?: string }>;
        for (const item of parsed) {
          const k = (item.key ?? "").trim();
          const p = byKey.get(k);
          if (!k || !p || removedMap.has(k) || !citedKeys.has(k)) continue;
          if (isMethodologicalPaper(p)) continue; // Safety guard against dropping core methodology papers
          removedMap.set(k, {
            key: k,
            title: p.title || k,
            reason: "off-topic",
            detail: (item.reason ?? "Subject matter unrelated to manuscript topic.").trim(),
          });
        }
      }
    } catch {
      // Fail safe: if AI check fails, keep unverified library citations intact.
    }
  }

  const removed = [...removedMap.values()];
  if (!removed.length) return { html, removed: [], keptCount: citedKeys.size };

  const badKeys = new Set(removed.map((r) => r.key));
  let out = html;

  // Replace bracketed multi-citation lists containing any bad key first: e.g. [@bad; @good] -> [@good]
  out = out.replace(/(\[@[^\]]+\](?:\s*[;,]\s*\[@[^\]]+\])*)/g, (group) => {
    const keys = [...group.matchAll(/\[@([a-zA-Z0-9_.:-]+)\]/g)].map((m) => m[1]);
    if (!keys.some((k) => badKeys.has(k))) return group;
    const good = keys.filter((k) => !badKeys.has(k));
    if (good.length) return good.map((k) => `[@${k}]`).join("; ");
    return "<mark>[citation needed]</mark>";
  });

  // Catch any standalone [@bad] missed by the grouping regex
  for (const key of badKeys) {
    const esc = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp(`\\[@${esc}\\]`, "g"), "<mark>[citation needed]</mark>");
  }

  // Clean up awkward empty parentheses like "(<mark>[citation needed]</mark>)" left around single removed cites
  out = out.replace(/\(\s*<mark>\[citation needed\]<\/mark>\s*\)/g, "<mark>[citation needed]</mark>");

  // Remove stale bad references directly from any References heading in the HTML? Leave References to Build/Export so nothing unexpected disappears.
  const keptCount = citedKeys.size - removed.length;
  return { html: out, removed, keptCount };
}
