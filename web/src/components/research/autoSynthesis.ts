import { ask, loadPrefs, PROXY } from "../../ai/client";
import { isNonResearchJunk, type Paper } from "./library";

export interface ExtractedStudy {
  key: string;
  citation: string;
  title: string;
  year: string;
  journal: string;
  design: string;
  sampleN: string;
  findings: string;
  source: string;
}

export interface ExcludedStudy {
  key: string;
  title: string;
  reason: string;
}

export interface SynthesisResult {
  identified: number;
  byDatabase: [string, number][];
  duplicatesRemoved: number;
  screened: number;
  excluded: ExcludedStudy[];
  included: ExtractedStudy[];
  prismaSvgDataUrl: string;
  table1Html: string;
  resultsNarrativeHtml: string;
  resultsNotesText: string;
}

const STOP = new Set([
  "the", "and", "for", "with", "from", "that", "this", "among", "about", "into", "their", "study", "studies",
  "review", "systematic", "meta", "analysis", "associated", "factors", "prevalence", "women", "patients", "using",
  "between", "during", "after", "before", "based", "clinical", "outcomes", "risk", "prediction", "model", "models",
]);

function topicKeywords(topic: string): string[] {
  return [...new Set(topic.toLowerCase().replace(/[^a-z0-9\s-]/g, " ").split(/\s+/).filter((w) => w.length >= 3 && !STOP.has(w)))].slice(0, 10);
}

function detectDesign(p: Paper): string {
  const txt = `${p.title} ${p.abstract ?? ""}`.toLowerCase();
  if (/randomi[sz]ed controlled trial|\brct\b/.test(txt)) return "Randomized controlled trial";
  if (/systematic review|meta-analysis/.test(txt)) return "Systematic review / meta-analysis";
  if (/prospective cohort|prospective study/.test(txt)) return "Prospective cohort";
  if (/retrospective cohort|retrospective study|two-center|10-year|chart review/.test(txt)) return "Retrospective cohort";
  if (/case[- ]control/.test(txt)) return "Case–control study";
  if (/cross[- ]sectional/.test(txt)) return "Cross-sectional study";
  if (/machine learning|deep learning|prediction model|nomogram/.test(txt)) return "Prediction modeling study";
  return "Observational / clinical study";
}

function extractSampleSize(text: string): string {
  const m =
    /\b(?:n\s*=\s*|sample of\s+|cohort of\s+|total of\s+|series of\s+|analysis of\s+|among\s+)(\d[\d,]{1,7})\b/i.exec(text) ??
    /\b(\d[\d,]{1,7})\s+(?:pregnant\s+)?(?:women|patients|pregnancies|cases|subjects|participants|births|infants|deliveries|autopsies)\b/i.exec(text);
  return m ? m[1] : "NR";
}

