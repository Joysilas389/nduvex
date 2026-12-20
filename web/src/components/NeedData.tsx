import { useRef, useState } from "react";

/** Shown in place of a data tool until a dataset is open: drop or choose a file here. */
export function NeedData({ tool, onFile }: { tool: string; onFile: (f: File) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <div
      className={`card shadow-sm need-data${over ? " over" : ""}`}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f) onFile(f); }}
    >
      <div className="card-body text-center py-5 px-4">
        <i className="bi bi-database-add display-6 text-primary d-block mb-3" />
        <h2 className="h5 fw-semibold">{tool} needs a dataset</h2>
        <p className="text-body-secondary mx-auto mb-4" style={{ maxWidth: 440 }}>
          Drop an Excel, CSV, TSV or Parquet file here, or choose one. NDUVEX profiles it first, then opens it in this tool. The file stays on this device.
        </p>
        <button className="btn btn-primary" onClick={() => input.current?.click()}><i className="bi bi-folder2-open me-2" />Choose a file</button>
        <input ref={input} type="file" hidden accept=".csv,.tsv,.txt,.parquet,.xlsx,.xlsm,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ""; }} />
      </div>
    </div>
  );
}
