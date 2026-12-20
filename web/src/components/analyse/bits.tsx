import { useState, type RefObject } from "react";
import { useProject } from "../../project/store";
import type { PTest } from "../../types";
import { svgToPngDataUrl } from "../../viz/theme";
import { fmtP } from "./CompareGroups";
import { downloadPng, downloadSvg } from "./exporting";

export const fx = (v: number | null | undefined, d = 2) => {
  if (v === null || v === undefined || !Number.isFinite(v)) return "–";
  const s = v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
  return /^-0\.?0*$/.test(s) ? s.slice(1) : s;
};
export const pct = (v: number, d = 1) => (Number.isFinite(v) ? `${fx(v * 100, d)}%` : "–");
export const pText = (p: number) => (p < 0.001 ? "p < 0.001" : `p = ${p.toFixed(3)}`);

/** SVG, print PNG export, and one-click Agent "Send to Paper" for any figure. */
export function FigureExport({ svg, name, widthMm = 120, caption }: { svg: RefObject<SVGSVGElement | null>; name: string; widthMm?: number; caption?: string }) {
  const { publishAsset, sendAssetToPaper } = useProject();
  const [sending, setSending] = useState(false);

  const sendToPaper = async () => {
    if (!svg.current || sending) return;
    setSending(true);
    try {
      const dataUrl = await svgToPngDataUrl(svg.current, 3);
      const title = caption || name.replace(/[-_]+/g, " ");
      const asset = publishAsset({
        kind: "figure",
        title,
        caption: caption || `${title}.`,
        sourceStudio: "analyse",
        targetSection: "Results",
        imageDataUrl: dataUrl,
        widthMm,
      });
      if (asset) sendAssetToPaper(asset.id, "Results", asset.caption);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="d-flex flex-wrap align-items-center gap-2">
      <button type="button" className="btn btn-sm btn-link p-0" onClick={() => svg.current && downloadSvg(svg.current, `${name}.svg`)}>SVG</button>
      <button type="button" className="btn btn-sm btn-link p-0" onClick={() => svg.current && downloadPng(svg.current, `${name}.png`, 300, widthMm)}>PNG 300 dpi</button>
      <button type="button" className="btn btn-sm btn-link p-0" onClick={() => svg.current && downloadPng(svg.current, `${name}.png`, 600, widthMm)}>600 dpi</button>
      <button type="button" className="btn btn-sm btn-outline-primary py-0 px-2" disabled={sending} onClick={sendToPaper}>
        <i className="bi bi-robot me-1" />{sending ? "Copying…" : "Send to Paper"}
      </button>
    </div>
  );
}

/** One test result as a compact row; the leading test is marked. */
export function TestLine({ t, lead }: { t: PTest; lead?: boolean }) {
  const stat = Number.isFinite(t.statistic) && t.statistic_name ? `${t.statistic_name} = ${fx(t.statistic, t.statistic_name === "W" ? 1 : 2)}${t.df !== undefined && t.df !== null ? `, df = ${t.df}` : ""}, ` : "";
  return (
    <div className={`test-line d-flex flex-wrap column-gap-3 row-gap-1 align-items-start p-2 rounded${lead ? " lead" : ""}`}>
      <div className="flex-grow-1" style={{ flexBasis: "14rem" }}>
        <div className="fw-semibold small">{t.name}{lead && <span className="badge text-bg-primary-subtle text-primary-emphasis ms-2">Reported</span>}</div>
        <div className="small text-body-secondary">{t.note}</div>
      </div>
      <div className="small num text-nowrap ms-auto">{stat}<span className={t.p < 0.05 ? "fw-semibold" : ""}>p {fmtP(t.p).startsWith("<") ? fmtP(t.p) : `= ${fmtP(t.p)}`}</span></div>
    </div>
  );
}

/** Draft Results text with copy and Send to Paper actions. */
export function DraftText({ lines }: { lines: string[] }) {
  const { publishAsset, sendAssetToPaper } = useProject();
  const [copied, setCopied] = useState(false);

  const send = () => {
    const text = lines.join(" ");
    const asset = publishAsset({
      kind: "stat_snippet",
      title: "Results summary sentence",
      caption: text.slice(0, 120),
      sourceStudio: "analyse",
      targetSection: "Results",
      text,
    });
    if (asset) sendAssetToPaper(asset.id, "Results", asset.caption);
  };

  return (
    <div className="card shadow-sm">
      <div className="card-header bg-body d-flex flex-wrap gap-2 justify-content-between align-items-center">
        <h3 className="h6 mb-0 fw-semibold"><i className="bi bi-pencil-square me-1" />Draft sentences for the Results section</h3>
        <div className="d-flex gap-2">
          <button type="button" className="btn btn-sm btn-outline-primary" onClick={send}>
            <i className="bi bi-robot me-1" />Send to Paper
          </button>
          <button type="button" className="btn btn-sm btn-outline-secondary" onClick={async () => { await navigator.clipboard.writeText(lines.join(" ")); setCopied(true); setTimeout(() => setCopied(false), 1600); }}>
            <i className={`bi ${copied ? "bi-check2" : "bi-clipboard"} me-1`} />{copied ? "Copied" : "Copy"}
          </button>
        </div>
      </div>
      <ul className="list-group list-group-flush small" data-ai-result>{lines.map((l) => <li key={l} className="list-group-item">{l}</li>)}</ul>
      <div className="card-footer bg-body small text-body-secondary">Templates filled from the results; rewrite them in your own words.</div>
    </div>
  );
}

/** Choose which values count as "yes" for a column. */
export function YesChips({ label, levels, chosen, onChange }: { label: string; levels: [string, number][]; chosen: string[]; onChange: (v: string[]) => void }) {
  return (
    <div>
      <span className="form-label small fw-semibold d-block">{label}</span>
      <div className="d-flex flex-wrap gap-1">
        {levels.slice(0, 24).map(([v, n]) => {
          const on = chosen.includes(v);
          return (
            <button key={v} type="button" aria-pressed={on} className={`btn btn-sm rounded-pill ${on ? "btn-primary" : "btn-outline-secondary"}`} onClick={() => onChange(on ? chosen.filter((x) => x !== v) : [...chosen, v])}>
              {on && <i className="bi bi-check2 me-1" />}{v} <span className="opacity-75">· {n.toLocaleString("en-US")}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
