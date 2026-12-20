import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { FAMILIES, LIMITS, TEMPLATES, type Section, type Template } from "./manuscriptTemplates";
import { docx, type Block } from "./docx";
import { AiAssist } from "../../ai/AiAssist";
import { STYLES, keysIn, loadLibrary, resolveCitations, type Style } from "./library";
import { aiStatement, checkOriginality, type Hit } from "./originality";
import { readLog } from "../../ai/AiAssist";

// The manuscript writer. Pick a study type; each section gives guidance, starter sentences
// with [blanks] to fill, a word target and the reporting-guideline items it should cover.
// The draft stays in this browser. Exports are built here: Word, Markdown, or print to PDF.

const STORE = "nduvex-manuscript-v1";

type Draft = { tpl: string; limit: number; text: Record<string, string>; ticks: Record<string, boolean>; at: string; style: Style; ai: string[] };
const BLANK: Draft = { tpl: TEMPLATES[0].key, limit: 3500, text: {}, ticks: {}, at: "title", style: "vancouver", ai: [] };

/** Keep only well-formed values from a stored or opened draft. */
function clean(v: unknown): Draft {
  const o = (v && typeof v === "object" ? v : {}) as Partial<Draft>;
  const tpl = TEMPLATES.some((t) => t.key === o.tpl) ? (o.tpl as string) : BLANK.tpl;
  const text: Record<string, string> = {};
  if (o.text && typeof o.text === "object") for (const [k, x] of Object.entries(o.text)) if (typeof x === "string" && /^[a-z]+$/.test(k)) text[k] = x.slice(0, 200_000);
  const ticks: Record<string, boolean> = {};
  if (o.ticks && typeof o.ticks === "object") for (const [k, x] of Object.entries(o.ticks)) if (x === true && /^[a-z-]+:[0-9a-z]+$/.test(k)) ticks[k] = true;
  return { tpl, text, ticks, limit: LIMITS.includes(o.limit as number) ? (o.limit as number) : BLANK.limit, at: typeof o.at === "string" ? o.at : "title", style: STYLES.some((x) => x.key === o.style) ? (o.style as Style) : BLANK.style, ai: Array.isArray(o.ai) ? o.ai.filter((x): x is string => typeof x === "string").slice(-200).map((x) => x.slice(0, 8000)) : [] };
}
/** Add text to a section of the saved draft: the first Results section unless another is named. */
export function appendToManuscript(text: string, section?: string, fromAi = true) {
  const d = load();
  const t = TEMPLATES.find((x) => x.key === d.tpl) ?? TEMPLATES[0];
  const sec = t.sections.find((s) => s.key === section) ?? t.sections.find((s) => s.group === "Results" && s.key !== "flow") ?? t.sections.find((s) => s.group === "Results") ?? t.sections.find((s) => s.key === "introduction") ?? t.sections[0];
  const prev = (d.text[sec.key] ?? "").trimEnd();
  const next: Draft = { ...d, at: sec.key, text: { ...d.text, [sec.key]: (prev ? `${prev}\n` : "") + text.trim() }, ai: fromAi ? [...d.ai, text.trim()].slice(-200) : d.ai };
  try { localStorage.setItem(STORE, JSON.stringify(next)); } catch { /* storage full or blocked */ }
}

function load(): Draft {
  try { const s = localStorage.getItem(STORE); return s ? clean(JSON.parse(s)) : BLANK; } catch { return BLANK; }
}

const CITE = /^\[(\d+([,–-]\s*\d+)*|@[a-z0-9]+(\s*[;,]\s*@[a-z0-9]+)*)\]$/;
const words = (s: string) => (s.match(/\S+/g) ?? []).length;
const blanks = (s: string) => (s.match(/\[[^\]\n]*\]/g) ?? []).filter((b) => !CITE.test(b)).length;
const longOnes = (s: string) => s.split(/(?<=[.!?])\s+/).filter((x) => words(x) > 35).length;
const NOT_MAIN = new Set(["title", "abstract", "declarations", "references"]);

