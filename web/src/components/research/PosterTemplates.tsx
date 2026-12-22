import type { CSSProperties } from "react";
import { qrMatrix, qrSvgPath } from "./qr";
import { inkFor } from "../../viz/theme";
import { PosterChart, type Figure, type Poster } from "./PosterSheet";
import { FONTS, type Palette } from "./posterThemes";

export type StudioTemplateId =
  | "swiss"
  | "broadsheet"
  | "hero"
  | "split"
  | "medical"
  | "biotech"
  | "wave"
  | "crimson"
  | "showcase"
  | "sage"
  | "aqua"
  | "billboard";

export type HeroMode = "visual" | "metrics" | "cascade";
export type TemplateCategory = "All" | "Editorial" | "Clinical & Lab" | "Infographic" | "Modern";

export const TEMPLATE_CATEGORIES: TemplateCategory[] = ["All", "Editorial", "Clinical & Lab", "Infographic", "Modern"];

export interface StudioTemplateMeta {
  id: StudioTemplateId;
  name: string;
  vibe: string;
  category: Exclude<TemplateCategory, "All">;
  desc: string;
}

export const STUDIO_TEMPLATES: StudioTemplateMeta[] = [
  { id: "swiss", name: "Swiss Grid", vibe: "International Typographic", category: "Editorial", desc: "Strict 12-column matte layout, zero shadows, crisp hairlines." },
  { id: "broadsheet", name: "Broadsheet", vibe: "Nature / FT Weekend", category: "Editorial", desc: "Warm cotton paper, serif masthead, 3-column newspaper rules." },
  { id: "split", name: "Split Editorial", vibe: "Monograph Spread", category: "Editorial", desc: "Full-height ink spine with KPIs and spacious right evidence canvas." },
  { id: "sage", name: "Sage Minimal", vibe: "Botanical 2-Column", category: "Editorial", desc: "Calm dark-green banner, soft tinted numbered callout blocks, balanced 2-column reading flow." },
  { id: "medical", name: "Medical Classic", vibe: "Clinical 3-Column", category: "Clinical & Lab", desc: "Deep navy header, numbered step badges in Methodology, central focal evidence column, slim citation strip." },
  { id: "showcase", name: "Lab Data Showcase", vibe: "Results-Dominant", category: "Clinical & Lab", desc: "Narrow left narrative rail beside a dominant 2/3 Results super-panel with nested sub-panels." },
  { id: "biotech", name: "Biotech Chevron", vibe: "Pathway & Flow", category: "Clinical & Lab", desc: "Bold ribbon headers, horizontal chevron process flow across Methods, tall right outcome sidebar." },
  { id: "crimson", name: "Crimson Magazine", vibe: "Case-Study Bento", category: "Infographic", desc: "Asymmetric hero title + white spotlight card, modular bento blocks, dark accent recommendations bar." },
  { id: "wave", name: "Wave Corporate", vibe: "Symposium Classic", category: "Infographic", desc: "Sweeping curved SVG wave banner, circular emblem slot, rounded pill section headers, horizontal milestones." },
  { id: "aqua", name: "Aqua Infographic", vibe: "Public Health Visual", category: "Infographic", desc: "Bright soft-card infographic, centered emblem straddling the author bar, numbered chevron workflow steps." },
  { id: "hero", name: "Visual Abstract", vibe: "3 m Stop-Power", category: "Modern", desc: "Full-bleed dark hero band, oversized key metric, open figure grid." },
  { id: "billboard", name: "Billboard 2.0", vibe: "#BetterPoster", category: "Modern", desc: "Giant plain-language main finding front and center flanked by quiet context & figures rails." },
];

type PrintPal = { paper: string; surface: string; line: string; ink: string; muted: string; spine: string; hl: string; accent: string };

export const PRINT_PALS: Record<StudioTemplateId, PrintPal> = {
  swiss: { paper: "#F9F8F5", surface: "#FFFFFF", line: "#D6D5CE", ink: "#111827", muted: "#525866", spine: "#13293D", hl: "#EAB308", accent: "#B42318" },
  broadsheet: { paper: "#F7F3EB", surface: "#FCFBF8", line: "#D1C8B8", ink: "#1F1B16", muted: "#5B5349", spine: "#1F303D", hl: "#D9A441", accent: "#8C2D2C" },
  hero: { paper: "#FFFFFF", surface: "#F7F8FA", line: "#D8DCE3", ink: "#111827", muted: "#4B5563", spine: "#0F1E36", hl: "#F59E0B", accent: "#B42318" },
  split: { paper: "#FAFAF8", surface: "#FFFFFF", line: "#D4DAD2", ink: "#18221D", muted: "#4F5D55", spine: "#1A3548", hl: "#E5BE52", accent: "#9A3F26" },
  medical: { paper: "#FFFFFF", surface: "#F3F7FB", line: "#CBDCEB", ink: "#0F2236", muted: "#4B6075", spine: "#0C2340", hl: "#38BDF8", accent: "#0F766E" },
  biotech: { paper: "#FAF9FB", surface: "#F3EFF6", line: "#DCD3E4", ink: "#22172B", muted: "#5C4E69", spine: "#3B2449", hl: "#E8A0BF", accent: "#9D2B5B" },
  wave: { paper: "#FFFFFF", surface: "#F2F6FA", line: "#CEDCEB", ink: "#13273B", muted: "#4E647A", spine: "#144B82", hl: "#60A5FA", accent: "#1F6F54" },
  crimson: { paper: "#F5F3EF", surface: "#FFFFFF", line: "#D8D3CA", ink: "#1A1C1F", muted: "#555A60", spine: "#8E1F25", hl: "#F2C6C8", accent: "#A32229" },
  showcase: { paper: "#F4F7F9", surface: "#FFFFFF", line: "#C7D8E0", ink: "#102530", muted: "#4A6470", spine: "#0E4F66", hl: "#7DD3FC", accent: "#0E7490" },
  sage: { paper: "#F5F6F1", surface: "#EBF0E5", line: "#C8D0C1", ink: "#1C261E", muted: "#505E52", spine: "#28422E", hl: "#A3BE8C", accent: "#4C7040" },
  aqua: { paper: "#F6FAFB", surface: "#EDF5F7", line: "#C2DCE2", ink: "#0D2C34", muted: "#3D626B", spine: "#0F4C5C", hl: "#7DD3DA", accent: "#0E6B7A" },
  billboard: { paper: "#FFFFFF", surface: "#F4F6F9", line: "#D5DBE3", ink: "#111827", muted: "#4B5563", spine: "#132F4C", hl: "#F4C44E", accent: "#B93822" },
};

const listOf = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);
const activeFigs = (d: Poster) => d.figures.filter((f) => f.title.trim() || f.src || f.data.trim());

