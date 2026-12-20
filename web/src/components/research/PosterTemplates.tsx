import type { CSSProperties } from "react";
import { qrMatrix, qrSvgPath } from "./qr";
import { inkFor } from "../../viz/theme";
import type { Figure, Poster } from "./PosterSheet";

export type StudioTemplateId = "swiss" | "broadsheet" | "hero" | "split";
export type HeroMode = "visual" | "metrics" | "cascade";

export const STUDIO_TEMPLATES: { id: StudioTemplateId; name: string; vibe: string; desc: string }[] = [
  { id: "swiss", name: "Swiss Grid", vibe: "International Typographic", desc: "Strict 12-column matte layout, zero shadows, crisp hairlines." },
  { id: "broadsheet", name: "Broadsheet", vibe: "Nature / FT Weekend", desc: "Warm cotton paper, serif masthead, 3-column newspaper rules." },
  { id: "hero", name: "Visual Abstract", vibe: "3 m Conference Stop-Power", desc: "Full-bleed dark hero band, oversized key metric, open figure grid." },
  { id: "split", name: "Split Editorial", vibe: "Monograph Spread", desc: "Full-height ink spine with KPIs and spacious right evidence canvas." },
];

type PrintPal = { paper: string; surface: string; line: string; ink: string; muted: string; spine: string; hl: string; accent: string };

const PRINT_PALS: Record<StudioTemplateId, PrintPal> = {
  swiss: { paper: "#F8F8F6", surface: "#FFFFFF", line: "#D4D6D2", ink: "#1A1D21", muted: "#565C63", spine: "#16324F", hl: "#E8B84B", accent: "#B23A2E" },
  broadsheet: { paper: "#F6F2EA", surface: "#FCFBF7", line: "#CFC6B6", ink: "#221E1A", muted: "#5E564C", spine: "#243440", hl: "#E0B454", accent: "#8F2D2C" },
  hero: { paper: "#FFFFFF", surface: "#F7F8FA", line: "#D8DCE2", ink: "#17191C", muted: "#525860", spine: "#14213D", hl: "#F0B98D", accent: "#B23A2E" },
  split: { paper: "#FBFBF9", surface: "#FFFFFF", line: "#D5DACD", ink: "#1F2721", muted: "#515D53", spine: "#1F3A52", hl: "#E8CA68", accent: "#A84A2F" },
};

const listOf = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);
const activeFigs = (d: Poster) => d.figures.filter((f) => f.title.trim() || f.src || f.data.trim());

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
      <div className="nd-pt-fig-kicker" style={{ color: accent }}>FIGURE {idx + 1}</div>
      <h3>{f.title || `Key result ${idx + 1}`}</h3>
      {f.src ? (
        <div className="nd-pt-fig-img"><img src={f.src} alt={f.title || `Figure ${idx + 1}`} /></div>
      ) : (
        <div className="nd-pt-fig-data">
          {listOf(f.data).slice(0, 6).map((line, i) => (
            <div key={i} className="nd-pt-fig-row">{line}</div>
          ))}
        </div>
      )}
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

