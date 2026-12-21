// Agentic local grammar, spelling & academic-style checker.
// Runs 100% in this browser with instant feedback and safe one-click auto-fixes.

export type GrammarKind = "typo" | "repeat" | "spacing" | "concise" | "tone" | "length" | "punctuation";

export type GrammarIssue = {
  id: string;
  section: string;
  kind: GrammarKind;
  match: string;
  suggestion: string;
  explanation: string;
  excerpt: string;
  autoFix?: boolean;
};

export type GrammarReport = {
  issues: GrammarIssue[];
  wordsChecked: number;
  sentencesChecked: number;
  avgWordsPerSentence: number;
  passiveCount: number;
  safeFixCount: number;
};

const TYPOS: [RegExp, string, string][] = [
  [/\brecieve(d|s)?\b/gi, "receive", "Misspelling"],
  [/\boccured\b/gi, "occurred", "Misspelling (double r)"],
  [/\bseperate(ly|d)?\b/gi, "separate", "Misspelling"],
  [/\bteh\b/gi, "the", "Typo"],
  [/\bdefinately\b/gi, "definitely", "Misspelling"],
  [/\baccomodate\b/gi, "accommodate", "Misspelling (double c, double m)"],
  [/\benviroment(al)?\b/gi, "environment", "Misspelling"],
  [/\bstatisical\b/gi, "statistical", "Misspelling"],
  [/\bsignficant(ly)?\b/gi, "significant", "Misspelling"],
  [/\bexistance\b/gi, "existence", "Misspelling"],
  [/\bcomparision\b/gi, "comparison", "Misspelling"],
  [/\bindependant\b/gi, "independent", "Misspelling"],
  [/\bprevelance\b/gi, "prevalence", "Misspelling"],
  [/\bmortalitiy\b/gi, "mortality", "Misspelling"],
  [/\banaylsis\b/gi, "analysis", "Misspelling"],
  [/\bstudys\b/gi, "studies", "Plural spelling"],
  [/\buntill\b/gi, "until", "Misspelling"],
  [/\bwether\b/gi, "whether", "Possible confusable (weather/whether)"],
];

const WORDY: [RegExp, string, string][] = [
  [/\bin order to\b/gi, "to", "Tighter academic phrasing"],
  [/\bdue to the fact that\b/gi, "because", "Tighter academic phrasing"],
  [/\ba large number of\b/gi, "many", "Tighter academic phrasing"],
  [/\bat this point in time\b/gi, "now", "Tighter academic phrasing"],
  [/\bin spite of the fact that\b/gi, "although", "Tighter academic phrasing"],
  [/\bfor the purpose of\b/gi, "for", "Tighter academic phrasing"],
  [/\bwith regard to\b/gi, "regarding", "Tighter academic phrasing"],
  [/\butili[sz]e(d|s)?\b/gi, "use", "Plain verb preferred in journals"],
  [/\bprior to\b/gi, "before", "Plain preposition preferred"],
  [/\bsubsequent to\b/gi, "after", "Plain preposition preferred"],
];

