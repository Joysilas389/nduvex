// The three language runtimes behind the Code studio. Each one starts the first time a cell
// in its language runs, downloads from this site only, and works on a private copy of the
// working dataset in the browser: `df` in Python and R, the table `data` in SQL.
import type { CellResult, Lang, Table } from "./types";
import { parseCsv } from "./csv";

export type Data = { key: string; file: File };
export interface Runtime {
  run(code: string, data: Data): Promise<CellResult>;
  /** The whole of a result table from the last run, as CSV. */
  csv(ref: number): Promise<string>;
  /** Stop the code that is running; the language starts afresh, so its variables are lost. */
  stop(): void;
}

const runtimeUrl = (dir: string) => new URL(`runtimes/${dir}/`, document.baseURI).href;
const fail = (t0: number, e: unknown, text = ""): CellResult => ({ ok: false, text, error: e instanceof Error ? e.message : String(e), tables: [], images: [], ms: performance.now() - t0 });

// ---------- Python (Pyodide in its own worker) ----------
class Python implements Runtime {
  private w: Worker | null = null;
  private seq = 0;
  private wait = new Map<number, { ok: (v: { result?: CellResult; csv?: string }) => void; no: (e: Error) => void }>();
  private sent = "";

  private worker(): Worker {
    if (this.w) return this.w;
    const w = new Worker(new URL("./pyWorker.ts", import.meta.url), { type: "module" });
    w.onmessage = (ev: MessageEvent<{ id: number; result?: CellResult; csv?: string; error?: string }>) => {
      const p = this.wait.get(ev.data.id);
      if (!p) return;
      this.wait.delete(ev.data.id);
      if (ev.data.error) p.no(new Error(ev.data.error));
      else p.ok(ev.data);
    };
    w.onerror = (ev) => { ev.preventDefault(); this.reject(new Error(ev.message || "Python stopped unexpectedly.")); this.w = null; this.sent = ""; };
    return (this.w = w);
  }
  private reject(e: Error) { for (const p of this.wait.values()) p.no(e); this.wait.clear(); }
  private call(msg: object, transfer: Transferable[] = []) {
    const id = ++this.seq;
    return new Promise<{ result?: CellResult; csv?: string }>((ok, no) => {
      this.wait.set(id, { ok, no });
      this.worker().postMessage({ ...msg, id }, transfer);
    });
  }
  async run(code: string, data: Data): Promise<CellResult> {
    const t0 = performance.now();
    try {
      let payload: { key: string; bytes: ArrayBuffer } | undefined;
      if (this.sent !== data.key) payload = { key: data.key, bytes: await data.file.arrayBuffer() };
      const r = await this.call({ type: "run", base: runtimeUrl("pyodide"), code, data: payload }, payload ? [payload.bytes] : []);
      this.sent = data.key;
      return r.result!;
    } catch (e) { return fail(t0, e); }
  }
  async csv(ref: number) { return (await this.call({ type: "csv", table: ref })).csv ?? ""; }
  stop() { this.w?.terminate(); this.w = null; this.sent = ""; this.reject(new Error("Stopped. Python was restarted, so its variables were cleared.")); }
}

// ---------- R (webR, which runs in its own worker) ----------
const R_SETUP = `
options(max.print = 1000, width = 100, warn = 1)
local({
  e <- new.env()
  e$.nd_tables <- list()
  # Data frames that a cell prints, or passes to display(), appear as tables under it.
  e$print.data.frame <- function(x, ...) {
    assign(".nd_tables", c(get(".nd_tables", envir = e), list(x)), envir = e)
    invisible(x)
  }
  e$display <- function(x) e$print.data.frame(as.data.frame(x))
  e$.nd_reset <- function() assign(".nd_tables", list(), envir = e)
  e$.nd_count <- function() length(get(".nd_tables", envir = e))
  e$.nd_csv <- function(i, n = Inf) {
    x <- get(".nd_tables", envir = e)[[i]]
    paste(c(nrow(x), capture.output(write.csv(head(x, n), row.names = FALSE, na = ""))), collapse = "\\n")
  }
  attach(e, name = "nduvex", warn.conflicts = FALSE)
  registerS3method("print", "data.frame", e$print.data.frame, envir = baseenv())
})
`;

