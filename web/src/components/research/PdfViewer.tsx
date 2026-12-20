import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import { closePdf, getFile, isPdf, openPdf, pdfjs, sizeText, type Stored } from "./files";
import type { Paper } from "./library";

// A reader for a paper's own file. PDFs are drawn here with pdf.js, page by page as they scroll
// into view, with selectable text so a passage can be quoted into the paper's notes.

type Props = { paper: Paper; onClose: () => void; onNotes: (notes: string) => void };

export function PdfViewer({ paper, onClose, onNotes }: Props) {
  const [file, setFile] = useState<Stored | null>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [err, setErr] = useState("");
  const [size, setSize] = useState<{ w: number; h: number }[]>([]);
  const [zoom, setZoom] = useState<number | "fit">("fit");
  const [width, setWidth] = useState(800);
  const [page, setPage] = useState(1);
  const [find, setFind] = useState("");
  const [hit, setHit] = useState(-1);
  const [notes, setNotes] = useState(paper.notes ?? "");
  const [side, setSide] = useState(() => window.innerWidth >= 992);
  const [url, setUrl] = useState("");
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true, d: PDFDocumentProxy | null = null;
    getFile(paper.id).then(async (f) => {
      if (!live) return;
      if (!f) { setErr("The file is not on this device. It may have been added on another device, or cleared by the browser."); return; }
      setFile(f);
      setUrl(URL.createObjectURL(f.blob));
      if (!isPdf(f)) return;
      d = await openPdf(await f.blob.arrayBuffer());
      if (!live) { closePdf(d); return; }
      const sizes: { w: number; h: number }[] = [];
      const first = (await d.getPage(1)).getViewport({ scale: 1 });
      for (let i = 1; i <= d.numPages; i++) sizes.push({ w: first.width, h: first.height });
      setSize(sizes);
      setDoc(d);
      // Real sizes for pages that differ from the first (landscape tables, inserts).
      for (let i = 2; i <= d.numPages && live; i++) {
        const v = (await d.getPage(i)).getViewport({ scale: 1 });
        if (Math.abs(v.width - first.width) > 1 || Math.abs(v.height - first.height) > 1) setSize((s) => s.map((x, k) => (k === i - 1 ? { w: v.width, h: v.height } : x)));
      }
    }).catch(() => { if (live) setErr("This PDF could not be opened. It may be damaged or protected with a password."); });
    return () => { live = false; if (d) closePdf(d); };
  }, [paper.id]);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [doc]);
  // Esc closes; the notes are saved as they are typed.
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    addEventListener("keydown", k);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { removeEventListener("keydown", k); document.body.style.overflow = prev; };
  }, [onClose]);
  useEffect(() => { const t = setTimeout(() => { if (notes !== (paper.notes ?? "")) onNotes(notes); }, 500); return () => clearTimeout(t); }, [notes]); // eslint-disable-line react-hooks/exhaustive-deps

  const scale = zoom === "fit" ? Math.max(0.3, Math.min(3, (width - 24) / (size[0]?.w || 600))) : zoom;
  const pagesText = (file?.text ?? "").split("\n\f\n");
  const q = find.trim().toLowerCase();
  const hits = q.length > 1 ? pagesText.map((t, i) => (t.toLowerCase().includes(q) ? i + 1 : 0)).filter(Boolean) : [];
  const go = (n: number) => {
    const el = scroller.current?.querySelector(`[data-page="${n}"]`);
    el?.scrollIntoView({ block: "start" });
  };
  const quote = () => {
    const s = window.getSelection();
    const text = s?.toString().replace(/\s+/g, " ").trim();
    if (!text) return;
    const at = (s?.anchorNode instanceof Element ? s.anchorNode : s?.anchorNode?.parentElement)?.closest("[data-page]")?.getAttribute("data-page");
    setNotes((n) => `${n.trimEnd()}${n.trim() ? "\n\n" : ""}"${text}"${at ? ` (p. ${at})` : ""}\n`);
    s?.removeAllRanges();
    setSide(true);
  };

  return (
    <motion.div className="pdf-shell" role="dialog" aria-modal="true" aria-label={`Reading ${paper.title}`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <div className="pdf-bar d-flex flex-wrap align-items-center gap-2 px-2 py-1">
        <button type="button" className="btn btn-sm btn-light" onClick={onClose} aria-label="Close the reader"><i className="bi bi-x-lg" /></button>
        <div className="small text-truncate flex-grow-1 text-white fw-semibold d-none d-md-block" style={{ minWidth: 120 }} title={paper.title}>{paper.title}</div>
        <div className="flex-grow-1 d-md-none" />
        {doc && <>
          <div className="btn-group btn-group-sm" role="group" aria-label="Pages">
            <button type="button" className="btn btn-light" disabled={page <= 1} onClick={() => go(page - 1)} aria-label="Previous page"><i className="bi bi-chevron-up" /></button>
            <span className="btn btn-light disabled small">{page} / {doc.numPages}</span>
            <button type="button" className="btn btn-light" disabled={page >= doc.numPages} onClick={() => go(page + 1)} aria-label="Next page"><i className="bi bi-chevron-down" /></button>
          </div>
          <div className="btn-group btn-group-sm" role="group" aria-label="Zoom">
            <button type="button" className="btn btn-light" onClick={() => setZoom(Math.max(0.4, +(scale - 0.2).toFixed(1)))} aria-label="Zoom out"><i className="bi bi-zoom-out" /></button>
            <button type="button" className={`btn btn-light${zoom === "fit" ? " active" : ""}`} onClick={() => setZoom("fit")}>Fit</button>
            <button type="button" className="btn btn-light" onClick={() => setZoom(Math.min(3, +(scale + 0.2).toFixed(1)))} aria-label="Zoom in"><i className="bi bi-zoom-in" /></button>
          </div>
          <div className="input-group input-group-sm pdf-find">
            <input className="form-control" placeholder="Find in paper" aria-label="Find in paper" value={find} onChange={(e) => { setFind(e.target.value); setHit(-1); }}
              onKeyDown={(e) => { if (e.key === "Enter" && hits.length) { const n = hit < 0 ? 0 : (hit + (e.shiftKey ? hits.length - 1 : 1)) % hits.length; setHit(n); go(hits[n]); } }} />
            <span className="input-group-text">{q.length > 1 ? (hits.length ? (hit < 0 ? `${hits.length} page${hits.length > 1 ? "s" : ""}` : `p. ${hits[hit % hits.length]} · ${hit % hits.length + 1}/${hits.length}`) : "none") : <i className="bi bi-search" />}</span>
          </div>
          <button type="button" className="btn btn-sm btn-warning" onClick={quote} title="Select text in the page, then press this to copy it into your notes with the page number"><i className="bi bi-quote me-1" />Quote<span className="d-none d-sm-inline"> to notes</span></button>
        </>}
        {url && <a className="btn btn-sm btn-light" href={url} download={file?.name} title="Save a copy"><i className="bi bi-download" /></a>}
        <button type="button" className={`btn btn-sm ${side ? "btn-primary" : "btn-light"}`} onClick={() => setSide((x) => !x)} aria-pressed={side}><i className="bi bi-journal-text me-1" />Notes</button>
      </div>
      <div className="pdf-body">
        <div className="pdf-pages" ref={scroller} onScroll={(e) => {
          const top = e.currentTarget.scrollTop + 80;
          let acc = 0, n = 1;
          for (let i = 0; i < size.length; i++) { acc += size[i].h * scale + 12; if (acc > top) { n = i + 1; break; } }
          if (n !== page) setPage(n);
        }}>
          {err && <div className="alert alert-warning m-3">{err}</div>}
          {!err && file && !isPdf(file) && (
            <div className="card m-3"><div className="card-body">
              <p className="mb-2"><i className="bi bi-file-earmark me-1" />{file.name} · {sizeText(file.size)}</p>
              {file.type.startsWith("image/") && url && <img src={url} alt={file.name} className="img-fluid mb-2" />}
              <p className="small text-body-secondary mb-2">Only PDFs open inside NDUVEX. Save a copy to open this file in another app.</p>
              <a className="btn btn-primary btn-sm" href={url} download={file.name}><i className="bi bi-download me-1" />Save a copy</a>
            </div></div>
          )}
          {!err && !doc && (!file || isPdf(file)) && <div className="text-center text-white-50 p-5"><span className="spinner-border" aria-hidden="true" /><div className="small mt-2">Opening the PDF</div></div>}
          {doc && size.map((s, i) => <PdfPage key={i} doc={doc} n={i + 1} w={s.w * scale} h={s.h * scale} scale={scale} find={q} root={scroller} />)}
        </div>
        <AnimatePresence>
          {side && (
            <motion.aside className="pdf-notes" initial={{ x: 30, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 30, opacity: 0 }} transition={{ duration: 0.18 }}>
              <div className="d-flex align-items-center mb-2">
                <span className="fw-semibold small"><i className="bi bi-journal-text me-1" />My notes</span>
                <span className="small text-body-secondary ms-auto">saved on this device</span>
              </div>
              <label className="visually-hidden" htmlFor="pdf-notes">Notes on this paper</label>
              <textarea id="pdf-notes" className="form-control small flex-grow-1" value={notes} onChange={(e) => setNotes(e.target.value)}
                placeholder="What the paper found, its design and sample, its limits, and how it bears on your study. Select text in the page and press Quote to notes to keep a passage with its page number." />
              <p className="small text-body-secondary mt-2 mb-0">Your notes go with this paper when you write from your library, so the AI knows what you took from it. Quotes keep the page number for citing.</p>
            </motion.aside>
          )}
        </AnimatePresence>
      </div>
    </motion.div>
  );
}

