// Shared publication-grade design tokens and helpers for all NDUVEX charts & posters.

export type JournalTheme = {
  id: string;
  name: string;
  note: string;
  font: string;
  bg: string;
  ink: string;
  muted: string;
  grid: string;
  rule: string;
  accent: string;
  series: string[];
};

export const JOURNAL_THEMES: JournalTheme[] = [
  {
    id: "editorial",
    name: "Editorial (FT / Economist)",
    note: "Clean horizontal rules, restrained slate & crimson accent",
    font: '"Inter", "Helvetica Neue", Arial, sans-serif',
    bg: "#ffffff",
    ink: "#1c2430",
    muted: "#5b6677",
    grid: "#e6e9ee",
    rule: "#1c2430",
    accent: "#b8293d",
    series: ["#0f4c81", "#c83e4d", "#2a9d8f", "#d9822b", "#6c5ce7", "#4f6d7a", "#8f99a8", "#3a7d44"],
  },
  {
    id: "nejm",
    name: "Clinical (NEJM / Lancet)",
    note: "Crisp medical palette, high legibility in print",
    font: '"Helvetica Neue", Arial, sans-serif',
    bg: "#ffffff",
    ink: "#121821",
    muted: "#526071",
    grid: "#eaeef2",
    rule: "#121821",
    accent: "#00468b",
    series: ["#00468b", "#ed0000", "#42b540", "#0099b4", "#925e9f", "#fdaa97", "#ad002a", "#637381"],
  },
  {
    id: "nature",
    name: "Nature / Okabe–Ito",
    note: "Colour-blind safe for every journal and screen",
    font: '"Helvetica Neue", "Inter", Arial, sans-serif',
    bg: "#ffffff",
    ink: "#171717",
    muted: "#525252",
    grid: "#e5e7eb",
    rule: "#171717",
    accent: "#0072b2",
    series: ["#0072b2", "#d55e00", "#009e73", "#cc79a7", "#e69f00", "#56b4e9", "#f0e442", "#404040"],
  },
  {
    id: "grey",
    name: "Greyscale print",
    note: "Safe for black-and-white journal pages and photocopies",
    font: '"Helvetica Neue", Arial, sans-serif',
    bg: "#ffffff",
    ink: "#111111",
    muted: "#555555",
    grid: "#e2e2e2",
    rule: "#111111",
    accent: "#111111",
    series: ["#1f1f1f", "#525252", "#7a7a7a", "#9e9e9e", "#bdbdbd", "#383838", "#666666", "#d4d4d4"],
  },
];

export const getJournalTheme = (id?: string) =>
  JOURNAL_THEMES.find((t) => t.id === id) ?? JOURNAL_THEMES[0];

/** WCAG relative luminance for a #rrggbb hex color (returns 0..1). */
export function luminance(hex: string): number {
  const h = hex.trim().replace("#", "");
  if (h.length !== 3 && h.length !== 6) return 0.5;
  const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** Pick dark or white label text automatically so contrast always passes AA. */
export function inkFor(hex: string): string {
  return luminance(hex) > 0.52 ? "#151921" : "#ffffff";
}

/** Serialise an SVG element to a crisp high-DPI PNG data URL for paper/Word embedding. */
export async function svgToPngDataUrl(svg: SVGSVGElement, scale = 3, bg = "#ffffff"): Promise<string> {
  const rect = svg.getBoundingClientRect();
  const vb = svg.viewBox?.baseVal;
  const w = Math.max(1, Math.round((vb && vb.width ? vb.width : rect.width) || 640));
  const h = Math.max(1, Math.round((vb && vb.height ? vb.height : rect.height) || 380));
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("width", String(w));
  clone.setAttribute("height", String(h));
  const raw = new XMLSerializer().serializeToString(clone);
  const blob = new Blob([raw], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = "sync";
    await new Promise<void>((res, rej) => {
      img.onload = () => res();
      img.onerror = () => rej(new Error("Could not render chart image"));
      img.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = w * scale;
    canvas.height = h * scale;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas unavailable");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/png");
  } finally {
    URL.revokeObjectURL(url);
  }
}
