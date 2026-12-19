import type { EngineMessage } from "../types";

/** Profile a file locally. Each run gets a fresh worker so memory is released. */
export function profileFile(file: File, onMessage: (m: EngineMessage) => void): () => void {
  const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  const wasmUrl = new URL(`${import.meta.env.BASE_URL}nduvex.wasm`, window.location.href).href;
  worker.onmessage = (e: MessageEvent<EngineMessage>) => {
    onMessage(e.data);
    if (e.data.type !== "progress") worker.terminate();
  };
  worker.onerror = (e) => {
    onMessage({ type: "error", message: e.message || "The engine stopped unexpectedly." });
    worker.terminate();
  };
  worker.postMessage({ file, wasmUrl });
  return () => worker.terminate();
}
