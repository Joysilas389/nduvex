// The AI connection. Two ways to reach DeepSeek, and neither puts a key in this app:
//  - a proxy the project owner runs (VITE_AI_PROXY), which holds the key as a server secret;
//  - or the researcher's own key, kept only in this browser.
// Requests carry only the text the researcher has reviewed and approved in the panel.

export type Model = "deepseek-flash" | "deepseek-v4-pro";
export const MODELS: { key: Model; name: string; note: string }[] = [
  { key: "deepseek-flash", name: "Fast", note: "quick drafts and explanations" },
  { key: "deepseek-v4-pro", name: "Careful", note: "slower, for harder questions" },
];

export const PROXY: string = (import.meta.env.VITE_AI_PROXY as string | undefined)?.trim() ?? "";
const DIRECT = "https://api.deepseek.com/chat/completions";

const KEY = "nduvex-ai-key";
const PREFS = "nduvex-ai-prefs";

export type Prefs = { model: Model; ownKey: boolean; consent: boolean };
export function loadPrefs(): Prefs {
  try {
    const v = JSON.parse(localStorage.getItem(PREFS) ?? "{}") as Partial<Prefs>;
    return { model: MODELS.some((m) => m.key === v.model) ? (v.model as Model) : "deepseek-flash", ownKey: v.ownKey === true || !PROXY, consent: v.consent === true };
  } catch { return { model: "deepseek-flash", ownKey: !PROXY, consent: false }; }
}
export const savePrefs = (p: Prefs) => { try { localStorage.setItem(PREFS, JSON.stringify(p)); } catch { /* blocked */ } };

/** The researcher's own key: this tab only, unless they ask to keep it on this device. */
export function getKey(): string { return sessionStorage.getItem(KEY) ?? localStorage.getItem(KEY) ?? ""; }
export function setKey(k: string, remember: boolean) {
  sessionStorage.removeItem(KEY); localStorage.removeItem(KEY);
  if (k) (remember ? localStorage : sessionStorage).setItem(KEY, k.trim());
}

export class AiError extends Error {}

/** Stream a reply. Calls onText with the growing text; resolves with the whole reply. */
export async function ask(o: { system: string; user: string; prefs: Prefs; signal: AbortSignal; onText: (t: string) => void }): Promise<string> {
  const viaProxy = !!PROXY && !o.prefs.ownKey;
  const key = viaProxy ? "" : getKey();
  if (!viaProxy && !key) throw new AiError("Add an API key first.");
  const body = {
    model: o.prefs.model,
    messages: [{ role: "system", content: o.system }, { role: "user", content: o.user }],
    stream: true,
    max_tokens: 4000,
    // Flash answers directly; Pro thinks first, which costs more but is more careful.
    thinking: { type: o.prefs.model === "deepseek-flash" ? "disabled" : "enabled" },
  };
  let res: Response;
  try {
    res = await fetch(viaProxy ? PROXY : DIRECT, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(viaProxy ? {} : { Authorization: `Bearer ${key}` }) },
      body: JSON.stringify(body),
      signal: o.signal,
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new AiError("Could not reach the AI service. Check the connection and try again.");
  }
  if (!res.ok || !res.body) {
    const msg = res.status === 401 ? "The key was refused. Check it and try again."
      : res.status === 402 ? "The AI service has run out of credit. Please tell the NDUVEX team."
      : res.status === 429 ? "Too many requests just now, or today's limit is reached. Try again later."
      : `The AI service answered with an error (${res.status}).`;
    throw new AiError(msg);
  }
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "", text = "", finish = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += value;
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") continue;
      try {
        const j = JSON.parse(data) as { choices?: { delta?: { content?: string | null }; finish_reason?: string | null }[] };
        const c = j.choices?.[0];
        if (c?.delta?.content) { text += c.delta.content; o.onText(text); }
        if (c?.finish_reason) finish = c.finish_reason;
      } catch { /* a partial or keep-alive line */ }
    }
  }
  if (finish === "content_filter") throw new AiError("The AI service withheld this answer.");
  if (finish === "length") text += "\n\n[The answer was cut short.]";
  return text;
}
