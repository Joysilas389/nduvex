import { useState } from "react";
import type { DatasetProfile } from "../types";
import { int, num } from "../format";
import { Heatmap, divColor } from "./charts/Heatmap";
import { TipRows } from "./charts/Tooltip";

export function CorrelationView({ p }: { p: DatasetProfile }) {
  const [method, setMethod] = useState<"spearman" | "pearson">("spearman");
  const c = p.correlations;
  const k = c.columns.length;
  const m = c[method];
  const strongest = [] as { a: string; b: string; r: number; n: number }[];
  for (let i = 0; i < k; i++) for (let j = i + 1; j < k; j++) { const r = m[i * k + j]; if (r !== null) strongest.push({ a: c.columns[i], b: c.columns[j], r, n: c.n[i * k + j] }); }
  strongest.sort((x, y) => Math.abs(y.r) - Math.abs(x.r));
  return (
    <div className="d-grid gap-3">
      <div className="card shadow-sm"><div className="card-body">
        <div className="d-flex flex-wrap justify-content-between gap-3 mb-3">
          <div className="min-w-0" style={{ flex: "1 1 280px" }}>
            <h2 className="h6 fw-semibold">How numeric variables move together</h2>
            <p className="small text-body-secondary mb-0">
              {c.sample.exact ? `All ${int(c.sample.of)} rows` : `Uniform sample of ${int(c.sample.rows)} of ${int(c.sample.of)} rows`}, pairwise complete. Association is not causation, and a strong coefficient is a hypothesis to investigate.
            </p>
          </div>
          <div className="btn-group btn-group-sm align-self-start" role="group" aria-label="Correlation method">
            <button className={`btn btn-outline-primary${method === "spearman" ? " active" : ""}`} aria-pressed={method === "spearman"} onClick={() => setMethod("spearman")}>Spearman (rank)</button>
            <button className={`btn btn-outline-primary${method === "pearson" ? " active" : ""}`} aria-pressed={method === "pearson"} onClick={() => setMethod("pearson")}>Pearson (linear)</button>
          </div>
        </div>
        {k < 2 ? <p className="text-body-secondary mb-0">Fewer than two measurement-like numeric columns, so there is nothing to correlate.</p> : (
          <>
            <div className="gradient-key" style={{ marginBottom: 10 }} aria-label="Colour key from −1 to +1">
              <span>−1 negative</span>
              <span className="ramp" style={{ background: "linear-gradient(90deg, var(--div-neg), var(--div-mid), var(--div-pos))" }} />
              <span>+1 positive</span>
              <span className="faint" style={{ marginLeft: 10 }}>grey = no association</span>
            </div>
            <Heatmap
              label={`${method} correlation matrix`}
              xLabels={c.columns}
              yLabels={c.columns}
              value={(x, y) => m[y * k + x]}
              color={divColor}
              maxCell={64}
              minCell={40}
              cellText={(x, y) => { const v = m[y * k + x]; return v === null ? "" : v.toFixed(2); }}
              cellInk={(x, y) => (Math.abs(m[y * k + x] ?? 0) > 0.55 ? "#ffffff" : "var(--bs-body-color)")}
              tip={(x, y) => <TipRows title={`${c.columns[y]} × ${c.columns[x]}`} rows={[[method === "spearman" ? "Spearman ρ" : "Pearson r", num(m[y * k + x], 3)], ["Complete pairs", int(c.n[y * k + x])]]} />}
            />
          </>
        )}
      </div></div>
      {strongest.length > 0 && (
        <div className="card shadow-sm">
          <div className="card-header bg-body"><h2 className="h6 mb-0 fw-semibold">Strongest associations</h2></div>
          <div className="table-responsive table-scroll" style={{ maxHeight: 360 }}>
            <table className="table table-sm table-hover table-striped mb-0 small">
              <thead><tr><th>Variable</th><th>Variable</th><th>Coefficient</th><th>Pairs</th></tr></thead>
              <tbody>
                {strongest.slice(0, 15).map((s, i) => (
                  <tr key={i}><td>{s.a}</td><td>{s.b}</td><td className="text-end num">{num(s.r, 3)}</td><td className="text-end num">{int(s.n)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
