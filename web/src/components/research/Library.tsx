import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AiAssist } from "../../ai/AiAssist";
import { PROXY, ask, loadPrefs } from "../../ai/client";
import { useProject } from "../../project/store";
import {
  SOURCES, STATUSES, STYLES, addPapers, backup, editPaper, findDuplicates, forAi, formatRef, fromBibtex, fromRis, keysIn, loadFolders, loadLibrary, lookup, mergePapers, newId, restore,
  saveFolders, saveLibrary, search, toBibtex, toCslJson, toCsvMatrix, toRis, type Folder, type Paper, type SearchMeta, type Source, type Style,
} from "./library";
import { MAX_FILE, allText, deleteFile, isPdf, persist, putFile, readPdf, sizeText, usage } from "./files";
import { PaperEditor } from "./PaperEditor";
import { PdfViewer } from "./PdfViewer";
import { validateLibraryDois, type DoiCheckResult } from "./doiValidator";

// The library, a reference manager in the browser: find papers or add your own files, keep them in
// folders with tags, notes and a reading status, read PDFs and quote from them, cite them while
// writing, and draft from them with AI citing only these papers. Searches go to the index; the
// papers, notes and files stay on this device.

const STYLE_KEY = "nduvex-cite-style";
const TASKS = [
  { key: "synth", name: "Narrative synthesis", ask: "Write a narrative synthesis of these papers: what they agree on, where they differ and why (design, setting, population, method), and how strong the evidence is. Group by theme, not paper by paper." },
  { key: "table", name: "Evidence table", ask: "Make an evidence table, one row per paper, as plain text with | between columns: citation, country or setting, design, population and sample size, main finding, main limitation. Use [not stated] where the abstract does not say." },
  { key: "intro", name: "Background for an introduction", ask: "Write two or three short paragraphs of background for an introduction: what is known, then the gap these papers leave that a new study could fill." },
  { key: "gaps", name: "Gaps and study ideas", ask: "List the gaps these papers leave, then suggest three to five research questions a researcher in a low-resource setting could answer, each with a suitable study design (for example cross-sectional, cohort, diagnostic accuracy, trial, qualitative, systematic or scoping review) and why that design fits." },
] as const;
type TaskKey = (typeof TASKS)[number]["key"];
type View = "all" | "recent" | "starred" | "unread" | "reading" | "read" | "files" | "nofile" | "check" | `f:${string}` | `t:${string}`;
type Sort = "added" | "year" | "author" | "title" | "cited";

function download(text: string, name: string, type: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
const who = (p: Paper) => (p.authors.length ? `${p.authors[0].family}${p.authors.length > 2 ? " et al." : p.authors.length === 2 ? ` and ${p.authors[1].family}` : ""}` : p.group ?? "");
const blank = (): Paper => ({ id: newId("m"), key: "", title: "", authors: [], year: "", journal: "", journalAbbr: "", volume: "", issue: "", pages: "", doi: "", pmid: "", url: "", abstract: "", source: "Manual", kind: "article" });

/** Distill an active project's framing fields into a concise, editable academic search query. */
function queryFromProject(p: { name: string; meta: { outcome?: string; population?: string; exposure?: string; keywords?: string; title?: string; researchQuestion?: string } } | null): string {
  if (!p) return "";
  if (p.meta.keywords?.trim()) return p.meta.keywords.trim();
  // Prioritize the explicit project title/name first so domain & method terms (e.g. "machine learning", "prediction", "sickle cell") are never crowded out by generic PICO framing.
  const raw = [p.meta.title, p.name, p.meta.outcome, p.meta.exposure, p.meta.population]
    .filter((x) => x && x.trim())
    .join(" ")
    || p.meta.researchQuestion?.trim()
    || "";
  const seen = new Set<string>();
  const skip = new Set([
    "the", "and", "for", "with", "from", "that", "this", "among", "within", "across", "after", "before", "into", "over", "under", "between",
    "related", "associated", "evaluating", "evaluated", "assessment", "comparative", "evidence", "prevalence", "factors", "systematic", "review",
    "meta", "analysis", "study", "model", "models", "pre-existing", "patients", "women", "cohort", "demographic", "laboratory", "predictors",
    "primary", "target", "participants", "general", "research", "topic",
  ]);
  const words = raw
    .replace(/[():,.;?!—–-]+/g, " ")
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => {
      const lw = w.toLowerCase();
      if (lw.length < 3 || skip.has(lw) || seen.has(lw)) return false;
      seen.add(lw);
      return true;
    })
    .slice(0, 7);
  return words.join(" ");
}

