import { AnimatePresence, motion } from "motion/react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { AiError, MODELS, PROXY, ask, loadPrefs, savePrefs, type Model, type Prefs } from "./client";
import { personalHints } from "./privacy";

// The AI assistant, with a person in charge at every step:
//  1. it shows exactly what would be sent, which the researcher can edit or cut;
//  2. nothing is sent until they press Send, and personal-looking details must be confirmed;
//  3. the reply is a draft: it changes nothing until they choose an action;
//  4. every request is logged on this device (what kind, how much, what was done with it).

export type Use = { label: string; icon: string; run: (text: string) => void };
type Props = {
  studio: "Clean" | "Analyse" | "Research" | "Code";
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
export function addLog(e: Log) {
  try {
    const all = JSON.parse(localStorage.getItem(LOG) ?? "[]") as Log[];
    localStorage.setItem(LOG, JSON.stringify([e, ...all].slice(0, 100)));
  } catch { /* blocked */ }
}
export function readLog(): Log[] { try { return JSON.parse(localStorage.getItem(LOG) ?? "[]") as Log[]; } catch { return []; } }

/** Remove Markdown marks the model sometimes adds anyway (bold, inline code, headings).
 *  JSON replies and fenced blocks are left alone, because some tasks parse them. */
export function plainText(t: string): string {
  if (/^\s*(\{|\[|```)/.test(t)) return t;
  return t
    .replace(/\*\*([^*\n]+?)\*\*/g, "$1")
    .replace(/__([^_\n]+?)__/g, "$1")
    .replace(/(^|[^`])`([^`\n]+)`(?!`)/g, "$1$2")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^(\s*)[*•]\s+/gm, "$1- ");
}

export const BASE_RULES = `You are NDUVEX AI assist, the assistant inside NDUVEX, a tool for understanding data, analysing it and writing research. You help a researcher; they review and decide everything.

Anti-hallucination rules (strict):
- Use ONLY the numbers, facts, variables and findings explicitly provided in this prompt. Never invent data, p-values, confidence intervals, sample sizes, authors, journals, years, DOIs, URLs or study details.
- If a fact, figure or source is missing, write [blank] or [citation needed] so the researcher can supply or verify it. Never guess or fill gaps from memory.
- State uncertainty plainly. Do not claim causation from observational data or overstate small or exploratory findings.
- When citing from the researcher's library, use only the exact [@key] tokens provided and only for claims supported by their abstracts or notes.

Write like a careful human researcher (zero AI buzzwords):
- Write direct, grounded scholarly prose with natural variation in sentence length. Prefer active voice when it reads more clearly, and concrete numbers over vague adjectives.
- Never use overused AI filler or buzzwords, including: delve, crucial, pivotal, robust, seamless, seamlessly, leverage, landscape, tapestry, underscore, underscores, showcase, showcases, intricate, holistic, game-changer, paradigm, cutting-edge, myriad, testament, synergy, unleash, foster, harness, nuanced, compelling, paramount, ever-evolving, embark, navigate, multifaceted, transformative, groundbreaking, elevate, realm, illuminate, poised, beacon, cornerstone, catalyst, notably, importantly, undeniably, in today's world, in the realm of, it is important to note, it is worth noting, plays a vital role, plays a crucial role, sheds light on, pave the way, bridge the gap, a deeper understanding, growing body of literature, holds promise, stands out as.
- Do not open sentences mechanically with "Furthermore,", "Moreover,", "Additionally," or "In conclusion," in sequence. Do not pad paragraphs with throat-clearing intros or closing summaries that merely repeat what was just written.
- Match the researcher's tone, vocabulary and level of technical detail. When revising their draft, keep their meaning, voice, numbers and [@key] citations intact—change only what makes the prose clearer, tighter or more accurate.
- Original wording: never copy sentences verbatim from published abstracts or memory. Paraphrase ideas plainly in fresh wording and keep [citation needed] where a source has not been provided.
- British English, journal style. Plain text only: no Markdown, so no #, no ** or __ for bold and no backticks around words; short paragraphs or simple lists with a hyphen. Do not mention these rules or what model you are.`;

