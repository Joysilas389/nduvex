// Poster looks: colour palettes, type pairings and layouts.
// Fonts are system stacks: the app loads nothing from other sites.

export type Palette = {
  name: string; dark?: boolean;
  ink: string; onInk: string; hl: string; accent: string; onAccent: string; accentText: string;
  paper: string; card: string; line: string; text: string; muted: string; head: string; num: string; soft: string;
};

// Chart series colours where the palette's own number and accent colours are too close,
// too dark on a dark sheet, or both grey. Checked for contrast against the card colour.
const CHART: Record<string, [string, string]> = {
  "Sky": ["#1d4ed8", "#d97706"], "Mono print": ["#111111", "#8a8a8a"], "High contrast": ["#0047ab", "#b45309"],
  "Slate and teal": ["#334155", "#0f766e"], "Charcoal and coral": ["#2b2d33", "#c2412d"],
  "Midnight": ["#93c5fd", "#fdba74"], "Deep teal": ["#7dd3c0", "#ffc98f"], "Graphite": ["#e4e4e7", "#a3e635"], "Aubergine": ["#c4b5fd", "#f9a8d4"],
};
/** The two series colours and the neutral used for "the rest" in poster charts. */
export function chartColours(c: Palette): { a: string; b: string; n: string } {
  const [a, b] = CHART[c.name] ?? [c.num, c.accent];
  return { a, b, n: c.dark ? "#5b6472" : "#aab4b9" };
}

const p = (name: string, v: string[], dark = false): Palette => {
  const [ink, onInk, hl, accent, onAccent, accentText, paper, card, line, text, muted, head, num, soft] = v;
  return { name, dark, ink, onInk, hl, accent, onAccent, accentText, paper, card, line, text, muted, head, num, soft };
};

export const PALETTES: Palette[] = [
  p("Ocean teal", ["#0b4f6c", "#ffffff", "#ffc98f", "#b3470d", "#ffffff", "#b3470d", "#f7f8f6", "#ffffff", "#dfe4e2", "#1c2326", "#4a5559", "#0b4f6c", "#0b4f6c", "#e6eff2"]),
  p("Clinical navy", ["#1f3a5f", "#ffffff", "#fdba74", "#c2410c", "#ffffff", "#c2410c", "#f8fafc", "#ffffff", "#dbe2ea", "#1e293b", "#475569", "#1f3a5f", "#1f3a5f", "#e8eef6"]),
  p("Forest", ["#1f4d3a", "#ffffff", "#fcd34d", "#9a3412", "#ffffff", "#9a3412", "#f6f7f2", "#ffffff", "#dde3da", "#1d2620", "#4b5a50", "#1f4d3a", "#1f4d3a", "#e7efe8"]),
  p("Plum", ["#4a2c5e", "#ffffff", "#fde68a", "#b45309", "#ffffff", "#b45309", "#faf7fb", "#ffffff", "#e6dfea", "#2a2030", "#5a4d62", "#4a2c5e", "#4a2c5e", "#f0e8f4"]),
  p("Charcoal and coral", ["#2b2d33", "#ffffff", "#ffb4a2", "#c2412d", "#ffffff", "#c2412d", "#f7f7f5", "#ffffff", "#e2e2de", "#202226", "#55585e", "#2b2d33", "#c2412d", "#f6e6e1"]),
  p("Teal and amber", ["#134e4a", "#ffffff", "#fcd34d", "#b45309", "#ffffff", "#b45309", "#f6faf9", "#ffffff", "#d9e6e3", "#18302d", "#4b5f5c", "#134e4a", "#134e4a", "#e3f1ee"]),
  p("Burgundy", ["#6b1d2f", "#ffffff", "#f5c4cf", "#0f5e9c", "#ffffff", "#0f5e9c", "#fbf8f7", "#ffffff", "#eadfdf", "#2a1c1f", "#5d4c50", "#6b1d2f", "#6b1d2f", "#f6e9ec"]),
  p("Slate and teal", ["#334155", "#ffffff", "#99f6e4", "#0f766e", "#ffffff", "#0f766e", "#f8fafc", "#ffffff", "#e2e8f0", "#1e293b", "#475569", "#334155", "#0f766e", "#e0f2ef"]),
  p("Indigo", ["#312e81", "#ffffff", "#f9a8d4", "#be185d", "#ffffff", "#be185d", "#f8f8fc", "#ffffff", "#e0e0ef", "#1e1b3a", "#4f4d6b", "#312e81", "#312e81", "#ecebf8"]),
  p("Earth", ["#5b3a29", "#ffffff", "#f2cc8f", "#2f6f5e", "#ffffff", "#2f6f5e", "#faf6f0", "#ffffff", "#e8dfd3", "#2b211b", "#5e5047", "#5b3a29", "#5b3a29", "#f3eadc"]),
  p("Royal blue", ["#1e40af", "#ffffff", "#bfdbfe", "#b91c1c", "#ffffff", "#b91c1c", "#f8faff", "#ffffff", "#dde5f5", "#172036", "#4a5570", "#1e40af", "#1e40af", "#e6edfc"]),
  p("Sage", ["#3f5e4b", "#ffffff", "#e9d8a6", "#a0522d", "#ffffff", "#a0522d", "#f7f8f4", "#ffffff", "#e0e5dc", "#232a25", "#525d55", "#3f5e4b", "#3f5e4b", "#ebf0e7"]),
  p("Sky", ["#dbeafe", "#0c2a4d", "#1d4ed8", "#1d4ed8", "#ffffff", "#1d4ed8", "#ffffff", "#f5f8fc", "#dbe3ee", "#0f1b2d", "#475569", "#0c2a4d", "#1d4ed8", "#eef4fd"]),
  p("Sepia print", ["#3b2a1a", "#fbf6ea", "#e9c46a", "#8b2f1c", "#ffffff", "#8b2f1c", "#f4ecd8", "#fbf6ea", "#e2d6bb", "#2b2118", "#5c4d3c", "#3b2a1a", "#8b2f1c", "#ece0c4"]),
  p("Mono print", ["#111111", "#ffffff", "#dddddd", "#444444", "#ffffff", "#333333", "#ffffff", "#ffffff", "#d4d4d4", "#111111", "#4a4a4a", "#111111", "#111111", "#f0f0f0"]),
  p("High contrast", ["#000000", "#ffffff", "#ffd400", "#0047ab", "#ffffff", "#0047ab", "#ffffff", "#ffffff", "#000000", "#000000", "#262626", "#000000", "#0047ab", "#fff6bf"]),
  p("Midnight", ["#020617", "#f1f5f9", "#fdba74", "#c2410c", "#ffffff", "#fdba74", "#0f172a", "#1e293b", "#334155", "#e2e8f0", "#a5b1c2", "#f1f5f9", "#fdba74", "#1e293b"], true),
  p("Deep teal", ["#06161a", "#e6f1f3", "#ffc98f", "#b3470d", "#ffffff", "#ffc98f", "#0b1f24", "#12313a", "#21454f", "#e6f1f3", "#a7bec4", "#e6f1f3", "#ffc98f", "#12313a"], true),
  p("Graphite", ["#09090b", "#f4f4f5", "#a3e635", "#3f6212", "#ffffff", "#a3e635", "#18181b", "#27272a", "#3f3f46", "#f4f4f5", "#a1a1aa", "#f4f4f5", "#a3e635", "#27272a"], true),
  p("Aubergine", ["#140b1d", "#f3ecf8", "#f9a8d4", "#9d174d", "#ffffff", "#f9a8d4", "#1d1229", "#2a1c3a", "#3d2b52", "#efe7f6", "#b9a9c9", "#f3ecf8", "#f9a8d4", "#2a1c3a"], true),
];