/** Miniature SVG wireframe preview for the visual template picker gallery. */
export function TemplateThumb({ id }: { id: StudioTemplateId }) {
  const p = PRINT_PALS[id];
  const r = (x: number, y: number, w: number, h: number, fill: string, rx = 1, op = 1) => (
    <rect x={x} y={y} width={w} height={h} rx={rx} fill={fill} opacity={op} />
  );
  const body = (() => {
    switch (id) {
      case "swiss":
        return <>{r(4, 4, 32, 1.5, p.ink)}{r(4, 7, 22, 6, p.ink)}{r(4, 16, 7, 4, p.spine)}{r(13, 16, 7, 4, p.spine)}{r(22, 16, 7, 4, p.spine)}{r(31, 16, 5, 4, p.spine)}{r(4, 23, 10, 14, p.surface)}{r(15, 23, 10, 14, p.surface)}{r(26, 23, 10, 14, p.surface)}{r(4, 40, 32, 8, p.line, 1, 0.5)}{r(4, 50, 32, 3, p.ink, 0.5, 0.6)}</>;
      case "broadsheet":
        return <>{r(4, 4, 32, 1, p.ink)}{r(7, 7, 26, 5, p.ink)}{r(4, 14, 32, 0.8, p.line)}{r(4, 17, 9, 28, p.line, 0.5, 0.45)}{r(15, 17, 10, 15, p.spine, 0.5, 0.85)}{r(15, 34, 10, 11, p.surface)}{r(27, 17, 9, 28, p.line, 0.5, 0.45)}{r(4, 48, 32, 4, p.ink, 0.5, 0.4)}</>;
      case "split":
        return <>{r(0, 0, 14, 56, p.spine)}{r(2, 4, 10, 6, "#fff", 0.5, 0.85)}{r(2, 14, 10, 4, p.hl)}{r(2, 21, 10, 4, p.hl, 0.5, 0.65)}{r(2, 28, 10, 4, p.hl, 0.5, 0.65)}{r(17, 4, 19, 10, p.line, 0.5, 0.45)}{r(17, 17, 19, 14, p.accent, 0.5, 0.25)}{r(17, 34, 9, 11, p.line, 0.5, 0.4)}{r(27, 34, 9, 11, p.line, 0.5, 0.4)}{r(17, 48, 19, 4, p.ink, 0.5, 0.3)}</>;
      case "sage":
        return <>{r(0, 0, 40, 12, p.spine)}{r(4, 3, 24, 5, "#fff", 0.5, 0.85)}{r(3, 15, 16, 12, p.surface, 1.5)}{r(21, 15, 16, 12, p.surface, 1.5)}{r(3, 29, 16, 12, p.surface, 1.5)}{r(21, 29, 16, 12, p.accent, 1.5, 0.3)}{r(3, 44, 24, 8, p.line, 1, 0.55)}{r(29, 44, 8, 8, p.spine, 1)}</>;
      case "medical":
        return <>{r(0, 0, 40, 13, p.spine)}{r(3, 3, 24, 6, "#fff", 0.5, 0.9)}{r(30, 2.5, 7, 8, p.hl, 1, 0.85)}{r(3, 16, 10, 10, p.surface)}{r(3, 28, 3, 3, p.hl, 1)}{r(7, 28, 6, 3, p.line)}{r(3, 33, 3, 3, p.hl, 1)}{r(7, 33, 6, 3, p.line)}{r(3, 38, 3, 3, p.hl, 1)}{r(7, 38, 6, 3, p.line)}{r(15, 16, 10, 28, p.surface)}{r(15, 22, 10, 8, p.spine, 0.5, 0.8)}{r(27, 16, 10, 12, p.hl, 4, 0.7)}{r(27, 31, 10, 13, p.surface)}{r(3, 48, 34, 3, p.accent, 0.5, 0.6)}</>;
      case "biotech":
        return <>{r(0, 0, 40, 11, p.spine)}{r(3, 3, 26, 5, "#fff", 0.5, 0.9)}{r(3, 14, 10, 3, p.accent)}{r(3, 17, 10, 26, p.surface)}{r(14, 14, 14, 3, p.accent)}{<polygon points="14,19 20,19 21.5,21.5 20,24 14,24" fill={p.spine} />}{<polygon points="21,19 27,19 28.5,21.5 27,24 21,24" fill={p.hl} />}{r(14, 27, 14, 3, p.accent)}{r(14, 30, 14, 13, p.surface)}{r(29.5, 14, 7.5, 3, p.spine)}{r(29.5, 17, 7.5, 34, p.surface)}{r(3, 46, 25, 6, p.hl, 1, 0.55)}</>;
      case "wave":
        return <>{<path d="M0,0 H40 V10 Q28,15 16,12 T0,13 Z" fill={p.spine} />}{r(3, 3, 23, 5, "#fff", 0.5, 0.9)}{<circle cx="33" cy="8.5" r="4" fill="#fff" stroke={p.line} strokeWidth="0.8" />}{r(3, 17, 10, 2.6, p.spine, 1.3)}{r(3, 21, 10, 26, p.line, 0.5, 0.35)}{r(15, 17, 10, 2.6, p.spine, 1.3)}{r(15, 21, 10, 14, p.hl, 0.5, 0.4)}{r(15, 37, 10, 10, p.surface)}{r(27, 17, 10, 2.6, p.spine, 1.3)}{r(27, 21, 10, 14, p.surface)}{r(27, 37, 10, 10, p.spine, 0.5, 0.25)}</>;
      case "crimson":
        return <>{r(0, 0, 23, 14, p.spine)}{r(3, 3, 17, 7, "#fff", 0.5, 0.9)}{r(23, 0, 17, 14, "#fff")}{r(26, 3, 11, 8, p.accent, 1, 0.3)}{r(3, 17, 11, 13, "#fff")}{r(15, 17, 11, 13, "#fff")}{r(27, 17, 10, 13, "#fff")}{r(3, 32, 17, 10, "#fff")}{r(21, 32, 16, 10, p.accent, 1, 0.25)}{r(3, 44, 17, 9, "#fff")}{r(21, 44, 16, 9, p.spine)}</>;
      case "showcase":
        return <>{r(0, 0, 40, 11, p.spine)}{r(3, 3, 27, 5, "#fff", 0.5, 0.9)}{r(3, 14, 9, 10, "#fff")}{r(3, 25, 9, 10, "#fff")}{r(3, 36, 9, 9, "#fff")}{r(14, 14, 23, 3.2, p.accent)}{r(14, 18, 11, 12, "#fff")}{r(26, 18, 11, 12, "#fff")}{r(14, 31, 23, 14, "#fff")}{r(3, 47, 16, 6, p.line, 0.5, 0.6)}{r(21, 47, 16, 6, p.line, 0.5, 0.6)}</>;
      case "aqua":
        return <>{r(0, 0, 40, 10, p.spine)}{r(5, 2.5, 30, 4, "#fff", 0.5, 0.9)}{<circle cx="20" cy="11" r="3.2" fill="#fff" stroke={p.spine} strokeWidth="0.9" />}{r(3, 16, 10, 13, p.surface, 2)}{r(3, 31, 10, 13, p.surface, 2)}{r(14.5, 16, 11, 28, p.surface, 2)}{r(27, 16, 10, 13, p.surface, 2)}{r(27, 31, 10, 13, p.surface, 2)}{r(3, 47, 34, 6, p.surface, 3)}</>;
      case "hero":
        return <>{r(0, 0, 40, 16, p.spine)}{r(3, 4, 20, 7, "#fff", 0.5, 0.9)}{r(26, 4, 11, 8, p.hl)}{r(0, 16, 40, 5, p.line, 0, 0.5)}{r(3, 24, 16, 12, p.surface)}{r(21, 24, 16, 12, p.surface)}{r(3, 38, 34, 9, p.surface)}{r(3, 49, 34, 3, p.ink, 0.5, 0.45)}</>;
      case "billboard":
        return <>{r(0, 0, 10, 56, p.surface)}{r(10, 0, 20, 56, p.spine)}{r(30, 0, 10, 56, p.surface)}{r(12, 16, 16, 14, "#fff", 1, 0.92)}{r(15, 33, 10, 4, p.hl, 1)}{r(16, 42, 8, 8, "#fff", 0.8)}{r(2, 5, 6, 14, p.line)}{r(2, 23, 6, 18, p.line)}{r(32, 5, 6, 12, p.accent, 0.5, 0.35)}{r(32, 20, 6, 12, p.accent, 0.5, 0.35)}{r(32, 35, 6, 12, p.accent, 0.5, 0.35)}</>;
    }
  })();
  return (
    <svg viewBox="0 0 40 56" width="38" height="53" aria-hidden="true" style={{ flex: "none", borderRadius: 4, border: "1px solid var(--bs-border-color)", background: p.paper }}>
      {body}
    </svg>
  );
}

