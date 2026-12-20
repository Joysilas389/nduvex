import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { AiAssist } from "../../ai/AiAssist";
import { PROXY } from "../../ai/client";
import { appendToManuscript } from "./ManuscriptWriter";
import { SOURCES, STYLES, addPapers, forAi, formatRef, fromRis, keysIn, loadLibrary, lookup, saveLibrary, search, toRis, type Paper, type Source, type Style } from "./library";

// The library: find papers, keep the ones you have read, cite them, and ask for help writing
// a synthesis that cites only those papers. Searches go to the index; everything else stays here.

const STYLE_KEY = "nduvex-cite-style";
const TASKS = [
  { key: "synth", name: "Narrative synthesis", ask: "Write a narrative synthesis of these papers: what they agree on, where they differ and why (design, setting, population, method), and how strong the evidence is. Group by theme, not paper by paper." },
  { key: "table", name: "Evidence table", ask: "Make an evidence table, one row per paper, as plain text with | between columns: citation, country or setting, design, population and sample size, main finding, main limitation. Use [not stated] where the abstract does not say." },
  { key: "intro", name: "Background for an introduction", ask: "Write two or three short paragraphs of background for an introduction: what is known, then the gap these papers leave that a new study could fill." },
  { key: "gaps", name: "Gaps and study ideas", ask: "List the gaps these papers leave, then suggest three to five research questions a researcher in a low-resource setting could answer, each with a suitable study design (for example cross-sectional, cohort, diagnostic accuracy, trial, qualitative, systematic or scoping review) and why that design fits." },
] as const;
type TaskKey = (typeof TASKS)[number]["key"];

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

