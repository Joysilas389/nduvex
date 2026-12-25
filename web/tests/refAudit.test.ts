import test from "node:test";
import assert from "node:assert/strict";
import { readTab } from "../src/lib/tabState.ts";
import { auditReferences } from "../src/components/research/refAudit.ts";
import { resolveDoc } from "../src/components/research/writer.ts";
import type { Paper } from "../src/components/research/library.ts";

const sampleLib: Paper[] = [
  {
    id: "1",
    key: "smith2024",
    title: "Prediction of adverse pregnancy outcomes in gestational diabetes",
    authors: [{ family: "Smith", given: "Jane" }],
    year: "2024",
    journal: "Lancet Diabetes Endocrinol",
    doi: "10.1016/j.example.2024.01",
    added: "2026-01-01",
  },
  {
    id: "2",
    key: "adams2023",
    title: "Fetal monitoring biomarkers in chronic diabetes",
    authors: [{ family: "Adams", given: "John" }],
    year: "2023",
    journal: "BMJ",
    doi: "10.1136/bmj.2023.02",
    added: "2026-01-01",
  },
];

test("readTab falls back cleanly when localStorage is unavailable", () => {
  const v = readTab("nduvex-tab-studio", ["clean", "analyse", "code", "research"] as const, "clean");
  assert.equal(v, "clean");
});

test("auditReferences detects empty References, missing keys, and wrong order, then passes when arranged", async () => {
  // 1. Empty References section + missing key
  const badDoc = {
    type: "doc",
    content: [
      { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Introduction" }] },
      { type: "paragraph", content: [{ type: "text", text: "Prior work [@smith2024; @unknown2025] and [@adams2023]." }] },
      { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "References" }] },
    ],
  };
  const r1 = await auditReferences(badDoc, sampleLib, "vancouver", false);
  assert.equal(r1.ok, false);
  assert.ok(r1.issues.some((i) => i.code === "missing_key"));
  assert.ok(r1.issues.some((i) => i.code === "empty_refs"));

  // 2. Properly arranged Vancouver References pass cleanly
  const validBodyDoc = {
    type: "doc",
    content: [
      { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Introduction" }] },
      { type: "paragraph", content: [{ type: "text", text: "Prior work [@smith2024] and [@adams2023]." }] },
      { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "References" }] },
    ],
  };
  const resolved = resolveDoc(validBodyDoc, sampleLib, "vancouver");
  const refNodes = (resolved.doc.content ?? []).slice(3);
  const syncedDoc = {
    type: "doc",
    content: [...validBodyDoc.content, ...refNodes],
  };
  const r2 = await auditReferences(syncedDoc, sampleLib, "vancouver", false);
  assert.equal(r2.ok, true);
  assert.equal(r2.citedCount, 2);

  // 3. Reversed order triggers wrong_order warning
  const reversedDoc = {
    type: "doc",
    content: [...validBodyDoc.content, ...[...refNodes].reverse()],
  };
  const r3 = await auditReferences(reversedDoc, sampleLib, "vancouver", false);
  assert.equal(r3.ok, false);
  assert.ok(r3.issues.some((i) => i.code === "wrong_order"));
});

test("auditReferences detects in-text vs References style mismatch and unifyInTextCitationsToKeys fixes it", async () => {
  // Author-year in-text inside a Vancouver (numbered) manuscript => style_mismatch!
  const mixedDoc = {
    type: "doc",
    content: [
      { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Introduction" }] },
      { type: "paragraph", content: [{ type: "text", text: "Prior work (Smith et al., 2024) confirmed (Adams, 2023)." }] },
      { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "References" }] },
      { type: "paragraph", content: [{ type: "text", text: "Smith J. (2024). Prediction of adverse pregnancy outcomes." }] },
    ],
  };
  const r1 = await auditReferences(mixedDoc, sampleLib, "vancouver", false);
  assert.equal(r1.ok, false);
  assert.ok(r1.issues.some((i) => i.code === "style_mismatch"));

  // Numbered in-text [1] inside an APA (author-year) manuscript => style_mismatch!
  const mixedApaDoc = {
    type: "doc",
    content: [
      { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Introduction" }] },
      { type: "paragraph", content: [{ type: "text", text: "Prior work [1] confirmed [@adams2023]." }] },
      { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "References" }] },
      { type: "paragraph", content: [{ type: "text", text: "1. Adams J. Fetal monitoring biomarkers." }] },
    ],
  };
  const r2 = await auditReferences(mixedApaDoc, sampleLib, "apa", false);
  assert.equal(r2.ok, false);
  assert.ok(r2.issues.filter((i) => i.code === "style_mismatch").length >= 2);

  // Auto-unification converts hardcoded (Smith et al., 2024) and (Adams, 2023) to [@key]
  const { unifyInTextCitationsToKeys } = await import("../src/components/research/refAudit.ts");
  const u = unifyInTextCitationsToKeys(mixedDoc, sampleLib);
  assert.equal(u.converted, 2);
  const res = resolveDoc(u.doc, sampleLib, "vancouver");
  assert.equal(res.count, 2);
});

