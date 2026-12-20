// Originality checks that run on this device. They are not a plagiarism detector for the whole
// literature: they compare the manuscript with the abstracts in the researcher's own library,
// and with text that came from NDUVEX AI, so wording that is not yet the researcher's own can
// be found and rewritten. Journals run their own similarity check on submission.

import type { Paper } from "./library";

const RUN = 8; // words in a row that count as copied wording

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/\[[^\]]*\]/g, " ").replace(/[^a-z0-9%]+/g, " ").trim();
const wordsOf = (s: string) => norm(s).split(" ").filter(Boolean);
function grams(w: string[], n = RUN): string[] {
  const out: string[] = [];
  for (let i = 0; i + n <= w.length; i++) out.push(w.slice(i, i + n).join(" "));
  return out;
}
export const sentences = (text: string) => text.split(/\n+/).flatMap((p) => p.split(/(?<=[.!?])\s+(?=[A-Z0-9[(])/)).map((s) => s.trim()).filter(Boolean);

export type Hit = { section: string; sentence: string; kind: "library" | "ai"; share: number; source?: Paper; cited: boolean };

/**
 * Sentences that share a run of eight or more words with a library abstract or title, and
 * sentences still mostly in NDUVEX AI's words. `share` is the part of the sentence's
 * eight-word runs that match.
 */
export function checkOriginality(sections: { title: string; text: string }[], library: Paper[], aiText: string[]): Hit[] {
  const lib = library.map((p) => ({ p, g: new Set(grams(wordsOf(`${p.title}. ${p.abstract}`))) })).filter((x) => x.g.size);
  const ai = new Set(aiText.flatMap((t) => grams(wordsOf(t))));
  const hits: Hit[] = [];
  for (const sec of sections) {
    for (const s of sentences(sec.text)) {
      const g = grams(wordsOf(s));
      if (!g.length) continue;
      const cited = /\[@[a-z0-9]+|\[\d+([,–-]\s*\d+)*\]/.test(s);
      let best: { p: Paper; n: number } | null = null;
      for (const x of lib) {
        const n = g.filter((k) => x.g.has(k)).length;
        if (n && (!best || n > best.n)) best = { p: x.p, n };
      }
      if (best) hits.push({ section: sec.title, sentence: s, kind: "library", share: best.n / g.length, source: best.p, cited });
      else if (ai.size) {
        const n = g.filter((k) => ai.has(k)).length;
        if (n / g.length >= 0.6) hits.push({ section: sec.title, sentence: s, kind: "ai", share: n / g.length, cited });
      }
    }
  }
  return hits;
}

const TASKS: [RegExp, string][] = [
  [/explain profile|suggest study/, "to summarise the structure and quality of the dataset and suggest research questions"],
  [/plan analysis/, "to propose analysis settings, which the authors reviewed before running the analysis themselves"],
  [/^interpret/, "to help interpret statistical output"],
  [/^library/, "to help summarise and compare published studies from their abstracts"],
  [/^(draft|improve)/, "to draft or edit the wording of parts of the manuscript"],
  [/poster/, "to suggest a poster design"],
];
const MODEL_NAMES: Record<string, string> = { "deepseek-flash": "DeepSeek Flash", "deepseek-v4-pro": "DeepSeek V4 Pro" };

/**
 * A disclosure statement built from this device's AI log: which tasks the assistant was used for
 * and which model ran them. Journals following ICMJE and COPE ask authors to disclose this.
 */
export function aiStatement(log: { task: string; model: string; outcome: string }[]): string {
  const used = log.filter((e) => e.outcome !== "drafted" && e.outcome !== "discarded");
  if (!used.length) return "Use of AI: No generative AI tools were used in preparing this manuscript.";
  const tasks = [...new Set(used.flatMap((e) => TASKS.filter(([re]) => re.test(e.task)).map(([, t]) => t)))];
  const models = [...new Set(used.map((e) => MODEL_NAMES[e.model] ?? e.model))];
  const list = tasks.length > 1 ? `${tasks.slice(0, -1).join("; ")}; and ${tasks[tasks.length - 1]}` : tasks[0] ?? "to assist with writing";
  return `Use of AI: The authors used NDUVEX AI, an assistant in the NDUVEX software that runs on the ${models.join(" and ")} language model${models.length > 1 ? "s" : ""}, ${list}. [Confirm: no data that could identify a person were sent.] The authors checked every output against the data and the cited sources, rewrote it in their own words, and take full responsibility for the content. [Add or remove uses to match what you did, and check the journal's own wording.]`;
}
