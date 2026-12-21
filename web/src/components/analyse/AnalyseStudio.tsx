import { AnimatePresence, motion } from "motion/react";
import { useRef, useState } from "react";
import { AiAssist } from "../../ai/AiAssist";
import { PROXY } from "../../ai/client";
import { resultsSummary } from "../../ai/payloads";
import { appendToManuscript } from "../research/ManuscriptWriter";
import type { DatasetProfile } from "../../types";
import { NeedData } from "../NeedData";
import { CompareGroups } from "./CompareGroups";
import { SampleSizeTool } from "./SampleSizeTool";
import { RegressionTool } from "./RegressionTool";
import { ChartStudio } from "./charts/ChartStudio";
import { PairedTool } from "./PairedTool";
import { SurvivalTool } from "./SurvivalTool";
import { EpiTool } from "./EpiTool";
import { AnalysisPlanner, type Plan } from "./AnalysisPlanner";
import { ProceduresTool } from "./ProceduresTool";
import { ChartBuilder } from "./builder/ChartBuilder";
import { MissingDataTool } from "./MissingDataTool";
import { EpiCalcTool } from "./EpiCalcTool";
import { MlEvalTool } from "./MlEvalTool";

type Tool = "procedures" | "builder" | "compare" | "paired" | "regress" | "survival" | "epi" | "epicalc" | "mleval" | "missing" | "charts" | "sample";
const NO_DATA_TOOLS = new Set<Tool>(["sample", "epicalc", "mleval"]);

const TOOLS: { key: Tool; label: string; note: string; icon: string }[] = [
  { key: "procedures", label: "Statistical tests", note: "Tests, models, survival and more", icon: "bi-grid-3x3-gap" },
  { key: "compare", label: "Compare groups", note: "Table 1 with tests and effect sizes", icon: "bi-layout-split" },
  { key: "paired", label: "Paired", note: "Before and after, two raters", icon: "bi-arrow-left-right" },
  { key: "regress", label: "Regression", note: "Linear and logistic, robust errors", icon: "bi-graph-up" },
  { key: "survival", label: "Survival", note: "Kaplan–Meier and log-rank", icon: "bi-activity" },
  { key: "epi", label: "Risk and tests", note: "Risk and odds ratios, test accuracy", icon: "bi-shield-plus" },
  { key: "epicalc", label: "Epi calculators", note: "2×2, Wilson CI, RR/OR, NNT, IRR", icon: "bi-calculator" },
  { key: "mleval", label: "Clinical AI / ML", note: "Confusion matrix & TRIPOD+AI", icon: "bi-cpu" },
  { key: "missing", label: "Missing data", note: "Missingness profile & sensitivity", icon: "bi-grid-3x3" },
  { key: "builder", label: "Chart builder", note: "40+ chart types: line, bar, pie and more", icon: "bi-palette" },
  { key: "charts", label: "Charts", note: "Suggested figures, journal export", icon: "bi-bar-chart-line" },
  { key: "sample", label: "Sample size", note: "For a protocol, with the formula", icon: "bi-people" },
];

// The tool chosen last survives a remount, such as when a file opened from a tool finishes profiling.
let lastTool: Tool | null = null;

/** The analytics studio: tools on the left, the working surface on the right. */
export function AnalyseStudio({ p, file, onFile }: { p: DatasetProfile | null; file: File | null; onFile: (f: File) => void }) {
  const [tool, setToolState] = useState<Tool>(() => lastTool ?? (p ? "compare" : "epicalc"));
  const setTool = (t: Tool) => { lastTool = t; setToolState(t); };
  const out = useRef<HTMLDivElement>(null);
  // Settings applied from a plan; the count remounts the tool so it starts from them.
  const [plan, setPlan] = useState<(Plan & { n: number }) | null>(null);
  const preset = plan?.tool === tool ? plan.settings : undefined;
  const pkey = `${tool}-${plan?.tool === tool ? plan.n : 0}`;
  const apply = (x: Plan) => { setPlan((o) => ({ ...x, n: (o?.n ?? 0) + 1 })); setTool(x.tool); requestAnimationFrame(() => out.current?.scrollIntoView({ behavior: "smooth", block: "start" })); };
  const label = TOOLS.find((t) => t.key === tool)!.label;
  return (
    <div className="row g-3">
      <div className="col-lg-3">
        <div className="list-group shadow-sm tool-rail" role="tablist" aria-label="Analysis tools">
          {TOOLS.map((t) => (
            <button key={t.key} role="tab" aria-selected={tool === t.key} className={`list-group-item list-group-item-action d-flex gap-3 align-items-center py-3${tool === t.key ? " active" : ""}`} onClick={() => setTool(t.key)}>
              <i className={`bi ${t.icon} fs-5`} />
              <span><span className="d-block fw-semibold">{t.label}</span><small className={tool === t.key ? "" : "text-body-secondary"}>{t.note}</small></span>
              {!p && !NO_DATA_TOOLS.has(t.key) && <i className="bi bi-database ms-auto small opacity-50" title="Needs a dataset" />}
            </button>
          ))}
        </div>
        <p className="small text-body-secondary mt-3 mb-0"><i className="bi bi-lock-fill me-1" />Every calculation runs in the NDUVEX engine on this device.</p>
      </div>
      <div className="col-lg-9 min-w-0">
        {p && PROXY && !NO_DATA_TOOLS.has(tool) && tool !== "charts" && tool !== "procedures" && tool !== "builder" && <AnalysisPlanner p={p} onApply={apply} />}
        <AnimatePresence mode="wait">
          <motion.div key={pkey} ref={out} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.2 }}>
            {tool === "sample" ? <SampleSizeTool />
              : tool === "epicalc" ? <EpiCalcTool />
              : tool === "mleval" ? <MlEvalTool />
              : !p ? <NeedData tool={TOOLS.find((t) => t.key === tool)!.label} onFile={onFile} />
              : tool === "missing" ? <MissingDataTool p={p} />
              : tool === "compare" ? <CompareGroups p={p} file={file} preset={preset} />
              : tool === "regress" ? <RegressionTool p={p} file={file} preset={preset} />
              : tool === "paired" ? <PairedTool p={p} file={file} preset={preset} />
              : tool === "survival" ? <SurvivalTool p={p} file={file} preset={preset} />
              : tool === "epi" ? <EpiTool p={p} file={file} preset={preset} />
              : tool === "charts" ? <ChartStudio p={p} file={file} />
              : tool === "procedures" ? <ProceduresTool p={p} file={file} />
              : tool === "builder" ? <ChartBuilder p={p} file={file} /> : null}
          </motion.div>
        </AnimatePresence>
        {p && !NO_DATA_TOOLS.has(tool) && tool !== "charts" && tool !== "builder" && (
          <AiAssist key={tool} studio="Analyse" label="Interpret these results with AI" task={`interpret ${label}`}
            system="Interpret these statistical results for a health researcher. Say what they show in plain words, with the key estimates and their 95% confidence intervals, what they do not show, and the main cautions (assumptions, sample size, multiple testing, confounding). Then draft a Results paragraph in journal style that reports the numbers exactly as given."
            build={() => resultsSummary(out.current)}
            uses={[{ label: "Add to manuscript", icon: "bi-journal-plus", run: (t) => appendToManuscript(t) }]} />
        )}
      </div>
    </div>
  );
}