export function StudioPosterSheet({ d, template, heroMode }: { d: Poster; template: StudioTemplateId; heroMode: HeroMode }) {
  const pal = PRINT_PALS[template];
  const figs = activeFigs(d);
  const steps = listOf(d.methods).slice(0, 3);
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
  } as CSSProperties;

  const fullTitle = `${d.title}${d.titleHi ? ` ${d.titleHi}` : ""}`.trim() || "Untitled Research Poster";
  const heroStat = stats[0] ?? { value: d.endValue || "—", label: d.endLabel || "Primary result" };
  const heroValSize = heroStat.value.length <= 2 ? 114 : heroStat.value.length <= 5 ? 92 : 70;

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
            <div key={i} className="nd-sw-kpi">
              <b>{s.value}</b>
              <span>{s.label}</span>
            </div>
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
            {steps.length > 0 && (
              <ol className="nd-pt-steps">{steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
            )}
          </div>
          <div>
            <div className="nd-pt-eyebrow" style={{ color: pal.accent }}>KEY FINDING</div>
            <div className="nd-pt-pull">{d.conclusion} {d.conclusionHi && <em style={{ color: pal.accent }}>{d.conclusionHi}</em>}</div>
          </div>
          <div>
            <div className="nd-pt-eyebrow" style={{ color: pal.spine }}>IMPLICATIONS</div>
            <div className="nd-sw-acts">
              {acts.map((a, i) => (
                <div key={i} className="nd-sw-act">
                  <span style={{ background: pal.spine, color: inkFor(pal.spine) }}>{i + 1}</span>
                  <div>{a}</div>
                </div>
              ))}
            </div>
          </div>
        </section>

        <footer className="nd-pt-foot">
          <div>{d.refs}</div>
          <div>{d.ack}</div>
          <QrBlock text={d.qr} />
        </footer>
      </div>
    );
  }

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
            {steps.length > 0 && (
              <>
                <div className="nd-pt-eyebrow" style={{ color: pal.spine, marginTop: 28 }}>METHODS</div>
                <ol className="nd-pt-steps">{steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
              </>
            )}
          </section>

          <section className="nd-br-col nd-br-mid">
            {heroMode === "cascade" ? <CascadeStrip d={d} pal={pal} /> : figs[0] && <FigBlock f={figs[0]} idx={0} accent={pal.accent} />}
            <div className="nd-br-ledger">
              {stats.map((s, i) => (
                <div key={i}><b>{s.value}</b><span>{s.label}</span></div>
              ))}
            </div>
            <div className="nd-br-box" style={{ background: pal.surface, borderColor: pal.line }}>
              <div className="nd-pt-eyebrow" style={{ color: pal.accent }}>CONCLUSION</div>
              <div className="nd-pt-pull" style={{ fontSize: 22 }}>{d.conclusion}</div>
            </div>
          </section>

          <section className="nd-br-col">
            {figs.slice(heroMode === "cascade" ? 0 : 1).map((f, i) => (
              <FigBlock key={i} f={f} idx={heroMode === "cascade" ? i : i + 1} accent={pal.accent} />
            ))}
            {acts.length > 0 && (
              <>
                <div className="nd-pt-eyebrow" style={{ color: pal.spine, marginTop: 24 }}>KEY ACTIONS</div>
                <ol className="nd-pt-steps">{acts.map((a, i) => <li key={i}>{a}</li>)}</ol>
              </>
            )}
          </section>
        </main>

        <footer className="nd-pt-foot">
          <div>{d.refs}</div>
          <div>{d.ack}</div>
          <QrBlock text={d.qr} />
        </footer>
      </div>
    );
  }

  if (template === "hero") {
    return (
      <div className="nd-pt nd-pt-hero" style={vars}>
        <header className="nd-hr-band" style={{ background: pal.spine, color: "#FFFFFF" }}>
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
          {stats.slice(1).map((s, i) => (
            <div key={i}><b>{s.value}</b><span>{s.label}</span></div>
          ))}
        </div>

        <div className="nd-hr-body">
          {heroMode === "cascade" && <CascadeStrip d={d} pal={pal} />}
          <div className="nd-hr-grid">
            {figs.slice(0, 2).map((f, i) => <FigBlock key={i} f={f} idx={i} accent={pal.accent} />)}
          </div>
          {figs[2] && <FigBlock f={figs[2]} idx={2} accent={pal.accent} />}
          <div className="nd-hr-cols">
            <div>
              <div className="nd-pt-eyebrow" style={{ color: pal.spine }}>WHY &amp; HOW</div>
              <p className="nd-pt-body">{d.intro}</p>
            </div>
            <div style={{ borderTop: `5px solid ${pal.accent}`, paddingTop: 14 }}>
              <div className="nd-pt-eyebrow" style={{ color: pal.accent }}>TAKE-HOME MESSAGE</div>
              <div className="nd-pt-pull">{d.conclusion}</div>
              {acts.length > 0 && <ul className="nd-pt-steps">{acts.map((a, i) => <li key={i}>{a}</li>)}</ul>}
            </div>
          </div>
        </div>

        <footer className="nd-pt-foot" style={{ margin: "0 56px 32px" }}>
          <div>{d.refs}</div>
          <div>{d.ack}</div>
          <QrBlock text={d.qr} />
        </footer>
      </div>
    );
  }

  // Template D: Modern Split Editorial
  return (
    <div className="nd-pt nd-pt-split" style={vars}>
      <aside className="nd-sp-spine" style={{ background: pal.spine, color: "#FFFFFF" }}>
        <div className="nd-sp-notch" style={{ background: pal.hl }} />
        <div className="nd-pt-eyebrow" style={{ color: pal.hl }}>{d.kicker || "RESEARCH POSTER"}</div>
        <h1>{fullTitle}</h1>
        <div style={{ opacity: 0.82, fontSize: 15, marginTop: 12 }}>{d.authors}</div>

        <div className="nd-sp-kpis">
          {stats.map((s, i) => (
            <div key={i}><b style={{ color: pal.hl }}>{s.value}</b><span>{s.label}</span></div>
          ))}
        </div>

        <div className="nd-sp-quote" style={{ borderTopColor: pal.hl }}>
          <div className="nd-pt-eyebrow" style={{ color: pal.hl }}>KEY MESSAGE</div>
          <p>{d.conclusion}</p>
        </div>
      </aside>

      <main className="nd-sp-main">
        <section className="nd-sp-intro">
          <div>
            <div className="nd-pt-eyebrow" style={{ color: pal.accent }}>BACKGROUND</div>
            <p className="nd-pt-body">{d.intro}</p>
          </div>
          <div>
            <div className="nd-pt-eyebrow" style={{ color: pal.spine }}>METHODS</div>
            <ol className="nd-pt-steps">{steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
          </div>
        </section>

        {heroMode === "cascade" && <CascadeStrip d={d} pal={pal} />}

        <div className="nd-sp-figs">
          {figs.map((f, i) => <FigBlock key={i} f={f} idx={i} accent={pal.accent} />)}
        </div>

        {acts.length > 0 && (
          <div className="nd-sp-acts" style={{ background: pal.surface, borderLeftColor: pal.accent }}>
            <div className="nd-pt-eyebrow" style={{ color: pal.accent }}>NEXT STEPS</div>
            <div className="nd-sp-acts-grid">{acts.map((a, i) => <div key={i}><strong>{i + 1}.</strong> {a}</div>)}</div>
          </div>
        )}

        <footer className="nd-pt-foot" style={{ marginTop: "auto" }}>
          <div>{d.refs}</div>
          <div>{d.ack}</div>
          <QrBlock text={d.qr} />
        </footer>
      </main>
    </div>
  );
}