test("10-point peerReview catches leaked notes, p=0.000, mixed UK/US spelling, and auto-fixes them", async () => {
  const { runManuscriptPeerReview, autoFixPeerReviewHtml } = await import("../src/components/research/peerReview.ts");
  const draftDoc = {
    type: "doc",
    content: [
      { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "IUFD prediction in diabetes" }] },
      { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Abstract" }] },
      { type: "paragraph", content: [{ type: "text", text: "Foetal death and fetal risk were analysed and analyzed with p = 0.000." }] },
      { type: "paragraph", content: [{ type: "text", text: "Two points should be settled before this section is finalized." }] },
    ],
  };
  const draftHtml = "<h1>IUFD prediction in diabetes</h1><h2>Abstract</h2><p>Foetal death and fetal risk were analysed and analyzed with p = 0.000.</p><p>Two points should be settled before this section is finalized.</p>";
  const rep = await runManuscriptPeerReview(draftDoc, draftHtml, sampleLib, "apa", "IUFD prediction in diabetes");
  assert.ok(rep.leakedNoteCount === 1);
  assert.ok(rep.findings.some((f) => f.category === "statistics"));
  assert.ok(rep.findings.some((f) => f.category === "spelling"));

  const fixed = await autoFixPeerReviewHtml(draftHtml, sampleLib, "IUFD prediction in diabetes", "UK");
  assert.equal(fixed.notesRemoved, 1);
  assert.ok(fixed.spellingFixed >= 2);
  assert.match(fixed.html, /p &lt; 0\.001/);
  assert.doesNotMatch(fixed.html, /Two points should be settled/i);
});

test("Lancet-rigor peerReview catches impossible 95% CI, Abstract-Results mismatch, causal overclaiming, and missing Figure 1", async () => {
  const { runManuscriptPeerReview } = await import("../src/components/research/peerReview.ts");
  const doc = {
    type: "doc",
    content: [
      { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "Cohort study of diabetes and IUFD" }] },
      { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Abstract" }] },
      { type: "paragraph", content: [{ type: "text", text: "Prevalence was 12.5% (n = 400). This proves that diabetes causes IUFD." }] },
      { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Results" }] },
      { type: "paragraph", content: [{ type: "text", text: "Prevalence was 9.1% (Figure 1). Adjusted OR = 3.5 (95% CI 1.1 to 2.2), p < 0.05." }] },
    ],
  };
  const rep = await runManuscriptPeerReview(doc, "<p></p>", sampleLib, "apa", "Cohort study of diabetes and IUFD", { designKey: "cohort", guideline: "STROBE" });
  assert.ok(rep.findings.some((f) => /impossible confidence interval/i.test(f.message)));
  assert.ok(rep.findings.some((f) => /Abstract–Results numerical mismatch/i.test(f.message)));
  assert.ok(rep.findings.some((f) => /Causal overclaiming/i.test(f.message)));
  assert.ok(rep.findings.some((f) => /Referenced Figure 1/i.test(f.message)));
});

