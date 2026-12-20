/// <reference lib="webworker" />
// The analytics studio's worker: one engine instance, kept for the session.
// Each request copies the file into engine memory and runs there; nothing
// leaves the device.

import { loadEngine, put, putText, take, type Exports } from "./wasm";

declare const self: DedicatedWorkerGlobalScope;

export type AnalyseIn =
  | { id: number; kind: "compare"; file: File; spec: unknown; wasmUrl: string }
  | { id: number; kind: "task"; file: File; spec: unknown; wasmUrl: string }
  | { id: number; kind: "sample_size"; spec: unknown; wasmUrl: string };
export type AnalyseOut = { id: number; ok: true; result: unknown; ms: number } | { id: number; ok: false; error: string };

let engine: Promise<Exports> | null = null;

self.onmessage = async (e: MessageEvent<AnalyseIn>) => {
  const m = e.data;
  const t0 = performance.now();
  try {
    engine ??= loadEngine(m.wasmUrl);
    const ex = await engine;
    const [sp, sl] = putText(ex, JSON.stringify(m.spec));
    let result: unknown;
    if (m.kind === "compare" || m.kind === "task") {
      const [dp, dl] = put(ex, new Uint8Array(await m.file.arrayBuffer()));
      const [np, nl] = putText(ex, m.file.name);
      result = take(ex, (m.kind === "compare" ? ex.nduvex_compare : ex.nduvex_task)(dp, dl, np, nl, sp, sl));
    } else {
      result = take(ex, ex.nduvex_sample_size(sp, sl));
    }
    self.postMessage({ id: m.id, ok: true, result, ms: performance.now() - t0 } satisfies AnalyseOut);
  } catch (err) {
    // A trapped instance is unusable; load a fresh one next time.
    if (err instanceof WebAssembly.RuntimeError) engine = null;
    self.postMessage({ id: m.id, ok: false, error: err instanceof Error ? err.message : String(err) } satisfies AnalyseOut);
  }
};
