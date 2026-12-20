/// <reference lib="webworker" />
// Runs Python (Pyodide) off the main thread. Variables persist between cells, like a notebook.
import { loadPyodide, type PyodideInterface } from "pyodide";
import type { CellResult, Table } from "./types";

type In =
  | { type: "run"; id: number; base: string; code: string; data?: { key: string; bytes: ArrayBuffer } }
  | { type: "csv"; id: number; table: number };

let py: Promise<PyodideInterface> | null = null;
let loadedKey = "";
let out: string[] = [];

const SETUP = `
import sys, io, base64, json
_nd_tables = []
def display(*objs):
    """Show a table (pandas DataFrame or Series) under the cell."""
    _nd_tables.extend(objs)

def _nd_is_table(x):
    m = type(x).__module__ or ""
    return m.startswith("pandas") and type(x).__name__ in ("DataFrame", "Series")

def _nd_preview(x):
    if type(x).__name__ == "Series":
        x = x.to_frame()
    n = len(x)
    head = x.head(200)
    if not (head.index.__class__.__name__ == "RangeIndex"):
        head = head.reset_index()
    rows = [[None if v is None or (isinstance(v, float) and v != v) else str(v) for v in r] for r in head.itertuples(index=False, name=None)]
    return {"columns": [str(c) for c in head.columns], "rows": rows, "total": n}

def _nd_figures(keep=True):
    if "matplotlib.pyplot" not in sys.modules:
        return []
    import warnings
    import matplotlib.pyplot as plt
    imgs = []
    if keep:
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            for num in plt.get_fignums():
                buf = io.BytesIO()
                plt.figure(num).savefig(buf, format="png", dpi=110, bbox_inches="tight")
                imgs.append("data:image/png;base64," + base64.b64encode(buf.getvalue()).decode())
    plt.close("all")
    return imgs
`;

async function boot(base: string): Promise<PyodideInterface> {
  const p = await loadPyodide({ indexURL: base, env: { MPLBACKEND: "Agg", HOME: "/home/pyodide" } });
  p.setStdout({ batched: (s) => out.push(s + "\n") });
  p.setStderr({ batched: (s) => out.push(s + "\n") });
  await p.runPythonAsync(SETUP);
  return p;
}

async function run(base: string, code: string, data?: { key: string; bytes: ArrayBuffer }): Promise<CellResult> {
  py ??= boot(base).catch((e) => { py = null; throw e; });
  const p = await py;
  out = [];
  const t0 = performance.now();
  try {
    // Load only the packages this cell imports, plus pandas for the dataset.
    await p.loadPackagesFromImports(code + "\nimport pandas", { messageCallback: () => {}, errorCallback: (m) => out.push(m + "\n") });
    if (data && data.key !== loadedKey) {
      p.FS.writeFile("/home/pyodide/data.csv", new Uint8Array(data.bytes));
      await p.runPythonAsync(`import pandas as pd\ndf = pd.read_csv("/home/pyodide/data.csv")`);
      loadedKey = data.key;
    }
    p.runPython("_nd_tables.clear()");
    const value = await p.runPythonAsync(code);
    const g = p.globals;
    if (value !== undefined && value !== null) {
      g.set("_nd_value", value);
      if (p.runPython("_nd_is_table(_nd_value)")) p.runPython("_nd_tables.append(_nd_value)");
      else out.push(String(p.runPython("repr(_nd_value)")) + "\n");
      if (typeof value === "object" && "destroy" in (value as object)) (value as { destroy: () => void }).destroy();
    }
    const res: Table[] = [];
    const list = p.runPython("[t for t in _nd_tables if _nd_is_table(t)]") as { toJs: () => unknown[]; destroy: () => void; length: number };
    const n = list.length;
    list.destroy();
    for (let i = 0; i < Math.min(n, 5); i++) {
      const j = JSON.parse(p.runPython(`json.dumps(_nd_preview([t for t in _nd_tables if _nd_is_table(t)][${i}]))`) as string) as Omit<Table, "ref">;
      res.push({ ...j, ref: i });
    }
    const imgs = (p.runPython("_nd_figures()") as { toJs: () => string[]; destroy: () => void });
    const images = imgs.toJs();
    imgs.destroy();
    return { ok: true, text: out.join(""), tables: res, images, ms: performance.now() - t0 };
  } catch (e) {
    try { p.runPython("_nd_figures(False)"); } catch { /* matplotlib not loaded */ }
    return { ok: false, text: out.join(""), error: tidyTraceback(e instanceof Error ? e.message : String(e)), tables: [], images: [], ms: performance.now() - t0 };
  }
}

/** Keep the traceback frames from the researcher's own code; drop those inside Pyodide. */
function tidyTraceback(msg: string): string {
  const lines = msg.trim().split("\n");
  const first = lines.findIndex((l) => l.includes('File "<exec>"'));
  if (lines[0]?.startsWith("Traceback") && first > 0) return [lines[0], ...lines.slice(first)].join("\n");
  return lines.join("\n");
}

async function csv(i: number): Promise<string> {
  const p = await py!;
  return p.runPython(`
_t = [t for t in _nd_tables if _nd_is_table(t)][${i}]
_t = _t.to_frame() if type(_t).__name__ == "Series" else _t
(_t if _t.index.__class__.__name__ == "RangeIndex" else _t.reset_index()).to_csv(index=False)`) as string;
}

self.onmessage = async (ev: MessageEvent<In>) => {
  const m = ev.data;
  try {
    if (m.type === "run") self.postMessage({ id: m.id, result: await run(m.base, m.code, m.data) });
    else self.postMessage({ id: m.id, csv: await csv(m.table) });
  } catch (e) {
    self.postMessage({ id: m.id, error: e instanceof Error ? e.message : String(e) });
  }
};
