// Getting results out: tables for Word and spreadsheets, charts as SVG.
// Everything is built in the browser; nothing is uploaded.

type TRow = { cells: string[]; head?: boolean; sub?: boolean };

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Copy a table as HTML (pastes as a real table in Word) with a text fallback. */
export async function copyTable(header: string[], rows: TRow[]) {
  const html =
    `<table style="border-collapse:collapse;font-family:Calibri,Arial,sans-serif;font-size:10pt">` +
    `<thead><tr>${header.map((h, i) => `<th style="border-top:1.5pt solid #000;border-bottom:0.75pt solid #000;padding:2pt 6pt;text-align:${i ? "right" : "left"}">${esc(h)}</th>`).join("")}</tr></thead><tbody>` +
    rows.map((r, ri) => `<tr>${r.cells.map((c, i) => `<td style="padding:2pt 6pt;${i ? "text-align:right;" : r.sub ? "padding-left:14pt;" : "font-weight:bold;"}${ri === rows.length - 1 ? "border-bottom:1.5pt solid #000;" : ""}">${esc(c)}</td>`).join("")}</tr>`).join("") +
    `</tbody></table>`;
  const text = [header, ...rows.map((r) => r.cells)].map((r) => r.join("\t")).join("\n");
  try {
    await navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([html], { type: "text/html" }), "text/plain": new Blob([text], { type: "text/plain" }) })]);
  } catch {
    await navigator.clipboard.writeText(text);
  }
}

function save(name: string, blob: Blob) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function downloadCsv(name: string, header: string[], rows: TRow[]) {
  const q = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const csv = [header, ...rows.map((r) => r.cells)].map((r) => r.map(q).join(",")).join("\r\n");
  save(name, new Blob(["\ufeff" + csv], { type: "text/csv" }));
}

/** Save an SVG chart with its theme colours written in, so it opens anywhere. */
export function downloadSvg(svg: SVGSVGElement, name: string) {
  const css = getComputedStyle(document.documentElement);
  let src = new XMLSerializer().serializeToString(svg);
  src = src.replace(/var\((--[\w-]+)\)/g, (_, v: string) => css.getPropertyValue(v).trim() || "#888");
  const vb = svg.viewBox.baseVal;
  src = src.replace(/^<svg([^>]*?) width="[^"]*"/, "<svg$1").replace(/^<svg/, `<svg width="${vb.width}" height="${vb.height}"`);
  save(name, new Blob([`<?xml version="1.0" encoding="UTF-8"?>\n${src}`], { type: "image/svg+xml" }));
}