const CONTRACTIONS: [RegExp, string][] = [
  [/\bdon['’]t\b/gi, "do not"],
  [/\bcan['’]t\b/gi, "cannot"],
  [/\bwon['’]t\b/gi, "will not"],
  [/\bisn['’]t\b/gi, "is not"],
  [/\bwasn['’]t\b/gi, "was not"],
  [/\baren['’]t\b/gi, "are not"],
  [/\bweren['’]t\b/gi, "were not"],
  [/\bdidn['’]t\b/gi, "did not"],
  [/\bdoesn['’]t\b/gi, "does not"],
  [/\bhaven['’]t\b/gi, "have not"],
  [/\bhasn['’]t\b/gi, "has not"],
  [/\bit['’]s\b/gi, "it is"],
];

const PASSIVE_RE = /\b(is|are|was|were|be|been|being)\s+\w+(ed|en)\s+by\b/gi;

function snippetAt(text: string, idx: number, len: number): string {
  const start = Math.max(0, idx - 28);
  const end = Math.min(text.length, idx + len + 28);
  return `${start > 0 ? "…" : ""}${text.slice(start, end).trim()}${end < text.length ? "…" : ""}`;
}

export function runGrammarReport(sections: { title: string; text: string }[]): GrammarReport {
  const issues: GrammarIssue[] = [];
  let wordsChecked = 0;
  let sentencesChecked = 0;
  let passiveCount = 0;
  let seq = 0;
  const push = (i: Omit<GrammarIssue, "id">) => issues.push({ ...i, id: `g_${++seq}` });

  for (const sec of sections) {
    const t = sec.text;
    const words = t.trim().split(/\s+/).filter(Boolean);
    wordsChecked += words.length;
    const sents = t.split(/(?<=[.!?])\s+/).map((x) => x.trim()).filter(Boolean);
    sentencesChecked += sents.length;
    passiveCount += (t.match(PASSIVE_RE) ?? []).length;

    // 1. Repeated consecutive words
    const repRe = /\b([a-z]{2,})\s+\1\b/gi;
    let m: RegExpExecArray | null;
    while ((m = repRe.exec(t)) !== null) {
      push({
        section: sec.title,
        kind: "repeat",
        match: m[0],
        suggestion: m[1],
        explanation: "Repeated consecutive word",
        excerpt: snippetAt(t, m.index, m[0].length),
        autoFix: true,
      });
    }

    // 2. Double spaces & space before punctuation
    const spRe = /[ ]{2,}|[ ]+([,.;:?!])/g;
    while ((m = spRe.exec(t)) !== null) {
      push({
        section: sec.title,
        kind: "spacing",
        match: m[0],
        suggestion: m[1] ? m[1] : " ",
        explanation: m[1] ? "Extra space before punctuation" : "Double space",
        excerpt: snippetAt(t, m.index, m[0].length),
        autoFix: true,
      });
    }

    // 3. Common academic typos
    for (const [re, sug, expl] of TYPOS) {
      re.lastIndex = 0;
      while ((m = re.exec(t)) !== null) {
        push({
          section: sec.title,
          kind: "typo",
          match: m[0],
          suggestion: m[0][0] === m[0][0].toUpperCase() ? sug[0].toUpperCase() + sug.slice(1) : sug,
          explanation: expl,
          excerpt: snippetAt(t, m.index, m[0].length),
          autoFix: true,
        });
      }
    }

    // 4. Wordy academic phrases
    for (const [re, sug, expl] of WORDY) {
      re.lastIndex = 0;
      while ((m = re.exec(t)) !== null) {
        push({
          section: sec.title,
          kind: "concise",
          match: m[0],
          suggestion: m[0][0] === m[0][0].toUpperCase() ? sug[0].toUpperCase() + sug.slice(1) : sug,
          explanation: expl,
          excerpt: snippetAt(t, m.index, m[0].length),
        });
      }
    }

    // 5. Informal contractions
    for (const [re, sug] of CONTRACTIONS) {
      re.lastIndex = 0;
      while ((m = re.exec(t)) !== null) {
        push({
          section: sec.title,
          kind: "tone",
          match: m[0],
          suggestion: m[0][0] === m[0][0].toUpperCase() ? sug[0].toUpperCase() + sug.slice(1) : sug,
          explanation: "Prefer full form in formal journal writing",
          excerpt: snippetAt(t, m.index, m[0].length),
        });
      }
    }

    // 6. Unmatched parentheses
    const openP = (t.match(/\(/g) ?? []).length;
    const closeP = (t.match(/\)/g) ?? []).length;
    if (openP !== closeP) {
      push({
        section: sec.title,
        kind: "punctuation",
        match: `(${openP} vs ${closeP})`,
        suggestion: "Balance parentheses",
        explanation: "Unmatched opening or closing parenthesis in this section",
        excerpt: sec.title,
      });
    }

    // 7. Long run-on sentences (> 38 words)
    for (const s of sents) {
      const wc = s.split(/\s+/).filter(Boolean).length;
      if (wc > 38) {
        push({
          section: sec.title,
          kind: "length",
          match: `${wc} words`,
          suggestion: "Split into 2 shorter sentences",
          explanation: "Long sentence may reduce readability",
          excerpt: `${s.slice(0, 120)}…`,
        });
      }
    }
  }

  return {
    issues,
    wordsChecked,
    sentencesChecked,
    avgWordsPerSentence: sentencesChecked ? Math.round((wordsChecked / sentencesChecked) * 10) / 10 : 0,
    passiveCount,
    safeFixCount: issues.filter((i) => i.autoFix).length,
  };
}

/** Apply safe deterministic fixes (repeated words, double spaces, space before punctuation, unambiguous typos) to plain HTML/text. */
export function applySafeGrammarFixes(html: string): { html: string; fixes: number } {
  let fixes = 0;
  let out = html.replace(/\b([a-z]{2,})\s+\1\b/gi, (_, w: string) => { fixes++; return w; });
  out = out.replace(/ +([,.;:?!])/g, (_, p: string) => { fixes++; return p; });
  out = out.replace(/([A-Za-z0-9.,;:])[ ]{2,}([A-Za-z0-9])/g, (_, a: string, b: string) => { fixes++; return `${a} ${b}`; });
  for (const [re, sug] of TYPOS) {
    out = out.replace(re, (orig, suffix?: string) => {
      fixes++;
      const fixed = typeof suffix === "string" && suffix ? `${sug}${suffix}` : sug;
      return orig[0] === orig[0].toUpperCase() ? fixed[0].toUpperCase() + fixed.slice(1) : fixed;
    });
  }
  return { html: out, fixes };
}
