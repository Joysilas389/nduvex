// Copies the language runtimes for the Code studio into public/runtimes, so the app
// serves them itself and needs no third-party host at run time:
//   - Python (Pyodide) core from npm, plus the scientific packages downloaded once at build
//     time and checked against the SHA-256 sums in Pyodide's own lock file;
//   - R (webR) from npm;
//   - SQL (DuckDB) from npm.
// Run from web/: `node scripts/runtimes.mjs`. In CI a failed download stops the build;
// locally it only warns, and Python then runs without those packages.
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const web = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(web, "public", "runtimes");
const mod = (p) => join(web, "node_modules", p);
mkdirSync(out, { recursive: true });

// SQL: DuckDB. Two builds: "eh" for browsers with WebAssembly exceptions, "mvp" for the rest.
const duck = join(out, "duckdb");
mkdirSync(duck, { recursive: true });
for (const f of ["duckdb-eh.wasm", "duckdb-mvp.wasm", "duckdb-browser-eh.worker.js", "duckdb-browser-mvp.worker.js"]) {
  cpSync(mod(`@duckdb/duckdb-wasm/dist/${f}`), join(duck, f));
}

// R: webR, with base R and its recommended packages. Tests and the demo REPL are left out.
cpSync(mod("webr/dist"), join(out, "webr"), {
  recursive: true,
  filter: (src) => !/[\\/](tests|repl)([\\/]|$)/.test(src),
});

// Python: Pyodide core.
const py = join(out, "pyodide");
mkdirSync(py, { recursive: true });
for (const f of ["pyodide.mjs", "pyodide.asm.mjs", "pyodide.asm.wasm", "python_stdlib.zip", "pyodide-lock.json"]) {
  cpSync(mod(`pyodide/${f}`), join(py, f));
}

// Python packages: these and everything they depend on.
const WANT = ["pandas", "scipy", "statsmodels", "matplotlib"];
const pkgJson = JSON.parse(readFileSync(mod("pyodide/package.json"), "utf8"));
const lock = JSON.parse(readFileSync(mod("pyodide/pyodide-lock.json"), "utf8")).packages;
const need = new Set();
const walk = (n) => {
  if (need.has(n)) return;
  if (!lock[n]) throw new Error(`Pyodide lock file has no package ${n}`);
  need.add(n);
  for (const d of lock[n].depends ?? []) walk(d);
};
WANT.forEach(walk);

const cdn = `https://cdn.jsdelivr.net/pyodide/v${pkgJson.version}/full/`;
const strict = !!process.env.CI;
let missing = 0;
for (const name of [...need].sort()) {
  const { file_name: file, sha256 } = lock[name];
  const dest = join(py, file);
  const ok = (buf) => createHash("sha256").update(buf).digest("hex") === sha256;
  if (existsSync(dest) && ok(readFileSync(dest))) continue;
  try {
    const res = await fetch(cdn + file);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (!ok(buf)) throw new Error("checksum does not match the Pyodide lock file");
    writeFileSync(dest, buf);
    console.log(`python package ${file}`);
  } catch (e) {
    missing++;
    const msg = `Could not fetch ${file}: ${e instanceof Error ? e.message : e}`;
    if (strict) throw new Error(msg);
    console.warn(msg);
  }
}
console.log(`Runtimes ready in public/runtimes${missing ? ` (${missing} Python packages missing)` : ""}.`);
