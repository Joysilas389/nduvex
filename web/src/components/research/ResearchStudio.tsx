import { PosterMaker } from "./PosterMaker";

/** The research studio: tools for turning results into something to present. */
export function ResearchStudio() {
  return (
    <div>
      <div className="d-flex flex-wrap align-items-end justify-content-between gap-2 mb-3">
        <div>
          <h1 className="h3 fw-bold mb-1">Conference poster</h1>
          <p className="text-body-secondary mb-0">Pick a style, fill in your sections and figures, then print to a PDF at A0. Nothing leaves this device.</p>
        </div>
      </div>
      <PosterMaker />
    </div>
  );
}
