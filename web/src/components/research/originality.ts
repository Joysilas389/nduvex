// Comprehensive local originality, human-writing & academic-integrity checks.
// Runs 100% on this device. This is NOT a substitute for a journal's external
// similarity checker, nor is it designed to evade AI detectors: its purpose is
// to help researchers spot copied phrasing, duplicated passages, unverified
// placeholders, and overused AI filler so every manuscript reads clearly and honestly.

import { search, type Paper } from "./library";

const RUN = 8; // words in a row that count as overlapping wording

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

export const sentences = (text: string) =>
  text
    .split(/\n+/)
    .flatMap((p) => p.split(/(?<=[.!?])\s+(?=[A-Z0-9[(])/))
    .map((s) => s.trim())
    .filter(Boolean);

/** Overused AI filler words/phrases paired with plain-English human alternatives. */
const BUZZWORDS: [RegExp, string, string][] = [
  [/\bdelv(e|es|ed|ing)\b/gi, "delve", "examine / analyse / explore"],
  [/\btapestry\b/gi, "tapestry", "mix / pattern / range"],
  [/\blandscape\b/gi, "landscape", "field / setting / area"],
  [/\bpivotal\b/gi, "pivotal", "key / central / main"],
  [/\bunderscore(s|d)?\b/gi, "underscore", "show / highlight / confirm"],
  [/\bshowcase(s|d)?\b/gi, "showcase", "present / display / show"],
  [/\bleverag(e|es|ed|ing)\b/gi, "leverage", "use / apply"],
  [/\bseamless(ly)?\b/gi, "seamless", "smooth / direct"],
  [/\bholistic\b/gi, "holistic", "broad / full / combined"],
  [/\bmultifaceted\b/gi, "multifaceted", "complex / varied"],
  [/\btransformative\b/gi, "transformative", "major / substantial"],
  [/\bgroundbreaking\b/gi, "groundbreaking", "new / first"],
  [/\bgame[- ]changer\b/gi, "game-changer", "major advance"],
  [/\bcutting[- ]edge\b/gi, "cutting-edge", "recent / current"],
  [/\bparadigm\b/gi, "paradigm", "model / approach"],
  [/\bintricate\b/gi, "intricate", "detailed / complex"],
  [/\bmyriad\b/gi, "myriad", "many"],
  [/\btestament\b/gi, "testament", "evidence / sign"],
  [/\bsynergy\b/gi, "synergy", "combined effect"],
  [/\bunleash(es|ed|ing)?\b/gi, "unleash", "enable / release"],
  [/\bfoster(s|ed|ing)?\b/gi, "foster", "support / encourage"],
  [/\bharness(es|ed|ing)?\b/gi, "harness", "use"],
  [/\bparamount\b/gi, "paramount", "essential / primary"],
  [/\bever[- ]evolving\b/gi, "ever-evolving", "changing"],
  [/\bin the realm of\b/gi, "in the realm of", "in"],
  [/\bit is important to note\b/gi, "it is important to note", "(delete or state the point directly)"],
  [/\bit is worth noting\b/gi, "it is worth noting", "(delete or state the point directly)"],
  [/\bplays a (crucial|vital|pivotal|key) role\b/gi, "plays a crucial/vital role", "drives / affects / helps"],
  [/\bsheds? light on\b/gi, "sheds light on", "clarifies / explains / shows"],
  [/\bpaves? the way\b/gi, "paves the way", "enables / prepares for"],
  [/\bbridges? the gap\b/gi, "bridges the gap", "connects / addresses"],
  [/\bin today['’]s world\b/gi, "in today's world", "currently / today"],
  [/\bgrowing body of literature\b/gi, "growing body of literature", "recent studies"],
];

export type Hit = {
  section: string;
  sentence: string;
  kind: "library" | "ai" | "repeat" | "buzzword";
  share: number;
  source?: Paper;
  cited: boolean;
  note?: string;
};

export type OriginalityReport = {
  hits: Hit[];
  libraryHits: number;
  aiHits: number;
  repeatHits: number;
  buzzwordHits: number;
  citationNeededCount: number;
  blankCount: number;
  uncitedStatCount: number;
  wordsChecked: number;
};

/**
 * Legacy helper returning the flat list of flagged sentences.
 */
export function checkOriginality(
  sections: { title: string; text: string }[],
  library: Paper[],
  aiText: string[],
): Hit[] {
  return runOriginalityReport(sections, library, aiText).hits;
}

/**
 * Comprehensive local originality & academic-integrity audit covering:
 *  - Library abstract/title overlaps (8+ consecutive words, noting cited vs uncited)
 *  - Logged AI draft overlaps (8+ consecutive words)
 *  - Self-repetition across or within sections
 *  - Overused AI buzzwords & filler clichés (with plain-English suggestions)
 *  - Unfilled [citation needed] and [blank] placeholders
 *  - Uncited numeric claims in Literature / Introduction / Discussion sections
 */
export function runOriginalityReport(
  sections: { title: string; text: string }[],
  library: Paper[],
  aiText: string[],
): OriginalityReport {
  const lib = library
    .map((p) => ({ p, g: new Set(grams(wordsOf(`${p.title}. ${p.abstract}`))) }))
    .filter((x) => x.g.size);
  const ai = new Set(aiText.flatMap((t) => grams(wordsOf(t))));
  const seenSentences = new Map<string, string>();

  const hits: Hit[] = [];
  let libraryHits = 0;
  let aiHits = 0;
  let repeatHits = 0;
  let buzzwordHits = 0;
  let citationNeededCount = 0;
  let blankCount = 0;
  let uncitedStatCount = 0;
  let wordsChecked = 0;

  for (const sec of sections) {
    citationNeededCount += (sec.text.match(/\[citation[^\]]*\]/gi) ?? []).length;
    blankCount += (sec.text.match(/\[(blank|verify|insert|todo)[^\]]*\]/gi) ?? []).length;
    const isLitLike = /intro|background|literature|review|discussion|context/i.test(sec.title);

    for (const s of sentences(sec.text)) {
      const ws = wordsOf(s);
      wordsChecked += ws.length;
      const g = grams(ws);
      const cited = /\[@[a-z0-9]+|\[\d+([,–-]\s*\d+)*\]/i.test(s);

      // 1. Check library overlap
      if (g.length) {
        let best: { p: Paper; n: number } | null = null;
        for (const x of lib) {
          const n = g.filter((k) => x.g.has(k)).length;
          if (n && (!best || n > best.n)) best = { p: x.p, n };
        }
        if (best) {
          libraryHits++;
          hits.push({
            section: sec.title,
            sentence: s,
            kind: "library",
            share: best.n / g.length,
            source: best.p,
            cited,
            note: cited ? "Cited, but still rephrase in your own words." : "Uncited overlap — cite source and paraphrase.",
          });
        } else if (ai.size) {
          // 2. Check logged AI draft wording overlap
          const n = g.filter((k) => ai.has(k)).length;
          if (n / g.length >= 0.5) {
            aiHits++;
            hits.push({
              section: sec.title,
              sentence: s,
              kind: "ai",
              share: n / g.length,
              cited,
              note: "Matches prior AI draft wording — review and rewrite in your own voice.",
            });
          }
        }
      }

      // 3. Check exact/near self-repetition (sentences >= 10 words)
      if (ws.length >= 10) {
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
            note: `Repeated from "${prevSec}".`,
          });
        } else {
          seenSentences.set(key, sec.title);
        }
      }

      // 4. Check AI buzzwords & filler clichés
      const foundBuzz: string[] = [];
      for (const [re, label, hint] of BUZZWORDS) {
        re.lastIndex = 0;
        if (re.test(s)) foundBuzz.push(`"${label}" → ${hint}`);
      }
      if (foundBuzz.length) {
        buzzwordHits += foundBuzz.length;
        hits.push({
          section: sec.title,
          sentence: s,
          kind: "buzzword",
          share: Math.min(1, foundBuzz.length / 3),
          cited,
          note: foundBuzz.slice(0, 3).join(" · "),
        });
      }

      // 5. Check potentially uncited external stats in lit/background/discussion
      if (isLitLike && !cited && !/\[citation/i.test(s) && /\b\d+(\.\d+)?\s*(%|per cent|million|billion|fold)\b/i.test(s)) {
        uncitedStatCount++;
      }
    }
  }

  return {
    hits,
    libraryHits,
    aiHits,
    repeatHits,
    buzzwordHits,
    citationNeededCount,
    blankCount,
    uncitedStatCount,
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

/**
 * A disclosure statement built from this device's AI log: which tasks the assistant was used for
 * and which mode ran them. Journals following ICMJE and COPE ask authors to disclose this.
 */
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
  matchedPhrase: string;
  paper: Paper;
};

const STOP_WORDS = new Set([
  "the", "and", "for", "that", "this", "with", "from", "were", "was", "are", "have", "has", "had",
  "not", "but", "into", "between", "among", "more", "than", "their", "which", "when", "where", "also",
  "such", "both", "been", "being", "may", "can", "will", "would", "could", "should", "they", "them",
]);

/**
 * Agentic live originality scan across all 7 federated academic databases (Europe PMC, PubMed,
 * OpenAlex, Crossref, Semantic Scholar, ClinicalTrials.gov, DOAJ).
 * Selects up to 3 longest substantive sentences from the manuscript, queries live indexes with
 * key terms, and compares returned titles/abstracts using 7-word n-grams to report real verbatim
 * overlap honestly. Never fabricates matches or tries to evade AI detectors.
 */
export async function runLiveOriginalityScan(
  sections: { title: string; text: string }[],
  signal?: AbortSignal,
): Promise<{ hits: LiveOriginalityHit[]; checkedSentences: number; papersCompared: number }> {
  const candidates: { section: string; sentence: string; words: string[] }[] = [];
  for (const sec of sections) {
    for (const s of sentences(sec.text)) {
      if (/\[citation|\[blank|\[todo|\[insert|\[verify/i.test(s)) continue;
      const ws = wordsOf(s);
      if (ws.length >= 12) candidates.push({ section: sec.title, sentence: s, words: ws });
    }
  }
  const picked = candidates.sort((a, b) => b.words.length - a.words.length).slice(0, 3);
  if (!picked.length) return { hits: [], checkedSentences: 0, papersCompared: 0 };

  const LIVE_N = 7;
  const seenKeys = new Set<string>();
  const hits: LiveOriginalityHit[] = [];
  let papersCompared = 0;

  for (const c of picked) {
    if (signal?.aborted) break;
    const keywords = c.words.filter((w) => w.length >= 4 && !STOP_WORDS.has(w)).slice(0, 10);
    if (keywords.length < 4) continue;
    const res = await search("all", keywords.join(" "), {}, signal);
    const sGrams = grams(c.words, LIVE_N);
    if (!sGrams.length) continue;

    for (const p of res.papers) {
      papersCompared++;
      const pText = `${p.title}. ${p.abstract ?? ""}`.trim();
      const pWords = wordsOf(pText);
      if (pWords.length < LIVE_N) continue;
      const pSet = new Set(grams(pWords, LIVE_N));
      const matched = sGrams.filter((g) => pSet.has(g));
      if (!matched.length) continue;

      const dedupeKey = `${c.section}::${p.id}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);

      const url = p.url || (p.doi ? `https://doi.org/${encodeURIComponent(p.doi)}` : p.pmid ? `https://pubmed.ncbi.nlm.nih.gov/${p.pmid}/` : "");
      hits.push({
        section: c.section,
        sentence: c.sentence,
        matchedTitle: p.title,
        matchedSource: p.source,
        matchedUrl: url,
        year: p.year,
        overlapPct: Math.min(100, Math.round((matched.length / sGrams.length) * 100)),
        matchedPhrase: matched[0],
        paper: p,
      });
    }
  }

  hits.sort((a, b) => b.overlapPct - a.overlapPct);
  return { hits, checkedSentences: picked.length, papersCompared };
}

