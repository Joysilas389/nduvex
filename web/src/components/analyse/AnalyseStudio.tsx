import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import type { DatasetProfile } from "../../types";
import { CompareGroups } from "./CompareGroups";
import { SampleSizeTool } from "./SampleSizeTool";

type Tool = "compare" | "sample";

const TOOLS: { key: Tool; label: string; note: string; icon: string }[] = [
  { key: "compare", label: "Compare groups", note: "Table 1 with tests and effect sizes", icon: "bi-layout-split" },
  { key: "sample", label: "Sample size", note: "For a protocol, with the formula", icon: "bi-people" },
];

/** The analytics studio: tools on the left, the working surface on the right. */
export function AnalyseStudio({ p, file }: { p: DatasetProfile; file: File | null }) {
  const [tool, setTool] = useState<Tool>("compare");
  return (
    <div className="row g-3">
      <div className="col-lg-3">
        <div className="list-group shadow-sm tool-rail" role="tablist" aria-label="Analysis tools">
          {TOOLS.map((t) => (
            <button key={t.key} role="tab" aria-selected={tool === t.key} className={`list-group-item list-group-item-action d-flex gap-3 align-items-center py-3${tool === t.key ? " active" : ""}`} onClick={() => setTool(t.key)}>
              <i className={`bi ${t.icon} fs-5`} />
              <span><span className="d-block fw-semibold">{t.label}</span><small className={tool === t.key ? "" : "text-body-secondary"}>{t.note}</small></span>
            </button>
          ))}
        </div>
        <p className="small text-body-secondary mt-3 mb-0"><i className="bi bi-lock-fill me-1" />Every calculation runs in the NDUVEX engine on this device.</p>
      </div>
      <div className="col-lg-9 min-w-0">
        <AnimatePresence mode="wait">
          <motion.div key={tool} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.2 }}>
            {tool === "compare" ? <CompareGroups p={p} file={file} /> : <SampleSizeTool />}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}
