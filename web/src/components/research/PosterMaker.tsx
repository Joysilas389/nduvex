import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AiAssist } from "../../ai/AiAssist";
import { useProject } from "../../project/store";
import { getStudyType } from "../../project/studyTemplates";
import { FONTS, LAYOUTS, MOTIFS, PALETTES, PRESETS, type Palette } from "./posterThemes";
import { H, Sheet, W, type ChartKind, type Figure, type Outcome, type Poster, type Stat } from "./PosterSheet";
import { STUDIO_TEMPLATES, StudioPosterSheet, TEMPLATE_CATEGORIES, TemplateThumb, type HeroMode, type StudioTemplateId, type TemplateCategory } from "./PosterTemplates";

// A conference poster builder. Everything stays in this browser: pictures are read as
// data URLs, drafts are kept in localStorage without pictures, and print gives a vector PDF.

const STORE = "nduvex-poster-draft-v2";

const KINDS: { key: ChartKind; name: string; hint: string }[] = [
  { key: "waffle", name: "Waffle (shares of 100)", hint: "One line per group: Label, count" },
  { key: "columns", name: "Columns over time", hint: "First line: # Series 1, Series 2. Then: Label, a, b" },
  { key: "donut", name: "Donut (one share)", hint: "First line is the share shown: Label, count. Then the rest." },
  { key: "bars", name: "Bars", hint: "One line per bar: Label, count" },
  { key: "image", name: "Picture", hint: "Add a PNG or SVG, for example one exported from Analyse › Charts" },
];

// The template uses brackets for words and round sample numbers for the drawings.
const BLANK: Poster = {
  kicker: "[Study type · Place, Country]",
  title: "[Your main finding as one sentence.]",
  titleHi: "[The second sentence that says why it matters.]",
  authors: "[Authors] · [Affiliations] · [Contact email]",
  stats: [
    { value: "[n]", label: "[records or participants, and the period]" },
    { value: "[%]", label: "[the headline proportion]" },
    { value: "[x in y]", label: "[a second key result]" },
    { value: "[%]", label: "[the estimate, with its 95% CI]" },
  ],
  flowEyebrow: "[From first contact to outcome]",
  flowTitle: "[What happened to the people who needed more: a headline sentence.]",
  total: "400", flagged: "12", dotCaption: "[Every dot is one record. Sample numbers: replace with yours.]",
  outcomes: [
    { n: "4", label: "[First outcome]", desc: "[what it means]" },
    { n: "3", label: "[Second outcome]", desc: "[what it means]" },
    { n: "5", label: "[Nothing recorded]", desc: "[what it means]" },
  ],
  endValue: "0", endLabel: "[the end point that matters]",
  figures: [
    { title: "[Headline: what the shares show]", kind: "waffle", data: "[Group A], 70\n[Group B], 20\n[Group C], 6\n[Group D], 4", note: "[What each square is, and the n.]", src: "" },
    { title: "[Headline: how it changed over time]", kind: "columns", data: "# [Series 1], [Series 2]\nJan, 12, 4\nFeb, 18, 6\nMar, 30, 22\nApr, 24, 9\nMay, 20, 14\nJun, 8, 30\nJul, 16, 10\nAug, 22, 12", note: "[One sentence on the pattern.]", src: "" },
    { title: "[Headline: who or where]", kind: "donut", data: "[The share shown], 80\n[The rest], 20", note: "[One sentence on the split.]", src: "" },
  ],
  intro: "[Why this matters: the burden, and what is not yet known. Then what you set out to do.]",
  methods: "[Design, setting, dates and who was included.]\n[The test or measure.]\n[Statistical methods and the software used.]",
  conclusion: "[What the findings mean, in one sentence.]",
  conclusionHi: "[The one thing a reader should remember.]",
  actions: "[First change]\n[Second change]\n[Third change]\n[Fourth change]",
  refs: "[Author A, et al. Journal Year;Volume:Pages.] · [Author B, et al. Journal Year;Volume:Pages.]",
  ack: "[Funding and acknowledgements] · Ethics: [committee, reference]. Analysed in NDUVEX on the researcher's own device.",
  qr: "QR code to the full paper",
  palette: 0, font: 0, square: false, layout: 0, motif: 2,
};

const str = (x: unknown, d: string) => (typeof x === "string" ? x : d);