type WebRType = import("webr").WebR;
class RLang implements Runtime {
  private r: Promise<WebRType> | null = null;
  private loaded = "";

  private start(): Promise<WebRType> {
    this.r ??= (async () => {
      const { WebR, ChannelType } = await import("webr");
      const r = new WebR({ baseUrl: runtimeUrl("webr"), channelType: ChannelType.PostMessage, interactive: false });
      await r.init();
      await r.evalRVoid(R_SETUP);
      return r;
    })().catch((e) => { this.r = null; throw e; });
    return this.r;
  }
  async run(code: string, data: Data): Promise<CellResult> {
    const t0 = performance.now();
    let r: WebRType;
    try { r = await this.start(); } catch (e) { return fail(t0, e); }
    const text: string[] = [];
    try {
      if (this.loaded !== data.key) {
        await r.FS.writeFile("/home/web_user/data.csv", new Uint8Array(await data.file.arrayBuffer()));
        await r.evalRVoid(`df <- read.csv("/home/web_user/data.csv", check.names = FALSE, stringsAsFactors = FALSE)`);
        this.loaded = data.key;
      }
      await r.evalRVoid(".nd_reset()");
      const shelter = await new r.Shelter();
      let images: string[] = [];
      let error: string | undefined;
      try {
        await r.flush();
        await r.evalRVoid("webr::canvas(width = 720, height = 480)");
        let res: Awaited<ReturnType<typeof shelter.captureR>>;
        try {
          res = await shelter.captureR(code, { withAutoprint: true, throwJsException: false, captureGraphics: false });
        } finally {
          await r.evalRVoid("while (dev.cur() > 1) dev.off()");
        }
        images = pages(await r.flush());
        for (const o of res.output) {
          if (o.type === "stdout" || o.type === "stderr") text.push(String(o.data) + "\n");
          else if (o.type === "message" || o.type === "warning" || o.type === "error") {
            const m = await (await (o.data as { get: (k: string) => Promise<{ toJs: () => Promise<{ values: string[] }> }> }).get("message")).toJs();
            const line = String(m.values[0] ?? "").trimEnd();
            if (o.type === "error") error = line;
            else text.push(o.type === "warning" ? `Warning: ${line}\n` : `${line}\n`);
          }
        }
      } finally {
        await shelter.purge();
      }
      const n = await r.evalRNumber(".nd_count()");
      const tables: Table[] = [];
      for (let i = 1; i <= Math.min(n, 5); i++) {
        const s = await r.evalRString(`.nd_csv(${i}, 200)`);
        const nl = s.indexOf("\n");
        const [columns, ...rows] = parseCsv(nl < 0 ? "" : s.slice(nl + 1));
        tables.push({ columns: columns ?? [], rows: rows.map((row) => row.map((v) => (v === "" ? null : v))), total: Number(s.slice(0, nl)), ref: i });
      }
      return { ok: !error, text: text.join(""), error, tables, images, ms: performance.now() - t0 };
    } catch (e) { return fail(t0, e, text.join("")); }
  }
  async csv(ref: number) {
    const s = await (await this.start()).evalRString(`.nd_csv(${ref})`);
    return s.slice(s.indexOf("\n") + 1) + "\n";
  }
  stop() {
    const r = this.r;
    this.r = null;
    this.loaded = "";
    r?.then((x) => x.close(), () => {});
  }
}

/** Turn webR's canvas messages into one PNG per plot page. */
function pages(msgs: { type: string; data?: unknown }[]): string[] {
  const out: HTMLCanvasElement[] = [];
  let cur: HTMLCanvasElement | null = null;
  for (const m of msgs) {
    if (m.type !== "canvas") continue;
    const d = m.data as { event: string; image?: ImageBitmap };
    if (d.event === "canvasNewPage") { cur = null; continue; }
    if (d.event !== "canvasImage" || !d.image) continue;
    if (!cur) {
      cur = document.createElement("canvas");
      cur.width = d.image.width;
      cur.height = d.image.height;
      const g = cur.getContext("2d")!;
      g.fillStyle = "#fff";
      g.fillRect(0, 0, cur.width, cur.height);
      out.push(cur);
    }
    cur.getContext("2d")!.drawImage(d.image, 0, 0);
    d.image.close();
  }
  return out.map((c) => c.toDataURL("image/png"));
}

