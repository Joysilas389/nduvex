import type { DatasetProfile } from "../types";

export function PreviewView({ p }: { p: DatasetProfile }) {
  const numericCols = new Set(p.columns.filter((c) => c.numeric && c.kinds.text === 0).map((c) => c.index));
  return (
    <div className="card shadow-sm">
      <div className="card-header bg-body d-flex flex-wrap justify-content-between gap-2"><h2 className="h6 mb-0 fw-semibold">First {p.preview.length} rows, exactly as read</h2><small className="text-body-secondary">Highlighted cells are read as missing. Nothing has been changed.</small></div>
      <div className="table-responsive table-scroll">
        <table className="table table-sm table-hover table-bordered mb-0 small text-nowrap">
          <thead><tr><th className="text-body-secondary bg-body-secondary">#</th>{p.columns.map((c) => <th key={c.index} className="bg-body-secondary">{c.name}</th>)}</tr></thead>
          <tbody>
            {p.preview.map((row, r) => (
              <tr key={r}>
                <td className="text-body-secondary font-monospace">{r + 1}</td>
                {row.map((v, i) => {
                  const missing = v === null || ["", "NA", "N/A", "n/a", "na", "NULL", "null", "None", "NaN", "nan", "."].includes(v.trim());
                  return <td key={i} className={missing ? "missing" : numericCols.has(i) ? "text-end num" : ""}>{v === null ? "empty" : v === "" ? "empty" : v}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