/** Headings and paragraphs for every export. */
function toBlocks(t: Template, raw: Record<string, string>, style: Style): Block[] {
  // Library citations ([@key]) become numbers or author–date, and their references lead the list.
  const keys = t.sections.filter((s) => s.key !== "references").map((s) => s.key);
  const r = resolveCitations(keys.map((k) => raw[k] ?? ""), loadLibrary(), style);
  const text: Record<string, string> = { ...raw };
  keys.forEach((k, i) => { text[k] = r.out[i]; });
  if (r.refs.length) text.references = [...r.refs, ...(raw.references ?? "").split("\n")].join("\n");
  const refKind = STYLES.find((x) => x.key === style)!.numbered ? "ref" : "refu";
  const out: Block[] = [{ kind: "title", text: (text.title ?? "").trim() || "[Title]" }];
  let group: string | undefined;
  for (const s of t.sections) {
    if (s.key === "title") continue;
    const body = (text[s.key] ?? "").split("\n").map((x) => x.trim()).filter(Boolean);
    if (s.group && s.group !== group) out.push({ kind: "h1", text: s.group });
    group = s.group;
    out.push({ kind: s.group ? "h2" : "h1", text: s.title });
    for (const p of body) out.push({ kind: s.key === "references" ? refKind : "p", text: s.key === "references" ? p.replace(/^\d+[.)]\s*/, "") : p });
  }
  return out;
}
function toMarkdown(b: Block[]): string {
  let n = 0;
  return b.map((x) => (x.kind === "title" ? `# ${x.text}` : x.kind === "h1" ? `## ${x.text}` : x.kind === "h2" ? `### ${x.text}` : x.kind === "ref" ? `${++n}. ${x.text}` : x.text)).join("\n\n") + "\n";
}
function download(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
const fileName = (title: string) => (title.replace(/\[[^\]]*\]/g, "").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 60) || "manuscript").toLowerCase();

