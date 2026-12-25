import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Suspense, lazy, useRef, useState } from "react";
import { AiAssist } from "../../ai/AiAssist";
import { PROXY } from "../../ai/client";
import { resultsSummary } from "../../ai/payloads";
import { useProject } from "../../project/store";
import type { DatasetProfile } from "../../types";
import { EASE_SCI, SPRING_SNAPPY } from "../MotionPrimitives";
import { NeedData } from "../NeedData";
import { AnalysisPlanner, type Plan } from "./AnalysisPlanner";

const CompareGroups = lazy(() => import("./CompareGroups").then((m) => ({ default: m.CompareGroups })));
const SampleSizeTool = lazy(() => import("./SampleSizeTool").then((m) => ({ default: m.SampleSizeTool })));
const RegressionTool = lazy(() => import("./RegressionTool").then((m) => ({ default: m.RegressionTool })));
const ChartStudio = lazy(() => import("./charts/ChartStudio").then((m) => ({ default: m.ChartStudio })));
const PairedTool = lazy(() => import("./PairedTool").then((m) => ({ default: m.PairedTool })));
const SurvivalTool = lazy(() => import("./SurvivalTool").then((m) => ({ default: m.SurvivalTool })));
const EpiTool = lazy(() => import("./EpiTool").then((m) => ({ default: m.EpiTool })));
const ProceduresTool = lazy(() => import("./ProceduresTool").then((m) => ({ default: m.ProceduresTool })));
const ChartBuilder = lazy(() => import("./builder/ChartBuilder").then((m) => ({ default: m.ChartBuilder })));
const MissingDataTool = lazy(() => import("./MissingDataTool").then((m) => ({ default: m.MissingDataTool })));
const EpiCalcTool = lazy(() => import("./EpiCalcTool").then((m) => ({ default: m.EpiCalcTool })));
const MlEvalTool = lazy(() => import("./MlEvalTool").then((m) => ({ default: m.MlEvalTool })));
const ClinicalTrialTool = lazy(() => import("./ClinicalTrialTool").then((m) => ({ default: m.ClinicalTrialTool })));
const BioinformaticsTool = lazy(() => import("./BioinformaticsTool").then((m) => ({ default: m.BioinformaticsTool })));

type Tool = "procedures" | "builder" | "compare" | "paired" | "regress" | "survival" | "epi" | "epicalc" | "mleval" | "trials" | "bioinfo" | "missing" | "charts" | "sample";
const NO_DATA_TOOLS = new Set<Tool>(["sample", "epicalc", "mleval", "trials", "bioinfo"]);

const TOOLS: { key: Tool; label: string; note: string; icon: string }[] = [
  { key: "procedures", label: "Statistical tests", note: "57 tests: PSM, DCA, CIF, RMST, DTA, omics", icon: "bi-grid-3x3-gap" },
  { key: "compare", label: "Compare groups", note: "Table 1 with tests and effect sizes", icon: "bi-layout-split" },
  { key: "paired", label: "Paired", note: "Before and after, two raters", icon: "bi-arrow-left-right" },
  { key: "regress", label: "Regression", note: "Linear and logistic, robust errors", icon: "bi-graph-up" },
  { key: "survival", label: "Survival", note: "Kaplan–Meier and log-rank", icon: "bi-activity" },
  { key: "epi", label: "Risk and tests", note: "Risk and odds ratios, test accuracy", icon: "bi-shield-plus" },
  { key: "epicalc", label: "Epi calculators", note: "2×2, Wilson CI, RR/OR, NNT, IRR", icon: "bi-calculator" },
  { key: "trials", label: "Clinical trials", note: "Randomization, TOST, E-value, OBF", icon: "bi-clipboard2-pulse" },
  { key: "mleval", label: "Clinical AI / ML", note: "Confusion matrix & TRIPOD+AI", icon: "bi-cpu" },
  { key: "bioinfo", label: "Molecular / Omics", note: "HWE, qPCR ΔΔCt, Volcano, IC50", icon: "bi-eyedropper" },
  { key: "missing", label: "Missing data", note: "Missingness profile & sensitivity", icon: "bi-grid-3x3" },
  { key: "builder", label: "Chart builder", note: "40+ chart types: line, bar, pie and more", icon: "bi-palette" },
  { key: "charts", label: "Charts", note: "Suggested figures, journal export", icon: "bi-bar-chart-line" },
  { key: "sample", label: "Sample size", note: "For a protocol, with the formula", icon: "bi-people" },
];