/** Merge a stored or opened poster onto the template, keeping only well-formed values. */
function clean(v: Partial<Poster>, keepPictures: boolean): Poster {
  const o: Poster = { ...BLANK };
  for (const k of Object.keys(BLANK) as (keyof Poster)[]) {
    if (typeof BLANK[k] === "string") (o as Record<string, unknown>)[k] = str(v[k], BLANK[k] as string);
  }
  o.palette = Number.isInteger(v.palette) && PALETTES[v.palette as number] ? (v.palette as number) : 0;
  o.font = Number.isInteger(v.font) && FONTS[v.font as number] ? (v.font as number) : 0;
  o.square = v.square === true;
  o.layout = Number.isInteger(v.layout) && LAYOUTS[v.layout as number] ? (v.layout as number) : 0;
  o.motif = Number.isInteger(v.motif) && MOTIFS[v.motif as number] ? (v.motif as number) : BLANK.motif;
  o.stats = BLANK.stats.map((s, k) => ({ value: str(v.stats?.[k]?.value, s.value), label: str(v.stats?.[k]?.label, s.label) }));
  o.outcomes = BLANK.outcomes.map((s, k) => ({ n: str(v.outcomes?.[k]?.n, s.n), label: str(v.outcomes?.[k]?.label, s.label), desc: str(v.outcomes?.[k]?.desc, s.desc) }));
  o.figures = BLANK.figures.map((f, k) => {
    const g = v.figures?.[k];
    const src = str(g?.src, "");
    return {
      title: str(g?.title, f.title), data: str(g?.data, f.data), note: str(g?.note, f.note),
      kind: KINDS.some((x) => x.key === g?.kind) ? (g!.kind as ChartKind) : f.kind,
      // Only pictures carried inside the file itself, never a link to elsewhere.
      src: keepPictures && /^data:image\/(png|jpeg|gif|webp|svg\+xml);base64,/.test(src) ? src : "",
    };
  });
  return o;
}

function load(): Poster {
  try {
    const s = localStorage.getItem(STORE);
    if (s) return clean(JSON.parse(s) as Partial<Poster>, false);
  } catch { /* a broken draft falls back to the template */ }
  return BLANK;
}

function Swatch({ c }: { c: Palette }) {
  return (
    <span className="poster-swatch" style={{ background: c.paper, borderColor: c.line }} aria-hidden="true">
      <span style={{ background: c.ink }} /><span style={{ background: c.accent }} /><span style={{ background: c.hl }} />
    </span>
  );
}

/** A thumbnail sketch of each layout: dark blocks for colour, light ones for content. */
function LayoutIcon({ k }: { k: number }) {
  const { base, v } = LAYOUTS[k];
  const D = "var(--bs-primary)", L = "var(--bs-secondary-bg)", M = "var(--bs-secondary-color)";
  const rx = v.includes("lv-sharp") ? 0 : v.includes("lv-round") ? 3 : 1.5;
  const r = (x: number, y: number, w: number, h: number, f: string, o = 1) => <rect x={x} y={y} width={w} height={h} rx={rx} fill={f} opacity={o} />;
  const parts = [
    <>{r(0, 0, 40, 14, D)}{r(4, 11, 32, 6, L)}{r(4, 20, 32, 9, M, 0.5)}{r(4, 32, 10, 9, L)}{r(15, 32, 10, 9, L)}{r(26, 32, 10, 9, L)}{r(4, 44, 15, 10, L)}{r(21, 44, 15, 10, D, 0.85)}</>,
    <>{r(0, 0, 14, 56, D)}{r(17, 3, 20, 13, M, 0.5)}{r(17, 19, 9, 10, L)}{r(28, 19, 9, 10, L)}{r(17, 32, 9, 10, L)}{r(28, 32, 9, 10, L)}{r(17, 45, 20, 8, L)}</>,
    <>{r(0, 0, 40, 15, D)}{r(27, 3, 10, 9, "var(--bs-warning)")}{r(0, 15, 40, 5, M)}{r(4, 23, 32, 8, M, 0.5)}{r(4, 34, 10, 9, L)}{r(15, 34, 10, 9, L)}{r(26, 34, 10, 9, L)}{r(4, 46, 32, 8, L)}</>,
    <>{r(4, 3, 32, 7, M, 0.6)}{r(0, 12, 40, 1.5, D)}{r(4, 15, 7, 3, M)}{r(13, 15, 7, 3, M)}{r(22, 15, 7, 3, M)}{r(31, 15, 5, 3, M)}{r(4, 22, 11, 32, L)}{r(18, 22, 18, 10, M, 0.5)}{r(18, 34, 8, 9, L)}{r(28, 34, 8, 9, L)}{r(18, 45, 18, 9, D, 0.85)}</>,
    <>{r(0, 0, 40, 16, D)}{r(0, 17, 40, 11, M, 0.35)}{r(4, 31, 10, 10, L)}{r(15, 31, 10, 10, L)}{r(26, 31, 10, 10, L)}{r(4, 44, 15, 10, L)}{r(21, 44, 15, 10, D, 0.85)}</>,
  ];
  return (
    <svg viewBox="0 0 40 56" width="40" height="56" aria-hidden="true">
      <rect width="40" height="56" rx="2" fill="var(--bs-body-bg)" stroke="var(--bs-border-color)" />
      <g transform={v.includes("lv-mirror") ? "matrix(-1 0 0 1 40 0)" : undefined} opacity={v.includes("lv-grad") ? 0.85 : 1}>{parts[base]}</g>
      {v.includes("lv-frame") && <rect x="1.5" y="1.5" width="37" height="53" rx="1.5" fill="none" stroke="var(--bs-warning)" strokeWidth="1.2" />}
    </svg>
  );
}

