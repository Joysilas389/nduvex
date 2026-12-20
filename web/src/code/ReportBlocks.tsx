import { copyTable, downloadCsv } from "../components/analyse/exporting";
import type { Report } from "./types";

/** A statistics report as journal-style tables, with copy (pastes into Word) and CSV per table. */
export function ReportBlocks({ r, name }: { r: Report; name: string }) {
  return (
    <div className="nd-report">
      <h3 className="h6 fw-semibold mb-1">{r.title}</h3>
      {r.method && <p className="small text-body-secondary mb-2">{r.method}</p>}
      {r.blocks.map((b, i) => {
        if (b.kind === "warn") return <div key={i} className="alert alert-warning py-1 px-2 small mb-2"><i className="bi bi-exclamation-triangle me-1" />{b.text}</div>;
        if (b.kind !== "table") return <p key={i} className="small mb-2" data-ai-result>{b.text}</p>;
        const rows = b.rows.map((cells) => ({ cells }));
        return (
          <figure key={i} className="mb-3">
            <div className="d-flex align-items-baseline gap-2">
              <figcaption className="small fw-semibold me-auto">{b.title}</figcaption>
              <button className="btn btn-link btn-sm p-0" onClick={() => copyTable(b.columns, rows)} title="Copy as a table for Word"><i className="bi bi-clipboard" /><span className="visually-hidden">Copy {b.title}</span></button>
              <button className="btn btn-link btn-sm p-0" onClick={() => downloadCsv(`${name}-${i + 1}.csv`, b.columns, rows)} title="Download CSV"><i className="bi bi-filetype-csv" /><span className="visually-hidden">Download {b.title} as CSV</span></button>
            </div>
            <div className="table-responsive">
              <table className="table table-sm apa-table mb-1 small">
                <thead><tr>{b.columns.map((c, k) => <th key={k} scope="col" className={k ? "text-end" : undefined}>{c}</th>)}</tr></thead>
                <tbody>{b.rows.map((row, k) => <tr key={k}>{row.map((v, j) => <td key={j} className={j ? "text-end num" : undefined}>{v}</td>)}</tr>)}</tbody>
              </table>
            </div>
            {b.note && <div className="small text-body-secondary">{b.note}</div>}
          </figure>
        );
      })}
    </div>
  );
}
