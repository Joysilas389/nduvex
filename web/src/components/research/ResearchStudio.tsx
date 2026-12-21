import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import type { DatasetProfile } from "../../types";
import { GovernanceTool } from "./GovernanceTool";
import { Library } from "./Library";
import { PaperWriter } from "./PaperWriter";
import { PosterMaker } from "./PosterMaker";
import { ProjectBar } from "./ProjectBar";
import { QualitativeTool } from "./QualitativeTool";
import { QuestionnaireBuilder } from "./QuestionnaireBuilder";
import { ScreeningTool } from "./ScreeningTool";

type Tool = "writer" | "questionnaire" | "library" | "screening" | "qualitative" | "poster" | "governance";
const TOOLS: { key: Tool; name: string; icon: string; title: string; lede: string }[] = [
  { key: "writer", name: "Paper", icon: "bi-file-earmark-richtext", title: "Paper writer", lede: "Plan the study, build a dynamic outline for your study type, write with AI assist and reporting checklists, embed figures and tables from your analyses, and export a publishable Word or PDF manuscript." },
  { key: "questionnaire", name: "Questionnaire", icon: "bi-ui-checks-grid", title: "Questionnaire generator", lede: "Generate a structured survey or interview guide directly from your research question and study design. Edit items, response types, and skip logic; export a CSV codebook or Markdown instrument; send a summary straight to Methods." },
  { key: "library", name: "Sources", icon: "bi-journal-bookmark", title: "Source library", lede: "A reference manager in your browser. Search 7 academic databases at once (Europe PMC, PubMed, OpenAlex, Crossref, Semantic Scholar, ClinicalTrials.gov & DOAJ) with auto-deduplication, store PDFs or non-PDF sources, and cite in Vancouver, AMA, APA or Harvard." },
  { key: "screening", name: "Screening", icon: "bi-diagram-3", title: "Dual-reviewer screening & PRISMA 2020", lede: "Screen records across Reviewer A and Reviewer B, calculate Cohen’s kappa agreement, resolve conflicts, and export a publication-ready PRISMA 2020 SVG flow diagram." },
  { key: "qualitative", name: "Qualitative", icon: "bi-tags", title: "Qualitative & mixed-methods coding", lede: "Code de-identified interview transcripts or open-ended survey responses with custom themes, inspect frequency bars, export CSV, and send the quote matrix straight to your paper." },
  { key: "poster", name: "Poster", icon: "bi-easel", title: "Conference poster studio", lede: "12 art-directed conference layouts with real scannable QR codes, clean typographic hierarchy, and A0 PDF export. Everything stays on your device." },
  { key: "governance", name: "Governance", icon: "bi-shield-check", title: "Audit trail, IRB & versioning", lede: "Export reproducible audit trails, run an automated column-header PII scan for IRB de-identification summaries, and compare project snapshots offline." },
];
let last: Tool = "writer";

/** The research studio: project folders, paper writer, questionnaire, sources, screening, qualitative coding, posters, and governance. */
export function ResearchStudio({ profile = null }: { profile?: DatasetProfile | null }) {
  const [tool, setTool] = useState<Tool>(last);
  const cur = TOOLS.find((x) => x.key === tool)!;
  const pick = (k: Tool) => { last = k; setTool(k); };
  return (
    <div>
      <ProjectBar />
      <ul className="nav nav-pills mb-3 tabs-scroll" role="tablist" aria-label="Research tools">
        {TOOLS.map((x) => (
          <li className="nav-item" role="presentation" key={x.key}>
            <button type="button" role="tab" aria-selected={tool === x.key} className={`nav-link${tool === x.key ? " active" : ""}`} onClick={() => pick(x.key)}>
              <i className={`bi ${x.icon} me-1`} />{x.name}
            </button>
          </li>
        ))}
      </ul>
      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={tool} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.22, ease: [0.2, 0.8, 0.2, 1] }}>
          <div className="mb-3">
            <h1 className="h3 fw-bold mb-1">{cur.title}</h1>
            <p className="text-body-secondary mb-0">{cur.lede}</p>
          </div>
          {tool === "writer" ? <PaperWriter />
            : tool === "questionnaire" ? <QuestionnaireBuilder />
            : tool === "library" ? <Library />
            : tool === "screening" ? <ScreeningTool />
            : tool === "qualitative" ? <QualitativeTool />
            : tool === "governance" ? <GovernanceTool profile={profile} />
            : <PosterMaker />}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
