// Dynamic, evidence-grounded grammar & academic-style agent.
// Zero pre-written typo, wordiness, contraction, or passive-voice regex lists.
// Every finding comes dynamically from:
//   1. LanguageTool live linguistic engine (https://api.languagetool.org/v2/check)
//   2. Optional NDUVEX AI deep academic review (when VITE_AI_PROXY is configured)

import { ask, loadPrefs, PROXY } from "../../ai/client";

export type GrammarLang = "en-US" | "en-GB" | "auto";

export type GrammarIssue = {
  id: string;
  section: string;
  engine: "LanguageTool" | "NDUVEX AI";
  category: string;
  ruleId: string;
  match: string;
  replacements: string[];
  explanation: string;
  excerpt: string;
  /** True for unknown-word spellcheck guesses (never blindly batch-applied). */
  isSpellingGuess?: boolean;
};

const IGNORE_KEY = "nduvex-grammar-ignore-v1";

export function loadIgnoredTerms(): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(IGNORE_KEY) ?? "[]");
    return new Set(Array.isArray(raw) ? raw.map((x) => String(x).toLowerCase()) : []);
  } catch {
    return new Set();
  }
}

export function addIgnoredTerm(term: string): Set<string> {
  const next = loadIgnoredTerms();
  next.add(term.trim().toLowerCase());
  try { localStorage.setItem(IGNORE_KEY, JSON.stringify([...next])); } catch { /* quota */ }
  return next;
}

export type GrammarReport = {
  issues: GrammarIssue[];
  wordsChecked: number;
  sentencesChecked: number;
  avgWordsPerSentence: number;
  enginesUsed: string[];
  language: GrammarLang;
  checkedAt: string;
  warnings: string[];
  filteredTermsCount: number;
};

type LtMatch = {
  message: string;
  shortMessage?: string;
  offset: number;
  length: number;
  replacements: { value: string }[];
  context: { text: string; offset: number; length: number };
  rule: { id: string; description?: string; category?: { id: string; name: string } };
};

type LtResponse = {
  matches?: LtMatch[];
  language?: { code?: string; name?: string };
};

const LT_ENDPOINT = "https://api.languagetool.org/v2/check";
const MAX_CHUNK = 12000;

function splitChunks(text: string, maxLen = MAX_CHUNK): { text: string; offset: number }[] {
  if (text.length <= maxLen) return [{ text, offset: 0 }];
  const out: { text: string; offset: number }[] = [];
  let pos = 0;
  while (pos < text.length) {
    let end = Math.min(text.length, pos + maxLen);
    if (end < text.length) {
      const nl = text.lastIndexOf("\n", end);
      const sp = text.lastIndexOf(" ", end);
      if (nl > pos + maxLen * 0.5) end = nl + 1;
      else if (sp > pos + maxLen * 0.5) end = sp + 1;
    }
    out.push({ text: text.slice(pos, end), offset: pos });
    pos = end;
  }
  return out;
}

function basicCounts(sections: { title: string; text: string }[]) {
  let wordsChecked = 0;
  let sentencesChecked = 0;
  for (const s of sections) {
    const trimmed = s.text.trim();
    if (!trimmed) continue;
    wordsChecked += trimmed.split(/\s+/).filter(Boolean).length;
    sentencesChecked += trimmed.split(/(?<=[.!?])\s+/).filter((x) => x.trim().length > 0).length;
  }
  return {
    wordsChecked,
    sentencesChecked,
    avgWordsPerSentence: sentencesChecked ? Math.round((wordsChecked / sentencesChecked) * 10) / 10 : 0,
  };
}

/**
 * Strip citation markers like [@key] so the linguistic engine doesn't flag citation keys as typos,
 * while keeping exact character lengths for offsets.
 */
function maskCitations(text: string): string {
  return text.replace(/\[[^\]]{1,120}\]/g, (m) => " ".repeat(m.length));
}

/**
 * Run a dynamic LanguageTool check across all supplied manuscript sections.
 */