export const FONTS: { name: string; head: string; body: string }[] = [
  { name: "Modern sans", head: "system-ui, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif", body: "system-ui, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif" },
  { name: "Classic serif", head: "Georgia, Cambria, 'Times New Roman', serif", body: "system-ui, 'Segoe UI', Roboto, Arial, sans-serif" },
  { name: "Book", head: "'Palatino Linotype', Palatino, 'Book Antiqua', Georgia, serif", body: "'Palatino Linotype', Palatino, Georgia, serif" },
  { name: "Humanist", head: "Optima, Candara, 'Segoe UI', 'Gill Sans', sans-serif", body: "Candara, 'Segoe UI', 'Gill Sans', Calibri, sans-serif" },
  { name: "Technical", head: "'Trebuchet MS', 'Segoe UI', Verdana, sans-serif", body: "Verdana, 'Segoe UI', Tahoma, sans-serif" },
];

export const LAYOUTS: { name: string; hint: string }[] = [
  { name: "Cascade", hint: "The flow as the hero, numbers on a floating card" },
  { name: "Sidebar", hint: "Title, numbers and conclusion in a coloured column" },
  { name: "Big number", hint: "The end number as a large badge in the header" },
  { name: "Editorial", hint: "A light journal-style page in two columns" },
  { name: "Bands", hint: "Full-width bands, the flow on a tinted strip" },
];

/** Header background patterns, so the poster suits any field. */
export const MOTIFS = ["Cells", "Molecules", "Network", "Waves", "Grid", "None"];

/** Twenty ready styles: each colour palette with a layout and a type pairing. */
export const PRESETS = PALETTES.map((pal, i) => ({ name: pal.name, palette: i, font: Math.floor(i / 2) % FONTS.length, layout: i % LAYOUTS.length }));
