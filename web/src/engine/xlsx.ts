// Excel (.xlsx) reading in the browser, without a library: the workbook is a zip of XML parts.
// The first sheet that holds data becomes a CSV file, which the engine then profiles like
// any other. Dates become ISO text, and formulas give their last calculated value.
// Nothing is uploaded: the file is read and unpacked in this tab.

const MAX_PART = 512 * 1024 * 1024; // refuse parts that would unpack to more than this

type Entry = { name: string; method: number; size: number; usize: number; offset: number };

function entries(buf: ArrayBuffer): Map<string, Entry> {
  const v = new DataView(buf);
  let end = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65557); i--) if (v.getUint32(i, true) === 0x06054b50) { end = i; break; }
  if (end < 0) throw new Error("This file is not a valid Excel workbook (.xlsx).");
  const count = v.getUint16(end + 10, true);
  let p = v.getUint32(end + 16, true);
  const dec = new TextDecoder();
  const out = new Map<string, Entry>();
  for (let k = 0; k < count; k++) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error("This Excel file looks damaged.");
    const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true), usize = v.getUint32(p + 24, true);
    const n = v.getUint16(p + 28, true), x = v.getUint16(p + 30, true), c = v.getUint16(p + 32, true);
    const offset = v.getUint32(p + 42, true);
    const name = dec.decode(new Uint8Array(buf, p + 46, n));
    out.set(name, { name, method, size, usize, offset });
    p += 46 + n + x + c;
  }
  return out;
}

async function read(buf: ArrayBuffer, e: Entry): Promise<string> {
  if (e.usize > MAX_PART) throw new Error("This workbook is too large to open in the browser. Save the sheet as CSV and open that.");
  const v = new DataView(buf);
  const start = e.offset + 30 + v.getUint16(e.offset + 26, true) + v.getUint16(e.offset + 28, true);
  const raw = new Uint8Array(buf, start, e.size);
  if (e.method === 0) return new TextDecoder().decode(raw);
  if (e.method !== 8) throw new Error("This Excel file uses a compression NDUVEX cannot read. Save it as CSV and open that.");
  const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Response(stream).text();
}

const xml = (s: string) => {
  const d = new DOMParser().parseFromString(s, "application/xml");
  if (d.getElementsByTagName("parsererror").length) throw new Error("This Excel file looks damaged.");
  return d;
};
const all = (n: Document | Element, tag: string) => Array.from(n.getElementsByTagNameNS("*", tag));
const kid = (n: Element, tag: string) => Array.from(n.children).find((c) => c.localName === tag);

/** Text of a shared or inline string, leaving out phonetic hints. */
function text(si: Element): string {
  let s = "";
  for (const c of Array.from(si.children)) {
    if (c.localName === "t") s += c.textContent ?? "";
    else if (c.localName === "r") s += kid(c, "t")?.textContent ?? "";
  }
  return s;
}

const DATE_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);
function isDateFormat(code: string): boolean {
  const s = code.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, "");
  return /[dmyhs]/i.test(s) && !/^[#0.,%E+\-\s]*$/.test(s);
}

function colIndex(ref: string): number {
  let n = 0;
  for (const ch of ref) { const c = ch.charCodeAt(0); if (c < 65 || c > 90) break; n = n * 26 + (c - 64); }
  return n - 1;
}

const pad = (n: number) => String(n).padStart(2, "0");
function serialToText(x: number, date1904: boolean): string {
  const ms = Math.round((x + (date1904 ? 1462 : 0) - 25569) * 86400000);
  const d = new Date(ms);
  const day = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  const t = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
  if (x < 1 && !date1904) return t;
  return Math.abs(x - Math.round(x)) < 1e-9 ? day : `${day} ${t}`;
}

