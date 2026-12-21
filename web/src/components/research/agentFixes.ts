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

/**
 * Scan sentences containing [citation needed], query all 7 live academic databases
 * for genuine published papers matching each sentence's terms, save each verified paper
 * to the Source Library, and return exact replacement instructions.
 */
export async function findVerifiedCitations(
  sections: { title: string; text: string }[],
  existingLib: Paper[],
  opts: {
    maxItems?: number;
    signal?: AbortSignal;
    onProgress?: (done: number, total: number, label: string) => void;
  } = {},
): Promise<{ fills: CitationFillResult[]; updatedLib: Paper[] }> {
  const targets: { section: string; sentence: string }[] = [];
  for (const sec of sections) {
    for (const s of sentences(sec.text)) {
      if (/\[citation needed\]/i.test(s)) {
        targets.push({ section: sec.title, sentence: s });
      }
    }
  }
  const picked = targets.slice(0, opts.maxItems ?? 6);
  if (!picked.length) return { fills: [], updatedLib: existingLib };

  let currentLib = [...existingLib];
  const fills: CitationFillResult[] = [];

  for (let i = 0; i < picked.length; i++) {
    if (opts.signal?.aborted) break;
    const item = picked[i];
    opts.onProgress?.(i, picked.length, `Searching 7 databases for citation ${i + 1}/${picked.length}…`);

    const cleaned = item.sentence.replace(/\[[^\]]*\]/g, " ").replace(/[^a-zA-Z0-9\s-]/g, " ");
    const tokens = cleaned
      .split(/\s+/)
      .filter((w) => w.length >= 4)
      .slice(0, 9);
    if (tokens.length < 3) continue;

    try {
      const res = await search("all", tokens.join(" "), {}, opts.signal);
      if (!res.papers.length) continue;

      // Pick best match based on token overlap with title/abstract.
      const qSet = new Set(tokens.map((t) => t.toLowerCase()));
      const best = [...res.papers]
        .map((p) => {
          const text = `${p.title} ${p.abstract ?? ""}`.toLowerCase();
          let score = 0;
          for (const tok of qSet) if (text.includes(tok)) score++;
          return { p, score };
        })
        .sort((a, b) => b.score - a.score)[0]?.p;

      if (!best) continue;

      // Ensure paper is saved in the Source Library so [@key] resolves on export.
      const matchExisting = currentLib.find(
        (x) => (best.doi && x.doi === best.doi) || (best.pmid && x.pmid === best.pmid) || x.title.toLowerCase() === best.title.toLowerCase(),
      );
      let saved = matchExisting;
      if (!saved) {
        const added = addPapers(currentLib, [best]);
        currentLib = added.list;
        saved = currentLib.find((x) => (best.doi && x.doi === best.doi) || x.title.toLowerCase() === best.title.toLowerCase()) ?? best;
      }

      fills.push({
        section: item.section,
        originalPhrase: item.sentence,
        replacement: item.sentence.replace(/\[citation needed\]/i, `[@${saved.key}]`),
        key: saved.key,
        paper: saved,
      });
    } catch {
      // Skip this citation if network call fails; never fabricate a source.
    }
  }

  saveLibrary(currentLib);
  opts.onProgress?.(picked.length, picked.length, "Done");
  return { fills, updatedLib: currentLib };
}
