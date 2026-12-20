import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { ManuscriptWriter } from "./ManuscriptWriter";
import { PosterMaker } from "./PosterMaker";
import { Library } from "./Library";
import { PaperWriter } from "./PaperWriter";

type Tool = "writer" | "paper" | "library" | "poster";
const TOOLS: { key: Tool; name: string; icon: string; title: string; lede: string }[] = [
  { key: "writer", name: "Writer", icon: "bi-file-earmark-richtext", title: "Paper writer", lede: "A word processor for the whole paper. Plan the study, get an outline, then write section by section with AI help on each, or let AI draft every section from the introduction to the abstract. Cite from your library; the reference list is built for you. Export to Word or PDF." },
  { key: "paper", name: "Guided", icon: "bi-file-earmark-text", title: "Guided manuscript", lede: "Pick your study type, then write each section from guided starter sentences, with the reporting checklist beside you. Export to Word or PDF. Nothing leaves this device." },
  { key: "library", name: "Library", icon: "bi-journal-bookmark", title: "Paper library", lede: "A reference manager in the browser. Find papers in Europe PMC and OpenAlex or add your own PDFs, keep them in folders with tags, notes and a reading status, read and quote from them, and cite them in Vancouver, AMA, APA or Harvard. Papers, notes and files stay on this device." },
  { key: "poster", name: "Poster", icon: "bi-easel", title: "Conference poster", lede: "Pick a layout and style, fill in your sections and figures, then print to a PDF at A0. Nothing leaves this device." },
];
let last: Tool = "writer"; // remembered while the app is open

/** The research studio: tools for turning results into a paper or a poster. */
export function ResearchStudio() {
  const [tool, setTool] = useState<Tool>(last);
  const cur = TOOLS.find((x) => x.key === tool)!;
  const pick = (k: Tool) => { last = k; setTool(k); };
  return (
    <div>
      <ul className="nav nav-pills mb-3" role="tablist" aria-label="Research tools">
        {TOOLS.map((x) => (
          <li className="nav-item" role="presentation" key={x.key}>
            <button type="button" role="tab" aria-selected={tool === x.key} className={`nav-link${tool === x.key ? " active" : ""}`} onClick={() => pick(x.key)}>
              <i className={`bi ${x.icon} me-1`} />{x.name}
            </button>
          </li>
        ))}
      </ul>
      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={tool} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.25, ease: [0.2, 0.8, 0.2, 1] }}>
          <div className="mb-3">
            <h1 className="h3 fw-bold mb-1">{cur.title}</h1>
            <p className="text-body-secondary mb-0">{cur.lede}</p>
          </div>
          {tool === "writer" ? <PaperWriter /> : tool === "paper" ? <ManuscriptWriter /> : tool === "library" ? <Library /> : <PosterMaker />}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
