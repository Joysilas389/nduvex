import { useMemo, useState } from "react";
import { readLog } from "../../ai/AiAssist";
import { useProject } from "../../project/store";
import { getStudyType } from "../../project/studyTemplates";
import type { DatasetProfile } from "../../types";

const PII_RE = /(first|last|full)?[_\s-]?(name|phone|mobile|tel|email|mail|address|street|dob|birth|ssn|nin|ghana[_\s-]?card|passport|mrn|patient[_\s-]?id|national[_\s-]?id|contact)/i;

function download(text: string, name: string, type: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}

type DiffResult = {
  otherName: string;
  otherDate: string;
  addedSections: string[];
  removedSections: string[];
  assetDelta: number;
  qDelta: number;
};

export function GovernanceTool({ profile }: { profile: DatasetProfile | null }) {
  const { active, assets, agentLog } = useProject();
  const [strippedNotes, setStrippedNotes] = useState("Direct identifiers (names, phone numbers, addresses, IDs) removed; dates of birth converted to age prior to analysis.");
  const [diff, setDiff] = useState<DiffResult | null>(null);
  const [diffErr, setDiffErr] = useState("");
  const aiLog = useMemo(readLog, []);

  const piiFlags = useMemo(() => (profile ? profile.columns.filter((c) => PII_RE.test(c.name)).map((c) => c.name) : []), [profile]);

  const exportAudit = (fmt: "json" | "md") => {
    const now = new Date().toISOString();
    const st = active ? getStudyType(active.studyType) : null;
    if (fmt === "json") {
      download(
        JSON.stringify({
          format: "nduvex-audit-trail",
          exportedAt: now,
          project: active ? { id: active.id, name: active.name, studyType: active.studyType, guideline: st?.guideline } : null,
          dataset: profile ? { name: profile.source.name, fingerprint: profile.source.fingerprint, rows: profile.rows, columns: profile.columns.length } : null,
          agentActions: agentLog,
          aiRequests: aiLog,
          assetsPublished: assets.map((a) => ({ kind: a.kind, title: a.title, sourceStudio: a.sourceStudio, createdAt: a.createdAt })),
        }, null, 2),
        "nduvex-audit-trail.json",
        "application/json",
      );
      return;
    }
    const md = [
      `# Reproducible Audit Trail — ${active?.name ?? "NDUVEX Workspace"}`,
      `- **Exported:** ${now}`,
      `- **Study design:** ${st ? `${st.label} (${st.guideline})` : "Not specified"}`,
      `- **Dataset:** ${profile ? `${profile.source.name} (${profile.rows.toLocaleString()} rows × ${profile.columns.length} columns; SHA/FP: \`${profile.source.fingerprint}\`)` : "No dataset attached"}`,
      `- **Published figures/snippets:** ${assets.length}`,
      `- **AI-assist requests logged locally:** ${aiLog.length}`,
      "",
      "## Specialist Agent Activity Log",
      ...(agentLog.length ? agentLog.map((e) => `- [${e.at}] **${e.agent}** — ${e.action}: ${e.detail}`) : ["- No actions logged in this session yet."]),
      "",
      "## AI Request Log (Metadata Only)",
      ...(aiLog.length ? aiLog.slice(0, 30).map((e) => `- [${e.at}] ${e.studio} / ${e.task} (${e.model}, ${e.sent} chars) → ${e.outcome}`) : ["- No AI requests logged on this device."]),
    ].join("\n");
    download(md, "nduvex-audit-trail.md", "text/markdown");
  };

  const exportIrbCert = () => {
    const md = [
      "# Data-Protection & De-Identification Summary (IRB / Ethics)",
      `- **Generated:** ${new Date().toISOString()}`,
      `- **Project:** ${active?.name ?? "Untitled"}`,
      `- **Active dataset:** ${profile ? `${profile.source.name} (${profile.rows.toLocaleString()} rows × ${profile.columns.length} columns)` : "None attached"}`,
      `- **Processing model:** 100% browser-local execution (no dataset rows uploaded to NDUVEX servers).`,
      "",
      "## Automated Column-Header PII Scan",
      piiFlags.length
        ? piiFlags.map((c) => `- ⚠️ Flagged for review: \`${c}\``).join("\n")
        : "- ✅ No common direct-identifier column names detected in the active dataset.",
      "",
      "## Researcher De-Identification Attestation",
      strippedNotes,
      "",
      "*Note: Verify manually that free-text columns and rare combinations do not re-identify individuals before external sharing or ethics submission.*",
    ].join("\n");
    download(md, "irb-deidentification-summary.md", "text/markdown");
  };

  const compareSnapshot = (file?: File) => {
    if (!file || !active) return;
    setDiffErr("");
    file.text().then((raw) => {
      try {
        const parsed = JSON.parse(raw) as { format?: string; exportedAt?: string; project?: { name?: string; outline?: { title: string }[]; questionnaire?: { sections?: { items: unknown[] }[] } | null }; assets?: unknown[] };
        if (parsed.format !== "nduvex-project-archive" || !parsed.project) {
          setDiffErr("Not a valid .nduvex.json project archive.");
          return;
        }
        const curSec = new Set(active.outline.map((o) => o.title));
        const oldSec = new Set((parsed.project.outline ?? []).map((o) => o.title));
        const curQ = (active.questionnaire?.sections ?? []).reduce((n, s) => n + s.items.length, 0);
        const oldQ = (parsed.project.questionnaire?.sections ?? []).reduce((n, s) => n + s.items.length, 0);
        setDiff({
          otherName: parsed.project.name ?? file.name,
          otherDate: parsed.exportedAt ?? "Unknown date",
          addedSections: [...curSec].filter((x) => !oldSec.has(x)),
          removedSections: [...oldSec].filter((x) => !curSec.has(x)),
          assetDelta: assets.length - (parsed.assets?.length ?? 0),
          qDelta: curQ - oldQ,
        });
      } catch {
        setDiffErr("Could not parse snapshot JSON.");
      }
    }).catch(() => setDiffErr("Could not read snapshot file."));
  };

  return (
    <div className="row g-3">
      <div className="col-lg-6">
        <div className="card nd-card h-100">
          <div className="card-header fw-semibold"><i className="bi bi-journal-check me-1 text-primary" />Reproducible Audit Trail</div>
          <div className="card-body d-flex flex-column gap-2">
            <p className="small text-body-secondary mb-1">Download a timestamped Supplementary File documenting project design, dataset fingerprint, specialist agent hand-offs, and AI-assist metadata for supervisors, peer reviewers, or regulators.</p>
            <div className="d-flex flex-wrap gap-2 small mb-2">
              <span className="badge text-bg-light border">Agent actions: {agentLog.length}</span>
              <span className="badge text-bg-light border">AI log entries: {aiLog.length}</span>
              <span className="badge text-bg-light border">Assets: {assets.length}</span>
            </div>
            <div className="d-flex flex-wrap gap-2 mt-auto">
              <button type="button" className="btn btn-primary btn-sm" onClick={() => exportAudit("md")}><i className="bi bi-file-earmark-text me-1" />Export Markdown</button>
              <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => exportAudit("json")}><i className="bi bi-filetype-json me-1" />Export JSON</button>
            </div>
          </div>
        </div>
      </div>

      <div className="col-lg-6">
        <div className="card nd-card h-100">
          <div className="card-header fw-semibold"><i className="bi bi-shield-lock me-1 text-success" />IRB &amp; De-Identification Summary</div>
          <div className="card-body d-flex flex-column gap-2">
            {profile ? (
              piiFlags.length ? (
                <div className="alert alert-warning py-2 px-3 small mb-1">
                  <strong>{piiFlags.length} column{piiFlags.length === 1 ? "" : "s"} flagged for PII review:</strong> {piiFlags.map((c) => <code key={c} className="me-2">{c}</code>)}
                </div>
              ) : (
                <div className="alert alert-success py-2 px-3 small mb-1">No common direct-identifier column names detected in <strong>{profile.source.name}</strong>.</div>
              )
            ) : (
              <div className="small text-body-secondary">Attach a dataset to run the automatic column-header PII check.</div>
            )}
            <textarea className="form-control form-control-sm" rows={2} value={strippedNotes} onChange={(e) => setStrippedNotes(e.target.value)} aria-label="De-identification notes" />
            <div className="mt-auto">
              <button type="button" className="btn btn-success btn-sm" onClick={exportIrbCert}><i className="bi bi-download me-1" />Export IRB Summary (.md)</button>
            </div>
          </div>
        </div>
      </div>

      <div className="col-12">
        <div className="card nd-card">
          <div className="card-header fw-semibold"><i className="bi bi-file-diff me-1 text-primary" />Project Snapshot Comparison (Offline Versioning)</div>
          <div className="card-body">
            <div className="d-flex flex-wrap align-items-center gap-2 mb-2">
              <label className="btn btn-outline-primary btn-sm mb-0">
                <i className="bi bi-upload me-1" />Compare with .nduvex.json snapshot
                <input type="file" hidden accept=".json,.nduvex,application/json" onChange={(e) => { compareSnapshot(e.target.files?.[0]); e.target.value = ""; }} />
              </label>
              <span className="small text-body-secondary">Compares your active project folder against a saved backup or collaborator&rsquo;s export.</span>
            </div>
            {diffErr && <div className="alert alert-danger py-2 small mb-0">{diffErr}</div>}
            {diff && (
              <div className="border rounded p-3 bg-body-tertiary small">
                <div className="fw-semibold mb-2">Diff vs <em>{diff.otherName}</em> ({diff.otherDate})</div>
                <div className="d-flex flex-wrap gap-3 mb-2">
                  <span>Assets delta: <strong>{diff.assetDelta >= 0 ? `+${diff.assetDelta}` : diff.assetDelta}</strong></span>
                  <span>Questionnaire items delta: <strong>{diff.qDelta >= 0 ? `+${diff.qDelta}` : diff.qDelta}</strong></span>
                </div>
                {diff.addedSections.length > 0 && <div className="text-success">Added outline sections: {diff.addedSections.join(", ")}</div>}
                {diff.removedSections.length > 0 && <div className="text-danger">Removed outline sections: {diff.removedSections.join(", ")}</div>}
                {diff.addedSections.length === 0 && diff.removedSections.length === 0 && <div className="text-body-secondary">Outline headings match identically.</div>}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