const ToolFallback = () => (
  <div className="text-center py-5 text-body-secondary small">
    <span className="spinner-border spinner-border-sm text-primary me-2" aria-hidden="true" />
    Loading analysis tool…
  </div>
);

import { readTab, writeTab } from "../../lib/tabState";
import { runAutoAnalyse, type AutoAnalyseOutput } from "./autoAnalyse";
import { isClinicalAiMlProject } from "./autoMl";

const TOOL_KEYS: readonly Tool[] = TOOLS.map((t) => t.key);

/** The analytics studio: tools on the left, the working surface on the right. */
export function AnalyseStudio({ p, file, onFile }: { p: DatasetProfile | null; file: File | null; onFile: (f: File) => void }) {
  const { active, publishAsset, sendAssetToPaper, logAgent } = useProject();
  const reduce = useReducedMotion();
  const [tool, setToolState] = useState<Tool>(() => readTab("nduvex-tab-analyse", TOOL_KEYS, p ? "compare" : "epicalc"));
  const setTool = (t: Tool) => { writeTab("nduvex-tab-analyse", t); setToolState(t); };
  const out = useRef<HTMLDivElement>(null);
  // Settings applied from a plan; the count remounts the tool so it starts from them.
  const [plan, setPlan] = useState<(Plan & { n: number }) | null>(null);
  const [autoBusy, setAutoBusy] = useState("");
  const [autoErr, setAutoErr] = useState("");
  const [autoRes, setAutoRes] = useState<AutoAnalyseOutput | null>(null);
  const preset = plan?.tool === tool ? plan.settings : undefined;
  const pkey = `${tool}-${plan?.tool === tool ? plan.n : 0}`;
  const apply = (x: Plan) => { setPlan((o) => ({ ...x, n: (o?.n ?? 0) + 1 })); setTool(x.tool); requestAnimationFrame(() => out.current?.scrollIntoView({ behavior: "smooth", block: "start" })); };
  const label = TOOLS.find((t) => t.key === tool)!.label;

  const isMlStudy = isClinicalAiMlProject(active?.studyType || "", active?.meta.title || active?.name || "");

  const triggerAutoAnalyse = async () => {
    if (!p || !file || autoBusy) return;
    setAutoBusy(isMlStudy ? "Running Clinical AI/ML 5-fold CV & baseline tests…" : "Selecting clinical variables & running statistical tests…");
    setAutoErr("");
    try {
      const res = await runAutoAnalyse(p, file, {
        topic: active?.meta.title || active?.name || "",
        studyType: active?.studyType || "",
        onProgress: (m) => setAutoBusy(m),
      });
      setAutoRes(res);
      // Save real Table 1, Figure 1 SVG, and Verified Stats (+ Table 2 ML Metrics & Figure 2 ROC/Calibration for Clinical AI/ML studies) directly to Project!
      publishAsset({
        kind: "table",
        title: `Table 1 — Baseline by ${res.selection.groupCol}`,
        caption: res.tableCaption,
        sourceStudio: "analyse",
        targetSection: "Results",
        table: { header: res.tableHeader, rows: res.tableRows },
      });
      if (res.ml) {
        publishAsset({
          kind: "table",
          title: `Table 2 — Clinical AI/ML 5-Fold CV Performance`,
          caption: res.ml.mlTableCaption,
          sourceStudio: "analyse",
          targetSection: "Results",
          table: { header: res.ml.mlTableHeader, rows: res.ml.mlTableRows },
        });
      }
      publishAsset({
        kind: "figure",
        title: `Figure 1 — ${res.selection.groupCol} Distribution`,
        caption: res.figureCaption,
        sourceStudio: "analyse",
        targetSection: "Results",
        imageDataUrl: res.figureSvgDataUrl,
        widthMm: 155,
      });
      if (res.ml) {
        publishAsset({
          kind: "figure",
          title: `Figure 2 — ROC & Calibration Plot (5-Fold CV)`,
          caption: res.ml.rocCalCaption,
          sourceStudio: "analyse",
          targetSection: "Results",
          imageDataUrl: res.ml.rocCalSvgDataUrl,
          widthMm: 160,
        });
      }
      publishAsset({
        kind: "stat_snippet",
        title: res.ml ? `Verified Clinical AI/ML & Baseline Summary (${res.selection.groupCol})` : `Verified Analysis Summary (${res.selection.groupCol})`,
        caption: res.selection.rationale,
        sourceStudio: "analyse",
        targetSection: "Results",
        text: res.statsSummaryText,
      });
      // Also sync manual Compare Groups tool to the exact AI-selected group & clean variables so the user can inspect/tweak manually too!
      apply({
        tool: "compare",
        why: res.selection.rationale,
        cautions: [],
        settings: { group: res.selection.groupCol, variables: [...res.selection.numbers, ...res.selection.labels] },
      });
      logAgent(
        "analytic",
        res.ml ? "Autonomous Clinical AI/ML & baseline analysis" : "Autonomous on-device analysis",
        res.ml
          ? `Computed Table 1, Table 2 (AUROC ${res.ml.models[0].auroc.toFixed(3)}), Figure 1 & Figure 2 (ROC/Calibration) for ${res.selection.groupCol}`
          : `Computed Table 1 + Figure 1 grouped by ${res.selection.groupCol} (saved to Project)`,
        "done",
        "analyse",
      );
    } catch (e) {
      setAutoErr(e instanceof Error ? e.message : "Auto-analysis failed");
    } finally {
      setAutoBusy("");
    }
  };
  return (
    <div className="row g-3">
      <div className="col-lg-3">
        <div className="list-group shadow-sm tool-rail" role="tablist" aria-label="Analysis tools">
          {TOOLS.map((t) => {
            const active = tool === t.key;
            return (
              <motion.button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={active}
                whileHover={reduce || active ? undefined : { x: 2 }}
                whileTap={reduce ? undefined : { scale: 0.99 }}
                className={`list-group-item list-group-item-action position-relative overflow-hidden py-3${active ? " nd-rail-active" : ""}`}
                onClick={() => setTool(t.key)}
              >
                {active && <motion.span layoutId="analyse-tool-pill" className="nd-rail-pill" transition={SPRING_SNAPPY} aria-hidden="true" />}
                <span className="position-relative z-1 d-flex gap-3 align-items-center w-100">
                  <i className={`bi ${t.icon} fs-5`} />
                  <span><span className="d-block fw-semibold">{t.label}</span><small className={active ? "opacity-75" : "text-body-secondary"}>{t.note}</small></span>
                  {!p && !NO_DATA_TOOLS.has(t.key) && <i className="bi bi-database ms-auto small opacity-50" title="Needs a dataset" />}
                </span>
              </motion.button>
            );
          })}
        </div>
        <p className="small text-body-secondary mt-3 mb-0"><i className="bi bi-lock-fill me-1" />Every calculation runs in the NDUVEX engine on this device.</p>
      </div>
      <div className="col-lg-9 min-w-0">
        {p && file && (
          <div className="card shadow-sm border-primary-subtle mb-3">
            <div className="card-body py-2 px-3 d-flex flex-wrap align-items-center justify-content-between gap-2">
              <div className="small">
                <strong className="text-primary"><i className="bi bi-stars me-1" />Autonomous Analysis Agent</strong>
                {isMlStudy && <span className="badge text-bg-primary ms-2">Clinical AI/ML Mode (TRIPOD+AI)</span>}
                <span className="text-body-secondary ms-2">
                  {isMlStudy
                    ? "Auto-selects clinical target & de-identified predictors, runs baseline Table 1 + leak-free 5-fold CV ML models (AUROC, Calibration, DCA) on-device, and saves Tables 1–2 & Figures 1–2 to your Paper."
                    : "Auto-selects clinical outcome & de-identified variables, runs statistical tests on-device, and saves Table 1 + Figure 1 to your Paper — or pick any tool manually below."}
                </span>
              </div>
              <button type="button" className="btn btn-primary btn-sm flex-shrink-0" disabled={Boolean(autoBusy)} onClick={() => void triggerAutoAnalyse()}>
                <i className={`bi ${autoBusy ? "bi-hourglass-split" : "bi-magic"} me-1`} />{autoBusy || (isMlStudy ? "Auto-Analyse Clinical AI/ML" : "Auto-Analyse with AI")}
              </button>
            </div>
            {autoErr && <div className="alert alert-danger py-1 px-3 mx-3 mb-2 small">{autoErr}</div>}
            {autoRes && !autoBusy && (
              <div className="alert alert-success py-2 px-3 mx-3 mb-2 small">
                <div className="fw-semibold mb-1">
                  <i className="bi bi-check-circle-fill me-1" />
                  {autoRes.ml
                    ? `Saved Table 1, Table 2 (ML 5-Fold CV: AUROC ${autoRes.ml.models[0].auroc.toFixed(3)}, Brier ${autoRes.ml.models[0].brier.toFixed(3)}), Figure 1 & Figure 2 (ROC + Calibration) to your Project!`
                    : "Saved Table 1, Figure 1 & Verified Stats to your Project!"}
                </div>
                <div className="mb-1">{autoRes.selection.rationale}</div>
                {autoRes.ml && (
                  <div className="mb-1">
                    <strong>Clinical AI/ML Target:</strong> {autoRes.ml.positiveDefinition} ({autoRes.ml.nPositive}/{autoRes.ml.nTotal} events, {(autoRes.ml.prevalence * 100).toFixed(1)}%) · <strong>LogReg AUROC:</strong> {autoRes.ml.models[0].auroc.toFixed(3)} (95% CI {autoRes.ml.models[0].aurocCiLow.toFixed(3)}–{autoRes.ml.models[0].aurocCiHigh.toFixed(3)}) · <strong>Sens/Spec:</strong> {(autoRes.ml.models[0].sensitivity * 100).toFixed(1)}% / {(autoRes.ml.models[0].specificity * 100).toFixed(1)}%
                  </div>
                )}
                <div className="text-body-secondary" style={{ fontSize: "0.78rem" }}>
                  You can now switch to <strong>Research → Paper</strong> and click <strong>Auto-Synthesize</strong> or <strong>AI writes the whole paper</strong>—all verified tables &amp; figures will embed automatically.
                </div>
              </div>
            )}
          </div>
        )}
        {p && PROXY && !NO_DATA_TOOLS.has(tool) && tool !== "charts" && tool !== "procedures" && tool !== "builder" && <AnalysisPlanner p={p} onApply={apply} />}
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={pkey} ref={out} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.22, ease: EASE_SCI }}>
            <Suspense fallback={<ToolFallback />}>
              {tool === "sample" ? <SampleSizeTool />
                : tool === "epicalc" ? <EpiCalcTool />
                : tool === "mleval" ? <MlEvalTool />
                : tool === "trials" ? <ClinicalTrialTool />
                : tool === "bioinfo" ? <BioinformaticsTool />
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
            </Suspense>
          </motion.div>
        </AnimatePresence>
        {p && !NO_DATA_TOOLS.has(tool) && tool !== "charts" && tool !== "builder" && (
          <AiAssist key={tool} studio="Analyse" label="Interpret these results with AI" task={`interpret ${label}`}
            system="Interpret these statistical results for a health researcher. Say what they show in plain words, with the key estimates and their 95% confidence intervals, what they do not show, and the main cautions (assumptions, sample size, multiple testing, confounding). Then draft a Results paragraph in journal style that reports the numbers exactly as given."
            build={() => resultsSummary(out.current)}
            uses={[{
              label: "Send to Paper Results",
              icon: "bi-send-check",
              run: (text) => {
                const asset = publishAsset({ kind: "stat_snippet", title: `${label} interpretation`, caption: `${label} results`, sourceStudio: "analyse", targetSection: "Results", text });
                if (asset) sendAssetToPaper(asset.id, "Results");
                logAgent("analytic", `Sent ${label} results to Paper`, "Queued statistical interpretation into Paper Writer Results section", "done", "research");
              },
            }]} />
        )}
      </div>
    </div>
  );
}
