// Pure TypeScript offline QR code generator (ISO/IEC 18004, byte mode, versions 1–6, ECC level M).
// Zero external dependencies and zero network calls — perfect for print posters & strict CSP.

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

const gfMul = (a: number, b: number) => (a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]]);

function rsPoly(deg: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < deg; i++) {
    const next = new Uint8Array(poly.length + 1);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], GF_EXP[i]);
    }
    poly = next;
  }
  return poly;
}

function rsEncode(data: Uint8Array, ecLen: number): Uint8Array {
  const gen = rsPoly(ecLen);
  const res = new Uint8Array(data.length + ecLen);
  res.set(data);
  for (let i = 0; i < data.length; i++) {
    const coef = res[i];
    if (coef !== 0) {
      for (let j = 0; j < gen.length; j++) res[i + j] ^= gfMul(gen[j], coef);
    }
  }
  return res.slice(data.length);
}

// Version specs for ECC level M: [dataCodewords, ecPerBlock, blocks, alignPositions]
const SPECS: Record<number, [number, number, number, number[]]> = {
  1: [16, 10, 1, []],
  2: [28, 16, 1, [6, 18]],
  3: [44, 26, 1, [6, 22]],
  4: [64, 18, 2, [6, 26]],
  5: [86, 24, 2, [6, 30]],
  6: [108, 16, 4, [6, 34]],
};

function chooseVersion(byteLen: number): number {
  for (let v = 1; v <= 6; v++) {
    const cap = SPECS[v][0] - 2; // 4-bit mode + 8-bit len + 4-bit terminator
    if (byteLen <= cap) return v;
  }
  return 0;
}

function buildCodewords(bytes: Uint8Array, ver: number): Uint8Array {
  const [totalData, ecPerBlock, blocks] = SPECS[ver];
  const bits: number[] = [];
  const push = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  push(0b0100, 4); // byte mode
  push(bytes.length, 8);
  for (const b of bytes) push(b, 8);
  const maxBits = totalData * 8;
  push(0, Math.min(4, maxBits - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);
  const data = new Uint8Array(totalData);
  for (let i = 0; i < bits.length / 8; i++) {
    let v = 0;
    for (let j = 0; j < 8; j++) v = (v << 1) | bits[i * 8 + j];
    data[i] = v;
  }
  const pad = [0xec, 0x11];
  for (let i = bits.length / 8, p = 0; i < totalData; i++, p ^= 1) data[i] = pad[p];

  const blockSize = Math.floor(totalData / blocks);
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;
  for (let b = 0; b < blocks; b++) {
    const len = blockSize + (b >= blocks - (totalData % blocks) ? 1 : 0);
    const db = data.slice(offset, offset + len);
    offset += len;
    dataBlocks.push(db);
    ecBlocks.push(rsEncode(db, ecPerBlock));
  }
  const out: number[] = [];
  const maxD = Math.max(...dataBlocks.map((b) => b.length));
  for (let i = 0; i < maxD; i++) for (const b of dataBlocks) if (i < b.length) out.push(b[i]);
  for (let i = 0; i < ecPerBlock; i++) for (const b of ecBlocks) out.push(b[i]);
  return new Uint8Array(out);
}

function makeMatrix(ver: number, codewords: Uint8Array): boolean[][] {
  const size = ver * 4 + 17;
  const grid: (boolean | null)[][] = Array.from({ length: size }, () => Array<boolean | null>(size).fill(null));
  const reserved: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false));

  const set = (r: number, c: number, v: boolean, res = true) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    grid[r][c] = v;
    if (res) reserved[r][c] = true;
  };

  const finder = (r0: number, c0: number) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const inside = r >= 0 && r <= 6 && c >= 0 && c <= 6;
        const dark = inside && (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4));
        set(r0 + r, c0 + c, dark, true);
      }
    }
  };
  finder(0, 0);
  finder(0, size - 7);
  finder(size - 7, 0);

  const align = SPECS[ver][3];
  for (const r0 of align) {
    for (const c0 of align) {
      if ((r0 === 6 && c0 === 6) || (r0 === 6 && c0 === align[align.length - 1]) || (r0 === align[align.length - 1] && c0 === 6)) continue;
      for (let r = -2; r <= 2; r++) {
        for (let c = -2; c <= 2; c++) {
          set(r0 + r, c0 + c, Math.max(Math.abs(r), Math.abs(c)) !== 1, true);
        }
      }
    }
  }

  for (let i = 8; i < size - 8; i++) {
    set(6, i, i % 2 === 0, true);
    set(i, 6, i % 2 === 0, true);
  }
  set(size - 8, 8, true, true); // dark module

  // Reserve format info
  for (let i = 0; i < 9; i++) {
    if (i !== 6) { reserved[8][i] = true; reserved[i][8] = true; }
  }
  for (let i = 0; i < 8; i++) {
    reserved[8][size - 1 - i] = true;
    reserved[size - 1 - i][8] = true;
  }

  // Place data bits (mask 0: (r + c) % 2 === 0)
  const bits: boolean[] = [];
  for (const byte of codewords) for (let i = 7; i >= 0; i--) bits.push(((byte >>> i) & 1) === 1);
  let bi = 0;
  let up = true;
  for (let c = size - 1; c > 0; c -= 2) {
    if (c === 6) c--;
    for (let k = 0; k < size; k++) {
      const r = up ? size - 1 - k : k;
      for (let dc = 0; dc < 2; dc++) {
        const cc = c - dc;
        if (!reserved[r][cc]) {
          const bit = bi < bits.length ? bits[bi++] : false;
          grid[r][cc] = (r + cc) % 2 === 0 ? !bit : bit;
        }
      }
    }
    up = !up;
  }

  // Format bits for ECC M (00) + mask 0 (000) -> 0x5412 BCH-masked = 0b101010000010010
  const fmt = 0b101010000010010;
  for (let i = 0; i < 15; i++) {
    const bit = ((fmt >>> i) & 1) === 1;
    if (i < 6) grid[i][8] = bit;
    else if (i < 8) grid[i + 1][8] = bit;
    else grid[size - 15 + i][8] = bit;
    if (i < 8) grid[8][size - 1 - i] = bit;
    else if (i < 9) grid[8][7] = bit;
    else grid[8][14 - i] = bit;
  }

  return grid.map((row) => row.map((v) => v === true));
}

export function qrMatrix(text: string): boolean[][] | null {
  const clean = text.trim();
  if (!clean) return null;
  const bytes = new TextEncoder().encode(clean);
  const ver = chooseVersion(bytes.length);
  if (!ver) return null;
  return makeMatrix(ver, buildCodewords(bytes, ver));
}

export function qrSvgPath(matrix: boolean[][]): { size: number; d: string } {
  const n = matrix.length;
  let d = "";
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (matrix[r][c]) d += `M${c},${r}h1v1h-1z`;
    }
  }
  return { size: n, d };
}
