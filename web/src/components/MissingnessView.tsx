import { useState } from "react";
import type { DatasetProfile } from "../types";
import { int, pct } from "../format";
import { Heatmap, seqColor } from "./charts/Heatmap";
import { TipRows } from "./charts/Tooltip";

export function MissingnessView({ p }: { p: DatasetProfile }) {
  const [onlyMissing, setOnlyMissing] = useState(p.columns.length > 40);
  const cols = p.columns.filter((c) => !onlyMissing || c.missing > 0);
  const mm = p.missing_matrix;
  const blocks = p.findings.filter((f) => f.method.id === "profile.co_missingness");
  const bucketLabel = (b: number) => `Rows ${int(b * mm.bucket_rows + 1)}–${int(Math.min(p.rows, (b + 1) * mm.bucket_rows))}`;
  return (
    <div className="d-grid gap-3">
      <div className="card shadow-sm"><div className="card-body">
        <div className="d-flex flex-wrap justify-content-between gap-3 mb-3">
          <div className="min-w-0" style={{ flex: "1 1 280px" }}>
            <h2 className="h6 fw-semibold">Where values are missing</h2>
            <p className="small text-body-secondary mb-0">Each column is a strip; rows run top to bottom in file order, grouped into {mm.buckets} bands of {int(mm.bucket_rows)} rows. Darker means more missing.</p>
          </div>
          <div className="gradient-key" aria-label="Colour key: share of rows missing, 0% to 100%">
            <span>0%</span>
            <span className="ramp" style={{ background: "linear-gradient(90deg, var(--seq-0), var(--seq-1), var(--seq-3), var(--seq-5), var(--seq-7))" }} />
            <span>100%</span>
          </div>
        </div>
        {p.columns.length > 40 && (
          <div className="form-check form-switch mb-2 small">
            <input className="form-check-input" id="onlymissing" type="checkbox" role="switch" checked={onlyMissing} onChange={(e) => setOnlyMissing(e.target.checked)} />
            <label className="form-check-label" htmlFor="onlymissing">Only columns with missing values ({p.columns.filter((c) => c.missing > 0).length})</label>
          </div>
        )}
        {cols.length === 0 ? <p className="text-body-secondary mb-0">No missing values anywhere.</p> : (
          <Heatmap
            label="Missingness by column and row band"
            xLabels={cols.map((c) => c.name)}
            yLabels={Array.from({ length: mm.buckets }, (_, b) => bucketLabel(b))}
            value={(x, y) => mm.fractions[cols[x].index][y]}
            color={seqColor}
            showYLabels={false}
            yAxisTitle="Rows (first at top)"
            minCell={6}
            cellH={Math.max(3, Math.min(8, 420 / mm.buckets))}
            tip={(x, y) => <TipRows title={cols[x].name} rows={[["Rows", bucketLabel(y).slice(5)], ["Missing", pct(mm.fractions[cols[x].index][y])], ["Column overall", pct(cols[x].missing_fraction)]]} />}
          />
        )}
      </div></div>
      {blocks.length > 0 && (
        <div className="card shadow-sm">
          <div className="card-header bg-body"><h2 className="h6 mb-0 fw-semibold">Columns that go missing together</h2></div>
          <ul className="list-group list-group-flush">
            {blocks.map((b) => (
              <li className="list-group-item" key={b.id}><b className="fw-semibold">{b.title}</b><p className="small text-body-secondary mb-0">{b.alternative_explanations[0]}</p></li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
