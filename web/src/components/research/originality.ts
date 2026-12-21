// Dynamic, evidence-grounded originality, citation-alignment & integrity verification.
// Zero pre-written buzzword lists or canned phrasing rules.
// Every finding is grounded directly in actual source evidence:
//   1. Exact & lexical-similarity comparison against the saved Source Library
//   2. Exact & lexical-similarity comparison against logged AI draft text
//   3. Self-repetition across manuscript sections
//   4. Citation-to-evidence grounding (checking [@key] claims vs cited paper title/abstract)
//   5. Live 7-database literature scan (Europe PMC, PubMed, OpenAlex, Crossref,
//      Semantic Scholar, ClinicalTrials.gov, DOAJ) reporting longest verbatim overlap
//      AND dynamic content-term containment similarity
//   6. Optional NDUVEX AI evidence-grounded critique (when VITE_AI_PROXY is configured)

import { ask, loadPrefs, PROXY } from "../../ai/client";
import { search, type Paper } from "./library";

const RUN = 6; // minimum consecutive words counted as verbatim overlap

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/[^a-z0-9%]+/g, " ")
    .trim();

const wordsOf = (s: string) => norm(s).split(" ").filter(Boolean);

function grams(w: string[], n = RUN): string[] {
  const out: string[] = [];
  for (let i = 0; i + n <= w.length; i++) out.push(w.slice(i, i + n).join(" "));
  return out;
}

/** Longest contiguous sequence of matching normalized words between two token arrays. */
function longestCommonRun(a: string[], b: string[]): string[] {
  if (!a.length || !b.length) return [];
  const bMap = new Map<string, number[]>();
  b.forEach((tok, idx) => {
    const arr = bMap.get(tok);
    if (arr) arr.push(idx);
    else bMap.set(tok, [idx]);
  });
  let bestStart = 0;
  let bestLen = 0;
  for (let i = 0; i < a.length; i++) {
    const positions = bMap.get(a[i]);
    if (!positions) continue;
    for (const j of positions) {
      let len = 0;
      while (i + len < a.length && j + len < b.length && a[i + len] === b[j + len]) len++;
      if (len > bestLen) {
        bestLen = len;
        bestStart = i;
      }
    }
  }
  return bestLen > 0 ? a.slice(bestStart, bestStart + bestLen) : [];
}

/**
 * Compute dynamic document frequency across a corpus so high-frequency function words
 * are automatically down-weighted without any hard-coded stopword list.
 */
function buildDocFreq(docs: string[][]): Map<string, number> {
  const df = new Map<string, number>();
  for (const tokens of docs) {
    for (const t of new Set(tokens)) df.set(t, (df.get(t) ?? 0) + 1);
  }
  return df;
}

/** Extract informative tokens dynamically using corpus document frequency and token length. */
function informativeTokens(tokens: string[], df: Map<string, number>, totalDocs: number): string[] {
  const maxDf = Math.max(2, Math.floor(totalDocs * 0.45));
  return [...new Set(tokens.filter((t) => t.length >= 4 && !/^\d+$/.test(t) && (df.get(t) ?? 0) <= maxDf))];
}

function containmentScore(aTokens: string[], bTokens: Set<string>): { score: number; shared: string[] } {
  if (!aTokens.length) return { score: 0, shared: [] };
  const shared = aTokens.filter((t) => bTokens.has(t));
  return { score: shared.length / aTokens.length, shared };
}