export function Library() {
  const { active, publishAsset, sendAssetToPaper, logAgent } = useProject();
  const projectQuery = useMemo(() => queryFromProject(active), [active]);
  const [list, setList] = useState<Paper[]>(loadLibrary);
  const [folders, setFolders] = useState<Folder[]>(loadFolders);
  const [style, setStyle] = useState<Style>(() => (STYLES.some((s) => s.key === localStorage.getItem(STYLE_KEY)) ? (localStorage.getItem(STYLE_KEY) as Style) : "vancouver"));
  const [source, setSource] = useState<Source>("all");
  const [q, setQ] = useState(() => {
    try { return sessionStorage.getItem("nduvex-pending-search") ?? ""; } catch { return ""; }
  });
  const qTouched = useRef(false);
  const prevProjId = useRef(active?.id);
  useEffect(() => {
    if (prevProjId.current !== active?.id) {
      prevProjId.current = active?.id;
      qTouched.current = false;
      if (projectQuery) setQ(projectQuery);
    } else if (!qTouched.current && !q.trim() && projectQuery) {
      setQ(projectQuery);
    }
  }, [active?.id, projectQuery, q]);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [oaOnly, setOaOnly] = useState(false);
  const [reviews, setReviews] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [hits, setHits] = useState<SearchMeta | null>(null);
  const [id, setId] = useState("");
  const [filter, setFilter] = useState("");
  const [inside, setInside] = useState(true);
  const [text, setText] = useState<Map<string, string> | null>(null);
  const [view, setView] = useState<View>(() => {
    try {
      const saved = localStorage.getItem("nduvex-lib-view-v1") as View | null;
      return saved || "all";
    } catch { return "all"; }
  });
  useEffect(() => {
    try { localStorage.setItem("nduvex-lib-view-v1", view); } catch { /* ignore */ }
  }, [view]);
  const [sort, setSort] = useState<Sort>("added");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState<Paper | null>(null);
  const [reading, setReading] = useState<Paper | null>(null);
  const [task, setTask] = useState<TaskKey>("synth");
  const [flash, setFlash] = useState("");
  const [work, setWork] = useState("");
  const [space, setSpace] = useState<{ used: number; quota: number } | null>(null);
  const [newFolder, setNewFolder] = useState<string | null>(null);
  const [showDupes, setShowDupes] = useState(false);
  const [undoTrash, setUndoTrash] = useState<Paper[] | null>(null);
  const undoTimer = useRef<number | null>(null);
  const stop = useRef<AbortController | null>(null);
  const latest = useRef(list);
  latest.current = list;
  useEffect(() => () => { stop.current?.abort(); if (undoTimer.current) window.clearTimeout(undoTimer.current); }, []);
  useEffect(() => { if (!saveLibrary(list)) setErr("This browser's storage is full, so the latest change was not saved. Export a backup, then remove papers you no longer need."); }, [list]);
  useEffect(() => { saveFolders(folders); }, [folders]);
  useEffect(() => { try { localStorage.setItem(STYLE_KEY, style); } catch { /* blocked */ } }, [style]);
  useEffect(() => { usage().then(setSpace); }, [list]);
  const note = (m: string) => { setFlash(m); setTimeout(() => setFlash(""), 2600); };
  const update = useCallback((pid: string, patch: Partial<Paper>) => setList((l) => l.map((p) => (p.id === pid ? { ...p, ...patch } : p))), []);

  // Text inside the stored files, read once when a filter is typed.
  useEffect(() => { if (inside && filter.trim().length > 2 && !text) allText().then(setText).catch(() => setText(new Map())); }, [inside, filter, text]);

  const kept = useMemo(() => new Set(list.flatMap((p) => [p.doi, p.pmid, p.title.toLowerCase()].filter(Boolean))), [list]);
  const isKept = (p: Paper) => (p.doi && kept.has(p.doi)) || (p.pmid && kept.has(p.pmid)) || kept.has(p.title.toLowerCase());
  const tags = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of list) for (const t of p.tags ?? []) m.set(t, (m.get(t) ?? 0) + 1);
    return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [list]);
  const dupes = useMemo(() => findDuplicates(list), [list]);
  const [doiBusy, setDoiBusy] = useState(false);
  const [doiProgress, setDoiProgress] = useState("");
  const [doiResults, setDoiResults] = useState<DoiCheckResult[] | null>(null);
  const [showDoiCheck, setShowDoiCheck] = useState(false);
  const weekAgo = useMemo(() => Date.now() - 7 * 86_400_000, []);
  const inView = (p: Paper, v: View) => v === "all" ? true
    : v === "recent" ? (!!p.addedAt && Date.parse(p.addedAt) >= weekAgo)
    : v === "starred" ? !!p.starred
    : v === "files" ? !!p.file
    : v === "nofile" ? !p.file
    : v === "check" ? !!p.unchecked
    : v === "unread" || v === "reading" || v === "read" ? (p.status ?? "unread") === v
    : v.startsWith("f:") ? (p.folders ?? []).includes(v.slice(2))
    : (p.tags ?? []).includes(v.slice(2));
  const f = filter.trim().toLowerCase();
  const shown = useMemo(() => {
    const out = list.filter((p) => inView(p, view) && (!f || `${p.key} ${p.title} ${p.authors.map((a) => a.family).join(" ")} ${p.group ?? ""} ${p.journal} ${p.year} ${(p.tags ?? []).join(" ")} ${p.notes ?? ""} ${p.abstract}`.toLowerCase().includes(f) || (inside && !!text?.get(p.id)?.includes(f))));
    const first = (p: Paper) => (p.authors[0]?.family ?? p.group ?? p.title).toLowerCase();
    if (sort === "year") out.sort((a, b) => (b.year || "0").localeCompare(a.year || "0"));
    else if (sort === "author") out.sort((a, b) => first(a).localeCompare(first(b)));
    else if (sort === "title") out.sort((a, b) => a.title.localeCompare(b.title));
    else if (sort === "cited") out.sort((a, b) => (b.citedBy ?? -1) - (a.citedBy ?? -1));
    return out;
  }, [list, view, f, inside, text, sort]); // eslint-disable-line react-hooks/exhaustive-deps
  const chosen = list.filter((p) => picked.has(p.id));
  const count = (v: View) => list.filter((p) => inView(p, v)).length;

  const run = async () => {
    if (!q.trim()) return;
    stop.current?.abort();
    const ac = (stop.current = new AbortController());
    setBusy(true); setErr("");
    try { setHits(await search(source, q, { from, to, oaOnly, reviews }, ac.signal)); }
    catch (e) { if (!ac.signal.aborted) setErr(e instanceof Error && e.name !== "TypeError" ? e.message : "Could not reach the index. Check your connection and try again."); }
    finally { if (stop.current === ac) setBusy(false); }
  };
  /** Add papers to the library, into the selected folder (tagging existing papers too), and say how many were saved. */
  const keep = (ps: Paper[], quiet = false) => {
    const into = view.startsWith("f:") ? view.slice(2) : "";
    const tagged = into ? ps.map((p) => ({ ...p, folders: [...new Set([...(p.folders ?? []), into])] })) : ps;
    const r = addPapers(latest.current, tagged);
    let nextList = r.list;
    let folderTagged = 0;
    if (into && r.ids.length) {
      const idSet = new Set(r.ids);
      nextList = nextList.map((p) => {
        if (!idSet.has(p.id) || p.folders?.includes(into)) return p;
        folderTagged++;
        return { ...p, folders: [...(p.folders ?? []), into] };
      });
    }
    latest.current = nextList;
    setList(nextList);
    const folderName = into ? folders.find((f) => f.id === into)?.name : "";
    const dest = folderName ? ` into "${folderName}"` : "";
    if (!quiet) {
      if (r.added) note(`${r.added} paper${r.added > 1 ? "s" : ""} saved${dest}`);
      else if (folderTagged) note(`${folderTagged} existing paper${folderTagged > 1 ? "s" : ""} added${dest}`);
      else note(`Already in ${folderName ? `"${folderName}"` : "your library"}`);
    }
    return { ...r, list: nextList };
  };
  const [aiPickBusy, setAiPickBusy] = useState(false);
  const [aiPicks, setAiPicks] = useState<Map<string, string> | null>(null);
  const aiSelectBestFit = async () => {
    if (!hits?.papers.length || aiPickBusy) return;
    setAiPickBusy(true);
    setAiPicks(null);
    try {
      const topic = active?.meta.title || active?.name || q.trim();
      const rq = active?.meta.researchQuestion || "";
      const candidates = hits.papers.slice(0, 32);
      const picked = new Map<string, string>();

      if (PROXY) {
        const listText = candidates
          .map((p, i) => `[${i}] "${p.title}" (${p.year}, ${p.journal || p.source}) | ${(p.abstract ?? "No abstract").slice(0, 220)}`)
          .join("\n");
        const reply = await ask({
          system:
            "You are a research librarian screening candidate papers for a specific study. Read each title and abstract, select ONLY the papers (up to 12) that directly fit the study's population, outcome, or methodology, and give a crisp 1-sentence reason for selecting EACH paper.\n" +
            "Reply with one line per selected paper: `INDEX: concise reason why this paper fits`.",
          user: `Study topic: ${topic}${rq ? `\nResearch question: ${rq}` : ""}\n\nCandidate papers:\n${listText}`,
          prefs: loadPrefs(),
          signal: new AbortController().signal,
          onText: () => {},
        });
        for (const line of reply.split(/\r?\n/)) {
          const m = /^\[?(\d+)\]?\s*[-–:]\s*(.+)$/.exec(line.trim());
          if (m && candidates[Number(m[1])]) {
            picked.set(candidates[Number(m[1])].id, m[2].trim());
          }
        }
      }

      // Deterministic fallback if offline or AI returned empty
      if (picked.size === 0) {
        const kws = [...new Set(`${topic} ${q}`.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w.length >= 4))];
        const scored = candidates
          .map((p) => {
            const hay = `${p.title} ${p.abstract ?? ""}`.toLowerCase();
            const matched = kws.filter((k) => hay.includes(k));
            return { p, matched };
          })
          .filter((x) => x.matched.length >= Math.min(2, Math.max(1, kws.length)))
          .sort((a, b) => b.matched.length - a.matched.length)
          .slice(0, 10);
        for (const { p, matched } of scored) {
          picked.set(p.id, `Matches core study terms (${matched.slice(0, 4).join(", ")}) in title/abstract.`);
        }
      }

      const selectedPapers = candidates
        .filter((p) => picked.has(p.id))
        .map((p) => ({
          ...p,
          status: "unread" as const,
          notes: [p.notes?.trim(), `AI selection reason: ${picked.get(p.id)}`].filter(Boolean).join("\n"),
        }));

      setAiPicks(picked);
      if (selectedPapers.length > 0) {
        const r = keep(selectedPapers, true);
        note(`AI selected & saved ${r.added} best-fit paper${r.added === 1 ? "" : "s"} with reasons`);
      } else {
        note("No candidate papers strongly matched this study topic — try refining the search words");
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "AI paper selection failed");
    } finally {
      setAiPickBusy(false);
    }
  };
  const byId = async () => {
    setBusy(true); setErr("");
    try { keep([await lookup(id)]); setId(""); } catch (e) { setErr(e instanceof Error && e.name !== "TypeError" ? e.message : "Could not reach the index."); } finally { setBusy(false); }
  };
  const importFile = (file: File | undefined) => {
    if (!file) return;
    if (file.size > 30_000_000) { setErr("That file is over 30 MB."); return; }
    file.text().then((t) => {
      const back = restore(t);
      if (back) {
        const known = new Set(folders.map((x) => x.id));
        setFolders((fs) => [...fs, ...back.folders.filter((x) => !known.has(x.id))]);
        const r = keep(back.papers, true);
        note(`Backup opened: ${r.added} paper${r.added === 1 ? "" : "s"} added, ${back.papers.length - r.added} already here`);
        return;
      }
      const ps = /@\w+\s*\{/.test(t) ? fromBibtex(t) : fromRis(t);
      if (!ps.length) setErr("No references found. Use a RIS or BibTeX file from Mendeley, Zotero, EndNote or Google Scholar, or an NDUVEX library backup.");
      else keep(ps);
    });
  };

  /** Read each file: a PDF's DOI fills the details from the index; otherwise the file's own title is used. */
  const addFiles = async (files: File[]) => {
    setErr("");
    let n = 0;
    const errs: string[] = [];
    if (files.length) persist();
    for (const file of files) {
      n++;
      setWork(`Reading ${n} of ${files.length}: ${file.name}`);
      if (file.size > MAX_FILE) { errs.push(`${file.name} is over ${sizeText(MAX_FILE)}.`); continue; }
      try {
        const pdf = isPdf(file);
        const facts = pdf ? await readPdf(await file.arrayBuffer()).catch(() => null) : null;
        let p: Paper | null = null;
        if (facts?.doi) { setWork(`Looking up ${facts.doi}`); p = await lookup(facts.doi).catch(() => null); }
        if (!p) {
          const title = facts?.title || file.name.replace(/\.[a-z0-9]+$/i, "").replace(/[_-]+/g, " ");
          const authors = (facts?.authors ?? "").split(/;|,\s*(?=[A-Z][a-z]+\s)|\band\b/).map((x) => x.trim()).filter((x) => x && x.length < 60).map((x) => { const parts = x.split(/\s+/); return { family: parts.pop()!, given: parts.join(" ") }; });
          p = { ...blank(), title, authors, year: facts?.year ?? "", doi: facts?.doi ?? "", source: "PDF", unchecked: true };
        }
        p = { ...p, id: newId("f"), status: "unread" };
        const r = keep([p], true);
        const pid = r.ids[0];
        await putFile({ id: pid, blob: file, name: file.name, type: file.type || (pdf ? "application/pdf" : ""), size: file.size, text: facts?.text, pages: facts?.pages, at: new Date().toISOString() });
        update(pid, { file: { name: file.name, size: file.size, type: file.type, pages: facts?.pages } });
      } catch (e) { errs.push(`${file.name}: ${e instanceof Error ? e.message : "could not be stored"}`); }
    }
    setWork("");
    setText(null);
    if (errs.length) setErr(errs.join(" "));
    note(`${files.length - errs.length} file${files.length - errs.length === 1 ? "" : "s"} added. Check the details of any marked "check details".`);
  };
  const attach = async (pid: string, file: File) => {
    if (file.size > MAX_FILE) { setErr(`That file is over ${sizeText(MAX_FILE)}.`); return; }
    setWork(`Reading ${file.name}`);
    try {
      persist();
      const facts = isPdf(file) ? await readPdf(await file.arrayBuffer()).catch(() => null) : null;
      await putFile({ id: pid, blob: file, name: file.name, type: file.type, size: file.size, text: facts?.text, pages: facts?.pages, at: new Date().toISOString() });
      update(pid, { file: { name: file.name, size: file.size, type: file.type, pages: facts?.pages } });
      setText(null);
      note("File attached");
    } catch (e) { setErr(e instanceof Error ? e.message : "The file could not be stored."); } finally { setWork(""); }
  };
  const remove = (ids: Set<string>, label?: string) => {
    const removed = list.filter((p) => ids.has(p.id));
    if (!removed.length) return;
    setList((l) => l.filter((p) => !ids.has(p.id)));
    setPicked((cur) => { const n = new Set(cur); ids.forEach((x) => n.delete(x)); return n; });
    if (open && ids.has(open)) setOpen(null);
    if (undoTimer.current) window.clearTimeout(undoTimer.current);
    setUndoTrash(removed);
    // Delay IndexedDB file deletion until undo window expires so Undo restores PDFs cleanly.
    undoTimer.current = window.setTimeout(() => {
      for (const p of removed) if (p.file) deleteFile(p.id).catch(() => undefined);
      setUndoTrash(null);
      undoTimer.current = null;
    }, 6000);
    note(label ?? `Deleted ${removed.length} paper${removed.length === 1 ? "" : "s"}`);
  };
  const undoDelete = () => {
    if (!undoTrash) return;
    if (undoTimer.current) { window.clearTimeout(undoTimer.current); undoTimer.current = null; }
    setList((l) => [...undoTrash, ...l]);
    setUndoTrash(null);
    note("Restored deleted papers");
  };
  const mergePair = (a: Paper, b: Paper) => {
    const merged = mergePapers(a, b);
    setList((l) => l.map((p) => (p.id === a.id ? merged : p)).filter((p) => p.id !== b.id));
    note("Merged duplicate records");
  };
  const toggle = (pid: string) => setPicked((s) => { const n = new Set(s); if (n.has(pid)) n.delete(pid); else n.add(pid); return n; });
  const copy = async (t: string, m: string) => { try { await navigator.clipboard.writeText(t); note(m); } catch { note("Copy was blocked by the browser"); } };
  const exportAs = (kind: string) => {
    const set = chosen.length ? chosen : shown;
    if (kind === "ris") download(toRis(set), "nduvex-library.ris", "application/x-research-info-systems");
    else if (kind === "bib") download(toBibtex(set), "nduvex-library.bib", "application/x-bibtex");
    else if (kind === "csl") download(toCslJson(set), "nduvex-library.csl.json", "application/json");
    else if (kind === "csv") download(toCsvMatrix(set, folders), "nduvex-literature-matrix.csv", "text/csv;charset=utf-8");
    else if (kind === "backup") download(backup(list, folders), `nduvex-library-backup-${new Date().toISOString().slice(0, 10)}.json`, "application/json");
    else if (kind === "copy") copy(set.map((p, i) => (STYLES.find((s) => s.key === style)!.numbered ? `${i + 1}. ` : "") + formatRef(p, style)).join("\n"), "Reference list copied");
  };
  const addFolder = (name: string) => {
    const n = name.trim().slice(0, 80);
    if (!n) return;
    const fo = { id: newId("d"), name: n };
    setFolders((fs) => [...fs, fo]);
    setView(`f:${fo.id}`);
    setNewFolder(null);
  };
  const viewName = (v: View) => v === "all" ? "All papers" : v === "recent" ? "Recently added" : v === "starred" ? "Starred" : v === "files" ? "With PDFs" : v === "nofile" ? "Missing PDF" : v === "check" ? "Check details"
    : v === "unread" ? "To read" : v === "reading" ? "Reading" : v === "read" ? "Read" : v.startsWith("f:") ? folders.find((x) => x.id === v.slice(2))?.name ?? "Folder" : `#${v.slice(2)}`;

  const t = TASKS.find((x) => x.key === task)!;
  const sentKeys = new Set(chosen.map((p) => p.key));
  const VIEWS: { v: View; icon: string }[] = [
    { v: "all", icon: "bi-collection" }, { v: "recent", icon: "bi-clock-history" }, { v: "starred", icon: "bi-star" },
    { v: "unread", icon: "bi-circle" }, { v: "reading", icon: "bi-circle-half" }, { v: "read", icon: "bi-check-circle" },
    { v: "files", icon: "bi-file-earmark-pdf" }, { v: "nofile", icon: "bi-file-earmark-x" },
    ...(count("check") ? [{ v: "check" as View, icon: "bi-exclamation-circle" }] : []),
  ];

  return (
    <div>
      <div className="card shadow-sm mb-3">
        <div className="card-body">
          <h2 className="h6 fw-bold mb-2"><i className="bi bi-search me-1" />Find papers</h2>
          <form className="row g-2 align-items-end" onSubmit={(e) => { e.preventDefault(); run(); }}>
            <div className="col-12 col-md-6">
              <div className="d-flex align-items-center justify-content-between mb-1">
                <label className="form-label small mb-0" htmlFor="lib-q">Search words</label>
                {projectQuery && (
                  <button
                    type="button"
                    className="btn btn-link btn-sm p-0 text-decoration-none"
                    style={{ fontSize: ".78rem" }}
                    onClick={() => { qTouched.current = false; setQ(projectQuery); }}
                  >
                    <i className="bi bi-magic me-1" />Fill from project
                  </button>
                )}
              </div>
              <input id="lib-q" className="form-control" value={q} onChange={(e) => { qTouched.current = true; setQ(e.target.value); }} placeholder="e.g. newborn screening point-of-care test accuracy Africa" />
            </div>
            <div className="col-7 col-md-3">
              <label className="form-label small mb-1" htmlFor="lib-src">Index</label>
              <select id="lib-src" className="form-select" value={source} onChange={(e) => setSource(e.target.value as Source)} title={SOURCES.find((s) => s.key === source)?.note}>
                {SOURCES.map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}
              </select>
            </div>
            <div className="col-5 col-md-3 d-grid">
              <button className="btn btn-primary" type="submit" disabled={busy || !q.trim()}>{busy ? <span className="spinner-border spinner-border-sm me-1" aria-hidden="true" /> : <i className="bi bi-search me-1" />}Search</button>
            </div>
            <div className="col-6 col-md-2">
              <label className="form-label small mb-1" htmlFor="lib-from">From year</label>
              <input id="lib-from" className="form-control form-control-sm" inputMode="numeric" maxLength={4} value={from} onChange={(e) => setFrom(e.target.value.replace(/\D/g, ""))} />
            </div>
            <div className="col-6 col-md-2">
              <label className="form-label small mb-1" htmlFor="lib-to">To year</label>
              <input id="lib-to" className="form-control form-control-sm" inputMode="numeric" maxLength={4} value={to} onChange={(e) => setTo(e.target.value.replace(/\D/g, ""))} />
            </div>
            <div className="col-12 col-md-8 d-flex flex-wrap gap-3 small">
              <div className="form-check mb-0"><input id="lib-oa" className="form-check-input" type="checkbox" checked={oaOnly} onChange={(e) => setOaOnly(e.target.checked)} /><label className="form-check-label" htmlFor="lib-oa">Free full text only</label></div>
              <div className="form-check mb-0"><input id="lib-rev" className="form-check-input" type="checkbox" checked={reviews} onChange={(e) => setReviews(e.target.checked)} /><label className="form-check-label" htmlFor="lib-rev">Reviews only</label></div>
            </div>
          </form>
          <p className="small text-body-secondary mt-2 mb-0">{SOURCES.find((s) => s.key === source)?.note} Only your search words are sent to the index.</p>

          <AnimatePresence>
            {hits && (
              <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="mt-3">
                <div className="d-flex flex-wrap align-items-center gap-2 mb-2 small">
                  <span className="text-body-secondary">
                    {hits.total.toLocaleString("en-GB")} found · showing {hits.papers.length}
                    {!!hits.dupesRemoved && <span className="ms-1 text-success">({hits.dupesRemoved} duplicate{hits.dupesRemoved === 1 ? "" : "s"} auto-removed)</span>}
                  </span>
                  {hits.papers.length > 0 && (
                    <>
                      {folders.length > 0 && (
                        <select
                          aria-label="Save search results to folder"
                          className="form-select form-select-sm py-0"
                          style={{ width: "auto", fontSize: "0.78rem" }}
                          value={view.startsWith("f:") ? view : ""}
                          onChange={(e) => setView((e.target.value || "all") as View)}
                        >
                          <option value="">Save to: Whole library</option>
                          {folders.map((fo) => (
                            <option key={fo.id} value={`f:${fo.id}`}>Save to: {fo.name}</option>
                          ))}
                        </select>
                      )}
                      <button type="button" className="btn btn-primary btn-sm py-0 px-2" disabled={aiPickBusy} onClick={() => void aiSelectBestFit()} title="AI reads every title & abstract, selects only the best-fitting papers for your study, saves them, and explains why each was picked">
                        <i className={`bi ${aiPickBusy ? "bi-hourglass-split" : "bi-stars"} me-1`} />{aiPickBusy ? "AI reading papers…" : "AI Select Best Fit"}
                      </button>
                      <button type="button" className="btn btn-outline-primary btn-sm py-0 px-2" onClick={() => keep(hits.papers.slice(0, 10))}>
                        <i className="bi bi-bookmark-plus me-1" />Save top {Math.min(10, hits.papers.length)}
                      </button>
                    </>
                  )}
                  <button type="button" className="btn btn-link btn-sm ms-auto" onClick={() => { setHits(null); setAiPicks(null); }}>Close results</button>
                </div>
                {aiPicks && (
                  <div className="alert alert-success py-2 px-3 mb-2 small">
                    <div className="fw-semibold"><i className="bi bi-stars me-1" />AI read {Math.min(32, hits.papers.length)} results and selected {aiPicks.size} best-fit paper{aiPicks.size === 1 ? "" : "s"} (saved with reasons in notes{view.startsWith("f:") ? " into current folder" : ""}):</div>
                    <div className="text-body-secondary" style={{ fontSize: "0.75rem" }}>Each selected paper below shows its exact rationale — you can still manually Save or remove any paper.</div>
                  </div>
                )}
                {hits.bySource && (
                  <div className="d-flex flex-wrap gap-1 mb-2">
                    {hits.bySource.map((s) => (
                      <span key={s.name} className={`badge ${s.ok ? (s.count > 0 ? "text-bg-light border text-body" : "text-bg-light border text-body-secondary") : "text-bg-warning-subtle text-warning-emphasis"}`} style={{ fontSize: ".68rem" }}>
                        {s.name}: {s.ok ? s.count : "unavailable"}
                      </span>
                    ))}
                  </div>
                )}
                {hits.papers.length === 0 && <p className="small mb-0">No papers matched. Try fewer or broader words.</p>}
                <div className="d-flex flex-column gap-2">
                  {hits.papers.map((p, k) => {
                    const aiReason = aiPicks?.get(p.id);
                    return (
                    <motion.div key={p.id} className={`lib-hit${aiReason ? " border-success" : ""}`} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(k, 12) * 0.025 }}>
                      <div className="d-flex gap-2 align-items-start">
                        <div className="flex-grow-1">
                          <div className="fw-semibold small">{p.title}</div>
                          <div className="small text-body-secondary">
                            <span className="badge text-bg-light border me-2" style={{ fontSize: ".65rem" }}>{p.source}</span>
                            {who(p)} · {p.journalAbbr || p.journal} {p.year}
                            {p.openAccess && <span className="badge text-bg-success ms-2">Free full text</span>}
                            {!!p.citedBy && <span className="ms-2">cited by {p.citedBy}</span>}
                          </div>
                          {aiReason && (
                            <div className="mt-1 px-2 py-1 rounded bg-success-subtle text-success-emphasis" style={{ fontSize: "0.75rem" }}>
                              <i className="bi bi-check-circle-fill me-1" /><strong>AI Pick:</strong> {aiReason}
                            </div>
                          )}
                          {p.abstract && <details className="small mt-1"><summary>Abstract</summary><p className="mb-0 mt-1">{p.abstract}</p></details>}
                        </div>
                        <div className="d-flex flex-column gap-1">
                          {isKept(p) ? <span className="badge text-bg-light border"><i className="bi bi-check2 me-1" />Saved</span>
                            : <button type="button" className="btn btn-outline-primary btn-sm" onClick={() => keep([{ ...p, status: "unread" }])}><i className="bi bi-bookmark-plus me-1" />Save</button>}
                          {p.url && <a className="btn btn-link btn-sm p-0" href={p.url} target="_blank" rel="noopener noreferrer">Open<i className="bi bi-box-arrow-up-right ms-1" /></a>}
                        </div>
                      </div>
                    </motion.div>
                    );
                  })}
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          <hr />
          <h2 className="h6 fw-bold mb-2"><i className="bi bi-plus-circle me-1" />Add your own</h2>
          <div className="row g-2 align-items-end">
            <div className="col-12 col-lg-5">
              <label className="form-label small mb-1" htmlFor="lib-id">By DOI or PubMed ID</label>
              <div className="input-group">
                <input id="lib-id" className="form-control" value={id} onChange={(e) => setId(e.target.value)} placeholder="10.1371/journal.pone.0000000 or 31234567" onKeyDown={(e) => { if (e.key === "Enter" && id.trim()) byId(); }} />
                <button type="button" className="btn btn-outline-primary" disabled={busy || !id.trim()} onClick={byId}>Add</button>
              </div>
            </div>
            <div className="col-12 col-lg-7 d-flex flex-wrap gap-2 justify-content-lg-end">
              <label className="btn btn-primary btn-sm mb-0" title="PDFs are read on this device; a DOI inside fills in the details"><i className="bi bi-file-earmark-pdf me-1" />Add PDFs or files
                <input type="file" hidden multiple accept=".pdf,application/pdf,.doc,.docx,.png,.jpg,.jpeg,.txt" onChange={(e) => { const fs = [...(e.target.files ?? [])]; e.target.value = ""; if (fs.length) addFiles(fs); }} />
              </label>
              <button type="button" className="btn btn-outline-primary btn-sm" onClick={() => setAdding(blank())}><i className="bi bi-pencil-square me-1" />Enter by hand</button>
              <label className="btn btn-outline-secondary btn-sm mb-0"><i className="bi bi-upload me-1" />Import RIS, BibTeX or backup
                <input type="file" hidden accept=".ris,.bib,.bibtex,.json,.txt,application/x-research-info-systems,application/x-bibtex,application/json,text/plain" onChange={(e) => { importFile(e.target.files?.[0]); e.target.value = ""; }} />
              </label>
            </div>
          </div>
          <p className="small text-body-secondary mt-2 mb-0">Books, reports, guidelines, theses and web pages can be entered by hand. Mendeley, Zotero and EndNote export RIS; LaTeX and Google Scholar use BibTeX.</p>
          {work && <div className="small mt-2" role="status"><span className="spinner-border spinner-border-sm me-2" aria-hidden="true" />{work}</div>}
          {err && <div className="alert alert-warning small py-2 mt-2 mb-0 d-flex" role="alert"><span className="flex-grow-1">{err}</span><button type="button" className="btn-close btn-sm" aria-label="Dismiss" onClick={() => setErr("")} /></div>}
          <AnimatePresence>
            {adding && (
              <motion.div className="mt-3 lib-edit" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}>
                <PaperEditor paper={adding} folders={folders} isNew onCancel={() => setAdding(null)} onSave={(p) => { keep([p]); setAdding(null); }} />
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      <div className="card shadow-sm mb-3">
        <div className="card-body">
          <div className="d-flex flex-wrap gap-2 align-items-center mb-2">
            <h2 className="h6 fw-bold mb-0"><i className="bi bi-journal-bookmark me-1" />My library <span className="text-body-secondary fw-normal">· {list.length} item{list.length === 1 ? "" : "s"}{space && space.used > 2e6 ? ` · ${sizeText(space.used)} stored` : ""}</span></h2>
            <div className="ms-auto d-flex flex-wrap gap-2 align-items-center">
              <label className="visually-hidden" htmlFor="lib-style">Citation style</label>
              <select id="lib-style" className="form-select form-select-sm w-auto" value={style} onChange={(e) => setStyle(e.target.value as Style)}>
                {STYLES.map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}
              </select>
              <label className="visually-hidden" htmlFor="lib-export">Export</label>
              <select id="lib-export" className="form-select form-select-sm w-auto" value="" disabled={!list.length} onChange={(e) => { exportAs(e.target.value); e.target.value = ""; }}>
                <option value="">{chosen.length ? `Export ${chosen.length} selected…` : "Export…"}</option>
                <option value="copy">Copy reference list</option>
                <option value="ris">RIS (Mendeley, Zotero, EndNote)</option>
                <option value="bib">BibTeX (LaTeX)</option>
                <option value="csl">CSL-JSON (Zotero, Pandoc, Quarto)</option>
                <option value="csv">CSV literature matrix (Excel)</option>
                <option value="backup">Library backup (all papers, notes, folders)</option>
              </select>
              {list.length >= 2 && (
                <button type="button" className={`btn btn-sm ${dupes.length ? "btn-warning" : "btn-outline-secondary"}`} onClick={() => setShowDupes((v) => !v)}>
                  <i className="bi bi-layers me-1" />Duplicates{dupes.length ? ` (${dupes.length})` : ""}
                </button>
              )}
              {list.some((p) => p.doi?.trim()) && (
                <button type="button" className="btn btn-sm btn-outline-primary" disabled={doiBusy} onClick={async () => {
                  setShowDoiCheck(true);
                  setDoiBusy(true);
                  setDoiProgress("Starting Crossref DOI check…");
                  try {
                    const res = await validateLibraryDois(list, {
                      onProgress: (done, total, cur) => setDoiProgress(`Checked ${done}/${total} (${cur.key})…`),
                    });
                    setDoiResults(res);
                    const bad = res.filter((r) => r.status === "retracted" || r.status === "broken" || r.status === "mismatch").length;
                    note(`Verified ${res.length} DOI${res.length === 1 ? "" : "s"}${bad ? ` · ${bad} need attention` : ""}`);
                    logAgent("research", "Verified library DOIs", `Checked ${res.length} DOIs on Crossref · ${bad} alert${bad === 1 ? "" : "s"}`, "done", "research");
                  } catch {
                    note("DOI verification cancelled or failed.");
                  } finally {
                    setDoiBusy(false);
                    setDoiProgress("");
                  }
                }}>
                  {doiBusy ? <><span className="spinner-border spinner-border-sm me-1" aria-hidden="true" />Verifying…</> : <><i className="bi bi-patch-check me-1" />Verify DOIs</>}
                </button>
              )}
            </div>
          </div>
          <AnimatePresence>
            {flash && (
              <motion.div className="small text-success mb-2 d-flex align-items-center gap-2" role="status" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                <span><i className="bi bi-check2 me-1" />{flash}</span>
                {undoTrash && (
                  <button type="button" className="btn btn-outline-primary btn-sm py-0 px-2" onClick={undoDelete}>
                    <i className="bi bi-arrow-counterclockwise me-1" />Undo
                  </button>
                )}
              </motion.div>
            )}
          </AnimatePresence>
          <AnimatePresence>
            {showDoiCheck && (
              <motion.div className="alert alert-light border small mb-3" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                <div className="d-flex align-items-center justify-content-between mb-2">
                  <strong><i className="bi bi-patch-check me-1 text-primary" />Live Crossref DOI &amp; Retraction Check</strong>
                  <button type="button" className="btn-close btn-sm" aria-label="Close DOI check panel" onClick={() => setShowDoiCheck(false)} />
                </div>
                {doiProgress && <div className="text-primary mb-2"><span className="spinner-border spinner-border-sm me-1" aria-hidden="true" />{doiProgress}</div>}
                {doiResults && (
                  <>
                    <div className="d-flex flex-wrap gap-2 mb-2">
                      <span className="badge text-bg-success-subtle text-success-emphasis">OK: {doiResults.filter((r) => r.status === "ok").length}</span>
                      <span className={`badge ${doiResults.some((r) => r.status === "retracted") ? "text-bg-danger" : "text-bg-light border"}`}>Retracted: {doiResults.filter((r) => r.status === "retracted").length}</span>
                      <span className={`badge ${doiResults.some((r) => r.status === "mismatch") ? "text-bg-warning" : "text-bg-light border"}`}>Title mismatch: {doiResults.filter((r) => r.status === "mismatch").length}</span>
                      <span className={`badge ${doiResults.some((r) => r.status === "broken") ? "text-bg-danger" : "text-bg-light border"}`}>Broken (404): {doiResults.filter((r) => r.status === "broken").length}</span>
                      <span className="badge text-bg-info-subtle text-info-emphasis">Updates available: {doiResults.filter((r) => r.status === "updated").length}</span>
                    </div>
                    {doiResults.every((r) => r.status === "ok") ? (
                      <div className="text-success">All checked DOIs resolve cleanly on Crossref with matching titles and no retraction notices.</div>
                    ) : (
                      <ul className="mb-0 ps-3" style={{ maxHeight: 200, overflowY: "auto" }}>
                        {doiResults.filter((r) => r.status !== "ok").map((r) => (
                          <li key={r.paperId} className="mb-1">
                            <span className={`badge me-1 ${r.status === "retracted" || r.status === "broken" ? "text-bg-danger" : r.status === "mismatch" ? "text-bg-warning" : "text-bg-info"}`}>
                              {r.status}
                            </span>
                            <strong>@{r.key}</strong> (<code>{r.doi}</code>): {r.summary}
                            {r.patch && (
                              <button type="button" className="btn btn-outline-primary btn-sm py-0 px-2 ms-2" style={{ fontSize: ".72rem" }} onClick={() => {
                                update(r.paperId, r.patch!);
                                setDoiResults((prev) => prev ? prev.map((x) => x.paperId === r.paperId ? { ...x, status: "ok", patch: undefined, summary: "Metadata updated from Crossref." } : x) : prev);
                                note(`Updated metadata for @${r.key}`);
                              }}>
                                Update metadata
                              </button>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </>
                )}
              </motion.div>
            )}
          </AnimatePresence>
          <AnimatePresence>
            {showDupes && (
              <motion.div className="alert alert-light border small mb-3" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                <div className="d-flex align-items-center justify-content-between mb-2">
                  <strong><i className="bi bi-layers me-1 text-primary" />Duplicate check ({dupes.length} pair{dupes.length === 1 ? "" : "s"})</strong>
                  <button type="button" className="btn-close btn-sm" aria-label="Close duplicates panel" onClick={() => setShowDupes(false)} />
                </div>
                {dupes.length === 0 ? (
                  <div className="text-body-secondary">No duplicates found by DOI, PubMed ID, or title.</div>
                ) : (
                  <div className="d-flex flex-column gap-2">
                    {dupes.map(([a, b, reason]) => (
                      <div key={`${a.id}-${b.id}`} className="p-2 rounded border bg-body d-flex flex-column flex-md-row gap-2 align-items-md-center">
                        <div className="flex-grow-1 min-w-0">
                          <span className="badge text-bg-warning-subtle text-warning-emphasis me-2">{reason}</span>
                          <span className="fw-semibold">{a.title}</span>
                          <div className="text-body-secondary">{who(a)} ({a.year || "n.d."}) vs {who(b)} ({b.year || "n.d."})</div>
                        </div>
                        <div className="d-flex gap-2 flex-shrink-0">
                          <button type="button" className="btn btn-primary btn-sm" onClick={() => mergePair(a, b)}>
                            <i className="bi bi-union me-1" />Merge &amp; keep
                          </button>
                          <button type="button" className="btn btn-outline-danger btn-sm" onClick={() => remove(new Set([b.id]), "Removed duplicate")}>
                            <i className="bi bi-trash me-1" />Delete copy
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>
          {list.length === 0 ? (
            <p className="small text-body-secondary mb-0">Nothing saved yet. Search above and save the papers you have read, add your own PDFs, or import from Mendeley or Zotero. While writing, press Cite to add them as [@key]; the reference list is built for you.</p>
          ) : (
            <div className="row g-3">
              <div className="col-lg-3">
                <div className="d-lg-none mb-2">
                  <label className="visually-hidden" htmlFor="lib-view">Show</label>
                  <select id="lib-view" className="form-select form-select-sm" value={view} onChange={(e) => setView(e.target.value as View)}>
                    {VIEWS.map((x) => <option key={x.v} value={x.v}>{viewName(x.v)} ({count(x.v)})</option>)}
                    {folders.length > 0 && <optgroup label="Folders">{folders.map((fo) => <option key={fo.id} value={`f:${fo.id}`}>{fo.name} ({count(`f:${fo.id}`)})</option>)}</optgroup>}
                    {tags.length > 0 && <optgroup label="Tags">{tags.map(([tg, n]) => <option key={tg} value={`t:${tg}`}>#{tg} ({n})</option>)}</optgroup>}
                  </select>
                </div>
                <nav className="lib-nav d-none d-lg-block" aria-label="Library views">
                  {VIEWS.map((x) => (
                    <button key={x.v} type="button" className={`lib-nav-item${view === x.v ? " active" : ""}`} aria-current={view === x.v} onClick={() => setView(x.v)}>
                      <i className={`bi ${x.icon}`} /><span className="flex-grow-1">{viewName(x.v)}</span><span className="small opacity-75">{count(x.v)}</span>
                    </button>
                  ))}
                  <div className="lib-nav-head">Folders</div>
                  {folders.map((fo) => (
                    <div key={fo.id} className="d-flex align-items-center">
                      <button type="button" className={`lib-nav-item flex-grow-1${view === `f:${fo.id}` ? " active" : ""}`} aria-current={view === `f:${fo.id}`} onClick={() => setView(`f:${fo.id}`)}
                        onDragOver={(e) => e.preventDefault()} onDrop={(e) => { const pid = e.dataTransfer.getData("text/x-paper"); if (pid) { const p = list.find((x) => x.id === pid); if (p) { update(pid, { folders: [...new Set([...(p.folders ?? []), fo.id])] }); note(`Added to ${fo.name}`); } } }}>
                        <i className={`bi ${view === `f:${fo.id}` ? "bi-folder2-open" : "bi-folder"}`} /><span className="flex-grow-1 text-truncate">{fo.name}</span><span className="small opacity-75">{count(`f:${fo.id}`)}</span>
                      </button>
                      {view === `f:${fo.id}` && <>
                        <button type="button" className="btn btn-link btn-sm px-1" title="Rename folder" aria-label={`Rename ${fo.name}`} onClick={() => { const n = prompt("Folder name", fo.name)?.trim(); if (n) setFolders((fs) => fs.map((x) => (x.id === fo.id ? { ...x, name: n.slice(0, 80) } : x))); }}><i className="bi bi-pencil" /></button>
                        <button type="button" className="btn btn-link btn-sm px-1 text-danger" title="Delete folder (papers stay in the library)" aria-label={`Delete ${fo.name}`} onClick={() => { if (confirm(`Delete the folder "${fo.name}"? Its papers stay in your library.`)) { setFolders((fs) => fs.filter((x) => x.id !== fo.id)); setList((l) => l.map((p) => (p.folders?.includes(fo.id) ? { ...p, folders: p.folders.filter((x) => x !== fo.id) } : p))); setView("all"); } }}><i className="bi bi-trash" /></button>
                      </>}
                    </div>
                  ))}
                  {newFolder === null ? <button type="button" className="lib-nav-item text-primary" onClick={() => setNewFolder("")}><i className="bi bi-folder-plus" /><span>New folder</span></button> : (
                    <form className="d-flex gap-1 my-1" onSubmit={(e) => { e.preventDefault(); addFolder(newFolder); }}>
                      <input className="form-control form-control-sm" autoFocus aria-label="New folder name" placeholder="e.g. Literature review" value={newFolder} onChange={(e) => setNewFolder(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") setNewFolder(null); }} />
                      <button type="submit" className="btn btn-primary btn-sm" disabled={!newFolder.trim()}>Add</button>
                    </form>
                  )}
                  {tags.length > 0 && <>
                    <div className="lib-nav-head">Tags</div>
                    <div className="d-flex flex-wrap gap-1 px-1">
                      {tags.slice(0, 40).map(([tg, n]) => <button key={tg} type="button" className={`badge rounded-pill border ${view === `t:${tg}` ? "text-bg-primary" : "text-bg-light"}`} onClick={() => setView(view === `t:${tg}` ? "all" : `t:${tg}`)}>#{tg} <span className="opacity-75">{n}</span></button>)}
                    </div>
                  </>}
                </nav>
                <div className="d-lg-none">
                  {newFolder === null ? <button type="button" className="btn btn-link btn-sm p-0" onClick={() => setNewFolder("")}><i className="bi bi-folder-plus me-1" />New folder</button> : (
                    <form className="d-flex gap-1" onSubmit={(e) => { e.preventDefault(); addFolder(newFolder); }}>
                      <input className="form-control form-control-sm" autoFocus aria-label="New folder name" value={newFolder} onChange={(e) => setNewFolder(e.target.value)} />
                      <button type="submit" className="btn btn-primary btn-sm" disabled={!newFolder.trim()}>Add</button>
                    </form>
                  )}
                </div>
              </div>

              <div className="col-lg-9">
                <div className="d-flex flex-wrap gap-2 align-items-center mb-2">
                  <span className="fw-semibold small">{viewName(view)}</span>
                  <label className="visually-hidden" htmlFor="lib-filter">Search your library</label>
                  <input id="lib-filter" className="form-control form-control-sm" style={{ maxWidth: 260 }} placeholder="Search titles, notes and inside PDFs" value={filter} onChange={(e) => setFilter(e.target.value)} />
                  <div className="form-check form-switch mb-0 small" title="Also search the text of stored PDFs">
                    <input id="lib-inside" className="form-check-input" type="checkbox" checked={inside} onChange={(e) => setInside(e.target.checked)} />
                    <label className="form-check-label" htmlFor="lib-inside">Inside files</label>
                  </div>
                  <label className="visually-hidden" htmlFor="lib-sort">Sort</label>
                  <select id="lib-sort" className="form-select form-select-sm w-auto ms-auto" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
                    <option value="added">Newest added</option><option value="year">Year, newest</option><option value="author">First author</option><option value="title">Title</option><option value="cited">Most cited</option>
                  </select>
                </div>
                <div className="d-flex flex-wrap gap-2 align-items-center mb-2 small">
                  <button type="button" className="btn btn-link btn-sm p-0" onClick={() => setPicked(picked.size === shown.length && shown.length > 0 ? new Set() : new Set(shown.map((p) => p.id)))}>
                    {picked.size === shown.length && shown.length > 0 ? "Deselect all" : `Select all ${shown.length}`}
                  </button>
                  <AnimatePresence>
                    {picked.size > 0 && (
                      <motion.div className="d-flex flex-wrap gap-2 align-items-center flex-grow-1 lib-bulk" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                        <span className="badge text-bg-primary">{picked.size} selected</span>
                        <button type="button" className="btn btn-link btn-sm p-0" onClick={() => setPicked(new Set())}>Clear</button>
                        {folders.length > 0 && (
                          <select className="form-select form-select-sm w-auto" aria-label="Add selected to a folder" value="" onChange={(e) => { const fid = e.target.value; if (fid) { setList((l) => l.map((p) => (picked.has(p.id) ? { ...p, folders: [...new Set([...(p.folders ?? []), fid])] } : p))); note(`Added to ${folders.find((x) => x.id === fid)?.name}`); } }}>
                            <option value="">Add to folder…</option>{folders.map((fo) => <option key={fo.id} value={fo.id}>{fo.name}</option>)}
                          </select>
                        )}
                        {view.startsWith("f:") && <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => { const fid = view.slice(2); setList((l) => l.map((p) => (picked.has(p.id) ? { ...p, folders: (p.folders ?? []).filter((x) => x !== fid) } : p))); setPicked(new Set()); }}>Take out of folder</button>}
                        <select className="form-select form-select-sm w-auto" aria-label="Set reading status of selected" value="" onChange={(e) => { const s = e.target.value as Paper["status"]; if (s) setList((l) => l.map((p) => (picked.has(p.id) ? { ...p, status: s } : p))); }}>
                          <option value="">Mark as…</option>{STATUSES.map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}
                        </select>
                        <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => { const tg = prompt("Tag to add to the selected papers")?.trim(); if (tg) setList((l) => l.map((p) => (picked.has(p.id) ? { ...p, tags: [...new Set([...(p.tags ?? []), tg.slice(0, 40)])] } : p))); }}><i className="bi bi-tag me-1" />Tag</button>
                        <button type="button" className="btn btn-danger btn-sm ms-auto" onClick={() => remove(new Set(picked))}><i className="bi bi-trash me-1" />Delete ({picked.size})</button>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
                {shown.length === 0 && <p className="small text-body-secondary">Nothing here{f ? " matches your search" : ""}.</p>}
                <div className="lib-list">
                  {shown.slice(0, 400).map((p) => {
                    const st = STATUSES.find((s) => s.key === (p.status ?? "unread"))!;
                    const isOpen = open === p.id;
                    return (
                      <div key={p.id} className={`lib-item${picked.has(p.id) ? " active-soft" : ""}${isOpen ? " open" : ""}`} draggable={!isOpen} onDragStart={(e) => e.dataTransfer.setData("text/x-paper", p.id)}>
                        <div className="d-flex gap-2 align-items-start">
                          <input className="form-check-input mt-1 flex-shrink-0" type="checkbox" checked={picked.has(p.id)} onChange={() => toggle(p.id)} aria-label={`Select ${p.title}`} />
                          <button type="button" className={`btn btn-link p-0 lib-star${p.starred ? " on" : ""}`} aria-pressed={!!p.starred} aria-label={p.starred ? "Unstar" : "Star"} onClick={() => update(p.id, { starred: !p.starred || undefined })}><i className={`bi ${p.starred ? "bi-star-fill" : "bi-star"}`} /></button>
                          <div className="flex-grow-1 small min-w-0">
                            <button type="button" className="lib-title" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : p.id)}>{p.title}</button>
                            <div className="text-body-secondary">{who(p) || "[no author]"} · {p.journalAbbr || p.journal || p.publisher || ""} {p.year}{p.citedBy ? ` · cited by ${p.citedBy}` : ""}</div>
                            <div className="d-flex flex-wrap gap-1 mt-1 align-items-center">
                              <button type="button" className="badge text-bg-light border lib-key" title="Copy the citation key to paste into your text" onClick={() => copy(`[@${p.key}]`, `[@${p.key}] copied`)}>[@{p.key}]</button>
                              <button type="button" className={`badge border lib-status ${p.status === "read" ? "text-bg-success" : p.status === "reading" ? "text-bg-info" : "text-bg-light"}`} title="Change reading status" onClick={() => update(p.id, { status: p.status === "read" ? "unread" : p.status === "reading" ? "read" : "reading" })}><i className={`bi ${st.icon} me-1`} />{st.name}</button>
                              {p.file && <button type="button" className="badge text-bg-danger border-0" onClick={() => setReading(p)} title={isPdf(p.file) ? "Read the PDF" : "Open the file"}><i className="bi bi-file-earmark-pdf me-1" />{isPdf(p.file) ? "PDF" : "File"}</button>}
                              {p.unchecked && <span className="badge text-bg-warning"><i className="bi bi-exclamation-circle me-1" />check details</span>}
                              {p.notes && <span className="badge text-bg-light border" title={p.notes.slice(0, 300)}><i className="bi bi-journal-text me-1" />notes</span>}
                              {(p.tags ?? []).map((tg) => <button key={tg} type="button" className="badge rounded-pill text-bg-light border" onClick={() => setView(`t:${tg}`)}>#{tg}</button>)}
                              {(p.folders ?? []).map((fid) => folders.find((x) => x.id === fid)).filter(Boolean).map((fo) => <span key={fo!.id} className="badge text-bg-light border"><i className="bi bi-folder me-1" />{fo!.name}</span>)}
                              {p.url && <a className="ms-1" href={p.url} target="_blank" rel="noopener noreferrer">Open<i className="bi bi-box-arrow-up-right ms-1" /></a>}
                              <button type="button" className="btn btn-link btn-sm text-danger p-0 ms-auto" title="Delete paper from library" aria-label={`Delete ${p.title}`} onClick={() => remove(new Set([p.id]), "Deleted 1 paper (Undo available)")}><i className="bi bi-trash" /></button>
                            </div>
                          </div>
                        </div>
                        <AnimatePresence initial={false}>
                          {isOpen && (
                            <motion.div className="lib-edit mt-2" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}>
                              <div className="small mb-2 p-2 rounded bg-body-tertiary"><span className="fw-semibold">{STYLES.find((s) => s.key === style)!.name}:</span> {formatRef(p, style)}
                                <button type="button" className="btn btn-link btn-sm py-0" onClick={() => copy(formatRef(p, style), "Reference copied")}><i className="bi bi-clipboard" /> Copy</button></div>
                              <PaperEditor paper={p} folders={folders} onCancel={() => setOpen(null)} onSave={(np) => { setList((l) => editPaper(l, np)); setOpen(null); note("Saved"); }}
                                onAttach={(file) => attach(p.id, file)} onDetach={() => { deleteFile(p.id).catch(() => undefined); update(p.id, { file: undefined }); }} onRead={() => setReading(p)} />
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                    );
                  })}
                  {shown.length > 400 && <p className="small text-body-secondary mt-2">Showing the first 400. Search or pick a folder to narrow the list.</p>}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {PROXY && <div className="card shadow-sm">
        <div className="card-body">
          <h2 className="h6 fw-bold mb-1"><i className="bi bi-stars me-1" />Write from your papers</h2>
          <p className="small text-body-secondary mb-2">Select the papers you have read (2 to 25), choose what you need, and NDUVEX AI drafts it from their abstracts and your notes, citing only those papers as [@key]. Read each paper before you rely on what the draft says about it.</p>
          <div className="d-flex flex-wrap gap-2 mb-2" role="radiogroup" aria-label="What to write">
            {TASKS.map((x) => (
              <button key={x.key} type="button" role="radio" aria-checked={task === x.key} className={`btn btn-sm ${task === x.key ? "btn-primary" : "btn-outline-secondary"}`} onClick={() => setTask(x.key)}>{x.name}</button>
            ))}
          </div>
          {chosen.length < 2 || chosen.length > 25 ? (
            <p className="small mb-0"><i className="bi bi-hand-index me-1" />{chosen.length > 25 ? `You selected ${chosen.length}. Pick 25 or fewer.` : `Select at least two papers in My library (${chosen.length} selected).`}</p>
          ) : (
            <AiAssist key={`${task}-${chosen.map((p) => p.key).join(",")}`} studio="Research" label={`${t.name} from ${chosen.length} papers`} task={`library ${t.key}`}
              system={`${t.ask}\n\nCite with the [@key] given before each paper, placed in the sentence that uses it, for example [@mensah2021] or [@mensah2021; @osei2019]. Cite only those keys and only for what that paper's abstract or the researcher's notes state. Do not cite or name any other study. If a point needs evidence these papers do not give, write [citation needed]. Summarise in fresh words; do not copy sentences from the abstracts.`}
              build={() => `Papers (${chosen.length}):\n\n${chosen.map((p) => forAi(p)).join("\n\n")}`}
              check={(txt) => {
                const used = keysIn(txt);
                const out: string[] = [];
                const bad = [...new Set(used.filter((k) => !sentKeys.has(k)))];
                if (bad.length) out.push(`Cites ${bad.map((k) => `@${k}`).join(", ")}, which was not among your papers. Delete those citations before you use this.`);
                if (!used.length) out.push("The draft cites none of your papers. Ask again, or add the citations yourself.");
                return out;
              }}
              uses={[
                {
                  label: "Send to Paper Introduction",
                  icon: "bi-robot",
                  run: (r) => {
                    const asset = publishAsset({
                      kind: "stat_snippet",
                      title: `${t.name} (${chosen.length} papers)`,
                      caption: r.slice(0, 120),
                      sourceStudio: "research",
                      targetSection: "Introduction",
                      text: r,
                    });
                    if (asset) sendAssetToPaper(asset.id, "Introduction", r.slice(0, 120));
                    note("Sent to Paper Introduction");
                  },
                },
              ]} />
          )}
        </div>
      </div>}

      <AnimatePresence>
        {reading && <PdfViewer key={reading.id} paper={reading} onClose={() => setReading(null)} onNotes={(n) => update(reading.id, { notes: n || undefined })} />}
      </AnimatePresence>
    </div>
  );
}
