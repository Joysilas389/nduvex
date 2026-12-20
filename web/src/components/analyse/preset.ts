// Settings proposed for a tool (by NDUVEX AI or a saved plan). A tool uses a value only if it
// names something that exists; anything else falls back to the tool's own default.
export type Preset = Record<string, unknown>;
export const presetName = (v: unknown, ok: { name: string }[]): string | undefined => (typeof v === "string" && ok.some((o) => o.name === v) ? v : undefined);
export const presetNames = (v: unknown, ok: { name: string }[]): string[] | undefined => {
  if (!Array.isArray(v)) return undefined;
  const out = v.filter((x): x is string => typeof x === "string" && ok.some((o) => o.name === x));
  return out.length ? out : undefined;
};
export const presetLevels = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 50) : []);
