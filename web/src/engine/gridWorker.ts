/// <reference lib="webworker" />
// Spreadsheet view support. Builds an index of where each row starts in the
// file (one pass, quote-aware), then reads only the rows on screen with
// File.slice. Nothing is uploaded and the whole file is never held in memory.

declare const self: DedicatedWorkerGlobalScope;

export type GridIn =
  | { type: "index"; file: File; delimiter: string }
  | { type: "rows"; id: number; start: number; count: number };
export type GridOut =
  | { type: "indexing"; done: number; total: number }
  | { type: "ready"; rows: number; header: string[] }
  | { type: "rows"; id: number; start: number; rows: string[][] }
  | { type: "error"; message: string };

let file: File | null = null;
let delim = ",";
let offs = new Float64Array(1 << 16);
let lines = 0;
const post = (m: GridOut) => self.postMessage(m);

function push(o: number) {
  if (lines === offs.length) { const n = new Float64Array(offs.length * 2); n.set(offs); offs = n; }
  offs[lines++] = o;
}

/** Parse delimited text into rows of fields (RFC 4180 quoting). */
function parse(text: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [];
  let f = "";
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; }
      else f += c;
    } else if (c === '"' && f === "") q = true;
    else if (c === delim) { row.push(f); f = ""; }
    else if (c === "\n") { row.push(f.endsWith("\r") ? f.slice(0, -1) : f); out.push(row); row = []; f = ""; }
    else f += c;
  }
  if (f !== "" || row.length) { row.push(f.endsWith("\r") ? f.slice(0, -1) : f); out.push(row); }
  return out;
}

async function index(f: File) {
  file = f; lines = 0; push(0);
  const QUOTE = 34, NL = 10, CHUNK = 8 << 20;
  let inQ = false;
  let last = 0;
  for (let base = 0; base < f.size; base += CHUNK) {
    const buf = new Uint8Array(await f.slice(base, Math.min(f.size, base + CHUNK)).arrayBuffer());
    for (let i = 0; i < buf.length; i++) {
      const b = buf[i];
      if (b === QUOTE) inQ = !inQ;
      else if (b === NL && !inQ && base + i + 1 < f.size) push(base + i + 1);
    }
    const now = performance.now();
    if (now - last > 60) { post({ type: "indexing", done: base + buf.length, total: f.size }); last = now; }
  }
  const header = await read(0, 1);
  post({ type: "ready", rows: Math.max(0, lines - 1), header: header[0] ?? [] });
}

async function read(line: number, count: number): Promise<string[][]> {
  if (!file || line >= lines) return [];
  const end = Math.min(lines, line + count);
  const a = offs[line];
  const b = end < lines ? offs[end] : file.size;
  let text = await file.slice(a, b).text();
  if (line === 0 && text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  return parse(text).slice(0, end - line);
}

self.onmessage = async (e: MessageEvent<GridIn>) => {
  try {
    const m = e.data;
    if (m.type === "index") { delim = m.delimiter; await index(m.file); }
    else post({ type: "rows", id: m.id, start: m.start, rows: await read(m.start + 1, m.count) });
  } catch (err) {
    post({ type: "error", message: err instanceof Error ? err.message : String(err) });
  }
};
