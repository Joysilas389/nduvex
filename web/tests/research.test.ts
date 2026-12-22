import test from "node:test";
import assert from "node:assert/strict";
import { applySingleReplacement } from "../src/components/research/grammar.ts";
import { CITE_KEYS, isNonResearchJunk, keysIn, parsePubmedAbstracts, resolveCitations, type Paper } from "../src/components/research/library.ts";
import { resolveDoc } from "../src/components/research/writer.ts";
import { countCitedKeys, fillKnownBlanksHtml, selfCorrectHtml } from "../src/components/research/agentFixes.ts";

const mkPaper = (over: Partial<Paper>): Paper => ({
  id: over.id ?? "p1",
  key: over.key ?? "smith2025",
  title: over.title ?? "Intrauterine fetal death in gestational diabetes mellitus",
  authors: over.authors ?? [{ family: "Smith", given: "A" }],
  year: over.year ?? "2025",
  journal: over.journal ?? "Obstetrics & Gynecology",
  volume: over.volume ?? "10",
  issue: over.issue ?? "1",
  pages: over.pages ?? "1-10",
  doi: over.doi ?? "10.1000/test.1",
  pmid: over.pmid ?? "",
  url: over.url ?? "https://doi.org/10.1000/test.1",
  abstract: over.abstract ?? "A cohort study evaluating clinical and ultrasound predictors of IUFD in diabetic pregnancies.",
  kind: over.kind ?? "article",
  status: over.status ?? "unread",
  added: over.added ?? "2026-01-01",
  source: over.source ?? "PubMed",
  tags: over.tags ?? [],
  folders: over.folders ?? [],
  notes: over.notes ?? "",
  ...over,
});

test("applySingleReplacement enforces word boundaries so 'fact' never corrupts 'factors'", () => {
  const html = "<h1>Prevalence and factors associated with IUFD</h1><p>In fact this matters.</p>";
  const res = applySingleReplacement(html, "fact", "fact,");
  assert.equal(res.applied, true);
  assert.equal(res.html, "<h1>Prevalence and factors associated with IUFD</h1><p>In fact, this matters.</p>");
});

test("applySingleReplacement escapes HTML in replacements and disambiguates by context", () => {
  const html = "<p>Alpha [citation needed] first.</p><p>Beta [citation needed] second.</p>";
  const res = applySingleReplacement(html, "[citation needed]", "[@song2025]", { context: "Beta [citation needed] second" });
  assert.equal(res.applied, true);
  assert.equal(res.html, "<p>Alpha [citation needed] first.</p><p>Beta [@song2025] second.</p>");

  const esc = applySingleReplacement("<p>Value was significant.</p>", "significant", "p < 0.05");
  assert.equal(esc.html, "<p>Value was p &lt; 0.05.</p>");
});

test("isNonResearchJunk blocks conference posters, ePosters, errata, and authorless supplements", () => {
  assert.equal(isNonResearchJunk(mkPaper({ title: "Poster Session 2 : Thursday, 8 October 2026 16:00 – 17:15", authors: [], journal: "Pregnancy", issue: "Suppl 2" })), true);
  assert.equal(isNonResearchJunk(mkPaper({ title: "Corrigendum to clinical prediction of IUFD" })), true);
  assert.equal(isNonResearchJunk(mkPaper({ title: "Meeting Abstracts of the 2026 Congress" })), true);
  assert.equal(isNonResearchJunk(mkPaper({ title: "Predictors of IUFD in gestational diabetes mellitus" })), false);
});

test("CITE_KEYS, keysIn, and countCitedKeys handle single, punctuation, and multi-citations", () => {
  const txt = "Evidence [@song2025; @fallah2026] and [@Smith_2024.a] plus email test@example.com.";
  assert.deepEqual(keysIn(txt), ["song2025", "fallah2026", "Smith_2024.a"]);
  assert.equal(countCitedKeys(txt), 3);
  assert.equal(CITE_KEYS.test("test@example.com"), false);
});

test("resolveCitations deduplicates identical DOIs before assigning numbered citations", () => {
  const p1 = mkPaper({ key: "a2025", doi: "10.1000/same" });
  const p2 = mkPaper({ key: "b2025", doi: "10.1000/same" });
  const p3 = mkPaper({ key: "c2026", doi: "10.1000/other", authors: [{ family: "Jones", given: "B" }], title: "Another study" });
  const r = resolveCitations(["First [@a2025], duplicate [@b2025], second [@c2026]."], [p1, p2, p3], "vancouver");
  assert.equal(r.refs.length, 2);
  assert.equal(r.out[0], "First [1], duplicate [1], second [2].");
});