export async function runDynamicGrammarCheck(
  sections: { title: string; text: string }[],
  opts: {
    language?: GrammarLang;
    includeAiReview?: boolean;
    knownTerms?: Set<string>;
    signal?: AbortSignal;
    onProgress?: (done: number, total: number, label: string) => void;
  } = {},
): Promise<GrammarReport> {
  const language: GrammarLang = opts.language ?? "en-US";
  const counts = basicCounts(sections);
  const issues: GrammarIssue[] = [];
  const warnings: string[] = [];
  const enginesUsed: string[] = [];
  const ignored = loadIgnoredTerms();
  const known = opts.knownTerms ?? new Set<string>();
  let seq = 0;
  let filteredTermsCount = 0;

  // Dynamically detect acronyms defined in parentheses inside the manuscript (e.g. "(IUFD)", "(GDM)").
  const definedAcronyms = new Set<string>();
  for (const s of sections) {
    for (const m of s.text.matchAll(/\(([A-Z][A-Za-z0-9-]{1,9})\)/g)) {
      definedAcronyms.add(m[1].toLowerCase());
    }
  }

  const nonEmpty = sections.filter((s) => s.text.trim().length > 0);
  const totalSteps = nonEmpty.length + (opts.includeAiReview && PROXY ? 1 : 0);
  let doneSteps = 0;
  let ltSucceeded = false;

  for (const sec of nonEmpty) {
    if (opts.signal?.aborted) break;
    opts.onProgress?.(doneSteps, totalSteps, `Checking "${sec.title}" with LanguageTool…`);
    const masked = maskCitations(sec.text);
    const chunks = splitChunks(masked);

    for (const chunk of chunks) {
      if (opts.signal?.aborted) break;
      const body = new URLSearchParams({
        text: chunk.text,
        language,
        enabledOnly: "false",
      });
      try {
        const res = await fetch(LT_ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
          body,
          signal: opts.signal,
        });
        if (!res.ok) {
          warnings.push(`LanguageTool returned HTTP ${res.status} on "${sec.title}".`);
          continue;
        }
        const data = (await res.json()) as LtResponse;
        ltSucceeded = true;
        for (const m of data.matches ?? []) {
          const absStart = chunk.offset + m.offset;
          const rawMatch = sec.text.slice(absStart, absStart + m.length);
          const exactMatch = rawMatch.trim();
          if (!exactMatch || /^\[/.test(exactMatch)) continue;
          const ruleId = m.rule?.id || "LANGUAGETOOL";
          // Skip ANY LanguageTool match overlapping or immediately adjacent to a masked [@key] or [...] placeholder.
          const windowAround = sec.text.slice(Math.max(0, absStart - 2), absStart + m.length + 2);
          if (/\[@|\[[^\]]*\]/.test(windowAround)) {
            continue;
          }
          const isSpellingGuess = /^MORFOLOGIK_RULE/i.test(ruleId);
          if (isSpellingGuess) {
            const lower = exactMatch.toLowerCase();
            const isAcronym = /^[A-Z0-9-]{2,10}$/.test(exactMatch) || /\d/.test(exactMatch) || definedAcronyms.has(lower);
            // Skip if user explicitly ignored it, it's an acronym, or it appears verbatim in the saved Source Library!
            if (ignored.has(lower) || isAcronym || known.has(lower)) {
              filteredTermsCount++;
              continue;
            }
          }
          issues.push({
            id: `lt_${++seq}`,
            section: sec.title,
            engine: "LanguageTool",
            category: m.rule?.category?.name || "Grammar",
            ruleId,
            match: exactMatch,
            replacements: (m.replacements ?? []).map((r) => r.value).filter(Boolean).slice(0, 4),
            explanation: m.message || m.shortMessage || m.rule?.description || "Suggested improvement",
            excerpt: m.context?.text?.trim() || exactMatch,
            isSpellingGuess,
          });
        }
      } catch (e) {
        if ((e as Error).name === "AbortError") throw e;
        warnings.push(`Could not reach LanguageTool API for "${sec.title}".`);
      }
    }
    doneSteps++;
  }

  if (ltSucceeded) enginesUsed.push("LanguageTool API");

  // Layer 2 (permanent protection against false-positive scientific/medical typos):
  // Dynamically verify every remaining unknown-word flag in ONE batch call.
  // Legitimate English, Latin, biomedical, statistical, drug, anatomical, UK/US, and proper-noun
  // terms are silently removed. If AI verification is unavailable, suppress unverified spellcheck
  // guesses rather than falsely flagging real research terminology.
  const spellFlags = issues.filter((i) => i.isSpellingGuess);
  if (spellFlags.length > 0 && !opts.signal?.aborted) {
    const uniqueWords = [...new Set(spellFlags.map((i) => i.match))];
    const verifiedTypos = new Map<string, { suggestion: string; reason: string }>();
    if (PROXY) {
      opts.onProgress?.(doneSteps, totalSteps, `Verifying ${uniqueWords.length} unfamiliar term${uniqueWords.length === 1 ? "" : "s"}…`);
      try {
        const raw = await ask({
          system:
            "You are a scientific and medical copyeditor verifying spellcheck flags. " +
            "You will receive a JSON array of words that a general-purpose English spellchecker did not recognize. " +
            "Return ONLY a JSON array of objects for words that are GENUINE misspellings or typos: " +
            '[{"word": string, "suggestion": string, "reason": string}]. ' +
            "STRICTLY EXCLUDE every legitimate word: English (US or UK spelling), medical/clinical/anatomical/biomedical/Latin terms " +
            "(e.g. mellitus, hyperglycaemia, preeclampsia, nulliparous, macrosomia, utero), drug names, statistical/method terms, " +
            "acronyms/abbreviations, author/journal/place/organization names, and hyphenated compounds. " +
            "If all words are legitimate, return [].",
          user: JSON.stringify(uniqueWords.slice(0, 120)),
          prefs: loadPrefs(),
          signal: opts.signal ?? new AbortController().signal,
          onText: () => {},
        });
        const matchArr = raw.match(/\[[\s\S]*\]/);
        if (matchArr) {
          const parsed = JSON.parse(matchArr[0]) as Array<{ word?: string; suggestion?: string; reason?: string }>;
          if (Array.isArray(parsed)) {
            for (const p of parsed) {
              const w = (p.word ?? "").trim();
              const sug = (p.suggestion ?? "").trim();
              if (!w || !sug || sug.toLowerCase() === w.toLowerCase() || sug.split(/\s+/).length > 3) continue;
              verifiedTypos.set(w.toLowerCase(), { suggestion: sug, reason: p.reason || "Verified misspelling" });
            }
          }
        }
      } catch {
        // On network/parse error, keep verifiedTypos empty so no legitimate term is falsely flagged.
      }
    }
    const kept: GrammarIssue[] = [];
    for (const iss of issues) {
      if (!iss.isSpellingGuess) {
        kept.push(iss);
        continue;
      }
      const v = verifiedTypos.get(iss.match.toLowerCase());
      if (v) {
        kept.push({
          ...iss,
          category: "Verified Typo",
          replacements: [v.suggestion],
          explanation: v.reason,
          isSpellingGuess: false,
        });
      } else {
        filteredTermsCount++;
      }
    }
    issues.length = 0;
    issues.push(...kept);
  }

  // Optional dynamic AI academic-register & cross-section consistency critique.
  if (opts.includeAiReview && PROXY && nonEmpty.length > 0 && !opts.signal?.aborted) {
    opts.onProgress?.(doneSteps, totalSteps, "Running NDUVEX AI academic review…");
    const prefs = loadPrefs();
    const digest = nonEmpty
      .map((s) => `## ${s.title}\n${s.text.slice(0, 2200)}`)
      .join("\n\n")
      .slice(0, 14000);
    const fullText = nonEmpty.map((s) => s.text).join("\n");
    const noOpRe = /\b(no change(?:s)? (?:required|needed)|flagged in error|correct as written|no error(?:s)?|keep as is|no replacement needed)\b/i;
    const system =
      "You are an academic copyeditor. Analyze ONLY the actual manuscript text provided. " +
      "Do NOT use canned buzzword lists or invent errors. Identify real grammar, syntax, tense-consistency, " +
      "clarity, or precision issues grounded in exact verbatim quotes from the text. " +
      "Skip anything that needs no change. Respond ONLY with a valid JSON array of up to 15 objects with keys: " +
      '{"section": string, "category": string, "match": string (exact verbatim quote <=120 chars), "replacements": string[] (1-2 concrete rewrites), "explanation": string}.';
    try {
      const raw = await ask({
        system,
        user: digest,
        prefs,
        signal: opts.signal ?? new AbortController().signal,
        onText: () => {},
      });
      const jsonMatch = raw.match(/\[[\s\S]*\]/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]) as Array<{
          section?: string;
          category?: string;
          match?: string;
          replacements?: string[];
          explanation?: string;
        }>;
        if (Array.isArray(parsed)) {
          enginesUsed.push("NDUVEX AI");
          for (const item of parsed) {
            const m = (item.match ?? "").trim();
            const exp = (item.explanation ?? "").trim();
            if (!m || !exp || m.length > 180 || noOpRe.test(exp)) continue;
            // Require verbatim presence in the manuscript so we never splice a truncated/hallucinated quote.
            if (!fullText.includes(m)) continue;
            const reps = (Array.isArray(item.replacements) ? item.replacements : [])
              .map((r) => (typeof r === "string" ? r.trim() : ""))
              .filter((r) => r && r.toLowerCase() !== m.toLowerCase() && !noOpRe.test(r))
              .slice(0, 2);
            if (!reps.length) continue;
            issues.push({
              id: `ai_${++seq}`,
              section: item.section || "Manuscript",
              engine: "NDUVEX AI",
              category: item.category || "Academic Style",
              ruleId: "AI_REVIEW",
              match: m,
              replacements: reps,
              explanation: exp,
              excerpt: m.slice(0, 160),
            });
          }
        }
      }
    } catch (e) {
      if ((e as Error).name !== "AbortError") {
        warnings.push(e instanceof Error ? e.message : "NDUVEX AI grammar review could not complete.");
      }
    }
    doneSteps++;
  }

  opts.onProgress?.(totalSteps, totalSteps, "Done");

  return {
    issues,
    ...counts,
    enginesUsed,
    language,
    checkedAt: new Date().toISOString(),
    warnings,
    filteredTermsCount,
  };
}

