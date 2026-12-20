import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { AiAssist } from "../../ai/AiAssist";
import { profileSummary } from "../../ai/payloads";
import type { DatasetProfile } from "../../types";
import type { Preset } from "./preset";

// Ask NDUVEX AI to propose an analysis for a research question. The proposal comes back as
// settings the researcher reads, edits and applies; the NDUVEX engine then runs it on this device.

export type PlanTool = "compare" | "regress" | "epi" | "survival" | "paired";
export type Plan = { tool: PlanTool; settings: Preset; why: string; cautions: string[] };
const TOOL_NAMES: Record<PlanTool, string> = { compare: "Compare groups", regress: "Regression", epi: "Risk and tests", survival: "Survival", paired: "Paired" };
const COLUMN_KEYS = ["group", "outcome", "exposure", "strata", "time", "start", "end", "event", "first", "second"];
const LIST_KEYS = ["variables", "predictors"];

const SYSTEM = `Propose one analysis that answers the researcher's question with this dataset, as settings for an NDUVEX tool. Reply with JSON only, no other text, in this shape:
{"tool": "...", "settings": {...}, "why": "one or two sentences", "cautions": ["short caution", "..."]}

Tools and their settings (use column names exactly as listed in the profile):
- "compare": Table 1 comparing groups. {"group": column, "variables": [columns]}
- "regress": linear (numeric outcome) or logistic (two-value outcome) regression. {"outcome": column, "predictors": [columns], "robust": true}
- "epi": risk ratio, odds ratio and test accuracy from 2x2 tables. {"mode": "association" or "diagnostic", "exposure": column (the index test in diagnostic mode), "exposed": [values counted as exposed or test-positive], "outcome": column (the reference standard in diagnostic mode), "cases": [values counted as cases or disease-present], "strata": column or null}
- "survival": Kaplan–Meier and log-rank. Either {"time": column} or {"start": date column, "end": date column}, plus {"event": column, "event_values": [values meaning the event happened], "group": column or null}
- "paired": two measurements on the same people, or two raters. {"first": column, "second": column}

Rules: choose predictors and confounders for a reason you state in "why". Leave a value list empty when the profile does not show the values. Do not use columns that hold names, phone numbers, addresses or IDs. If the data cannot answer the question, pick the closest analysis and say so in "cautions".`;

/** Pull the JSON object out of a reply, even if the model wrapped it in a code fence. */
export function readPlan(text: string, p: DatasetProfile): { plan: Plan | null; problems: string[] } {
  const a = text.indexOf("{"), b = text.lastIndexOf("}");
  if (a < 0 || b <= a) return { plan: null, problems: ["The settings are not valid JSON. Check the brackets and quotes."] };
  let o: Record<string, unknown>;
  try { o = JSON.parse(text.slice(a, b + 1)); } catch { return { plan: null, problems: ["The settings are not valid JSON. Check the brackets and quotes."] }; }
  const problems: string[] = [];
  const tool = o.tool as PlanTool;
  if (!(tool in TOOL_NAMES)) return { plan: null, problems: [`"${String(o.tool)}" is not a tool. Use compare, regress, epi, survival or paired.`] };
  const settings = (o.settings && typeof o.settings === "object" ? o.settings : {}) as Preset;
  const names = new Set(p.columns.map((c) => c.name));
  for (const k of COLUMN_KEYS) { const v = settings[k]; if (typeof v === "string" && v && !names.has(v)) problems.push(`"${v}" (${k}) is not a column in this file; the tool's default will be used.`); }
  for (const k of LIST_KEYS) { const v = settings[k]; if (Array.isArray(v)) for (const x of v) if (typeof x === "string" && !names.has(x)) problems.push(`"${x}" (in ${k}) is not a column in this file and will be skipped.`); }
  return { plan: { tool, settings, why: typeof o.why === "string" ? o.why : "", cautions: Array.isArray(o.cautions) ? o.cautions.filter((x): x is string => typeof x === "string").slice(0, 8) : [] }, problems };
}

/** Show the settings as indented JSON when they parse; otherwise leave the text for the researcher to fix. */
function pretty(r: string): string {
  const a = r.indexOf("{"), b = r.lastIndexOf("}");
  try { return JSON.stringify(JSON.parse(r.slice(a, b + 1)), null, 2); } catch { return r.trim(); }
}

export function AnalysisPlanner({ p, onApply }: { p: DatasetProfile; onApply: (plan: Plan) => void }) {
  const [question, setQuestion] = useState("");
  const [draft, setDraft] = useState<string | null>(null);
  const read = draft === null ? null : readPlan(draft, p);
  return (
    <div className="card shadow-sm mb-3 planner">
      <div className="card-body">
        <div className="d-flex align-items-center gap-2 mb-2">
          <i className="bi bi-signpost-split text-primary" />
          <h2 className="h6 fw-bold mb-0">Plan an analysis from your question</h2>
        </div>
        <label className="form-label small mb-1" htmlFor="plan-q">Your research question</label>
        <textarea id="plan-q" className="form-control mb-2" rows={2} value={question} onChange={(e) => setQuestion(e.target.value)}
          placeholder="e.g. Is the point-of-care test as accurate as HPLC for sickle cell disease in newborns?" />
        <AiAssist studio="Analyse" label="Propose settings with AI" task="plan analysis" compact system={SYSTEM}
          build={() => `Question: ${question.trim() || "[write your research question here]"}\n\n${profileSummary(p)}`}
          uses={[{ label: "Review these settings", icon: "bi-sliders", run: (r) => setDraft(pretty(r)) }]} />
        <AnimatePresence>
          {draft !== null && (
            <motion.div className="mt-3" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}>
              <div className="small fw-semibold mb-1">Proposed settings {read?.plan && <span className="badge text-bg-primary ms-1">{TOOL_NAMES[read.plan.tool]}</span>}</div>
              {read?.plan?.why && <p className="small mb-1">{read.plan.why}</p>}
              {!!read?.plan?.cautions.length && <ul className="small text-warning-emphasis mb-2">{read.plan.cautions.map((c) => <li key={c}>{c}</li>)}</ul>}
              <label className="visually-hidden" htmlFor="plan-json">Settings (editable)</label>
              <textarea id="plan-json" className="form-control font-monospace small" rows={8} value={draft} onChange={(e) => setDraft(e.target.value)} spellCheck={false} />
              {read?.problems.map((x) => <div key={x} className="small text-danger mt-1"><i className="bi bi-exclamation-circle me-1" />{x}</div>)}
              <div className="d-flex flex-wrap gap-2 mt-2">
                <button type="button" className="btn btn-primary btn-sm" disabled={!read?.plan} onClick={() => read?.plan && onApply(read.plan)}><i className="bi bi-play-fill me-1" />Apply and run</button>
                <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => setDraft(null)}>Discard</button>
                <span className="small text-body-secondary align-self-center">Edit the settings here, or change them in the tool after it runs.</span>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