/** One page: drawn when it comes near the screen, redrawn when the zoom changes. */
function PdfPage({ doc, n, w, h, scale, find, root }: { doc: PDFDocumentProxy; n: number; w: number; h: number; scale: number; find: string; root: React.RefObject<HTMLDivElement | null> }) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [drawn, setDrawn] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setNear(e.isIntersecting), { root: root.current, rootMargin: "800px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [root]);
  useEffect(() => {
    if (!near) return;
    let task: RenderTask | null = null, live = true;
    const t = setTimeout(async () => {
      const [m, page] = await Promise.all([pdfjs(), doc.getPage(n)]);
      if (!live || !canvas.current || !layer.current) return;
      const vp = page.getViewport({ scale });
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const c = canvas.current;
      c.width = Math.floor(vp.width * dpr);
      c.height = Math.floor(vp.height * dpr);
      task = page.render({ canvas: c, viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined });
      try { await task.promise; } catch { return; }
      if (!live) return;
      layer.current.replaceChildren();
      const tl = new m.TextLayer({ textContentSource: page.streamTextContent(), container: layer.current, viewport: vp });
      await tl.render().catch(() => undefined);
      if (live) setDrawn((x) => x + 1);
    }, 60);
    return () => { live = false; clearTimeout(t); task?.cancel(); };
  }, [near, scale, doc, n]);
  // Mark the words found on this page.
  useEffect(() => {
    const spans = layer.current?.querySelectorAll("span") ?? [];
    spans.forEach((s) => s.classList.toggle("pdf-hit", find.length > 1 && (s.textContent ?? "").toLowerCase().includes(find)));
  }, [find, drawn]);
  return (
    <div ref={box} className="pdf-page" data-page={n} style={{ width: w, height: h, ["--scale-factor" as string]: scale, ["--total-scale-factor" as string]: scale }}>
      <canvas ref={canvas} style={{ width: w, height: h }} aria-label={`Page ${n}`} />
      <div ref={layer} className="textLayer" />
    </div>
  );
}