export function Library() {
  const [list, setList] = useState<Paper[]>(loadLibrary);
  const [style, setStyle] = useState<Style>(() => (STYLES.some((s) => s.key === localStorage.getItem(STYLE_KEY)) ? (localStorage.getItem(STYLE_KEY) as Style) : "vancouver"));
  const [source, setSource] = useState<Source>("epmc");
  const [q, setQ] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [oaOnly, setOaOnly] = useState(false);
  const [reviews, setReviews] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [hits, setHits] = useState<{ papers: Paper[]; total: number } | null>(null);
  const [id, setId] = useState("");
  const [filter, setFilter] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [task, setTask] = useState<TaskKey>("synth");
  const [flash, setFlash] = useState("");
  const stop = useRef<AbortController | null>(null);
  useEffect(() => () => stop.current?.abort(), []);
  useEffect(() => { saveLibrary(list); }, [list]);
  useEffect(() => { try { localStorage.setItem(STYLE_KEY, style); } catch { /* blocked */ } }, [style]);
  const note = (m: string) => { setFlash(m); setTimeout(() => setFlash(""), 2200); };

  const kept = useMemo(() => new Set(list.flatMap((p) => [p.doi, p.pmid, p.title.toLowerCase()].filter(Boolean))), [list]);
  const isKept = (p: Paper) => (p.doi && kept.has(p.doi)) || (p.pmid && kept.has(p.pmid)) || kept.has(p.title.toLowerCase());
  const shown = list.filter((p) => !filter.trim() || `${p.key} ${p.title} ${p.authors.map((a) => a.family).join(" ")} ${p.journal} ${p.year}`.toLowerCase().includes(filter.trim().toLowerCase()));
  const chosen = list.filter((p) => picked.has(p.id));

  const run = async () => {
    if (!q.trim()) return;
    stop.current?.abort();
    const ac = (stop.current = new AbortController());
    setBusy(true); setErr("");
    try { setHits(await search(source, q, { from, to, oaOnly, reviews }, ac.signal)); }
    catch (e) { if (!ac.signal.aborted) setErr(e instanceof Error && e.name !== "TypeError" ? e.message : "Could not reach the index. Check your connection and try again."); }
    finally { if (stop.current === ac) setBusy(false); }
  };
  const keep = (ps: Paper[]) => {
    const r = addPapers(list, ps);
    setList(r.list);
    note(r.added ? `${r.added} paper${r.added > 1 ? "s" : ""} saved to your library` : "Already in your library");
  };
  const byId = async () => {
    setBusy(true); setErr("");
    try { keep([await lookup(id)]); setId(""); } catch (e) { setErr(e instanceof Error && e.name !== "TypeError" ? e.message : "Could not reach the index."); } finally { setBusy(false); }
  };
  const importRis = (f: File | undefined) => {
    if (!f) return;
    if (f.size > 20_000_000) { setErr("That file is over 20 MB."); return; }
    f.text().then((t) => { const ps = fromRis(t); if (!ps.length) setErr("No references found. Export a RIS file from Mendeley, Zotero or EndNote and try again."); else keep(ps); });
  };
  const remove = (ids: Set<string>) => { setList((l) => l.filter((p) => !ids.has(p.id))); setPicked(new Set()); };
  const toggle = (pid: string) => setPicked((s) => { const n = new Set(s); if (n.has(pid)) n.delete(pid); else n.add(pid); return n; });
  const copy = async (text: string, m: string) => { try { await navigator.clipboard.writeText(text); note(m); } catch { note("Copy was blocked by the browser"); } };

  const t = TASKS.find((x) => x.key === task)!;
  const sentKeys = new Set(chosen.map((p) => p.key));

  return (
    <div>
      <div className="card shadow-sm mb-3">
        <div className="card-body">
          <h2 className="h6 fw-bold mb-2"><i className="bi bi-search me-1" />Find papers</h2>
          <form className="row g-2 align-items-end" onSubmit={(e) => { e.preventDefault(); run(); }}>
            <div className="col-12 col-md-6">
              <label className="form-label small mb-1" htmlFor="lib-q">Search words</label>
              <input id="lib-q" className="form-control" value={q} onChange={(e) => setQ(e.target.value)} placeholder='e.g. sickle cell newborn screening point-of-care Africa' />
            </div>
            <div className="col-6 col-md-3">
              <label className="form-label small mb-1" htmlFor="lib-src">Index</label>
              <select id="lib-src" className="form-select" value={source} onChange={(e) => setSource(e.target.value as Source)} title={SOURCES.find((s) => s.key === source)?.note}>
                {SOURCES.map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}
              </select>
            </div>
            <div className="col-6 col-md-3 d-grid">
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
          {err && <div className="alert alert-warning small py-2 mt-2 mb-0" role="alert">{err}</div>}

          <AnimatePresence>
            {hits && (
              <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="mt-3">
                <div className="d-flex align-items-center mb-2 small">
                  <span className="text-body-secondary">{hits.total.toLocaleString("en-GB")} found · showing {hits.papers.length}</span>
                  <button type="button" className="btn btn-link btn-sm ms-auto" onClick={() => setHits(null)}>Close results</button>
                </div>
                {hits.papers.length === 0 && <p className="small mb-0">No papers matched. Try fewer or broader words.</p>}
                <div className="d-flex flex-column gap-2">
                  {hits.papers.map((p, k) => (
                    <motion.div key={p.id} className="lib-hit" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(k, 12) * 0.025 }}>
                      <div className="d-flex gap-2 align-items-start">
                        <div className="flex-grow-1">
                          <div className="fw-semibold small">{p.title}</div>
                          <div className="small text-body-secondary">{who(p)} · {p.journalAbbr || p.journal} {p.year}
                            {p.openAccess && <span className="badge text-bg-success ms-2">Free full text</span>}
                            {!!p.citedBy && <span className="ms-2">cited by {p.citedBy}</span>}
                          </div>
                          {p.abstract && <details className="small mt-1"><summary>Abstract</summary><p className="mb-0 mt-1">{p.abstract}</p></details>}
                        </div>
                        <div className="d-flex flex-column gap-1">
                          {isKept(p) ? <span className="badge text-bg-light border"><i className="bi bi-check2 me-1" />Saved</span>
                            : <button type="button" className="btn btn-outline-primary btn-sm" onClick={() => keep([p])}><i className="bi bi-bookmark-plus me-1" />Save</button>}
                          {p.url && <a className="btn btn-link btn-sm p-0" href={p.url} target="_blank" rel="noopener noreferrer">Open<i className="bi bi-box-arrow-up-right ms-1" /></a>}
                        </div>
                      </div>
                    </motion.div>
                  ))}
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          <hr />
          <div className="row g-2 align-items-end">
            <div className="col-12 col-md-6">
              <label className="form-label small mb-1" htmlFor="lib-id">Add one paper by DOI or PubMed ID</label>
              <div className="input-group">
                <input id="lib-id" className="form-control" value={id} onChange={(e) => setId(e.target.value)} placeholder="10.1371/journal.pone.0000000 or 31234567" onKeyDown={(e) => { if (e.key === "Enter" && id.trim()) byId(); }} />
                <button type="button" className="btn btn-outline-primary" disabled={busy || !id.trim()} onClick={byId}>Add</button>
              </div>
            </div>
            <div className="col-12 col-md-6 d-flex flex-wrap gap-2 justify-content-md-end">
              <label className="btn btn-outline-secondary btn-sm mb-0"><i className="bi bi-upload me-1" />Import RIS
                <input type="file" hidden accept=".ris,application/x-research-info-systems,text/plain" onChange={(e) => { importRis(e.target.files?.[0]); e.target.value = ""; }} />
              </label>
              <span className="small text-body-secondary align-self-center">From Mendeley, Zotero or EndNote</span>
            </div>
          </div>
        </div>
      </div>

      <div className="card shadow-sm mb-3">
        <div className="card-body">
          <div className="d-flex flex-wrap gap-2 align-items-center mb-2">
            <h2 className="h6 fw-bold mb-0"><i className="bi bi-journal-bookmark me-1" />My library <span className="text-body-secondary fw-normal">· {list.length} paper{list.length === 1 ? "" : "s"}</span></h2>
            <div className="ms-auto d-flex flex-wrap gap-2 align-items-center">
              <label className="visually-hidden" htmlFor="lib-style">Citation style</label>
              <select id="lib-style" className="form-select form-select-sm w-auto" value={style} onChange={(e) => setStyle(e.target.value as Style)}>
                {STYLES.map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}
              </select>
              <button type="button" className="btn btn-outline-secondary btn-sm" disabled={!list.length} onClick={() => copy((chosen.length ? chosen : list).map((p, i) => (STYLES.find((s) => s.key === style)!.numbered ? `${i + 1}. ` : "") + formatRef(p, style)).join("\n"), "Reference list copied")}><i className="bi bi-clipboard me-1" />Copy references</button>
              <button type="button" className="btn btn-outline-secondary btn-sm" disabled={!list.length} onClick={() => download(toRis(chosen.length ? chosen : list), "nduvex-library.ris", "application/x-research-info-systems")}><i className="bi bi-download me-1" />Export RIS</button>
            </div>
          </div>
          <AnimatePresence>{flash && <motion.div className="small text-success mb-2" role="status" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}><i className="bi bi-check2 me-1" />{flash}</motion.div>}</AnimatePresence>
          {list.length === 0 ? (
            <p className="small text-body-secondary mb-0">Nothing saved yet. Search above and save the papers you have read, or import a RIS file. In the manuscript, press Cite to add them as [@key]; the reference list is built when you export.</p>
          ) : (
            <>
              <div className="d-flex flex-wrap gap-2 align-items-center mb-2">
                <label className="visually-hidden" htmlFor="lib-filter">Filter your library</label>
                <input id="lib-filter" className="form-control form-control-sm" style={{ maxWidth: 280 }} placeholder="Filter by author, title, year" value={filter} onChange={(e) => setFilter(e.target.value)} />
                <button type="button" className="btn btn-link btn-sm" onClick={() => setPicked(new Set(shown.map((p) => p.id)))}>Select all shown</button>
                {picked.size > 0 && <>
                  <button type="button" className="btn btn-link btn-sm" onClick={() => setPicked(new Set())}>Clear selection</button>
                  <button type="button" className="btn btn-outline-danger btn-sm ms-auto" onClick={() => { if (confirm(`Remove ${picked.size} paper${picked.size > 1 ? "s" : ""} from your library?`)) remove(picked); }}><i className="bi bi-trash me-1" />Remove {picked.size}</button>
                </>}
              </div>
              <div className="list-group lib-list">
                {shown.map((p) => (
                  <div key={p.id} className={`list-group-item${picked.has(p.id) ? " active-soft" : ""}`}>
                    <div className="d-flex gap-2 align-items-start">
                      <input className="form-check-input mt-1" type="checkbox" checked={picked.has(p.id)} onChange={() => toggle(p.id)} aria-label={`Select ${p.title}`} />
                      <div className="flex-grow-1 small">
                        <div>{formatRef(p, style)}</div>
                        <div className="d-flex flex-wrap gap-2 mt-1 align-items-center">
                          <button type="button" className="badge text-bg-light border lib-key" title="Copy the citation key to paste into your text" onClick={() => copy(`[@${p.key}]`, `[@${p.key}] copied`)}>[@{p.key}]</button>
                          {!p.abstract && <span className="text-warning-emphasis"><i className="bi bi-info-circle me-1" />no abstract</span>}
                          {p.url && <a href={p.url} target="_blank" rel="noopener noreferrer">Open<i className="bi bi-box-arrow-up-right ms-1" /></a>}
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>

      {PROXY && <div className="card shadow-sm">
        <div className="card-body">
          <h2 className="h6 fw-bold mb-1"><i className="bi bi-stars me-1" />Write from your papers</h2>
          <p className="small text-body-secondary mb-2">Select the papers you have read (2 to 25), choose what you need, and NDUVEX AI drafts it from their abstracts, citing only those papers as [@key]. Read each paper before you rely on what the draft says about it.</p>
          <div className="d-flex flex-wrap gap-2 mb-2" role="radiogroup" aria-label="What to write">
            {TASKS.map((x) => (
              <button key={x.key} type="button" role="radio" aria-checked={task === x.key} className={`btn btn-sm ${task === x.key ? "btn-primary" : "btn-outline-secondary"}`} onClick={() => setTask(x.key)}>{x.name}</button>
            ))}
          </div>
          {chosen.length < 2 || chosen.length > 25 ? (
            <p className="small mb-0"><i className="bi bi-hand-index me-1" />{chosen.length > 25 ? `You selected ${chosen.length}. Pick 25 or fewer.` : `Select at least two papers in My library (${chosen.length} selected).`}</p>
          ) : (
            <AiAssist key={`${task}-${chosen.map((p) => p.key).join(",")}`} studio="Research" label={`${t.name} from ${chosen.length} papers`} task={`library ${t.key}`}
              system={`${t.ask}\n\nCite with the [@key] given before each paper, placed in the sentence that uses it, for example [@mensah2021] or [@mensah2021; @osei2019]. Cite only those keys and only for what that paper's abstract states. Do not cite or name any other study. If a point needs evidence these papers do not give, write [citation needed]. Summarise in fresh words; do not copy sentences from the abstracts.`}
              build={() => `Papers (${chosen.length}):\n\n${chosen.map((p) => forAi(p)).join("\n\n")}`}
              check={(text) => {
                const used = keysIn(text);
                const out: string[] = [];
                const bad = [...new Set(used.filter((k) => !sentKeys.has(k)))];
                if (bad.length) out.push(`Cites ${bad.map((k) => `@${k}`).join(", ")}, which was not among your papers. Delete those citations before you use this.`);
                if (!used.length) out.push("The draft cites none of your papers. Ask again, or add the citations yourself.");
                return out;
              }}
              uses={[
                { label: "Add to manuscript introduction", icon: "bi-file-earmark-plus", run: (r) => { appendToManuscript(r, "introduction"); note("Added to the end of your manuscript introduction"); } },
              ]} />
          )}
        </div>
      </div>}
    </div>
  );
}
