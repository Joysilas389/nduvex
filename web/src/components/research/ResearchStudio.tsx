import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Suspense, lazy, useState } from "react";
import type { DatasetProfile } from "../../types";
import { EASE_SCI, SPRING_SNAPPY } from "../MotionPrimitives";
import { PaperWriter } from "./PaperWriter";
import { ProjectBar } from "./ProjectBar";

const QuestionnaireBuilder = lazy(() => import("./QuestionnaireBuilder").then((m) => ({ default: m.QuestionnaireBuilder })));
const Library = lazy(() => import("./Library").then((m) => ({ default: m.Library })));
const ScreeningTool = lazy(() => import("./ScreeningTool").then((m) => ({ default: m.ScreeningTool })));
const MetaAnalysisTool = lazy(() => import("./MetaAnalysisTool").then((m) => ({ default: m.MetaAnalysisTool })));
const QualitativeTool = lazy(() => import("./QualitativeTool").then((m) => ({ default: m.QualitativeTool })));
const RebuttalTool = lazy(() => import("./RebuttalTool").then((m) => ({ default: m.RebuttalTool })));
const PosterMaker = lazy(() => import("./PosterMaker").then((m) => ({ default: m.PosterMaker })));
const GovernanceTool = lazy(() => import("./GovernanceTool").then((m) => ({ default: m.GovernanceTool })));

type Tool = "writer" | "questionnaire" | "library" | "screening" | "meta" | "qualitative" | "rebuttal" | "poster" | "governance";
const TOOLS: { key: Tool; name: string; icon: string; title: string; lede: string }[] = [
  { key: "writer", name: "Paper", icon: "bi-file-earmark-richtext", title: "Paper writer", lede: "Plan the study, build a dynamic outline for your study type, write with AI assist and reporting checklists, embed figures and tables from your analyses, and export a publishable Word or PDF manuscript." },
  { key: "questionnaire", name: "Questionnaire", icon: "bi-ui-checks-grid", title: "Questionnaire generator", lede: "Generate a structured survey or interview guide directly from your research question and study design. Edit items, response types, and skip logic; export a CSV codebook or Markdown instrument; send a summary straight to Methods." },
  { key: "library", name: "Sources", icon: "bi-journal-bookmark", title: "Source library", lede: "A reference manager in your browser. Search 7 academic databases at once (Europe PMC, PubMed, OpenAlex, Crossref, Semantic Scholar, ClinicalTrials.gov & DOAJ) with auto-deduplication, store PDFs or non-PDF sources, verify DOIs & retractions live, and cite in Vancouver, AMA, APA or Harvard." },
  { key: "screening", name: "Screening", icon: "bi-diagram-3", title: "Dual-reviewer screening & PRISMA 2020", lede: "Screen records across Reviewer A and Reviewer B, calculate Cohen’s kappa agreement, resolve conflicts, and export a publication-ready PRISMA 2020 SVG flow diagram." },
  { key: "meta", name: "Meta-analysis", icon: "bi-bar-chart-steps", title: "Meta-analysis & Forest/Funnel Plots", lede: "Compute fixed-effect and DerSimonian–Laird random-effects pooled OR, RR, or MD estimates with Cochran’s Q, I² heterogeneity, τ², and publication-ready SVG forest and funnel plots." },
  { key: "qualitative", name: "Qualitative", icon: "bi-tags", title: "Qualitative & mixed-methods coding", lede: "Code de-identified interview transcripts or open-ended survey responses with custom themes, inspect frequency bars, export CSV, and send the quote matrix straight to your paper." },
  { key: "rebuttal", name: "Rebuttal", icon: "bi-chat-square-quote", title: "Point-by-point reviewer response builder", lede: "Paste raw peer-review comments to auto-split into trackable items, detect similar comments across reviewers, draft scholarly responses, and export a color-coded rebuttal letter." },
  { key: "poster", name: "Poster", icon: "bi-easel", title: "Conference poster studio", lede: "12 art-directed conference layouts with real vector charts, scannable QR codes, editorial typography, and exact A0 PDF export. Everything stays on your device." },
  { key: "governance", name: "Governance", icon: "bi-shield-check", title: "Audit trail, IRB & versioning", lede: "Export reproducible audit trails, run an automated column-header PII scan for IRB de-identification summaries, and compare project snapshots offline." },
];

const ToolFallback = () => (
  <div className="text-center py-5 text-body-secondary small">
    <span className="spinner-border spinner-border-sm text-primary me-2" aria-hidden="true" />
    Loading research tool…
  </div>
);

import { readTab, writeTab } from "../../lib/tabState";

const TOOL_KEYS: readonly Tool[] = TOOLS.map((t) => t.key);

/** The research studio: project folders, paper writer, questionnaire, sources, screening, meta-analysis, qualitative coding, rebuttal, posters, and governance. */
export function ResearchStudio({ profile = null }: { profile?: DatasetProfile | null }) {
  const [tool, setTool] = useState<Tool>(() => readTab("nduvex-tab-research", TOOL_KEYS, "writer"));
  const reduce = useReducedMotion();
  const cur = TOOLS.find((x) => x.key === tool)!;
  const pick = (k: Tool) => { writeTab("nduvex-tab-research", k); setTool(k); };
  return (
    <div>
      <ProjectBar />
      <ul className="nav nav-pills nd-pill-tabs mb-3 tabs-scroll" role="tablist" aria-label="Research tools">
        {TOOLS.map((x) => {
          const active = tool === x.key;
          return (
            <li className="nav-item" role="presentation" key={x.key}>
              <motion.button
                type="button"
                role="tab"
                aria-selected={active}
                whileTap={reduce ? undefined : { scale: 0.97 }}
                className={`nav-link position-relative${active ? " active" : ""}`}
                onClick={() => pick(x.key)}
              >
                {active && <motion.span layoutId="research-tool-pill" className="nd-tab-pill" transition={SPRING_SNAPPY} aria-hidden="true" />}
                <span className="position-relative z-1"><i className={`bi ${x.icon} me-1`} />{x.name}</span>
              </motion.button>
            </li>
          );
        })}
      </ul>
      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={tool} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.22, ease: EASE_SCI }}>
          <div className="mb-3">
            <h1 className="h3 fw-bold mb-1">{cur.title}</h1>
            <p className="text-body-secondary mb-0">{cur.lede}</p>
          </div>
          <Suspense fallback={<ToolFallback />}>
            {tool === "writer" ? <PaperWriter />
              : tool === "questionnaire" ? <QuestionnaireBuilder />
              : tool === "library" ? <Library />
              : tool === "screening" ? <ScreeningTool />
              : tool === "meta" ? <MetaAnalysisTool />
              : tool === "qualitative" ? <QualitativeTool />
              : tool === "rebuttal" ? <RebuttalTool />
              : tool === "governance" ? <GovernanceTool profile={profile} />
              : <PosterMaker />}
          </Suspense>
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
