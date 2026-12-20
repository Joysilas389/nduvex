import type { AnalyseIn, AnalyseOut } from "./analyseWorker";

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void };
let worker: Worker | null = null;
let next = 1;
const pending = new Map<number, Pending>();

function get(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL("./analyseWorker.ts", import.meta.url), { type: "module" });
  worker.onmessage = (e: MessageEvent<AnalyseOut>) => {
    const p = pending.get(e.data.id);
    if (!p) return;
    pending.delete(e.data.id);
    if (e.data.ok) p.resolve(e.data.result);
    else p.reject(new Error(e.data.error));
  };
  worker.onerror = (e) => {
    for (const p of pending.values()) p.reject(new Error(e.message || "The engine stopped unexpectedly."));
    pending.clear();
    worker?.terminate();
    worker = null;
  };
  return worker;
}

const wasmUrl = () => new URL(`${import.meta.env.BASE_URL}nduvex.wasm`, window.location.href).href;

type Request = AnalyseIn extends infer A ? (A extends AnalyseIn ? Omit<A, "id" | "wasmUrl"> : never) : never;

function call<T>(msg: Request): Promise<T> {
  const id = next++;
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
    get().postMessage({ ...msg, id, wasmUrl: wasmUrl() } as AnalyseIn);
  });
}

/** Compare groups in a file, on this device. */
export const compareGroups = <T,>(file: File, spec: unknown) => call<T>({ kind: "compare", file, spec });
/** Sample size for a study design. */
export const sampleSize = <T,>(spec: unknown) => call<T>({ kind: "sample_size", spec });
/** Run an analysis task ("regress", "chart", ...) on a file, on this device. */
export const runTask = <T,>(file: File, task: string, spec: unknown) => call<T>({ kind: "task", file, spec: { task, spec } });