function QrBlock({ text }: { text: string }) {
  const mat = text.trim() ? qrMatrix(text.trim()) : null;
  const svg = mat ? qrSvgPath(mat) : null;
  if (!svg) return <div className="nd-pt-qr-empty">{text || "Add DOI / URL"}</div>;
  return (
    <div className="nd-pt-qr">
      <svg viewBox={`-4 -4 ${svg.size + 8} ${svg.size + 8}`} width="92" height="92" shapeRendering="crispEdges" role="img" aria-label={`QR code: ${text}`}>
        <rect x="-4" y="-4" width={svg.size + 8} height={svg.size + 8} fill="#ffffff" />
        <path d={svg.d} fill="#111827" />
      </svg>
      <span>{text.replace(/^https?:\/\//, "").slice(0, 26)}</span>
    </div>
  );
}

function FigBlock({ f, idx, accent }: { f: Figure; idx: number; accent: string }) {
  return (
    <article className="nd-pt-fig">
      <div className="nd-pt-fig-head">
        <span className="nd-pt-fig-kicker" style={{ color: accent }}>FIGURE {idx + 1}</span>
        <h3>{f.title || `Key result ${idx + 1}`}</h3>
      </div>
      <div className="nd-pt-fig-stage">
        {f.src ? (
          <div className="nd-pt-fig-img"><img src={f.src} alt={f.title || `Figure ${idx + 1}`} /></div>
        ) : (
          <PosterChart x={f} />
        )}
      </div>
      {f.note.trim() && <p className="nd-pt-fig-note">{f.note}</p>}
    </article>
  );
}

function CascadeStrip({ d, pal }: { d: Poster; pal: PrintPal }) {
  const outs = d.outcomes.filter((o) => o.n.trim() || o.label.trim());
  return (
    <div className="nd-pt-cascade" style={{ borderColor: pal.line, background: pal.surface }}>
      <div>
        <div className="nd-pt-eyebrow" style={{ color: pal.accent }}>STUDY FLOW</div>
        <div className="nd-pt-flow-num">{d.total || "—"}</div>
        <div className="nd-pt-muted">{d.flowTitle || d.dotCaption || "Total assessed"}</div>
      </div>
      <div className="nd-pt-flow-mid">
        {outs.map((o, i) => (
          <div key={i} className="nd-pt-flow-item">
            <strong style={{ color: pal.spine }}>{o.n}</strong>
            <span>{o.label}</span>
          </div>
        ))}
      </div>
      <div className="nd-pt-flow-end" style={{ borderLeftColor: pal.accent }}>
        <div className="nd-pt-eyebrow" style={{ color: pal.accent }}>{d.endLabel || "OUTCOME"}</div>
        <div className="nd-pt-flow-num">{d.endValue || "0"}</div>
      </div>
    </div>
  );
}

export function StudioPosterSheet({
  d,
  template,
  heroMode,
  paletteOverride,
}: {
  d: Poster;
  template: StudioTemplateId;
  heroMode: HeroMode;
  paletteOverride?: Palette | null;
}) {
  const basePal = PRINT_PALS[template];
  const pal: PrintPal = paletteOverride
    ? {
        paper: paletteOverride.paper,
        surface: paletteOverride.card,
        line: paletteOverride.line,
        ink: paletteOverride.ink,
        muted: paletteOverride.muted,
        spine: paletteOverride.dark ? paletteOverride.card : paletteOverride.ink,
        hl: paletteOverride.hl,
        accent: paletteOverride.accent,
      }
    : basePal;

  const fontSpec = FONTS[d.font] ?? FONTS[0];
  const figs = activeFigs(d);
  const steps = listOf(d.methods).slice(0, 5);
  const acts = listOf(d.actions).slice(0, 4);
  const stats = d.stats.filter((s) => s.value.trim() || s.label.trim()).slice(0, 4);
  const vars = {
    "--pt-paper": pal.paper,
    "--pt-surface": pal.surface,
    "--pt-line": pal.line,
    "--pt-ink": pal.ink,
    "--pt-muted": pal.muted,
    "--pt-spine": pal.spine,
    "--pt-hl": pal.hl,
    "--pt-accent": pal.accent,
    "--pt-spine-ink": inkFor(pal.spine),
    "--pt-fh": fontSpec.head,
    "--pt-fb": fontSpec.body,
    "--pt-r": d.square ? "0px" : "8px",
    // Chart theme tokens so PosterChart (Waffle / Columns / Donut / Bars) matches every template cleanly.
    "--chA": pal.spine,
    "--chB": pal.accent,
    "--chN": pal.line,
    "--line": pal.line,
    "--muted": pal.muted,
    "--text": pal.ink,
    "--num": pal.spine,
    "--soft": pal.surface,
    "--fh": fontSpec.head,
    "--r": d.square ? "0px" : "8px",
  } as CSSProperties;

  const fullTitle = (
    <>
      {d.title || "Untitled Research Poster"}
      {d.titleHi && <> <span className="nd-pt-title-hi">{d.titleHi}</span></>}
    </>
  );
  const heroStat = stats[0] ?? { value: d.endValue || "—", label: d.endLabel || "Primary result" };
  const heroValSize = heroStat.value.length <= 2 ? 114 : heroStat.value.length <= 5 ? 92 : 70;

  // 1. SWISS GRID
  if (template === "swiss") {
    return (
      <div className="nd-pt nd-pt-swiss" style={vars}>
        <header className="nd-sw-head">
          <div>
            <div className="nd-pt-eyebrow" style={{ color: pal.accent }}>{d.kicker || "ORIGINAL RESEARCH"}</div>
            <h1>{fullTitle}</h1>
          </div>
          <div className="nd-sw-meta">
            <div>{d.authors || "Authors & affiliations"}</div>
            {d.qr && <div className="nd-pt-muted" style={{ marginTop: 8 }}>{d.qr}</div>}
          </div>
        </header>
        <section className="nd-sw-kpis">
          {stats.map((s, i) => (
            <div key={i} className="nd-sw-kpi"><b>{s.value}</b><span>{s.label}</span></div>
          ))}
        </section>
        {heroMode === "cascade" && <CascadeStrip d={d} pal={pal} />}
        <section className="nd-sw-figs" style={{ gridTemplateColumns: figs.length === 1 ? "1fr" : figs.length === 2 ? "1.2fr 1fr" : "repeat(3, 1fr)" }}>
          {figs.map((f, i) => <FigBlock key={i} f={f} idx={i} accent={pal.accent} />)}
        </section>
        <section className="nd-sw-bottom">
          <div>
            <div className="nd-pt-eyebrow" style={{ color: pal.spine }}>BACKGROUND &amp; METHODS</div>
            <p className="nd-pt-body">{d.intro}</p>
            {steps.length > 0 && <ol className="nd-pt-steps">{steps.map((s, i) => <li key={i}>{s}</li>)}</ol>}
          </div>
          <div>
            <div className="nd-pt-eyebrow" style={{ color: pal.accent }}>KEY FINDING</div>
            <div className="nd-pt-pull">{d.conclusion} {d.conclusionHi && <em style={{ color: pal.accent }}>{d.conclusionHi}</em>}</div>
          </div>
          <div>
            <div className="nd-pt-eyebrow" style={{ color: pal.spine }}>IMPLICATIONS</div>
            <div className="nd-sw-acts">
              {acts.map((a, i) => (
                <div key={i} className="nd-sw-act"><span style={{ background: pal.spine, color: inkFor(pal.spine) }}>{i + 1}</span><div>{a}</div></div>
              ))}
            </div>
          </div>
        </section>
        <footer className="nd-pt-foot"><div>{d.refs}</div><div>{d.ack}</div><QrBlock text={d.qr} /></footer>
      </div>
    );
  }

  // 2. BROADSHEET
  if (template === "broadsheet") {
    return (
      <div className="nd-pt nd-pt-broad" style={vars}>
        <header className="nd-br-head">
          <div className="nd-br-rule">{d.kicker || "RESEARCH BRIEFING"}</div>
          <h1>{fullTitle}</h1>
          <div className="nd-br-byline">{d.authors || "Authors & affiliations"}</div>
        </header>
        <main className="nd-br-cols">
          <section className="nd-br-col">
            <div className="nd-pt-eyebrow" style={{ color: pal.accent }}>BACKGROUND</div>
            <p className="nd-pt-body nd-br-drop">{d.intro}</p>
            {steps.length > 0 && (<><div className="nd-pt-eyebrow" style={{ color: pal.spine, marginTop: 28 }}>METHODS</div><ol className="nd-pt-steps">{steps.map((s, i) => <li key={i}>{s}</li>)}</ol></>)}
          </section>
          <section className="nd-br-col nd-br-mid">
            {heroMode === "cascade" ? <CascadeStrip d={d} pal={pal} /> : figs[0] && <FigBlock f={figs[0]} idx={0} accent={pal.accent} />}
            <div className="nd-br-ledger">{stats.map((s, i) => (<div key={i}><b>{s.value}</b><span>{s.label}</span></div>))}</div>
            <div className="nd-br-box" style={{ background: pal.surface, borderColor: pal.line }}>
              <div className="nd-pt-eyebrow" style={{ color: pal.accent }}>CONCLUSION</div>
              <div className="nd-pt-pull" style={{ fontSize: 22 }}>{d.conclusion}</div>
            </div>
          </section>
          <section className="nd-br-col">
            {figs.slice(heroMode === "cascade" ? 0 : 1).map((f, i) => <FigBlock key={i} f={f} idx={heroMode === "cascade" ? i : i + 1} accent={pal.accent} />)}
            {acts.length > 0 && (<><div className="nd-pt-eyebrow" style={{ color: pal.spine, marginTop: 24 }}>KEY ACTIONS</div><ol className="nd-pt-steps">{acts.map((a, i) => <li key={i}>{a}</li>)}</ol></>)}
          </section>
        </main>
        <footer className="nd-pt-foot"><div>{d.refs}</div><div>{d.ack}</div><QrBlock text={d.qr} /></footer>
      </div>
    );
  }

  // 3. VISUAL ABSTRACT (HERO)
  if (template === "hero") {
    return (
      <div className="nd-pt nd-pt-hero" style={vars}>
        <header className="nd-hr-band" style={{ background: pal.spine, color: inkFor(pal.spine) }}>
          <div>
            <div className="nd-pt-eyebrow" style={{ color: pal.hl }}>{d.kicker || "VISUAL ABSTRACT"}</div>
            <h1>{fullTitle}</h1>
            <div style={{ opacity: 0.85, fontSize: 16, marginTop: 14 }}>{d.authors}</div>
          </div>
          <div className="nd-hr-stat">
            <b style={{ fontSize: heroValSize, color: pal.hl }}>{heroStat.value}</b>
            <span>{heroStat.label}</span>
          </div>
        </header>
        <div className="nd-hr-strip" style={{ background: pal.surface, borderBottom: `1px solid ${pal.line}` }}>
          {stats.slice(1).map((s, i) => (<div key={i}><b>{s.value}</b><span>{s.label}</span></div>))}
        </div>
        <div className="nd-hr-body">
          {heroMode === "cascade" && <CascadeStrip d={d} pal={pal} />}
          <div className="nd-hr-grid">{figs.slice(0, 2).map((f, i) => <FigBlock key={i} f={f} idx={i} accent={pal.accent} />)}</div>
          {figs[2] && <FigBlock f={figs[2]} idx={2} accent={pal.accent} />}
          <div className="nd-hr-cols">
            <div><div className="nd-pt-eyebrow" style={{ color: pal.spine }}>WHY &amp; HOW</div><p className="nd-pt-body">{d.intro}</p></div>
            <div style={{ borderTop: `5px solid ${pal.accent}`, paddingTop: 14 }}>
              <div className="nd-pt-eyebrow" style={{ color: pal.accent }}>TAKE-HOME MESSAGE</div>
              <div className="nd-pt-pull">{d.conclusion}</div>
              {acts.length > 0 && <ul className="nd-pt-steps">{acts.map((a, i) => <li key={i}>{a}</li>)}</ul>}
            </div>
          </div>
        </div>
        <footer className="nd-pt-foot" style={{ margin: "0 56px 32px" }}><div>{d.refs}</div><div>{d.ack}</div><QrBlock text={d.qr} /></footer>
      </div>
    );
  }

  // 4. MEDICAL CLASSIC (deep navy header, numbered Methodology badges, slim citation rule)
  if (template === "medical") {
    return (
      <div className="nd-pt nd-pt-medical" style={vars}>
        <header className="nd-med-head" style={{ background: pal.spine, color: inkFor(pal.spine) }}>
          <div>
            <div className="nd-pt-eyebrow" style={{ color: pal.hl }}>{d.kicker || "CLINICAL RESEARCH"}</div>
            <h1>{fullTitle}</h1>
            <div className="nd-med-authors">{d.authors || "Authors & affiliations"}</div>
          </div>
          <div className="nd-med-stat" style={{ borderColor: pal.hl }}>
            <b style={{ color: pal.hl }}>{heroStat.value}</b>
            <span>{heroStat.label}</span>
          </div>
        </header>
        <div className="nd-med-accent-bar" style={{ background: pal.hl }} />
        <main className="nd-med-cols">
          <section className="nd-med-col">
            <h2 className="nd-med-h">Introduction</h2>
            <p className="nd-pt-body">{d.intro}</p>
            <h2 className="nd-med-h" style={{ marginTop: 28 }}>Methodology</h2>
            <div className="nd-med-steps">
              {steps.map((s, i) => (
                <div key={i} className="nd-med-step">
                  <span className="nd-med-badge" style={{ background: pal.hl, color: inkFor(pal.hl) }}>{i + 1}</span>
                  <div>{s}</div>
                </div>
              ))}
            </div>
          </section>
          <section className="nd-med-col">
            <h2 className="nd-med-h">Results</h2>
            {heroMode === "cascade" && <CascadeStrip d={d} pal={pal} />}
            <div className="nd-med-kpis" style={{ background: pal.spine, color: inkFor(pal.spine) }}>
              {stats.map((s, i) => (<div key={i}><b style={{ color: pal.hl }}>{s.value}</b><span>{s.label}</span></div>))}
            </div>
            {figs.slice(0, 2).map((f, i) => <FigBlock key={i} f={f} idx={i} accent={pal.accent} />)}
          </section>
          <section className="nd-med-col">
            {figs[2] && <FigBlock f={figs[2]} idx={2} accent={pal.accent} />}
            <h2 className="nd-med-h" style={{ marginTop: 12 }}>Conclusion</h2>
            <div className="nd-pt-pull" style={{ fontSize: 22 }}>{d.conclusion}</div>
            {acts.length > 0 && (
              <>
                <h2 className="nd-med-h" style={{ marginTop: 22 }}>Clinical Implications</h2>
                <ul className="nd-pt-steps">{acts.map((a, i) => <li key={i}>{a}</li>)}</ul>
              </>
            )}
            <div style={{ marginTop: "auto" }}><QrBlock text={d.qr} /></div>
          </section>
        </main>
        <footer className="nd-med-foot" style={{ borderTopColor: pal.hl }}>
          <div>{d.refs}</div>
          <div>{d.ack}</div>
        </footer>
      </div>
    );
  }

  // 5. BIOTECH CHEVRON (ribbon headers, horizontal chevron process flow, right sidebar)
  if (template === "biotech") {
    return (
      <div className="nd-pt nd-pt-biotech" style={vars}>
        <header className="nd-bio-head" style={{ background: pal.spine, color: inkFor(pal.spine) }}>
          <div>
            <div className="nd-pt-eyebrow" style={{ color: pal.hl }}>{d.kicker || "BIOMEDICAL & LAB SCIENCE"}</div>
            <h1>{fullTitle}</h1>
            <div style={{ fontSize: 15.5, opacity: 0.9, marginTop: 10 }}>{d.authors}</div>
          </div>
          <div className="nd-bio-badge"><i className="bi bi-diagram-3-fill" style={{ fontSize: 44, color: pal.hl }} /></div>
        </header>
        <main className="nd-bio-grid">
          <div className="nd-bio-left">
            <div className="nd-bio-band" style={{ background: pal.accent, color: inkFor(pal.accent) }}>Abstract / Background</div>
            <div className="nd-bio-panel"><p className="nd-pt-body">{d.intro}</p></div>
            <div className="nd-bio-band" style={{ background: pal.accent, color: inkFor(pal.accent) }}>Key Metrics</div>
            <div className="nd-bio-panel nd-bio-kpis">
              {stats.map((s, i) => (<div key={i}><b style={{ color: pal.spine }}>{s.value}</b><span>{s.label}</span></div>))}
            </div>
            {figs[0] && <FigBlock f={figs[0]} idx={0} accent={pal.accent} />}
          </div>
          <div className="nd-bio-mid">
            <div className="nd-bio-band" style={{ background: pal.accent, color: inkFor(pal.accent) }}>Methods Workflow</div>
            <div className="nd-bio-chevrons">
              {steps.slice(0, 4).map((s, i) => (
                <div key={i} className="nd-bio-chev" style={{ background: i % 2 === 0 ? pal.spine : pal.accent, color: "#fff" }}>
                  <small>STEP {i + 1}</small>
                  <span>{s.slice(0, 68)}</span>
                </div>
              ))}
            </div>
            <div className="nd-bio-band" style={{ background: pal.accent, color: inkFor(pal.accent), marginTop: 8 }}>Results</div>
            {heroMode === "cascade" && <CascadeStrip d={d} pal={pal} />}
            <div className="nd-bio-figs">
              {figs.slice(1).map((f, i) => <FigBlock key={i} f={f} idx={i + 1} accent={pal.accent} />)}
            </div>
            <div className="nd-bio-band" style={{ background: pal.accent, color: inkFor(pal.accent) }}>Conclusions</div>
            <div className="nd-bio-panel" style={{ background: pal.surface }}>
              <div className="nd-pt-pull" style={{ fontSize: 22 }}>{d.conclusion} {d.conclusionHi && <em style={{ color: pal.accent }}>{d.conclusionHi}</em>}</div>
            </div>
          </div>
          <aside className="nd-bio-right">
            <div className="nd-bio-band" style={{ background: pal.spine, color: inkFor(pal.spine) }}>Pathway &amp; Actions</div>
            <div className="nd-bio-panel nd-bio-rail">
              {acts.map((a, i) => (
                <div key={i} className="nd-bio-node">
                  <div className="nd-bio-node-num" style={{ background: pal.spine, color: "#fff" }}>{i + 1}</div>
                  <div>{a}</div>
                  {i < acts.length - 1 && <div className="nd-bio-arrow" style={{ color: pal.accent }}>↓</div>}
                </div>
              ))}
              <div style={{ marginTop: "auto", paddingTop: 18 }}><QrBlock text={d.qr} /></div>
            </div>
          </aside>
        </main>
        <footer className="nd-pt-foot" style={{ margin: "0 36px 28px" }}><div>{d.refs}</div><div>{d.ack}</div><div /></footer>
      </div>
    );
  }

  // 6. WAVE CORPORATE (curved SVG wave header, pill section headers, milestone row)
  if (template === "wave") {
    return (
      <div className="nd-pt nd-pt-wave" style={vars}>
        <header className="nd-wv-head">
          <svg viewBox="0 0 1190 250" preserveAspectRatio="none" className="nd-wv-bg" aria-hidden="true">
            <path d="M0,0 H1190 V165 Q910,255 620,200 T0,220 Z" fill={pal.spine} />
          </svg>
          <div className="nd-wv-inner">
            <div>
              <div className="nd-pt-eyebrow" style={{ color: pal.hl }}>{d.kicker || "SYMPOSIUM POSTER"}</div>
              <h1 style={{ color: inkFor(pal.spine) }}>{fullTitle}</h1>
              <div className="nd-wv-authors" style={{ color: inkFor(pal.spine) }}>{d.authors}</div>
            </div>
            <div className="nd-wv-logo" style={{ borderColor: pal.line, color: pal.spine }}>
              <b>{heroStat.value}</b>
              <small>{heroStat.label.slice(0, 22)}</small>
            </div>
          </div>
        </header>
        <main className="nd-wv-cols">
          <section className="nd-wv-col">
            <div className="nd-wv-pill" style={{ background: pal.spine, color: inkFor(pal.spine) }}>Background</div>
            <p className="nd-pt-body">{d.intro}</p>
            <div className="nd-wv-pill" style={{ background: pal.spine, color: inkFor(pal.spine) }}>Methods</div>
            <div className="nd-wv-timeline">
              {steps.slice(0, 4).map((s, i) => (
                <div key={i} className="nd-wv-tl-item">
                  <span style={{ background: i === steps.length - 1 ? pal.accent : pal.spine, color: "#fff" }}>{i + 1}</span>
                  <div>{s}</div>
                </div>
              ))}
            </div>
          </section>
          <section className="nd-wv-col">
            <div className="nd-wv-pill" style={{ background: pal.spine, color: inkFor(pal.spine) }}>Results</div>
            {heroMode === "cascade" && <CascadeStrip d={d} pal={pal} />}
            <div className="nd-wv-kpis">
              {stats.map((s, i) => (<div key={i} style={{ background: pal.surface, borderColor: pal.line }}><b style={{ color: pal.spine }}>{s.value}</b><span>{s.label}</span></div>))}
            </div>
            {figs.slice(0, 2).map((f, i) => <FigBlock key={i} f={f} idx={i} accent={pal.accent} />)}
          </section>
          <section className="nd-wv-col">
            {figs[2] && (<><div className="nd-wv-pill" style={{ background: pal.spine, color: inkFor(pal.spine) }}>Additional Evidence</div><FigBlock f={figs[2]} idx={2} accent={pal.accent} /></>)}
            <div className="nd-wv-pill" style={{ background: pal.accent, color: inkFor(pal.accent) }}>Conclusions &amp; Actions</div>
            <div className="nd-pt-pull" style={{ fontSize: 21 }}>{d.conclusion}</div>
            {acts.length > 0 && <ol className="nd-pt-steps">{acts.map((a, i) => <li key={i}>{a}</li>)}</ol>}
          </section>
        </main>
        <footer className="nd-pt-foot" style={{ margin: "0 44px 28px" }}><div>{d.refs}</div><div>{d.ack}</div><QrBlock text={d.qr} /></footer>
      </div>
    );
  }

  // 7. CRIMSON MAGAZINE (asymmetric split header, modular bento cards, dark accent footer bar)
  if (template === "crimson") {
    return (
      <div className="nd-pt nd-pt-crimson" style={vars}>
        <header className="nd-cr-head">
          <div className="nd-cr-hero" style={{ background: pal.spine, color: inkFor(pal.spine) }}>
            <div className="nd-pt-eyebrow" style={{ color: pal.hl }}>{d.kicker || "CASE STUDY & AUDIT"}</div>
            <h1>{fullTitle}</h1>
            <div className="nd-cr-meta">{d.authors}</div>
          </div>
          <div className="nd-cr-spot" style={{ background: pal.surface }}>
            <div className="nd-pt-eyebrow" style={{ color: pal.accent }}>HEADLINE RESULT</div>
            <div className="nd-cr-bignum" style={{ color: pal.spine }}>{heroStat.value}</div>
            <p className="nd-pt-body" style={{ fontSize: 15 }}>{heroStat.label}</p>
            <div className="nd-cr-spot-mini">
              {stats.slice(1, 3).map((s, i) => (<div key={i}><b style={{ color: pal.accent }}>{s.value}</b><span>{s.label}</span></div>))}
            </div>
          </div>
        </header>
        <main className="nd-cr-bento">
          <div className="nd-cr-card">
            <div className="nd-cr-tag" style={{ background: pal.accent, color: "#fff" }}>INTRODUCTION</div>
            <p className="nd-pt-body">{d.intro}</p>
          </div>
          <div className="nd-cr-card">
            <div className="nd-cr-tag" style={{ background: pal.accent, color: "#fff" }}>METHODOLOGY</div>
            <ol className="nd-pt-steps">{steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
          </div>
          <div className="nd-cr-card">
            <div className="nd-cr-tag" style={{ background: pal.accent, color: "#fff" }}>CONCLUSION</div>
            <div className="nd-pt-pull" style={{ fontSize: 21 }}>{d.conclusion}</div>
          </div>
          {heroMode === "cascade" && <div className="nd-cr-span3"><CascadeStrip d={d} pal={pal} /></div>}
          {figs.map((f, i) => (
            <div key={i} className={`nd-cr-card${figs.length === 2 && i === 0 ? " nd-cr-span2" : ""}`}>
              <FigBlock f={f} idx={i} accent={pal.accent} />
            </div>
          ))}
        </main>
        <footer className="nd-cr-foot">
          <div className="nd-cr-refs"><strong>References &amp; Ethics:</strong> {d.refs} · {d.ack}</div>
          <div className="nd-cr-rec" style={{ background: pal.spine, color: inkFor(pal.spine) }}>
            <div>
              <div className="nd-pt-eyebrow" style={{ color: pal.hl }}>RECOMMENDATIONS</div>
              <ol className="nd-pt-steps" style={{ marginTop: 8 }}>{acts.map((a, i) => <li key={i}>{a}</li>)}</ol>
            </div>
            <QrBlock text={d.qr} />
          </div>
        </footer>
      </div>
    );
  }

  // 8. LAB DATA SHOWCASE (narrow narrative rail + dominant 2/3 Results super-panel)
  if (template === "showcase") {
    return (
      <div className="nd-pt nd-pt-showcase" style={vars}>
        <header className="nd-sh-head" style={{ background: pal.spine, color: inkFor(pal.spine) }}>
          <div>
            <div className="nd-pt-eyebrow" style={{ color: pal.hl }}>{d.kicker || "EMPIRICAL RESEARCH"}</div>
            <h1>{fullTitle}</h1>
            <div style={{ fontSize: 15, opacity: 0.88, marginTop: 8 }}>{d.authors}</div>
          </div>
          <div className="nd-sh-kpi-chip" style={{ background: "#fff", color: pal.spine }}>
            <b>{heroStat.value}</b>
            <span>{heroStat.label.slice(0, 26)}</span>
          </div>
        </header>
        <div className="nd-sh-body">
          <aside className="nd-sh-rail">
            <div className="nd-sh-box">
              <div className="nd-sh-bar" style={{ background: pal.spine, color: "#fff" }}>INTRODUCTION</div>
              <div className="nd-sh-pad"><p className="nd-pt-body" style={{ fontSize: 14.5 }}>{d.intro}</p></div>
            </div>
            <div className="nd-sh-box">
              <div className="nd-sh-bar" style={{ background: pal.spine, color: "#fff" }}>METHODS</div>
              <div className="nd-sh-pad"><ol className="nd-pt-steps" style={{ fontSize: 14 }}>{steps.map((s, i) => <li key={i}>{s}</li>)}</ol></div>
            </div>
            <div className="nd-sh-box">
              <div className="nd-sh-bar" style={{ background: pal.accent, color: "#fff" }}>CONCLUSIONS</div>
              <div className="nd-sh-pad">
                <p className="nd-pt-pull" style={{ fontSize: 19 }}>{d.conclusion}</p>
                {acts.length > 0 && <ul className="nd-pt-steps" style={{ fontSize: 13.5, marginTop: 10 }}>{acts.map((a, i) => <li key={i}>{a}</li>)}</ul>}
              </div>
            </div>
          </aside>
          <main className="nd-sh-results">
            <div className="nd-sh-bar" style={{ background: pal.spine, color: "#fff" }}>RESULTS</div>
            <div className="nd-sh-results-in">
              <div className="nd-sh-stats">
                {stats.map((s, i) => (<div key={i} style={{ borderColor: pal.line }}><b style={{ color: pal.accent }}>{s.value}</b><span>{s.label}</span></div>))}
              </div>
              {heroMode === "cascade" && <CascadeStrip d={d} pal={pal} />}
              <div className="nd-sh-subgrid">
                {figs.map((f, i) => (
                  <div key={i} className={`nd-sh-sub${i === 2 ? " nd-sh-wide" : ""}`}>
                    <div className="nd-sh-subbar" style={{ background: pal.accent, color: "#fff" }}>{f.title || `Panel ${i + 1}`}</div>
                    <div style={{ padding: 14 }}><FigBlock f={f} idx={i} accent={pal.accent} /></div>
                  </div>
                ))}
              </div>
            </div>
          </main>
        </div>
        <footer className="nd-sh-foot">
          <div className="nd-sh-box"><div className="nd-sh-bar" style={{ background: pal.muted, color: "#fff" }}>REFERENCES</div><div className="nd-sh-pad small">{d.refs}</div></div>
          <div className="nd-sh-box"><div className="nd-sh-bar" style={{ background: pal.muted, color: "#fff" }}>ACKNOWLEDGEMENTS</div><div className="nd-sh-pad small">{d.ack}</div></div>
          <QrBlock text={d.qr} />
        </footer>
      </div>
    );
  }

  // 9. SAGE MINIMAL (calm 2-column portrait editorial, tinted soft callout blocks)
  if (template === "sage") {
    return (
      <div className="nd-pt nd-pt-sage" style={vars}>
        <header className="nd-sg-head" style={{ background: pal.spine, color: inkFor(pal.spine) }}>
          <div className="nd-pt-eyebrow" style={{ color: pal.hl }}>{d.kicker || "ACADEMIC POSTER"}</div>
          <h1>{fullTitle}</h1>
          <div className="nd-sg-authors">{d.authors}</div>
        </header>
        <main className="nd-sg-grid">
          <section className="nd-sg-card" style={{ background: pal.surface }}>
            <div className="nd-sg-pill" style={{ background: pal.spine, color: "#fff" }}>Introduction</div>
            <p className="nd-pt-body">{d.intro}</p>
            <div className="nd-sg-kpis">{stats.slice(0, 2).map((s, i) => (<div key={i}><b style={{ color: pal.spine }}>{s.value}</b><span>{s.label}</span></div>))}</div>
          </section>
          <section className="nd-sg-card" style={{ background: pal.surface }}>
            <div className="nd-sg-pill" style={{ background: pal.spine, color: "#fff" }}>Methods</div>
            <div className="nd-sg-steps">
              {steps.slice(0, 4).map((s, i) => (<div key={i}><span style={{ background: pal.accent, color: "#fff" }}>{i + 1}</span><div>{s}</div></div>))}
            </div>
          </section>
          <section className="nd-sg-card nd-sg-span2" style={{ background: "#fff", border: `1px solid ${pal.line}` }}>
            <div className="nd-sg-pill" style={{ background: pal.accent, color: "#fff" }}>Results</div>
            {heroMode === "cascade" && <CascadeStrip d={d} pal={pal} />}
            <div className="nd-sg-figs">{figs.map((f, i) => <FigBlock key={i} f={f} idx={i} accent={pal.accent} />)}</div>
          </section>
          <section className="nd-sg-card" style={{ background: pal.surface }}>
            <div className="nd-sg-pill" style={{ background: pal.spine, color: "#fff" }}>Discussion &amp; Implications</div>
            <ul className="nd-pt-steps">{acts.map((a, i) => <li key={i}>{a}</li>)}</ul>
          </section>
          <section className="nd-sg-card" style={{ background: pal.spine, color: "#fff" }}>
            <div className="nd-sg-pill" style={{ background: pal.hl, color: inkFor(pal.hl) }}>Conclusion</div>
            <div className="nd-pt-pull" style={{ color: "#fff", marginTop: 12 }}>{d.conclusion}</div>
            {d.conclusionHi && <p style={{ opacity: 0.88, marginTop: 10, fontSize: 15 }}>{d.conclusionHi}</p>}
          </section>
        </main>
        <footer className="nd-sg-foot">
          <div className="nd-sg-refs" style={{ background: pal.surface }}><strong>References:</strong> {d.refs}<br /><strong>Acknowledgements:</strong> {d.ack}</div>
          <div className="nd-sg-qrbox" style={{ background: pal.spine, color: "#fff" }}><QrBlock text={d.qr} /></div>
        </footer>
      </div>
    );
  }

  // 10. AQUA INFOGRAPHIC (soft rounded cards, centered emblem straddling banner, chevron methodology)
  if (template === "aqua") {
    return (
      <div className="nd-pt nd-pt-aqua" style={vars}>
        <header className="nd-aq-head" style={{ background: pal.spine, color: inkFor(pal.spine) }}>
          <div className="nd-pt-eyebrow" style={{ color: pal.hl }}>{d.kicker || "INFOGRAPHIC POSTER"}</div>
          <h1>{fullTitle}</h1>
        </header>
        <div className="nd-aq-authorbar" style={{ background: pal.surface }}>
          <div className="nd-aq-emblem" style={{ borderColor: pal.spine, color: pal.spine }}><b>{heroStat.value}</b></div>
          <div className="nd-aq-authors">{d.authors}</div>
        </div>
        <main className="nd-aq-grid">
          <section className="nd-aq-card" style={{ background: pal.surface }}>
            <h2 style={{ color: pal.spine }}>Introduction</h2>
            <p className="nd-pt-body">{d.intro}</p>
            <h2 style={{ color: pal.spine, marginTop: 22 }}>Methodology</h2>
            <div className="nd-aq-steps">
              {steps.slice(0, 4).map((s, i) => (<div key={i}><b style={{ background: pal.spine, color: "#fff" }}>0{i + 1} »</b><span>{s}</span></div>))}
            </div>
          </section>
          <section className="nd-aq-card nd-aq-center" style={{ background: "#fff", border: `2px solid ${pal.line}` }}>
            <h2 style={{ color: pal.accent }}>Key Results</h2>
            <div className="nd-aq-kpis">{stats.map((s, i) => (<div key={i}><b style={{ color: pal.spine }}>{s.value}</b><span>{s.label}</span></div>))}</div>
            {heroMode === "cascade" && <CascadeStrip d={d} pal={pal} />}
            <div className="nd-aq-figs">{figs.slice(0, 2).map((f, i) => <FigBlock key={i} f={f} idx={i} accent={pal.accent} />)}</div>
          </section>
          <section className="nd-aq-card" style={{ background: pal.surface }}>
            {figs[2] && <FigBlock f={figs[2]} idx={2} accent={pal.accent} />}
            <h2 style={{ color: pal.spine, marginTop: 18 }}>Conclusion</h2>
            <div className="nd-pt-pull" style={{ fontSize: 21 }}>{d.conclusion}</div>
            {acts.length > 0 && (<ul className="nd-pt-steps" style={{ marginTop: 12 }}>{acts.map((a, i) => <li key={i}>{a}</li>)}</ul>)}
          </section>
        </main>
        <footer className="nd-aq-foot" style={{ background: pal.surface }}>
          <div><strong>Key Sources &amp; Acknowledgements:</strong> {d.refs} · {d.ack}</div>
          <QrBlock text={d.qr} />
        </footer>
      </div>
    );
  }

  // 11. BILLBOARD 2.0 (#BetterPoster — giant central takeaway flanked by quiet sidebars)
  if (template === "billboard") {
    return (
      <div className="nd-pt nd-pt-billboard" style={vars}>
        <aside className="nd-bb-side" style={{ background: pal.surface, borderRight: `1px solid ${pal.line}` }}>
          <div className="nd-pt-eyebrow" style={{ color: pal.accent }}>CONTEXT</div>
          <p className="nd-pt-body" style={{ fontSize: 14.5 }}>{d.intro}</p>
          <div className="nd-pt-eyebrow" style={{ color: pal.spine, marginTop: 26 }}>METHODS</div>
          <ol className="nd-pt-steps" style={{ fontSize: 14 }}>{steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
          <div className="nd-pt-eyebrow" style={{ color: pal.spine, marginTop: 26 }}>IMPLICATIONS</div>
          <ul className="nd-pt-steps" style={{ fontSize: 14 }}>{acts.map((a, i) => <li key={i}>{a}</li>)}</ul>
          <div className="nd-bb-small">{d.refs}<br /><br />{d.ack}</div>
        </aside>

        <main className="nd-bb-hero" style={{ background: pal.spine, color: inkFor(pal.spine) }}>
          <div className="nd-pt-eyebrow" style={{ color: pal.hl }}>{d.kicker || "MAIN FINDING"}</div>
          <h1>{d.conclusion || fullTitle}</h1>
          {d.conclusionHi && <p className="nd-bb-sub" style={{ color: pal.hl }}>{d.conclusionHi}</p>}
          <div className="nd-bb-stat">
            <b style={{ color: pal.hl }}>{heroStat.value}</b>
            <span>{heroStat.label}</span>
          </div>
          <div className="nd-bb-authors">{d.authors || "Authors & affiliations"}</div>
          <div className="nd-bb-qr"><QrBlock text={d.qr} /><span>Scan for full paper &amp; data</span></div>
        </main>

        <aside className="nd-bb-side" style={{ background: pal.surface, borderLeft: `1px solid ${pal.line}` }}>
          <div className="nd-pt-eyebrow" style={{ color: pal.accent }}>FIGURES &amp; DATA</div>
          <div className="nd-bb-figs">
            {figs.slice(0, 3).map((f, i) => <FigBlock key={i} f={f} idx={i} accent={pal.accent} />)}
          </div>
          <div className="nd-bb-kpis">
            {stats.slice(1).map((s, i) => (<div key={i}><b style={{ color: pal.spine }}>{s.value}</b><span>{s.label}</span></div>))}
          </div>
        </aside>
      </div>
    );
  }

  // 12. SPLIT EDITORIAL
  return (
    <div className="nd-pt nd-pt-split" style={vars}>
      <aside className="nd-sp-spine" style={{ background: pal.spine, color: inkFor(pal.spine) }}>
        <div className="nd-sp-notch" style={{ background: pal.hl }} />
        <div className="nd-pt-eyebrow" style={{ color: pal.hl }}>{d.kicker || "RESEARCH POSTER"}</div>
        <h1>{fullTitle}</h1>
        <div style={{ opacity: 0.82, fontSize: 15, marginTop: 12 }}>{d.authors}</div>
        <div className="nd-sp-kpis">{stats.map((s, i) => (<div key={i}><b style={{ color: pal.hl }}>{s.value}</b><span>{s.label}</span></div>))}</div>
        <div className="nd-sp-quote" style={{ borderTopColor: pal.hl }}>
          <div className="nd-pt-eyebrow" style={{ color: pal.hl }}>KEY MESSAGE</div>
          <p>{d.conclusion}</p>
        </div>
      </aside>
      <main className="nd-sp-main">
        <section className="nd-sp-intro">
          <div><div className="nd-pt-eyebrow" style={{ color: pal.accent }}>BACKGROUND</div><p className="nd-pt-body">{d.intro}</p></div>
          <div><div className="nd-pt-eyebrow" style={{ color: pal.spine }}>METHODS</div><ol className="nd-pt-steps">{steps.map((s, i) => <li key={i}>{s}</li>)}</ol></div>
        </section>
        {heroMode === "cascade" && <CascadeStrip d={d} pal={pal} />}
        <div className="nd-sp-figs">{figs.map((f, i) => <FigBlock key={i} f={f} idx={i} accent={pal.accent} />)}</div>
        {acts.length > 0 && (
          <div className="nd-sp-acts" style={{ background: pal.surface, borderLeftColor: pal.accent }}>
            <div className="nd-pt-eyebrow" style={{ color: pal.accent }}>NEXT STEPS</div>
            <div className="nd-sp-acts-grid">{acts.map((a, i) => <div key={i}><strong>{i + 1}.</strong> {a}</div>)}</div>
          </div>
        )}
        <footer className="nd-pt-foot" style={{ marginTop: "auto" }}><div>{d.refs}</div><div>{d.ack}</div><QrBlock text={d.qr} /></footer>
      </main>
    </div>
  );
}
