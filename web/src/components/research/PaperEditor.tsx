import { useState } from "react";
import { KINDS, STATUSES, cleanDoi, formatRef, lookup, type Folder, type Kind, type Paper, type Status } from "./library";
import { sizeText } from "./files";

// The details of one paper, as in a reference manager: what it is, who wrote it, where it
// appeared, and what the researcher keeps about it (folders, tags, reading status, notes).

type Props = {
  paper: Paper;
  folders: Folder[];
  isNew?: boolean;
  onSave: (p: Paper) => void;
  onCancel: () => void;
  onAttach?: (f: File) => void;
  onDetach?: () => void;
  onRead?: () => void;
};
const authorsText = (p: Paper) => [...p.authors.map((a) => (a.given ? `${a.family}, ${a.given}` : a.family)), ...(p.group ? [p.group] : [])].join("\n");
function parseAuthors(s: string): Pick<Paper, "authors" | "group"> {
  const out: Paper["authors"] = [];
  let group: string | undefined;
  for (const line of s.split("\n").map((x) => x.trim()).filter(Boolean)) {
    if (line.includes(",")) { const [f, g] = line.split(/,\s*/); out.push({ family: f, given: g ?? "" }); }
    else if (line.split(/\s+/).length > 3 || /group|consortium|organi[sz]ation|ministry|service|committee|society|association/i.test(line)) group ??= line;
    else { const parts = line.split(/\s+/); out.push(parts.length < 2 ? { family: line, given: "" } : { family: parts.pop()!, given: parts.join(" ") }); }
  }
  return { authors: out, group };
}