test("runAutonomousSynthesis computes exact real PRISMA counts, SVG Figure 1, and HTML Table 1 without fabrication", async () => {
  const { runAutonomousSynthesis } = await import("../src/components/research/autoSynthesis.ts");
  const libWithJunk = [
    ...sampleLib,
    { ...sampleLib[0], id: "3", key: "smith2024_dup" }, // exact DOI duplicate
    { id: "4", key: "poster2025", title: "Poster Session 2: Unrelated Cardiology", authors: [], year: "2025", journal: "Abstracts", added: "2026-01-01" },
  ];
  const syn = await runAutonomousSynthesis(libWithJunk, "Systematic review of IUFD prediction in gestational and chronic diabetes", { designKey: "prisma", guideline: "PRISMA 2020" });
  assert.equal(syn.family, "systematic");
  assert.equal(syn.identified, 4);
  assert.equal(syn.duplicatesRemoved, 1);
  assert.equal(syn.screened, 3);
  assert.equal(syn.included.length, 2);
  assert.equal(syn.excluded.length, 1);
  assert.match(syn.prismaSvgDataUrl, /^data:image\/svg\+xml/);
  assert.match(syn.table1Html, /<table>/);
  assert.match(syn.resultsNarrativeHtml, /Figure 1/);
});

test("runAutonomousSynthesis adapts across non-PRISMA study designs (CONSORT with workspace assets + TRIPOD+AI)", async () => {
  const { runAutonomousSynthesis } = await import("../src/components/research/autoSynthesis.ts");
  const rctSyn = await runAutonomousSynthesis(sampleLib, "Metformin vs Insulin RCT in GDM", {
    designKey: "consort",
    guideline: "CONSORT 2010",
    assets: [
      {
        id: "t1", projectId: "p1", kind: "table", title: "Baseline Characteristics", caption: "Table 1. Baseline characteristics by arm",
        sourceStudio: "analyse", table: { header: ["Arm", "N", "Mean Age"], rows: [["Metformin", "120", "31.2"], ["Insulin", "118", "31.5"]] }, createdAt: "2026-12-21",
      },
      {
        id: "f1", projectId: "p1", kind: "figure", title: "Kaplan-Meier Curve", caption: "Primary endpoint survival",
        sourceStudio: "analyse", imageDataUrl: "data:image/png;base64,iVBORw0KGgo=", createdAt: "2026-12-21",
      },
    ],
  });
  assert.equal(rctSyn.family, "rct");
  assert.equal(rctSyn.designLabel, "CONSORT 2010");
  assert.match(rctSyn.prismaSvgDataUrl, /^data:image\/png/);
  assert.match(rctSyn.table1Html, /Metformin/);
  assert.match(rctSyn.methodsComplianceNote, /Intention-to-treat/i);
  assert.ok(rctSyn.keywordsLine.length > 0);

  const mlSyn = await runAutonomousSynthesis(sampleLib, "Machine learning prediction model for IUFD", {
    designKey: "tripod",
    guideline: "TRIPOD+AI",
  });
  assert.equal(mlSyn.family, "prediction");
  assert.match(mlSyn.prismaSvgDataUrl, /^data:image\/svg\+xml/);
  assert.match(mlSyn.figureCaption, /TRIPOD\+AI/);
  assert.match(mlSyn.methodsComplianceNote, /PROBAST/);
});

test("autoFixPeerReviewHtml expands PRISMA/GRADE, inserts Keywords, strips badCitationKeys, and protects References titles", async () => {
  const { autoFixPeerReviewHtml } = await import("../src/components/research/peerReview.ts");
  const html =
    `<h2>Abstract</h2><p>We followed PRISMA and GRADE. PRISMA and GRADE guided the review [@mandal2021].</p>` +
    `<h2>Introduction</h2><p>Fetal death and foetal outcomes.</p>` +
    `<h2>References</h2><p>Smith (2024). Fetal outcomes in diabetes.</p>`;
  const res = await autoFixPeerReviewHtml(html, sampleLib, "IUFD prediction in diabetes", "UK", {
    badCitationKeys: ["mandal2021"],
    keywordsLine: "IUFD; gestational diabetes; prediction",
  });
  assert.match(res.html, /Preferred Reporting Items for Systematic Reviews and Meta-Analyses \(PRISMA\)/);
  assert.match(res.html, /Grading of Recommendations Assessment, Development and Evaluation \(GRADE\)/);
  assert.match(res.html, /<strong>Keywords:<\/strong> IUFD; gestational diabetes; prediction/);
  assert.ok(!res.html.includes("@mandal2021"));
  // References title "Fetal outcomes" must stay untouched even when body is standardized to UK
  assert.match(res.html, /<h2>References<\/h2><p>Smith \(2024\)\. Fetal outcomes in diabetes\.<\/p>/);
});

