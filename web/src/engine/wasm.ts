// Loads the NDUVEX engine (WebAssembly) and moves bytes in and out of it.
// Shared by the profiling and analysis workers. The only network request is
// the engine binary itself, from this site.

export interface Exports {
  memory: WebAssembly.Memory;
  nduvex_alloc(len: number): number;
  nduvex_profile(data: number, len: number, name: number, nameLen: number): number;
  nduvex_compare(data: number, len: number, name: number, nameLen: number, spec: number, specLen: number): number;
  nduvex_task(data: number, len: number, name: number, nameLen: number, spec: number, specLen: number): number;
  nduvex_sample_size(spec: number, specLen: number): number;
  nduvex_free_result(ptr: number): void;
}

export type ProgressHook = (stage: number, done: number, total: number, rows: number) => void;

export async function loadEngine(wasmUrl: string, progress: ProgressHook = () => {}): Promise<Exports> {
  const imports = { env: { nduvex_progress: progress } };
  const res = await fetch(wasmUrl);
  if (!res.ok) throw new Error(`Could not load the engine (${res.status})`);
  const { instance } = await WebAssembly.instantiateStreaming(res, imports).catch(async () => {
    // Some static hosts serve .wasm without the right MIME type.
    const r2 = await fetch(wasmUrl);
    return WebAssembly.instantiate(await r2.arrayBuffer(), imports);
  });
  return instance.exports as unknown as Exports;
}

/** Copy bytes into engine memory; returns [pointer, length]. */
export function put(ex: Exports, bytes: Uint8Array): [number, number] {
  const ptr = ex.nduvex_alloc(bytes.length);
  new Uint8Array(ex.memory.buffer, ptr, bytes.length).set(bytes);
  return [ptr, bytes.length];
}

export const putText = (ex: Exports, s: string) => put(ex, new TextEncoder().encode(s));

/** Read a length-prefixed JSON result, free it, and throw on an engine error. */
export function take<T>(ex: Exports, out: number): T {
  const len = new DataView(ex.memory.buffer).getUint32(out, true);
  const json = new TextDecoder().decode(new Uint8Array(ex.memory.buffer, out + 4, len));
  ex.nduvex_free_result(out);
  const parsed = JSON.parse(json);
  if (parsed && typeof parsed === "object" && "error" in parsed && Object.keys(parsed).length === 1) throw new Error(parsed.error);
  return parsed as T;
}