export const sentences = (text: string) =>
  text
    .split(/\n+/)
    .flatMap((p) => p.split(/(?<=[.!?])\s+(?=[A-Z0-9[(])/))
    .map((s) => s.trim())
    .filter(Boolean);

export type Hit = {
  section: string;
  sentence: string;
  kind: "library" | "ai" | "repeat" | "citation";
  share: number;
  source?: Paper;
  cited: boolean;
  matchedPhrase?: string;
  sharedTerms?: string[];
  note?: string;
};

export type OriginalityReport = {
  hits: Hit[];
  libraryHits: number;
  aiHits: number;
  repeatHits: number;
  citationGroundingFlags: number;
  citationNeededCount: number;
  blankCount: number;
  uncitedNumericCount: number;
  wordsChecked: number;
};

export function checkOriginality(
  sections: { title: string; text: string }[],
  library: Paper[],
  aiText: string[],
): Hit[] {
  return runOriginalityReport(sections, library, aiText).hits;
}

/**
 * Dynamic, evidence-grounded local originality & citation-alignment audit.
 * Compares the manuscript directly against saved library abstracts, logged AI drafts,
 * and other manuscript sections using contiguous n-grams and corpus-weighted lexical overlap.
 */
export function runOriginalityReport(
  sections: { title: string; text: string }[],
  library: Paper[],
  aiText: string[],
): OriginalityReport {
  const libByKey = new Map(library.map((p) => [p.key.toLowerCase(), p]));
  const libIndexed = library.map((p) => {
    const tokens = wordsOf(`${p.title}. ${p.abstract ?? ""}`);
    return { p, tokens, tokenSet: new Set(tokens), grams: new Set(grams(tokens, RUN)) };
  });

  const aiTokensList = aiText.map((t) => wordsOf(t));
  const aiGrams = new Set(aiTokensList.flatMap((ws) => grams(ws, RUN)));

  const allSentEntries: { section: string; sentence: string; words: string[] }[] = [];
  for (const sec of sections) {
    for (const s of sentences(sec.text)) {
      allSentEntries.push({ section: sec.title, sentence: s, words: wordsOf(s) });
    }
  }

  const corpus = [...allSentEntries.map((e) => e.words), ...libIndexed.map((l) => l.tokens)];
  const df = buildDocFreq(corpus);
  const totalDocs = Math.max(1, corpus.length);

  const seenSentences = new Map<string, string>();
  const hits: Hit[] = [];
  let libraryHits = 0;
  let aiHits = 0;
  let repeatHits = 0;
  let citationGroundingFlags = 0;
  let citationNeededCount = 0;
  let blankCount = 0;
  let uncitedNumericCount = 0;
  let wordsChecked = 0;

  for (const sec of sections) {
    citationNeededCount += (sec.text.match(/\[citation[^\]]*\]/gi) ?? []).length;
    blankCount += (sec.text.match(/\[(blank|verify|insert|todo)[^\]]*\]/gi) ?? []).length;
    const isLitLike = /intro|background|literature|review|discussion|context/i.test(sec.title);

    for (const s of sentences(sec.text)) {
      const ws = wordsOf(s);
      wordsChecked += ws.length;
      const g = grams(ws, RUN);
      const citeKeys = [...s.matchAll(/@([a-z0-9_-]+)/gi)].map((m) => m[1].toLowerCase());
      const cited = citeKeys.length > 0 || /\[\d+([,–-]\s*\d+)*\]/.test(s);
      const info = informativeTokens(ws, df, totalDocs);

      // 1. Dynamic library overlap (verbatim run OR high informative-term containment)
      if (ws.length >= 8 && libIndexed.length > 0) {
        let bestVerbatim: { p: Paper; phrase: string; share: number } | null = null;
        let bestSemantic: { p: Paper; score: number; shared: string[] } | null = null;

        for (const x of libIndexed) {
          if (g.length && x.grams.size) {
            const matchedCount = g.filter((k) => x.grams.has(k)).length;
            if (matchedCount > 0) {
              const phrase = longestCommonRun(ws, x.tokens).join(" ");
              const share = matchedCount / g.length;
              if (!bestVerbatim || share > bestVerbatim.share) {
                bestVerbatim = { p: x.p, phrase, share };
              }
            }
          }
          if (info.length >= 5) {
            const { score, shared } = containmentScore(info, x.tokenSet);
            if (score >= 0.72 && (!bestSemantic || score > bestSemantic.score)) {
              bestSemantic = { p: x.p, score, shared };
            }
          }
        }

        if (bestVerbatim) {
          libraryHits++;
          hits.push({
            section: sec.title,
            sentence: s,
            kind: "library",
            share: bestVerbatim.share,
            source: bestVerbatim.p,
            cited,
            matchedPhrase: bestVerbatim.phrase,
            note: cited
              ? `Verbatim overlap with cited source (@${bestVerbatim.p.key}) — paraphrase in your own words or use quotation marks.`
              : `Uncited verbatim overlap with @${bestVerbatim.p.key} — cite and paraphrase.`,
          });
        } else if (bestSemantic) {
          libraryHits++;
          hits.push({
            section: sec.title,
            sentence: s,
            kind: "library",
            share: bestSemantic.score,
            source: bestSemantic.p,
            cited,
            sharedTerms: bestSemantic.shared.slice(0, 8),
            note: `${Math.round(bestSemantic.score * 100)}% key-term overlap with @${bestSemantic.p.key} (possible close paraphrase).`,
          });
        }
      }

      // 2. Overlap against logged AI draft wording
      if (g.length && aiGrams.size) {
        const matched = g.filter((k) => aiGrams.has(k)).length;
        const share = matched / g.length;
        if (share >= 0.45) {
          aiHits++;
          hits.push({
            section: sec.title,
            sentence: s,
            kind: "ai",
            share,
            cited,
            note: `${Math.round(share * 100)}% contiguous wording matches a prior AI draft saved on this device.`,
          });
        }
      }

      // 3. Self-repetition across manuscript sections
      if (ws.length >= 9) {
        const key = ws.join(" ");
        const prevSec = seenSentences.get(key);
        if (prevSec) {
          repeatHits++;
          hits.push({
            section: sec.title,
            sentence: s,
            kind: "repeat",
            share: 1,
            cited,
            note: `Exact duplicate of a sentence already in "${prevSec}".`,
          });
        } else {
          seenSentences.set(key, sec.title);
        }
      }

      // 4. Evidence grounding for explicit [@key] citations
      for (const ck of citeKeys) {
        const p = libByKey.get(ck);
        if (!p) {
          citationGroundingFlags++;
          hits.push({
            section: sec.title,
            sentence: s,
            kind: "citation",
            share: 1,
            cited: true,
            note: `Citation @${ck} does not exist in your Source Library.`,
          });
        } else if (p.abstract && info.length >= 4) {
          const pTokens = new Set(wordsOf(`${p.title}. ${p.abstract}`));
          const { score, shared } = containmentScore(info, pTokens);
          if (score < 0.15) {
            citationGroundingFlags++;
            hits.push({
              section: sec.title,
              sentence: s,
              kind: "citation",
              share: score,
              source: p,
              cited: true,
              sharedTerms: shared,
              note: `Low evidence overlap (${Math.round(score * 100)}%) between this claim and the abstract of @${p.key} — verify the citation supports this sentence.`,
            });
          }
        }
      }

      // 5. Uncited numeric evidence in literature/discussion sections
      if (isLitLike && !cited && !/\[citation/i.test(s) && /\b\d+(\.\d+)?\s*(%|per cent|million|billion|fold)\b/i.test(s)) {
        uncitedNumericCount++;
      }
    }
  }

  return {
    hits,
    libraryHits,
    aiHits,
    repeatHits,
    citationGroundingFlags,
    citationNeededCount,
    blankCount,
    uncitedNumericCount,
    wordsChecked,
  };
}

const TASKS: [RegExp, string][] = [
  [/explain profile|suggest study/, "to summarise the structure and quality of the dataset and suggest research questions"],
  [/plan analysis/, "to propose analysis settings, which the authors reviewed before running the analysis themselves"],
  [/^interpret/, "to help interpret statistical output"],
  [/^library/, "to help summarise and compare published studies from their abstracts"],
  [/^(draft|improve|writer)/, "to draft or edit the wording of parts of the manuscript"],
  [/poster/, "to suggest a poster design"],
];
const MODEL_NAMES: Record<string, string> = { fast: "Fast", careful: "Careful" };

export function aiStatement(log: { task: string; model: string; outcome: string }[]): string {
  const used = log.filter((e) => e.outcome !== "drafted" && e.outcome !== "discarded");
  if (!used.length) return "Use of AI: No generative AI tools were used in preparing this manuscript.";
  const tasks = [...new Set(used.flatMap((e) => TASKS.filter(([re]) => re.test(e.task)).map(([, t]) => t)))];
  const models = [...new Set(used.map((e) => MODEL_NAMES[e.model] ?? "AI assist"))];
  const list = tasks.length > 1 ? `${tasks.slice(0, -1).join("; ")}; and ${tasks[tasks.length - 1]}` : tasks[0] ?? "to assist with writing";
  return `Use of AI: The authors used NDUVEX AI assist (${models.join(" and ")} mode), ${list}. [Confirm: no data that could identify a person were sent.] The authors checked every output against the data and the cited sources, rewrote it in their own words, and take full responsibility for the content. [Add or remove uses to match what you did, and check the journal's own wording.]`;
}

export type LiveOriginalityHit = {
  section: string;
  sentence: string;
  matchedTitle: string;
  matchedSource: string;
  matchedUrl: string;
  year: string;
  overlapPct: number;
  matchType: "verbatim" | "lexical";
  matchedPhrase: string;
  sharedTerms: string[];
  paper: Paper;
};

/**
 * Dynamic, evidence-grounded live originality scan across all 7 federated academic databases
 * (Europe PMC, PubMed, OpenAlex, Crossref, Semantic Scholar, ClinicalTrials.gov, DOAJ).
 * Selects up to 8 most information-dense substantive sentences across the manuscript,
 * extracts dynamic query terms using corpus document frequency (no hard-coded stopword list),
 * and reports both exact longest verbatim phrase overlap and dynamic term-containment similarity.
 */
export async function runLiveOriginalityScan(
  sections: { title: string; text: string }[],
  opts: {
    maxSentences?: number;
    includeAiCritique?: boolean;
    signal?: AbortSignal;
    onProgress?: (done: number, total: number, label: string) => void;
  } = {},
): Promise<{
  hits: LiveOriginalityHit[];
  checkedSentences: number;
  papersCompared: number;
  aiCritique?: string;
}> {
  const candidates: { section: string; sentence: string; words: string[] }[] = [];
  for (const sec of sections) {
    for (const s of sentences(sec.text)) {
      if (/\[citation|\[blank|\[todo|\[insert|\[verify/i.test(s)) continue;
      const ws = wordsOf(s);
      if (ws.length >= 10) candidates.push({ section: sec.title, sentence: s, words: ws });
    }
  }
  if (!candidates.length) return { hits: [], checkedSentences: 0, papersCompared: 0 };

  const df = buildDocFreq(candidates.map((c) => c.words));
  const totalDocs = candidates.length;
  const maxSentences = opts.maxSentences ?? 8;

  // Score sentences dynamically by number of distinctive content terms.
  const ranked = candidates
    .map((c) => ({ ...c, info: informativeTokens(c.words, df, totalDocs) }))
    .filter((c) => c.info.length >= 4)
    .sort((a, b) => b.info.length - a.info.length)
    .slice(0, maxSentences);

  const seenKeys = new Set<string>();
  const hits: LiveOriginalityHit[] = [];
  let papersCompared = 0;

  for (let i = 0; i < ranked.length; i++) {
    if (opts.signal?.aborted) break;
    const c = ranked[i];
    opts.onProgress?.(i, ranked.length, `Checking sentence ${i + 1}/${ranked.length} across 7 databases…`);

    const query = c.info.slice(0, 10).join(" ");
    const res = await search("all", query, {}, opts.signal);

    for (const p of res.papers) {
      papersCompared++;
      const pWords = wordsOf(`${p.title}. ${p.abstract ?? ""}`);
      if (pWords.length < 6) continue;
      const pSet = new Set(pWords);

      const commonRun = longestCommonRun(c.words, pWords);
      const { score, shared } = containmentScore(c.info, pSet);
      const hasVerbatim = commonRun.length >= 5;
      const hasLexical = score >= 0.65 && shared.length >= 5;
      if (!hasVerbatim && !hasLexical) continue;

      const dedupeKey = `${c.section}::${p.id}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);

      const url =
        p.url ||
        (p.doi
          ? `https://doi.org/${encodeURIComponent(p.doi)}`
          : p.pmid
            ? `https://pubmed.ncbi.nlm.nih.gov/${p.pmid}/`
            : "");
      const overlapPct = hasVerbatim
        ? Math.min(100, Math.round((commonRun.length / c.words.length) * 100))
        : Math.min(100, Math.round(score * 100));

      hits.push({
        section: c.section,
        sentence: c.sentence,
        matchedTitle: p.title,
        matchedSource: p.source,
        matchedUrl: url,
        year: p.year,
        overlapPct,
        matchType: hasVerbatim ? "verbatim" : "lexical",
        matchedPhrase: hasVerbatim ? commonRun.join(" ") : "",
        sharedTerms: shared.slice(0, 8),
        paper: p,
      });
    }
  }

  hits.sort((a, b) => (a.matchType === b.matchType ? b.overlapPct - a.overlapPct : a.matchType === "verbatim" ? -1 : 1));

  let aiCritique: string | undefined;
  if (opts.includeAiCritique && PROXY && !opts.signal?.aborted) {
    opts.onProgress?.(ranked.length, ranked.length, "Synthesizing evidence-grounded AI originality review…");
    const prefs = loadPrefs();
    const evidenceSummary = hits.length
      ? hits
          .slice(0, 8)
          .map(
            (h, idx) =>
              `[${idx + 1}] (${h.matchedSource} ${h.year}) "${h.matchedTitle}"\n` +
              `Manuscript (${h.section}): "${h.sentence}"\n` +
              (h.matchedPhrase ? `Verbatim overlap: "${h.matchedPhrase}"` : `Shared terms: ${h.sharedTerms.join(", ")}`),
          )
          .join("\n\n")
      : "No verbatim or high-lexical overlaps were detected across the retrieved abstracts.";
    try {
      aiCritique = await ask({
        system:
          "You are a research integrity reviewer. Base your assessment STRICTLY on the retrieved database evidence provided below. " +
          "Explain clearly which passages need paraphrasing or attribution and why. Never fabricate sources or try to evade AI detectors.",
        user: `Evidence from 7 live academic databases (${ranked.length} sentences checked vs ${papersCompared} retrieved papers):\n\n${evidenceSummary}`,
        prefs,
        signal: opts.signal ?? new AbortController().signal,
        onText: () => {},
      });
    } catch {
      aiCritique = undefined;
    }
  }

  opts.onProgress?.(ranked.length, ranked.length, "Done");
  return { hits, checkedSentences: ranked.length, papersCompared, aiCritique };
}