test("resolveDoc removes duplicate and stale uncited library references (like Poster Session 2) on export", () => {
  const kept = mkPaper({ key: "song2025", title: "Causes of intrauterine fetal death in term singleton pregnancies", doi: "10.1080/123" });
  const removedPoster = mkPaper({ key: "poster2026", title: "Poster Session 2 : Thursday, 8 October 2026", authors: [], doi: "", url: "https://europepmc.org/article/PMC/PMC13594399" });
  const doc = {
    type: "doc",
    content: [
      { type: "paragraph", content: [{ type: "text", text: "IUFD remains a concern [@song2025]." }] },
      { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "7. References" }] },
      // Stale auto-built reference for kept paper (duplicate)
      { type: "paragraph", content: [{ type: "text", text: "Smith, A. (2025). Causes of intrauterine fetal death in term singleton pregnancies. https://doi.org/10.1080/123" }] },
      // Stale auto-built reference for removed poster paper
      { type: "paragraph", content: [{ type: "text", text: "(2026). Poster Session 2 : Thursday, 8 October 2026. https://europepmc.org/article/PMC/PMC13594399" }] },
      // Genuine manual reference typed by researcher
      { type: "paragraph", content: [{ type: "text", text: "World Health Organization. (2024). Stillbirth report." }] },
    ],
  };
  const r = resolveDoc(doc, [kept, removedPoster], "apa");
  assert.equal(r.count, 1);
  const refsIdx = r.doc.content!.findIndex((n) => n.type === "heading");
  const refParas = r.doc.content!.slice(refsIdx + 1).map((n) => (n.content ?? []).map((c) => c.text ?? "").join(""));
  assert.equal(refParas.length, 2); // 1 cited paper + 1 genuine manual WHO entry (0 duplicates, 0 stale poster)
  assert.ok(refParas[0].includes("10.1080/123"));
  assert.ok(refParas[1].includes("World Health Organization"));
});

test("fillKnownBlanksHtml wraps values in <mark>, expands captures, and never duplicates ClinicalTrials.gov", () => {
  const html = "<p>We searched [blank] electronic databases (MEDLINE, Embase, CINAHL, [blank]) and trial and grey literature sources ([blank]).</p>";
  const res = fillKnownBlanksHtml(html, {
    dbCount: 7,
    dbNames: "Europe PMC, PubMed, OpenAlex, Crossref, Semantic Scholar, ClinicalTrials.gov, and DOAJ",
    searchDate: "21 December 2026",
    libCount: 22,
    screenedCount: 0,
    includedCount: 0,
    excludedCount: 0,
  });
  assert.equal(res.filled, 3);
  assert.ok(res.html.includes("<mark>7</mark> electronic databases"));
  assert.equal((res.html.match(/ClinicalTrials\.gov/g) ?? []).length, 1);
  assert.ok(res.html.includes("<mark>reference lists of included studies</mark>"));
});

test("parsePubmedAbstracts extracts structured XML abstracts by PMID", () => {
  const xml = `
    <PubmedArticleSet>
      <PubmedArticle>
        <MedlineCitation>
          <PMID Version="1">41234567</PMID>
          <Article><Abstract>
            <AbstractText Label="BACKGROUND">IUFD in GDM &amp; chronic diabetes.</AbstractText>
            <AbstractText Label="RESULTS">Odds ratio 2.4 (<i>p</i> &lt; 0.01).</AbstractText>
          </Abstract></Article>
        </MedlineCitation>
      </PubmedArticle>
    </PubmedArticleSet>`;
  const map = parsePubmedAbstracts(xml);
  assert.equal(map.get("41234567"), "BACKGROUND: IUFD in GDM & chronic diabetes. RESULTS: Odds ratio 2.4 ( p < 0.01).");
});

test("selfCorrectHtml automatically removes conference/missing citations and fixes text glitches", async () => {
  const poster = mkPaper({ key: "poster2026", title: "Poster Session 2 : Thursday, 8 October 2026", authors: [], journal: "Pregnancy", issue: "Suppl 2" });
  const good = mkPaper({ key: "song2025", title: "Causes of IUFD in term singleton pregnancies" });
  const html = "<p>The the risk of IUFD () is notable [@poster2026; @song2025] and [@ghost999]..</p>";
  const res = await selfCorrectHtml(html, [poster, good], { topic: "IUFD prediction in diabetes" });
  assert.equal(res.removedCitations.length, 2);
  assert.equal(res.textFixes, 3);
  assert.ok(res.html.includes("[@song2025]"));
  assert.ok(!res.html.includes("@poster2026"));
  assert.ok(!res.html.includes("@ghost999"));
  assert.ok(res.html.includes("<mark>[citation needed]</mark>"));
  assert.ok(res.html.includes("<mark>The</mark> risk of IUFD is notable"));
  assert.ok(!res.html.includes(".."));
});