const csvCell = (s: string) => (/[",\r\n]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** An .xlsx by its name, or a zip holding a workbook when the name says nothing (phones can drop it). */
export async function isExcel(f: File): Promise<boolean> {
  if (/\.(xlsx|xlsm)$/i.test(f.name)) return true;
  if (/\.(csv|tsv|txt|parquet)$/i.test(f.name)) return false;
  const head = new Uint8Array(await f.slice(0, 4).arrayBuffer());
  if (!(head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04)) return false;
  try { return entries(await f.arrayBuffer()).has("xl/workbook.xml"); } catch { return false; }
}
export const isOldExcel = (f: File) => /\.xls$/i.test(f.name);

/** Turn a chosen sheet (or the first sheet with data) into a CSV file. */
export async function excelToCsv(file: File, targetSheet?: string): Promise<{ file: File; sheet: string; sheets: number; sheetNames: string[] }> {
  const buf = await file.arrayBuffer();
  const z = entries(buf);
  const get = async (name: string) => { const e = z.get(name); return e ? read(buf, e) : ""; };

  const wb = xml(await get("xl/workbook.xml"));
  const date1904 = all(wb, "workbookPr").some((w) => ["1", "true"].includes(w.getAttribute("date1904") ?? ""));
  const rels = new Map<string, string>();
  for (const r of all(xml((await get("xl/_rels/workbook.xml.rels")) || "<Relationships/>"), "Relationship")) {
    const t = r.getAttribute("Target") ?? "";
    rels.set(r.getAttribute("Id") ?? "", t.startsWith("/") ? t.slice(1) : `xl/${t}`);
  }
  const sheets = all(wb, "sheet").map((s) => ({ name: s.getAttribute("name") ?? "Sheet", path: rels.get(s.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id") ?? s.getAttribute("r:id") ?? "") ?? "" }));
  if (!sheets.length) throw new Error("This workbook has no sheets.");

  const shared = all(xml((await get("xl/sharedStrings.xml")) || "<sst/>"), "si").map(text);
  const styles = xml((await get("xl/styles.xml")) || "<styleSheet/>");
  const custom = new Map(all(styles, "numFmt").map((f) => [Number(f.getAttribute("numFmtId")), f.getAttribute("formatCode") ?? ""]));
  const xfs = all(styles, "cellXfs")[0];
  const dateStyle = (xfs ? Array.from(xfs.children).filter((c) => c.localName === "xf") : []).map((x) => {
    const id = Number(x.getAttribute("numFmtId") ?? 0);
    return DATE_IDS.has(id) || (custom.has(id) && isDateFormat(custom.get(id)!));
  });

  const ordered = targetSheet
    ? [...sheets.filter((x) => x.name === targetSheet), ...sheets.filter((x) => x.name !== targetSheet)]
    : sheets;

  for (const s of ordered) {
    if (!s.path || !z.has(s.path)) continue;
    const doc = xml(await read(buf, z.get(s.path)!));
    const grid: string[][] = [];
    let width = 0;
    for (const row of all(doc, "row")) {
      const r = Number(row.getAttribute("r") ?? grid.length + 1) - 1;
      const cells: string[] = [];
      let next = 0;
      for (const c of Array.from(row.children)) {
        if (c.localName !== "c") continue;
        const ref = c.getAttribute("r");
        const i = ref ? colIndex(ref) : next;
        next = i + 1;
        const t = c.getAttribute("t") ?? "n";
        const v = kid(c, "v")?.textContent ?? "";
        let out = "";
        if (t === "s") out = shared[Number(v)] ?? "";
        else if (t === "inlineStr") { const is = kid(c, "is"); out = is ? text(is) : ""; }
        else if (t === "str") out = v;
        else if (t === "b") out = v === "1" ? "TRUE" : "FALSE";
        else if (t === "e") out = "";
        else if (v !== "") {
          const st = Number(c.getAttribute("s") ?? 0);
          out = dateStyle[st] && Number.isFinite(Number(v)) ? serialToText(Number(v), date1904) : v;
        }
        cells[i] = out;
      }
      if (cells.some((x) => x && x.trim())) {
        grid[r] = cells;
        width = Math.max(width, cells.length);
      }
    }
    const rows = grid.filter(Boolean);
    if (!rows.length) continue;
    // Drop columns that are empty in every row.
    const keep = Array.from({ length: width }, (_, i) => rows.some((r) => (r[i] ?? "").trim() !== ""));
    const csv = rows.map((r) => keep.map((k, i) => (k ? csvCell((r[i] ?? "").replace(/\r\n?/g, "\n")) : null)).filter((x) => x !== null).join(",")).join("\n") + "\n";
    const stem = file.name.replace(/\.(xlsx|xlsm)$/i, "") || "workbook";
    const name = sheets.length > 1 ? `${stem} (${s.name}).csv` : `${stem}.csv`;
    return { file: new File([csv], name, { type: "text/csv", lastModified: file.lastModified }), sheet: s.name, sheets: sheets.length, sheetNames: sheets.map((x) => x.name) };
  }
  throw new Error("No sheet in this workbook has any data.");
}
