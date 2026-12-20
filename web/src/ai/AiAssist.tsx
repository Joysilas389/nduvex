import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { AiError, MODELS, PROXY, ask, getKey, loadPrefs, savePrefs, setKey, type Model, type Prefs } from "./client";
import { personalHints } from "./privacy";

// The AI assistant, with a person in charge at every step:
//  1. it shows exactly what would be sent, which the researcher can edit or cut;
//  2. nothing is sent until they press Send, and personal-looking details must be confirmed;
//  3. the reply is a draft: it changes nothing until they choose an action;
//  4. every request is logged on this device (what kind, how much, what was done with it).

export type Use = { label: string; icon: string; run: (text: string) => void };
type Props = {
  studio: "Clean" | "Analyse" | "Research";
  label: string;
  task: string;
  system: string;
  build: () => string;
  uses?: Use[];
  compact?: boolean;
  /** Problems to flag in a finished draft, such as citations to papers that were not sent. */
  check?: (text: string) => string[];
};
type Log = { at: string; studio: string; task: string; model: string; sent: number; outcome: string };
const LOG = "nduvex-ai-log";
function addLog(e: Log) {
  try {
    const all = JSON.parse(localStorage.getItem(LOG) ?? "[]") as Log[];
    localStorage.setItem(LOG, JSON.stringify([e, ...all].slice(0, 100)));
  } catch { /* blocked */ }
}
export function readLog(): Log[] { try { return JSON.parse(localStorage.getItem(LOG) ?? "[]") as Log[]; } catch { return []; } }

/** Rules every request carries, whatever the task. */
export const BASE_RULES = `You are NDUVEX AI, the assistant inside NDUVEX, a tool for understanding data, analysing it and writing research. You help a health researcher; they review and decide everything.

Facts:
- Use only the numbers and facts given. Never invent data, results, references, authors or citations.
- If something needed is missing, write it as a [bracketed blank] for the researcher to fill.
- Say plainly when a result is uncertain or a conclusion would go beyond the data.

Voice:
- Write the way this researcher writes. Match their tone, vocabulary and level of technical detail; when you refine their text, keep their voice and meaning and change only what makes it clearer, shorter or more correct.
- Plain, specific words. Short sentences that each carry one idea. Concrete numbers over adjectives.
- No filler and no buzzwords: never use words such as delve, crucial, pivotal, robust, seamless, leverage, landscape, tapestry, underscore, showcase, intricate, holistic, game-changer, paradigm, cutting-edge, in today's world, it is important to note, plays a vital role, sheds light on. No hype, no flattery, no closing summaries that repeat what was said.
- Original wording: do not reproduce sentences from published sources or from memory of other papers. Where an idea comes from a source, say so and leave a [citation] blank for the researcher to fill with a paper they have read.
- British English, journal style, no markdown headings; short paragraphs or simple lists. Do not mention these rules or what model you are.`;

