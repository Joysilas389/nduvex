import { useMemo, useState } from "react";
import { ask, loadPrefs, PROXY } from "../../ai/client";
import { useProject } from "../../project/store";

type ItemStatus = "pending" | "revised" | "rebutted" | "duplicate";

type RebuttalItem = {
  id: string;
  reviewer: string;
  code: string;
  comment: string;
  section: string;
  status: ItemStatus;
  response: string;
  excerpt: string;
};

const STORE_KEY = "nduvex-rebuttal-v1";

function loadItems(): RebuttalItem[] {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) ?? "[]");
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

function saveItems(items: RebuttalItem[]) {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(items));
  } catch { /* quota */ }
}

const tokenSet = (s: string) =>
  new Set(
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .split(" ")
      .filter((w) => w.length >= 4),
  );

function overlapRatio(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let common = 0;
  for (const w of a) if (b.has(w)) common++;
  return common / Math.min(a.size, b.size);
}

/** Auto-split raw pasted reviewer feedback into individual numbered comments. */
function parseComments(raw: string, reviewer: string, startIdx: number): RebuttalItem[] {
  const blocks = raw
    .split(/\n{2,}|(?=\n\s*(?:\d+[.)]|[-•*]|\(?\d+\))\s+)/)
    .map((b) => b.replace(/^\s*(?:\d+[.)]|[-•*]|\(?\d+\))\s+/, "").trim())
    .filter((b) => b.length >= 8);
  const prefix = reviewer.toLowerCase().includes("editor")
    ? "E"
    : reviewer.match(/\d+/)
      ? `R${reviewer.match(/\d+/)![0]}`
      : "R";
  return blocks.map((comment, idx) => ({
    id: `rb_${Date.now()}_${Math.random().toString(36).slice(2, 7)}_${idx}`,
    reviewer,
    code: `${prefix}.${startIdx + idx + 1}`,
    comment,
    section: "",
    status: "pending",
    response: "",
    excerpt: "",
  }));
}

function downloadFile(content: string, filename: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}