/** Read a suggested look ({"layout": name, "colours": name, "type": name, "pattern": name}) into indices. */
function readLook(text: string): Partial<Pick<Poster, "layout" | "palette" | "font" | "motif">> | null {
  const a = text.indexOf("{"), b = text.lastIndexOf("}");
  try {
    const o = JSON.parse(text.slice(a, b + 1)) as Record<string, unknown>;
    const at = (list: { name: string }[] | string[], v: unknown) => { const i = list.findIndex((x) => (typeof x === "string" ? x : x.name).toLowerCase() === String(v).toLowerCase()); return i < 0 ? undefined : i; };
    const out = { layout: at(LAYOUTS, o.layout), palette: at(PALETTES, o.colours), font: at(FONTS, o.type), motif: at(MOTIFS, o.pattern) };
    return Object.values(out).some((x) => x !== undefined) ? Object.fromEntries(Object.entries(out).filter(([, x]) => x !== undefined)) : null;
  } catch { return null; }
}

type TextKey = { [K in keyof Poster]: Poster[K] extends string ? K : never }[keyof Poster];

export function PosterMaker() {
  const { active, assets } = useProject();
  const [d, setD] = useState<Poster>(load);
  const set = <K extends keyof Poster>(k: K, v: Poster[K]) => setD((x) => ({ ...x, [k]: v }));
  const wrap = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.4);
  const [overflow, setOverflow] = useState(false);
  const [saved, setSaved] = useState(false);
  const [showBleed, setShowBleed] = useState(false);
  const [showSafe, setShowSafe] = useState(false);
  const [showGrid, setShowGrid] = useState(false);
  const [studioTpl, setStudioTpl] = useState<StudioTemplateId | "classic">("swiss");
  const [heroMode, setHeroMode] = useState<HeroMode>("visual");
  const [tplCat, setTplCat] = useState<TemplateCategory>("All");
  const [useCustomPal, setUseCustomPal] = useState(false);
  const [zoomMode, setZoomMode] = useState<"fit" | "75" | "100">("fit");
  const effScale = zoomMode === "fit" ? scale : zoomMode === "75" ? 0.75 : 1;
  const figureAssets = assets.filter((a) => a.kind === "figure" && a.imageDataUrl);
  const qrTooLong = new TextEncoder().encode(d.qr.trim()).length > 106;
  const darkInkWarn = !!PALETTES[d.palette]?.dark;

  const pullFromPaper = () => {
    if (!active) return;
    const st = getStudyType(active.studyType);
    setD((x) => ({
      ...x,
      kicker: `${st.label.toUpperCase()} · ${st.guideline}`,
      title: active.meta.title || active.name,
      authors: active.meta.authors || x.authors,
      intro: active.meta.researchQuestion || active.meta.objectives || x.intro,
      conclusion: active.meta.keyFindings || active.meta.resultsNotes.slice(0, 220) || x.conclusion,
      figures: x.figures.map((f, i) =>
        figureAssets[i]
          ? { ...f, kind: "image", title: figureAssets[i].title, src: figureAssets[i].imageDataUrl ?? "", note: figureAssets[i].caption }
          : f,
      ),
    }));
  };

  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const measure = () => {
      const cs = getComputedStyle(el);
      const padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
      const innerW = Math.max(120, el.clientWidth - padX);
      setScale(innerW / W);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // Keep the words (not the pictures) as a draft on this device.
  useEffect(() => {
    const t = setTimeout(() => {
      try { localStorage.setItem(STORE, JSON.stringify({ ...d, figures: d.figures.map((f) => ({ ...f, src: "" })) })); } catch { /* storage full or blocked */ }
    }, 400);
    return () => clearTimeout(t);
  }, [d]);
  // Warn when the content no longer fits on the A0 sheet (covers both Classic .pv and Studio .nd-pt templates).
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      const el = sheet.current?.querySelector<HTMLElement>(".pv, .nd-pt");
      if (!el) return;
      const ft = el.querySelector<HTMLElement>(".ft, .nd-pt-foot"), side = el.querySelector<HTMLElement>(".side");
      const prev = ft?.previousElementSibling as HTMLElement | null;
      const last = (prev?.classList.contains("body") ? prev.lastElementChild : prev) as HTMLElement | null;
      const cut = (e: HTMLElement) => [...e.children].some((c) => c.getBoundingClientRect().bottom > e.getBoundingClientRect().bottom + 1);
      setOverflow(el.scrollHeight > el.clientHeight + 2 || !!(side && cut(side)) || !!(last && ft && last.getBoundingClientRect().bottom > ft.getBoundingClientRect().top + 1));
    });
    return () => cancelAnimationFrame(id);
  }, [d, scale, studioTpl, heroMode, useCustomPal]);

  const setFig = (k: number, key: keyof Figure, v: string) => setD((x) => ({ ...x, figures: x.figures.map((f, j) => (j === k ? { ...f, [key]: v } : f)) }));
  const setStat = (k: number, key: keyof Stat, v: string) => setD((x) => ({ ...x, stats: x.stats.map((s, j) => (j === k ? { ...s, [key]: v } : s)) }));
  const setOut = (k: number, key: keyof Outcome, v: string) => setD((x) => ({ ...x, outcomes: x.outcomes.map((s, j) => (j === k ? { ...s, [key]: v } : s)) }));
  const pickFigure = (k: number, file: File | undefined) => {
    if (!file) return;
    const rd = new FileReader();
    rd.onload = () => setD((x) => ({ ...x, figures: x.figures.map((f, j) => (j === k ? { ...f, kind: "image", src: String(rd.result) } : f)) }));
    rd.readAsDataURL(file);
  };
  const exportJson = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(d, null, 2)], { type: "application/json" }));
    a.download = "poster.nduvex.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    setSaved(true);
    setTimeout(() => setSaved(false), 1600);
  };
  const importJson = (file: File | undefined) => {
    if (!file) return;
    file.text().then((t) => {
      try { setD(clean(JSON.parse(t) as Partial<Poster>, true)); } catch { /* not a poster file */ }
    });
  };
  const field = (label: string, k: TextKey, rows = 0, hint?: string) => (
    <div className="mb-3">
      <label className="form-label small fw-semibold mb-1" htmlFor={`pm-${k}`}>{label}</label>
      {rows ? <textarea id={`pm-${k}`} className="form-control form-control-sm" rows={rows} value={d[k]} onChange={(e) => set(k, e.target.value)} />
        : <input id={`pm-${k}`} className="form-control form-control-sm" value={d[k]} onChange={(e) => set(k, e.target.value)} />}
      {hint && <div className="form-text">{hint}</div>}
    </div>
  );

  return (
    <div className="row g-4">
      <div className="col-xl-5 order-2 order-xl-1">
        <div className="card shadow-sm mb-3">
          <div className="card-header fw-semibold"><i className="bi bi-palette me-2" />Style</div>
          <div className="card-body">
            <div className="small fw-semibold mb-2">Pick one of 20 styles</div>
            <div className="poster-presets mb-3" role="listbox" aria-label="Poster styles">
              {PRESETS.map((s, k) => {
                const on = d.palette === s.palette && d.font === s.font && d.layout === s.layout;
                return (
                  <button key={s.name} type="button" role="option" aria-selected={on} className={`poster-preset${on ? " on" : ""}`} onClick={() => setD((x) => ({ ...x, palette: s.palette, font: s.font, layout: s.layout }))} title={`${s.name} · ${LAYOUTS[s.layout].name} · ${FONTS[s.font].name}`}>
                    <Swatch c={PALETTES[s.palette]} /><span className="small">{k + 1}. {s.name}<span className="d-block text-body-secondary" style={{ fontSize: ".72rem" }}>{LAYOUTS[s.layout].name}</span></span>
                  </button>
                );
              })}
            </div>
            <div className="small fw-semibold mb-2">Layout <span className="fw-normal text-body-secondary">· {LAYOUTS.length} to choose from</span></div>
            <div className="poster-layouts mb-3" role="radiogroup" aria-label="Poster layout">
              {LAYOUTS.map((l, k) => (
                <button key={l.name} type="button" role="radio" aria-checked={d.layout === k} className={`poster-layout${d.layout === k ? " on" : ""}`} onClick={() => set("layout", k)} title={l.hint}>
                  <LayoutIcon k={k} /><span className="small">{l.name}</span>
                </button>
              ))}
            </div>
            <div className="mb-3">
              <AiAssist studio="Research" label="Suggest a layout and style with AI" task="suggest poster look" compact
                system={`Recommend a poster look for this study. Reply with JSON only: {"layout": "...", "colours": "...", "type": "...", "pattern": "...", "why": "two sentences"}. Choose names exactly from these lists.\nLayouts: ${LAYOUTS.map((l) => `${l.name} (${l.hint})`).join("; ")}.\nColours: ${PALETTES.map((p) => p.name + (p.dark ? " (dark)" : "")).join(", ")}.\nType: ${FONTS.map((f) => f.name).join(", ")}.\nPatterns: ${MOTIFS.join(", ")}.\nFit the look to the field and the message: a single striking number suits a big-number layout; a patient pathway suits a cascade or bands; text-heavy work suits editorial. Prefer light colours for print and high contrast for large halls. Avoid national-flag colour schemes.`}
                build={() => [`Kicker: ${d.kicker}`, `Title: ${d.title} ${d.titleHi}`, `Key numbers: ${d.stats.map((x) => `${x.value} ${x.label}`).join("; ")}`, `Figures: ${d.figures.map((f) => `${f.kind}: ${f.title}`).join("; ")}`, `Conclusion: ${d.conclusion} ${d.conclusionHi}`].join("\n")}
                uses={[{ label: "Apply this look", icon: "bi-magic", run: (r) => { const look = readLook(r); if (look) setD((x) => ({ ...x, ...look })); } }]} />
            </div>
            <div className="row g-2">
              <div className="col-sm-4">
                <label className="form-label small mb-1" htmlFor="pm-motif">Header pattern</label>
                <select id="pm-motif" className="form-select form-select-sm" value={d.motif} onChange={(e) => set("motif", Number(e.target.value))}>
                  {MOTIFS.map((m, k) => <option key={m} value={k}>{m}</option>)}
                </select>
              </div>
              <div className="col-sm-4">
                <label className="form-label small mb-1" htmlFor="pm-pal">Colours</label>
                <select id="pm-pal" className="form-select form-select-sm" value={d.palette} onChange={(e) => set("palette", Number(e.target.value))}>
                  {PALETTES.map((p, k) => <option key={p.name} value={k}>{p.name}{p.dark ? " (dark)" : ""}</option>)}
                </select>
              </div>
              <div className="col-sm-4">
                <label className="form-label small mb-1" htmlFor="pm-font">Type</label>
                <select id="pm-font" className="form-select form-select-sm" value={d.font} onChange={(e) => set("font", Number(e.target.value))}>
                  {FONTS.map((f, k) => <option key={f.name} value={k}>{f.name}</option>)}
                </select>
              </div>
              <div className="col-sm-4 d-flex align-items-end">
                <div className="form-check mb-1">
                  <input id="pm-sq" className="form-check-input" type="checkbox" checked={d.square} onChange={(e) => set("square", e.target.checked)} />
                  <label className="form-check-label small" htmlFor="pm-sq">Square corners</label>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="card shadow-sm mb-3">
          <div className="card-header fw-semibold"><i className="bi bi-type me-2" />Title and key numbers</div>
          <div className="card-body">
            {field("Line above the title", "kicker")}
            {field("Title", "title", 2, "State the finding as a sentence, not a topic.")}
            {field("Highlighted second sentence", "titleHi", 2, "Shown in the highlight colour. Leave empty to drop it.")}
            {field("Authors and affiliations", "authors")}
            <div className="small fw-semibold mb-1">Key numbers</div>
            {d.stats.map((s, k) => (
              <div className="input-group input-group-sm mb-2" key={k}>
                <input className="form-control" style={{ maxWidth: 110 }} aria-label={`Number ${k + 1}`} value={s.value} onChange={(e) => setStat(k, "value", e.target.value)} />
                <input className="form-control" aria-label={`What number ${k + 1} means`} value={s.label} onChange={(e) => setStat(k, "label", e.target.value)} />
              </div>
            ))}
            <div className="form-text">The last number is highlighted. Leave a number empty to drop it.</div>
          </div>
        </div>

        <div className="card shadow-sm mb-3">
          <div className="card-header fw-semibold"><i className="bi bi-diagram-3 me-2" />The flow: from everyone to what happened</div>
          <div className="card-body">
            {field("Small heading", "flowEyebrow")}
            {field("Headline", "flowTitle", 2)}
            <div className="row g-2 mb-2">
              <div className="col-6"><label className="form-label small mb-1" htmlFor="pm-total">Everyone (dots)</label><input id="pm-total" className="form-control form-control-sm" inputMode="numeric" value={d.total} onChange={(e) => set("total", e.target.value)} /></div>
              <div className="col-6"><label className="form-label small mb-1" htmlFor="pm-flag">Highlighted dots</label><input id="pm-flag" className="form-control form-control-sm" inputMode="numeric" value={d.flagged} onChange={(e) => set("flagged", e.target.value)} /></div>
            </div>
            {field("Caption under the dots", "dotCaption")}
            <div className="small fw-semibold mb-1">What happened to the highlighted ones (up to 3 groups)</div>
            {d.outcomes.map((o, k) => (
              <div className="input-group input-group-sm mb-2" key={k}>
                <input className="form-control" style={{ maxWidth: 64 }} aria-label={`Group ${k + 1} count`} value={o.n} onChange={(e) => setOut(k, "n", e.target.value)} />
                <input className="form-control" aria-label={`Group ${k + 1} name`} value={o.label} onChange={(e) => setOut(k, "label", e.target.value)} />
                <input className="form-control" aria-label={`Group ${k + 1} detail`} value={o.desc} onChange={(e) => setOut(k, "desc", e.target.value)} />
              </div>
            ))}
            <div className="row g-2">
              <div className="col-4"><label className="form-label small mb-1" htmlFor="pm-end">End number</label><input id="pm-end" className="form-control form-control-sm" value={d.endValue} onChange={(e) => set("endValue", e.target.value)} /></div>
              <div className="col-8"><label className="form-label small mb-1" htmlFor="pm-endl">What it counts</label><input id="pm-endl" className="form-control form-control-sm" value={d.endLabel} onChange={(e) => set("endLabel", e.target.value)} /></div>
            </div>
          </div>
        </div>

        <div className="card shadow-sm mb-3">
          <div className="card-header fw-semibold"><i className="bi bi-bar-chart-line me-2" />Charts</div>
          <div className="card-body">
            {d.figures.map((f, k) => (
              <div key={k} className={k ? "pt-3 mt-3 border-top" : ""}>
                <div className="d-flex align-items-center gap-2 mb-2">
                  <span className="fw-semibold small flex-grow-1">Chart {k + 1}</span>
                  <select className="form-select form-select-sm w-auto" aria-label={`Chart ${k + 1} type`} value={f.kind} onChange={(e) => setFig(k, "kind", e.target.value)}>
                    {KINDS.map((x) => <option key={x.key} value={x.key}>{x.name}</option>)}
                  </select>
                </div>
                <input className="form-control form-control-sm mb-2" aria-label={`Chart ${k + 1} headline`} value={f.title} onChange={(e) => setFig(k, "title", e.target.value)} />
                {f.kind === "image" ? (
                  <div className="d-flex flex-wrap gap-2 mb-2">
                    <label className="btn btn-outline-primary btn-sm mb-0"><i className="bi bi-upload me-1" />{f.src ? "Replace picture" : "Add picture"}
                      <input type="file" hidden accept="image/png,image/jpeg,image/svg+xml,image/webp" onChange={(e) => { pickFigure(k, e.target.files?.[0]); e.target.value = ""; }} />
                    </label>
                    {figureAssets.length > 0 && (
                      <select
                        className="form-select form-select-sm w-auto"
                        aria-label={`Use saved chart for Chart ${k + 1}`}
                        defaultValue=""
                        onChange={(e) => {
                          const hit = figureAssets.find((a) => a.id === e.target.value);
                          if (hit?.imageDataUrl) {
                            setD((x) => ({ ...x, figures: x.figures.map((fig, j) => (j === k ? { ...fig, kind: "image", title: hit.title, src: hit.imageDataUrl!, note: hit.caption } : fig)) }));
                          }
                          e.target.value = "";
                        }}
                      >
                        <option value="">Use project chart…</option>
                        {figureAssets.map((a) => <option key={a.id} value={a.id}>{a.title}</option>)}
                      </select>
                    )}
                    {f.src && <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => setFig(k, "src", "")} aria-label={`Remove chart ${k + 1} picture`}><i className="bi bi-x-lg" /></button>}
                  </div>
                ) : (
                  <textarea className="form-control form-control-sm font-monospace mb-1" rows={4} aria-label={`Chart ${k + 1} data`} value={f.data} onChange={(e) => setFig(k, "data", e.target.value)} />
                )}
                <div className="form-text mt-0 mb-2">{KINDS.find((x) => x.key === f.kind)?.hint}</div>
                <input className="form-control form-control-sm" aria-label={`Chart ${k + 1} note`} value={f.note} onChange={(e) => setFig(k, "note", e.target.value)} />
              </div>
            ))}
            <div className="form-text mt-2">Clear a chart's headline and data to drop it; the others widen to fill the row.</div>
          </div>
        </div>

        <div className="card shadow-sm mb-3">
          <div className="card-header fw-semibold"><i className="bi bi-text-paragraph me-2" />Text</div>
          <div className="card-body">
            {field("Why this study", "intro", 4)}
            {field("What we did", "methods", 3, "One step per line, up to three.")}
            {field("What this means", "conclusion", 2)}
            {field("Highlighted take-home", "conclusionHi", 2)}
            {field("What would change it", "actions", 4, "One action per line, up to four.")}
            {field("References", "refs", 2, "Cite only sources you have read; check every one.")}
            {field("Funding, ethics and acknowledgements", "ack", 2)}
            {field("Text in the QR box", "qr")}
            <button type="button" className="btn btn-outline-danger btn-sm" onClick={() => setD({ ...BLANK, palette: d.palette, font: d.font, square: d.square, layout: d.layout, motif: d.motif })}><i className="bi bi-arrow-counterclockwise me-1" />Start again from the template</button>
          </div>
        </div>
      </div>

      <div className="col-xl-7 order-1 order-xl-2">
        <div className="poster-stage">
          <div className="d-flex flex-wrap gap-2 align-items-center mb-2">
            <button type="button" className="btn btn-primary btn-sm" onClick={() => window.print()}><i className="bi bi-printer me-1" />Print / PDF (A0)</button>
            {active && (
              <button type="button" className="btn btn-outline-primary btn-sm" onClick={pullFromPaper} title="Pull title, authors, question, and charts from active project">
                <i className="bi bi-magic me-1" />Pull from paper
              </button>
            )}
            <button type="button" className="btn btn-outline-secondary btn-sm" onClick={exportJson}><i className="bi bi-download me-1" />{saved ? "Saved" : "Save file"}</button>
            <label className="btn btn-outline-secondary btn-sm mb-0"><i className="bi bi-folder2-open me-1" />Open
              <input type="file" hidden accept=".json,application/json" onChange={(e) => { importJson(e.target.files?.[0]); e.target.value = ""; }} />
            </label>
          </div>
          {/* Photoshop / InDesign Canvas Guides & Preflight Strip */}
          <div className="d-flex flex-wrap gap-2 align-items-center mb-2 p-2 rounded border bg-body-tertiary small">
            <span className="fw-semibold text-body-secondary me-1"><i className="bi bi-grid-3x3 me-1" />Guides:</span>
            <button type="button" className={`btn btn-sm py-0 px-2 ${showBleed ? "btn-danger" : "btn-outline-secondary"}`} aria-pressed={showBleed} onClick={() => setShowBleed((v) => !v)}>Bleed 3mm</button>
            <button type="button" className={`btn btn-sm py-0 px-2 ${showSafe ? "btn-info" : "btn-outline-secondary"}`} aria-pressed={showSafe} onClick={() => setShowSafe((v) => !v)}>Safe zone</button>
            <button type="button" className={`btn btn-sm py-0 px-2 ${showGrid ? "btn-primary" : "btn-outline-secondary"}`} aria-pressed={showGrid} onClick={() => setShowGrid((v) => !v)}>12-col grid</button>
            <div className="ms-auto d-flex flex-wrap gap-1 align-items-center">
              <div className="btn-group btn-group-sm" role="group" aria-label="Preview zoom">
                {(["fit", "75", "100"] as const).map((z) => (
                  <button key={z} type="button" className={`btn py-0 px-2 ${zoomMode === z ? "btn-dark" : "btn-outline-secondary"}`} style={{ fontSize: ".72rem" }} onClick={() => setZoomMode(z)}>
                    {z === "fit" ? "Fit" : `${z}%`}
                  </button>
                ))}
              </div>
              <span className="badge text-bg-light border font-monospace d-none sm-inline" style={{ fontSize: ".7rem" }}>
                A0 · {Math.round(effScale * 100)}%
              </span>
              <span className={`badge ${overflow ? "text-bg-warning" : "text-bg-success-subtle text-success-emphasis"}`}>
                <i className={`bi ${overflow ? "bi-exclamation-triangle" : "bi-check-circle"} me-1`} />{overflow ? "Overflow" : "Fits A0"}
              </span>
              {qrTooLong && <span className="badge text-bg-warning">QR &gt; 106 bytes</span>}
              {darkInkWarn && studioTpl === "classic" && <span className="badge text-bg-secondary" title="Full-bleed dark posters use heavy ink on matte stock">High ink</span>}
            </div>
          </div>

          {/* 12 Art-Directed Studio Templates Gallery + Category Filters */}
          <div className="mb-2 p-2 rounded border bg-body-tertiary">
            <div className="d-flex flex-wrap gap-1 align-items-center mb-2">
              <span className="small fw-semibold me-1"><i className="bi bi-grid-1x2 me-1 text-primary" />Templates ({STUDIO_TEMPLATES.length + 1})</span>
              {TEMPLATE_CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  className={`btn btn-sm py-0 px-2 rounded-pill ${tplCat === cat ? "btn-primary" : "btn-outline-secondary"}`}
                  style={{ fontSize: ".75rem" }}
                  onClick={() => setTplCat(cat)}
                >
                  {cat}
                </button>
              ))}
              {studioTpl !== "classic" && (
                <div className="ms-auto d-flex flex-wrap gap-2 align-items-center">
                  <div className="form-check form-switch mb-0 small">
                    <input id="pm-recolor" className="form-check-input" type="checkbox" checked={useCustomPal} onChange={(e) => setUseCustomPal(e.target.checked)} />
                    <label className="form-check-label" htmlFor="pm-recolor">Use palette</label>
                  </div>
                  <select className="form-select form-select-sm w-auto py-0" style={{ fontSize: ".75rem" }} aria-label="Poster hero mode" value={heroMode} onChange={(e) => setHeroMode(e.target.value as HeroMode)}>
                    <option value="visual">Hero: Figures</option>
                    <option value="metrics">Hero: Key metrics</option>
                    <option value="cascade">Hero: Study flow</option>
                  </select>
                </div>
              )}
            </div>
            <div className="nd-tpl-gallery" role="listbox" aria-label="Poster templates">
              {STUDIO_TEMPLATES.filter((t) => tplCat === "All" || t.category === tplCat).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="option"
                  aria-selected={studioTpl === t.id}
                  className={`nd-tpl-card${studioTpl === t.id ? " on" : ""}`}
                  onClick={() => setStudioTpl(t.id)}
                  title={t.desc}
                >
                  <TemplateThumb id={t.id} />
                  <span className="lh-sm overflow-hidden">
                    <span className="d-block small fw-semibold text-truncate">{t.name}</span>
                    <span className="d-block text-body-secondary text-truncate" style={{ fontSize: ".68rem" }}>{t.vibe}</span>
                  </span>
                </button>
              ))}
              {tplCat === "All" && (
                <button
                  type="button"
                  role="option"
                  aria-selected={studioTpl === "classic"}
                  className={`nd-tpl-card${studioTpl === "classic" ? " on" : ""}`}
                  onClick={() => setStudioTpl("classic")}
                  title="Original 30-skin classic poster layouts"
                >
                  <LayoutIcon k={d.layout} />
                  <span className="lh-sm overflow-hidden">
                    <span className="d-block small fw-semibold text-truncate">Classic</span>
                    <span className="d-block text-body-secondary text-truncate" style={{ fontSize: ".68rem" }}>30 skin variants</span>
                  </span>
                </button>
              )}
            </div>
          </div>

          {overflow && (
            <motion.div className="alert alert-warning py-2 small mb-2" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} role="status">
              <i className="bi bi-exclamation-triangle me-1" />Some content runs past the edge of the poster. Shorten the longest text or drop a chart.
            </motion.div>
          )}
          <div ref={wrap} className={`poster-mat${zoomMode !== "fit" ? " is-zoomed" : ""}`}>
            <div className="poster-frame shadow" style={{ width: zoomMode === "fit" ? "100%" : W * effScale, height: H * effScale }}>
              <div ref={sheet} className="poster-sheet" style={{ transform: `scale(${effScale})` }}>
                <AnimatePresence initial={false} mode="wait">
                  <motion.div key={`${studioTpl}-${heroMode}-${useCustomPal ? d.palette : "def"}-${d.font}-${d.square}-${d.layout}-${d.motif}`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.16 }}>
                    {studioTpl === "classic" ? <Sheet d={d} /> : <StudioPosterSheet d={d} template={studioTpl} heroMode={heroMode} paletteOverride={useCustomPal ? PALETTES[d.palette] : null} />}
                  </motion.div>
                </AnimatePresence>
                {showBleed && <div className="nd-guide-bleed" aria-hidden="true" />}
                {showSafe && <div className="nd-guide-safe" aria-hidden="true" />}
                {showGrid && <div className="nd-guide-grid" aria-hidden="true">{Array.from({ length: 12 }).map((_, i) => <span key={i} />)}</div>}
              </div>
            </div>
          </div>
          {createPortal(
            <div className="poster-print" aria-hidden="true">
              <style>{"@page{size:841mm 1189mm;margin:0}"}</style>
              {studioTpl === "classic" ? <Sheet d={d} still /> : <StudioPosterSheet d={d} template={studioTpl} heroMode={heroMode} paletteOverride={useCustomPal ? PALETTES[d.palette] : null} />}
            </div>,
            document.body,
          )}
          <p className="small text-body-secondary mt-2 mb-0"><i className="bi bi-lock-fill me-1" />The poster stays on this device. Your words are kept as a draft in this browser; pictures are not, so save a poster file to keep them. On a screen the charts animate in; print shows the finished poster.</p>
        </div>
      </div>
    </div>
  );
}
