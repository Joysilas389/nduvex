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
