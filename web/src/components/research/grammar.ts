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
};

export type GrammarReport = {
  issues: GrammarIssue[];
  wordsChecked: number;
  sentencesChecked: number;
  avgWordsPerSentence: number;
  enginesUsed: string[];
  language: GrammarLang;
  checkedAt: string;
  warnings: string[];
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
  return text.replace(/\[@[a-z0-9_;,\s-]+\]/gi, (m) => " ".repeat(m.length));
}

/**
 * Run a dynamic LanguageTool check across all supplied manuscript sections.
 */
export async function runDynamicGrammarCheck(
  sections: { title: string; text: string }[],
  opts: {
    language?: GrammarLang;
    includeAiReview?: boolean;
    signal?: AbortSignal;
    onProgress?: (done: number, total: number, label: string) => void;
  } = {},
): Promise<GrammarReport> {
  const language: GrammarLang = opts.language ?? "en-US";
  const counts = basicCounts(sections);
  const issues: GrammarIssue[] = [];
  const warnings: string[] = [];
  const enginesUsed: string[] = [];
  let seq = 0;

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
          const exactMatch = sec.text.slice(absStart, absStart + m.length).trim();
          if (!exactMatch || /^\[@/.test(exactMatch)) continue;
          // Skip punctuation flags triggered solely by masked citation placeholders.
          if (m.rule?.id === "WHITESPACE_RULE" && /\[@/.test(sec.text.slice(Math.max(0, absStart - 2), absStart + m.length + 2))) {
            continue;
          }
          issues.push({
            id: `lt_${++seq}`,
            section: sec.title,
            engine: "LanguageTool",
            category: m.rule?.category?.name || "Grammar",
            ruleId: m.rule?.id || "LANGUAGETOOL",
            match: exactMatch,
            replacements: (m.replacements ?? []).map((r) => r.value).filter(Boolean).slice(0, 4),
            explanation: m.message || m.shortMessage || m.rule?.description || "Suggested improvement",
            excerpt: m.context?.text?.trim() || exactMatch,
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

  // Optional dynamic AI academic-register & cross-section consistency critique.
  if (opts.includeAiReview && PROXY && nonEmpty.length > 0 && !opts.signal?.aborted) {
    opts.onProgress?.(doneSteps, totalSteps, "Running NDUVEX AI academic review…");
    const prefs = loadPrefs();
    const digest = nonEmpty
      .map((s) => `## ${s.title}\n${s.text.slice(0, 2200)}`)
      .join("\n\n")
      .slice(0, 14000);
    const system =
      "You are an academic copyeditor. Analyze ONLY the actual manuscript text provided. " +
      "Do NOT use canned buzzword lists or invent errors. Identify real grammar, syntax, tense-consistency, " +
      "clarity, or precision issues grounded in exact quotes from the text. " +
      "Respond ONLY with a valid JSON array of up to 15 objects with keys: " +
      '{"section": string, "category": string, "match": string (exact quote <=120 chars), "replacements": string[] (1-2 concrete rewrites), "explanation": string}.';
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
            if (!item.match || !item.explanation) continue;
            issues.push({
              id: `ai_${++seq}`,
              section: item.section || "Manuscript",
              engine: "NDUVEX AI",
              category: item.category || "Academic Style",
              ruleId: "AI_REVIEW",
              match: item.match.slice(0, 140),
              replacements: Array.isArray(item.replacements) ? item.replacements.filter(Boolean).slice(0, 2) : [],
              explanation: item.explanation,
              excerpt: item.match.slice(0, 160),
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
  };
}

/**
 * Safely apply a single dynamic suggestion returned by LanguageTool or NDUVEX AI inside editor HTML.
 * Only replaces the exact text inside visible text nodes (never inside HTML tags/attributes).
 */
export function applySingleReplacement(html: string, target: string, replacement: string): { html: string; applied: boolean } {
  if (!target || !replacement || target === replacement) return { html, applied: false };
  const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Match target only outside HTML tags.
  const re = new RegExp(`(?![^<]*>)${escaped}`);
  if (!re.test(html)) return { html, applied: false };
  return { html: html.replace(re, () => replacement), applied: true };
}