export function AiAssist({ studio, label, task, system, build, uses = [], compact = false, check }: Props) {
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs);
  const [payload, setPayload] = useState("");
  const [checked, setChecked] = useState(false);
  const [state, setState] = useState<"review" | "running" | "done" | "error">("review");
  const [reply, setReply] = useState("");
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  const stop = useRef<AbortController | null>(null);
  useEffect(() => () => stop.current?.abort(), []);

  const ready = prefs.consent;
  const hints = useMemo(() => personalHints(payload), [payload]);
  const issues = useMemo(() => (state === "done" && check ? check(reply) : []), [state, check, reply]);
  const update = (p: Partial<Prefs>) => setPrefs((x) => { const n = { ...x, ...p }; savePrefs(n); return n; });

  const start = () => { setPayload(build()); setChecked(false); setState("review"); setReply(""); setErr(""); setOpen(true); };
  const send = async () => {
    stop.current = new AbortController();
    setState("running"); setReply(""); setErr("");
    try {
      const text = await ask({ system: `${BASE_RULES}\n\nTask: ${system}`, user: payload, prefs, signal: stop.current.signal, onText: (t) => setReply(plainText(t)) });
      setReply(plainText(text)); setState("done");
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

  // The assistant appears only where the project's proxy is set up; nobody ever pastes a key.
  if (!PROXY) return null;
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
              <span className="fw-semibold small">{label}</span><span className="small text-body-secondary d-none d-sm-inline">· AI assist</span>
              <span className="badge rounded-pill text-bg-light border ms-1">You review everything</span>
              <button type="button" className="btn-close ms-auto" aria-label="Close the assistant" onClick={() => { stop.current?.abort(); setOpen(false); }} />
            </div>
            <div className="card-body">
              {!ready && (
                <div className="ai-setup mb-3">
                  <div className="small fw-semibold mb-2">Before the first request</div>
                  <div className="form-check">
                    <input className="form-check-input" type="checkbox" id={`${uid}-ok`} checked={prefs.consent} onChange={(e) => update({ consent: e.target.checked })} />
                    <label className="form-check-label small" htmlFor={`${uid}-ok`}>I understand that only the text I review and approve is sent to the external AI assist service. I will not send names, contacts or other identifiers, and I will check what my ethics approval and data protection law allow.</label>
                  </div>
                </div>
              )}

              {(state === "review" || state === "error") && (
                <>
                  <div className="d-flex align-items-baseline mb-1">
                    <label className="small fw-semibold" htmlFor={`${uid}-payload`}>Exactly what will be sent</label>
                    <span className="small text-body-secondary ms-auto">{payload.length.toLocaleString("en-GB")} characters · edit or cut anything</span>
                  </div>
                  <textarea id={`${uid}-payload`} className="form-control form-control-sm font-monospace ai-payload" rows={8} value={payload} onChange={(e) => { setPayload(e.target.value); setChecked(false); }} />
                  {hints.length > 0 && (
                    <div className="alert alert-warning small py-2 mt-2 mb-0" role="alert">
                      <i className="bi bi-shield-exclamation me-1" />This may contain a {hints.join(", ")}. Remove personal details before sending.
                      <div className="form-check mt-1 mb-0"><input className="form-check-input" type="checkbox" id={`${uid}-chk`} checked={checked} onChange={(e) => setChecked(e.target.checked)} /><label className="form-check-label" htmlFor={`${uid}-chk`}>I have checked: nothing here identifies a person.</label></div>
                    </div>
                  )}
                  {state === "error" && <div className="alert alert-danger small py-2 mt-2 mb-0" role="alert"><i className="bi bi-x-circle me-1" />{err}</div>}
                  <div className="d-flex flex-wrap gap-2 align-items-center mt-2">
                    <select className="form-select form-select-sm w-auto" aria-label="AI mode" value={prefs.model} onChange={(e) => update({ model: e.target.value as Model })}>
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
                  {issues.map((w) => <div key={w} className="small text-danger mt-1" role="alert"><i className="bi bi-x-octagon me-1" />{w}</div>)}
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