test("runManuscriptPeerReview returns all 6 specialized editorial agents and flags sparse reference pools", async () => {
  const { runManuscriptPeerReview } = await import("../src/components/research/peerReview.ts");
  const filler = "Gestational diabetes mellitus and intrauterine fetal death remain clinically significant challenges in obstetric surveillance. ".repeat(65);
  const doc = {
    type: "doc",
    content: [
      { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "Systematic Review and Narrative Synthesis of IUFD in Diabetes" }] },
      { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Abstract" }] },
      { type: "paragraph", content: [{ type: "text", text: "Short abstract with Keywords: IUFD; diabetes; prediction." }] },
      { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Introduction" }] },
      { type: "paragraph", content: [{ type: "text", text: `${filler} [@smith2024]` }] },
    ],
  };
  const rep = await runManuscriptPeerReview(doc, "<p>[@smith2024]</p>", sampleLib, "apa", "IUFD in diabetes", { designKey: "prisma", guideline: "PRISMA 2020" });
  assert.equal(rep.editorialStages.length, 6);
  assert.equal(rep.editorialStages[0].agent, "Editor-in-Chief (Triage)");
  assert.equal(rep.editorialStages[4].agent, "Statistical Reviewer");
  assert.ok(rep.findings.some((f) => /Reference pool is sparse/i.test(f.message)));
});

test("auditReferences ignores reporting guidelines like (STARD 2015) in Vancouver and peerReview ignores table tokens like NONE", async () => {
  const { runManuscriptPeerReview } = await import("../src/components/research/peerReview.ts");
  const doc = {
    type: "doc",
    content: [
      { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "Diagnostic Accuracy of HemotypeSC (STARD 2015)" }] },
      { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Methods" }] },
      { type: "paragraph", content: [{ type: "text", text: "Reported according to Standards for Reporting of Diagnostic Accuracy Studies (STARD 2015) [@smith2024]. NHIS Status: NONE. Confirmatory Action: NONE. Other: NONE." }] },
      { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "References" }] },
      { type: "paragraph", content: [{ type: "text", text: "1. Smith J. Intrauterine fetal death prediction in diabetes. Lancet. 2024." }] },
    ],
  };
  const refRep = await auditReferences(doc, sampleLib, "vancouver", false);
  assert.ok(!refRep.issues.some((i) => i.code === "style_mismatch"), `Unexpected style_mismatch: ${JSON.stringify(refRep.issues)}`);
  const peerRep = await runManuscriptPeerReview(doc, "<p>NONE NONE NONE</p>", sampleLib, "vancouver", "Diagnostic Accuracy of HemotypeSC", { designKey: "diagnostic", guideline: "STARD 2015" });
  assert.ok(!peerRep.findings.some((f) => f.category === "acronyms" && /\bNONE\b/.test(f.message)));
});

test("autoMl detects Clinical AI/ML study intent and computes valid AUROC, Brier, and ROC+Calibration SVG", async () => {
  const { isClinicalAiMlProject, evaluatePredictions, buildRocCalibrationSvg } = await import("../src/components/analyse/autoMl.ts");
  assert.equal(isClinicalAiMlProject("diagnostic", "Sickle Cell Disease Screening"), true);
  assert.equal(isClinicalAiMlProject("observational", "Machine Learning Prediction of Sickle Cell Phenotypes"), true);
  assert.equal(isClinicalAiMlProject("qualitative", "Patient perspectives on sickle cell care"), false);
  const y = [1, 1, 1, 1, 1, 0, 0, 0, 0, 0];
  const pGood = [0.92, 0.85, 0.78, 0.71, 0.62, 0.35, 0.25, 0.18, 0.12, 0.05];
  const pBase = [0.7, 0.6, 0.55, 0.45, 0.5, 0.4, 0.5, 0.3, 0.2, 0.1];
  const m1 = evaluatePredictions("L2 Logistic Regression", y, pGood);
  const m2 = evaluatePredictions("Naive Bayes", y, pBase);
  assert.ok(m1.auroc > 0.95 && m1.auroc <= 1.0);
  assert.ok(m1.brier < 0.1);
  assert.equal(m1.calBins.length, 5);
  const svg = buildRocCalibrationSvg(m1, m2, "Variant vs Normal (AA)", 10);
  assert.match(svg, /^data:image\/svg\+xml/);
});





