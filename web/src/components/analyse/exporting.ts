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

/** Theme values for print: charts always leave in the light theme. */
function printVars(): CSSStyleDeclaration {
  const probe = document.createElement("div");
  probe.setAttribute("data-bs-theme", "light");
  probe.style.display = "none";
  document.body.appendChild(probe);
  const css = getComputedStyle(probe);
  setTimeout(() => probe.remove(), 0);
  return css;
}

/** Serialise an SVG with its theme variables written in and a fixed size. */
function standalone(svg: SVGSVGElement): string {
  const css = printVars();
  const vb = svg.viewBox.baseVal;
  // Every chart animation ends at the element's natural state, so dropping
  // motion's in-flight styles gives the finished figure even mid-animation.
  const copy = svg.cloneNode(true) as SVGSVGElement;
  copy.querySelectorAll<SVGElement>("*").forEach((el) => {
    el.style.removeProperty("transform");
    el.style.removeProperty("opacity");
    if (el.hasAttribute("pathLength")) ["pathLength", "stroke-dasharray", "stroke-dashoffset"].forEach((a) => el.removeAttribute(a));
  });
  // Resolve twice: a variable can point at another variable.
  let src = new XMLSerializer().serializeToString(copy);
  for (let i = 0; i < 2; i++) src = src.replace(/var\((--[\w-]+)\)/g, (_, v: string) => css.getPropertyValue(v).trim() || "#888");
  return src.replace(/^<svg([^>]*?) width="[^"]*"/, "<svg$1").replace(/^<svg/, `<svg width="${vb.width}" height="${vb.height}"`);
}

/** Save an SVG chart with its theme colours written in, so it opens anywhere. */
export function downloadSvg(svg: SVGSVGElement, name: string) {
  save(name, new Blob([`<?xml version="1.0" encoding="UTF-8"?>\n${standalone(svg)}`], { type: "image/svg+xml" }));
}

/** Save a chart as PNG at print resolution: `widthMm` wide at `dpi` dots per inch. */
export async function downloadPng(svg: SVGSVGElement, name: string, dpi = 300, widthMm = 85) {
  const vb = svg.viewBox.baseVal;
  const src = standalone(svg);
  const px = Math.round((widthMm / 25.4) * dpi);
  const scale = px / vb.width;
  const img = new Image();
  // A data URL, not a blob: the page's security policy allows only 'self' and data: images.
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(src)}`;
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = px;
  canvas.height = Math.round(vb.height * scale);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  canvas.toBlob((b) => b && save(name, b), "image/png");
}
