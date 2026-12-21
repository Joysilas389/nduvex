import { useMemo } from "react";
import type { DatasetProfile } from "../../types";

export function MissingDataTool({ p }: { p: DatasetProfile }) {
  const rows = useMemo(() => {
    const total = Math.max(1, p.rows);
    return p.columns
      .map((c) => ({
        name: c.name,
        kind: c.physical_type,
        missing: c.missing,
        present: c.present,
        pct: (c.missing / total) * 100,
      }))
      .sort((a, b) => b.pct - a.pct);
  }, [p]);

  const withMissing = rows.filter((r) => r.missing > 0);
  const maxColMiss = rows[0]?.missing ?? 0;
  const totalCells = p.rows * p.columns.length;
  const missingCells = rows.reduce((n, r) => n + r.missing, 0);
  const cellPct = totalCells ? (missingCells / totalCells) * 100 : 0;
  const minComplete = Math.max(0, p.rows - rows.reduce((n, r) => n + r.missing, 0));

  const exportCsv = () => {
    const lines = ["column,type,present,missing,missing_pct", ...rows.map((r) => `"${r.name.replace(/"/g, '""')}",${r.kind},${r.present},${r.missing},${r.pct.toFixed(2)}`)];
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
    a.download = "missing-data-diagnostics.csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
  };

  return (
    <div className="d-grid gap-3">
      <div className="card nd-card">
        <div className="card-body d-flex flex-wrap gap-4 align-items-center">
          <div><div className="small text-body-secondary">Total cells missing</div><div className="h4 fw-bold mb-0">{cellPct.toFixed(2)}%</div><div className="small text-body-secondary">{missingCells.toLocaleString()} / {totalCells.toLocaleString()}</div></div>
          <div><div className="small text-body-secondary">Columns affected</div><div className="h4 fw-bold mb-0">{withMissing.length} <span className="small fw-normal text-body-secondary">/ {p.columns.length}</span></div></div>
          <div><div className="small text-body-secondary">Worst column missing</div><div className={`h4 fw-bold mb-0 ${maxColMiss / Math.max(1, p.rows) > 0.2 ? "text-danger" : ""}`}>{((maxColMiss / Math.max(1, p.rows)) * 100).toFixed(1)}%</div></div>
          <div><div className="small text-body-secondary">Conservative complete-case floor</div><div className="h4 fw-bold mb-0">{minComplete.toLocaleString()}</div><div className="small text-body-secondary">if non-overlapping</div></div>
          <button type="button" className="btn btn-outline-secondary btn-sm ms-auto" onClick={exportCsv}><i className="bi bi-download me-1" />Export CSV</button>
        </div>
      </div>

      <div className="card nd-card">
        <div className="card-header fw-semibold d-flex align-items-center justify-content-between">
          <span><i className="bi bi-grid-3x3-gap me-1 text-primary" />Per-Column Missingness Profile</span>
          <span className="small fw-normal text-body-secondary">Sorted highest → lowest</span>
        </div>
        <div className="card-body p-0">
          <div className="table-responsive">
            <table className="table table-sm table-hover align-middle mb-0 small">
              <thead className="table-light">
                <tr><th>Column</th><th>Type</th><th className="text-end">Missing</th><th className="text-end">%</th><th style={{ width: 220 }}>Visual</th><th>Guidance</th></tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const sev = r.pct >= 50 ? "bg-danger" : r.pct >= 20 ? "bg-warning" : r.pct > 0 ? "bg-info" : "bg-success";
                  const hint = r.pct === 0 ? "Complete" : r.pct < 5 ? "Low (<5%): complete-case usually low risk" : r.pct < 20 ? "Moderate: report pattern & run sensitivity check" : r.pct < 50 ? "High: consider multiple imputation (MICE)" : "Severe (>50%): review whether to exclude";
                  return (
                    <tr key={r.name}>
                      <td className="font-monospace fw-semibold">{r.name}</td>
                      <td><span className="badge text-bg-light border">{r.kind}</span></td>
                      <td className="text-end">{r.missing.toLocaleString()}</td>
                      <td className="text-end fw-semibold">{r.pct.toFixed(1)}%</td>
                      <td>
                        <div className="progress" style={{ height: 8 }}>
                          <div className={`progress-bar ${sev}`} style={{ width: `${Math.max(r.pct > 0 ? 2 : 0, r.pct)}%` }} />
                        </div>
                      </td>
                      <td className="text-body-secondary">{hint}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="alert alert-light border small mb-0">
        <strong>Sensitivity Tip (MCAR / MAR / MNAR):</strong> Compare baseline characteristics between complete and missing cases (in <em>Compare groups</em>) before choosing complete-case analysis or multiple imputation. Always report the exact <em>n</em> missing for every key variable in Table 1.
      </div>
    </div>
  );
}