// ---------- SQL (DuckDB in its own worker) ----------
type Duck = { db: import("@duckdb/duckdb-wasm").AsyncDuckDB; conn: import("@duckdb/duckdb-wasm").AsyncDuckDBConnection; worker: Worker };
type ArrowTable = Awaited<ReturnType<Duck["conn"]["query"]>>;

class Sql implements Runtime {
  private d: Promise<Duck> | null = null;
  private loaded = "";
  private last: ArrowTable | null = null;

  private start(): Promise<Duck> {
    this.d ??= (async () => {
      const duckdb = await import("@duckdb/duckdb-wasm");
      const base = runtimeUrl("duckdb");
      const bundle = await duckdb.selectBundle({
        mvp: { mainModule: `${base}duckdb-mvp.wasm`, mainWorker: `${base}duckdb-browser-mvp.worker.js` },
        eh: { mainModule: `${base}duckdb-eh.wasm`, mainWorker: `${base}duckdb-browser-eh.worker.js` },
      });
      const worker = new Worker(bundle.mainWorker!);
      const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), worker);
      await db.instantiate(bundle.mainModule);
      const conn = await db.connect();
      return { db, conn, worker };
    })().catch((e) => { this.d = null; throw e; });
    return this.d;
  }
  async run(code: string, data: Data): Promise<CellResult> {
    const t0 = performance.now();
    try {
      const { db, conn } = await this.start();
      if (this.loaded !== data.key) {
        await db.registerFileBuffer("data.csv", new Uint8Array(await data.file.arrayBuffer()));
        await conn.query(`CREATE OR REPLACE TABLE data AS SELECT * FROM read_csv_auto('data.csv', sample_size = -1)`);
        this.loaded = data.key;
      }
      const t = await conn.query(code);
      this.last = t;
      const tables: Table[] = t.numCols > 0 ? [{ ...arrowPreview(t, 200), ref: 0 }] : [];
      const text = t.numCols === 0 ? "Done.\n" : "";
      return { ok: true, text, tables, images: [], ms: performance.now() - t0 };
    } catch (e) { return fail(t0, e); }
  }
  async csv() {
    const t = this.last;
    if (!t) return "";
    const { columns, rows } = arrowPreview(t, t.numRows);
    return [columns, ...rows].map((r) => r.map(csvCell).join(",")).join("\n") + "\n";
  }
  stop() {
    const d = this.d;
    this.d = null;
    this.loaded = "";
    this.last = null;
    d?.then((x) => { x.worker.terminate(); }, () => {});
  }
}

function arrowPreview(t: ArrowTable, n: number) {
  const fields = t.schema.fields;
  const cols = fields.map((_, i) => t.getChildAt(i)!);
  const kinds = fields.map((f) => String(f.type));
  const rows: (string | null)[][] = [];
  const m = Math.min(n, t.numRows);
  for (let r = 0; r < m; r++) rows.push(cols.map((c, i) => cellText(c.get(r), kinds[i])));
  return { columns: fields.map((f) => f.name), rows, total: t.numRows };
}

function cellText(v: unknown, kind: string): string | null {
  if (v === null || v === undefined) return null;
  if (/^Date/.test(kind) && typeof v === "number") return new Date(v).toISOString().slice(0, 10);
  if (/^Timestamp/.test(kind) && typeof v === "number") return new Date(v).toISOString().replace("T", " ").replace(/\.000Z$|Z$/, "").replace(/ 00:00:00$/, "");
  if (v instanceof Date) return v.toISOString();
  return String(v);
}

export function csvCell(v: string | null): string {
  if (v === null) return "";
  return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

const made: Partial<Record<Lang, Runtime>> = {};
export function runtime(lang: Lang): Runtime {
  return (made[lang] ??= lang === "python" ? new Python() : lang === "r" ? new RLang() : new Sql());
}