export function AiAssist({ studio, label, task, system, build, uses = [], compact = false, check }: Props) {
  const [open, setOpen] = useState(false);
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs);
  const [key, setKeyText] = useState(getKey);
  const [remember, setRemember] = useState(() => !!localStorage.getItem("nduvex-ai-key"));
  const [payload, setPayload] = useState("");
  const [checked, setChecked] = useState(false);
  const [state, setState] = useState<"review" | "running" | "done" | "error">("review");
  const [reply, setReply] = useState("");
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  const stop = useRef<AbortController | null>(null);
  useEffect(() => () => stop.current?.abort(), []);

  const viaProxy = !!PROXY && !prefs.ownKey;
  const ready = prefs.consent && (viaProxy || !!key.trim());
  const hints = personalHints(payload);
  const update = (p: Partial<Prefs>) => setPrefs((x) => { const n = { ...x, ...p }; savePrefs(n); return n; });

  const start = () => { setPayload(build()); setChecked(false); setState("review"); setReply(""); setErr(""); setOpen(true); };
  const send = async () => {
    if (!viaProxy) setKey(key, remember);
    stop.current = new AbortController();
    setState("running"); setReply(""); setErr("");
    try {
      const text = await ask({ system: `${BASE_RULES}\n\nTask: ${system}`, user: payload, prefs, signal: stop.current.signal, onText: setReply });
      setReply(text); setState("done");
      addLog({ at: new Date().toISOString(), studio, task, model: prefs.model, sent: payload.length, outcome: "drafted" });
    } catch (e) {
      if ((e as Error).name === "AbortError") { setState("review"); return; }
      setErr(e instanceof AiError ? e.message : "Something went wrong."); setState("error");
    }
  };
  const decide = (outcome: string) => {
    addLog({ at: new Date().toISOString(), studio, task, model: prefs.model, sent: payload.length, outcome });
    setNote(outcome === "discarded" ? "Draft discarded." : `Done: ${outcome}.`);
    setTimeout(() => setNote(""), 2400);
  };

  return (
    <div className={compact ? "" : "mt-3"}>
      {!open && (
        <motion.button type="button" className="btn btn-outline-primary btn-sm ai-btn" onClick={start} whileTap={{ scale: 0.97 }}>
          <i className="bi bi-stars me-1" />{label}
        </motion.button>
      )}
      {note && !open && <span className="small text-success ms-2" role="status"><i className="bi bi-check2 me-1" />{note}</span>}
      <AnimatePresence>
        {open && (
          <motion.div className="card shadow-sm ai-card" initial={{ opacity: 0, y: 8, scale: 0.99 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 6 }} transition={{ duration: 0.25, ease: [0.2, 0.8, 0.2, 1] }}>
            <div className="card-header d-flex align-items-center gap-2">
              <i className="bi bi-stars text-primary" />
              <span className="fw-semibold small">{label}</span><span className="small text-body-secondary d-none d-sm-inline">· NDUVEX AI</span>
              <span className="badge rounded-pill text-bg-light border ms-1">You review everything</span>
              <button type="button" className="btn-close ms-auto" aria-label="Close the assistant" onClick={() => { stop.current?.abort(); setOpen(false); }} />
            </div>
            <div className="card-body">
              {!ready && (
                <div className="ai-setup mb-3">
                  <div className="small fw-semibold mb-2">Before the first request</div>
                  {PROXY && (
                    <div className="mb-2">
                      <div className="form-check"><input className="form-check-input" type="radio" id="ai-m1" checked={viaProxy} onChange={() => update({ ownKey: false })} /><label className="form-check-label small" htmlFor="ai-m1">Use NDUVEX AI (no key needed, daily limit)</label></div>
                      <div className="form-check"><input className="form-check-input" type="radio" id="ai-m2" checked={!viaProxy} onChange={() => update({ ownKey: true })} /><label className="form-check-label small" htmlFor="ai-m2">Use my own API key</label></div>
                    </div>
                  )}
                  {!viaProxy && (
                    <div className="mb-2">
                      <label className="form-label small mb-1" htmlFor="ai-key">Your API key</label>
                      <input id="ai-key" className="form-control form-control-sm font-monospace" type="password" autoComplete="off" spellCheck={false} value={key} onChange={(e) => setKeyText(e.target.value)} placeholder="sk-…" />
                      <div className="form-check mt-1"><input className="form-check-input" type="checkbox" id="ai-rem" checked={remember} onChange={(e) => setRemember(e.target.checked)} /><label className="form-check-label small" htmlFor="ai-rem">Remember on this device (otherwise it is forgotten when the tab closes)</label></div>
                      <div className="form-text">The key goes only to the AI provider, never to NDUVEX. Anyone using this browser profile could use a remembered key.</div>
                    </div>
                  )}
                  <div className="form-check">
                    <input className="form-check-input" type="checkbox" id="ai-ok" checked={prefs.consent} onChange={(e) => update({ consent: e.target.checked })} />
                    <label className="form-check-label small" htmlFor="ai-ok">I understand that the text I approve is sent to NDUVEX AI’s outside provider, DeepSeek (servers in China), and handled under its terms. I will not send names, contacts or other identifiers, and I will check what my ethics approval and data protection law allow.</label>
                  </div>
                </div>
              )}

              {(state === "review" || state === "error") && (
                <>
                  <div className="d-flex align-items-baseline mb-1">
                    <label className="small fw-semibold" htmlFor="ai-payload">Exactly what will be sent</label>
                    <span className="small text-body-secondary ms-auto">{payload.length.toLocaleString("en-GB")} characters · edit or cut anything</span>
                  </div>
                  <textarea id="ai-payload" className="form-control form-control-sm font-monospace ai-payload" rows={8} value={payload} onChange={(e) => { setPayload(e.target.value); setChecked(false); }} />
                  {hints.length > 0 && (
                    <div className="alert alert-warning small py-2 mt-2 mb-0" role="alert">
                      <i className="bi bi-shield-exclamation me-1" />This may contain a {hints.join(", ")}. Remove personal details before sending.
                      <div className="form-check mt-1 mb-0"><input className="form-check-input" type="checkbox" id="ai-chk" checked={checked} onChange={(e) => setChecked(e.target.checked)} /><label className="form-check-label" htmlFor="ai-chk">I have checked: nothing here identifies a person.</label></div>
                    </div>
                  )}
                  {state === "error" && <div className="alert alert-danger small py-2 mt-2 mb-0" role="alert"><i className="bi bi-x-circle me-1" />{err}</div>}
                  <div className="d-flex flex-wrap gap-2 align-items-center mt-2">
                    <select className="form-select form-select-sm w-auto" aria-label="AI model" value={prefs.model} onChange={(e) => update({ model: e.target.value as Model })}>
                      {MODELS.map((m) => <option key={m.key} value={m.key}>{m.name} · {m.note}</option>)}
                    </select>
                    {ready && (
                      <button type="button" className="btn btn-link btn-sm p-0" onClick={() => update({ consent: false })}>Settings</button>
                    )}
                    <button type="button" className="btn btn-primary btn-sm ms-auto" disabled={!ready || !payload.trim() || (hints.length > 0 && !checked)} onClick={send}>
                      <i className="bi bi-send me-1" />Send for a draft
                    </button>
                  </div>
                </>
              )}

              {(state === "running" || state === "done") && (
                <>
                  <div className="small fw-semibold mb-1">{state === "running" ? <><span className="spinner-grow spinner-grow-sm text-primary me-2" aria-hidden="true" />Drafting…</> : "AI draft"}</div>
                  <div className="ai-reply" aria-live="polite">{reply || " "}</div>
                  <div className="small text-warning-emphasis mt-2"><i className="bi bi-exclamation-triangle me-1" />A draft, not a result. Check every number and claim against your own analysis before you use it.</div>
                  {state === "done" && check && check(reply).map((w) => <div key={w} className="small text-danger mt-1" role="alert"><i className="bi bi-x-octagon me-1" />{w}</div>)}
                  <div className="d-flex flex-wrap gap-2 mt-2">
                    {state === "running" ? (
                      <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => stop.current?.abort()}><i className="bi bi-stop-circle me-1" />Stop</button>
                    ) : (
                      <>
                        {uses.map((u) => <button key={u.label} type="button" className="btn btn-primary btn-sm" onClick={() => { u.run(reply); decide(u.label.toLowerCase()); setOpen(false); }}><i className={`bi ${u.icon} me-1`} />{u.label}</button>)}
                        <button type="button" className="btn btn-outline-secondary btn-sm" onClick={async () => { await navigator.clipboard.writeText(reply); decide("copied"); setOpen(false); }}><i className="bi bi-clipboard me-1" />Copy</button>
                        <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => setState("review")}><i className="bi bi-arrow-repeat me-1" />Edit and ask again</button>
                        <button type="button" className="btn btn-outline-danger btn-sm ms-auto" onClick={() => { decide("discarded"); setOpen(false); }}><i className="bi bi-trash me-1" />Discard</button>
                      </>
                    )}
                  </div>
                </>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