function extractKeyFinding(p: Paper): string {
  const abs = (p.abstract ?? "").trim();
  if (!abs) return "Abstract unavailable in library (full-text extraction required).";
  // Pick the most quantitative / results-bearing sentence from the real abstract (zero fabrication).
  const sents = abs.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter((s) => s.length > 25);
  const scored = sents.map((s) => {
    let sc = 0;
    if (/\d+(?:\.\d+)?%|\b(?:OR|RR|HR|AUC|CI|p\s*[<=>])\b/i.test(s)) sc += 5;
    if (/result|found|showed|associated|predict|identified|prevalence|rate|mortality|death/i.test(s)) sc += 3;
    return { s, sc };
  }).sort((a, b) => b.sc - a.sc);
  const best = scored[0]?.s ?? sents[0] ?? abs;
  return best.length > 220 ? `${best.slice(0, 217).trim()}…` : best;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Render a crisp, publication-ready PRISMA 2020 SVG flow diagram from exact real counts. */
export function buildPrismaSvgDataUrl(counts: {
  identified: number;
  byDatabase: [string, number][];
  duplicatesRemoved: number;
  screened: number;
  excludedCount: number;
  excludedReasons: [string, number][];
  includedCount: number;
}): string {
  const dbText = counts.byDatabase.slice(0, 4).map(([k, v]) => `${k} (n=${v})`).join(", ");
  const exclText = counts.excludedReasons.slice(0, 3).map(([r, n]) => `${r} (n=${n})`).join("; ") || "Did not meet eligibility";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 760 430" width="760" height="430" font-family="Inter, Arial, sans-serif">
  <rect width="760" height="430" fill="#ffffff"/>
  <text x="380" y="28" text-anchor="middle" font-size="15" font-weight="700" fill="#0f172a">PRISMA 2020 Flow Diagram — Study Identification and Selection</text>
  <rect x="30" y="50" width="330" height="72" rx="8" fill="#eff6ff" stroke="#1d4ed8" stroke-width="1.6"/>
  <text x="195" y="72" text-anchor="middle" font-size="12" font-weight="700" fill="#1e3a8a">Records identified from databases (n = ${counts.identified})</text>
  <text x="195" y="92" text-anchor="middle" font-size="10.5" fill="#334155">${esc(dbText.slice(0, 62))}</text>
  <text x="195" y="108" text-anchor="middle" font-size="10" fill="#64748b">Automated deduplicated search via NDUVEX</text>

  <line x1="360" y1="86" x2="420" y2="86" stroke="#475569" stroke-width="1.5"/>
  <polygon points="420,86 412,81 412,91" fill="#475569"/>
  <rect x="422" y="56" width="308" height="60" rx="8" fill="#f8fafc" stroke="#94a3b8" stroke-width="1.3"/>
  <text x="576" y="80" text-anchor="middle" font-size="11.5" font-weight="600" fill="#334155">Duplicates removed before screening</text>
  <text x="576" y="100" text-anchor="middle" font-size="12" font-weight="700" fill="#0f172a">n = ${counts.duplicatesRemoved}</text>

  <line x1="195" y1="122" x2="195" y2="162" stroke="#475569" stroke-width="1.5"/>
  <polygon points="195,162 190,154 200,154" fill="#475569"/>
  <rect x="30" y="164" width="330" height="68" rx="8" fill="#f0f9ff" stroke="#0284c7" stroke-width="1.6"/>
  <text x="195" y="191" text-anchor="middle" font-size="12" font-weight="700" fill="#0c4a6e">Records screened (title &amp; abstract)</text>
  <text x="195" y="213" text-anchor="middle" font-size="13" font-weight="700" fill="#0f172a">n = ${counts.screened}</text>

  <line x1="360" y1="198" x2="420" y2="198" stroke="#475569" stroke-width="1.5"/>
  <polygon points="420,198 412,193 412,203" fill="#475569"/>
  <rect x="422" y="164" width="308" height="68" rx="8" fill="#fef2f2" stroke="#dc2626" stroke-width="1.3"/>
  <text x="576" y="186" text-anchor="middle" font-size="11.5" font-weight="700" fill="#991b1b">Records excluded (n = ${counts.excludedCount})</text>
  <text x="576" y="206" text-anchor="middle" font-size="10" fill="#7f1d1d">${esc(exclText.slice(0, 56))}</text>
  <text x="576" y="221" text-anchor="middle" font-size="9.5" fill="#7f1d1d">${esc(exclText.slice(56, 112))}</text>

  <line x1="195" y1="232" x2="195" y2="278" stroke="#475569" stroke-width="1.5"/>
  <polygon points="195,278 190,270 200,270" fill="#475569"/>
  <rect x="30" y="280" width="330" height="72" rx="8" fill="#ecfdf5" stroke="#059669" stroke-width="1.8"/>
  <text x="195" y="307" text-anchor="middle" font-size="12.5" font-weight="700" fill="#065f46">Studies included in synthesis</text>
  <text x="195" y="331" text-anchor="middle" font-size="14" font-weight="700" fill="#064e3b">n = ${counts.includedCount}</text>

  <text x="380" y="405" text-anchor="middle" font-size="10" fill="#64748b">Generated directly from verified Source Library records in NDUVEX (zero fabricated counts).</text>
</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/**
 * Autonomous, zero-fabrication Evidence Synthesis engine:
 * Counts real records by database, deduplicates, screens every paper in the Source Library
 * against the study topic, extracts real study characteristics & abstract findings,
 * builds a PRISMA 2020 SVG flow diagram (Figure 1) and HTML Table 1, and drafts grounded Results!
 */
export async function runAutonomousSynthesis(
  lib: Paper[],
  topic: string,
  opts: { onProgress?: (msg: string) => void } = {},
): Promise<SynthesisResult> {
  opts.onProgress?.("Counting and deduplicating Source Library records…");
  const identified = lib.length;
  const dbMap = new Map<string, number>();
  const seen = new Set<string>();
  const unique: Paper[] = [];
  let duplicatesRemoved = 0;

  for (const p of lib) {
    const src = (p.source || "Source Library").trim();
    dbMap.set(src, (dbMap.get(src) ?? 0) + 1);
    const id = p.doi ? `doi:${p.doi.toLowerCase()}` : `t:${p.title.toLowerCase().replace(/[^a-z0-9]+/g, "")}:${p.year}`;
    if (seen.has(id)) {
      duplicatesRemoved++;
    } else {
      seen.add(id);
      unique.push(p);
    }
  }
  const byDatabase = [...dbMap.entries()].sort((a, b) => b[1] - a[1]);
  const screened = unique.length;

  opts.onProgress?.(`Screening ${screened} deduplicated records against study eligibility…`);
  const kws = topicKeywords(topic);
  const excluded: ExcludedStudy[] = [];
  const included: ExtractedStudy[] = [];

  // Optional batch AI screening decision when PROXY is enabled (1 single token-efficient call for all papers!)
  const aiVerdicts = new Map<string, { keep: boolean; reason: string }>();
  if (PROXY && unique.length > 0) {
    try {
      const compactList = unique
        .slice(0, 40)
        .map((p, i) => `[${i}] key=${p.key} | "${p.title}" (${p.year}) | ${(p.abstract ?? "").slice(0, 180)}`)
        .join("\n");
      const reply = await ask({
        system:
          "You are a strict systematic-review screener. For each paper, decide INCLUDE if it is directly relevant to the research topic's population/outcome, or EXCLUDE with a 3-word reason (e.g., wrong population, conference poster, wrong outcome, protocol only).\n" +
          "Reply with one line per paper: `INDEX: INCLUDE` or `INDEX: EXCLUDE - reason`.",
        user: `Research topic: ${topic}\n\nRecords:\n${compactList}`,
        prefs: loadPrefs(),
        signal: new AbortController().signal,
        onText: () => {},
      });
      for (const line of reply.split(/\r?\n/)) {
        const m = /^\[?(\d+)\]?\s*:\s*(INCLUDE|EXCLUDE)(?:\s*[-–:]\s*(.+))?/i.exec(line.trim());
        if (m && unique[Number(m[1])]) {
          aiVerdicts.set(unique[Number(m[1])].key, {
            keep: m[2].toUpperCase() === "INCLUDE",
            reason: (m[3] ?? "Did not meet eligibility").trim(),
          });
        }
      }
    } catch {
      // Deterministic screening fallback below.
    }
  }

  for (const p of unique) {
    if (isNonResearchJunk(p)) {
      excluded.push({ key: p.key, title: p.title, reason: "Non-research / conference abstract" });
      continue;
    }
    if (p.kind === "protocol") {
      excluded.push({ key: p.key, title: p.title, reason: "Protocol without outcomes" });
      continue;
    }
    const ai = aiVerdicts.get(p.key);
    const hay = `${p.title} ${p.abstract ?? ""}`.toLowerCase();
    const kwHits = kws.filter((k) => hay.includes(k)).length;
    const keep = ai ? ai.keep : (kws.length === 0 || kwHits >= Math.min(2, kws.length));
    if (!keep) {
      excluded.push({ key: p.key, title: p.title, reason: ai?.reason || "Off-topic / wrong population" });
      continue;
    }
    const fam = p.authors[0]?.family ?? p.group ?? p.key;
    included.push({
      key: p.key,
      citation: `${fam}${p.authors.length > 1 ? " et al." : ""} (${p.year || "n.d."})`,
      title: p.title,
      year: p.year || "NR",
      journal: p.journal || "NR",
      design: detectDesign(p),
      sampleN: extractSampleSize(`${p.title} ${p.abstract ?? ""}`),
      findings: extractKeyFinding(p),
      source: p.source || "Library",
    });
  }

  const reasonCounts = new Map<string, number>();
  for (const ex of excluded) reasonCounts.set(ex.reason, (reasonCounts.get(ex.reason) ?? 0) + 1);
  const excludedReasons = [...reasonCounts.entries()].sort((a, b) => b[1] - a[1]);

  const prismaSvgDataUrl = buildPrismaSvgDataUrl({
    identified,
    byDatabase,
    duplicatesRemoved,
    screened,
    excludedCount: excluded.length,
    excludedReasons,
    includedCount: included.length,
  });

  const tableRows = included.length
    ? included
        .map(
          (s) =>
            `<tr><td>${esc(s.citation)} [@${esc(s.key)}]</td><td>${esc(s.design)}</td><td>${esc(s.sampleN)}</td><td>${esc(s.journal)}</td><td>${esc(s.findings)}</td></tr>`,
        )
        .join("")
    : `<tr><td colspan="5">No studies met inclusion criteria in the current Source Library. Add targeted primary studies in Sources and re-run synthesis.</td></tr>`;

  const table1Html =
    `<p><strong>Table 1.</strong> Characteristics and extracted findings of studies included from the verified Source Library (n = ${included.length}).</p>` +
    `<table><thead><tr><th>Study</th><th>Design</th><th>Sample (N)</th><th>Journal</th><th>Key Extracted Finding</th></tr></thead><tbody>${tableRows}</tbody></table>`;

  const dbSummary = byDatabase.map(([db, n]) => `${db} (n = ${n})`).join(", ");
  const exclSummary = excludedReasons.map(([r, n]) => `${r} (n = ${n})`).join("; ");
  const years = included.map((s) => Number(s.year)).filter((y) => y > 1900 && y < 2100);
  const yearRange = years.length ? `${Math.min(...years)}–${Math.max(...years)}` : "NR";
  const knownNs = included.map((s) => Number(s.sampleN.replace(/,/g, ""))).filter((n) => Number.isFinite(n) && n > 0);
  const totalKnownN = knownNs.reduce((a, b) => a + b, 0);

  const resultsNarrativeHtml = [
    `<p>Database searches identified ${identified} records across the verified Source Library (${esc(dbSummary)}). After removing ${duplicatesRemoved} duplicate record${duplicatesRemoved === 1 ? "" : "s"}, ${screened} unique records were screened by title and abstract. Of these, ${excluded.length} record${excluded.length === 1 ? "" : "s"} were excluded${exclSummary ? ` (${esc(exclSummary)})` : ""}, leaving ${included.length} eligible stud${included.length === 1 ? "y" : "ies"} published between ${yearRange} included in the synthesis (Figure 1).</p>`,
    `<p>Across the ${included.length} included stud${included.length === 1 ? "y" : "ies"}, ${knownNs.length} reported explicit sample sizes totalling N = ${totalKnownN.toLocaleString("en-GB")} participants (studies without explicit sample counts in abstracts are marked NR pending full-text verification). Study-level designs, sample sizes, and abstract-reported quantitative findings are detailed in Table 1.</p>`,
    table1Html,
  ].join("");

  const resultsNotesText = [
    `Verified PRISMA 2020 Counts (computed directly from Source Library — zero fabrication):`,
    `- Identified: ${identified} records (${dbSummary})`,
    `- Duplicates removed: ${duplicatesRemoved}`,
    `- Screened: ${screened}`,
    `- Excluded: ${excluded.length}${exclSummary ? ` (${exclSummary})` : ""}`,
    `- Included: ${included.length} studies (publication years: ${yearRange}; explicit abstract sample sizes across ${knownNs.length} studies: total N = ${totalKnownN.toLocaleString("en-GB")})`,
    ...included.map((s) => `- [@${s.key}] ${s.citation} | ${s.design} | N=${s.sampleN} | ${s.findings}`),
  ].join("\n");

  opts.onProgress?.("Done");
  return { identified, byDatabase, duplicatesRemoved, screened, excluded, included, prismaSvgDataUrl, table1Html, resultsNarrativeHtml, resultsNotesText };
}
