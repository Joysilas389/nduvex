/**
 * NDUVEX brand: a monogram drawn in small cubes (an N whose diagonal runs
 * on through its right stroke into an X), and a wordmark whose N and X are
 * built from blocks.
 */

type Cell = [number, number];

/** Cells on the straight line between two grid points (Bresenham). */
function line([c0, r0]: Cell, [c1, r1]: Cell): Cell[] {
  const out: Cell[] = [];
  const dc = Math.abs(c1 - c0), dr = -Math.abs(r1 - r0);
  const sc = c0 < c1 ? 1 : -1, sr = r0 < r1 ? 1 : -1;
  let err = dc + dr, c = c0, r = r0;
  for (;;) {
    out.push([c, r]);
    if (c === c1 && r === r1) break;
    const e2 = 2 * err;
    if (e2 >= dr) { err += dr; c += sc; }
    if (e2 <= dc) { err += dc; r += sr; }
  }
  return out;
}

const GRID = 10;
/** The hand-drawn mark: short left stem, a long diagonal, and a right stroke that turns at 45° and crosses it into an X. */
const MARK: Cell[] = (() => {
  const strokes = [
    // Every stroke is either upright or at exactly 45°, so the cubes
    // line up in straight rows.
    line([0, 0], [0, 5]),
    line([0, 0], [9, 9]),
    line([9, 0], [9, 3]),
    line([9, 3], [3, 9]),
  ];
  const seen = new Set<string>();
  return strokes.flat().filter(([c, r]) => {
    const k = `${c},${r}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
})();

/** One cube: a square face with a lit top edge and a shaded lower edge. */
function Cube({ x, y, s, color, gap = 0.12 }: { x: number; y: number; s: number; color: string; gap?: number }) {
  const g = s * gap;
  const w = s - g;
  return (
    <g>
      <rect x={x} y={y} width={w} height={w} rx={w * 0.18} fill={color} />
      <rect x={x} y={y} width={w} height={w * 0.3} rx={w * 0.18} fill="#fff" opacity={0.22} />
      <rect x={x} y={y + w * 0.72} width={w} height={w * 0.28} rx={w * 0.18} fill="#000" opacity={0.16} />
    </g>
  );
}

export function LogoMark({ size = 30, color = "currentColor", title = "NDUVEX" }: { size?: number; color?: string; title?: string }) {
  const s = 10;
  const pad = 0.6 * s;
  const view = GRID * s + 2 * pad;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${view} ${view}`} role="img" aria-label={title}>
      {MARK.map(([c, r]) => <Cube key={`${c}-${r}`} x={pad + c * s} y={pad + r * s} s={s} color={color} />)}
    </svg>
  );
}

const BLOCK: Record<"N" | "X", string[]> = {
  N: ["1...1", "11..1", "1.1.1", "1..11", "1...1"],
  X: ["1...1", ".1.1.", "..1..", ".1.1.", "1...1"],
};

/** A capital letter built from blocks, sized to sit on the text baseline. */
export function BlockLetter({ ch, height = "0.74em" }: { ch: "N" | "X"; height?: string }) {
  const rows = BLOCK[ch];
  const s = 10;
  return (
    <svg viewBox={`0 0 ${5 * s} ${5 * s}`} style={{ height, width: height, verticalAlign: "baseline" }} aria-hidden>
      {rows.flatMap((row, r) => [...row].map((v, c) => (v === "1" ? <Cube key={`${r}-${c}`} x={c * s} y={r * s} s={s} color="currentColor" gap={0.06} /> : null)))}
    </svg>
  );
}

/** "NDUVEX" with the N and X in blocks. */
export function Wordmark({ className = "" }: { className?: string }) {
  return (
    <span className={`wordmark ${className}`} aria-label="NDUVEX">
      <BlockLetter ch="N" />
      <span aria-hidden>DUVE</span>
      <BlockLetter ch="X" />
    </span>
  );
}

/** SVG markup of the mark on a rounded tile, for the favicon. */
export function markSvg(fg = "#ffffff", bg = "#1b64be"): string {
  const s = 10, pad = 1.6 * s, view = GRID * s + 2 * pad;
  const cubes = MARK.map(([c, r]) => `<rect x='${pad + c * s}' y='${pad + r * s}' width='${s * 0.88}' height='${s * 0.88}' rx='1.6' fill='${fg}'/>`).join("");
  return `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${view} ${view}'><rect width='${view}' height='${view}' rx='${view * 0.22}' fill='${bg}'/>${cubes}</svg>`;
}