export function ManuscriptWriter() {
  const [d, setD] = useState<Draft>(load);
  const [all, setAll] = useState(false);
  const [flash, setFlash] = useState("");
  const [undo, setUndo] = useState<{ key: string; text: string } | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const [library, setLibrary] = useState(loadLibrary);
  const [citing, setCiting] = useState(false);
  const [find, setFind] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const t = TEMPLATES.find((x) => x.key === d.tpl) ?? TEMPLATES[0];
  const sec: Section = t.sections.find((s) => s.key === d.at) ?? t.sections[0];
  const value = d.text[sec.key] ?? "";

  useEffect(() => {
    const id = setTimeout(() => { try { localStorage.setItem(STORE, JSON.stringify(d)); } catch { /* storage full or blocked */ } }, 400);
    return () => clearTimeout(id);
  }, [d]);

  const setText = (v: string) => setD((x) => ({ ...x, text: { ...x.text, [sec.key]: v } }));
  const tick = (id: string, on: boolean) => setD((x) => {
    const ticks = { ...x.ticks };
    if (on) ticks[`${t.key}:${id}`] = true; else delete ticks[`${t.key}:${id}`];
    return { ...x, ticks };
  });
  const fromAi = (r: string) => setD((x) => ({ ...x, ai: [...x.ai, r.trim()].slice(-200) }));
  const check = () => setHits(checkOriginality(t.sections.filter((s) => s.key !== "references").map((s) => ({ title: s.title, text: d.text[s.key] ?? "" })), loadLibrary(), d.ai));
  const note = (m: string) => { setFlash(m); setTimeout(() => setFlash(""), 1800); };

  const stats = useMemo(() => {
    const main = t.sections.filter((s) => !NOT_MAIN.has(s.key)).reduce((a, s) => a + words(d.text[s.key] ?? ""), 0);
    const left = t.sections.reduce((a, s) => a + blanks(d.text[s.key] ?? ""), 0);
    const done = t.items.filter((i) => d.ticks[`${t.key}:${i.id}`]).length;
    const refs = (d.text.references ?? "").split("\n").filter((x) => x.trim()).length;
    const cited = Math.max(0, ...t.sections.filter((s) => s.key !== "references").flatMap((s) => [...(d.text[s.key] ?? "").matchAll(/\[(\d+(?:[,–-]\s*\d+)*)\]/g)].flatMap((m) => m[1].split(/[,–-]/).map((n) => Number(n.trim())))));
    const lib = new Set(library.map((p) => p.key));
    const used = [...new Set(t.sections.flatMap((s) => keysIn(d.text[s.key] ?? "")))];
    const unknown = used.filter((k) => !lib.has(k));
    return { main, left, done, refs, cited, keyed: used.length - unknown.length, unknown };
  }, [d, t, library]);

  // Put a starter sentence in, then select its first blank.
  const insert = (s: string) => {
    const el = area.current;
    // Add to the end of the paragraph the cursor is in, so a sentence never lands inside another.
    const nl = el ? value.indexOf("\n", el.selectionEnd) : -1;
    const at = el && el.selectionEnd > 0 ? (nl < 0 ? value.length : nl) : value.length;
    const before = value.slice(0, at), after = value.slice(at);
    const pad = before && !/\s$/.test(before) ? " " : "";
    const next = before + pad + s + (after && !/^\s/.test(after) ? " " : "") + after;
    setText(next);
    requestAnimationFrame(() => {
      if (!el) return;
      const start = before.length + pad.length, m = /\[[^\]\n]*\]/.exec(s);
      el.focus();
      if (m) el.setSelectionRange(start + m.index, start + m.index + m[0].length);
      else el.setSelectionRange(start + s.length, start + s.length);
    });
  };
  // Put a library citation at the cursor, joining it to a citation right before it: [@a] + b = [@a; @b].
  const cite = (key: string) => {
    const el = area.current;
    const at = el ? el.selectionEnd : value.length;
    const before = value.slice(0, at), after = value.slice(at);
    const prev = /\[@[^\]]*\]$/.exec(before);
    const next = prev ? `${before.slice(0, -1)}; @${key}]${after}` : `${before}${before && !/\s$/.test(before) ? " " : ""}[@${key}]${after}`;
    setText(next);
    setCiting(false);
    requestAnimationFrame(() => { if (!el) return; const pos = next.length - after.length; el.focus(); el.setSelectionRange(pos, pos); });
  };
  // Select the next [blank] after the cursor, wrapping round to the start.
  const nextBlank = () => {
    const el = area.current;
    if (!el) return;
    const re = /\[[^\]\n]*\]/g;
    const found: [number, number][] = [];
    for (let m = re.exec(value); m; m = re.exec(value)) if (!CITE.test(m[0])) found.push([m.index, m.index + m[0].length]);
    if (!found.length) { note("No blanks left in this section"); return; }
    const hit = found.find(([a]) => a >= el.selectionEnd) ?? found[0];
    el.focus();
    el.setSelectionRange(hit[0], hit[1]);
  };

  const blocks = () => toBlocks(t, d.text, d.style);
  const exportDocx = () => { download(docx(blocks()), `${fileName(d.text.title ?? "")}.docx`); note("Word file saved"); };
  const exportMd = () => { download(new Blob([toMarkdown(blocks())], { type: "text/markdown" }), `${fileName(d.text.title ?? "")}.md`); note("Markdown saved"); };
  const exportJson = () => { download(new Blob([JSON.stringify(d, null, 2)], { type: "application/json" }), "manuscript.nduvex.json"); note("Draft file saved"); };
  const importJson = (f: File | undefined) => { f?.text().then((x) => { try { setD(clean(JSON.parse(x))); note("Draft opened"); } catch { note("That is not a manuscript file"); } }); };

  const status = (s: Section) => {
    const v = d.text[s.key] ?? "";
    if (!v.trim()) return "empty";
    if (blanks(v) || s.items.some((i) => !d.ticks[`${t.key}:${i}`])) return "going";
    return "done";
  };
  const secItems = t.items.filter((i) => sec.items.includes(i.id));
  const shownItems = all ? t.items : secItems;
  const w = words(value), b = blanks(value), long = longOnes(value);
  const pct = d.limit ? Math.min(100, (100 * stats.main) / d.limit) : 0;

  return (
    <div>
      <div className="card shadow-sm mb-3">
        <div className="card-body">
          <div className="row g-3 align-items-end">
            <div className="col-md-5">
              <label className="form-label small fw-semibold mb-1" htmlFor="ms-tpl">Paper type</label>
              <select id="ms-tpl" className="form-select" value={d.tpl} onChange={(e) => setD((x) => ({ ...x, tpl: e.target.value }))}>
                {FAMILIES.map((f) => (
                  <optgroup key={f} label={f}>
                    {TEMPLATES.filter((x) => x.family === f).map((x) => <option key={x.key} value={x.key}>{x.name} ({x.guideline})</option>)}
                  </optgroup>
                ))}
              </select>
            </div>
            <div className="col-6 col-md-3">
              <label className="form-label small fw-semibold mb-1" htmlFor="ms-limit">Journal word limit</label>
              <select id="ms-limit" className="form-select" value={d.limit} onChange={(e) => setD((x) => ({ ...x, limit: Number(e.target.value) }))}>
                {LIMITS.map((l) => <option key={l} value={l}>{l ? `${l.toLocaleString("en-GB")} words` : "No limit"}</option>)}
              </select>
            </div>
            <div className="col-6 col-md-4">
              <div className="d-flex justify-content-between small mb-1"><span className="fw-semibold">Main text</span><span className="text-body-secondary">{stats.main.toLocaleString("en-GB")}{d.limit ? ` / ${d.limit.toLocaleString("en-GB")}` : ""} words</span></div>
              <div className="progress" role="progressbar" aria-label="Words used of the journal limit" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} style={{ height: 8 }}>
                <motion.div className={`progress-bar${stats.main > d.limit && d.limit ? " bg-danger" : ""}`} animate={{ width: `${d.limit ? pct : 0}%` }} transition={{ type: "spring", stiffness: 120, damping: 20 }} />
              </div>
            </div>
          </div>
          <div className="d-flex flex-wrap gap-2 mt-3 align-items-center">
            <span className="badge rounded-pill text-bg-light border"><i className="bi bi-ui-checks me-1" />{stats.done} of {t.items.length} {t.guideline} items</span>
            <span className={`badge rounded-pill border ${stats.left ? "text-bg-warning" : "text-bg-light"}`}><i className="bi bi-input-cursor-text me-1" />{stats.left} blanks to fill</span>
            {stats.keyed > 0 && <span className="badge rounded-pill text-bg-light border"><i className="bi bi-journal-bookmark me-1" />{stats.keyed} library paper{stats.keyed > 1 ? "s" : ""} cited</span>}
            {stats.unknown.length > 0 && <span className="badge rounded-pill text-bg-danger"><i className="bi bi-exclamation-triangle me-1" />Not in your library: {stats.unknown.map((k) => `@${k}`).join(", ")}</span>}
            {stats.cited > stats.refs && <span className="badge rounded-pill text-bg-danger"><i className="bi bi-exclamation-triangle me-1" />Text cites [{stats.cited}] but there are {stats.refs} references</span>}
            <div className="ms-auto d-flex flex-wrap gap-2 align-items-center">
              <label className="visually-hidden" htmlFor="ms-style">Citation style</label>
              <select id="ms-style" className="form-select form-select-sm w-auto" title="Citation style for papers cited from your library" value={d.style} onChange={(e) => setD((x) => ({ ...x, style: e.target.value as Style }))}>
                {STYLES.map((x) => <option key={x.key} value={x.key}>{x.name}</option>)}
              </select>
              <button type="button" className="btn btn-outline-primary btn-sm" aria-expanded={!!hits} onClick={() => (hits ? setHits(null) : check())}><i className="bi bi-shield-check me-1" />Check originality</button>
              <button type="button" className="btn btn-primary btn-sm" onClick={exportDocx}><i className="bi bi-file-earmark-word me-1" />Word</button>
              <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => window.print()}><i className="bi bi-printer me-1" />Print or PDF</button>
              <button type="button" className="btn btn-outline-secondary btn-sm" onClick={exportMd}><i className="bi bi-markdown me-1" />Markdown</button>
              <button type="button" className="btn btn-outline-secondary btn-sm" onClick={exportJson}><i className="bi bi-download me-1" />Save draft</button>
              <label className="btn btn-outline-secondary btn-sm mb-0"><i className="bi bi-folder2-open me-1" />Open draft
                <input type="file" hidden accept=".json,application/json" onChange={(e) => { importJson(e.target.files?.[0]); e.target.value = ""; }} />
              </label>
            </div>
          </div>
          <AnimatePresence>
            {hits && (
              <motion.div className="ms-orig mt-3" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}>
                <div className="d-flex flex-wrap align-items-center gap-2 mb-2">
                  <span className="fw-semibold small"><i className="bi bi-shield-check me-1" />Originality check</span>
                  <span className={`badge rounded-pill ${hits.some((h) => h.kind === "library") ? "text-bg-danger" : "text-bg-success"}`}>{hits.filter((h) => h.kind === "library").length} sentence{hits.filter((h) => h.kind === "library").length === 1 ? "" : "s"} close to a paper</span>
                  <span className={`badge rounded-pill ${hits.some((h) => h.kind === "ai") ? "text-bg-warning" : "text-bg-success"}`}>{hits.filter((h) => h.kind === "ai").length} still in the AI draft's words</span>
                  <button type="button" className="btn btn-link btn-sm ms-auto" onClick={check}>Check again</button>
                </div>
                {hits.length === 0 ? <p className="small mb-2">Nothing found. No sentence shares eight or more words in a row with a paper in your library, and no AI text is left unchanged.</p> : (
                  <div className="list-group list-group-flush small mb-2 ms-orig-list">
                    {hits.map((h, k) => (
                      <button key={k} type="button" className="list-group-item list-group-item-action" onClick={() => { const s = t.sections.find((x) => x.title === h.section); if (s) setD((x) => ({ ...x, at: s.key })); }}>
                        <div className="d-flex gap-2"><span className={`badge ${h.kind === "library" ? "text-bg-danger" : "text-bg-warning"}`}>{Math.round(h.share * 100)}%</span><span className="text-body-secondary">{h.section}</span></div>
                        <div className="mt-1">{h.sentence}</div>
                        <div className="text-body-secondary mt-1">{h.kind === "library" ? `Shares wording with @${h.source?.key} (${h.source?.title}). ${h.cited ? "It is cited, but quote it in marks or put it in your own words." : "Rewrite it in your own words and cite the paper."}` : "Mostly the AI draft's wording. Rewrite it in your own voice, and declare AI use."}</div>
                      </button>
                    ))}
                  </div>
                )}
                <p className="small text-body-secondary mb-0">This compares your text with the abstracts in your library and with text added from NDUVEX AI, on this device. It cannot see the wider literature: the journal will run its own similarity check.</p>
              </motion.div>
            )}
          </AnimatePresence>
          <AnimatePresence>{flash && <motion.div className="small text-success mt-2" role="status" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}><i className="bi bi-check2 me-1" />{flash}</motion.div>}</AnimatePresence>
        </div>
      </div>

      <div className="row g-3">
        <div className="col-lg-3 d-none d-lg-block">
          <nav className="list-group ms-nav shadow-sm" aria-label="Manuscript sections">
            {t.sections.map((s, k) => {
              const st = status(s);
              const head = s.group && s.group !== t.sections[k - 1]?.group;
              return (
                <div key={s.key}>
                  {head && <div className="list-group-item small text-uppercase fw-semibold text-body-secondary py-1 bg-body-tertiary">{s.group}</div>}
                  <button type="button" className={`list-group-item list-group-item-action d-flex align-items-center gap-2${s.key === sec.key ? " active" : ""}${s.group ? " ps-4" : ""}`} aria-current={s.key === sec.key} onClick={() => setD((x) => ({ ...x, at: s.key }))}>
                    <span className={`ms-dot ${st}`} aria-label={st === "done" ? "Done" : st === "going" ? "In progress" : "Not started"} />
                    <span className="flex-grow-1 small">{s.title}</span>
                    <span className="small opacity-75">{words(d.text[s.key] ?? "") || ""}</span>
                  </button>
                </div>
              );
            })}
          </nav>
        </div>

        <div className="col-lg-6">
          <div className="d-lg-none mb-2">
            <label className="visually-hidden" htmlFor="ms-sec">Section</label>
            <select id="ms-sec" className="form-select" value={sec.key} onChange={(e) => setD((x) => ({ ...x, at: e.target.value }))}>
              {t.sections.map((s) => <option key={s.key} value={s.key}>{s.group ? `${s.group} · ` : ""}{s.title}</option>)}
            </select>
          </div>
          <AnimatePresence mode="wait" initial={false}>
            <motion.div key={`${t.key}-${sec.key}`} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.22, ease: [0.2, 0.8, 0.2, 1] }}>
              <div className="card shadow-sm">
                <div className="card-body">
                  <div className="d-flex align-items-baseline gap-2 mb-1">
                    {sec.group && <span className="small text-uppercase fw-semibold text-body-secondary">{sec.group}</span>}
                    <h2 className="h5 fw-bold mb-0">{sec.title}</h2>
                    {sec.target > 0 && <span className="ms-auto small text-body-secondary">about {sec.target} words</span>}
                  </div>
                  <p className="small text-body-secondary mb-3">{sec.guide}</p>

                  <div className="small fw-semibold mb-2">Starter sentences <span className="fw-normal text-body-secondary">· tap to add one, then fill the blanks in your own words</span></div>
                  <div className="d-flex flex-column gap-2 mb-3">
                    {sec.starters.map((s, k) => (
                      <motion.button key={k} type="button" className="ms-starter text-start" onClick={() => insert(s)} whileTap={{ scale: 0.98 }}>
                        <i className="bi bi-plus-circle me-2 text-primary" />{s.split(/(\[[^\]]*\])/).map((p, j) => (p.startsWith("[") ? <mark key={j}>{p}</mark> : p))}
                      </motion.button>
                    ))}
                  </div>

                  <label className="visually-hidden" htmlFor="ms-text">{sec.title} text</label>
                  <textarea id="ms-text" ref={area} className="form-control ms-text" rows={sec.key === "title" ? 3 : 14} value={value} onChange={(e) => setText(e.target.value)}
                    placeholder={sec.key === "references" ? "One reference per line. Papers you cite from your library are added for you when you export." : "Write here, or insert a starter sentence above. Press Next blank to jump to the next [blank]."} />
                  <div className="d-flex flex-wrap gap-2 align-items-center mt-2 small">
                    {undo?.key === sec.key && <button type="button" className="btn btn-outline-warning btn-sm" onClick={() => { setText(undo.text); setUndo(null); note("AI change undone"); }}><i className="bi bi-arrow-counterclockwise me-1" />Undo AI change</button>}
                    {sec.key === "declarations" && <button type="button" className="btn btn-outline-primary btn-sm" onClick={() => { setText(`${value.trimEnd()}${value.trim() ? "\n" : ""}${aiStatement(readLog())}`); note("AI-use statement added: check it matches what you did"); }}><i className="bi bi-robot me-1" />Add AI-use statement</button>}
                    <button type="button" className="btn btn-outline-primary btn-sm" onClick={nextBlank} disabled={!b}><i className="bi bi-arrow-right-square me-1" />Next blank</button>
                    {sec.key !== "references" && sec.key !== "title" && <button type="button" className="btn btn-outline-primary btn-sm" aria-expanded={citing} onClick={() => { setLibrary(loadLibrary()); setCiting((x) => !x); }}><i className="bi bi-quote me-1" />Cite</button>}
                    <span className="ms-auto">
                      <span className={sec.target && w > sec.target * 1.3 ? "text-danger" : "text-body-secondary"}>{w} words</span>
                      {b > 0 && <span className="text-warning-emphasis"> · {b} blank{b > 1 ? "s" : ""}</span>}
                      {long > 0 && <span className="text-warning-emphasis"> · {long} long sentence{long > 1 ? "s" : ""} (over 35 words)</span>}
                    </span>
                  </div>
                  <AnimatePresence>
                    {citing && (
                      <motion.div className="ms-cite card mt-2" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}>
                        <div className="card-body p-2">
                          {library.length === 0 ? (
                            <p className="small text-body-secondary mb-0">Your library is empty. Open the Library tab, search for papers you have read, and save them. Then cite them here.</p>
                          ) : (
                            <>
                              <label className="visually-hidden" htmlFor="ms-find">Find a paper to cite</label>
                              <input id="ms-find" className="form-control form-control-sm mb-2" placeholder="Find by author, title or year" value={find} onChange={(e) => setFind(e.target.value)} autoFocus />
                              <div className="list-group list-group-flush ms-cite-list">
                                {library.filter((p) => !find.trim() || `${p.key} ${p.title} ${p.authors.map((a) => a.family).join(" ")} ${p.year}`.toLowerCase().includes(find.trim().toLowerCase())).slice(0, 40).map((p) => (
                                  <button key={p.id} type="button" className="list-group-item list-group-item-action small py-1" onClick={() => cite(p.key)}>
                                    <span className="badge text-bg-light border me-2">@{p.key}</span>{p.authors[0]?.family ?? p.group ?? ""} {p.year} · {p.title}
                                  </button>
                                ))}
                              </div>
                            </>
                          )}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                  {sec.key !== "references" && (
                    <AiAssist key={`${t.key}-${sec.key}`} studio="Research" label={value.trim() ? "Improve this section with AI" : "Draft this section with AI"} task={`${value.trim() ? "improve" : "draft"} ${sec.title}`}
                      system={`Help write the "${sec.title}" section of a ${t.name.toLowerCase()} reported to ${t.guideline}. ${value.trim() ? "Revise the researcher's text for clarity, order and journal style. Keep every number, fact and citation (including [@key] citations) exactly as given, keep their [blanks], and add a [blank] where a checklist item below is not yet covered." : "Draft the section from the researcher's notes and results. Where something is unknown, leave a [blank]."} Aim for about ${sec.target || 150} words. Return only the section text.`}
                      build={() => [`Section: ${sec.title}${sec.group ? ` (${sec.group})` : ""}`, `Guidance: ${sec.guide}`, secItems.length ? `Checklist items to cover:\n${secItems.map((i) => `- ${i.id}. ${i.text}`).join("\n")}` : "", `My text so far:\n${value.trim() || "[nothing yet: add your notes or results here before sending]"}`].filter(Boolean).join("\n\n")}
                      uses={[
                        { label: "Replace my text", icon: "bi-arrow-left-right", run: (r) => { setUndo({ key: sec.key, text: value }); setText(r.trim()); fromAi(r); } },
                        { label: "Add below", icon: "bi-plus-lg", run: (r) => { setUndo({ key: sec.key, text: value }); setText(value.trim() ? `${value.trimEnd()}\n${r.trim()}` : r.trim()); fromAi(r); } },
                      ]} />
                  )}
                </div>
              </div>
            </motion.div>
          </AnimatePresence>
        </div>

        <div className="col-lg-3">
          <div className="card shadow-sm">
            <div className="card-header d-flex align-items-center">
              <span className="fw-semibold small"><i className="bi bi-ui-checks me-1" />{t.guideline} checklist</span>
              <div className="form-check form-switch ms-auto mb-0 small">
                <input id="ms-all" className="form-check-input" type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />
                <label className="form-check-label" htmlFor="ms-all">All</label>
              </div>
            </div>
            <div className="card-body ms-check">
              {shownItems.length === 0 && <p className="small text-body-secondary mb-0">No checklist items belong to this section. Switch on All to see the whole list.</p>}
              {shownItems.map((i) => (
                <div className="form-check small mb-2" key={i.id}>
                  <input id={`ms-i-${i.id}`} className="form-check-input" type="checkbox" checked={!!d.ticks[`${t.key}:${i.id}`]} onChange={(e) => tick(i.id, e.target.checked)} />
                  <label className="form-check-label" htmlFor={`ms-i-${i.id}`}><b>{i.id}.</b> {i.text}</label>
                </div>
              ))}
              <p className="small text-body-secondary mt-3 mb-0">Items paraphrased from {t.cite} Read the full checklist before you submit.</p>
            </div>
          </div>
          <p className="small text-body-secondary mt-2 mb-0"><i className="bi bi-lock-fill me-1" />Your draft stays in this browser. Starter sentences are scaffolds: rewrite them in your own words, and cite only sources you have read.</p>
        </div>
      </div>
      {createPortal(<Paper blocks={blocks()} />, document.body)}
    </div>
  );
}

/** The printed manuscript: double-spaced, numbered references, blanks shown. */
function Paper({ blocks }: { blocks: Block[] }) {
  const refs = blocks.filter((b) => b.kind === "ref");
  return (
    <div className="ms-print" aria-hidden="true">
      <style>{"@page{size:A4;margin:22mm 20mm}"}</style>
      {blocks.map((b, k) => {
        if (b.kind === "title") return <h1 key={k}>{b.text}</h1>;
        if (b.kind === "h1") return <h2 key={k}>{b.text}</h2>;
        if (b.kind === "h2") return <h3 key={k}>{b.text}</h3>;
        if (b.kind === "ref") return k === blocks.findIndex((x) => x.kind === "ref") ? <ol key={k}>{refs.map((r, j) => <li key={j}>{r.text}</li>)}</ol> : null;
        if (b.kind === "refu") return <p key={k} className="ms-refu">{b.text}</p>;
        return <p key={k}>{b.text}</p>;
      })}
    </div>
  );
}