export function PaperEditor({ paper, folders, isNew, onSave, onCancel, onAttach, onDetach, onRead }: Props) {
  const [p, setP] = useState<Paper>(paper);
  const [who, setWho] = useState(authorsText(paper));
  const [tags, setTags] = useState((paper.tags ?? []).join(", "));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const set = <K extends keyof Paper>(k: K, v: Paper[K]) => setP((x) => ({ ...x, [k]: v }));
  const id = (k: string) => `pe-${paper.id}-${k}`;
  const done = (): Paper => ({ ...p, ...parseAuthors(who), tags: tags.split(/[;,]/).map((t) => t.trim()).filter(Boolean), doi: cleanDoi(p.doi), kind: p.kind ?? (p.journal || !p.publisher ? "article" : "report"), unchecked: undefined });
  const fill = async () => {
    setBusy(true); setMsg("");
    try {
      const f = await lookup(p.doi || p.pmid);
      // Keep what the researcher keeps; take the bibliographic details from the index.
      setP((x) => ({ ...x, ...f, id: x.id, key: x.key, tags: x.tags, folders: x.folders, status: x.status, starred: x.starred, notes: x.notes, file: x.file, kind: x.kind ?? "article", unchecked: undefined, source: x.source }));
      setWho(authorsText(f));
      setMsg("Details filled from the index. Check them, then save.");
    } catch (e) { setMsg(e instanceof Error && e.name !== "TypeError" ? e.message : "Could not reach the index."); } finally { setBusy(false); }
  };
  const field = (k: "title" | "journal" | "journalAbbr" | "volume" | "issue" | "pages" | "year" | "doi" | "pmid" | "url" | "publisher", label: string, cls: string, extra?: React.InputHTMLAttributes<HTMLInputElement>) => (
    <div className={cls}>
      <label className="form-label small mb-1" htmlFor={id(k)}>{label}</label>
      <input id={id(k)} className="form-control form-control-sm" value={(p[k] as string) ?? ""} onChange={(e) => set(k, e.target.value)} {...extra} />
    </div>
  );
  const kind = p.kind ?? (p.journal || !p.publisher ? "article" : "report");
  const preview = { ...done(), title: p.title || "[Title]" };

  return (
    <form className="paper-edit" onSubmit={(e) => { e.preventDefault(); if (p.title.trim()) onSave(done()); }}>
      {p.unchecked && <div className="alert alert-info small py-2"><i className="bi bi-info-circle me-1" />These details were read from the file and may be incomplete. Add the DOI and press Fill from DOI, or correct them by hand.</div>}
      <div className="row g-2">
        <div className="col-12 col-md-4">
          <label className="form-label small mb-1" htmlFor={id("kind")}>Type</label>
          <select id={id("kind")} className="form-select form-select-sm" value={kind} onChange={(e) => set("kind", e.target.value as Kind)}>
            {KINDS.map((k) => <option key={k.key} value={k.key}>{k.name}</option>)}
          </select>
        </div>
        <div className="col-12 col-md-8">
          <label className="form-label small mb-1" htmlFor={id("doi")}>DOI or PubMed ID</label>
          <div className="input-group input-group-sm">
            <input id={id("doi")} className="form-control" value={p.doi || p.pmid} placeholder="10.xxxx/… or 31234567" onChange={(e) => { const v = e.target.value.trim(); if (/^\d+$/.test(v)) setP((x) => ({ ...x, pmid: v, doi: "" })); else setP((x) => ({ ...x, doi: v, pmid: x.pmid && v ? x.pmid : "" })); }} />
            <button type="button" className="btn btn-outline-primary" disabled={busy || !(p.doi || p.pmid)} onClick={fill}>{busy ? <span className="spinner-border spinner-border-sm" aria-hidden="true" /> : <i className="bi bi-magic me-1" />}Fill from DOI</button>
          </div>
        </div>
        {field("title", "Title", "col-12", { required: true })}
        <div className="col-12 col-md-6">
          <label className="form-label small mb-1" htmlFor={id("who")}>Authors, one per line (Family, Given) or an organisation</label>
          <textarea id={id("who")} className="form-control form-control-sm" rows={3} value={who} onChange={(e) => setWho(e.target.value)} placeholder={"Mensah, Kofi\nOsei, Ama A\nWorld Health Organization"} />
        </div>
        <div className="col-12 col-md-6 row g-2 m-0 p-0">
          {field("year", "Year", "col-4", { inputMode: "numeric", maxLength: 4 })}
          {kind === "article" || kind === "chapter"
            ? field("journal", kind === "chapter" ? "Book title" : "Journal", "col-8")
            : field("publisher", kind === "thesis" ? "University" : kind === "web" ? "Website or organisation" : "Publisher or organisation", "col-8")}
          {kind === "article" && <>{field("volume", "Volume", "col-4")}{field("issue", "Issue", "col-4")}{field("pages", "Pages", "col-4")}</>}
          {kind === "chapter" && <>{field("publisher", "Publisher", "col-8")}{field("pages", "Pages", "col-4")}</>}
          {kind === "article" && field("journalAbbr", "Journal abbreviation (NLM)", "col-12")}
        </div>
        {field("url", "Web address", "col-12 col-md-6", { type: "url", placeholder: "https://…" })}
        <div className="col-12 col-md-6">
          <label className="form-label small mb-1" htmlFor={id("tags")}>Tags, separated by commas</label>
          <input id={id("tags")} className="form-control form-control-sm" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="screening, cohort, Ghana" />
        </div>
        <div className="col-12 col-md-6">
          <span className="form-label small mb-1 d-block">Reading status</span>
          <div className="btn-group btn-group-sm" role="radiogroup" aria-label="Reading status">
            {STATUSES.map((s) => (
              <button key={s.key} type="button" role="radio" aria-checked={(p.status ?? "unread") === s.key} className={`btn ${(p.status ?? "unread") === s.key ? "btn-primary" : "btn-outline-secondary"}`} onClick={() => set("status", s.key as Status)}>
                <i className={`bi ${s.icon} me-1`} />{s.name}
              </button>
            ))}
          </div>
        </div>
        <div className="col-12 col-md-6">
          <span className="form-label small mb-1 d-block">Folders</span>
          {folders.length === 0 ? <span className="small text-body-secondary">No folders yet. Make one in the list on the left.</span> : (
            <div className="d-flex flex-wrap gap-1">
              {folders.map((f) => {
                const on = (p.folders ?? []).includes(f.id);
                return <button key={f.id} type="button" aria-pressed={on} className={`btn btn-sm ${on ? "btn-primary" : "btn-outline-secondary"}`} onClick={() => set("folders", on ? (p.folders ?? []).filter((x) => x !== f.id) : [...(p.folders ?? []), f.id])}><i className={`bi ${on ? "bi-folder-check" : "bi-folder"} me-1`} />{f.name}</button>;
              })}
            </div>
          )}
        </div>
        <div className="col-12">
          <label className="form-label small mb-1" htmlFor={id("abstract")}>Abstract</label>
          <textarea id={id("abstract")} className="form-control form-control-sm" rows={3} value={p.abstract} onChange={(e) => set("abstract", e.target.value)} />
        </div>
        <div className="col-12">
          <label className="form-label small mb-1" htmlFor={id("notes")}>My notes</label>
          <textarea id={id("notes")} className="form-control form-control-sm" rows={4} value={p.notes ?? ""} onChange={(e) => set("notes", e.target.value)} placeholder="Design, setting, sample, main finding, limits, and how it bears on your study. These notes go with the paper when you write from your library." />
        </div>
        {!isNew && (
          <div className="col-12 d-flex flex-wrap gap-2 align-items-center small">
            <i className="bi bi-paperclip" />
            {p.file ? <>
              <span>{p.file.name} · {sizeText(p.file.size)}{p.file.pages ? ` · ${p.file.pages} pages` : ""}</span>
              {onRead && <button type="button" className="btn btn-outline-primary btn-sm" onClick={onRead}><i className="bi bi-book me-1" />Read</button>}
              {onDetach && <button type="button" className="btn btn-outline-danger btn-sm" onClick={() => { if (confirm("Remove the file from this paper? The paper and its notes stay.")) { onDetach(); setP((x) => ({ ...x, file: undefined })); } }}>Remove file</button>}
            </> : onAttach && (
              <label className="btn btn-outline-secondary btn-sm mb-0"><i className="bi bi-paperclip me-1" />Attach the PDF or file
                <input type="file" hidden accept=".pdf,application/pdf,.doc,.docx,.png,.jpg,.jpeg,.txt" onChange={(e) => { const f = e.target.files?.[0]; if (f) onAttach(f); e.target.value = ""; }} />
              </label>
            )}
          </div>
        )}
      </div>
      <div className="small text-body-secondary mt-2"><span className="fw-semibold">Reference:</span> {formatRef(preview, "vancouver")}</div>
      {msg && <div className="small mt-2" role="status">{msg}</div>}
      <div className="d-flex gap-2 mt-2">
        <button type="submit" className="btn btn-primary btn-sm" disabled={!p.title.trim()}><i className="bi bi-check2 me-1" />{isNew ? "Add to library" : "Save"}</button>
        <button type="button" className="btn btn-outline-secondary btn-sm" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
