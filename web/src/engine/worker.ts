/// <reference lib="webworker" />
// Runs the NDUVEX engine (WebAssembly) off the main thread. The file is read
// here, copied into the engine's memory and profiled locally. This worker
// makes exactly one network request: the engine binary itself, from this
// site. No user data is ever sent anywhere.

import type { EngineMessage } from "../types";

declare const self: DedicatedWorkerGlobalScope;

interface Exports {
  memory: WebAssembly.Memory;
  nduvex_alloc(len: number): number;
  nduvex_profile(data: number, len: number, name: number, nameLen: number): number;
  nduvex_free_result(ptr: number): void;
}

const post = (m: EngineMessage) => self.postMessage(m);
let enginePromise: Promise<Exports> | null = null;

function engine(wasmUrl: string): Promise<Exports> {
  enginePromise ??= (async () => {
    const imports = {
      env: {
        nduvex_progress(stage: number, done: number, total: number, rows: number) {
          post({ type: "progress", stage: stage === 0 ? "profiling" : stage === 2 ? "discovering" : rows > 0 ? "discovering" : "reading", done: stage === 1 && rows > 0 ? 0 : done, total, rows, unit: "bytes" });
        },
      },
    };
    const res = await fetch(wasmUrl);
    if (!res.ok) throw new Error(`Could not load the engine (${res.status})`);
    const { instance } = await WebAssembly.instantiateStreaming(res, imports).catch(async () => {
      // Some static hosts serve .wasm without the right MIME type.
      const r2 = await fetch(wasmUrl);
      return WebAssembly.instantiate(await r2.arrayBuffer(), imports);
    });
    return instance.exports as unknown as Exports;
  })();
  return enginePromise;
}

self.onmessage = async (e: MessageEvent<{ file: File; wasmUrl: string }>) => {
  const { file, wasmUrl } = e.data;
  const t0 = performance.now();
  try {
    const ex = await engine(wasmUrl);
    const size = file.size;
    // Stream the file straight into engine memory: one copy, with progress.
    const ptr = ex.nduvex_alloc(size);
    let offset = 0;
    const reader = file.stream().getReader();
    let lastPost = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      new Uint8Array(ex.memory.buffer, ptr + offset, value.length).set(value);
      offset += value.length;
      const now = performance.now();
      if (now - lastPost > 50) {
        post({ type: "progress", stage: "reading", done: offset, total: size, rows: 0, unit: "bytes" });
        lastPost = now;
      }
    }
    post({ type: "progress", stage: "reading", done: size, total: size, rows: 0, unit: "bytes" });
    const nameBytes = new TextEncoder().encode(file.name);
    const namePtr = ex.nduvex_alloc(nameBytes.length);
    new Uint8Array(ex.memory.buffer, namePtr, nameBytes.length).set(nameBytes);
    const out = ex.nduvex_profile(ptr, size, namePtr, nameBytes.length);
    const len = new DataView(ex.memory.buffer).getUint32(out, true);
    const json = new TextDecoder().decode(new Uint8Array(ex.memory.buffer, out + 4, len));
    ex.nduvex_free_result(out);
    const parsed = JSON.parse(json);
    if (parsed.error) throw new Error(parsed.error);
    post({ type: "done", profile: parsed, ms: performance.now() - t0, bytes: size });
  } catch (err) {
    post({ type: "error", message: err instanceof Error ? err.message : String(err) });
    // A trapped instance is unusable; load a fresh one next time.
    enginePromise = null;
  }
};
