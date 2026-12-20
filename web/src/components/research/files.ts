// Files kept with library papers (PDFs, Word files, images), stored in this browser's IndexedDB.
// They never leave the device. PDF text is read here with pdf.js, loaded only when needed,
// to find a DOI and title for a new file and to let the library search inside papers.

import type { PDFDocumentProxy } from "pdfjs-dist";

const DB = "nduvex-files";
const STORE = "files";
export const MAX_FILE = 80_000_000;

export type Stored = { id: string; blob: Blob; name: string; type: string; size: number; text?: string; pages?: number; at: string };

let dbp: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  dbp ??= new Promise((ok, bad) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore(STORE, { keyPath: "id" }); };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => { dbp = null; bad(r.error ?? new Error("This browser blocked file storage.")); };
  });
  return dbp;
}
function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return db().then((d) => new Promise<T>((ok, bad) => {
    const t = d.transaction(STORE, mode);
    const r = fn(t.objectStore(STORE));
    t.oncomplete = () => ok(r.result);
    t.onerror = () => bad(t.error ?? new Error("File storage failed."));
    t.onabort = () => bad(t.error ?? new Error("File storage is full. Remove some files and try again."));
  }));
}
export const putFile = (f: Stored) => tx("readwrite", (s) => s.put(f)).then(() => undefined);
export const getFile = (id: string) => tx<Stored | undefined>("readonly", (s) => s.get(id));
export const deleteFile = (id: string) => tx("readwrite", (s) => s.delete(id)).then(() => undefined);
/** Paper id → the text of its file, for searching inside papers. */
export async function allText(): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const d = await db();
  return new Promise((ok) => {
    const r = d.transaction(STORE).objectStore(STORE).openCursor();
    r.onsuccess = () => {
      const c = r.result;
      if (!c) { ok(out); return; }
      const v = c.value as Stored;
      if (v.text) out.set(v.id, v.text.toLowerCase());
      c.continue();
    };
    r.onerror = () => ok(out);
  });
}
/** How much this site stores on the device, in bytes, and how much the browser allows. */
export async function usage(): Promise<{ used: number; quota: number } | null> {
  try { const e = await navigator.storage?.estimate?.(); return e ? { used: e.usage ?? 0, quota: e.quota ?? 0 } : null; } catch { return null; }
}
/** Ask the browser not to clear stored files when space runs low. */
export async function persist(): Promise<boolean> { try { return (await navigator.storage?.persist?.()) ?? false; } catch { return false; } }

export const sizeText = (n: number) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} kB`);
export const isPdf = (f: { type: string; name: string }) => f.type === "application/pdf" || /\.pdf$/i.test(f.name);

// ---------- pdf.js ----------

type PdfJs = typeof import("pdfjs-dist");
let lib: Promise<PdfJs> | null = null;
export function pdfjs(): Promise<PdfJs> {
  lib ??= Promise.all([import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url")]).then(([m, w]) => {
    m.GlobalWorkerOptions.workerSrc = w.default;
    return m;
  });
  return lib;
}
const tasks = new WeakMap<PDFDocumentProxy, { destroy: () => Promise<void> }>();
export async function openPdf(data: ArrayBuffer): Promise<PDFDocumentProxy> {
  const m = await pdfjs();
  const task = m.getDocument({ data: new Uint8Array(data), enableXfa: false, stopAtErrors: false });
  const doc = await task.promise;
  tasks.set(doc, task);
  return doc;
}
/** Free the worker's copy of a document. */
export const closePdf = (doc: PDFDocumentProxy) => { tasks.get(doc)?.destroy().catch(() => undefined); };
/** Plain text of each page, in reading order as pdf.js gives it. */
export async function pageText(doc: PDFDocumentProxy, n: number): Promise<string> {
  const page = await doc.getPage(n);
  const c = await page.getTextContent();
  let out = "";
  for (const it of c.items) if ("str" in it) out += it.str + (it.hasEOL ? "\n" : " ");
  return out.replace(/[ \t]+/g, " ");
}

const DOI = /\b(10\.\d{4,9}\/[^\s"<>]+)/i;
export function findDoi(text: string): string {
  const m = DOI.exec(text);
  return m ? m[1].replace(/[).,;\]]+$/, "").toLowerCase() : "";
}

export type PdfFacts = { pages: number; text: string; doi: string; title: string; authors: string; year: string };
/**
 * Read a PDF: the DOI (from metadata or the first pages), a title and authors from its metadata,
 * and the text of up to 80 pages for searching.
 */
export async function readPdf(data: ArrayBuffer): Promise<PdfFacts> {
  const doc = await openPdf(data);
  try {
    const meta = await doc.getMetadata().catch(() => null);
    const info = (meta?.info ?? {}) as { Title?: string; Author?: string; Subject?: string; CreationDate?: string };
    const xmp = meta?.metadata;
    const pages = doc.numPages;
    const texts: string[] = [];
    for (let i = 1; i <= Math.min(pages, 80); i++) texts.push(await pageText(doc, i).catch(() => ""));
    const text = texts.join("\n\f\n").slice(0, 600_000);
    const fromXmp = xmp?.get("prism:doi") || xmp?.get("dc:identifier") || "";
    const doi = findDoi(String(fromXmp)) || findDoi(info.Subject ?? "") || findDoi(texts.slice(0, 2).join("\n"));
    const metaTitle = (info.Title ?? xmp?.get("dc:title") ?? "").toString().trim();
    // Many PDFs carry a file name or a code as their title; keep it only if it reads like one.
    const title = metaTitle && metaTitle.split(/\s+/).length >= 4 && !/\.(docx?|pdf|tex)$/i.test(metaTitle) ? metaTitle : guessTitle(texts[0] ?? "");
    const year = (info.CreationDate ?? "").match(/(19|20)\d{2}/)?.[0] ?? "";
    return { pages, text, doi, title, authors: (info.Author ?? "").toString().trim(), year };
  } finally { closePdf(doc); }
}
/** The first line of the first page that looks like a title: several words, not a journal banner. */
function guessTitle(first: string): string {
  const lines = first.split("\n").map((l) => l.trim()).filter((l) => l.split(/\s+/).length >= 5 && l.length < 300);
  return lines.find((l) => !/(journal|volume|vol\.|issn|doi|copyright|received|accepted|http|www\.|©|open access|original article|research article)/i.test(l)) ?? "";
}
