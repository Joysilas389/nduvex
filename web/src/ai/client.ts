// The AI connection: only through the proxy the project owner runs (VITE_AI_PROXY), which
// holds the API key as an encrypted server secret. No key is ever typed into, or stored by, this app.
// Requests carry only the text the researcher has reviewed and approved in the panel.

export type Model = "deepseek-flash" | "deepseek-v4-pro";
export const MODELS: { key: Model; name: string; note: string }[] = [
  { key: "deepseek-flash", name: "Fast", note: "quick drafts and explanations" },
  { key: "deepseek-v4-pro", name: "Careful", note: "slower, for harder questions" },
];

export const PROXY: string = (import.meta.env.VITE_AI_PROXY as string | undefined)?.trim() ?? "";

// Earlier versions let people paste a key; remove any that is still stored on this device.
try { localStorage.removeItem("nduvex-ai-key"); sessionStorage.removeItem("nduvex-ai-key"); } catch { /* blocked */ }

const PREFS = "nduvex-ai-prefs";

export type Prefs = { model: Model; consent: boolean };
export function loadPrefs(): Prefs {
  try {
    const v = JSON.parse(localStorage.getItem(PREFS) ?? "{}") as Partial<Prefs>;
    return { model: MODELS.some((m) => m.key === v.model) ? (v.model as Model) : "deepseek-flash", consent: v.consent === true };
  } catch { return { model: "deepseek-flash", consent: false }; }
}
export const savePrefs = (p: Prefs) => { try { localStorage.setItem(PREFS, JSON.stringify(p)); } catch { /* blocked */ } };

export class AiError extends Error {}

/** Stream a reply. Calls onText with the growing text; resolves with the whole reply. */
export async function ask(o: { system: string; user: string; prefs: Prefs; signal: AbortSignal; onText: (t: string) => void }): Promise<string> {
  if (!PROXY) throw new AiError("NDUVEX AI is not set up on this site yet.");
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
    res = await fetch(PROXY, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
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
    const msg = res.status === 401 ? "NDUVEX AI is not available right now. Please tell the NDUVEX team."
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