const escHtmlText = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * Safely apply a single dynamic suggestion returned by LanguageTool or NDUVEX AI inside editor HTML.
 * - Never matches inside HTML tags/attributes.
 * - Enforces word boundaries when `target` starts/ends with a word char (prevents "fact" matching inside "factors").
 * - Escapes HTML entities in `replacement` (unless `opts.rawHtml` is true).
 * - Uses `opts.context` (excerpt) to disambiguate when `target` appears multiple times.
 */
export function applySingleReplacement(
  html: string,
  target: string,
  replacement: string,
  opts?: { context?: string; rawHtml?: boolean },
): { html: string; applied: boolean } {
  if (!target || !replacement || target === replacement) return { html, applied: false };
  const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const startBoundary = /^\w/.test(target) ? "\\b" : "";
  const endBoundary = /\w$/.test(target) ? "\\b" : "";
  const re = new RegExp(`(?![^<]*>)${startBoundary}${escaped}${endBoundary}`, "g");

  const matches: { index: number; length: number }[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    matches.push({ index: m.index, length: m[0].length });
  }
  if (!matches.length) return { html, applied: false };

  let chosen = matches[0];
  if (matches.length > 1 && opts?.context) {
    const normPlain = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
    const ctxNorm = normPlain(opts.context);
    const ctxTokens = ctxNorm.replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w.length >= 3);
    const blockOf = (idx: number, len: number) => {
      const before = html.slice(Math.max(0, idx - 400), idx);
      const after = html.slice(idx + len, Math.min(html.length, idx + len + 400));
      const openCut = Math.max(before.lastIndexOf("</p>"), before.lastIndexOf("</li>"), before.lastIndexOf("<p"), before.lastIndexOf("<li"));
      const closeRel = after.search(/<\/(?:p|li|h[1-4])>/i);
      const left = openCut >= 0 ? before.slice(openCut) : before;
      const right = closeRel >= 0 ? after.slice(0, closeRel) : after;
      return normPlain(left + html.slice(idx, idx + len) + right);
    };
    let bestScore = -1;
    for (const hit of matches) {
      const block = blockOf(hit.index, hit.length);
      let score = 0;
      if (ctxNorm && block.includes(ctxNorm)) score += 1000;
      if (ctxTokens.length) {
        score += ctxTokens.filter((w) => block.includes(w)).length;
      }
      if (score > bestScore) {
        bestScore = score;
        chosen = hit;
      }
    }
  }

  const safeRep = opts?.rawHtml ? replacement : escHtmlText(replacement);
  const out = html.slice(0, chosen.index) + safeRep + html.slice(chosen.index + chosen.length);
  return { html: out, applied: true };
}