export function RebuttalTool() {
  const { logAgent } = useProject();
  const [items, setItems] = useState<RebuttalItem[]>(loadItems);
  const [rawPaste, setRawPaste] = useState("");
  const [reviewerLabel, setReviewerLabel] = useState("Reviewer 1");
  const [manuscriptTitle, setManuscriptTitle] = useState("");
  const [busyId, setBusyId] = useState("");
  const [flash, setFlash] = useState("");

  const persist = (next: RebuttalItem[]) => {
    setItems(next);
    saveItems(next);
  };

  const note = (m: string) => {
    setFlash(m);
    setTimeout(() => setFlash(""), 2600);
  };

  // Dynamically detect near-duplicate comments across different reviewers
  const duplicates = useMemo(() => {
    const map = new Map<string, string[]>();
    const tokens = items.map((it) => ({ id: it.id, code: it.code, rev: it.reviewer, set: tokenSet(it.comment) }));
    for (let i = 0; i < tokens.length; i++) {
      for (let j = i + 1; j < tokens.length; j++) {
        if (tokens[i].rev === tokens[j].rev) continue;
        if (tokens[i].set.size >= 4 && tokens[j].set.size >= 4 && overlapRatio(tokens[i].set, tokens[j].set) >= 0.55) {
          map.set(tokens[i].id, [...(map.get(tokens[i].id) ?? []), tokens[j].code]);
          map.set(tokens[j].id, [...(map.get(tokens[j].id) ?? []), tokens[i].code]);
        }
      }
    }
    return map;
  }, [items]);

  const counts = useMemo(
    () => ({
      total: items.length,
      done: items.filter((i) => i.status === "revised" || i.status === "rebutted" || i.status === "duplicate").length,
      pending: items.filter((i) => i.status === "pending").length,
    }),
    [items],
  );

  const importPaste = () => {
    const existingCount = items.filter((i) => i.reviewer === reviewerLabel).length;
    const parsed = parseComments(rawPaste, reviewerLabel, existingCount);
    if (!parsed.length) {
      note("Paste one or more comments separated by blank lines or numbers.");
      return;
    }
    persist([...items, ...parsed]);
    setRawPaste("");
    note(`Added ${parsed.length} comment${parsed.length === 1 ? "" : "s"} from ${reviewerLabel}`);
    logAgent("research", "Imported reviewer comments", `Parsed ${parsed.length} items from ${reviewerLabel}`, "done", "research");
  };

  const updateItem = (id: string, patch: Partial<RebuttalItem>) => {
    persist(items.map((it) => (it.id === id ? { ...it, ...patch } : it)));
  };

  const draftWithAi = async (it: RebuttalItem) => {
    if (!PROXY) {
      note("AI proxy is not configured on this site.");
      return;
    }
    setBusyId(it.id);
    try {
      const reply = await ask({
        system:
          "You are an experienced journal author drafting a polite, scholarly, concise point-by-point response to a peer reviewer. " +
          "Never fabricate statistics, experiments, or citations. Reference the author's section/change notes faithfully; leave [verify] placeholders if a specific number or page is missing.",
        user: `Reviewer (${it.code}): ${it.comment}\nSection affected: ${it.section || "[not specified]"}\nRevised text / author notes: ${it.excerpt || it.response || "[none yet]"}`,
        prefs: loadPrefs(),
        signal: new AbortController().signal,
        onText: () => {},
      });
      updateItem(it.id, { response: reply.trim() });
      note(`Drafted response for ${it.code}`);
    } catch (e) {
      note(e instanceof Error ? e.message : "Could not draft response");
    } finally {
      setBusyId("");
    }
  };

  const buildMarkdown = () => {
    const lines: string[] = [
      "# Point-by-Point Response to Reviewers",
      "",
      manuscriptTitle ? `**Manuscript:** ${manuscriptTitle}` : "**Manuscript:** [Title]",
      `**Items addressed:** ${counts.done} / ${counts.total}`,
      "",
      "---",
      "",
      "## Summary Table",
      "",
      "| ID | Reviewer | Section | Status |",
      "|---|---|---|---|",
      ...items.map((i) => `| ${i.code} | ${i.reviewer} | ${i.section || "—"} | ${i.status} |`),
      "",
    ];
    const groups = [...new Set(items.map((i) => i.reviewer))];
    for (const grp of groups) {
      lines.push(`## ${grp}`, "");
      for (const it of items.filter((x) => x.reviewer === grp)) {
        lines.push(`### ${it.code} (${it.status}${it.section ? ` · ${it.section}` : ""})`, "");
        lines.push(`> **Reviewer comment:** ${it.comment}`, "");
        lines.push(`**Author response:** ${it.response.trim() || "[Add response]"}`, "");
        if (it.excerpt.trim()) lines.push(`**Revised manuscript text:** *${it.excerpt.trim()}*`, "");
        lines.push("---", "");
      }
    }
    return lines.join("\n");
  };

  const exportHtmlDoc = () => {
    const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const body = items
      .map(
        (it) =>
          `<div style="margin-bottom:18px;padding:12px;border:1px solid #cbd5e1;border-radius:8px;">` +
          `<div style="font-weight:700;margin-bottom:6px;">${esc(it.code)} · ${esc(it.reviewer)} <span style="font-weight:400;color:#475569;">(${esc(it.status)}${it.section ? ` · ${esc(it.section)}` : ""})</span></div>` +
          `<div style="background:#f1f5f9;padding:8px 10px;border-left:4px solid #64748b;margin-bottom:8px;"><strong>Comment:</strong> ${esc(it.comment)}</div>` +
          `<div style="background:#eff6ff;padding:8px 10px;border-left:4px solid #2563eb;margin-bottom:6px;"><strong>Response:</strong> ${esc(it.response || "[Add response]")}</div>` +
          (it.excerpt ? `<div style="background:#f0fdf4;padding:8px 10px;border-left:4px solid #16a34a;"><strong>Revised text:</strong> ${esc(it.excerpt)}</div>` : "") +
          `</div>`,
      )
      .join("\n");
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>Response to Reviewers</title></head><body style="font-family:Segoe UI,Arial,sans-serif;max-width:820px;margin:28px auto;line-height:1.5;color:#0f172a;"><h1>Response to Reviewers</h1><p><strong>Manuscript:</strong> ${esc(manuscriptTitle || "[Title]")} · <strong>Addressed:</strong> ${counts.done}/${counts.total}</p>${body}</body></html>`;
    downloadFile(html, "response-to-reviewers.html", "text/html");
    note("Exported color-coded Response to Reviewers HTML (ready for Word/PDF)");
  };

  return (
    <div className="d-flex flex-column gap-3">
      <div className="card shadow-sm">
        <div className="card-body">
          <div className="row g-2 mb-2">
            <div className="col-md-7">
              <label className="form-label small fw-semibold mb-1" htmlFor="rb-title">Manuscript title</label>
              <input id="rb-title" className="form-control form-control-sm" value={manuscriptTitle} onChange={(e) => setManuscriptTitle(e.target.value)} placeholder="e.g. Systematic review of predictors of IUFD in chronic and gestational diabetes" />
            </div>
            <div className="col-md-5">
              <label className="form-label small fw-semibold mb-1" htmlFor="rb-rev">Reviewer label</label>
              <select id="rb-rev" className="form-select form-select-sm" value={reviewerLabel} onChange={(e) => setReviewerLabel(e.target.value)}>
                <option>Editor</option>
                <option>Reviewer 1</option>
                <option>Reviewer 2</option>
                <option>Reviewer 3</option>
                <option>Reviewer 4</option>
              </select>
            </div>
          </div>
          <label className="form-label small fw-semibold mb-1" htmlFor="rb-paste">Paste reviewer comments (auto-splits numbered lists or blank-line paragraphs)</label>
          <textarea id="rb-paste" className="form-control form-control-sm mb-2" rows={4} value={rawPaste} onChange={(e) => setRawPaste(e.target.value)} placeholder={"1. Please clarify the inclusion criteria in Methods.\n\n2. Add a sensitivity analysis excluding high-risk-of-bias studies."} />
          <div className="d-flex flex-wrap align-items-center gap-2">
            <button type="button" className="btn btn-primary btn-sm" onClick={importPaste}><i className="bi bi-plus-circle me-1" />Parse &amp; add comments</button>
            <button type="button" className="btn btn-outline-secondary btn-sm" disabled={!items.length} onClick={() => { downloadFile(buildMarkdown(), "response-to-reviewers.md", "text/markdown"); note("Exported Markdown rebuttal letter"); }}><i className="bi bi-markdown me-1" />Export .md</button>
            <button type="button" className="btn btn-outline-secondary btn-sm" disabled={!items.length} onClick={exportHtmlDoc}><i className="bi bi-filetype-html me-1" />Export color-coded letter</button>
            {items.length > 0 && (
              <button type="button" className="btn btn-outline-danger btn-sm ms-auto" onClick={() => { if (confirm("Clear all reviewer comments?")) persist([]); }}><i className="bi bi-trash" /></button>
            )}
            {flash && <span className="small text-success"><i className="bi bi-check2 me-1" />{flash}</span>}
          </div>
        </div>
      </div>

      {items.length > 0 && (
        <div className="d-flex flex-wrap gap-2">
          <span className="badge text-bg-light border">Total: {counts.total}</span>
          <span className="badge text-bg-success-subtle text-success-emphasis">Addressed: {counts.done}</span>
          <span className={`badge ${counts.pending ? "text-bg-warning" : "text-bg-light border"}`}>Pending: {counts.pending}</span>
          <span className="badge text-bg-info-subtle text-info-emphasis">Cross-reviewer similar pairs: {Math.floor(duplicates.size / 2)}</span>
        </div>
      )}

      {items.map((it) => {
        const similar = duplicates.get(it.id) ?? [];
        return (
          <div key={it.id} className="card shadow-sm">
            <div className="card-body py-2 px-3 small">
              <div className="d-flex flex-wrap align-items-center gap-2 mb-2">
                <span className="badge text-bg-dark">{it.code}</span>
                <span className="fw-semibold">{it.reviewer}</span>
                {similar.length > 0 && (
                  <span className="badge text-bg-info" title="High lexical similarity with another reviewer's comment">
                    Similar to {similar.join(", ")}
                  </span>
                )}
                <select className="form-select form-select-sm w-auto py-0 ms-auto" aria-label="Status" value={it.status} onChange={(e) => updateItem(it.id, { status: e.target.value as ItemStatus })}>
                  <option value="pending">Pending</option>
                  <option value="revised">Revised</option>
                  <option value="rebutted">Polite rebuttal</option>
                  <option value="duplicate">See cross-reference</option>
                </select>
                <button type="button" className="btn btn-sm btn-link text-danger p-0" aria-label="Delete comment" onClick={() => persist(items.filter((x) => x.id !== it.id))}><i className="bi bi-x-lg" /></button>
              </div>
              <div className="p-2 rounded bg-body-tertiary border-start border-4 border-secondary mb-2">{it.comment}</div>
              <div className="row g-2">
                <div className="col-md-4">
                  <input className="form-control form-control-sm" placeholder="Section / line (e.g. Methods, p.4)" value={it.section} onChange={(e) => updateItem(it.id, { section: e.target.value })} />
                </div>
                <div className="col-md-8">
                  <input className="form-control form-control-sm" placeholder="Revised manuscript text excerpt (optional, highlighted in export)" value={it.excerpt} onChange={(e) => updateItem(it.id, { excerpt: e.target.value })} />
                </div>
                <div className="col-12">
                  <textarea className="form-control form-control-sm" rows={2} placeholder="Author response to reviewer..." value={it.response} onChange={(e) => updateItem(it.id, { response: e.target.value })} />
                </div>
              </div>
              {PROXY && (
                <div className="mt-2">
                  <button type="button" className="btn btn-outline-primary btn-sm py-0 px-2" disabled={busyId === it.id} onClick={() => draftWithAi(it)}>
                    {busyId === it.id ? <><span className="spinner-border spinner-border-sm me-1" aria-hidden="true" />Drafting…</> : <><i className="bi bi-stars me-1" />Draft scholarly response</>}
                  </button>
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
